import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MessageCircle, Radio, User } from 'lucide-react';
import type {
  AppTab,
  BlindZone,
  ChatMessage,
  CurrentUserProfile,
  IntentFilter,
  LiveGpsCoordinate,
  MatchThread,
  NearbyProfileRecord,
  RadiusMeters,
  ReportCategoryId,
} from './types/radar';
import {
  CONTINUOUS_VISIBILITY_RPC_MINUTES,
  canActivateVisibility,
  getActiveTriggeredBlindZone,
  getDiscoveryQueue,
  loadPersistedVisibility,
  purgeExpiredMatches,
  savePersistedVisibility,
} from './services/radarService';
import {
  REPORT_CONFIRMATION_TOAST,
  detectScamOrOffPlatformContent,
  scanMessageForAnomaly,
  submitProfileReport,
} from './services/trustSafetyService';
import {
  buildSessionFromSupabaseUser,
  restoreSupabaseSession,
  signOutAccount,
  type AuthSession,
} from './services/authService';
import {
  DEFAULT_DEMO_AREA,
  calculateHaversineDistanceMeters,
  createFallbackCoordinate,
  requestCurrentGpsPosition,
  reverseGeocodeCoordinates,
  startHighAccuracyWatch,
} from './services/locationService';
import {
  FEEDBACK_STORAGE_KEY,
  getDefaultAvatarForGender,
  loadSelectiveVisibilityPref,
  saveSelectiveVisibilityPref,
} from './services/complianceService';
import { supabase } from './lib/supabase';
import {
  addBlindZoneInSupabase,
  blockAndReportUserInSupabase,
  clearMyLocationInSupabase,
  deleteAccountProfileAndSignOut,
  deleteBlindZoneInSupabase,
  ensureUserProfileUpsert,
  fetchActiveMatchesFromSupabase,
  fetchBlindZonesFromSupabase,
  fetchMatchMessagesFromSupabase,
  fetchNearbyProfilesFromSupabase,
  sendMessageToSupabase,
  swipeUserRpc,
  undoLastPassInSupabase,
  updateMyLocationRpc,
  updateUserProfileInSupabase,
  upsertUserPresenceInSupabase,
} from './services/betaSupabaseService';
import {
  PRESENCE_HEARTBEAT_INTERVAL_MS,
  RADAR_POLL_INTERVAL_MS,
} from './services/radarDiscoveryService';
import { AuthScreen } from './components/AuthScreen';
import { IntroOnboardingScreen } from './components/IntroOnboardingScreen';
import { PasswordRecoveryScreen } from './components/PasswordRecoveryScreen';
import { ProfilePhotoSetupScreen } from './components/ProfilePhotoSetupScreen';
import { OnboardingFlow } from './components/OnboardingFlow';
import { RadarScreen } from './components/RadarScreen';
import { CHAT_SAFETY_ACK_STORAGE_KEY, ChatScreen } from './components/ChatScreen';
import { ProfileScreen } from './components/ProfileScreen';
import {
  NOTIF_STORAGE_KEY,
  loadNotificationPrefs,
  saveNotificationPrefs,
  type NotificationPrefs,
} from './components/ProfileSettingsModals';
import { ReportSheet } from './components/ReportSheet';
import { MatchCelebrationModal } from './components/MatchCelebrationModal';
import { OfflineIndicator, PWAInstallBanner } from './components/PWAInstallBanner';
import {
  hasCompletedIntroOnboarding,
  markIntroOnboardingDone,
} from './services/introOnboardingService';
import {
  PASSWORD_UPDATED_SUCCESS_MESSAGE,
  RECOVERY_LINK_EXPIRED_ERROR,
  cleanAuthUrlParams,
  parseRecoveryUrlState,
} from './services/passwordRecoveryService';

function createEmptyUserProfile(): CurrentUserProfile {
  return {
    id: '',
    firstName: '',
    lastInitial: '',
    occupation: '',
    photos: [],
    intent: 'coffee',
    liveNote: '',
    isVerified: false,
    onboardingCompleted: false,
    locationPermissionGranted: false,
  };
}

function triggerBrowserNotification(title: string, body: string): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(40);
    }
    if (
      typeof document !== 'undefined' &&
      document.hidden &&
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'granted'
    ) {
      new Notification(title, { body, icon: '/logo.png' });
    }
  } catch {
    // ignore browser notification restriction errors
  }
}

function userProfileFromSession(session: AuthSession): CurrentUserProfile {
  const defaultAvatar = getDefaultAvatarForGender(session.gender).src;
  const photoSources =
    session.photoUrls && session.photoUrls.length > 0
      ? session.photoUrls.slice(0, 3)
      : [session.avatarUrl || defaultAvatar];

  return {
    id: session.userId,
    firstName: session.nickname,
    lastInitial: '',
    age: session.age,
    birthDate: session.birthDate,
    gender: session.gender,
    occupation: session.profession,
    photos: photoSources.map((src, idx) => ({
      id: idx === 0 ? 'primary_avatar' : `user_photo_${idx}`,
      src,
      alt: `${session.nickname} profil görseli ${idx + 1}`,
      objectPosition: 'center 20%',
    })),
    intent: session.category ?? 'coffee',
    liveNote: session.statusNote || 'Şu an yakın çevrede sohbete açığım.',
    isVerified: true,
    onboardingCompleted: !session.isNewAccount,
    locationPermissionGranted: true,
  };
}

