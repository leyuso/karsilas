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
import {
  cacheUserNickname,
  loadPersistedUserPrefs,
  savePersistedUserPrefs,
  toSupabaseUuid,
} from './utils/userId';
import { isPushSupported } from './utils/pushNotifications';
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
  fetchUserProfileFromSupabase,
  markIncomingMessagesReadInSupabase,
  patchUserProfileFieldsInSupabase,
  persistUserLocationToProfiles,
  reportUserInSupabase,
  sendMessageToSupabase,
  swipeUserRpc,
  undoLastPassInSupabase,
  updateUserOnlinePresenceInSupabase,
  updateUserProfileInSupabase,
} from './services/betaSupabaseService';
import {
  GLOBAL_PRESENCE_CHANNEL_NAME,
  PRESENCE_DB_HEARTBEAT_INTERVAL_MS,
  TYPING_BROADCAST_THROTTLE_MS,
  TYPING_INACTIVITY_STOP_MS,
  TYPING_PARTNER_STALE_MS,
  extractOnlineUserIdsFromPresenceState,
  markIncomingMessagesReadLocally,
  mergeRealtimeMessageRow,
} from './services/chatRealtimeService';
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
  normalizeProfileGender,
  normalizeProfileIntent,
  normalizeRadiusMeters,
  resolveAvatarUrl,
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
  PUSH_OPT_IN_DISMISSED_SESSION_KEY,
  PushOptInModal,
} from './components/PushOptInModal';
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
import {
  parseThemePreference,
  type ThemePreference,
} from './services/themeService';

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
  const savedPreset = findPresetAvatar(session.avatarUrl);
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
    selectedAvatarId: savedPreset
      ? savedPreset.id
      : resolvedPhotos.length === 0
        ? defaultAvatar.id
        : null,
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
  const blockedIdsRef = useRef<string[]>(blockedIds);
  blockedIdsRef.current = blockedIds;
  const [showPushOptInModal, setShowPushOptInModal] = useState<boolean>(false);
  const [pushSyncVersion, setPushSyncVersion] = useState<number>(0);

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

  const [onlineUserIds, setOnlineUserIds] = useState<Set<string>>(() => new Set());
  const [partnerTypingByMatch, setPartnerTypingByMatch] = useState<Record<string, boolean>>({});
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
  const activeTabRef = useRef<AppTab>(activeTab);
  activeTabRef.current = activeTab;
  const activeMatchIdRef = useRef<string | null>(activeMatchId);
  activeMatchIdRef.current = activeMatchId;
  const activeChatRoomChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const typingLastSentRef = useRef<number>(0);
  const typingStopTimerRef = useRef<number | null>(null);
  const partnerTypingTimerRef = useRef<number | null>(null);
  const realtimeRefreshTimerRef = useRef<number | null>(null);
  const isAuthenticated = Boolean(authSession?.userId);

  // Automatic Web Push opt-in modal on app entry when permission is 'default' and not dismissed this session
  useEffect(() => {
    if (
      showLaunchSplash ||
      !isAuthenticated ||
      authLoading ||
      passwordRecoveryMode ||
      pendingPhotoSetup ||
      !user.onboardingCompleted
    ) {
      setShowPushOptInModal(false);
      return;
    }

    if (!isPushSupported() || typeof Notification === 'undefined') {
      return;
    }

    if (Notification.permission !== 'default') {
      setShowPushOptInModal(false);
      return;
    }

    try {
      if (
        typeof window !== 'undefined' &&
        window.sessionStorage.getItem(PUSH_OPT_IN_DISMISSED_SESSION_KEY) === '1'
      ) {
        return;
      }
    } catch {
      // ignore storage errors
    }

    setShowPushOptInModal(true);
  }, [
    showLaunchSplash,
    isAuthenticated,
    authLoading,
    passwordRecoveryMode,
    pendingPhotoSetup,
    user.onboardingCompleted,
  ]);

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

  const hydrateLiveUserData = useCallback(
    async (session: AuthSession) => {
      const supabaseUid = toSupabaseUuid(session.userId);
      cacheUserNickname(supabaseUid, session.nickname);
      const localPrefs = loadPersistedUserPrefs(supabaseUid);

      const baseProfile = userProfileFromSession(session);
      const localPreset = findPresetAvatar(localPrefs.selectedAvatarId);
      const localGender = normalizeProfileGender(localPrefs.gender);
      const localIntent = localPrefs.category ? normalizeProfileIntent(localPrefs.category) : undefined;

      const initialProfile: CurrentUserProfile = {
        ...baseProfile,
        gender: localGender ?? baseProfile.gender,
        intent: localIntent ?? baseProfile.intent,
        selectedAvatarId:
          localPrefs.selectedAvatarId !== undefined
            ? (localPreset?.id ?? null)
            : baseProfile.selectedAvatarId,
      };
      userRef.current = initialProfile;
      setUser(initialProfile);

      if (typeof localPrefs.radiusMeters === 'number') {
        const normalizedLocalRadius = normalizeRadiusMeters(localPrefs.radiusMeters);
        radiusMetersRef.current = normalizedLocalRadius;
        setRadiusMeters(normalizedLocalRadius);
      } else if (session.radiusMeters) {
        radiusMetersRef.current = session.radiusMeters;
        setRadiusMeters(session.radiusMeters);
      }

      if (typeof localPrefs.selectiveVisibilityEnabled === 'boolean') {
        setSelectiveVisibilityEnabled(localPrefs.selectiveVisibilityEnabled);
        saveSelectiveVisibilityPref(localPrefs.selectiveVisibilityEnabled);
      }

      if (typeof localPrefs.themePreference === 'string' && localPrefs.themePreference.trim()) {
        setThemePreference(parseThemePreference(localPrefs.themePreference));
      }

      setNotificationsLoading(true);
      const [profileRow, zones, activeMatches, loadedNotifications, loadedBlockedIds] =
        await Promise.all([
          fetchUserProfileFromSupabase(supabaseUid),
          fetchBlindZonesFromSupabase(supabaseUid),
          fetchActiveMatchesFromSupabase(supabaseUid),
          fetchNotificationsFromSupabase(supabaseUid),
          fetchBlockedUserIdsFromSupabase(supabaseUid),
        ]);
      setNotificationsLoading(false);

      if (profileRow) {
        const dbNickname =
          (profileRow.nickname ?? '').trim() ||
          (profileRow.full_name ?? '').trim() ||
          (profileRow.display_name ?? '').trim() ||
          initialProfile.firstName;
        cacheUserNickname(supabaseUid, dbNickname);

        const dbGender = normalizeProfileGender(profileRow.gender) ?? initialProfile.gender;
        const dbIntent = profileRow.category
          ? normalizeProfileIntent(profileRow.category)
          : initialProfile.intent;
        const dbBio =
          (profileRow.bio ?? '').trim() ||
          (profileRow.status_note ?? '').trim() ||
          initialProfile.liveNote;
        const dbProfession =
          typeof profileRow.profession === 'string'
            ? profileRow.profession.trim() || undefined
            : initialProfile.occupation;
        const dbPhotos = sanitizeProfilePhotoUrls(profileRow.photos, profileRow.avatar_url, 3);
        const dbPreset =
          findPresetAvatar(profileRow.avatar_id) ?? findPresetAvatar(profileRow.avatar_url);
        const effectivePreset =
          dbPreset ??
          (dbPhotos.length === 0
            ? findPresetAvatar(initialProfile.selectedAvatarId) ??
              getDefaultAvatarForGender(dbGender)
            : null);

        const nextPhotos =
          dbPhotos.length > 0
            ? dbPhotos.map((src, idx) => ({
                id: idx === 0 ? 'primary_avatar' : `user_photo_${idx}`,
                src,
                alt: `${dbNickname} profil fotoğrafı ${idx + 1}`,
                objectPosition: 'center 20%',
              }))
            : [
                {
                  id: 'primary_avatar',
                  src: (effectivePreset ?? getDefaultAvatarForGender(dbGender)).src,
                  alt: `${dbNickname} profil görseli`,
                  objectPosition: 'center 20%',
                },
              ];

        const hydratedProfile: CurrentUserProfile = {
          ...initialProfile,
          firstName: dbNickname,
          age:
            typeof profileRow.age === 'number' && profileRow.age >= 18 && profileRow.age < 120
              ? Math.round(profileRow.age)
              : initialProfile.age,
          birthDate: profileRow.birth_date ?? initialProfile.birthDate,
          gender: dbGender,
          occupation: dbProfession,
          intent: dbIntent,
          liveNote: dbBio,
          selectedAvatarId: effectivePreset?.id ?? null,
          photos: nextPhotos,
        };
        userRef.current = hydratedProfile;
        setUser(hydratedProfile);

        const rawRadius = profileRow.radius_meters ?? profileRow.radar_radius;
        if (rawRadius !== undefined && rawRadius !== null) {
          const normalizedDbRadius = normalizeRadiusMeters(rawRadius);
          radiusMetersRef.current = normalizedDbRadius;
          setRadiusMeters(normalizedDbRadius);
        }

        if (typeof profileRow.selective_visibility === 'boolean') {
          setSelectiveVisibilityEnabled(profileRow.selective_visibility);
          saveSelectiveVisibilityPref(profileRow.selective_visibility);
        }

        if (typeof profileRow.theme === 'string' && profileRow.theme.trim()) {
          setThemePreference(parseThemePreference(profileRow.theme));
        }

        savePersistedUserPrefs(supabaseUid, {
          nickname: dbNickname,
          gender: dbGender,
          category: dbIntent,
          selectedAvatarId: effectivePreset?.id ?? null,
          ...(rawRadius !== undefined && rawRadius !== null
            ? { radiusMeters: normalizeRadiusMeters(rawRadius) }
            : {}),
          ...(typeof profileRow.selective_visibility === 'boolean'
            ? { selectiveVisibilityEnabled: profileRow.selective_visibility }
            : {}),
          ...(typeof profileRow.theme === 'string' && profileRow.theme.trim()
            ? { themePreference: parseThemePreference(profileRow.theme) }
            : {}),
        });
      }

      if (zones) setBlindZones(zones);
      if (activeMatches) setMatches(activeMatches);
      if (loadedNotifications) setNotifications(loadedNotifications);
      if (loadedBlockedIds) {
        blockedIdsRef.current = loadedBlockedIds;
        setBlockedIds(loadedBlockedIds);
      }
    },
    [setThemePreference]
  );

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

  // 2. Persist Current User Live GPS Coordinates via Firebase-compatible `upsert_my_location` RPC
  const persistLocationToSupabase = useCallback(
    async (
      coordOverride?: LiveGpsCoordinate,
      options?: { isVisibleOverride?: boolean; silent?: boolean }
    ): Promise<{ ok: boolean; error?: string }> => {
      const uid = userRef.current.id || authSession?.userId || firebaseAuth.currentUser?.uid;
      if (!uid) return { ok: false, error: 'Kullanıcı oturumu bulunamadı.' };
      const target = coordOverride ?? liveCoordsRef.current;
      const nextVisible = options?.isVisibleOverride ?? isVisibleRef.current;
      const resolvedNickname =
        userRef.current.firstName?.trim() ||
        authSession?.nickname?.trim() ||
        firebaseAuth.currentUser?.displayName?.trim() ||
        'Kullanıcı';

      const res = await persistUserLocationToProfiles({
        userId: uid,
        lat: target.lat,
        lng: target.lng,
        isVisible: nextVisible,
        radiusMeters: radiusMetersRef.current,
        nickname: resolvedNickname,
      });

      if (!res.ok && nextVisible && !options?.silent) {
        showToast(`Konum sunucuya kaydedilemedi: ${res.error ?? 'Bilinmeyen hata'}`);
      }

      return res;
    },
    [authSession?.userId, authSession?.nickname, showToast]
  );

  // 3b. Nearby Active Users Count via Firebase-compatible `get_nearby_profiles` RPC
  const refreshNearbyActiveCount = useCallback(
    async (options?: { coords?: { lat: number; lng: number }; radiusOverride?: RadiusMeters }) => {
      const uid = userRef.current.id || authSession?.userId || firebaseAuth.currentUser?.uid;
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
        currentUserId: uid,
        lat: targetCoords.lat,
        lng: targetCoords.lng,
        radiusMeters: activeRadius,
        blockedIds: blockedIdsRef.current,
      });

      setNearbyActiveCount(count);
    },
    [authSession?.userId]
  );

  // 3. Live Nearby User Discovery via Firebase-compatible `get_nearby_profiles` RPC
  const refreshNearbyProfiles = useCallback(
    async (options?: {
      coords?: LiveGpsCoordinate;
      syncOwnFirst?: boolean;
      radiusOverride?: RadiusMeters;
    }) => {
      const uid = userRef.current.id || authSession?.userId || firebaseAuth.currentUser?.uid;
      if (!isVisibleRef.current || !uid) return;

      const activeCoords = options?.coords ?? liveCoordsRef.current;
      const activeRadius = options?.radiusOverride ?? radiusMetersRef.current;

      if (options?.syncOwnFirst) {
        await persistLocationToSupabase(activeCoords, { isVisibleOverride: true, silent: true });
      }

      const nearby = await fetchNearbyUsersViaRpc({
        currentUserId: uid,
        lat: activeCoords.lat,
        lng: activeCoords.lng,
        radiusMeters: activeRadius,
      });
      setProfiles(nearby);
      const visibleCount = nearby.filter((p) => !blockedIdsRef.current.includes(p.id)).length;
      setNearbyActiveCount(visibleCount);
    },
    [authSession?.userId, persistLocationToSupabase]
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

  const markMatchIncomingMessagesRead = useCallback(
    (matchId: string) => {
      const uid = toSupabaseUuid(
        authSession?.userId || userRef.current.id || firebaseAuth.currentUser?.uid || ''
      );
      if (!uid || !matchId) return;
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;

      const readAtIso = new Date().toISOString();
      setMatches((prev) =>
        prev.map((m) =>
          m.id === matchId
            ? {
                ...m,
                unreadCount: 0,
                messages: markIncomingMessagesReadLocally(m.messages, uid, readAtIso),
              }
            : m
        )
      );
      void markIncomingMessagesReadInSupabase(matchId, uid);
    },
    [authSession?.userId]
  );

  // 4. Load messages from `public.messages` whenever a Supabase match is opened & mark incoming read
  useEffect(() => {
    if (!activeMatchId || !isAuthenticated) return;
    const activeMatch = matchesRef.current.find((m) => m.id === activeMatchId);
    if (!activeMatch) return;

    let cancelled = false;
    void fetchMatchMessagesFromSupabase(activeMatchId, activeMatch.createdAt).then((loaded) => {
      if (cancelled || !loaded) return;
      setMatches((prev) =>
        prev.map((m) => (m.id === activeMatchId ? { ...m, messages: loaded, unreadCount: 0 } : m))
      );
      if (
        activeTabRef.current === 'chat' &&
        (typeof document === 'undefined' || document.visibilityState === 'visible')
      ) {
        markMatchIncomingMessagesRead(activeMatchId);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [activeMatchId, isAuthenticated, markMatchIncomingMessagesRead]);

  // 4b. Global Online/Offline Presence (`kar-presence-global` Realtime Presence + 30s DB heartbeat)
  useEffect(() => {
    if (!isAuthenticated || !authSession?.userId) {
      setOnlineUserIds(new Set());
      return;
    }
    const currentUid = toSupabaseUuid(
      authSession.userId || firebaseAuth.currentUser?.uid || ''
    );
    if (!currentUid) return;

    let cancelled = false;
    const presenceChannel = supabase.channel(GLOBAL_PRESENCE_CHANNEL_NAME, {
      config: { presence: { key: currentUid } },
    });

    const syncPresenceSet = () => {
      if (cancelled) return;
      const next = extractOnlineUserIdsFromPresenceState(
        presenceChannel.presenceState() as Record<string, unknown>
      );
      setOnlineUserIds(next);
    };

    presenceChannel
      .on('presence', { event: 'sync' }, syncPresenceSet)
      .on('presence', { event: 'join' }, syncPresenceSet)
      .on('presence', { event: 'leave' }, syncPresenceSet)
      .subscribe((status) => {
        if (status === 'SUBSCRIBED' && !cancelled) {
          void presenceChannel.track({
            user_id: currentUid,
            online_at: new Date().toISOString(),
          });
        }
      });

    const pushPresenceDb = (online: boolean) => {
      void updateUserOnlinePresenceInSupabase(currentUid, online, userRef.current.firstName);
    };

    pushPresenceDb(true);

    const heartbeatTimer = window.setInterval(() => {
      if (cancelled) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      pushPresenceDb(true);
      void presenceChannel.track({
        user_id: currentUid,
        online_at: new Date().toISOString(),
      });
    }, PRESENCE_DB_HEARTBEAT_INTERVAL_MS);

    const handleVisibilityChange = () => {
      if (cancelled) return;
      if (document.visibilityState === 'hidden') {
        pushPresenceDb(false);
        void presenceChannel.untrack();
      } else {
        pushPresenceDb(true);
        void presenceChannel.track({
          user_id: currentUid,
          online_at: new Date().toISOString(),
        });
        if (activeTabRef.current === 'chat' && activeMatchIdRef.current) {
          markMatchIncomingMessagesRead(activeMatchIdRef.current);
        }
      }
    };

    const handleWindowFocus = () => {
      if (cancelled) return;
      pushPresenceDb(true);
      if (activeTabRef.current === 'chat' && activeMatchIdRef.current) {
        markMatchIncomingMessagesRead(activeMatchIdRef.current);
      }
    };

    const handleBeforeUnload = () => {
      pushPresenceDb(false);
      void presenceChannel.untrack();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleWindowFocus);
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      cancelled = true;
      window.clearInterval(heartbeatTimer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleWindowFocus);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      pushPresenceDb(false);
      void presenceChannel.untrack();
      void supabase.removeChannel(presenceChannel);
    };
  }, [isAuthenticated, authSession?.userId, markMatchIncomingMessagesRead]);

  // 4c. Active Chat Room Typing Broadcast Channel (`chat-room:<matchId>`)
  useEffect(() => {
    if (!isAuthenticated || !authSession?.userId || !activeMatchId) {
      activeChatRoomChannelRef.current = null;
      return;
    }
    const currentUid = toSupabaseUuid(
      authSession.userId || firebaseAuth.currentUser?.uid || ''
    );
    if (!currentUid) return;

    const roomChannel = supabase.channel(`chat-room:${activeMatchId}`, {
      config: { broadcast: { self: false } },
    });

    roomChannel.on('broadcast', { event: 'typing' }, (msg) => {
      const payload = (msg as { payload?: { user_id?: string; is_typing?: boolean } })?.payload;
      if (!payload || !payload.user_id || payload.user_id === currentUid) return;

      if (partnerTypingTimerRef.current) {
        window.clearTimeout(partnerTypingTimerRef.current);
        partnerTypingTimerRef.current = null;
      }

      if (payload.is_typing) {
        setPartnerTypingByMatch((prev) =>
          prev[activeMatchId] ? prev : { ...prev, [activeMatchId]: true }
        );
        partnerTypingTimerRef.current = window.setTimeout(() => {
          setPartnerTypingByMatch((prev) =>
            prev[activeMatchId] ? { ...prev, [activeMatchId]: false } : prev
          );
        }, TYPING_PARTNER_STALE_MS);
      } else {
        setPartnerTypingByMatch((prev) =>
          prev[activeMatchId] ? { ...prev, [activeMatchId]: false } : prev
        );
      }
    });

    roomChannel.subscribe();
    activeChatRoomChannelRef.current = roomChannel;

    return () => {
      if (typingStopTimerRef.current) {
        window.clearTimeout(typingStopTimerRef.current);
        typingStopTimerRef.current = null;
      }
      if (partnerTypingTimerRef.current) {
        window.clearTimeout(partnerTypingTimerRef.current);
        partnerTypingTimerRef.current = null;
      }
      void roomChannel.send({
        type: 'broadcast',
        event: 'typing',
        payload: { user_id: currentUid, is_typing: false },
      });
      activeChatRoomChannelRef.current = null;
      setPartnerTypingByMatch((prev) =>
        prev[activeMatchId] ? { ...prev, [activeMatchId]: false } : prev
      );
      void supabase.removeChannel(roomChannel);
    };
  }, [isAuthenticated, authSession?.userId, activeMatchId]);

  const handleStopTyping = useCallback(
    (matchId: string) => {
      if (typingStopTimerRef.current) {
        window.clearTimeout(typingStopTimerRef.current);
        typingStopTimerRef.current = null;
      }
      typingLastSentRef.current = 0;
      const roomChannel = activeChatRoomChannelRef.current;
      const currentUid = toSupabaseUuid(
        authSession?.userId || userRef.current.id || firebaseAuth.currentUser?.uid || ''
      );
      if (!roomChannel || !currentUid || activeMatchIdRef.current !== matchId) return;
      void roomChannel.send({
        type: 'broadcast',
        event: 'typing',
        payload: { user_id: currentUid, is_typing: false },
      });
    },
    [authSession?.userId]
  );

  const handleUserTyping = useCallback(
    (matchId: string) => {
      const roomChannel = activeChatRoomChannelRef.current;
      const currentUid = toSupabaseUuid(
        authSession?.userId || userRef.current.id || firebaseAuth.currentUser?.uid || ''
      );
      if (!roomChannel || !currentUid || activeMatchIdRef.current !== matchId) return;

      const nowMs = Date.now();
      if (nowMs - typingLastSentRef.current >= TYPING_BROADCAST_THROTTLE_MS) {
        typingLastSentRef.current = nowMs;
        void roomChannel.send({
          type: 'broadcast',
          event: 'typing',
          payload: { user_id: currentUid, is_typing: true },
        });
      }

      if (typingStopTimerRef.current) {
        window.clearTimeout(typingStopTimerRef.current);
      }
      typingStopTimerRef.current = window.setTimeout(() => {
        typingStopTimerRef.current = null;
        typingLastSentRef.current = 0;
        const ch = activeChatRoomChannelRef.current;
        if (!ch || activeMatchIdRef.current !== matchId) return;
        void ch.send({
          type: 'broadcast',
          event: 'typing',
          payload: { user_id: currentUid, is_typing: false },
        });
      }, TYPING_INACTIVITY_STOP_MS);
    },
    [authSession?.userId]
  );

  // 5. Supabase Realtime Subscriptions (`radar-profiles-live` + `matches` + `messages` + `notifications`)
  useEffect(() => {
    if (!isAuthenticated || !authSession?.userId) return;
    const currentUid = toSupabaseUuid(authSession.userId);
    if (!currentUid) return;

    const radarProfilesChannel = supabase.channel('radar-profiles-live');
    const channel = supabase.channel('karsilas-live');

    // Subscribe to live presence/location/profile updates on `public.profiles` and `public.user_locations`
    const handleRemotePresenceChange = (changedUid: string) => {
      if (changedUid && changedUid === currentUid) return;

      if (isVisibleRef.current) {
        if (realtimeRefreshTimerRef.current) {
          window.clearTimeout(realtimeRefreshTimerRef.current);
        }
        realtimeRefreshTimerRef.current = window.setTimeout(() => {
          void refreshNearbyProfiles({ syncOwnFirst: false });
        }, 500);
        return;
      }

      // Update local-area aggregate count in real time even while visibility is OFF
      if (countCoordsRef.current || liveCoordsRef.current.source === 'gps') {
        if (countRealtimeTimerRef.current) {
          window.clearTimeout(countRealtimeTimerRef.current);
        }
        countRealtimeTimerRef.current = window.setTimeout(() => {
          void refreshNearbyActiveCount();
        }, 500);
      }
    };

    const handleLiveProfileRowUpdate = (payload: { new?: Record<string, unknown>; old?: Record<string, unknown> }) => {
      const changed = (payload.new || payload.old) as
        | {
            id?: string;
            nickname?: string | null;
            full_name?: string | null;
            display_name?: string | null;
            avatar_id?: string | null;
            avatar_url?: string | null;
            photos?: string[] | null;
            category?: string | null;
            bio?: string | null;
            status_note?: string | null;
            is_online?: boolean | null;
            last_seen_at?: string | null;
            last_seen?: string | null;
          }
        | undefined;
      const changedUid = String(changed?.id ?? '');
      if (!changedUid) return;

      // Live-update active Chat match cards when a matched peer updates their profile/avatar/note/presence
      if (changedUid !== currentUid && payload.new) {
        const nextName =
          (changed?.nickname ?? '').trim() ||
          (changed?.full_name ?? '').trim() ||
          (changed?.display_name ?? '').trim();
        const nextPreset =
          findPresetAvatar(changed?.avatar_id) ?? findPresetAvatar(changed?.avatar_url);
        const cleanPhotos = sanitizeProfilePhotoUrls(changed?.photos, changed?.avatar_url, 3);
        const nextAvatar = nextPreset?.src ?? resolveAvatarUrl(cleanPhotos[0]) ?? null;
        const nextBio = (changed?.bio ?? '').trim() || (changed?.status_note ?? '').trim();
        const nextIntent = changed?.category ? normalizeProfileIntent(changed.category) : null;
        const hasOnlineField = typeof changed?.is_online === 'boolean';
        const nextLastSeen = changed?.last_seen_at ?? changed?.last_seen ?? undefined;

        setMatches((prev) => {
          if (!prev.some((m) => m.profileId === changedUid)) return prev;
          return prev.map((match) =>
            match.profileId !== changedUid
              ? match
              : {
                  ...match,
                  ...(nextName ? { displayName: nextName } : {}),
                  ...(nextAvatar ? { avatarSrc: nextAvatar } : {}),
                  ...(nextBio ? { quotedLiveNote: nextBio } : {}),
                  ...(nextIntent ? { intent: nextIntent } : {}),
                  ...(hasOnlineField ? { partnerIsOnline: Boolean(changed?.is_online) } : {}),
                  ...(nextLastSeen !== undefined ? { partnerLastSeenAt: nextLastSeen } : {}),
                }
          );
        });
      }

      handleRemotePresenceChange(changedUid);
    };

    radarProfilesChannel.on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'profiles' },
      handleLiveProfileRowUpdate
    );

    radarProfilesChannel.on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'profiles' },
      handleLiveProfileRowUpdate
    );

    radarProfilesChannel.subscribe();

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

    // Listen to incoming messages AND read-receipt updates for the active match
    if (activeMatchId) {
      const handleRealtimeMessageEvent = (
        payload: { new?: Record<string, unknown> },
        eventType: 'INSERT' | 'UPDATE'
      ) => {
        const row = payload.new as
          | {
              id?: string;
              match_id?: string;
              sender_id?: string;
              body?: string | null;
              image_url?: string | null;
              created_at?: string;
              delivered_at?: string | null;
              is_read?: boolean | null;
              read_at?: string | null;
            }
          | undefined;
        if (!row?.id || !row.match_id) return;

        const body = String(row.body ?? '');
        const imageUrl = sanitizeChatImageUrl(row.image_url);
        const createdAt = row.created_at ? Date.parse(row.created_at) : Date.now();
        const safeCreatedAt = Number.isFinite(createdAt) ? createdAt : Date.now();
        const scamScan = body ? detectScamOrOffPlatformContent(body) : { detected: false };

        setMatches((prev) =>
          prev.map((match) => {
            if (match.id !== row.match_id) return match;
            const anomalyScan = body
              ? scanMessageForAnomaly(body, match.createdAt, safeCreatedAt)
              : { triggered: false, matchedTriggers: [] as string[], warningText: undefined };
            const incoming: ChatMessage = {
              id: String(row.id),
              senderId: String(row.sender_id ?? ''),
              text: body,
              imageUrl,
              createdAt: safeCreatedAt,
              deliveredAt:
                row.delivered_at ?? row.created_at ?? new Date(safeCreatedAt).toISOString(),
              isRead: Boolean(row.is_read || row.read_at),
              readAt: row.read_at ?? null,
              anomalyTriggered: anomalyScan.triggered,
              anomalyTriggers: anomalyScan.matchedTriggers,
              scamWarningTriggered: scamScan.detected,
            };
            const nextMessages = mergeRealtimeMessageRow(match.messages, incoming);
            return {
              ...match,
              messages: nextMessages,
              anomalyWarningActive: match.anomalyWarningActive || anomalyScan.triggered,
              anomalyWarningText: anomalyScan.triggered
                ? anomalyScan.warningText
                : match.anomalyWarningText,
            };
          })
        );

        if (eventType === 'INSERT' && row.sender_id && row.sender_id !== currentUid) {
          // Clear partner typing indicator once their message arrives
          setPartnerTypingByMatch((prev) =>
            prev[activeMatchId] ? { ...prev, [activeMatchId]: false } : prev
          );

          // Automatically mark incoming message read if this chat is currently open & visible
          if (
            activeTabRef.current === 'chat' &&
            activeMatchIdRef.current === activeMatchId &&
            (typeof document === 'undefined' || document.visibilityState === 'visible')
          ) {
            markMatchIncomingMessagesRead(activeMatchId);
          }

          if (notifPrefsRef.current.messages) {
            triggerBrowserNotification(
              'Karşılaş',
              imageUrl
                ? '30 dakikalık sohbetinden yeni bir fotoğraf geldi.'
                : '30 dakikalık sohbetinden yeni bir mesaj var.'
            );
          }
        }
      };

      channel.on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'messages',
          filter: `match_id=eq.${activeMatchId}`,
        },
        (payload) => handleRealtimeMessageEvent(payload, 'INSERT')
      );

      channel.on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'messages',
          filter: `match_id=eq.${activeMatchId}`,
        },
        (payload) => handleRealtimeMessageEvent(payload, 'UPDATE')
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
      void supabase.removeChannel(radarProfilesChannel);
      void supabase.removeChannel(channel);
    };
  }, [
    isAuthenticated,
    authSession?.userId,
    activeMatchId,
    refreshNearbyProfiles,
    refreshNearbyActiveCount,
    presentInAppNotification,
    markMatchIncomingMessagesRead,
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

  const triggerPostSignupLocationSync = useCallback(
    async (userId: string, nickname: string) => {
      const posRes = await requestCurrentGpsPosition();
      if (!posRes.ok || !posRes.coord) return;

      liveCoordsRef.current = posRes.coord;
      countCoordsRef.current = { lat: posRes.coord.lat, lng: posRes.coord.lng };
      setLiveCoords(posRes.coord);
      setNearbyCountPermission('granted');
      setLocationPermissionDenied(false);

      await persistUserLocationToProfiles({
        userId,
        lat: posRes.coord.lat,
        lng: posRes.coord.lng,
        isVisible: isVisibleRef.current,
        radiusMeters: radiusMetersRef.current,
        nickname,
      });

      if (isVisibleRef.current) {
        await refreshNearbyProfiles({ coords: posRes.coord, syncOwnFirst: false });
      } else {
        await refreshNearbyActiveCount({ coords: posRes.coord });
      }
    },
    [refreshNearbyProfiles, refreshNearbyActiveCount]
  );

  const handleCompletePhotoSetup = async (updatedSession: AuthSession, uploadedCount: number) => {
    isSigningUpRef.current = false;
    setPendingPhotoSetup(false);
    setAuthSession(updatedSession);
    await hydrateLiveUserData(updatedSession);
    setActiveTab('radar');
    void triggerPostSignupLocationSync(updatedSession.userId, updatedSession.nickname);
    showToast(
      uploadedCount > 0
        ? `Hoş geldin, ${updatedSession.nickname}! Profil fotoğrafların kaydedildi.`
        : `Hoş geldin, ${updatedSession.nickname}!`
    );
  };

  const handleCompleteOnboarding = async (completedUser: CurrentUserProfile) => {
    userRef.current = completedUser;
    setUser(completedUser);
    cacheUserNickname(completedUser.id, completedUser.firstName);
    if (isAuthenticated) {
      const chosenPreset = findPresetAvatar(completedUser.selectedAvatarId);
      await ensureUserProfileUpsert({
        userId: completedUser.id,
        nickname: completedUser.firstName,
        birthDate: completedUser.birthDate,
        age: completedUser.age,
        gender: completedUser.gender,
        profession: completedUser.occupation,
        category: completedUser.intent,
        statusNote: completedUser.liveNote,
        avatarId: chosenPreset ? chosenPreset.id : null,
        avatarUrl: chosenPreset
          ? formatPresetAvatarValue(chosenPreset.id)
          : completedUser.photos[0]?.src,
        radiusMeters,
      });
      void triggerPostSignupLocationSync(completedUser.id, completedUser.firstName);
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
      void swipeUserRpc({
        currentUserId: userRef.current.id || authSession?.userId,
        targetId: profileId,
        action: 'pass',
      });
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

    const res = await swipeUserRpc({
      currentUserId: userRef.current.id || authSession?.userId,
      targetId: profileId,
      action: 'like',
    });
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

    handleStopTyping(matchId);

    const tempId = `temp_out_${ts}`;
    const optimisticMsg: ChatMessage = {
      id: tempId,
      senderId: user.id,
      text: safeText,
      imageUrl: safeImageUrl,
      createdAt: ts,
      deliveredAt: null,
      isRead: false,
      readAt: null,
      scamWarningTriggered: scamScan.detected,
    };

    setMatches((prev) =>
      prev.map((match) =>
        match.id === matchId
          ? { ...match, unreadCount: 0, messages: [...match.messages, optimisticMsg] }
          : match
      )
    );

    const sent = await sendMessageToSupabase({
      matchId,
      senderId: user.id,
      body: safeText,
      imageUrl: safeImageUrl,
    });

    if (!sent.ok) {
      setMatches((prev) =>
        prev.map((match) =>
          match.id === matchId
            ? { ...match, messages: match.messages.filter((m) => m.id !== tempId) }
            : match
        )
      );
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

    const finalId = sent.id ?? `msg_out_${ts}`;
    const deliveredAt = sent.deliveredAt ?? new Date().toISOString();

    setMatches((prev) =>
      prev.map((match) => {
        if (match.id !== matchId) return match;
        const alreadyHasFinal = match.messages.some((m) => m.id === finalId);
        if (alreadyHasFinal) {
          return {
            ...match,
            unreadCount: 0,
            messages: match.messages
              .filter((m) => m.id !== tempId)
              .map((m) =>
                m.id === finalId ? { ...m, deliveredAt: m.deliveredAt ?? deliveredAt } : m
              ),
          };
        }
        return {
          ...match,
          unreadCount: 0,
          messages: match.messages.map((m) =>
            m.id === tempId
              ? {
                  ...m,
                  id: finalId,
                  deliveredAt,
                  isRead: false,
                  readAt: null,
                }
              : m
          ),
        };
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
      findPresetAvatar(nextUser.selectedAvatarId) ??
      (uploadedPhotoUrls.length === 0 ? findPresetAvatar(nextUser.photos[0]?.src) : null);
    const persistedAvatarValue = selectedPreset
      ? formatPresetAvatarValue(selectedPreset.id)
      : uploadedPhotoUrls[0];

    userRef.current = nextUser;
    setUser(nextUser);
    cacheUserNickname(nextUser.id, nextUser.firstName);
    savePersistedUserPrefs(nextUser.id, {
      nickname: nextUser.firstName,
      gender: nextUser.gender,
      category: nextUser.intent,
      selectedAvatarId: selectedPreset ? selectedPreset.id : null,
    });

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

  const handleInstantProfilePatch = useCallback(
    async (patch: Partial<CurrentUserProfile>): Promise<{ ok: boolean; error?: string }> => {
      const resolvedSupabaseUserId = toSupabaseUuid(
        userRef.current.id || authSession?.userId || firebaseAuth.currentUser?.uid || ''
      );
      const nextUser: CurrentUserProfile = {
        ...userRef.current,
        ...patch,
        id: resolvedSupabaseUserId || userRef.current.id,
      };
      userRef.current = nextUser;
      setUser(nextUser);

      const uploadedPhotoUrls = nextUser.photos
        .map((photo) => resolveUploadedPhotoUrl(photo.src))
        .filter((url): url is string => Boolean(url));
      const explicitPreset = findPresetAvatar(nextUser.selectedAvatarId);
      const persistedAvatarValue = explicitPreset
        ? formatPresetAvatarValue(explicitPreset.id)
        : (uploadedPhotoUrls[0] ?? undefined);

      savePersistedUserPrefs(nextUser.id, {
        nickname: nextUser.firstName,
        ...(patch.gender !== undefined ? { gender: patch.gender } : {}),
        ...(patch.intent !== undefined ? { category: patch.intent } : {}),
        ...(patch.selectedAvatarId !== undefined
          ? { selectedAvatarId: explicitPreset ? explicitPreset.id : null }
          : {}),
      });

      const sessionPatch: Partial<AuthSession> = {
        ...(patch.gender !== undefined ? { gender: patch.gender } : {}),
        ...(patch.intent !== undefined ? { category: patch.intent } : {}),
        ...(patch.selectedAvatarId !== undefined ? { avatarUrl: persistedAvatarValue } : {}),
      };
      if (Object.keys(sessionPatch).length > 0) {
        setAuthSession((prev) => (prev ? { ...prev, ...sessionPatch } : prev));
        syncGoogleSessionStorage(sessionPatch);
      }

      if (!isAuthenticated || !resolvedSupabaseUserId) {
        return { ok: true };
      }

      return patchUserProfileFieldsInSupabase({
        userId: resolvedSupabaseUserId,
        nickname: nextUser.firstName || authSession?.nickname,
        ...(patch.gender !== undefined ? { gender: patch.gender ?? null } : {}),
        ...(patch.intent !== undefined ? { category: patch.intent } : {}),
        ...(patch.selectedAvatarId !== undefined
          ? {
              avatarId: explicitPreset ? explicitPreset.id : null,
              avatarUrl: explicitPreset
                ? formatPresetAvatarValue(explicitPreset.id)
                : (uploadedPhotoUrls[0] ?? null),
              photos: uploadedPhotoUrls,
            }
          : {}),
      });
    },
    [authSession?.userId, authSession?.nickname, isAuthenticated]
  );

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
      const nextSelectedAvatarId = cleanPhotoUrls.length > 0 ? null : chosenAvatar.id;
      const next: CurrentUserProfile = {
        ...prev,
        selectedAvatarId: nextSelectedAvatarId,
        photos: nextPhotos,
      };
      userRef.current = next;
      if (prev.id) {
        savePersistedUserPrefs(prev.id, {
          selectedAvatarId: nextSelectedAvatarId,
        });
      }
      return next;
    });
  }, []);

  const handleChangeRadius = (nextRadius: RadiusMeters) => {
    radiusMetersRef.current = nextRadius;
    setRadiusMeters(nextRadius);
    const uid = userRef.current.id || authSession?.userId || firebaseAuth.currentUser?.uid;
    if (uid) {
      savePersistedUserPrefs(uid, { radiusMeters: nextRadius });
      setAuthSession((prev) => (prev ? { ...prev, radiusMeters: nextRadius } : prev));
      syncGoogleSessionStorage({ radiusMeters: nextRadius });
    }
    if (isAuthenticated && uid) {
      void patchUserProfileFieldsInSupabase({
        userId: uid,
        nickname: userRef.current.firstName || authSession?.nickname,
        radiusMeters: nextRadius,
      });
      if (isVisibleRef.current) {
        void refreshNearbyProfiles({ radiusOverride: nextRadius, syncOwnFirst: false });
      } else {
        void refreshNearbyActiveCount({ radiusOverride: nextRadius });
      }
    }
    const label = nextRadius >= 1000 ? `${nextRadius / 1000} km` : `${nextRadius} m`;
    showToast(`Radar yarıçapı ${label} olarak ayarlandı.`);
  };

  const handleToggleSelectiveVisibility = () => {
    const next = !selectiveVisibilityEnabled;
    setSelectiveVisibilityEnabled(next);
    saveSelectiveVisibilityPref(next);
    const uid = userRef.current.id || authSession?.userId || firebaseAuth.currentUser?.uid;
    if (uid) {
      savePersistedUserPrefs(uid, { selectiveVisibilityEnabled: next });
      if (isAuthenticated) {
        void patchUserProfileFieldsInSupabase({
          userId: uid,
          nickname: userRef.current.firstName || authSession?.nickname,
          selectiveVisibility: next,
        });
      }
    }
    showToast(
      next
        ? 'Seçici Görünürlük açıldı — Yalnızca Tanışalım dediğin kişiler seni görebilir.'
        : 'Seçici Görünürlük kapatıldı.'
    );
  };

  const handleChangeTheme = useCallback(
    (next: ThemePreference) => {
      setThemePreference(next);
      const uid = userRef.current.id || authSession?.userId || firebaseAuth.currentUser?.uid;
      if (uid) {
        savePersistedUserPrefs(uid, { themePreference: next });
        if (isAuthenticated) {
          void patchUserProfileFieldsInSupabase({
            userId: uid,
            nickname: userRef.current.firstName || authSession?.nickname,
            theme: next,
          });
        }
      }
    },
    [setThemePreference, authSession?.userId, authSession?.nickname, isAuthenticated]
  );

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
                  onlineUserIds={onlineUserIds}
                  isPartnerTyping={Boolean(activeMatchId && partnerTypingByMatch[activeMatchId])}
                  onUserTyping={handleUserTyping}
                  onStopTyping={handleStopTyping}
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
                  pushSyncVersion={pushSyncVersion}
                  onChangeTheme={handleChangeTheme}
                  onUpdateProfile={handleUpdateProfile}
                  onInstantPatchProfile={handleInstantProfilePatch}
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
              className="fixed bottom-0 left-0 right-0 sm:static w-full border-t border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#0b0d17] px-2 pt-2 pb-[max(10px,calc(env(safe-area-inset-bottom)-10px))] grid grid-cols-4 shrink-0 z-40 shadow-none"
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

            {showPushOptInModal && authSession?.userId && (
              <PushOptInModal
                userId={authSession.userId}
                onResult={(res) => {
                  setShowPushOptInModal(false);
                  setPushSyncVersion((v) => v + 1);
                  if (res.ok) {
                    showToast('Anlık bildirimler açıldı.');
                  } else if (res.error) {
                    showToast(res.error);
                  }
                }}
                onDismiss={() => setShowPushOptInModal(false)}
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
