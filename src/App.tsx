import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bell, MessageCircle, Radio, User } from 'lucide-react';
import type {
  AppNotification,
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
  TopBannerNotification,
} from './types/radar';
import {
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
  syncGoogleSessionStorage,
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
  findPresetAvatar,
  formatPresetAvatarValue,
  getDefaultAvatarForGender,
  loadSelectiveVisibilityPref,
  saveSelectiveVisibilityPref,
} from './services/complianceService';
import { resolveUploadedPhotoUrl } from './services/avatarUrlService';
import { supabase } from './lib/supabase';
import { auth as firebaseAuth } from './lib/firebase';
import { toSupabaseUuid } from './utils/userId';
import {
  addBlindZoneInSupabase,
  blockAndReportUserInSupabase,
  blockUserInSupabase,
  clearMyLocationInSupabase,
  deleteAccountProfileAndSignOut,
  deleteBlindZoneInSupabase,
  ensureUserProfileUpsert,
  fetchActiveMatchesFromSupabase,
  fetchBlindZonesFromSupabase,
  fetchBlockedUserIdsFromSupabase,
  fetchMatchMessagesFromSupabase,
  fetchNearbyActiveUsersCountRpc,
  fetchNearbyUsersViaRpc,
  persistUserLocationToProfiles,
  reportUserInSupabase,
  sendMessageToSupabase,
  swipeUserRpc,
  undoLastPassInSupabase,
  updateUserProfileInSupabase,
} from './services/betaSupabaseService';
import {
  formatChatListLastMessagePreview,
  sanitizeChatImageUrl,
} from './services/chatPhotoService';
import {
  formatReportReasonPayload,
  type ChatReportReasonId,
} from './services/chatSafetyService';
import {
  NEARBY_COUNT_POLL_INTERVAL_MS,
  PRESENCE_HEARTBEAT_INTERVAL_MS,
  RADAR_POLL_INTERVAL_MS,
  sanitizeProfilePhotoUrls,
  type NearbyCountPermissionState,
} from './services/radarDiscoveryService';
import { AuthScreen } from './components/AuthScreen';
import { IntroOnboardingScreen } from './components/IntroOnboardingScreen';
import { PasswordRecoveryScreen } from './components/PasswordRecoveryScreen';
import { ProfilePhotoSetupScreen } from './components/ProfilePhotoSetupScreen';
import { OnboardingFlow } from './components/OnboardingFlow';
import { RadarScreen } from './components/RadarScreen';
import { SplashScreen } from './components/SplashScreen';
import { CHAT_SAFETY_ACK_STORAGE_KEY, ChatScreen } from './components/ChatScreen';
import { NotificationsScreen } from './components/NotificationsScreen';
import { TopNotificationBanner } from './components/TopNotificationBanner';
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
import { playNotificationChime } from './services/notificationSoundService';
import {
  computeUnreadNotificationCount,
  createNotificationInSupabase,
  dedupeAndPrependNotification,
  enrichSingleNotificationRow,
  ensureMatchOnAcceptRequest,
  fetchNotificationsFromSupabase,
  getCountdownWarningThreshold,
  markAllNotificationsReadInSupabase,
  markNotificationReadInSupabase,
  respondToMeetupRequestInSupabase,
  truncateNotificationBody,
  type RawNotificationRow,
} from './services/notificationService';
import { useTheme } from './hooks/useTheme';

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
      navigator.vibrate(100);
    }
    if (
      typeof document !== 'undefined' &&
      document.visibilityState === 'hidden' &&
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
  const defaultAvatar = getDefaultAvatarForGender(session.gender);
  const resolvedPhotos = sanitizeProfilePhotoUrls(session.photoUrls, session.avatarUrl, 3);
  const savedPreset = resolvedPhotos.length === 0 ? findPresetAvatar(session.avatarUrl) : null;
  const photoSources =
    resolvedPhotos.length > 0 ? resolvedPhotos : [savedPreset?.src ?? defaultAvatar.src];

  return {
    id: toSupabaseUuid(session.userId),
    firstName: session.nickname,
    lastInitial: '',
    age: session.age,
    birthDate: session.birthDate,
    gender: session.gender,
    occupation: session.profession,
    selectedAvatarId: resolvedPhotos.length === 0 ? (savedPreset?.id ?? null) : null,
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
  const { themePreference, setThemePreference } = useTheme();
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

  const [showLaunchSplash, setShowLaunchSplash] = useState<boolean>(true);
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
  const [isRefreshingLocation, setIsRefreshingLocation] = useState<boolean>(false);
  const [refreshingLocationSource, setRefreshingLocationSource] = useState<
    'location' | 'status' | null
  >(null);
  const [isRefreshingRadar, setIsRefreshingRadar] = useState<boolean>(false);
  const [nearbyActiveCount, setNearbyActiveCount] = useState<number | null>(null);
  const [nearbyCountPermission, setNearbyCountPermission] =
    useState<NearbyCountPermissionState>('unknown');
  const countCoordsRef = useRef<{ lat: number; lng: number } | null>(null);
  const countRealtimeTimerRef = useRef<number | null>(null);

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

  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [notificationsLoading, setNotificationsLoading] = useState<boolean>(false);
  const [topBanner, setTopBanner] = useState<TopBannerNotification | null>(null);
  const topBannerTimerRef = useRef<number | null>(null);
  const firedCountdownWarningsRef = useRef<Set<string>>(new Set());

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
  const matchesRef = useRef<MatchThread[]>(matches);
  matchesRef.current = matches;
  const realtimeRefreshTimerRef = useRef<number | null>(null);
  const isAuthenticated = Boolean(authSession?.userId);

  const showToast = useCallback((message: string, durationMs = 3800) => {
    setToastMessage(message);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    const effectiveDuration = durationMs === 0 ? 15000 : durationMs;
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
    }, effectiveDuration);
  }, []);

  const presentInAppNotification = useCallback(
    (
      banner: TopBannerNotification,
      options?: {
        category?: 'match' | 'message' | 'countdown';
        soundVariant?: 'default' | 'urgent';
      }
    ) => {
      const prefs = notifPrefsRef.current;
      if (!prefs.enabled) return;
      if (options?.category === 'match' && !prefs.newMatches) return;
      if (options?.category === 'message' && !prefs.messages) return;
      if (options?.category === 'countdown' && !prefs.radarTimerReminder) return;

      setTopBanner(banner);
      if (topBannerTimerRef.current) {
        window.clearTimeout(topBannerTimerRef.current);
      }
      topBannerTimerRef.current = window.setTimeout(() => {
        setTopBanner(null);
      }, 5000);

      if (prefs.soundEnabled) {
        playNotificationChime(options?.soundVariant ?? 'default');
      }

      triggerBrowserNotification(banner.title, banner.body);
    },
    []
  );

  const hydrateLiveUserData = useCallback(async (session: AuthSession) => {
    const nextProfile = userProfileFromSession(session);
    userRef.current = nextProfile;
    setUser(nextProfile);
    if (session.radiusMeters) {
      radiusMetersRef.current = session.radiusMeters;
      setRadiusMeters(session.radiusMeters);
    }

    setNotificationsLoading(true);
    const [zones, activeMatches, loadedNotifications, loadedBlockedIds] = await Promise.all([
      fetchBlindZonesFromSupabase(session.userId),
      fetchActiveMatchesFromSupabase(session.userId),
      fetchNotificationsFromSupabase(session.userId),
      fetchBlockedUserIdsFromSupabase(session.userId),
    ]);
    setNotificationsLoading(false);

    if (zones) setBlindZones(zones);
    if (activeMatches) setMatches(activeMatches);
    if (loadedNotifications) setNotifications(loadedNotifications);
    if (loadedBlockedIds) setBlockedIds(loadedBlockedIds);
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
        setNotifications([]);
        setTopBanner(null);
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

  // 2. Persist Current User Live GPS Coordinates & Active Heartbeat to `public.profiles`
  const persistLocationToSupabase = useCallback(
    async (
      coordOverride?: LiveGpsCoordinate,
      options?: { isVisibleOverride?: boolean }
    ) => {
      const uid = userRef.current.id || authSession?.userId;
      if (!uid) return;
      const target = coordOverride ?? liveCoordsRef.current;
      const nextVisible = options?.isVisibleOverride ?? isVisibleRef.current;
      await persistUserLocationToProfiles({
        userId: uid,
        lat: target.lat,
        lng: target.lng,
        isVisible: nextVisible,
      });
    },
    [authSession?.userId]
  );

  // 3b. Secure Aggregate Nearby Active Users Count via SECURITY DEFINER RPC (`get_nearby_active_users_count`)
  // Runs using real browser coordinates even when visibility is OFF (never exposes profiles or coordinates).
  const refreshNearbyActiveCount = useCallback(
    async (options?: { coords?: { lat: number; lng: number }; radiusOverride?: RadiusMeters }) => {
      const uid = userRef.current.id || authSession?.userId;
      if (!uid) return;

      const targetCoords =
        options?.coords ??
        countCoordsRef.current ??
        (liveCoordsRef.current.source === 'gps'
          ? { lat: liveCoordsRef.current.lat, lng: liveCoordsRef.current.lng }
          : null);

      if (!targetCoords) return;

      const activeRadius = options?.radiusOverride ?? radiusMetersRef.current;
      const count = await fetchNearbyActiveUsersCountRpc({
        lat: targetCoords.lat,
        lng: targetCoords.lng,
        radiusMeters: activeRadius,
      });

      setNearbyActiveCount(count);
    },
    [authSession?.userId]
  );

  // 3. Live Nearby User Discovery via updated RPC (`get_nearby_active_users` + `get_nearby_active_users_count`)
  const refreshNearbyProfiles = useCallback(
    async (options?: {
      coords?: LiveGpsCoordinate;
      syncOwnFirst?: boolean;
      radiusOverride?: RadiusMeters;
    }) => {
      const uid = userRef.current.id || authSession?.userId;
      if (!isVisibleRef.current || !uid) return;

      const activeCoords = options?.coords ?? liveCoordsRef.current;
      const activeRadius = options?.radiusOverride ?? radiusMetersRef.current;

      if (options?.syncOwnFirst) {
        await persistUserLocationToProfiles({
          userId: uid,
          lat: activeCoords.lat,
          lng: activeCoords.lng,
          isVisible: true,
        });
      }

      const [nearby] = await Promise.all([
        fetchNearbyUsersViaRpc({
          currentUserId: uid,
          lat: activeCoords.lat,
          lng: activeCoords.lng,
          radiusMeters: activeRadius,
        }),
        refreshNearbyActiveCount({
          coords: activeCoords,
          radiusOverride: activeRadius,
        }),
      ]);
      setProfiles(nearby);
    },
    [authSession?.userId, refreshNearbyActiveCount]
  );

  const syncGpsCoordinate = useCallback(
    async (
      coord: LiveGpsCoordinate,
      options?: { fetchAfter?: boolean; forceGeocode?: boolean }
    ) => {
      liveCoordsRef.current = coord;
      if (coord.source === 'gps') {
        countCoordsRef.current = { lat: coord.lat, lng: coord.lng };
        setNearbyCountPermission('granted');
      }
      setLiveCoords(coord);
      setIsLocating(false);
      setLocationPermissionDenied(false);

      const prevGeocode = lastGeocodedCoordRef.current;
      if (
        options?.forceGeocode ||
        !prevGeocode ||
        calculateHaversineDistanceMeters(prevGeocode, coord) > 150
      ) {
        lastGeocodedCoordRef.current = { lat: coord.lat, lng: coord.lng };
        const district = await reverseGeocodeCoordinates(coord.lat, coord.lng);
        liveLocationLabelRef.current = district;
        setLiveLocationLabel(district);
      }

      if (isAuthenticated && isVisibleRef.current) {
        await persistLocationToSupabase(coord, { isVisibleOverride: true });
        if (options?.fetchAfter !== false) {
          await refreshNearbyProfiles({ coords: coord, syncOwnFirst: false });
        } else if (coord.source === 'gps') {
          await refreshNearbyActiveCount({ coords: coord });
        }
      } else if (isAuthenticated && coord.source === 'gps') {
        await persistLocationToSupabase(coord, { isVisibleOverride: false });
        await refreshNearbyActiveCount({ coords: coord });
      }
    },
    [isAuthenticated, persistLocationToSupabase, refreshNearbyProfiles, refreshNearbyActiveCount]
  );

  // Silent geolocation permission probe & 20s aggregate count polling (active even when visibility is OFF)
  useEffect(() => {
    if (!isAuthenticated || !authSession?.userId) return;
    let cancelled = false;
    let permStatusObj: PermissionStatus | null = null;

    const readCoordsSilentlyAndFetchCount = async () => {
      const posRes = await requestCurrentGpsPosition();
      if (cancelled) return;
      if (posRes.ok && posRes.coord) {
        countCoordsRef.current = { lat: posRes.coord.lat, lng: posRes.coord.lng };
        setNearbyCountPermission('granted');
        setLocationPermissionDenied(false);

        const prevGeocode = lastGeocodedCoordRef.current;
        if (
          !prevGeocode ||
          calculateHaversineDistanceMeters(prevGeocode, posRes.coord) > 150
        ) {
          lastGeocodedCoordRef.current = { lat: posRes.coord.lat, lng: posRes.coord.lng };
          const district = await reverseGeocodeCoordinates(posRes.coord.lat, posRes.coord.lng);
          if (!cancelled) {
            liveLocationLabelRef.current = district;
            setLiveLocationLabel(district);
          }
        }

        await refreshNearbyActiveCount({ coords: posRes.coord });
      } else if (posRes.errorReason === 'permission_denied') {
        countCoordsRef.current = null;
        setNearbyCountPermission('denied');
        setNearbyActiveCount(null);
      }
    };

    const inspectPermission = async () => {
      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        setNearbyCountPermission('denied');
        return;
      }

      if (navigator.permissions && typeof navigator.permissions.query === 'function') {
        try {
          const status = await navigator.permissions.query({
            name: 'geolocation' as PermissionName,
          });
          if (cancelled) return;
          permStatusObj = status;

          const applyPermissionState = (state: PermissionState) => {
            if (cancelled) return;
            if (state === 'granted') {
              setNearbyCountPermission('granted');
              void readCoordsSilentlyAndFetchCount();
            } else if (state === 'denied') {
              countCoordsRef.current = null;
              setNearbyCountPermission('denied');
              setNearbyActiveCount(null);
            } else {
              if (countCoordsRef.current) {
                setNearbyCountPermission('granted');
                void refreshNearbyActiveCount();
              } else {
                setNearbyCountPermission('prompt');
                setNearbyActiveCount(null);
              }
            }
          };

          applyPermissionState(status.state);
          status.onchange = () => applyPermissionState(status.state);
          return;
        } catch {
          // Permissions API unavailable in some Safari/iOS WebViews; fall back cleanly
        }
      }

      if (countCoordsRef.current || liveCoordsRef.current.source === 'gps') {
        setNearbyCountPermission('granted');
        void refreshNearbyActiveCount();
      } else if (isVisibleRef.current) {
        void readCoordsSilentlyAndFetchCount();
      } else {
        setNearbyCountPermission('prompt');
      }
    };

    void inspectPermission();

    const pollTimer = window.setInterval(() => {
      if (cancelled) return;
      if (countCoordsRef.current || liveCoordsRef.current.source === 'gps') {
        void refreshNearbyActiveCount();
      }
    }, NEARBY_COUNT_POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(pollTimer);
      if (permStatusObj) {
        permStatusObj.onchange = null;
      }
    };
  }, [isAuthenticated, authSession?.userId, refreshNearbyActiveCount]);

  // Re-fetch nearby active users count whenever the selected radar radius changes (including profile hydration)
  useEffect(() => {
    if (!isAuthenticated || !authSession?.userId) return;
    if (countCoordsRef.current || liveCoordsRef.current.source === 'gps') {
      void refreshNearbyActiveCount({ radiusOverride: radiusMeters });
    }
  }, [isAuthenticated, authSession?.userId, radiusMeters, refreshNearbyActiveCount]);

  // Automatic 60-second location & presence refresh while app is open and location is active
  useEffect(() => {
    if (!isAuthenticated || !authSession?.userId) return;
    if (!isVisible && nearbyCountPermission !== 'granted') return;

    let cancelled = false;
    const autoLocationTimer = window.setInterval(() => {
      if (cancelled) return;
      void requestCurrentGpsPosition({ forceFresh: true }).then(async (posRes) => {
        if (cancelled) return;
        const coord = posRes.ok && posRes.coord ? posRes.coord : liveCoordsRef.current;
        if (!Number.isFinite(coord.lat) || !Number.isFinite(coord.lng)) return;

        if (posRes.ok && posRes.coord) {
          liveCoordsRef.current = posRes.coord;
          countCoordsRef.current = { lat: posRes.coord.lat, lng: posRes.coord.lng };
          setLiveCoords(posRes.coord);
          setNearbyCountPermission('granted');

          const prevGeocode = lastGeocodedCoordRef.current;
          if (
            !prevGeocode ||
            calculateHaversineDistanceMeters(prevGeocode, posRes.coord) > 50
          ) {
            lastGeocodedCoordRef.current = { lat: posRes.coord.lat, lng: posRes.coord.lng };
            const district = await reverseGeocodeCoordinates(posRes.coord.lat, posRes.coord.lng);
            if (!cancelled) {
              liveLocationLabelRef.current = district;
              setLiveLocationLabel(district);
            }
          }
        }

        if (cancelled) return;
        await persistLocationToSupabase(coord, { isVisibleOverride: isVisibleRef.current });
        if (cancelled) return;

        if (isVisibleRef.current) {
          await refreshNearbyProfiles({ coords: coord, syncOwnFirst: false });
        } else {
          await refreshNearbyActiveCount({ coords: coord });
        }
      });
    }, PRESENCE_HEARTBEAT_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(autoLocationTimer);
    };
  }, [
    isAuthenticated,
    authSession?.userId,
    isVisible,
    nearbyCountPermission,
    persistLocationToSupabase,
    refreshNearbyProfiles,
    refreshNearbyActiveCount,
  ]);

  // Watch GPS live updates while visible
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
          void refreshNearbyProfiles({ syncOwnFirst: true });
        }
      },
    });

    return () => {
      cancelled = true;
      stopWatch();
    };
  }, [isVisible, isAuthenticated, syncGpsCoordinate, refreshNearbyProfiles]);

  // On Radar mount (with Visibility ON) & every 15 seconds while visible: upsert location + fetch nearby users
  useEffect(() => {
    if (!isVisible || !isAuthenticated || !authSession?.userId) return;
    let cancelled = false;

    const runInitialMountSync = async () => {
      const posRes = await requestCurrentGpsPosition();
      if (cancelled || !isVisibleRef.current) return;
      const coord = posRes.ok && posRes.coord ? posRes.coord : liveCoordsRef.current;
      if (posRes.ok && posRes.coord) {
        liveCoordsRef.current = posRes.coord;
        countCoordsRef.current = { lat: posRes.coord.lat, lng: posRes.coord.lng };
        setNearbyCountPermission('granted');
        setLiveCoords(posRes.coord);
      }
      await refreshNearbyProfiles({ coords: coord, syncOwnFirst: true });
    };

    void runInitialMountSync();

    const timer = window.setInterval(() => {
      void refreshNearbyProfiles({ syncOwnFirst: false });
    }, RADAR_POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [isVisible, isAuthenticated, authSession?.userId, refreshNearbyProfiles]);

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

  // 5. Supabase Realtime Subscription (`public.user_locations` + `matches` + `messages`)
  useEffect(() => {
    if (!isAuthenticated || !authSession?.userId) return;
    const currentUid = toSupabaseUuid(authSession.userId);
    if (!currentUid) return;

    const channel = supabase.channel('karsilas-live');

    // Subscribe to live presence/location updates on `public.profiles` and `public.user_locations`
    const handleRemotePresenceChange = (changedUid: string) => {
      if (changedUid && changedUid === currentUid) return;

      // Always update the local-area aggregate count in real time (even while invisible)
      if (countCoordsRef.current || liveCoordsRef.current.source === 'gps') {
        if (countRealtimeTimerRef.current) {
          window.clearTimeout(countRealtimeTimerRef.current);
        }
        countRealtimeTimerRef.current = window.setTimeout(() => {
          void refreshNearbyActiveCount();
        }, 400);
      }

      if (!isVisibleRef.current) return;

      if (realtimeRefreshTimerRef.current) {
        window.clearTimeout(realtimeRefreshTimerRef.current);
      }
      realtimeRefreshTimerRef.current = window.setTimeout(() => {
        void refreshNearbyProfiles({ syncOwnFirst: false });
      }, 350);
    };

    channel.on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'profiles' },
      (payload) => {
        const changed = (payload.new || payload.old) as { id?: string } | undefined;
        handleRemotePresenceChange(String(changed?.id ?? ''));
      }
    );

    channel.on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'user_locations' },
      (payload) => {
        const changed = (payload.new || payload.old) as
          | { user_id?: string; id?: string }
          | undefined;
        handleRemotePresenceChange(String(changed?.user_id ?? changed?.id ?? ''));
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
            | {
                id?: string;
                match_id?: string;
                sender_id?: string;
                body?: string | null;
                image_url?: string | null;
                created_at?: string;
              }
            | undefined;
          if (!row?.id || !row.match_id) return;

          const body = String(row.body ?? '');
          const imageUrl = sanitizeChatImageUrl(row.image_url);
          const createdAt = row.created_at ? Date.parse(row.created_at) : Date.now();
          const scamScan = body ? detectScamOrOffPlatformContent(body) : { detected: false };

          setMatches((prev) =>
            prev.map((match) => {
              if (match.id !== row.match_id) return match;
              if (match.messages.some((m) => m.id === String(row.id))) {
                return match;
              }
              const anomalyScan = body
                ? scanMessageForAnomaly(body, match.createdAt, createdAt)
                : { triggered: false, matchedTriggers: [] as string[], warningText: undefined };
              const incoming: ChatMessage = {
                id: String(row.id),
                senderId: String(row.sender_id ?? ''),
                text: body,
                imageUrl,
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
            triggerBrowserNotification(
              'Karşılaş',
              imageUrl
                ? '30 dakikalık sohbetinden yeni bir fotoğraf geldi.'
                : '30 dakikalık sohbetinden yeni bir mesaj var.'
            );
          }
        }
      );
    }

    // Global Real-Time Notifications subscription (`public.notifications` INSERT for current user)
    channel.on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'notifications',
        filter: `user_id=eq.${currentUid}`,
      },
      (payload) => {
        const raw = payload.new as RawNotificationRow | undefined;
        if (!raw?.id || raw.user_id !== currentUid) return;

        void enrichSingleNotificationRow(raw).then((enriched) => {
          setNotifications((prev) => dedupeAndPrependNotification(prev, enriched));

          const category =
            enriched.type === 'message'
              ? 'message'
              : enriched.type === 'countdown_warning'
                ? 'countdown'
                : 'match';

          presentInAppNotification(
            {
              id: `banner_${enriched.id}`,
              type: enriched.type,
              title: enriched.title,
              body: enriched.body,
              avatarUrl: enriched.actorAvatarUrl,
              referenceId: enriched.referenceId,
              notificationId: enriched.id,
            },
            { category }
          );

          if (enriched.type === 'match') {
            void fetchActiveMatchesFromSupabase(currentUid).then((fresh) => {
              if (!fresh) return;
              setMatches((prev) => {
                const msgByMatch = new Map(prev.map((m) => [m.id, m.messages]));
                return fresh.map((item) => ({
                  ...item,
                  messages: msgByMatch.get(item.id) ?? item.messages,
                }));
              });
            });
          }
        });
      }
    );

    channel.subscribe();

    return () => {
      if (realtimeRefreshTimerRef.current) {
        window.clearTimeout(realtimeRefreshTimerRef.current);
      }
      if (countRealtimeTimerRef.current) {
        window.clearTimeout(countRealtimeTimerRef.current);
      }
      void supabase.removeChannel(channel);
    };
  }, [
    isAuthenticated,
    authSession?.userId,
    activeMatchId,
    refreshNearbyProfiles,
    refreshNearbyActiveCount,
    presentInAppNotification,
  ]);

  // 6. 1-Second Clock for 30-Minute Ephemeral Chat Auto-Purge & 5m / 1m Critical Countdown Warnings
  useEffect(() => {
    const interval = window.setInterval(() => {
      const tick = Date.now();
      setNow(tick);

      for (const match of matchesRef.current) {
        const remainingMs = match.expiresAt - tick;
        const threshold = getCountdownWarningThreshold(remainingMs);
        if (threshold !== null) {
          const warnKey = `${match.id}:${threshold}`;
          if (!firedCountdownWarningsRef.current.has(warnKey)) {
            firedCountdownWarningsRef.current.add(warnKey);
            presentInAppNotification(
              {
                id: `countdown_${warnKey}`,
                type: 'countdown_warning',
                title: threshold === 1 ? 'Son 1 dakika!' : 'Sohbet süresi azalıyor',
                body:
                  threshold === 1
                    ? `${match.displayName} ile sohbetinin bitmesine 1 dakika kaldı.`
                    : `${match.displayName} ile sohbetinin bitmesine 5 dakika kaldı.`,
                avatarUrl: match.avatarSrc,
                referenceId: match.id,
              },
              {
                category: 'countdown',
                soundVariant: threshold === 1 ? 'urgent' : 'default',
              }
            );
          }
        }
      }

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
  }, [activeMatchId, presentInAppNotification]);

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

  const unreadNotificationsCount = useMemo(
    () => computeUnreadNotificationCount(notifications),
    [notifications]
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
        birthDate: completedUser.birthDate,
        age: completedUser.age,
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

  // Tap-to-Refresh Header Location / Active Status Pill with crisp loading & completion feedback
  const handleRefreshLocation = async (source: 'location' | 'status' = 'location') => {
    if (isRefreshingLocation) return;
    setIsRefreshingLocation(true);
    setRefreshingLocationSource(source);
    showToast('Konum güncelleniyor...', 0);
    const startMs = Date.now();

    try {
      const posRes = await requestCurrentGpsPosition({ forceFresh: true });
      if (!posRes.ok || !posRes.coord) {
        if (posRes.errorReason === 'permission_denied') {
          setNearbyCountPermission('denied');
          if (isVisibleRef.current) {
            setLocationPermissionDenied(true);
            isVisibleRef.current = false;
            setIsVisible(false);
            savePersistedVisibility(false);
            if (userRef.current.id) {
              void clearMyLocationInSupabase(userRef.current.id);
            }
          }
        }
        showToast('Konum güncellenemedi. Konum iznini kontrol et.', 3200);
        return;
      }

      await syncGpsCoordinate(posRes.coord, {
        fetchAfter: isVisibleRef.current,
        forceGeocode: true,
      });
      showToast('Konum güncellendi', 2500);
    } catch {
      showToast('Konum güncellenemedi. Konum iznini kontrol et.', 3200);
    } finally {
      const elapsed = Date.now() - startMs;
      if (elapsed < 350) {
        await new Promise((resolve) => window.setTimeout(resolve, 350 - elapsed));
      }
      setIsRefreshingLocation(false);
      setRefreshingLocationSource(null);
    }
  };

  // Clean Spin Animation on "Yenile" Button (saves coordinates + last_seen first, then re-fetches both RPCs; NO bottom toast)
  const handleRefreshRadar = async () => {
    if (!isVisibleRef.current || !isAuthenticated || isRefreshingRadar) return;
    setIsRefreshingRadar(true);
    const startMs = Date.now();

    try {
      const posRes = await requestCurrentGpsPosition({ forceFresh: true });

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
    } finally {
      const elapsed = Date.now() - startMs;
      if (elapsed < 600) {
        await new Promise((resolve) => window.setTimeout(resolve, 600 - elapsed));
      }
      setIsRefreshingRadar(false);
    }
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

  const handleRequestCountLocationPermission = async () => {
    const posRes = await requestCurrentGpsPosition();
    if (!posRes.ok || !posRes.coord) {
      if (posRes.errorReason === 'permission_denied') {
        setNearbyCountPermission('denied');
        showToast('Konum izni tarayıcı ayarlarından engellenmiş görünüyor.');
      } else {
        showToast('Konum şu an alınamadı. Lütfen tekrar dene.');
      }
      return;
    }

    countCoordsRef.current = { lat: posRes.coord.lat, lng: posRes.coord.lng };
    setNearbyCountPermission('granted');
    setLocationPermissionDenied(false);
    const district = await reverseGeocodeCoordinates(posRes.coord.lat, posRes.coord.lng);
    liveLocationLabelRef.current = district;
    setLiveLocationLabel(district);
    await refreshNearbyActiveCount({ coords: posRes.coord });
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

    const myName = userRef.current.firstName.trim() || 'Bir kullanıcı';
    const targetProfile = profiles.find((p) => p.id === profileId);
    const targetName = targetProfile?.firstName?.trim() || 'Bir kullanıcı';

    const res = await swipeUserRpc({ targetId: profileId, action: 'like' });
    if (res.ok && res.matched) {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate([40, 30, 60]);
      }

      // Notify both users of the mutual match
      void createNotificationInSupabase({
        userId: profileId,
        actorId: user.id,
        type: 'match',
        title: 'Eşleştiniz!',
        body: `${myName} ile eşleştin! 30 dakikalık sohbet başladı.`,
        status: 'info',
        referenceId: res.matchId ?? null,
      });
      void createNotificationInSupabase({
        userId: user.id,
        actorId: profileId,
        type: 'match',
        title: 'Eşleştiniz!',
        body: `${targetName} ile eşleştin! 30 dakikalık sohbet başladı.`,
        status: 'info',
        referenceId: res.matchId ?? null,
      });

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

    // Insert pending meetup_request notification for the target user
    void createNotificationInSupabase({
      userId: profileId,
      actorId: user.id,
      type: 'meetup_request',
      title: 'Yeni Tanışma İsteği',
      body: `${myName} seninle tanışmak istedi.`,
      status: 'pending',
    });

    showToast('Tanışalım isteğin iletildi. Karşılıklı onay olduğunda sohbet açılacak.');
  };

  const handleAcceptMeetupRequest = async (notification: AppNotification) => {
    if (!isAuthenticated || !user.id) return;
    const requesterId = notification.actorId;
    if (!requesterId) {
      await respondToMeetupRequestInSupabase(notification.id, 'accepted');
      setNotifications((prev) =>
        prev.map((item) =>
          item.id === notification.id ? { ...item, status: 'accepted', isRead: true } : item
        )
      );
      return;
    }

    const matchRes = await ensureMatchOnAcceptRequest(user.id, requesterId);
    await respondToMeetupRequestInSupabase(notification.id, 'accepted');

    setNotifications((prev) =>
      prev.map((item) =>
        item.id === notification.id
          ? {
              ...item,
              status: 'accepted',
              isRead: true,
              referenceId: matchRes.matchId ?? item.referenceId,
            }
          : item
      )
    );

    const myName = userRef.current.firstName.trim() || 'Bir kullanıcı';
    void createNotificationInSupabase({
      userId: requesterId,
      actorId: user.id,
      type: 'match',
      title: 'Eşleştiniz!',
      body: `${myName} tanışma isteğini kabul etti! 30 dakikalık sohbet başladı.`,
      status: 'info',
      referenceId: matchRes.matchId ?? null,
    });

    const freshMatches = await fetchActiveMatchesFromSupabase(user.id);
    if (freshMatches) {
      setMatches(freshMatches);
      const targetMatch =
        freshMatches.find(
          (m) => (matchRes.matchId && m.id === matchRes.matchId) || m.profileId === requesterId
        ) ?? null;
      if (targetMatch) {
        setActiveTab('chat');
        setActiveMatchId(targetMatch.id);
        showToast(`${targetMatch.displayName} ile 30 dakikalık sohbet başladı!`);
        return;
      }
    }

    setActiveTab('chat');
    if (matchRes.matchId) {
      setActiveMatchId(matchRes.matchId);
    }
    showToast('Tanışma isteği kabul edildi! Sohbet açıldı.');
  };

  const handleRejectMeetupRequest = async (notification: AppNotification) => {
    await respondToMeetupRequestInSupabase(notification.id, 'rejected');
    setNotifications((prev) =>
      prev.map((item) =>
        item.id === notification.id ? { ...item, status: 'rejected', isRead: true } : item
      )
    );
    showToast('Tanışma isteği reddedildi.');
  };

  const handleOpenNotification = (notification: AppNotification) => {
    if (!notification.isRead) {
      setNotifications((prev) =>
        prev.map((item) => (item.id === notification.id ? { ...item, isRead: true } : item))
      );
      void markNotificationReadInSupabase(notification.id);
    }

    if (
      notification.type === 'match' ||
      notification.type === 'message' ||
      notification.type === 'countdown_warning' ||
      notification.status === 'accepted'
    ) {
      const targetMatch = matchesRef.current.find(
        (m) =>
          (notification.referenceId && m.id === notification.referenceId) ||
          (notification.actorId && m.profileId === notification.actorId)
      );
      setActiveTab('chat');
      if (targetMatch) {
        setActiveMatchId(targetMatch.id);
      } else if (notification.referenceId) {
        setActiveMatchId(notification.referenceId);
      }
    }
  };

  const handleMarkAllNotificationsRead = () => {
    setNotifications((prev) => prev.map((item) => ({ ...item, isRead: true })));
    if (isAuthenticated && user.id) {
      void markAllNotificationsReadInSupabase(user.id);
    }
  };

  const handleClickTopBanner = (banner: TopBannerNotification) => {
    setTopBanner(null);
    if (topBannerTimerRef.current) {
      window.clearTimeout(topBannerTimerRef.current);
    }

    if (banner.notificationId) {
      setNotifications((prev) =>
        prev.map((item) => (item.id === banner.notificationId ? { ...item, isRead: true } : item))
      );
      void markNotificationReadInSupabase(banner.notificationId);
    }

    if (
      (banner.type === 'message' ||
        banner.type === 'match' ||
        banner.type === 'countdown_warning') &&
      banner.referenceId
    ) {
      setActiveTab('chat');
      setActiveMatchId(banner.referenceId);
      return;
    }

    setActiveTab('notifications');
  };

  const handleSendMessage = async (
    matchId: string,
    text: string,
    imageUrl?: string | null
  ): Promise<{ ok: boolean; error?: string }> => {
    const ts = Date.now();
    const targetMatch = matches.find((m) => m.id === matchId);
    if (!targetMatch || !isAuthenticated) {
      return { ok: false, error: 'Aktif sohbet bulunamadı.' };
    }

    const safeText = typeof text === 'string' ? text : '';
    const safeImageUrl = sanitizeChatImageUrl(imageUrl);
    const scamScan = safeText ? detectScamOrOffPlatformContent(safeText) : { detected: false };

    const sent = await sendMessageToSupabase({
      matchId,
      senderId: user.id,
      body: safeText,
      imageUrl: safeImageUrl,
    });

    if (!sent.ok) {
      showToast(
        safeImageUrl
          ? 'Fotoğraf gönderilemedi. Bağlantını kontrol et.'
          : 'Mesaj gönderilemedi. Bağlantını kontrol et.'
      );
      return { ok: false, error: sent.error };
    }

    const myName = userRef.current.firstName.trim() || 'Bir kullanıcı';
    const previewBody = formatChatListLastMessagePreview({
      text: safeText,
      imageUrl: safeImageUrl,
    });
    void createNotificationInSupabase({
      userId: targetMatch.profileId,
      actorId: user.id,
      type: 'message',
      title: safeImageUrl ? `${myName} fotoğraf gönderdi` : `${myName} mesaj gönderdi`,
      body: truncateNotificationBody(previewBody || '📷 Fotoğraf', 80),
      status: 'info',
      referenceId: matchId,
    });

    const persistedMsg: ChatMessage = {
      id: sent.id ?? `msg_out_${ts}`,
      senderId: user.id,
      text: safeText,
      imageUrl: safeImageUrl,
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

    return { ok: true };
  };

  const handleReportChatUser = async (
    match: MatchThread,
    reasonId: ChatReportReasonId,
    note: string
  ) => {
    const formattedReason = formatReportReasonPayload(reasonId, note);
    if (isAuthenticated && user.id) {
      await reportUserInSupabase({
        reporterId: user.id,
        targetId: match.profileId,
        reason: formattedReason,
      });
    }
    showToast('Bildiriminiz alındı');
  };

  const handleBlockChatUser = async (match: MatchThread) => {
    const targetId = match.profileId;
    setBlockedIds((prev) => (prev.includes(targetId) ? prev : [...prev, targetId]));
    setProfiles((prev) => prev.filter((p) => p.id !== targetId));
    setMatches((prev) => prev.filter((m) => m.profileId !== targetId && m.id !== match.id));
    setActiveMatchId(null);

    if (isAuthenticated && user.id) {
      await blockUserInSupabase({
        reporterId: user.id,
        targetId,
        matchId: match.id,
      });
      void refreshNearbyActiveCount();
    }

    showToast('Kullanıcı engellendi');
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

  const handleUpdateProfile = async (
    updates: Partial<CurrentUserProfile>
  ): Promise<{ ok: boolean; error?: string }> => {
    const resolvedSupabaseUserId = toSupabaseUuid(
      userRef.current.id || authSession?.userId || firebaseAuth.currentUser?.uid || ''
    );
    const nextUser: CurrentUserProfile = {
      ...userRef.current,
      ...updates,
      id: resolvedSupabaseUserId || userRef.current.id,
    };

    if (isAuthenticated) {
      const res = await updateUserProfileInSupabase(nextUser, radiusMetersRef.current);
      if (!res.ok) {
        const errMsg = res.error ?? 'Bilinmeyen veritabanı hatası.';
        console.error('[Karşılaş] Profil Supabase kaydı başarısız:', errMsg);
        showToast(`Değişiklikler kaydedilemedi: ${errMsg}`);
        return { ok: false, error: errMsg };
      }
    }

    const uploadedPhotoUrls = nextUser.photos
      .map((photo) => resolveUploadedPhotoUrl(photo.src))
      .filter((url): url is string => Boolean(url));
    const selectedPreset =
      uploadedPhotoUrls.length === 0
        ? findPresetAvatar(nextUser.selectedAvatarId) ?? findPresetAvatar(nextUser.photos[0]?.src)
        : null;
    const persistedAvatarValue =
      uploadedPhotoUrls[0] ??
      (selectedPreset ? formatPresetAvatarValue(selectedPreset.id) : undefined);

    userRef.current = nextUser;
    setUser(nextUser);

    const sessionPatch: Partial<AuthSession> = {
      userId: nextUser.id,
      nickname: nextUser.firstName,
      age: nextUser.age,
      birthDate: nextUser.birthDate,
      gender: nextUser.gender,
      profession: nextUser.occupation,
      category: nextUser.intent,
      statusNote: nextUser.liveNote,
      avatarUrl: persistedAvatarValue,
      photoUrls: uploadedPhotoUrls,
    };
    setAuthSession((prev) => (prev ? { ...prev, ...sessionPatch } : prev));
    syncGoogleSessionStorage(sessionPatch);

    showToast('Profilin güncellendi!');
    return { ok: true };
  };

  const handleHydrateProfile = useCallback((hydrated: Partial<CurrentUserProfile>) => {
    setUser((prev) => {
      const next = { ...prev, ...hydrated };
      userRef.current = next;
      return next;
    });
  }, []);

  const handleSyncProfilePhotos = useCallback((cleanPhotoUrls: string[]) => {
    setUser((prev) => {
      const chosenAvatar =
        findPresetAvatar(prev.selectedAvatarId) ??
        findPresetAvatar(prev.photos[0]?.src) ??
        getDefaultAvatarForGender(prev.gender);
      const nextPhotos =
        cleanPhotoUrls.length > 0
          ? cleanPhotoUrls.slice(0, 3).map((url, idx) => ({
              id: idx === 0 ? 'primary_avatar' : `user_photo_${idx}`,
              src: url,
              alt: `${prev.firstName} profil fotoğrafı ${idx + 1}`,
              objectPosition: 'center 20%',
            }))
          : [
              {
                id: 'primary_avatar',
                src: chosenAvatar.src,
                alt: `${prev.firstName} profil görseli`,
                objectPosition: 'center 20%',
              },
            ];
      const next: CurrentUserProfile = {
        ...prev,
        selectedAvatarId: cleanPhotoUrls.length > 0 ? null : chosenAvatar.id,
        photos: nextPhotos,
      };
      userRef.current = next;
      return next;
    });
  }, []);

  const handleChangeRadius = (nextRadius: RadiusMeters) => {
    radiusMetersRef.current = nextRadius;
    setRadiusMeters(nextRadius);
    if (isAuthenticated) {
      void updateUserProfileInSupabase(user, nextRadius);
      void refreshNearbyActiveCount({ radiusOverride: nextRadius });
      if (isVisibleRef.current) {
        void refreshNearbyProfiles({ radiusOverride: nextRadius, syncOwnFirst: false });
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
    setMatches([]);
    setNotifications([]);
    setNearbyActiveCount(null);
    setNearbyCountPermission('unknown');
    countCoordsRef.current = null;
    setTopBanner(null);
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
    setNotifications([]);
    setTopBanner(null);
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
    <div className="fixed inset-0 sm:static h-[100dvh] min-h-[100dvh] w-full max-w-[100vw] overflow-hidden bg-[#F5F7FA] dark:bg-[#070913] sm:bg-[#EAEFF5] dark:sm:bg-[#050710] sm:bg-[radial-gradient(circle_at_top_left,_rgba(0,229,255,0.08),_transparent_45%),radial-gradient(circle_at_bottom_right,_rgba(236,72,153,0.08),_transparent_45%)] dark:sm:bg-[radial-gradient(circle_at_top_left,_rgba(0,229,255,0.09),_transparent_45%),radial-gradient(circle_at_bottom_right,_rgba(236,72,153,0.09),_transparent_45%)] flex flex-col sm:items-center sm:justify-center sm:py-4">
      {showLaunchSplash && <SplashScreen onFinish={() => setShowLaunchSplash(false)} />}

      <div className="relative w-full flex-1 min-h-0 h-full sm:flex-none sm:max-w-[430px] sm:h-[min(860px,calc(100dvh-2rem))] sm:rounded-[32px] bg-[#F5F7FA] dark:bg-[#070913] sm:border sm:border-slate-200/90 dark:sm:border-white/10 sm:shadow-[0_24px_80px_rgba(15,23,42,0.12)] dark:sm:shadow-[0_24px_80px_rgba(0,0,0,0.75)] flex flex-col overflow-hidden">
        <OfflineIndicator />

        <TopNotificationBanner
          banner={topBanner}
          onClick={handleClickTopBanner}
          onDismiss={() => setTopBanner(null)}
        />

        {toastMessage && (
          <div
            role="status"
            aria-live="polite"
            data-testid="app-toast"
            className="pointer-events-none absolute bottom-20 inset-x-4 z-[90] flex justify-center animate-toast-enter"
          >
            <div className="rounded-2xl bg-white dark:bg-[#101426] border border-slate-200 dark:border-[#00E5FF]/35 px-4 py-2.5 text-xs font-medium text-slate-900 dark:text-[#F8FAFC] shadow-none text-center leading-relaxed">
              {toastMessage}
            </div>
          </div>
        )}

        {authLoading ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-3.5 bg-[#F5F7FA] dark:bg-[#070913]">
            <div className="w-20 h-20 rounded-[24px] p-[2.5px] bg-neon-gradient shadow-neon-dual overflow-hidden">
              <img
                src="/logo.png"
                alt="Karşılaş"
                className="w-full h-full object-cover rounded-[21px]"
              />
            </div>
            <p className="text-xs text-slate-500 dark:text-[#94A3B8]">Oturum kontrol ediliyor...</p>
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
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden pb-[calc(53px+max(10px,calc(env(safe-area-inset-bottom)-10px)))] sm:pb-0">
              {activeTab === 'radar' && (
                <RadarScreen
                  isVisible={isVisible}
                  liveLocationLabel={liveLocationLabel}
                  isLocating={isLocating}
                  isRefreshingLocation={isRefreshingLocation}
                  refreshingLocationSource={refreshingLocationSource}
                  isRefreshingRadar={isRefreshingRadar}
                  activeBlindZoneLabel={activeBlindZoneLabel}
                  locationPermissionDenied={locationPermissionDenied}
                  nearbyActiveCount={nearbyActiveCount}
                  nearbyCountPermission={nearbyCountPermission}
                  intentFilter={intentFilter}
                  queue={discoveryQueue}
                  canRewind={passedIds.length > 0}
                  proximityToast={proximityToast}
                  onToggleVisibility={handleToggleVisibility}
                  onRefreshLocation={(source) => void handleRefreshLocation(source)}
                  onRetryLocationPermission={handleRetryLocationPermission}
                  onRequestCountLocationPermission={() => void handleRequestCountLocationPermission()}
                  onSelectIntentFilter={(nextCategory) => {
                    intentFilterRef.current = nextCategory;
                    setIntentFilter(nextCategory);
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
                  onSendMessage={(matchId, text, imageUrl) =>
                    handleSendMessage(matchId, text, imageUrl)
                  }
                  onReportUser={handleReportChatUser}
                  onBlockUser={handleBlockChatUser}
                  onGoToRadar={() => setActiveTab('radar')}
                />
              )}

              {activeTab === 'notifications' && (
                <NotificationsScreen
                  notifications={notifications}
                  now={now}
                  loading={notificationsLoading}
                  onAcceptRequest={handleAcceptMeetupRequest}
                  onRejectRequest={handleRejectMeetupRequest}
                  onOpenNotification={handleOpenNotification}
                  onMarkAllRead={handleMarkAllNotificationsRead}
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
                  themePreference={themePreference}
                  onChangeTheme={setThemePreference}
                  onUpdateProfile={handleUpdateProfile}
                  onHydrateProfile={handleHydrateProfile}
                  onSyncProfilePhotos={handleSyncProfilePhotos}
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

            {/* Pinned 4-Tab Bottom Navigation — flush to physical bottom edge in iOS PWA standalone */}
            <nav
              aria-label="Ana gezinme"
              data-testid="bottom-nav"
              className="fixed bottom-0 left-0 right-0 sm:static w-full border-t border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#070913] px-2 pt-2 pb-[max(10px,calc(env(safe-area-inset-bottom)-10px))] grid grid-cols-4 shrink-0 z-40 shadow-none"
            >
              {(
                [
                  { id: 'radar', label: 'Radar', Icon: Radio },
                  { id: 'chat', label: 'Sohbet', Icon: MessageCircle },
                  { id: 'notifications', label: 'Bildirimler', Icon: Bell },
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
                    className={`relative min-h-[44px] rounded-xl flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
                      active
                        ? 'text-cyan-600 dark:text-[#00E5FF]'
                        : 'text-slate-500 dark:text-[#94A3B8] hover:text-slate-900 dark:hover:text-[#F8FAFC]'
                    }`}
                  >
                    <div className="relative">
                      <Icon className="w-5 h-5" strokeWidth={active ? 2.4 : 1.9} />
                      {id === 'chat' && totalUnreadCount > 0 && (
                        <span
                          data-testid="nav-badge-chat"
                          className="absolute -top-1 -right-2 min-w-[16px] h-4 px-1 rounded-full bg-[#EC4899] text-white text-[10px] font-bold flex items-center justify-center tabular-nums shadow-none"
                        >
                          {totalUnreadCount > 99 ? '99+' : totalUnreadCount}
                        </span>
                      )}
                      {id === 'notifications' && unreadNotificationsCount > 0 && (
                        <span
                          data-testid="nav-badge-notifications"
                          className="absolute -top-1 -right-2 min-w-[16px] h-4 px-1 rounded-full bg-[#EC4899] text-white text-[10px] font-bold flex items-center justify-center tabular-nums shadow-none"
                        >
                          {unreadNotificationsCount > 99 ? '99+' : unreadNotificationsCount}
                        </span>
                      )}
                    </div>
                    <span className="text-[10.5px] font-semibold truncate max-w-full">{label}</span>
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