export default function App() {
  const initialRecoveryUrlRef = useRef(
    typeof window !== 'undefined'
      ? parseRecoveryUrlState(window.location.search, window.location.hash)
      : ({ status: 'none' } as const)
  );
  const [introDone, setIntroDone] = useState<boolean>(() =>
    hasCompletedIntroOnboarding(
      typeof window !== 'undefined' ? window.localStorage : null,
      typeof window !== 'undefined' ? window.location.search : ''
    )
  );
  const [passwordRecoveryMode, setPasswordRecoveryMode] = useState<boolean>(() => {
    const initial = initialRecoveryUrlRef.current;
    return (
      initial.status === 'implicit_recovery' ||
      initial.status === 'token_hash' ||
      (initial.status === 'pkce_code' && initial.type === 'recovery')
    );
  });
  const isPasswordRecoveryRef = useRef<boolean>(passwordRecoveryMode);
  const [recoveryAuthError, setRecoveryAuthError] = useState<string | null>(() =>
    initialRecoveryUrlRef.current.status === 'error'
      ? initialRecoveryUrlRef.current.errorMessage
      : null
  );
  const [authInitialTab, setAuthInitialTab] = useState<'login' | 'signup'>(() =>
    initialRecoveryUrlRef.current.status === 'error' ? 'login' : 'signup'
  );
  const [authLoading, setAuthLoading] = useState<boolean>(true);
  const [authSession, setAuthSession] = useState<AuthSession | null>(null);
  const [pendingPhotoSetup, setPendingPhotoSetup] = useState<boolean>(false);
  const isSigningUpRef = useRef<boolean>(false);
  const [user, setUser] = useState<CurrentUserProfile>(() => createEmptyUserProfile());

  const handleCompleteIntro = useCallback(() => {
    markIntroOnboardingDone(typeof window !== 'undefined' ? window.localStorage : null);
    setIntroDone(true);
  }, []);

  const [activeTab, setActiveTab] = useState<AppTab>('radar');
  const [isVisible, setIsVisible] = useState<boolean>(() => loadPersistedVisibility(false));
  const [radiusMeters, setRadiusMeters] = useState<RadiusMeters>(500);
  const [selectiveVisibilityEnabled, setSelectiveVisibilityEnabled] = useState<boolean>(() =>
    loadSelectiveVisibilityPref()
  );
  const [blindZones, setBlindZones] = useState<BlindZone[]>([]);
  const [serverBlindZoneLabel, setServerBlindZoneLabel] = useState<string | null>(null);

  const [intentFilter, setIntentFilter] = useState<IntentFilter>('all');
  const [locationPermissionDenied, setLocationPermissionDenied] = useState<boolean>(false);

  const [profiles, setProfiles] = useState<NearbyProfileRecord[]>([]);
  const [passedIds, setPassedIds] = useState<string[]>([]);
  const [wavedIds, setWavedIds] = useState<string[]>([]);
  const [blockedIds, setBlockedIds] = useState<string[]>([]);

  const [matches, setMatches] = useState<MatchThread[]>([]);
  const [activeMatchId, setActiveMatchId] = useState<string | null>(null);
  const [expiredPurgedMatchName, setExpiredPurgedMatchName] = useState<string | null>(null);
  const [celebrationMatch, setCelebrationMatch] = useState<MatchThread | null>(null);
  const [reportTarget, setReportTarget] = useState<{
    id: string;
    name: string;
    matchId?: string;
  } | null>(null);

  const [notificationPrefs, setNotificationPrefs] = useState<NotificationPrefs>(() =>
    loadNotificationPrefs()
  );
  const notifPrefsRef = useRef(notificationPrefs);
  notifPrefsRef.current = notificationPrefs;

  const [now, setNow] = useState<number>(() => Date.now());
  const [liveLocationLabel, setLiveLocationLabel] = useState<string>(DEFAULT_DEMO_AREA);
  const [isLocating, setIsLocating] = useState<boolean>(false);
  const [liveCoords, setLiveCoords] = useState<LiveGpsCoordinate>(() =>
    createFallbackCoordinate()
  );
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [proximityToast, setProximityToast] = useState<{
    id: string;
    profileName: string;
  } | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const lastGeocodedCoordRef = useRef<{ lat: number; lng: number } | null>(null);
  const liveLocationLabelRef = useRef<string>(DEFAULT_DEMO_AREA);
  liveLocationLabelRef.current = liveLocationLabel;
  const userRef = useRef<CurrentUserProfile>(user);
  userRef.current = user;
  const liveCoordsRef = useRef<LiveGpsCoordinate>(liveCoords);
  liveCoordsRef.current = liveCoords;
  const radiusMetersRef = useRef<RadiusMeters>(radiusMeters);
  radiusMetersRef.current = radiusMeters;
  const intentFilterRef = useRef<IntentFilter>(intentFilter);
  intentFilterRef.current = intentFilter;
  const isVisibleRef = useRef<boolean>(isVisible);
  isVisibleRef.current = isVisible;
  const realtimeRefreshTimerRef = useRef<number | null>(null);
  const isAuthenticated = Boolean(authSession?.userId);

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
    }, 3800);
  }, []);

  const hydrateLiveUserData = useCallback(async (session: AuthSession) => {
    const nextProfile = userProfileFromSession(session);
    userRef.current = nextProfile;
    setUser(nextProfile);
    if (session.radiusMeters) {
      radiusMetersRef.current = session.radiusMeters;
      setRadiusMeters(session.radiusMeters);
    }

    const [zones, activeMatches] = await Promise.all([
      fetchBlindZonesFromSupabase(session.userId),
      fetchActiveMatchesFromSupabase(session.userId),
    ]);

    if (zones) setBlindZones(zones);
    if (activeMatches) setMatches(activeMatches);
  }, []);

  // 1. Live Supabase Auth Session Persistence & Password Recovery Flow (`PASSWORD_RECOVERY`, PKCE, Hash)
  useEffect(() => {
    let cancelled = false;
    const urlState = initialRecoveryUrlRef.current;

    const enterRecoveryMode = () => {
      isPasswordRecoveryRef.current = true;
      setPasswordRecoveryMode(true);
      setRecoveryAuthError(null);
    };

    const failRecoveryLink = (message = RECOVERY_LINK_EXPIRED_ERROR) => {
      isPasswordRecoveryRef.current = false;
      setPasswordRecoveryMode(false);
      setRecoveryAuthError(message);
      setAuthInitialTab('login');
      cleanAuthUrlParams();
    };

    const { data: listener } = supabase.auth.onAuthStateChange((event, sbSession) => {
      if (cancelled) return;

      if (event === 'PASSWORD_RECOVERY') {
        enterRecoveryMode();
        setAuthLoading(false);
        return;
      }

      if (event === 'SIGNED_OUT') {
        isSigningUpRef.current = false;
        isPasswordRecoveryRef.current = false;
        setPasswordRecoveryMode(false);
        setPendingPhotoSetup(false);
        setAuthSession(null);
        setIsVisible(false);
        savePersistedVisibility(false);
        setProfiles([]);
        setMatches([]);
        setActiveMatchId(null);
        return;
      }

      if ((event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') && sbSession?.user) {
        // Keep recovery screen active while user sets their new password
        if (isPasswordRecoveryRef.current) return;
        // While Step 1 registration is transitioning to Step 2 ("Profilini Tamamla"),
        // let handleSignedUp drive the session & photo setup state without skipping Step 2.
        if (isSigningUpRef.current) return;
        void buildSessionFromSupabaseUser(sbSession.user).then((built) => {
          if (cancelled || isSigningUpRef.current || isPasswordRecoveryRef.current) return;
          setAuthSession(built);
          void hydrateLiveUserData(built);
        });
      }
    });

    const bootstrap = async () => {
      if (urlState.status === 'error') {
        failRecoveryLink(urlState.errorMessage);
        setAuthLoading(false);
        return;
      }

      if (urlState.status === 'token_hash') {
        const { error } = await supabase.auth.verifyOtp({
          type: 'recovery',
          token_hash: urlState.tokenHash,
        });
        if (cancelled) return;
        if (error) {
          failRecoveryLink();
        } else {
          enterRecoveryMode();
          cleanAuthUrlParams();
        }
        setAuthLoading(false);
        return;
      }

      if (urlState.status === 'pkce_code') {
        const existing = await supabase.auth.getSession();
        if (cancelled) return;
        if (!existing.data.session) {
          const { error } = await supabase.auth.exchangeCodeForSession(urlState.code);
          if (cancelled) return;
          if (error) {
            failRecoveryLink();
            setAuthLoading(false);
            return;
          }
        }
        cleanAuthUrlParams();
        if (isPasswordRecoveryRef.current || urlState.type === 'recovery') {
          enterRecoveryMode();
          setAuthLoading(false);
          return;
        }
      }

      if (urlState.status === 'implicit_recovery') {
        enterRecoveryMode();
        if (urlState.accessToken && urlState.refreshToken) {
          const existing = await supabase.auth.getSession();
          if (!existing.data.session) {
            const { error } = await supabase.auth.setSession({
              access_token: urlState.accessToken,
              refresh_token: urlState.refreshToken,
            });
            if (cancelled) return;
            if (error) {
              failRecoveryLink();
              setAuthLoading(false);
              return;
            }
          }
        }
        setAuthLoading(false);
        return;
      }

      const restored = await restoreSupabaseSession();
      if (cancelled) return;
      if (restored && !isPasswordRecoveryRef.current) {
        setAuthSession(restored);
        await hydrateLiveUserData(restored);
      }
      setAuthLoading(false);
    };

    const handleHashChange = () => {
      if (cancelled || typeof window === 'undefined') return;
      const nextState = parseRecoveryUrlState(window.location.search, window.location.hash);
      if (nextState.status === 'error') {
        failRecoveryLink(nextState.errorMessage);
      } else if (nextState.status === 'implicit_recovery') {
        enterRecoveryMode();
        if (nextState.accessToken && nextState.refreshToken) {
          void supabase.auth
            .setSession({
              access_token: nextState.accessToken,
              refresh_token: nextState.refreshToken,
            })
            .then(({ error }) => {
              if (!cancelled && error) failRecoveryLink();
            });
        }
      }
    };

    window.addEventListener('hashchange', handleHashChange);
    void bootstrap();

    return () => {
      cancelled = true;
      window.removeEventListener('hashchange', handleHashChange);
      listener.subscription.unsubscribe();
    };
  }, [hydrateLiveUserData]);

  const handlePasswordRecoverySuccess = useCallback(async () => {
    cleanAuthUrlParams();
    isPasswordRecoveryRef.current = false;
    setPasswordRecoveryMode(false);
    setRecoveryAuthError(null);
    markIntroOnboardingDone(typeof window !== 'undefined' ? window.localStorage : null);
    setIntroDone(true);
    showToast(PASSWORD_UPDATED_SUCCESS_MESSAGE);

    const restored = await restoreSupabaseSession();
    if (restored) {
      setAuthSession(restored);
      await hydrateLiveUserData(restored);
    } else {
      setAuthInitialTab('login');
    }
  }, [hydrateLiveUserData, showToast]);

  const handleCancelPasswordRecovery = useCallback(() => {
    cleanAuthUrlParams();
    isPasswordRecoveryRef.current = false;
    setPasswordRecoveryMode(false);
    setAuthInitialTab('login');
  }, []);

  // 2. Persist Current User Presence & Live GPS Tracking to Supabase (`public.profiles`)
  const persistPresenceToSupabase = useCallback(
    async (overrides?: {
      userOverride?: CurrentUserProfile;
      lat?: number | null;
      lng?: number | null;
      locationName?: string | null;
      isVisible?: boolean;
      radiusMeters?: RadiusMeters;
    }) => {
      const targetUser = overrides?.userOverride ?? userRef.current;
      const uid = targetUser.id || authSession?.userId;
      if (!uid) return;

      const visibleFlag = overrides?.isVisible ?? isVisibleRef.current;
      const coords = liveCoordsRef.current;
      const lat = overrides?.lat !== undefined ? overrides.lat : coords.lat;
      const lng = overrides?.lng !== undefined ? overrides.lng : coords.lng;
      const locName =
        overrides?.locationName !== undefined
          ? overrides.locationName
          : liveLocationLabelRef.current;
      const targetRadius = overrides?.radiusMeters ?? radiusMetersRef.current;

      await upsertUserPresenceInSupabase({
        userId: uid,
        fullName: targetUser.firstName || authSession?.nickname || 'Misafir',
        birthDate: targetUser.birthDate ?? authSession?.birthDate,
        age: targetUser.age ?? authSession?.age,
        gender: targetUser.gender ?? authSession?.gender,
        profession: targetUser.occupation ?? authSession?.profession,
        category: targetUser.intent,
        bio: targetUser.liveNote || 'Şu an yakın çevrede sohbete açığım.',
        avatarUrl: targetUser.photos[0]?.src || authSession?.avatarUrl,
        lat: visibleFlag ? lat : null,
        lng: visibleFlag ? lng : null,
        locationName: visibleFlag ? locName : null,
        isVisible: visibleFlag,
        radiusMeters: targetRadius,
      });
    },
    [authSession]
  );

  // 3. Live Nearby Profiles Discovery (`public.profiles` direct query + Haversine meters + RPC fallback)
  const refreshNearbyProfiles = useCallback(
    async (options?: {
      coords?: LiveGpsCoordinate;
      syncOwnFirst?: boolean;
      radiusOverride?: RadiusMeters;
      categoryOverride?: IntentFilter;
    }) => {
      const uid = userRef.current.id || authSession?.userId;
      if (!isVisibleRef.current || !uid) return;

      const activeCoords = options?.coords ?? liveCoordsRef.current;
      const activeRadius = options?.radiusOverride ?? radiusMetersRef.current;
      const activeCategory = options?.categoryOverride ?? intentFilterRef.current;

      if (options?.syncOwnFirst) {
        await persistPresenceToSupabase({
          lat: activeCoords.lat,
          lng: activeCoords.lng,
          isVisible: true,
          radiusMeters: activeRadius,
        });
      }

      const nearby = await fetchNearbyProfilesFromSupabase({
        currentUserId: uid,
        lat: activeCoords.lat,
        lng: activeCoords.lng,
        radiusMeters: activeRadius,
        category: activeCategory,
      });
      setProfiles(nearby);
    },
    [authSession?.userId, persistPresenceToSupabase]
  );

  const syncGpsCoordinate = useCallback(
    async (coord: LiveGpsCoordinate, options?: { fetchAfter?: boolean }) => {
      liveCoordsRef.current = coord;
      setLiveCoords(coord);
      setIsLocating(false);
      setLocationPermissionDenied(false);

      const prevGeocode = lastGeocodedCoordRef.current;
      let district = liveLocationLabelRef.current;
      if (!prevGeocode || calculateHaversineDistanceMeters(prevGeocode, coord) > 150) {
        lastGeocodedCoordRef.current = { lat: coord.lat, lng: coord.lng };
        district = await reverseGeocodeCoordinates(coord.lat, coord.lng);
        liveLocationLabelRef.current = district;
        setLiveLocationLabel(district);
      }

      if (isAuthenticated) {
        // Always persist live lat/lng/is_visible/last_seen_at directly to public.profiles
        await persistPresenceToSupabase({
          lat: coord.lat,
          lng: coord.lng,
          locationName: district,
          isVisible: true,
        });

        // Also run PostGIS blind-zone check RPC if deployed
        const rpcRes = await updateMyLocationRpc({
          lat: coord.lat,
          lng: coord.lng,
          district,
          durationMinutes: CONTINUOUS_VISIBILITY_RPC_MINUTES,
        });

        if (rpcRes.status === 'in_blind_zone') {
          setServerBlindZoneLabel(rpcRes.zoneLabel);
          setIsVisible(false);
          isVisibleRef.current = false;
          savePersistedVisibility(false);
          await persistPresenceToSupabase({ isVisible: false, lat: null, lng: null });
          showToast(
            `Şu an '${rpcRes.zoneLabel}' kör bölgesi içindesin, konumun gizli tutuluyor.`
          );
          return;
        }
        if (rpcRes.status === 'visible') {
          setServerBlindZoneLabel(null);
        }

        if (options?.fetchAfter !== false) {
          await refreshNearbyProfiles({ coords: coord, syncOwnFirst: false });
        }
      }
    },
    [isAuthenticated, persistPresenceToSupabase, refreshNearbyProfiles, showToast]
  );

  // Watch GPS & run 30-second presence heartbeat while visible
  useEffect(() => {
    if (!isVisible) {
      setIsLocating(false);
      lastGeocodedCoordRef.current = null;
      return;
    }

    let cancelled = false;
    setIsLocating(true);

    const stopWatch = startHighAccuracyWatch({
      onPosition: (coord) => {
        if (cancelled) return;
        void syncGpsCoordinate(coord);
      },
      onPermissionDenied: () => {
        if (cancelled) return;
        setIsLocating(false);
        if (isAuthenticated) {
          setLocationPermissionDenied(true);
          setIsVisible(false);
          isVisibleRef.current = false;
          savePersistedVisibility(false);
          if (userRef.current.id) {
            void clearMyLocationInSupabase(userRef.current.id);
          }
        }
      },
      onFallback: () => {
        if (cancelled) return;
        setIsLocating(false);
        if (isAuthenticated) {
          void persistPresenceToSupabase({ isVisible: true }).then(() =>
            refreshNearbyProfiles({ syncOwnFirst: false })
          );
        }
      },
    });

    // Lightweight 30-second heartbeat updating `last_seen_at` & latest GPS while visible
    const heartbeatTimer = window.setInterval(() => {
      if (!isAuthenticated || !isVisibleRef.current) return;
      void persistPresenceToSupabase({ isVisible: true });
    }, PRESENCE_HEARTBEAT_INTERVAL_MS);

    return () => {
      cancelled = true;
      stopWatch();
      window.clearInterval(heartbeatTimer);
    };
  }, [
    isVisible,
    isAuthenticated,
    syncGpsCoordinate,
    persistPresenceToSupabase,
    refreshNearbyProfiles,
  ]);

  // Poll live nearby profiles every 15 seconds and immediately on mount/visibility/radius/category change
  useEffect(() => {
    if (!isVisible || !isAuthenticated || !authSession?.userId) return;
    void refreshNearbyProfiles({ syncOwnFirst: true });
    const timer = window.setInterval(() => {
      void refreshNearbyProfiles({ syncOwnFirst: false });
    }, RADAR_POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [
    isVisible,
    isAuthenticated,
    authSession?.userId,
    radiusMeters,
    intentFilter,
    refreshNearbyProfiles,
  ]);

  // 4. Load messages from `public.messages` whenever a Supabase match is opened
  useEffect(() => {
    if (!activeMatchId || !isAuthenticated) return;
    const activeMatch = matches.find((m) => m.id === activeMatchId);
    if (!activeMatch) return;

    let cancelled = false;
    void fetchMatchMessagesFromSupabase(activeMatchId, activeMatch.createdAt).then((loaded) => {
      if (cancelled || !loaded) return;
      setMatches((prev) =>
        prev.map((m) => (m.id === activeMatchId ? { ...m, messages: loaded, unreadCount: 0 } : m))
      );
    });

    return () => {
      cancelled = true;
    };
  }, [activeMatchId, isAuthenticated]);

  // 5. Supabase Realtime Subscription (`public.profiles` presence + `matches` + `messages`)
  useEffect(() => {
    if (!isAuthenticated || !authSession?.userId) return;
    const currentUid = authSession.userId;

    const channel = supabase.channel('karsilas-live');

    // Subscribe to live presence changes on `public.profiles` so nearby users appear automatically
    channel.on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'profiles' },
      (payload) => {
        const changed = (payload.new || payload.old) as { id?: string } | undefined;
        if (!changed?.id || String(changed.id) === currentUid) return;
        if (!isVisibleRef.current) return;

        if (realtimeRefreshTimerRef.current) {
          window.clearTimeout(realtimeRefreshTimerRef.current);
        }
        realtimeRefreshTimerRef.current = window.setTimeout(() => {
          void refreshNearbyProfiles({ syncOwnFirst: false });
        }, 350);
      }
    );

    // Listen to new matches (filter in callback — no OR filter string)
    channel.on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'matches' },
      (payload) => {
        const row = payload.new as { id?: string; user_a?: string; user_b?: string } | undefined;
        if (!row) return;
        if (row.user_a !== currentUid && row.user_b !== currentUid) return;

        void fetchActiveMatchesFromSupabase(currentUid).then((fresh) => {
          if (!fresh) return;
          setMatches((prev) => {
            const msgByMatch = new Map(prev.map((m) => [m.id, m.messages]));
            return fresh.map((item) => ({
              ...item,
              messages: msgByMatch.get(item.id) ?? item.messages,
            }));
          });
          if (notifPrefsRef.current.newMatches) {
            triggerBrowserNotification('Karşılaş', 'Yeni bir karşılıklı onay aldın! 30 dk sohbet açıldı.');
          }
        });
      }
    );

    // Listen to incoming messages for the active match (deduplicated by `id`)
    if (activeMatchId) {
      channel.on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'messages',
          filter: `match_id=eq.${activeMatchId}`,
        },
        (payload) => {
          const row = payload.new as
            | { id?: string; match_id?: string; sender_id?: string; body?: string; created_at?: string }
            | undefined;
          if (!row?.id || !row.match_id) return;

          const body = String(row.body ?? '');
          const createdAt = row.created_at ? Date.parse(row.created_at) : Date.now();
          const scamScan = detectScamOrOffPlatformContent(body);

          setMatches((prev) =>
            prev.map((match) => {
              if (match.id !== row.match_id) return match;
              if (match.messages.some((m) => m.id === String(row.id))) {
                return match;
              }
              const anomalyScan = scanMessageForAnomaly(body, match.createdAt, createdAt);
              const incoming: ChatMessage = {
                id: String(row.id),
                senderId: String(row.sender_id ?? ''),
                text: body,
                createdAt: Number.isFinite(createdAt) ? createdAt : Date.now(),
                anomalyTriggered: anomalyScan.triggered,
                anomalyTriggers: anomalyScan.matchedTriggers,
                scamWarningTriggered: scamScan.detected,
              };
              return {
                ...match,
                messages: [...match.messages, incoming],
                anomalyWarningActive: match.anomalyWarningActive || anomalyScan.triggered,
                anomalyWarningText: anomalyScan.triggered
                  ? anomalyScan.warningText
                  : match.anomalyWarningText,
              };
            })
          );

          if (row.sender_id !== currentUid && notifPrefsRef.current.messages) {
            triggerBrowserNotification('Karşılaş', '30 dakikalık sohbetinden yeni bir mesaj var.');
          }
        }
      );
    }

    channel.subscribe();

    return () => {
      if (realtimeRefreshTimerRef.current) {
        window.clearTimeout(realtimeRefreshTimerRef.current);
      }
      void supabase.removeChannel(channel);
    };
  }, [isAuthenticated, authSession?.userId, activeMatchId, refreshNearbyProfiles]);

  // 6. 1-Second Clock Strictly for 30-Minute Ephemeral Chat Auto-Purge (Radar visibility is unlimited)
  useEffect(() => {
    const interval = window.setInterval(() => {
      const tick = Date.now();
      setNow(tick);

      setMatches((prev) => {
        const { activeMatches, purgedMatchIds } = purgeExpiredMatches(prev, tick);
        if (purgedMatchIds.length === 0) return prev;
        if (activeMatchId && purgedMatchIds.includes(activeMatchId)) {
          const expiredActive = prev.find((m) => m.id === activeMatchId);
          setExpiredPurgedMatchName(expiredActive?.displayName ?? 'Anlık Sohbet');
          setActiveMatchId(null);
        }
        return activeMatches;
      });
    }, 1000);

    return () => window.clearInterval(interval);
  }, [activeMatchId]);

  const localTriggeredBlindZone = useMemo(
    () => getActiveTriggeredBlindZone(blindZones),
    [blindZones]
  );
  const activeBlindZoneLabel = serverBlindZoneLabel ?? localTriggeredBlindZone?.label ?? null;

  const matchedProfileIds = useMemo(() => matches.map((m) => m.profileId), [matches]);

  const discoveryQueue = useMemo(
    () =>
      getDiscoveryQueue(profiles, {
        user,
        isVisible,
        blindZones,
        radiusMeters,
        intentFilter,
        mockGpsDetected: false,
        passedIds,
        wavedIds,
        matchedProfileIds,
        blockedIds,
      }),
    [
      profiles,
      user,
      isVisible,
      blindZones,
      radiusMeters,
      intentFilter,
      passedIds,
      wavedIds,
      matchedProfileIds,
      blockedIds,
    ]
  );

  const totalUnreadCount = useMemo(
    () => matches.reduce((sum, match) => sum + match.unreadCount, 0),
    [matches]
  );

  // Handlers
  const handleAuthenticated = async (session: AuthSession) => {
    isSigningUpRef.current = false;
    setPendingPhotoSetup(false);
    setAuthSession(session);
    await hydrateLiveUserData(session);
    setActiveTab('radar');
    showToast(`Hoş geldin, ${session.nickname}!`);
  };

  const handleSignedUp = async (session: AuthSession) => {
    setAuthSession(session);
    setPendingPhotoSetup(true);
    await hydrateLiveUserData(session);
  };

  const handleCompletePhotoSetup = async (updatedSession: AuthSession, uploadedCount: number) => {
    isSigningUpRef.current = false;
    setPendingPhotoSetup(false);
    setAuthSession(updatedSession);
    await hydrateLiveUserData(updatedSession);
    setActiveTab('radar');
    showToast(
      uploadedCount > 0
        ? `Hoş geldin, ${updatedSession.nickname}! Profil fotoğrafların kaydedildi.`
        : `Hoş geldin, ${updatedSession.nickname}!`
    );
  };

  const handleCompleteOnboarding = async (completedUser: CurrentUserProfile) => {
    setUser(completedUser);
    if (isAuthenticated) {
      await ensureUserProfileUpsert({
        userId: completedUser.id,
        nickname: completedUser.firstName,
        gender: completedUser.gender,
        profession: completedUser.occupation,
        category: completedUser.intent,
        statusNote: completedUser.liveNote,
        avatarUrl: completedUser.photos[0]?.src,
        radiusMeters,
      });
    }
    setActiveTab('radar');
  };

  const handleActivateVisibility = async () => {
    const check = canActivateVisibility(user, blindZones);
    if (!check.allowed && check.reason === 'blind_zone') {
      showToast(
        `Şu an '${check.activeBlindZoneLabel}' kör bölgesi içindesin, konumun gizli tutuluyor.`
      );
      return;
    }

    setServerBlindZoneLabel(null);
    setIsLocating(true);
    const posRes = await requestCurrentGpsPosition();
    setIsLocating(false);

    if (!posRes.ok && posRes.errorReason === 'permission_denied') {
      setLocationPermissionDenied(true);
      setIsVisible(false);
      savePersistedVisibility(false);
      return;
    }

    setLocationPermissionDenied(false);
    isVisibleRef.current = true;
    setIsVisible(true);
    savePersistedVisibility(true);

    const activeCoord =
      posRes.ok && posRes.coord ? posRes.coord : createFallbackCoordinate();
    await syncGpsCoordinate(activeCoord, { fetchAfter: true });

    showToast('Görünürüm modu açıldı · Sen kapatana kadar aktif kalacak.');
  };

  const handleRefreshRadar = async () => {
    if (!isVisibleRef.current || !isAuthenticated) return;
    setIsLocating(true);
    const posRes = await requestCurrentGpsPosition();
    setIsLocating(false);

    if (!posRes.ok && posRes.errorReason === 'permission_denied') {
      setLocationPermissionDenied(true);
      isVisibleRef.current = false;
      setIsVisible(false);
      savePersistedVisibility(false);
      if (userRef.current.id) {
        void clearMyLocationInSupabase(userRef.current.id);
      }
      return;
    }

    const nextCoord = posRes.ok && posRes.coord ? posRes.coord : liveCoordsRef.current;
    await syncGpsCoordinate(nextCoord, { fetchAfter: true });
    showToast('Radar yenilendi.');
  };

  const handleToggleVisibility = () => {
    if (isVisible) {
      isVisibleRef.current = false;
      setIsVisible(false);
      savePersistedVisibility(false);
      setProfiles([]);
      setPassedIds([]);
      setWavedIds([]);
      if (isAuthenticated && user.id) {
        void clearMyLocationInSupabase(user.id);
      }
      showToast('Görünürlük kapandı · Konumun gizlendi.');
      return;
    }

    void handleActivateVisibility();
  };

  const handleRetryLocationPermission = () => {
    setLocationPermissionDenied(false);
    void handleActivateVisibility();
  };

  const handlePass = (profileId: string) => {
    setPassedIds((prev) => (prev.includes(profileId) ? prev : [...prev, profileId]));
    if (isAuthenticated) {
      void swipeUserRpc({ targetId: profileId, action: 'pass' });
    }
  };

  const handleRewindLastPass = () => {
    if (passedIds.length === 0) {
      showToast('Geri alınacak geçilmiş bir kart yok.');
      return;
    }
    const lastPassedId = passedIds[passedIds.length - 1];
    setPassedIds((prev) => prev.slice(0, -1));
    if (isAuthenticated && user.id) {
      void undoLastPassInSupabase(user.id, lastPassedId);
    }
    showToast('Son geçtiğin profil kartı geri getirildi.');
  };

  const handleWave = async (profileId: string) => {
    setWavedIds((prev) => (prev.includes(profileId) ? prev : [...prev, profileId]));
    if (!isAuthenticated) return;

    const res = await swipeUserRpc({ targetId: profileId, action: 'like' });
    if (res.ok && res.matched) {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate([40, 30, 60]);
      }
      const freshMatches = await fetchActiveMatchesFromSupabase(user.id);
      if (freshMatches) {
        setMatches(freshMatches);
        const created =
          freshMatches.find((m) => m.id === res.matchId || m.profileId === profileId) ?? null;
        if (created) {
          setCelebrationMatch(created);
        }
      }
      return;
    }
    showToast('Tanışalım isteğin iletildi. Karşılıklı onay olduğunda sohbet açılacak.');
  };

  const handleSendMessage = async (matchId: string, text: string) => {
    const ts = Date.now();
    const targetMatch = matches.find((m) => m.id === matchId);
    if (!targetMatch || !isAuthenticated) return;

    const scamScan = detectScamOrOffPlatformContent(text);
    const sent = await sendMessageToSupabase({
      matchId,
      senderId: user.id,
      body: text,
    });

    if (!sent.ok) {
      showToast('Mesaj gönderilemedi. Bağlantını kontrol et.');
      return;
    }

    const persistedMsg: ChatMessage = {
      id: sent.id ?? `msg_out_${ts}`,
      senderId: user.id,
      text,
      createdAt: ts,
      scamWarningTriggered: scamScan.detected,
    };

    setMatches((prev) =>
      prev.map((match) => {
        if (match.id !== matchId) return match;
        if (match.messages.some((m) => m.id === persistedMsg.id)) return match;
        return { ...match, unreadCount: 0, messages: [...match.messages, persistedMsg] };
      })
    );
  };

  const handleSubmitReport = async (category: ReportCategoryId) => {
    if (!reportTarget) return;
    const { id: targetId, matchId } = reportTarget;

    const result = submitProfileReport(profiles, targetId, user.id, category);
    setProfiles(result.profiles);
    setBlockedIds((prev) => (prev.includes(targetId) ? prev : [...prev, targetId]));
    setMatches((prev) => prev.filter((m) => m.profileId !== targetId));
    if (activeMatchId && matches.some((m) => m.id === activeMatchId && m.profileId === targetId)) {
      setActiveMatchId(null);
    }
    setReportTarget(null);

    if (isAuthenticated) {
      await blockAndReportUserInSupabase({
        reporterId: user.id,
        targetId,
        reason: category,
        matchId,
      });
    }

    showToast(REPORT_CONFIRMATION_TOAST);
  };

  const handleAddCurrentLocationBlindZone = async (label: string, zoneRadius: number) => {
    if (!isAuthenticated) return;
    let lat = liveCoords.lat;
    let lng = liveCoords.lng;

    const pos = await requestCurrentGpsPosition();
    if (pos.ok && pos.coord) {
      lat = pos.coord.lat;
      lng = pos.coord.lng;
      setLiveCoords(pos.coord);
    }

    const res = await addBlindZoneInSupabase({
      userId: user.id,
      label,
      radiusMeters: zoneRadius,
      lat,
      lng,
    });
    if (res.ok && res.zone) {
      setBlindZones((prev) => [res.zone!, ...prev]);
      showToast(`'${label}' kör bölgesi şu anki konumunla kaydedildi.`);
    } else {
      showToast(res.error ?? 'Kör bölge eklenemedi.');
    }
  };

  const handleDeleteBlindZone = (id: string) => {
    setBlindZones((prev) => prev.filter((z) => z.id !== id));
    if (isAuthenticated) {
      void deleteBlindZoneInSupabase(id);
    }
    showToast('Kör bölge kaldırıldı.');
  };

  const handleUpdateProfile = (updates: Partial<CurrentUserProfile>) => {
    const nextUser = { ...user, ...updates };
    userRef.current = nextUser;
    setUser(nextUser);
    if (isAuthenticated) {
      void updateUserProfileInSupabase(nextUser, radiusMeters).then(() => {
        if (isVisibleRef.current) {
          void persistPresenceToSupabase({ userOverride: nextUser, isVisible: true });
        }
      });
    }
    showToast('Profil bilgilerin güncellendi.');
  };

  const handleChangeRadius = (nextRadius: RadiusMeters) => {
    radiusMetersRef.current = nextRadius;
    setRadiusMeters(nextRadius);
    if (isAuthenticated) {
      void updateUserProfileInSupabase(user, nextRadius);
      if (isVisibleRef.current) {
        void persistPresenceToSupabase({ radiusMeters: nextRadius, isVisible: true }).then(() =>
          refreshNearbyProfiles({ radiusOverride: nextRadius, syncOwnFirst: false })
        );
      }
    }
    const label = nextRadius >= 1000 ? `${nextRadius / 1000} km` : `${nextRadius} m`;
    showToast(`Radar yarıçapı ${label} olarak ayarlandı.`);
  };

  const handleToggleSelectiveVisibility = () => {
    const next = !selectiveVisibilityEnabled;
    setSelectiveVisibilityEnabled(next);
    saveSelectiveVisibilityPref(next);
    showToast(
      next
        ? 'Seçici Görünürlük açıldı — Yalnızca Tanışalım dediğin kişiler seni görebilir.'
        : 'Seçici Görünürlük kapatıldı.'
    );
  };

  const handleLogout = async () => {
    if (isAuthenticated && user.id) {
      await clearMyLocationInSupabase(user.id);
      await signOutAccount();
    }
    setAuthSession(null);
    isVisibleRef.current = false;
    setIsVisible(false);
    setProfiles([]);
    savePersistedVisibility(false);
    setActiveMatchId(null);
    setCelebrationMatch(null);
    setReportTarget(null);
    setActiveTab('radar');
    showToast('Oturum kapatıldı.');
  };

  const handleDeactivateAccount = async (mode: 'freeze' | 'delete') => {
    if (mode === 'freeze') {
      if (isAuthenticated && user.id) {
        await clearMyLocationInSupabase(user.id);
      }
      setIsVisible(false);
      savePersistedVisibility(false);
      showToast('Hesabın geçici olarak donduruldu. Görünürlüğün ve konumun kapatıldı.');
      return;
    }

    // Hard Delete: delete public.profiles row & sign out + clear local keys
    if (isAuthenticated && user.id) {
      await deleteAccountProfileAndSignOut(user.id);
    }
    try {
      window.localStorage.removeItem(NOTIF_STORAGE_KEY);
      window.localStorage.removeItem(CHAT_SAFETY_ACK_STORAGE_KEY);
      window.localStorage.removeItem(FEEDBACK_STORAGE_KEY);
    } catch {
      // ignore
    }
    setAuthSession(null);
    setUser(createEmptyUserProfile());
    setIsVisible(false);
    savePersistedVisibility(false);
    setMatches([]);
    setBlindZones([]);
    setActiveMatchId(null);
    setActiveTab('radar');
    showToast('Hesabın ve tüm profil verilerin kalıcı olarak silindi.');
  };

  const blockedUsersSummary = useMemo(
    () =>
      blockedIds.map((id) => {
        const found = profiles.find((p) => p.id === id);
        return {
          id,
          displayName: found?.firstName ?? 'Engellenen Kullanıcı',
          areaLabel: found?.areaLabel ?? '',
        };
      }),
    [blockedIds, profiles]
  );

  return (
    <div className="min-h-[100dvh] w-full max-w-[100vw] overflow-x-hidden bg-[#050710] sm:bg-[radial-gradient(circle_at_top_left,_rgba(0,229,255,0.09),_transparent_45%),radial-gradient(circle_at_bottom_right,_rgba(236,72,153,0.09),_transparent_45%)] flex items-center justify-center sm:py-4">
      <div className="relative w-full max-w-[430px] min-h-[100dvh] h-[100dvh] sm:min-h-0 sm:h-[min(860px,calc(100dvh-2rem))] sm:rounded-[32px] bg-[#070913] sm:border sm:border-white/10 sm:shadow-[0_24px_80px_rgba(0,0,0,0.75)] flex flex-col overflow-hidden">
        <OfflineIndicator />

        {toastMessage && (
          <div
            role="status"
            aria-live="polite"
            className="pointer-events-none absolute bottom-20 inset-x-4 z-50 flex justify-center animate-toast-enter"
          >
            <div className="rounded-2xl glass-surface border-[#00E5FF]/25 px-4 py-2.5 text-xs font-medium text-[#F8FAFC] shadow-neon-cyan text-center leading-relaxed">
              {toastMessage}
            </div>
          </div>
        )}

        {authLoading ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-3.5 bg-[#070913]">
            <div className="w-20 h-20 rounded-[24px] p-[2.5px] bg-neon-gradient shadow-neon-dual overflow-hidden">
              <img
                src="/logo.png"
                alt="Karşılaş"
                className="w-full h-full object-cover rounded-[21px]"
              />
            </div>
            <p className="text-xs text-[#94A3B8]">Oturum kontrol ediliyor...</p>
          </div>
        ) : passwordRecoveryMode ? (
          <PasswordRecoveryScreen
            onSuccess={handlePasswordRecoverySuccess}
            onCancelToLogin={handleCancelPasswordRecovery}
          />
        ) : !authSession && !introDone && !recoveryAuthError ? (
          <IntroOnboardingScreen onComplete={handleCompleteIntro} />
        ) : !authSession ? (
          <AuthScreen
            initialTab={authInitialTab}
            initialError={recoveryAuthError}
            onClearInitialError={() => setRecoveryAuthError(null)}
            onAuthenticated={(session) => void handleAuthenticated(session)}
            onSignedUp={(session) => void handleSignedUp(session)}
            onBeginSignUp={() => {
              isSigningUpRef.current = true;
            }}
            onSignUpFailed={() => {
              isSigningUpRef.current = false;
            }}
          />
        ) : pendingPhotoSetup ? (
          <ProfilePhotoSetupScreen
            session={authSession}
            onComplete={(updatedSession, count) =>
              void handleCompletePhotoSetup(updatedSession, count)
            }
          />
        ) : !user.onboardingCompleted ? (
          <OnboardingFlow
            initialUser={user}
            useSupabaseStorage={true}
            onComplete={(completedUser) => void handleCompleteOnboarding(completedUser)}
          />
        ) : (
          <>
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              {activeTab === 'radar' && (
                <RadarScreen
                  isVisible={isVisible}
                  liveLocationLabel={liveLocationLabel}
                  isLocating={isLocating}
                  activeBlindZoneLabel={activeBlindZoneLabel}
                  locationPermissionDenied={locationPermissionDenied}
                  intentFilter={intentFilter}
                  queue={discoveryQueue}
                  canRewind={passedIds.length > 0}
                  proximityToast={proximityToast}
                  onToggleVisibility={handleToggleVisibility}
                  onRetryLocationPermission={handleRetryLocationPermission}
                  onSelectIntentFilter={(nextCategory) => {
                    intentFilterRef.current = nextCategory;
                    setIntentFilter(nextCategory);
                    if (isVisibleRef.current && isAuthenticated) {
                      void refreshNearbyProfiles({
                        categoryOverride: nextCategory,
                        syncOwnFirst: false,
                      });
                    }
                  }}
                  onPass={handlePass}
                  onWave={(id) => void handleWave(id)}
                  onRewind={handleRewindLastPass}
                  onRefreshQueue={() => {
                    void handleRefreshRadar();
                  }}
                  onOpenBlindZones={() => setActiveTab('profile')}
                  onDismissProximityToast={() => setProximityToast(null)}
                  onClickProximityToast={() => {
                    setIntentFilter('all');
                    setProximityToast(null);
                  }}
                />
              )}

              {activeTab === 'chat' && (
                <ChatScreen
                  matches={matches}
                  profiles={profiles}
                  activeMatchId={activeMatchId}
                  expiredPurgedMatchName={expiredPurgedMatchName}
                  currentUserId={user.id}
                  now={now}
                  onSelectMatch={(matchId) => {
                    setExpiredPurgedMatchName(null);
                    setActiveMatchId(matchId);
                    if (matchId) {
                      setMatches((prev) =>
                        prev.map((m) => (m.id === matchId ? { ...m, unreadCount: 0 } : m))
                      );
                    }
                  }}
                  onDismissExpiredNotice={() => setExpiredPurgedMatchName(null)}
                  onSendMessage={(matchId, text) => void handleSendMessage(matchId, text)}
                  onReportMatch={(match) =>
                    setReportTarget({
                      id: match.profileId,
                      name: match.displayName,
                      matchId: match.id,
                    })
                  }
                  onGoToRadar={() => setActiveTab('radar')}
                />
              )}

              {activeTab === 'profile' && (
                <ProfileScreen
                  user={user}
                  accountEmail={authSession.email}
                  radiusMeters={radiusMeters}
                  selectiveVisibilityEnabled={selectiveVisibilityEnabled}
                  blindZones={blindZones}
                  blockedUsers={blockedUsersSummary}
                  notificationPrefs={notificationPrefs}
                  onUpdateProfile={handleUpdateProfile}
                  onChangeRadius={handleChangeRadius}
                  onToggleSelectiveVisibility={handleToggleSelectiveVisibility}
                  onAddCurrentLocationBlindZone={handleAddCurrentLocationBlindZone}
                  onDeleteBlindZone={handleDeleteBlindZone}
                  onUnblockUser={(id) => {
                    setBlockedIds((prev) => prev.filter((item) => item !== id));
                    showToast('Kullanıcının engeli kaldırıldı.');
                  }}
                  onUpdateNotificationPrefs={(next) => {
                    setNotificationPrefs(next);
                    saveNotificationPrefs(next);
                  }}
                  onDeactivateAccount={(mode) => void handleDeactivateAccount(mode)}
                  onNotify={showToast}
                  onBackToRadar={() => setActiveTab('radar')}
                  onLogout={() => void handleLogout()}
                />
              )}
            </div>

            {/* Pinned 3-Tab Bottom Navigation */}
            <nav
              aria-label="Ana gezinme"
              data-testid="bottom-nav"
              className="border-t border-white/[0.08] bg-[#070913]/95 backdrop-blur-md px-2 pt-1.5 pb-safe grid grid-cols-3 shrink-0 z-30"
            >
              {(
                [
                  { id: 'radar', label: 'Radar', Icon: Radio },
                  { id: 'chat', label: 'Sohbet', Icon: MessageCircle },
                  { id: 'profile', label: 'Profil', Icon: User },
                ] as const
              ).map(({ id, label, Icon }) => {
                const active = activeTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    data-testid={`nav-tab-${id}`}
                    aria-current={active ? 'page' : undefined}
                    onClick={() => setActiveTab(id)}
                    className={`relative min-h-[48px] rounded-xl flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
                      active ? 'text-[#00E5FF]' : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                    }`}
                  >
                    <div className="relative">
                      <Icon className="w-5 h-5" strokeWidth={active ? 2.4 : 1.9} />
                      {id === 'chat' && totalUnreadCount > 0 && (
                        <span className="absolute -top-1 -right-2 min-w-[16px] h-4 px-1 rounded-full bg-[#EC4899] text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                          {totalUnreadCount}
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] font-semibold">{label}</span>
                  </button>
                );
              })}
            </nav>

            {celebrationMatch && (
              <MatchCelebrationModal
                match={celebrationMatch}
                onStartChat={(matchId) => {
                  setCelebrationMatch(null);
                  setActiveTab('chat');
                  setActiveMatchId(matchId);
                }}
                onContinueRadar={() => setCelebrationMatch(null)}
              />
            )}

            {reportTarget && (
              <ReportSheet
                targetName={reportTarget.name}
                onSubmit={(category) => void handleSubmitReport(category)}
                onClose={() => setReportTarget(null)}
              />
            )}
          </>
        )}

        {!passwordRecoveryMode && (introDone || Boolean(authSession)) && (
          <PWAInstallBanner
            hasBottomNav={Boolean(
              !authLoading && authSession && !pendingPhotoSetup && user.onboardingCompleted
            )}
          />
        )}
      </div>
    </div>
  );
}
