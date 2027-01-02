import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Camera,
  Loader2,
  MapPin,
  MapPinOff,
  MessageCircle,
  Radio,
  X,
} from 'lucide-react';
import { CookieConsentBanner } from './components/CookieConsentBanner';
import { SectionErrorBoundary } from './components/SectionErrorBoundary';
import {
  INTENT_OPTIONS,
  REPORT_CATEGORIES,
  type AccountGateState,
  type AccountStatusResult,
  type AppNotification,
  type AppTab,
  type ChatMessage,
  type ChatThemeKey,
  type CurrentUserProfile,
  type IntentFilter,
  type IntentId,
  type LiveGpsCoordinate,
  type MatchThread,
  type NearbyProfileRecord,
  type RadarScope,
  type ReportCategoryId,
  type TopBannerNotification,
} from './types/radar';
import {
  VISIBILITY_PERSIST_STORAGE_KEY,
  getDiscoveryQueue,
  loadPersistedVisibility,
  savePersistedVisibility,
} from './services/radarService';
import {
  REPORT_CONFIRMATION_TOAST,
  detectScamOrOffPlatformContent,
  scanMessageForAnomaly,
} from './services/trustSafetyService';
import {
  buildSessionFromSupabaseUser,
  clearOAuthIntent,
  readValidOAuthIntent,
  restoreSupabaseSession,
  signOutAccount,
  type AuthSession,
  type EmailSignupDraft,
} from './services/authService';
import {
  canAccessProfileSetupWithSession,
  hasConfirmedEmailSession,
} from './utils/emailOtpLogic';
import {
  DEFAULT_DEMO_AREA,
  calculateHaversineDistanceMeters,
  clearLocationCaches,
  createFallbackCoordinate,
  formatCurrentUserLocationLabel,
  loadCachedOsmGeocode,
  requestCurrentGpsPosition,
  reverseGeocodeCityAndDistrict,
  startHighAccuracyWatch,
} from './services/locationService';
import { normalizeTurkishCityName } from './constants/turkishCities';
import {
  FEEDBACK_STORAGE_KEY,
  SELECTIVE_VISIBILITY_STORAGE_KEY,
  findPresetAvatar,
  formatPresetAvatarValue,
  getDefaultAvatarForGender,
} from './services/complianceService';
import { resolveUploadedPhotoUrl } from './services/avatarUrlService';
import {
  clearPublicProfileCache,
  evictCachedPublicProfile,
} from './services/publicProfileCardService';
import { isSupabaseConfigured, supabase } from './lib/supabase';
import { getCentralizedSession, resetCentralizedSessionGate } from './services/sessionGate';
import { useLongIdleResume } from './hooks/useLongIdleResume';
import {
  buildStartupCacheSnapshot,
  clearStartupCache,
  computeJitteredIntervalMs,
  hydrateCachedMatches,
  hydrateCachedSessionStub,
  hydrateCachedUserProfile,
  LONG_IDLE_THRESHOLD_MS,
  NETWORK_REQUEST_TIMEOUT_MS,
  readStartupCache,
  STARTUP_CACHE_STORAGE_KEY,
  type StartupCacheV1,
  withTimeout,
  writeStartupCache,
} from './utils/startupPerformance';
import {
  cacheUserNickname,
  clearPersistedUserPrefs,
  loadPersistedUserPrefs,
  savePersistedUserPrefs,
  toSupabaseUuid,
} from './utils/userId';
import {
  isPushSupported,
  resetPushSessionSyncFlag,
  syncPushSubscriptionIfGranted,
  unsubscribeFromPushNotifications,
} from './utils/pushNotifications';
import {
  clearAppBadge,
  computeTotalUnreadBadgeCount,
  syncAppBadge,
} from './utils/appBadge';
import {
  buildRadarRequestKey,
  createRadarRequestTracker,
  type RadarRequestTracker,
} from './utils/radarRequestGuard';
import {
  canRewindFromUndoStack,
  popEligibleSkippedProfile,
  promoteRestoredProfileToTop,
  pushSkippedProfile,
  removeIdFromUndoIds,
  removeProfileFromUndoStack,
} from './utils/radarUndoStack';
import {
  acceptMeetupRequestRpc,
  blockMeetupRequestsFromUserRpc,
  blockUserInSupabase,
  buildBlockedUsersSummary,
  checkMyAccountStatusRpc,
  clearLocalUserPhotoUrls,
  clearMatchForUserRpc,
  clearMyLocationInSupabase,
  deleteAccountProfileAndSignOut,
  deleteMatchForUserRpc,
  deleteMessageRpc,
  deleteMyAccountViaApi,
  editMessageRpc,
  endMatchChatRpc,
  ensureUserProfileUpsert,
  fetchActiveMatchesFromSupabase,
  fetchAllBlockedPeerIdsFromSupabase,
  fetchAppBootstrapRpc,
  fetchBlockedUsersFromSupabase,
  fetchMatchMessagesFromSupabase,
  fetchMutedMeetupRequestersFromSupabase,
  fetchMyMatchBlockStatesDetailedRpc,
  fetchNearbyActiveUsersCountRpc,
  fetchNearbyUsersViaRpc,
  fetchSingleMatchStatusFromSupabase,
  fetchUserProfileFromSupabase,
  type BlockedUserRecord,
  handleChatExtensionRpc,
  heartbeatMyPresenceRpc,
  joinMatchChatRpc,
  markIncomingMessagesReadInSupabase,
  muteMeetupRequesterRpc,
  normalizeChatThemeKey,
  patchUserProfileFieldsInSupabase,
  recordUserConsentsRpc,
  reportUserInSupabase,
  sendHeartbeatPresenceKeepalive,
  sendMeetupRequestRpc,
  sendMessageToSupabase,
  setAccountFrozenRpc,
  setActiveChatScreenRpc,
  setMatchThemeRpc,
  setRadarVisibilityRpc,
  skipRadarProfileInSupabase,
  togglePinMessageRpc,
  unblockUserInSupabase,
  undoLastPassInSupabase,
  unmuteMeetupRequesterInSupabase,
  updateMyCityDistrictRpc,
  updateMyRadarPlaceRpc,
  updateRadarScopeInSupabase,
  updateUserLocationRpc,
  updateUserProfileInSupabase,
} from './services/betaSupabaseService';
import {
  hasRealProfilePhoto,
  isPhotoRequiredMeetupError,
  stripLegacyBoilerplateNote,
} from './utils/radarCardHelpers';
import { sanitizeDisplayUnicode } from './utils/contentSafety';
import {
  applyMatchBlockStates,
  filterVisibleMessagesForUser,
  isMatchActiveForRadarExclusion,
  isMatchChatBlocked,
  isMatchChatEnded,
  markExpiredMatchesInPlace,
  mergeMatchLifecycleFields,
  resolveMyClearedAtMs,
} from './utils/matchChatLifecycle';
import {
  AUTO_OPENED_MATCH_IDS_STORAGE_KEY,
  getAutoOpenedMatchIds,
  markMatchIdAutoOpened,
  shouldAutoOpenIncomingMatch,
} from './utils/matchAutoOpen';
import {
  extractBlockedPeerIdsFromMatchBlockStates,
  isBlockedMessageErrorText,
  resolveUserBlockRealtimeEvent,
  type UserBlockRealtimeRecord,
} from './utils/userBlockRealtime';
import { fetchAppConfigFromSupabase } from './services/appConfigService';
import {
  DEFAULT_APP_CONFIG,
  DEFAULT_CHAT_DISABLED_MESSAGE,
  type AppConfig,
} from './utils/appConfig';
import { DEFAULT_MEETUP_REQUEST_REJECTED_MESSAGE } from './utils/meetupRequestProtection';
import {
  buildChatListRouteUrl,
  buildTabRouteUrl,
  ensureAcceptedMatchInList,
  isMatchThreadTimerExpired,
  mergeMatchTimerFields,
  parseNullableTimestampMs,
} from './utils/acceptMeetupFlow';
import { registerFallbackPopStateHandler } from './hooks/useSwipeBack';
import {
  isEndedMatchErrorText,
  shouldSendOnlinePresenceHeartbeat,
} from './utils/presenceLifecycleLogic';
import {
  PWA_RESUME_STALE_REFRESH_MS,
  RESUME_RESYNC_THROTTLE_MS,
  hasUnreadPartnerMessages,
  shouldRefreshOnResume,
  shouldRunWakeResync,
  shouldScheduleChannelRetry,
} from './utils/realtimeRecoveryLogic';
import {
  SELF_INTERACTION_ERROR_MESSAGE,
  buildInboxMessagesMatchIdsFilter,
  canAutoCompleteOnboardingFromDbProfile,
  canInvokeUpdateUserLocation,
  createInFlightKeyLock,
  createMonotonicRequestTracker,
  isFrozenOrForbiddenAccountError,
  isSelfInteraction,
} from './utils/clientSecurityGuards';
import {
  mapBootstrapMatchesToThreads,
  mapBootstrapProfileToRow,
  type AppBootstrapData,
} from './utils/appBootstrap';
import {
  getServerClockOffsetMs,
  getServerNowMs,
  hydrateServerClockOffset,
  resetServerClock,
} from './utils/serverClock';
import {
  CHAT_REALTIME_FALLBACK_POLL_MS,
  TYPING_BROADCAST_DEBOUNCE_MS,
  TYPING_BROADCAST_THROTTLE_MS,
  TYPING_INACTIVITY_STOP_MS,
  TYPING_PARTNER_STALE_MS,
  applyRealtimeMessageToMatchesIfChanged,
  canRunPresenceHeartbeat,
  canTrackScopedChatPresence,
  extractScopedMatchOnlineUserIds,
  isChatRealtimeSubscribedStatus,
  markIncomingMessagesReadLocally,
  mergeChatMessages,
  mergeMatchesPreservingMessages,
  mergeMatchesPreservingMessagesIfChanged,
  reconcileOptimisticMessage,
  shouldRunChatPollingFallback,
  shouldRunSilentChatRefresh,
} from './services/chatRealtimeService';
import {
  CHAT_REPORT_REASONS,
  type ChatReportReasonId,
} from './services/chatSafetyService';
import {
  formatChatUnreadBadgeCount,
  resolveChatListUnreadCount,
} from './services/chatV2Service';
import {
  PRESENCE_HEARTBEAT_INTERVAL_MS,
  RADAR_POLL_INTERVAL_MS,
  normalizeProfileGender,
  normalizeProfileIntent,
  normalizeRadarScope,
  resolveAvatarUrl,
  sanitizeProfilePhotoUrls,
  type NearbyCountPermissionState,
} from './services/radarDiscoveryService';
import { CURRENT_KVKK_VERSION } from './constants/legal';
import {
  CHAT_SAFETY_ACK_STORAGE_KEY,
  PUSH_OPT_IN_DISMISSED_SESSION_KEY,
} from './constants/storageKeys';
import {
  clearPendingOAuthConsents,
  evaluatePostAuthConsentState,
  parseLegalHashRoute,
  readValidPendingOAuthConsents,
  type PublicLegalTab,
} from './utils/legalConsent';
import { RadarScreen } from './components/RadarScreen';
import { SplashScreen } from './components/SplashScreen';
import { TopNotificationBanner } from './components/TopNotificationBanner';
import { UserAvatar } from './components/UserAvatar';
import {
  NOTIF_STORAGE_KEY,
  loadNotificationPrefs,
  saveNotificationPrefs,
  type NotificationPrefs,
} from './utils/notificationPrefs';
import { OfflineIndicator } from './components/PWAInstallBanner';
import { InAppBrowserBanner } from './components/InAppBrowserBanner';
import { TopInstallBanner } from './components/TopInstallBanner';
import {
  captureFirstTouchAttribution,
  recordSignupAttributionOnce,
  trackEvent,
} from './utils/attribution';

captureFirstTouchAttribution();

const MUTATION_RPC_TIMEOUT_MS = 12_000;
const SHORT_RESUME_SYNC_TIMEOUT_MS = 10_000;

const AuthScreen = lazy(() =>
  import('./components/AuthScreen').then((m) => ({ default: m.AuthScreen }))
);
const EmailOtpVerificationScreen = lazy(() =>
  import('./components/EmailOtpVerificationScreen').then((m) => ({
    default: m.EmailOtpVerificationScreen,
  }))
);
const FrozenAccountScreen = lazy(() =>
  import('./components/FrozenAccountScreen').then((m) => ({ default: m.FrozenAccountScreen }))
);
const IntroOnboardingScreen = lazy(() =>
  import('./components/IntroOnboardingScreen').then((m) => ({ default: m.IntroOnboardingScreen }))
);
const PasswordRecoveryScreen = lazy(() =>
  import('./components/PasswordRecoveryScreen').then((m) => ({
    default: m.PasswordRecoveryScreen,
  }))
);
const ChatScreen = lazy(() =>
  import('./components/ChatScreen').then((m) => ({ default: m.ChatScreen }))
);
const ProfileScreen = lazy(() =>
  import('./components/ProfileScreen').then((m) => ({ default: m.ProfileScreen }))
);
const OnboardingFlow = lazy(() =>
  import('./components/OnboardingFlow').then((m) => ({ default: m.OnboardingFlow }))
);
const ProfilePhotoSetupScreen = lazy(() =>
  import('./components/ProfilePhotoSetupScreen').then((m) => ({
    default: m.ProfilePhotoSetupScreen,
  }))
);
const NotificationsScreen = lazy(() =>
  import('./components/NotificationsScreen').then((m) => ({ default: m.NotificationsScreen }))
);
const LegalHubModal = lazy(() =>
  import('./components/LegalHubModal').then((m) => ({ default: m.LegalHubModal }))
);
const ReportSheet = lazy(() =>
  import('./components/ReportSheet').then((m) => ({ default: m.ReportSheet }))
);
const MatchCelebrationModal = lazy(() =>
  import('./components/MatchCelebrationModal').then((m) => ({
    default: m.MatchCelebrationModal,
  }))
);
const PushOptInModal = lazy(() =>
  import('./components/PushOptInModal').then((m) => ({ default: m.PushOptInModal }))
);

const SCREEN_SUSPENSE_FALLBACK = (
  <div className="flex-1 min-h-0 w-full bg-[#F5F7FA] dark:bg-[#070913]" aria-busy="true" />
);

const ACCOUNT_FROZEN_SYNC_STORAGE_KEY = 'karsilas_account_frozen_sync_v1';

function writeAccountFrozenSyncState(userId: string, frozen: boolean): void {
  if (typeof window === 'undefined' || !userId) return;
  try {
    window.localStorage.setItem(
      ACCOUNT_FROZEN_SYNC_STORAGE_KEY,
      JSON.stringify({ userId, frozen, ts: Date.now() })
    );
  } catch {
    // ignore localStorage errors
  }
}

interface PendingDeepLinkTarget {
  tab: AppTab | null;
  matchId: string | null;
}

function parseAppDeepLinkTarget(rawUrl: string): PendingDeepLinkTarget | null {
  try {
    const baseOrigin =
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : 'https://karsilas.app';
    const url = new URL(rawUrl, baseOrigin);
    const tabParam = url.searchParams.get('tab');
    const matchParam =
      url.searchParams.get('chat') ||
      url.searchParams.get('matchId') ||
      url.searchParams.get('match');
    if (!tabParam && !matchParam) return null;

    const normalizedTab = tabParam === 'chats' ? 'chat' : tabParam;
    const validTab: AppTab | null =
      normalizedTab === 'radar' ||
      normalizedTab === 'chat' ||
      normalizedTab === 'notifications' ||
      normalizedTab === 'profile'
        ? normalizedTab
        : null;

    return {
      tab: matchParam ? 'chat' : validTab,
      matchId: matchParam ? matchParam.trim() || null : null,
    };
  } catch {
    return null;
  }
}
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
  clearAllNotificationsInSupabase,
  computeUnreadNotificationCount,
  dedupeAndPrependNotification,
  deleteNotificationInSupabase,
  enrichSingleNotificationRow,
  fetchNotificationsFromSupabase,
  filterNotificationsExcludingBlocked,
  getCountdownWarningThreshold,
  isInAppNotificationVisible,
  markAllNotificationsReadInSupabase,
  markNotificationReadInSupabase,
  resolveEffectiveUnreadNotificationCount,
  respondToMeetupRequestInSupabase,
  rollbackFailedClearAllNotifications,
  rollbackFailedMarkAllNotificationsRead,
  rollbackFailedNotificationDelete,
  type RawNotificationRow,
} from './services/notificationService';
import { useTheme } from './hooks/useTheme';
import {
  parseThemePreference,
  type ThemePreference,
} from './services/themeService';

const LOCATION_DRIFT_THRESHOLD_METERS = 20;
const LOCATION_UPLOAD_THROTTLE_MS = 2 * 60 * 1000;
const LOCATION_MIN_INTERVAL_MS = 15 * 1000;
const NEARBY_REFRESH_DEBOUNCE_MS = 3500;
const RESUME_SYNC_COOLDOWN_MS = RESUME_RESYNC_THROTTLE_MS;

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

function triggerForegroundHaptic(): void {
  try {
    if (
      typeof document !== 'undefined' &&
      document.visibilityState === 'visible' &&
      typeof navigator !== 'undefined' &&
      typeof navigator.vibrate === 'function'
    ) {
      navigator.vibrate(100);
    }
  } catch {
    // ignore browser vibration restriction errors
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
    liveNote: stripLegacyBoilerplateNote(session.statusNote),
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
  const initialStartupCacheRef = useRef<StartupCacheV1 | null>(
    initialRecoveryUrlRef.current.status === 'none' ? readStartupCache() : null
  );
  const [authLoading, setAuthLoading] = useState<boolean>(
    () => initialStartupCacheRef.current === null
  );
  const [authGateReady, setAuthGateReady] = useState<boolean>(false);
  const [authSession, setAuthSession] = useState<AuthSession | null>(() =>
    initialStartupCacheRef.current
      ? hydrateCachedSessionStub(initialStartupCacheRef.current)
      : null
  );
  const [accountGateState, setAccountGateState] = useState<AccountGateState>('VERIFYING');
  const accountGateStateRef = useRef<AccountGateState>(accountGateState);
  accountGateStateRef.current = accountGateState;
  const [accountStatusRetrying, setAccountStatusRetrying] = useState<boolean>(false);
  const [hasPassword, setHasPassword] = useState<boolean>(true);
  const [pendingPhotoSetup, setPendingPhotoSetup] = useState<boolean>(false);
  const pendingPhotoSetupRef = useRef<boolean>(pendingPhotoSetup);
  pendingPhotoSetupRef.current = pendingPhotoSetup;
  const [pendingEmailVerification, setPendingEmailVerification] = useState<{
    email: string;
    signupDraft?: EmailSignupDraft;
  } | null>(null);
  const [needsOnboardingConsent, setNeedsOnboardingConsent] = useState<boolean>(false);
  const [publicLegalTab, setPublicLegalTab] = useState<PublicLegalTab | null>(() =>
    typeof window !== 'undefined' ? parseLegalHashRoute(window.location.hash) : null
  );
  const isSigningUpRef = useRef<boolean>(false);
  const [user, setUser] = useState<CurrentUserProfile>(() =>
    initialStartupCacheRef.current
      ? hydrateCachedUserProfile(initialStartupCacheRef.current)
      : createEmptyUserProfile()
  );

  const handleCompleteIntro = useCallback(() => {
    markIntroOnboardingDone(typeof window !== 'undefined' ? window.localStorage : null);
    setIntroDone(true);
  }, []);

  const [showLaunchSplash, setShowLaunchSplash] = useState<boolean>(() =>
    typeof window !== 'undefined' ? parseLegalHashRoute(window.location.hash) === null : true
  );
  const [activeTab, setActiveTab] = useState<AppTab>('radar');
  const [profileRetapSeq, setProfileRetapSeq] = useState<number>(0);
  const [isVisible, setIsVisible] = useState<boolean>(() =>
    initialStartupCacheRef.current
      ? initialStartupCacheRef.current.profile.isVisible
      : loadPersistedVisibility(false)
  );
  const [radarScope, setRadarScope] = useState<RadarScope>('turkey');

  const [intentFilter, setIntentFilter] = useState<IntentFilter>('all');
  const [locationPermissionDenied, setLocationPermissionDenied] = useState<boolean>(false);
  const [locationUnavailable, setLocationUnavailable] = useState<boolean>(false);
  const [isRefreshingLocation, setIsRefreshingLocation] = useState<boolean>(false);
  const [isRefreshingRadar, setIsRefreshingRadar] = useState<boolean>(false);
  const [nearbyActiveCount, setNearbyActiveCount] = useState<number | null>(null);
  const [nearbyCountPermission, setNearbyCountPermission] =
    useState<NearbyCountPermissionState>('unknown');
  const countCoordsRef = useRef<{ lat: number; lng: number } | null>(null);

  const [profiles, setProfiles] = useState<NearbyProfileRecord[]>([]);
  const [passedIds, setPassedIds] = useState<string[]>([]);
  const [mutedRadarIds, setMutedRadarIds] = useState<string[]>([]);
  const [skippedHistory, setSkippedHistory] = useState<NearbyProfileRecord[]>([]);
  const [wavedIds, setWavedIds] = useState<string[]>([]);
  const [blockedIds, setBlockedIds] = useState<string[]>([]);
  const blockedIdsRef = useRef<string[]>(blockedIds);
  blockedIdsRef.current = blockedIds;
  const [blockedUserRecords, setBlockedUserRecords] = useState<Record<string, BlockedUserRecord>>({});
  const [mutedRequesterRecords, setMutedRequesterRecords] = useState<BlockedUserRecord[]>([]);
  const blockedPeerIdsRef = useRef<string[]>([]);
  const lastMatchesFetchedAtRef = useRef<number>(0);
  const totalUnreadBadgeCountRef = useRef<number>(0);
  const [showPushOptInModal, setShowPushOptInModal] = useState<boolean>(false);
  const [pushSyncVersion, setPushSyncVersion] = useState<number>(0);
  const [photoRequiredPromptOpen, setPhotoRequiredPromptOpen] = useState<boolean>(false);
  const [autoOpenPhotoUpload, setAutoOpenPhotoUpload] = useState<boolean>(false);
  const [appConfig, setAppConfig] = useState<AppConfig>(() => {
    if (initialStartupCacheRef.current?.clockOffsetMs !== undefined) {
      hydrateServerClockOffset(initialStartupCacheRef.current.clockOffsetMs);
    }
    return initialStartupCacheRef.current?.appConfig
      ? { ...initialStartupCacheRef.current.appConfig }
      : { ...DEFAULT_APP_CONFIG };
  });
  const appConfigRef = useRef<AppConfig>(appConfig);
  appConfigRef.current = appConfig;

  useEffect(() => {
    // Authenticated users receive `app_config` directly from `get_app_bootstrap()` (with fallback);
    // fetch standalone app_config only when unauthenticated (e.g. Sign-Up / Landing gate).
    if (authSession?.userId) return;
    let active = true;
    void withTimeout(fetchAppConfigFromSupabase(), NETWORK_REQUEST_TIMEOUT_MS, 'app_config')
      .then((cfg) => {
        if (active) {
          setAppConfig(cfg);
        }
      })
      .catch(() => {
        // Keep default app config if startup config fetch times out
      });
    return () => {
      active = false;
    };
  }, [authSession?.userId]);

  const [matches, setMatches] = useState<MatchThread[]>(() =>
    initialStartupCacheRef.current ? hydrateCachedMatches(initialStartupCacheRef.current) : []
  );
  const [activeMatchId, setActiveMatchId] = useState<string | null>(null);
  const [expiredPurgedMatchName, setExpiredPurgedMatchName] = useState<string | null>(null);
  const [celebrationMatch, setCelebrationMatch] = useState<MatchThread | null>(null);
  const [reportTarget, setReportTarget] = useState<{
    id: string;
    name: string;
    matchId?: string;
  } | null>(null);

  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const notificationsRef = useRef<AppNotification[]>(notifications);
  notificationsRef.current = notifications;
  const notificationsFetchSeqRef = useRef<number>(0);
  const [cachedUnreadNotificationsCount, setCachedUnreadNotificationsCount] = useState<number>(
    () => initialStartupCacheRef.current?.unreadNotificationCount ?? 0
  );
  const [notificationsHydrated, setNotificationsHydrated] = useState<boolean>(false);
  const [notificationsLoading, setNotificationsLoading] = useState<boolean>(false);
  const [topBanner, setTopBanner] = useState<TopBannerNotification | null>(null);
  const topBannerTimerRef = useRef<number | null>(null);
  const firedCountdownWarningsRef = useRef<Set<string>>(new Set());

  const [notificationPrefs, setNotificationPrefs] = useState<NotificationPrefs>(() =>
    loadNotificationPrefs()
  );
  const notifPrefsRef = useRef(notificationPrefs);
  notifPrefsRef.current = notificationPrefs;

  const [now, setNow] = useState<number>(() => getServerNowMs());
  const [liveLocationLabel, setLiveLocationLabel] = useState<string>(() => {
    const cached = loadCachedOsmGeocode();
    if (cached) return formatCurrentUserLocationLabel(cached);
    if (
      initialStartupCacheRef.current?.profile.neighborhood ||
      initialStartupCacheRef.current?.profile.district ||
      initialStartupCacheRef.current?.profile.city
    ) {
      return formatCurrentUserLocationLabel({
        neighborhood: initialStartupCacheRef.current.profile.neighborhood,
        district: initialStartupCacheRef.current.profile.district,
        city: initialStartupCacheRef.current.profile.city,
      });
    }
    return DEFAULT_DEMO_AREA;
  });
  const [isLocating, setIsLocating] = useState<boolean>(false);
  const [isRadarLoading, setIsRadarLoading] = useState<boolean>(false);
  const [isVisibilityToggling, setIsVisibilityToggling] = useState<boolean>(false);
  const [liveCoords, setLiveCoords] = useState<LiveGpsCoordinate>(() =>
    createFallbackCoordinate()
  );
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [toastTone, setToastTone] = useState<'default' | 'warning'>('default');
  const [proximityToast, setProximityToast] = useState<{
    id: string;
    profileName: string;
  } | null>(null);

  const [onlineUserIds, setOnlineUserIds] = useState<Set<string>>(() => new Set());
  const [partnerTypingByMatch, setPartnerTypingByMatch] = useState<Record<string, boolean>>({});
  const [realtimeReconnectKey, setRealtimeReconnectKey] = useState<number>(0);
  const [isChatRealtimeConnected, setIsChatRealtimeConnected] = useState<boolean>(false);
  const isChatRealtimeConnectedRef = useRef<boolean>(false);
  const hasChatRealtimeSubscribedOnceRef = useRef<boolean>(false);
  const realtimeRetryCountRef = useRef<number>(0);
  const realtimeRetryTimerRef = useRef<number | null>(null);
  const profileEditDirtyRef = useRef<boolean>(false);
  const profileUpdateInFlightRef = useRef<boolean>(false);
  const mutationLockRef = useRef(createInFlightKeyLock());
  const chatMessageLoadTrackerRef = useRef(createMonotonicRequestTracker());

  const clearRealtimeRetryTimer = useCallback(() => {
    if (realtimeRetryTimerRef.current !== null) {
      window.clearTimeout(realtimeRetryTimerRef.current);
      realtimeRetryTimerRef.current = null;
    }
  }, []);

  const scheduleRealtimeRecovery = useCallback(
    (
      status: string,
      isEffectCancelled: () => boolean,
      channelName?: string,
      err?: unknown
    ) => {
      if (status === 'SUBSCRIBED') {
        realtimeRetryCountRef.current = 0;
        clearRealtimeRetryTimer();
        return;
      }

      if (!isEffectCancelled() && (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT')) {
        console.error(
          `[Karşılaş Realtime] Channel "${channelName ?? 'unknown'}" encountered ${status}`,
          err ?? ''
        );
      }

      const isVisible =
        typeof document === 'undefined' || document.visibilityState === 'visible';
      const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;

      const decision = shouldScheduleChannelRetry({
        status,
        retryCount: realtimeRetryCountRef.current,
        isVisible,
        isOnline,
        isUnmounting: isEffectCancelled(),
      });

      if (!decision.shouldRetry || decision.delayMs === null) return;
      if (realtimeRetryTimerRef.current !== null) return;

      realtimeRetryCountRef.current += 1;
      realtimeRetryTimerRef.current = window.setTimeout(() => {
        realtimeRetryTimerRef.current = null;
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
        setRealtimeReconnectKey((prev) => prev + 1);
      }, decision.delayMs);
    },
    [clearRealtimeRetryTimer]
  );

  useEffect(() => clearRealtimeRetryTimer, [clearRealtimeRetryTimer]);
  const [pendingTabSwitch, setPendingTabSwitch] = useState<AppTab | null>(null);
  const lastLocationUploadRef = useRef<{ lat: number; lng: number; at: number } | null>(null);
  const lastRadarFetchCoordRef = useRef<{ lat: number; lng: number } | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const lastSyncedCityDistrictRef = useRef<string>('');
  const liveLocationLabelRef = useRef<string>(DEFAULT_DEMO_AREA);
  liveLocationLabelRef.current = liveLocationLabel;
  const userRef = useRef<CurrentUserProfile>(user);
  userRef.current = user;
  const liveCoordsRef = useRef<LiveGpsCoordinate>(liveCoords);
  liveCoordsRef.current = liveCoords;
  const radarScopeRef = useRef<RadarScope>(radarScope);
  radarScopeRef.current = radarScope;
  const intentFilterRef = useRef<IntentFilter>(intentFilter);
  intentFilterRef.current = intentFilter;
  const isVisibleRef = useRef<boolean>(isVisible);
  isVisibleRef.current = isVisible;
  const locationUploadInFlightRef = useRef<Promise<{
    ok: boolean;
    throttled?: boolean;
    radarClosed?: boolean;
    error?: string;
  }> | null>(null);
  const nearbyRefreshInFlightRef = useRef<Promise<void> | null>(null);
  const radarFetchSeqRef = useRef<number>(0);
  const manualScopeSwitchRef = useRef<{ scope: RadarScope; at: number } | null>(null);
  const radarRequestTrackerRef = useRef<RadarRequestTracker | null>(null);
  if (!radarRequestTrackerRef.current) {
    radarRequestTrackerRef.current = createRadarRequestTracker();
  }
  const lastNearbyRefreshAtRef = useRef<number>(0);
  const lastAuthHydratedRef = useRef<{ uid: string; at: number } | null>(null);
  const lastActivatedAtRef = useRef<number>(0);
  const activatingVisibilityRef = useRef<boolean>(false);
  const visibilityToggleInFlightRef = useRef<boolean>(false);
  const lastResumeSyncAtRef = useRef<number>(0);
  const matchesRef = useRef<MatchThread[]>(matches);
  matchesRef.current = matches;
  const activeTabRef = useRef<AppTab>(activeTab);
  activeTabRef.current = activeTab;
  const activeMatchIdRef = useRef<string | null>(activeMatchId);
  activeMatchIdRef.current = activeMatchId;
  const activeChatMessagesSubscribedMatchIdRef = useRef<string | null>(null);
  const activeChatRoomChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const typingLastSentRef = useRef<number>(0);
  const typingDebounceTimerRef = useRef<number | null>(null);
  const typingStopTimerRef = useRef<number | null>(null);
  const isBroadcastingTypingRef = useRef<boolean>(false);
  const partnerTypingTimerRef = useRef<number | null>(null);
  const lastNowStateSyncAtRef = useRef<number>(getServerNowMs());
  const firedTimerPhaseSyncKeysRef = useRef<Set<string>>(new Set());
  const isAuthenticated = Boolean(authSession?.userId);
  const isAuthenticatedRef = useRef<boolean>(isAuthenticated);
  isAuthenticatedRef.current = isAuthenticated;
  const authSessionRef = useRef<AuthSession | null>(authSession);
  authSessionRef.current = authSession;
  const activeAuthUidRef = useRef<string | null>(null);
  activeAuthUidRef.current = isAuthenticated
    ? toSupabaseUuid(user.id || authSession?.userId || '')
    : null;
  const hydrateLiveUserDataRef = useRef<
    ((session: AuthSession) => Promise<AccountGateState>) | null
  >(null);
  const authGateReadyRef = useRef<boolean>(authGateReady);
  authGateReadyRef.current = authGateReady;
  const inboxChannelSeqRef = useRef<number>(0);
  const prevInboxMessagesFilterRef = useRef<string | null | undefined>(undefined);
  const inboxCatchupTimerRef = useRef<number | null>(null);
  const pendingDeepLinkRef = useRef<PendingDeepLinkTarget | null>(
    typeof window !== 'undefined' ? parseAppDeepLinkTarget(window.location.href) : null
  );
  const [pendingDeepLinkVersion, setPendingDeepLinkVersion] = useState<number>(0);

  // Automatic Web Push opt-in modal on app entry when permission is 'default' and not dismissed this session
  useEffect(() => {
    if (
      showLaunchSplash ||
      !authGateReady ||
      !isAuthenticated ||
      authLoading ||
      passwordRecoveryMode ||
      pendingPhotoSetup ||
      accountGateState !== 'ACTIVE' ||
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
    authGateReady,
    isAuthenticated,
    authLoading,
    passwordRecoveryMode,
    pendingPhotoSetup,
    accountGateState,
    user.onboardingCompleted,
  ]);

  // First-touch attribution recording once per authenticated user (non-blocking)
  useEffect(() => {
    if (!authGateReady || !isAuthenticated || !authSession?.userId) return;
    recordSignupAttributionOnce(authSession.userId);
  }, [authGateReady, isAuthenticated, authSession?.userId]);

  // PUSH-01: Multi-device Web Push sync — at most ONCE per session when permission is granted & account is ACTIVE
  const pushSyncedUserIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (
      !authGateReady ||
      !isAuthenticated ||
      accountGateState !== 'ACTIVE' ||
      !authSession?.userId
    ) {
      return;
    }
    const uid = authSession.userId;
    if (pushSyncedUserIdRef.current === uid) return;
    pushSyncedUserIdRef.current = uid;
    let cancelled = false;

    void syncPushSubscriptionIfGranted(uid).then((res) => {
      if (!cancelled && res.synced) {
        setPushSyncVersion((v) => v + 1);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [authGateReady, isAuthenticated, accountGateState, authSession?.userId]);

  const clearConsumedDeepLinkFromUrl = useCallback(() => {
    if (typeof window === 'undefined' || !window.history?.replaceState) return;
    try {
      const url = new URL(window.location.href);
      const hadChatRoute =
        url.searchParams.get('tab') === 'chat' ||
        url.searchParams.get('tab') === 'chats' ||
        Boolean(
          url.searchParams.get('chat') ||
            url.searchParams.get('matchId') ||
            url.searchParams.get('match')
        );
      if (
        !url.searchParams.has('tab') &&
        !url.searchParams.has('chat') &&
        !url.searchParams.has('matchId') &&
        !url.searchParams.has('match')
      ) {
        return;
      }
      url.searchParams.delete('tab');
      url.searchParams.delete('chat');
      url.searchParams.delete('matchId');
      url.searchParams.delete('match');
      if (hadChatRoute) {
        url.searchParams.set('tab', 'chat');
      }
      const nextSearch = url.searchParams.toString();
      const cleaned = `${url.pathname}${nextSearch ? `?${nextSearch}` : ''}${url.hash}`;
      window.history.replaceState(window.history.state, '', cleaned);
    } catch {
      // ignore URL parsing errors
    }
  }, []);

  const clearDeepLinkParamsOnLogout = useCallback(() => {
    if (typeof window === 'undefined' || !window.history?.replaceState) return;
    try {
      const url = new URL(window.location.href);
      if (
        !url.searchParams.has('tab') &&
        !url.searchParams.has('chat') &&
        !url.searchParams.has('matchId') &&
        !url.searchParams.has('match')
      ) {
        return;
      }
      url.searchParams.delete('tab');
      url.searchParams.delete('chat');
      url.searchParams.delete('matchId');
      url.searchParams.delete('match');
      const nextSearch = url.searchParams.toString();
      const cleaned = `${url.pathname}${nextSearch ? `?${nextSearch}` : ''}${url.hash}`;
      window.history.replaceState(window.history.state, '', cleaned);
    } catch {
      // ignore URL parsing errors
    }
  }, []);

  const resetClientSessionState = useCallback(
    (previousUserId?: string | null) => {
      const uidForCleanup = previousUserId ?? userRef.current?.id;
      clearLocationCaches();
      clearPublicProfileCache();
      clearLocalUserPhotoUrls(uidForCleanup);
      clearPersistedUserPrefs(uidForCleanup);
      resetCentralizedSessionGate();
      resetServerClock();
      manualScopeSwitchRef.current = null;
      firedCountdownWarningsRef.current.clear();
      firedTimerPhaseSyncKeysRef.current.clear();
      lastRadarFetchCoordRef.current = null;
      initialStartupCacheRef.current = null;
      lastAuthHydratedRef.current = null;
      lastMatchesFetchedAtRef.current = 0;
      countCoordsRef.current = null;
      lastSyncedCityDistrictRef.current = '';
      blockedIdsRef.current = [];
      blockedPeerIdsRef.current = [];
      pendingDeepLinkRef.current = null;
      pushSyncedUserIdRef.current = null;
      resetPushSessionSyncFlag();
      clearDeepLinkParamsOnLogout();

      if (typeof window !== 'undefined') {
        try {
          window.localStorage.removeItem(NOTIF_STORAGE_KEY);
          window.localStorage.removeItem(CHAT_SAFETY_ACK_STORAGE_KEY);
          window.localStorage.removeItem(FEEDBACK_STORAGE_KEY);
          window.localStorage.removeItem(SELECTIVE_VISIBILITY_STORAGE_KEY);
          window.localStorage.removeItem(ACCOUNT_FROZEN_SYNC_STORAGE_KEY);
        } catch {
          // ignore localStorage errors
        }
        try {
          window.sessionStorage.removeItem(AUTO_OPENED_MATCH_IDS_STORAGE_KEY);
          window.sessionStorage.removeItem(PUSH_OPT_IN_DISMISSED_SESSION_KEY);
        } catch {
          // ignore sessionStorage errors
        }
      }

      const fallbackCoord = createFallbackCoordinate();
      liveCoordsRef.current = fallbackCoord;
      setLiveCoords(fallbackCoord);
      setLiveLocationLabel(DEFAULT_DEMO_AREA);

      radarScopeRef.current = 'turkey';
      setRadarScope('turkey');
      intentFilterRef.current = 'all';
      setIntentFilter('all');
      isVisibleRef.current = false;
      setIsVisible(false);
      savePersistedVisibility(false);

      accountGateStateRef.current = 'UNAUTHENTICATED';
      setAccountGateState('UNAUTHENTICATED');
      setAuthSession(null);
      setUser(createEmptyUserProfile());
      setProfiles([]);
      setPassedIds([]);
      setWavedIds([]);
      setSkippedHistory([]);
      setMutedRadarIds([]);
      setPartnerTypingByMatch({});
      setOnlineUserIds(new Set());
      setExpiredPurgedMatchName(null);
      setProximityToast(null);
      setPendingTabSwitch(null);
      setPhotoRequiredPromptOpen(false);
      setAutoOpenPhotoUpload(false);
      setBlockedIds([]);
      setBlockedUserRecords({});
      setMutedRequesterRecords([]);
      setNearbyActiveCount(null);
      setNearbyCountPermission('unknown');
      setCelebrationMatch(null);
      setReportTarget(null);
      setMatches([]);
      setNotifications([]);
      setNotificationsHydrated(false);
      setCachedUnreadNotificationsCount(0);
      setActiveMatchId(null);
      setTopBanner(null);
    },
    [clearDeepLinkParamsOnLogout]
  );

  const applyLocalFrozenAccountState = useCallback(
    (options?: { persistVisibility?: boolean }) => {
      pushSyncedUserIdRef.current = null;
      resetPushSessionSyncFlag();
      isVisibleRef.current = false;
      setIsVisible(false);
      if (options?.persistVisibility !== false) {
        savePersistedVisibility(false);
      }
      clearLocationCaches();
      setProfiles([]);
      setMatches([]);
      setNotifications([]);
      setNotificationsHydrated(false);
      setCachedUnreadNotificationsCount(0);
      setActiveMatchId(null);
      setTopBanner(null);
      accountGateStateRef.current = 'FROZEN';
      setAccountGateState('FROZEN');
      void clearAppBadge();
    },
    []
  );

  // Deep-link handling when opening the app from a Web Push notification (?chat=<matchId>, ?tab=notifications, ?tab=chats).
  // Preserves target in `pendingDeepLinkRef` until `authGateReady` confirms a live session (surviving bootstrap & re-login).
  const applyAppDeepLink = useCallback((rawUrl: string) => {
    const parsed = parseAppDeepLinkTarget(rawUrl);
    if (!parsed) return false;

    if (!isAuthenticatedRef.current || !authGateReadyRef.current) {
      pendingDeepLinkRef.current = parsed;
      setPendingDeepLinkVersion((v) => v + 1);
      return true;
    }

    if (parsed.matchId) {
      setActiveTab('chat');
      setActiveMatchId(parsed.matchId);
    } else if (parsed.tab) {
      setActiveTab(parsed.tab);
      setActiveMatchId(null);
    }
    pendingDeepLinkRef.current = null;
    return true;
  }, []);

  useEffect(() => {
    if (
      !isAuthenticated ||
      !authGateReady ||
      accountGateState !== 'ACTIVE' ||
      !user.onboardingCompleted ||
      typeof window === 'undefined'
    ) {
      return;
    }

    const target = pendingDeepLinkRef.current ?? parseAppDeepLinkTarget(window.location.href);
    if (!target) return;

    if (target.matchId) {
      setActiveTab('chat');
      setActiveMatchId(target.matchId);
    } else if (target.tab) {
      setActiveTab(target.tab);
      setActiveMatchId(null);
    }

    pendingDeepLinkRef.current = null;
    clearConsumedDeepLinkFromUrl();
  }, [
    isAuthenticated,
    authGateReady,
    accountGateState,
    user.onboardingCompleted,
    pendingDeepLinkVersion,
    clearConsumedDeepLinkFromUrl,
  ]);

  const clearToast = useCallback(() => {
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToastMessage(null);
    setToastTone('default');
  }, []);

  const showToast = useCallback(
    (message: string, durationMs = 3800, tone: 'default' | 'warning' = 'default') => {
      setToastTone(tone);
      setToastMessage(message);
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current);
      }
      const effectiveDuration = durationMs === 0 ? 15000 : durationMs;
      toastTimerRef.current = window.setTimeout(() => {
        setToastMessage(null);
        setToastTone('default');
      }, effectiveDuration);
    },
    []
  );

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

      triggerForegroundHaptic();
    },
    []
  );

  // PF-06: Clear toast and top-banner timers on unmount
  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
      if (topBannerTimerRef.current) {
        window.clearTimeout(topBannerTimerRef.current);
        topBannerTimerRef.current = null;
      }
    };
  }, []);

  // PF-07: Debounce startup cache writes (~1.5s) and flush pending snapshot on `pagehide`
  const startupCacheTimerRef = useRef<number | null>(null);
  const pendingStartupCacheSnapshotRef = useRef<ReturnType<typeof buildStartupCacheSnapshot>>(null);

  const cancelPendingStartupCache = useCallback(() => {
    if (startupCacheTimerRef.current !== null) {
      window.clearTimeout(startupCacheTimerRef.current);
      startupCacheTimerRef.current = null;
    }
    pendingStartupCacheSnapshotRef.current = null;
  }, []);

  const flushPendingStartupCache = useCallback(() => {
    if (startupCacheTimerRef.current !== null) {
      window.clearTimeout(startupCacheTimerRef.current);
      startupCacheTimerRef.current = null;
    }
    const pending = pendingStartupCacheSnapshotRef.current;
    pendingStartupCacheSnapshotRef.current = null;
    const activeUid = activeAuthUidRef.current;
    if (pending && activeUid && pending.userId === activeUid) {
      writeStartupCache(pending);
    }
  }, []);

  const scheduleStartupCacheWrite = useCallback(
    (snapshot: NonNullable<ReturnType<typeof buildStartupCacheSnapshot>>) => {
      const currentActiveUid = activeAuthUidRef.current;
      if (!currentActiveUid || snapshot.userId !== currentActiveUid) {
        return;
      }
      pendingStartupCacheSnapshotRef.current = snapshot;
      if (startupCacheTimerRef.current !== null) {
        window.clearTimeout(startupCacheTimerRef.current);
      }
      startupCacheTimerRef.current = window.setTimeout(() => {
        startupCacheTimerRef.current = null;
        const latest = pendingStartupCacheSnapshotRef.current;
        pendingStartupCacheSnapshotRef.current = null;
        const activeUid = activeAuthUidRef.current;
        if (latest && activeUid && latest.userId === activeUid) {
          writeStartupCache(latest);
        }
      }, 1_500);
    },
    []
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const applyCrossTabSignOut = () => {
      const previousUid = activeAuthUidRef.current;
      cancelPendingStartupCache();
      const cached = readStartupCache();
      if (!cached || (previousUid && cached.userId === previousUid)) {
        clearStartupCache();
      }
      setPasswordRecoveryMode(false);
      setPendingPhotoSetup(false);
      resetClientSessionState(previousUid ?? userRef.current?.id);
    };

    const verifyLiveSessionAfterCrossTabChange = () => {
      const previousUid = activeAuthUidRef.current;
      if (!previousUid) return;
      void getCentralizedSession({ force: true })
        .then(({ data }) => {
          const liveUid = data.session?.user?.id ? toSupabaseUuid(data.session.user.id) : null;
          if (!liveUid) {
            applyCrossTabSignOut();
          } else if (liveUid !== previousUid) {
            cancelPendingStartupCache();
            resetCentralizedSessionGate();
            window.location.reload();
          }
        })
        .catch(() => {
          // Transient session check error; leave current tab state intact until next check
        });
    };

    const handleStorageSync = (e: StorageEvent) => {
      if (e.storageArea && e.storageArea !== window.localStorage) return;
      const isAuthTokenKey =
        typeof e.key === 'string' && e.key.startsWith('sb-') && e.key.endsWith('-auth-token');
      const isStartupCacheKey = e.key === STARTUP_CACHE_STORAGE_KEY;
      const isVisibilityKey = e.key === VISIBILITY_PERSIST_STORAGE_KEY;
      const isAccountFrozenSyncKey = e.key === ACCOUNT_FROZEN_SYNC_STORAGE_KEY;
      if (
        e.key !== null &&
        !isAuthTokenKey &&
        !isStartupCacheKey &&
        !isVisibilityKey &&
        !isAccountFrozenSyncKey
      ) {
        return;
      }

      const currentUid = activeAuthUidRef.current;
      if (e.key === null) {
        if (currentUid) {
          applyCrossTabSignOut();
        }
        return;
      }

      if (isVisibilityKey) {
        if (!currentUid || accountGateStateRef.current !== 'ACTIVE') return;
        const nextVisible = e.newValue === '1' || e.newValue === 'true';
        if (isVisibleRef.current !== nextVisible) {
          isVisibleRef.current = nextVisible;
          setIsVisible(nextVisible);
          if (!nextVisible) {
            setProfiles([]);
          }
        }
        return;
      }

      if (isAccountFrozenSyncKey) {
        if (!currentUid || !e.newValue) return;
        try {
          const parsed = JSON.parse(e.newValue) as {
            userId?: string;
            frozen?: boolean;
          } | null;
          const payloadUid = parsed?.userId ? toSupabaseUuid(parsed.userId) : null;
          if (!payloadUid || payloadUid !== currentUid) return;
          if (parsed?.frozen === true) {
            applyLocalFrozenAccountState({ persistVisibility: false });
          } else if (
            parsed?.frozen === false &&
            accountGateStateRef.current === 'FROZEN'
          ) {
            const liveSession = authSessionRef.current;
            const hydrateFn = hydrateLiveUserDataRef.current;
            if (liveSession && hydrateFn) {
              void hydrateFn(liveSession);
            }
          }
        } catch {
          // Ignore malformed cross-tab freeze sync payload
        }
        return;
      }

      if (isAuthTokenKey) {
        if (!e.newValue) {
          if (currentUid) {
            applyCrossTabSignOut();
          }
          return;
        }
        try {
          const parsed = JSON.parse(e.newValue) as { user?: { id?: string } } | null;
          const nextUid = parsed?.user?.id ? toSupabaseUuid(parsed.user.id) : null;
          if (currentUid && nextUid && nextUid !== currentUid) {
            cancelPendingStartupCache();
            resetCentralizedSessionGate();
            window.location.reload();
            return;
          }
        } catch {
          // Fall back to live session verification if storage payload is non-JSON
        }
        if (currentUid) {
          verifyLiveSessionAfterCrossTabChange();
        }
        return;
      }

      if (isStartupCacheKey) {
        if (!e.newValue) {
          cancelPendingStartupCache();
          if (currentUid) {
            verifyLiveSessionAfterCrossTabChange();
          }
          return;
        }
        try {
          const parsed = JSON.parse(e.newValue) as { userId?: string } | null;
          const cachedUid = parsed?.userId ? toSupabaseUuid(parsed.userId) : null;
          if (currentUid && cachedUid && cachedUid !== currentUid) {
            cancelPendingStartupCache();
            verifyLiveSessionAfterCrossTabChange();
          }
        } catch {
          // Ignore malformed cache payload written externally
        }
      }
    };

    window.addEventListener('pagehide', flushPendingStartupCache);
    window.addEventListener('storage', handleStorageSync);
    return () => {
      window.removeEventListener('pagehide', flushPendingStartupCache);
      window.removeEventListener('storage', handleStorageSync);
      cancelPendingStartupCache();
    };
  }, [flushPendingStartupCache, cancelPendingStartupCache, applyLocalFrozenAccountState]);

  const hydrateLiveUserData = useCallback(
    async (session: AuthSession): Promise<AccountGateState> => {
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
        city: normalizeTurkishCityName(localPrefs.city) ?? baseProfile.city ?? null,
        district: localPrefs.district ?? baseProfile.district ?? null,
        selectedAvatarId:
          localPrefs.selectedAvatarId !== undefined
            ? (localPreset?.id ?? null)
            : baseProfile.selectedAvatarId,
      };
      const hasWarmCacheForUser =
        initialStartupCacheRef.current !== null &&
        initialStartupCacheRef.current.userId === supabaseUid;
      if (!hasWarmCacheForUser) {
        userRef.current = initialProfile;
        setUser(initialProfile);
      }

      if (typeof localPrefs.themePreference === 'string' && localPrefs.themePreference.trim()) {
        setThemePreference(parseThemePreference(localPrefs.themePreference));
      }

      setNotificationsLoading(true);

      // 1. Try single-roundtrip `get_app_bootstrap()` RPC first (with mandatory seamless fallback)
      let bootstrap: AppBootstrapData | null = null;
      try {
        bootstrap = await fetchAppBootstrapRpc(NETWORK_REQUEST_TIMEOUT_MS);
      } catch {
        bootstrap = null;
      }

      let accountStatus: AccountStatusResult | null = null;
      let profileRow = bootstrap
        ? mapBootstrapProfileToRow(bootstrap.profile, bootstrap.location)
        : null;
      let activeMatches: MatchThread[] | null = bootstrap
        ? mapBootstrapMatchesToThreads(bootstrap.active_matches, getServerNowMs())
        : null;
      let loadedNotifications: AppNotification[] | null = null;
      let loadedBlockedUsers: BlockedUserRecord[] | null = null;
      let loadedAllBlockedPeers: string[] = [];
      let loadedMutedRequesters: BlockedUserRecord[] | null = null;

      if (bootstrap) {
        // Hydrate server-synced app_config, clock, online peers, and unread badge counts immediately
        setAppConfig(bootstrap.app_config);
        const serverNow = getServerNowMs();
        lastNowStateSyncAtRef.current = serverNow;
        setNow(serverNow);
        setCachedUnreadNotificationsCount(bootstrap.counts.unread_notifications);

        if (bootstrap.location?.venue_name || bootstrap.location?.neighborhood || bootstrap.location?.district) {
          const bootLocLabel = formatCurrentUserLocationLabel({
            neighborhood:
              bootstrap.location.venue_name ??
              bootstrap.location.neighborhood ??
              bootstrap.profile?.neighborhood ??
              null,
            district: bootstrap.location.district ?? bootstrap.profile?.district ?? null,
            city: bootstrap.profile?.city ?? null,
          });
          if (bootLocLabel) {
            liveLocationLabelRef.current = bootLocLabel;
            setLiveLocationLabel(bootLocLabel);
          }
        }
      } else {
        // Mandatory seamless fallback to legacy parallel startup queries if bootstrap fails/times out
        const [
          appConfigSettled,
          accountStatusSettled,
          profileRowSettled,
          activeMatchesSettled,
          loadedNotificationsSettled,
          loadedBlockedUsersSettled,
          loadedAllBlockedPeersSettled,
          loadedMutedRequestersSettled,
        ] = await Promise.allSettled([
          withTimeout(fetchAppConfigFromSupabase(), NETWORK_REQUEST_TIMEOUT_MS, 'app_config'),
          withTimeout(checkMyAccountStatusRpc(), NETWORK_REQUEST_TIMEOUT_MS, 'account_status'),
          withTimeout(fetchUserProfileFromSupabase(supabaseUid), NETWORK_REQUEST_TIMEOUT_MS, 'profile'),
          withTimeout(fetchActiveMatchesFromSupabase(supabaseUid), NETWORK_REQUEST_TIMEOUT_MS, 'matches'),
          withTimeout(fetchNotificationsFromSupabase(supabaseUid), NETWORK_REQUEST_TIMEOUT_MS, 'notifications'),
          withTimeout(fetchBlockedUsersFromSupabase(supabaseUid), NETWORK_REQUEST_TIMEOUT_MS, 'blocked_users'),
          withTimeout(fetchAllBlockedPeerIdsFromSupabase(supabaseUid), NETWORK_REQUEST_TIMEOUT_MS, 'blocked_peers'),
          withTimeout(fetchMutedMeetupRequestersFromSupabase(supabaseUid), NETWORK_REQUEST_TIMEOUT_MS, 'muted_requesters'),
        ]);
        if (appConfigSettled.status === 'fulfilled' && appConfigSettled.value) {
          setAppConfig(appConfigSettled.value);
        }
        accountStatus =
          accountStatusSettled.status === 'fulfilled' ? accountStatusSettled.value : null;
        profileRow =
          profileRowSettled.status === 'fulfilled' ? profileRowSettled.value : null;
        activeMatches =
          activeMatchesSettled.status === 'fulfilled' ? activeMatchesSettled.value : null;
        loadedNotifications =
          loadedNotificationsSettled.status === 'fulfilled' ? loadedNotificationsSettled.value : null;
        loadedBlockedUsers =
          loadedBlockedUsersSettled.status === 'fulfilled' ? loadedBlockedUsersSettled.value : null;
        loadedAllBlockedPeers =
          loadedAllBlockedPeersSettled.status === 'fulfilled' ? loadedAllBlockedPeersSettled.value : [];
        loadedMutedRequesters =
          loadedMutedRequestersSettled.status === 'fulfilled' ? loadedMutedRequestersSettled.value : null;
      }

      lastMatchesFetchedAtRef.current = Date.now();
      setNotificationsLoading(false);

      if (typeof accountStatus?.has_password === 'boolean') {
        setHasPassword(accountStatus.has_password);
      }

      const hasAuthoritativeStatus = Boolean(
        bootstrap !== null || accountStatus !== null || profileRow !== null
      );

      if (!hasAuthoritativeStatus) {
        setAccountGateState('STATUS_UNAVAILABLE');
        isVisibleRef.current = false;
        setIsVisible(false);
        return 'STATUS_UNAVAILABLE';
      }

      // Guard against direct Google OAuth login with an unregistered account
      const oauthIntent = readValidOAuthIntent();
      if (oauthIntent) {
        clearOAuthIntent();
      }
      const hasRecordedConsent = Boolean(
        (typeof profileRow?.kvkk_accepted_at === 'string' && profileRow.kvkk_accepted_at.trim()) ||
          (typeof profileRow?.explicit_consent_at === 'string' &&
            profileRow.explicit_consent_at.trim())
      );
      const isUnregisteredOrIncomplete = bootstrap
        ? !bootstrap.profile || bootstrap.profile.onboarding_completed === false
        : accountStatus?.account_state === 'ONBOARDING_REQUIRED' ||
          accountStatus?.account_state === 'NOT_REGISTERED';
      if (
        oauthIntent === 'login' &&
        isUnregisteredOrIncomplete &&
        !hasRecordedConsent &&
        !canAutoCompleteOnboardingFromDbProfile(profileRow)
      ) {
        let deleteOk = false;
        let deleteStatus: number | undefined;
        try {
          const delRes = await deleteMyAccountViaApi('unregistered_only');
          deleteOk = delRes.ok;
          deleteStatus = delRes.status;
        } catch {
          // Best-effort cleanup of newly auto-provisioned unregistered Google auth row
        }
        // 403 means server confirmed this is an existing/linked/consented/older account ->
        // allow normal onboarding/account gate continuation instead of false rejection.
        if (deleteOk || deleteStatus !== 403) {
          clearStartupCache();
          resetServerClock();
          resetCentralizedSessionGate();
          setCachedUnreadNotificationsCount(0);
          await signOutAccount();
          setAuthSession(null);
          setAccountGateState('UNAUTHENTICATED');
          setHasPassword(true);
          setUser(createEmptyUserProfile());
          isVisibleRef.current = false;
          setIsVisible(false);
          savePersistedVisibility(false);
          setProfiles([]);
          setMatches([]);
          setNotifications([]);
          setNotificationsHydrated(false);
          setBlockedIds([]);
          setBlockedUserRecords({});
          setMutedRequesterRecords([]);
          blockedIdsRef.current = [];
          blockedPeerIdsRef.current = [];
          setTopBanner(null);
          setActiveMatchId(null);
          setActiveTab('radar');
          setAuthInitialTab('signup');
          setRecoveryAuthError(
            "Bu Google hesabıyla kayıtlı bir üyelik bulunamadı. Önce 'Katıl' sekmesinden üye olmalısın."
          );
          return 'UNAUTHENTICATED';
        }
      }

      // Initialize launch/login Radar scope to Türkiye Geneli ('turkey') and restore user's saved Radar category filter (default 'all')
      const persistedIntentFilter: IntentFilter =
        typeof localPrefs.radarIntentFilter === 'string' &&
        INTENT_OPTIONS.some((opt) => opt.id === localPrefs.radarIntentFilter)
          ? (localPrefs.radarIntentFilter as IntentFilter)
          : 'all';
      radarScopeRef.current = 'turkey';
      setRadarScope('turkey');
      intentFilterRef.current = persistedIntentFilter;
      setIntentFilter(persistedIntentFilter);

      const isServerFrozen =
        accountStatus?.account_state === 'FROZEN' ||
        accountStatus?.is_frozen === true ||
        profileRow?.is_frozen === true;
      const needsOnboardingFromServer = bootstrap
        ? !bootstrap.profile || bootstrap.profile.onboarding_completed === false
        : accountStatus?.account_state === 'NOT_REGISTERED' ||
          accountStatus?.account_state === 'ONBOARDING_REQUIRED' ||
          accountStatus?.onboarding_completed === false ||
          profileRow?.onboarding_completed === false;

      let resolvedAccountGateState: AccountGateState = 'ACTIVE';
      let autoCompletedOnboarding = false;
      if (isServerFrozen) {
        resolvedAccountGateState = 'FROZEN';
        accountGateStateRef.current = 'FROZEN';
        setAccountGateState('FROZEN');
        isVisibleRef.current = false;
        setIsVisible(false);
        savePersistedVisibility(false);
      } else if (needsOnboardingFromServer) {
        if (
          profileRow &&
          !pendingPhotoSetupRef.current &&
          canAutoCompleteOnboardingFromDbProfile(profileRow)
        ) {
          const autoCompleteRes = await patchUserProfileFieldsInSupabase({
            userId: supabaseUid,
            onboardingCompleted: true,
          });
          const verifiedProfile = autoCompleteRes.ok
            ? await fetchUserProfileFromSupabase(supabaseUid)
            : null;
          if (autoCompleteRes.ok && verifiedProfile?.onboarding_completed === true) {
            autoCompletedOnboarding = true;
            profileRow = { ...profileRow, ...verifiedProfile, onboarding_completed: true };
            resolvedAccountGateState = 'ACTIVE';
            accountGateStateRef.current = 'ACTIVE';
            setAccountGateState('ACTIVE');
          } else {
            console.warn(
              '[Karşılaş Onboarding] Failed to auto-complete onboarding_completed:',
              { autoCompleteRes, verifiedOnboardingCompleted: verifiedProfile?.onboarding_completed }
            );
            resolvedAccountGateState = 'ONBOARDING_REQUIRED';
            accountGateStateRef.current = 'ONBOARDING_REQUIRED';
            setAccountGateState('ONBOARDING_REQUIRED');
            isVisibleRef.current = false;
            setIsVisible(false);
            savePersistedVisibility(false);
          }
        } else {
          resolvedAccountGateState =
            accountStatus?.account_state === 'NOT_REGISTERED' || (bootstrap && !bootstrap.profile)
              ? 'NOT_REGISTERED'
              : 'ONBOARDING_REQUIRED';
          accountGateStateRef.current = resolvedAccountGateState;
          setAccountGateState(resolvedAccountGateState);
          isVisibleRef.current = false;
          setIsVisible(false);
          savePersistedVisibility(false);
        }
      } else {
        resolvedAccountGateState = 'ACTIVE';
        accountGateStateRef.current = 'ACTIVE';
        setAccountGateState('ACTIVE');
      }

      if (profileRow) {
        const dbNickname =
          (profileRow.display_name ?? '').trim() ||
          (profileRow.full_name ?? '').trim() ||
          (profileRow.nickname ?? '').trim() ||
          initialProfile.firstName ||
          'Kullanıcı';
        cacheUserNickname(supabaseUid, dbNickname);

        const dbGender = normalizeProfileGender(profileRow.gender) ?? initialProfile.gender;
        const dbIntent = profileRow.category
          ? normalizeProfileIntent(profileRow.category)
          : initialProfile.intent;
        const dbBio =
          sanitizeDisplayUnicode(profileRow.bio ?? '').trim() ||
          sanitizeDisplayUnicode(profileRow.status_note ?? '').trim() ||
          initialProfile.liveNote;
        const dbProfession =
          typeof profileRow.profession === 'string'
            ? sanitizeDisplayUnicode(profileRow.profession).trim() || undefined
            : initialProfile.occupation;
        const dbCity =
          profileRow.city !== undefined
            ? (normalizeTurkishCityName(profileRow.city) ?? null)
            : (initialProfile.city ?? null);
        const dbDistrict =
          typeof profileRow.district === 'string'
            ? profileRow.district.trim() || null
            : (initialProfile.district ?? null);
        const dbNeighborhood =
          typeof profileRow.neighborhood === 'string'
            ? profileRow.neighborhood.trim() || null
            : (initialProfile.neighborhood ?? null);
        const dbCountryCode =
          typeof profileRow.country_code === 'string' && profileRow.country_code.trim()
            ? profileRow.country_code.trim().toUpperCase().slice(0, 2)
            : (initialProfile.countryCode ?? null);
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

        const resolvedOnboardingCompleted = autoCompletedOnboarding
          ? true
          : needsOnboardingFromServer
            ? false
            : accountStatus?.onboarding_completed === true ||
                profileRow.onboarding_completed === true
              ? true
              : initialProfile.onboardingCompleted;

        const consentDecision = evaluatePostAuthConsentState({
          hasProfileRow: true,
          kvkkAcceptedAt: profileRow.kvkk_accepted_at,
          explicitConsentAt: profileRow.explicit_consent_at,
          isOnboardingOrNew: !resolvedOnboardingCompleted,
          pendingSessionConsentVersion: readValidPendingOAuthConsents(),
          metadataExplicitConsentAt: session.metadataExplicitConsentAt,
          metadataKvkkVersion: session.metadataKvkkVersion,
        });

        let resolvedKvkkVersion = profileRow.kvkk_version ?? null;
        let resolvedKvkkAcceptedAt = profileRow.kvkk_accepted_at ?? null;
        let resolvedExplicitConsentAt = profileRow.explicit_consent_at ?? null;

        let nextNeedsOnboardingConsent = consentDecision.needsOnboardingConsentCheckboxes;
        if (consentDecision.shouldAutoRecordRpc) {
          const consentRes = await recordUserConsentsRpc(consentDecision.kvkkVersionToRecord);
          if (consentRes.ok) {
            clearPendingOAuthConsents();
            const recordedAt = new Date().toISOString();
            resolvedKvkkVersion = consentDecision.kvkkVersionToRecord;
            resolvedKvkkAcceptedAt = resolvedKvkkAcceptedAt ?? recordedAt;
            resolvedExplicitConsentAt = resolvedExplicitConsentAt ?? recordedAt;
          } else {
            nextNeedsOnboardingConsent = true;
          }
        } else if (consentDecision.hasDbConsents) {
          clearPendingOAuthConsents();
        }
        setNeedsOnboardingConsent(nextNeedsOnboardingConsent);

        const hydratedProfile: CurrentUserProfile = {
          ...initialProfile,
          username: profileRow.username ?? session.username ?? initialProfile.username ?? null,
          firstName: dbNickname,
          age:
            typeof profileRow.age === 'number' && profileRow.age >= 18 && profileRow.age < 120
              ? Math.round(profileRow.age)
              : initialProfile.age,
          birthDate: profileRow.birth_date ?? initialProfile.birthDate,
          gender: dbGender,
          occupation: dbProfession,
          city: dbCity,
          district: dbDistrict,
          neighborhood: dbNeighborhood,
          countryCode: dbCountryCode,
          intent: dbIntent,
          liveNote: dbBio,
          selectedAvatarId: effectivePreset?.id ?? null,
          photos: nextPhotos,
          showInNationwide:
            typeof profileRow.show_in_nationwide === 'boolean'
              ? profileRow.show_in_nationwide
              : true,
          onboardingCompleted: resolvedOnboardingCompleted,
          kvkkVersion: resolvedKvkkVersion,
          kvkkAcceptedAt: resolvedKvkkAcceptedAt,
          explicitConsentAt: resolvedExplicitConsentAt,
        };
        userRef.current = hydratedProfile;
        setUser(hydratedProfile);
        if (dbCity || dbDistrict || dbNeighborhood || dbCountryCode) {
          lastSyncedCityDistrictRef.current = `${dbCity ?? ''}|${dbDistrict ?? ''}|${dbNeighborhood ?? ''}|${dbCountryCode ?? ''}`;
        }
        if (dbNeighborhood || dbDistrict || dbCity) {
          const hydratedLocLabel = formatCurrentUserLocationLabel({
            neighborhood: dbNeighborhood,
            district: dbDistrict,
            city: dbCity,
          });
          liveLocationLabelRef.current = hydratedLocLabel;
          setLiveLocationLabel(hydratedLocLabel);
        }

        // Hydrate server visibility state cleanly (indefinite On/Off toggle) — never unlock if onboarding is incomplete
        if (
          !isServerFrozen &&
          resolvedOnboardingCompleted &&
          resolvedAccountGateState === 'ACTIVE' &&
          typeof profileRow.is_visible === 'boolean'
        ) {
          isVisibleRef.current = profileRow.is_visible;
          setIsVisible(profileRow.is_visible);
          savePersistedVisibility(profileRow.is_visible);
        } else if (!resolvedOnboardingCompleted || resolvedAccountGateState !== 'ACTIVE') {
          isVisibleRef.current = false;
          setIsVisible(false);
          savePersistedVisibility(false);
        }

        if (typeof profileRow.theme === 'string' && profileRow.theme.trim()) {
          setThemePreference(parseThemePreference(profileRow.theme));
        }

        savePersistedUserPrefs(supabaseUid, {
          nickname: dbNickname,
          gender: dbGender,
          category: dbIntent,
          city: dbCity,
          district: dbDistrict,
          selectedAvatarId: effectivePreset?.id ?? null,
          ...(typeof profileRow.theme === 'string' && profileRow.theme.trim()
            ? { themePreference: parseThemePreference(profileRow.theme) }
            : {}),
        });
      } else if (needsOnboardingFromServer) {
        const consentDecision = evaluatePostAuthConsentState({
          hasProfileRow: false,
          isOnboardingOrNew: true,
          pendingSessionConsentVersion: readValidPendingOAuthConsents(),
          metadataExplicitConsentAt: session.metadataExplicitConsentAt,
          metadataKvkkVersion: session.metadataKvkkVersion,
        });
        setNeedsOnboardingConsent(consentDecision.needsOnboardingConsentCheckboxes);
        const fallbackOnboardingProfile: CurrentUserProfile = {
          ...initialProfile,
          firstName: initialProfile.firstName || 'Kullanıcı',
          onboardingCompleted: false,
        };
        userRef.current = fallbackOnboardingProfile;
        setUser(fallbackOnboardingProfile);
      }

      if (activeMatches) {
        const serverNow = getServerNowMs();
        setMatches((prev) => {
          const merged = mergeMatchesPreservingMessages(prev, activeMatches!);
          return markExpiredMatchesInPlace(merged, serverNow).matches;
        });
      }

      const applySecondaryLists = (params: {
        blockedUsers: BlockedUserRecord[] | null;
        allBlockedPeers: string[];
        mutedRequesters: BlockedUserRecord[] | null;
        notifs: AppNotification[] | null;
      }) => {
        const loadedBlockedIds = params.blockedUsers ? params.blockedUsers.map((u) => u.id) : null;
        const mergedBlockedPeers = Array.from(
          new Set([...(loadedBlockedIds ?? []), ...params.allBlockedPeers])
        );
        blockedPeerIdsRef.current = mergedBlockedPeers;

        if (params.notifs) {
          const filteredNotifs = filterNotificationsExcludingBlocked(
            params.notifs,
            mergedBlockedPeers
          );
          setNotificationsHydrated(true);
          setCachedUnreadNotificationsCount(computeUnreadNotificationCount(filteredNotifs));
          setNotifications(filteredNotifs);
        }
        if (params.blockedUsers) {
          const ids = params.blockedUsers.map((u) => u.id);
          blockedIdsRef.current = ids;
          setBlockedIds(ids);
          setBlockedUserRecords((prev) => {
            const next = { ...prev };
            for (const rec of params.blockedUsers!) {
              const existing = prev[rec.id];
              next[rec.id] = {
                ...rec,
                displayName:
                  rec.displayName !== 'Engellenen Kullanıcı'
                    ? rec.displayName
                    : (existing?.displayName ?? rec.displayName),
                avatarUrl: rec.avatarUrl ?? existing?.avatarUrl ?? null,
                areaLabel: rec.areaLabel || existing?.areaLabel || '',
              };
            }
            return next;
          });
        }
        if (params.mutedRequesters) {
          setMutedRequesterRecords(params.mutedRequesters);
        }
      };

      if (!bootstrap) {
        applySecondaryLists({
          blockedUsers: loadedBlockedUsers,
          allBlockedPeers: loadedAllBlockedPeers,
          mutedRequesters: loadedMutedRequesters,
          notifs: loadedNotifications,
        });
      }

      if (!isServerFrozen && !needsOnboardingFromServer) {
        const effectiveUnreadNotifs = bootstrap
          ? bootstrap.counts.unread_notifications
          : loadedNotifications
            ? computeUnreadNotificationCount(
                filterNotificationsExcludingBlocked(loadedNotifications, blockedPeerIdsRef.current)
              )
            : 0;
        const snapshot = buildStartupCacheSnapshot({
          userId: supabaseUid,
          user: userRef.current,
          isVisible: isVisibleRef.current,
          matches: activeMatches ?? matchesRef.current,
          unreadNotificationCount: effectiveUnreadNotifs,
          pendingMeetupRequestCount: bootstrap?.counts.pending_meetup_requests,
          unreadMessageCount: bootstrap?.counts.unread_messages,
          appConfig: bootstrap?.app_config ?? appConfigRef.current,
          clockOffsetMs: getServerClockOffsetMs(),
        });
        if (snapshot) {
          scheduleStartupCacheWrite(snapshot);
        }
      }

      // Non-blocking background hydration for secondary lists not covered by `get_app_bootstrap()`
      if (bootstrap && !isServerFrozen && !needsOnboardingFromServer) {
        void Promise.allSettled([
          withTimeout(checkMyAccountStatusRpc(), NETWORK_REQUEST_TIMEOUT_MS, 'bg_account_status'),
          withTimeout(fetchBlockedUsersFromSupabase(supabaseUid), NETWORK_REQUEST_TIMEOUT_MS, 'bg_blocked_users'),
          withTimeout(fetchAllBlockedPeerIdsFromSupabase(supabaseUid), NETWORK_REQUEST_TIMEOUT_MS, 'bg_blocked_peers'),
          withTimeout(fetchMutedMeetupRequestersFromSupabase(supabaseUid), NETWORK_REQUEST_TIMEOUT_MS, 'bg_muted_requesters'),
          withTimeout(fetchNotificationsFromSupabase(supabaseUid), NETWORK_REQUEST_TIMEOUT_MS, 'bg_notifications'),
        ]).then(([statusRes, blockedRes, allBlockedRes, mutedRes, notifsRes]) => {
          if (statusRes.status === 'fulfilled' && typeof statusRes.value?.has_password === 'boolean') {
            setHasPassword(statusRes.value.has_password);
          }
          applySecondaryLists({
            blockedUsers: blockedRes.status === 'fulfilled' ? blockedRes.value : null,
            allBlockedPeers: allBlockedRes.status === 'fulfilled' ? allBlockedRes.value : [],
            mutedRequesters: mutedRes.status === 'fulfilled' ? mutedRes.value : null,
            notifs: notifsRes.status === 'fulfilled' ? notifsRes.value : null,
          });
        });
      }

      return resolvedAccountGateState;
    },
    [setThemePreference]
  );
  hydrateLiveUserDataRef.current = hydrateLiveUserData;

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

    let initialAuthResolved = false;

    const finishAuthLoading = () => {
      initialAuthResolved = true;
      if (!cancelled) {
        setAuthGateReady(true);
        setAuthLoading(false);
      }
    };

    const applyAuthenticatedUser = (
      sbUser: {
        id: string;
        email?: string | null;
        email_confirmed_at?: string | null;
        app_metadata?: Record<string, unknown>;
        user_metadata?: Record<string, unknown>;
      },
      options?: { skipIfRecentlyHydrated?: boolean }
    ) => {
      if (cancelled || isSigningUpRef.current || isPasswordRecoveryRef.current) return;
      // Strictly block profile setup / photo setup / app access unless email_confirmed_at is set
      if (!hasConfirmedEmailSession({ user: sbUser })) {
        clearStartupCache();
        initialStartupCacheRef.current = null;
        pendingPhotoSetupRef.current = false;
        setPendingPhotoSetup(false);
        setAuthSession(null);
        if (sbUser.email && sbUser.email.trim()) {
          setIntroDone(true);
          setPendingEmailVerification({ email: sbUser.email.trim().toLowerCase() });
        }
        finishAuthLoading();
        return;
      }
      const nowMs = Date.now();
      if (
        options?.skipIfRecentlyHydrated !== false &&
        lastAuthHydratedRef.current &&
        lastAuthHydratedRef.current.uid === sbUser.id &&
        nowMs - lastAuthHydratedRef.current.at < 8000
      ) {
        finishAuthLoading();
        return;
      }
      // If cached userId differs from authenticated session user, clear stale startup cache immediately
      if (
        initialStartupCacheRef.current &&
        initialStartupCacheRef.current.userId !== sbUser.id
      ) {
        clearStartupCache();
        initialStartupCacheRef.current = null;
        setMatches([]);
        setCachedUnreadNotificationsCount(0);
      }
      const hasWarmCacheForUser =
        initialStartupCacheRef.current !== null &&
        initialStartupCacheRef.current.userId === sbUser.id;
      lastAuthHydratedRef.current = { uid: sbUser.id, at: nowMs };
      // Skip duplicate sequential profile fetch here — hydrateLiveUserData fetches profile
      // concurrently with matches/notifications/account_status via Promise.allSettled.
      void buildSessionFromSupabaseUser(sbUser, undefined, undefined, {
        skipProfileFetch: true,
      }).then(async (built) => {
        if (cancelled || isSigningUpRef.current || isPasswordRecoveryRef.current) return;
        setAuthSession(built);
        if (hasWarmCacheForUser) {
          // Hold non-ACTIVE gate until authoritative server status confirms is_frozen before unlocking UI
          setAccountGateState('VERIFYING');
          await hydrateLiveUserData(built);
          finishAuthLoading();
        } else {
          // Cold uncached start: run concurrent Promise.allSettled hydration (8s timeout) then reveal UI
          await hydrateLiveUserData(built);
          finishAuthLoading();
        }
      });
    };

    const { data: listener } = supabase.auth.onAuthStateChange((event, sbSession) => {
      if (cancelled) return;

      if (event === 'PASSWORD_RECOVERY') {
        enterRecoveryMode();
        finishAuthLoading();
        return;
      }

      if (event === 'SIGNED_OUT') {
        cancelPendingStartupCache();
        clearStartupCache();
        isSigningUpRef.current = false;
        isPasswordRecoveryRef.current = false;
        setPasswordRecoveryMode(false);
        setPendingPhotoSetup(false);
        setPendingEmailVerification(null);
        resetClientSessionState(userRef.current?.id);
        finishAuthLoading();
        return;
      }

      if (event === 'INITIAL_SESSION') {
        if (sbSession?.user) {
          applyAuthenticatedUser(sbSession.user);
        } else if (urlState.status === 'none') {
          clearStartupCache();
          initialStartupCacheRef.current = null;
          setAuthSession(null);
          setMatches([]);
          setCachedUnreadNotificationsCount(0);
          finishAuthLoading();
        }
        return;
      }

      if (event === 'TOKEN_REFRESHED') {
        if (sbSession?.access_token && typeof supabase.realtime?.setAuth === 'function') {
          void supabase.realtime.setAuth(sbSession.access_token);
        }
        // Re-subscribe Realtime channels cleanly with the refreshed JWT without wiping UI state
        if (sbSession?.user) {
          realtimeRetryCountRef.current = 0;
          clearRealtimeRetryTimer();
          setRealtimeReconnectKey((prev) => prev + 1);
          if (!lastAuthHydratedRef.current) {
            applyAuthenticatedUser(sbSession.user);
          }
        }
        return;
      }

      if ((event === 'SIGNED_IN' || event === 'USER_UPDATED') && sbSession?.user) {
        if (isPasswordRecoveryRef.current) return;
        if (isSigningUpRef.current) return;
        if (sbSession.access_token && typeof supabase.realtime?.setAuth === 'function') {
          void supabase.realtime.setAuth(sbSession.access_token);
        }
        if (event === 'SIGNED_IN') {
          realtimeRetryCountRef.current = 0;
          clearRealtimeRetryTimer();
          setRealtimeReconnectKey((prev) => prev + 1);
        }
        applyAuthenticatedUser(sbSession.user, {
          skipIfRecentlyHydrated: event !== 'USER_UPDATED',
        });
      }
    });

    const bootstrap = async () => {
      if (!isSupabaseConfigured) {
        finishAuthLoading();
        return;
      }

      if (urlState.status === 'error') {
        failRecoveryLink(urlState.errorMessage);
        finishAuthLoading();
        return;
      }

      if (urlState.status === 'token_hash') {
        const { error } = await withTimeout(
          supabase.auth.verifyOtp({
            type: 'recovery',
            token_hash: urlState.tokenHash,
          }),
          NETWORK_REQUEST_TIMEOUT_MS,
          'auth.verifyOtp'
        ).catch(() => ({ error: new Error('timeout') }));
        if (cancelled) return;
        if (error) {
          failRecoveryLink();
        } else {
          enterRecoveryMode();
          cleanAuthUrlParams();
        }
        finishAuthLoading();
        return;
      }

      if (urlState.status === 'pkce_code') {
        const existing = await getCentralizedSession();
        if (cancelled) return;
        if (!existing.data.session) {
          const { error } = await withTimeout(
            supabase.auth.exchangeCodeForSession(urlState.code),
            NETWORK_REQUEST_TIMEOUT_MS,
            'auth.exchangeCodeForSession'
          ).catch(() => ({ error: new Error('timeout') }));
          if (cancelled) return;
          if (error) {
            failRecoveryLink(
              urlState.type === 'recovery'
                ? RECOVERY_LINK_EXPIRED_ERROR
                : 'Oturum doğrulanamadı. Lütfen tekrar giriş yap.'
            );
            finishAuthLoading();
            return;
          }
        }
        cleanAuthUrlParams();
        if (isPasswordRecoveryRef.current || urlState.type === 'recovery') {
          enterRecoveryMode();
          finishAuthLoading();
          return;
        }
        // OAuth/PKCE session is emitted through `onAuthStateChange` ('SIGNED_IN')
        const { data: postCodeData } = await getCentralizedSession({ force: true });
        if (!cancelled && postCodeData.session?.user) {
          applyAuthenticatedUser(postCodeData.session.user);
        } else {
          finishAuthLoading();
        }
        return;
      }

      if (urlState.status === 'implicit_recovery') {
        enterRecoveryMode();
        if (urlState.accessToken && urlState.refreshToken) {
          const existing = await getCentralizedSession();
          if (!existing.data.session) {
            const { error } = await withTimeout(
              supabase.auth.setSession({
                access_token: urlState.accessToken,
                refresh_token: urlState.refreshToken,
              }),
              NETWORK_REQUEST_TIMEOUT_MS,
              'auth.setSession'
            ).catch(() => ({ error: new Error('timeout') }));
            if (cancelled) return;
            if (error) {
              failRecoveryLink();
              finishAuthLoading();
              return;
            }
          }
        }
        finishAuthLoading();
        return;
      }

      // Single centralized startup auth gate resolution
      if (!initialAuthResolved) {
        const { data } = await getCentralizedSession();
        if (cancelled) return;
        if (data.session?.user && !isPasswordRecoveryRef.current) {
          if (data.session.access_token && typeof supabase.realtime?.setAuth === 'function') {
            void supabase.realtime.setAuth(data.session.access_token);
          }
          applyAuthenticatedUser(data.session.user);
        } else {
          clearStartupCache();
          initialStartupCacheRef.current = null;
          setAuthSession(null);
          setMatches([]);
          setCachedUnreadNotificationsCount(0);
          finishAuthLoading();
        }
      }
    };

    const handleHashChange = () => {
      if (cancelled || typeof window === 'undefined') return;
      const legalTabFromHash = parseLegalHashRoute(window.location.hash);
      if (legalTabFromHash) {
        setPublicLegalTab(legalTabFromHash);
        return;
      }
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

  // Permanent OFF Guarantee Helper: immediately turns radar OFF locally when server says "Radar kapalı"
  const forceRadarOffFromServer = useCallback(
    (toastText?: string) => {
      activatingVisibilityRef.current = false;
      isVisibleRef.current = false;
      setIsVisible(false);
      setIsLocating(false);
      setLocationUnavailable(false);
      savePersistedVisibility(false);
      radarFetchSeqRef.current += 1;
      setIsRadarLoading(false);
      setProfiles([]);
      setNearbyActiveCount(null);
      lastLocationUploadRef.current = null;
      if (toastText) {
        showToast(toastText);
      }
    },
    [showToast]
  );

  const syncOwnOsmLocationRef = useRef<
    ((coord: { lat: number; lng: number }, options?: { force?: boolean }) => Promise<unknown>) | null
  >(null);

  // 2. Hardened Location Upload via `update_user_location({ p_lat, p_lng })`
  // Strictly gated on isVisibleRef.current (NEVER writes when radar is OFF), deduped with in-flight lock,
  // and silently accepts `{ ok: true, throttled: true }` as success.
  const pushUserLocationToServer = useCallback(
    async (
      coordOverride?: LiveGpsCoordinate,
      options?: { force?: boolean; silent?: boolean }
    ): Promise<{
      ok: boolean;
      throttled?: boolean;
      radarClosed?: boolean;
      error?: string;
    }> => {
      if (
        !canInvokeUpdateUserLocation({
          isVisible: isVisibleRef.current,
          onboardingCompleted: userRef.current.onboardingCompleted,
          accountGateState: accountGateStateRef.current,
          pendingPhotoSetup: pendingPhotoSetupRef.current,
        })
      ) {
        return { ok: false, radarClosed: true };
      }
      const target = coordOverride ?? liveCoordsRef.current;
      if (!Number.isFinite(target.lat) || !Number.isFinite(target.lng)) {
        return { ok: false, error: 'Geçersiz konum bilgisi.' };
      }

      if (locationUploadInFlightRef.current) {
        return locationUploadInFlightRef.current;
      }

      if (!options?.force && lastLocationUploadRef.current) {
        const movedMeters = calculateHaversineDistanceMeters(lastLocationUploadRef.current, target);
        const elapsedMs = Date.now() - lastLocationUploadRef.current.at;
        if (
          elapsedMs < LOCATION_MIN_INTERVAL_MS ||
          (movedMeters < LOCATION_DRIFT_THRESHOLD_METERS && elapsedMs < LOCATION_UPLOAD_THROTTLE_MS)
        ) {
          return { ok: true, throttled: true };
        }
      }

      const task = (async () => {
        const res = await updateUserLocationRpc({ lat: target.lat, lng: target.lng });
        if (res.radarClosed) {
          forceRadarOffFromServer(
            options?.silent ? undefined : 'Radar kapalı · Konumun gizli tutuluyor.'
          );
          return res;
        }
        if (res.ok) {
          lastLocationUploadRef.current = { lat: target.lat, lng: target.lng, at: Date.now() };
          void syncOwnOsmLocationRef.current?.(target).catch(() => undefined);
        } else if (!options?.silent && res.error) {
          showToast(res.error);
        }
        return res;
      })().finally(() => {
        locationUploadInFlightRef.current = null;
      });

      locationUploadInFlightRef.current = task;
      return task;
    },
    [forceRadarOffFromServer, showToast]
  );

  // 3b. Nearby Active Users Count via hardened `get_nearby_radar_profiles` (only when visible)
  const refreshNearbyActiveCount = useCallback(
    async (options?: { scopeOverride?: RadarScope }) => {
      const uid = userRef.current.id || authSession?.userId;
      if (!uid || !isVisibleRef.current) return;

      const activeScope = options?.scopeOverride ?? radarScopeRef.current;
      const currentCoords = liveCoordsRef.current;
      const res = await fetchNearbyActiveUsersCountRpc({
        currentUserId: uid,
        lat: currentCoords?.lat,
        lng: currentCoords?.lng,
        scope: activeScope,
        category: intentFilterRef.current,
        blockedIds: blockedIdsRef.current,
      });

      if (res.radarClosed) {
        forceRadarOffFromServer();
        return;
      }
      if (res.count !== null) {
        setNearbyActiveCount(res.count);
      }
    },
    [authSession?.userId, forceRadarOffFromServer]
  );

  // 3. Live Radar Discovery via hardened `get_nearby_radar_profiles` (monotonic seq + exact server order)
  const refreshNearbyProfiles = useCallback(
    async (options?: {
      coords?: LiveGpsCoordinate;
      syncOwnFirst?: boolean;
      forceLocationUpload?: boolean;
      force?: boolean;
      resetOrder?: boolean;
      showLoading?: boolean;
      scopeOverride?: RadarScope;
      categoryOverride?: IntentFilter;
    }) => {
      const uid = userRef.current.id || authSession?.userId;
      if (!uid || !isVisibleRef.current) return;

      const activeScope = options?.scopeOverride ?? radarScopeRef.current;

      const activeCategory = options?.categoryOverride ?? intentFilterRef.current;

      const explicitGps = options?.coords?.source === 'gps' ? options.coords : null;
      const realGpsCoord =
        explicitGps ??
        (countCoordsRef.current
          ? { lat: countCoordsRef.current.lat, lng: countCoordsRef.current.lng }
          : liveCoordsRef.current.source === 'gps'
            ? { lat: liveCoordsRef.current.lat, lng: liveCoordsRef.current.lng }
            : null);

      const pLat = realGpsCoord?.lat ?? null;
      const pLng = realGpsCoord?.lng ?? null;

      const tracker = radarRequestTrackerRef.current!;
      const requestKey = buildRadarRequestKey({
        userId: uid,
        scope: activeScope,
        category: activeCategory,
        lat: pLat,
        lng: pLng,
        syncOwnFirst: Boolean(options?.syncOwnFirst && isVisibleRef.current && realGpsCoord),
      });

      // Deduplicate identical concurrent non-forced requests
      if (!options?.force) {
        const existingIdentical = tracker.getInFlight(requestKey);
        if (existingIdentical) {
          return existingIdentical;
        }
        if (nearbyRefreshInFlightRef.current) {
          return nearbyRefreshInFlightRef.current;
        }
        const nowMs = Date.now();
        if (nowMs - lastNearbyRefreshAtRef.current < NEARBY_REFRESH_DEBOUNCE_MS) {
          return;
        }
      }

      const seq = ++radarFetchSeqRef.current;
      if (options?.showLoading) {
        setIsRadarLoading(true);
      }

      const requestHandle = tracker.begin(requestKey);
      const { requestId } = requestHandle;

      const task = (async () => {
        if (options?.syncOwnFirst && isVisibleRef.current && realGpsCoord) {
          const locRes = await pushUserLocationToServer(options?.coords, {
            force: options?.forceLocationUpload,
            silent: true,
          });
          if (seq !== radarFetchSeqRef.current || !tracker.isLatest(requestId)) return;
          if (locRes.radarClosed) return;
        }

        const res = await fetchNearbyUsersViaRpc({
          currentUserId: uid,
          lat: pLat,
          lng: pLng,
          scope: activeScope,
          category: activeCategory,
        });

        // Monotonic seq + stale response guard: never overwrite state after a newer fetch, pass, wave, or tab switch
        if (
          seq !== radarFetchSeqRef.current ||
          !tracker.isLatest(requestId) ||
          !isVisibleRef.current
        ) {
          return;
        }

        lastNearbyRefreshAtRef.current = Date.now();

        if (res.radarClosed) {
          forceRadarOffFromServer();
          return;
        }
        if (res.error) {
          if (options?.force) {
            showToast(res.error);
          }
          return;
        }

        // RADAR-01: Preserve exact server RPC array order (never shuffle or merge behind stale state)
        setProfiles(res.profiles);
        const visibleCount = res.profiles.filter(
          (p) => !blockedIdsRef.current.includes(p.id)
        ).length;
        setNearbyActiveCount(visibleCount);
      })().finally(() => {
        requestHandle.finish();
        if (nearbyRefreshInFlightRef.current === task) {
          nearbyRefreshInFlightRef.current = null;
        }
        if (seq === radarFetchSeqRef.current) {
          setIsRadarLoading(false);
        }
      });

      requestHandle.attachPromise(task);
      nearbyRefreshInFlightRef.current = task;
      return task;
    },
    [authSession?.userId, pushUserLocationToServer, forceRadarOffFromServer, showToast]
  );

  // Reverse-geocode ONLY the signed-in user's own GPS (cached per 3-decimal cell / 5 min TTL)
  // and persist city/district/neighborhood/public venue via update_my_radar_place + update_my_city_district
  const syncOwnOsmLocation = useCallback(
    async (coord: { lat: number; lng: number }, options?: { force?: boolean }) => {
      try {
        const geo = await reverseGeocodeCityAndDistrict(coord.lat, coord.lng, {
          force: options?.force,
        });
        liveLocationLabelRef.current = geo.label;
        setLiveLocationLabel(geo.label);

        if (!isAuthenticated) return geo;
        if (
          !geo.city &&
          !geo.district &&
          !geo.neighborhood &&
          !geo.venue_name &&
          !geo.country_code
        ) {
          return geo;
        }

        const nextCity = geo.city ?? userRef.current.city ?? null;
        const nextDistrict = geo.district ?? userRef.current.district ?? null;
        const nextNeighborhood = geo.neighborhood ?? userRef.current.neighborhood ?? null;
        const nextVenueName = geo.venue_name ?? null;
        const nextCountryCode = geo.country_code ?? userRef.current.countryCode ?? null;
        const syncKey = `${nextCity ?? ''}|${nextDistrict ?? ''}|${nextNeighborhood ?? ''}|${nextVenueName ?? ''}|${nextCountryCode ?? ''}`;

        if (syncKey && syncKey !== lastSyncedCityDistrictRef.current) {
          lastSyncedCityDistrictRef.current = syncKey;
          const uid = toSupabaseUuid(userRef.current.id || authSession?.userId || '');
          if (uid) {
            savePersistedUserPrefs(uid, { city: nextCity, district: nextDistrict });
          }
          setUser((prev) => {
            if (
              prev.city === nextCity &&
              prev.district === nextDistrict &&
              prev.neighborhood === nextNeighborhood &&
              prev.countryCode === nextCountryCode
            ) {
              return prev;
            }
            const updated = {
              ...prev,
              city: nextCity,
              district: nextDistrict,
              neighborhood: nextNeighborhood,
              countryCode: nextCountryCode,
            };
            userRef.current = updated;
            return updated;
          });
          void updateMyRadarPlaceRpc({
            city: nextCity,
            district: nextDistrict,
            neighborhood: nextNeighborhood,
            venueName: nextVenueName,
          }).catch(() => undefined);
          void updateMyCityDistrictRpc({
            userId: uid,
            city: nextCity,
            district: nextDistrict,
            neighborhood: nextNeighborhood,
            countryCode: nextCountryCode,
          }).catch(() => undefined);
        }
        return geo;
      } catch {
        return {
          city: null,
          district: null,
          neighborhood: null,
          venue_name: null,
          country_code: null,
          label: liveLocationLabelRef.current || 'Konum Aktif',
        };
      }
    },
    [authSession?.userId, isAuthenticated]
  );
  syncOwnOsmLocationRef.current = syncOwnOsmLocation;

  const handleSelectRadarScope = useCallback(
    async (nextScope: RadarScope) => {
      const normalized = normalizeRadarScope(nextScope);
      const previousScope = radarScopeRef.current;
      if (isVisibleRef.current && normalized !== previousScope) {
        manualScopeSwitchRef.current = { scope: normalized, at: Date.now() };
      }
      radarScopeRef.current = normalized;
      setRadarScope(normalized);

      // RADAR-03: Immediately invalidate in-flight fetches and clear stale cards on scope switch
      const switchSeq = ++radarFetchSeqRef.current;
      setProfiles([]);

      const uid = userRef.current.id || authSession?.userId;
      if (isAuthenticated && uid) {
        void updateRadarScopeInSupabase(uid, normalized).then((saveRes) => {
          if (!saveRes.ok && saveRes.error) {
            showToast(saveRes.error);
          }
        });
      }

      if (!isVisibleRef.current) {
        if (normalized === 'turkey') {
          setLocationPermissionDenied(false);
          setLocationUnavailable(false);
        }
        setIsRadarLoading(false);
        return;
      }

      if (normalized === 'turkey') {
        setLocationPermissionDenied(false);
        setLocationUnavailable(false);
        setIsRadarLoading(true);
        await refreshNearbyProfiles({
          force: true,
          resetOrder: true,
          showLoading: true,
          syncOwnFirst: false,
          scopeOverride: 'turkey',
        });
        return;
      }

      setLocationUnavailable(false);
      setIsRadarLoading(true);

      // Nearby scopes ('near_500m' / 'near_5km'): only request GPS if coordinates are missing
      const hasRealGps = Boolean(countCoordsRef.current || liveCoordsRef.current.source === 'gps');
      if (!hasRealGps) {
        setIsLocating(true);
        const posRes = await requestCurrentGpsPosition({ forceFresh: true });
        setIsLocating(false);

        if (switchSeq !== radarFetchSeqRef.current) {
          return;
        }

        if (!posRes.ok || !posRes.coord) {
          setIsRadarLoading(false);
          if (posRes.errorReason === 'permission_denied') {
            setNearbyCountPermission('denied');
            setLocationPermissionDenied(true);
            setLocationUnavailable(false);
            showToast('Yakındaki kişileri görmek için konum izni ver.');
          } else {
            setLocationUnavailable(true);
            showToast('Konum şu an alınamadı. Tekrar deneyebilir veya Türkiye geneline geçebilirsin.');
          }
          return;
        }

        liveCoordsRef.current = posRes.coord;
        countCoordsRef.current = { lat: posRes.coord.lat, lng: posRes.coord.lng };
        setLiveCoords(posRes.coord);
        setNearbyCountPermission('granted');
        setLocationPermissionDenied(false);
        setLocationUnavailable(false);
        void syncOwnOsmLocation(posRes.coord);

        if (isVisibleRef.current) {
          await refreshNearbyProfiles({
            force: true,
            resetOrder: true,
            showLoading: true,
            coords: posRes.coord,
            syncOwnFirst: true,
            scopeOverride: normalized,
          });
        } else {
          setIsRadarLoading(false);
        }
        return;
      }

      if (isVisibleRef.current) {
        await refreshNearbyProfiles({
          force: true,
          resetOrder: true,
          showLoading: true,
          syncOwnFirst: true,
          scopeOverride: normalized,
        });
      } else {
        setIsRadarLoading(false);
      }
    },
    [authSession?.userId, isAuthenticated, refreshNearbyProfiles, showToast, syncOwnOsmLocation]
  );

  const syncGpsCoordinate = useCallback(
    async (
      coord: LiveGpsCoordinate,
      options?: { fetchAfter?: boolean; forceGeocode?: boolean; forceUpload?: boolean }
    ) => {
      liveCoordsRef.current = coord;
      if (coord.source === 'gps') {
        countCoordsRef.current = { lat: coord.lat, lng: coord.lng };
        setNearbyCountPermission('granted');
        setLocationUnavailable(false);
      }
      setLiveCoords(coord);
      setLocationPermissionDenied(false);

      try {
        if (coord.source === 'gps') {
          await syncOwnOsmLocation(coord, { force: options?.forceGeocode });
        }
      } finally {
        if (!activatingVisibilityRef.current) {
          setIsLocating(false);
        }
      }

      if (isAuthenticated && isVisibleRef.current) {
        const locRes = await pushUserLocationToServer(coord, {
          force: options?.forceUpload,
          silent: !options?.forceUpload,
        });
        if (locRes.radarClosed) return;
        if (options?.fetchAfter !== false) {
          lastRadarFetchCoordRef.current = { lat: coord.lat, lng: coord.lng };
          await refreshNearbyProfiles({
            coords: coord,
            syncOwnFirst: false,
            force: Boolean(options?.forceUpload),
          });
        }
      }
    },
    [isAuthenticated, pushUserLocationToServer, refreshNearbyProfiles, syncOwnOsmLocation]
  );

  // Silent geolocation permission probe for district label (NEVER sends coordinates when radar is OFF or account is not ACTIVE)
  useEffect(() => {
    if (
      !isAuthenticated ||
      !authGateReady ||
      accountGateState !== 'ACTIVE' ||
      !authSession?.userId
    ) {
      return;
    }
    let cancelled = false;
    let permStatusObj: PermissionStatus | null = null;

    const readCoordsForDistrictLabel = async () => {
      const posRes = await requestCurrentGpsPosition();
      if (cancelled) return;
      if (posRes.ok && posRes.coord) {
        countCoordsRef.current = { lat: posRes.coord.lat, lng: posRes.coord.lng };
        liveCoordsRef.current = posRes.coord;
        setLiveCoords(posRes.coord);
        setNearbyCountPermission('granted');
        setLocationPermissionDenied(false);
        setLocationUnavailable(false);
        await syncOwnOsmLocation(posRes.coord);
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
              void readCoordsForDistrictLabel();
            } else if (state === 'denied') {
              countCoordsRef.current = null;
              setNearbyCountPermission('denied');
              setNearbyActiveCount(null);
            } else {
              setNearbyCountPermission('prompt');
            }
          };

          applyPermissionState(status.state);
          status.onchange = () => applyPermissionState(status.state);
          return;
        } catch {
          // Permissions API unavailable in some Safari/iOS WebViews
        }
      }

      if (countCoordsRef.current || liveCoordsRef.current.source === 'gps') {
        setNearbyCountPermission('granted');
      } else if (isVisibleRef.current && radarScopeRef.current !== 'turkey') {
        void readCoordsForDistrictLabel();
      } else {
        setNearbyCountPermission('prompt');
      }
    };

    void inspectPermission();

    return () => {
      cancelled = true;
      if (permStatusObj) {
        permStatusObj.onchange = null;
      }
    };
  }, [isAuthenticated, authGateReady, accountGateState, authSession?.userId, syncOwnOsmLocation]);

  // Foreground 5-minute location refresh while Radar is ON and app is visible
  useEffect(() => {
    if (
      !isAuthenticated ||
      !authGateReady ||
      !authSession?.userId ||
      !isVisible ||
      accountGateState !== 'ACTIVE' ||
      pendingPhotoSetup ||
      !user.onboardingCompleted
    ) {
      return;
    }

    let cancelled = false;
    const autoLocationTimer = window.setInterval(() => {
      if (cancelled || !isVisibleRef.current) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;

      void requestCurrentGpsPosition({ forceFresh: true }).then(async (posRes) => {
        if (cancelled || !isVisibleRef.current) return;
        const coord = posRes.ok && posRes.coord ? posRes.coord : liveCoordsRef.current;
        if (!Number.isFinite(coord.lat) || !Number.isFinite(coord.lng)) return;

        if (posRes.ok && posRes.coord) {
          liveCoordsRef.current = posRes.coord;
          countCoordsRef.current = { lat: posRes.coord.lat, lng: posRes.coord.lng };
          setLiveCoords(posRes.coord);
          setNearbyCountPermission('granted');
          void syncOwnOsmLocation(posRes.coord);
        }

        const locRes = await pushUserLocationToServer(coord, { force: true, silent: true });
        if (cancelled || locRes.radarClosed) return;
        await refreshNearbyProfiles({ coords: coord, syncOwnFirst: false });
      });
    }, PRESENCE_HEARTBEAT_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(autoLocationTimer);
    };
  }, [
    isAuthenticated,
    authGateReady,
    authSession?.userId,
    isVisible,
    accountGateState,
    pendingPhotoSetup,
    user.onboardingCompleted,
    pushUserLocationToServer,
    refreshNearbyProfiles,
    syncOwnOsmLocation,
  ]);

  // Watch GPS live updates while visible (paused automatically when backgrounded/hidden)
  useEffect(() => {
    if (
      !isVisible ||
      !authGateReady ||
      !isAuthenticated ||
      accountGateState !== 'ACTIVE' ||
      pendingPhotoSetup ||
      !user.onboardingCompleted
    ) {
      setIsLocating(false);
      setIsRadarLoading(false);
      return;
    }

    let cancelled = false;
    let stopCurrentWatch: (() => void) | null = null;

    const clearActiveWatch = () => {
      if (stopCurrentWatch) {
        stopCurrentWatch();
        stopCurrentWatch = null;
      }
      setIsLocating(false);
    };

    const startActiveWatch = () => {
      if (cancelled || stopCurrentWatch || !isVisibleRef.current) return;
      if (typeof document !== 'undefined' && document.hidden) {
        setIsLocating(false);
        return;
      }

      const needsBlockingFix =
        radarScopeRef.current !== 'turkey' &&
        !countCoordsRef.current &&
        liveCoordsRef.current.source !== 'gps';
      if (needsBlockingFix) {
        setIsLocating(true);
      }
      stopCurrentWatch = startHighAccuracyWatch({
        onPosition: (coord) => {
          if (cancelled || !isVisibleRef.current || activatingVisibilityRef.current) return;
          if (typeof document !== 'undefined' && document.hidden) return;
          const prevFetchCoord = lastRadarFetchCoordRef.current;
          const movedMeters = prevFetchCoord
            ? calculateHaversineDistanceMeters(prevFetchCoord, coord)
            : Infinity;
          const shouldFetchAfter =
            !prevFetchCoord || movedMeters >= LOCATION_DRIFT_THRESHOLD_METERS;
          void syncGpsCoordinate(coord, { fetchAfter: shouldFetchAfter, forceUpload: false });
        },
        onPermissionDenied: () => {
          if (cancelled) return;
          setIsLocating(false);
          if (isAuthenticated) {
            setLocationPermissionDenied(true);
            forceRadarOffFromServer();
            void setRadarVisibilityRpc({ visible: false });
          }
        },
        onFallback: () => {
          if (cancelled || !isVisibleRef.current || activatingVisibilityRef.current) return;
          setIsLocating(false);
          const hasRealGps = Boolean(
            countCoordsRef.current || liveCoordsRef.current.source === 'gps'
          );
          if (radarScopeRef.current !== 'turkey' && !hasRealGps) {
            setLocationUnavailable(true);
            setIsRadarLoading(false);
            return;
          }
          if (isAuthenticated) {
            void refreshNearbyProfiles({ syncOwnFirst: false });
          }
        },
      });
    };

    const handleVisibilityChange = () => {
      if (cancelled) return;
      if (document.hidden) {
        clearActiveWatch();
      } else if (isVisibleRef.current) {
        startActiveWatch();
      }
    };

    const handlePageHide = () => {
      clearActiveWatch();
    };

    startActiveWatch();
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      clearActiveWatch();
    };
  }, [
    isVisible,
    authGateReady,
    isAuthenticated,
    accountGateState,
    pendingPhotoSetup,
    user.onboardingCompleted,
    syncGpsCoordinate,
    refreshNearbyProfiles,
    forceRadarOffFromServer,
  ]);

  // Türkiye Geneli discovery fetch & polling (gated on location sharing ON)
  useEffect(() => {
    if (
      !isVisible ||
      !isAuthenticated ||
      !authGateReady ||
      !authSession?.userId ||
      accountGateState !== 'ACTIVE' ||
      pendingPhotoSetup ||
      !user.onboardingCompleted
    ) {
      return;
    }
    if (radarScope !== 'turkey') return;

    const pendingManualSwitch = manualScopeSwitchRef.current;
    const isManualSwitch = Boolean(
      pendingManualSwitch &&
        pendingManualSwitch.scope === 'turkey' &&
        Date.now() - pendingManualSwitch.at < 3000
    );
    if (pendingManualSwitch && pendingManualSwitch.scope === 'turkey') {
      manualScopeSwitchRef.current = null;
    }

    // Skip duplicate RPC burst when handleActivateVisibility or handleSelectRadarScope just triggered the fetch
    if (!isManualSwitch && Date.now() - lastActivatedAtRef.current >= 4000) {
      void refreshNearbyProfiles({
        force: true,
        showLoading: true,
        syncOwnFirst: false,
        scopeOverride: 'turkey',
        categoryOverride: intentFilterRef.current,
      });
    }

    const turkeyPollTimer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (activeTabRef.current !== 'radar') return;
      if (!isVisibleRef.current || radarScopeRef.current !== 'turkey') return;
      void refreshNearbyProfiles({ syncOwnFirst: false, scopeOverride: 'turkey' });
    }, computeJitteredIntervalMs(RADAR_POLL_INTERVAL_MS));

    return () => {
      window.clearInterval(turkeyPollTimer);
    };
  }, [
    isVisible,
    isAuthenticated,
    authGateReady,
    authSession?.userId,
    accountGateState,
    pendingPhotoSetup,
    user.onboardingCompleted,
    radarScope,
    refreshNearbyProfiles,
  ]);

  // On Radar mount (with Visibility ON) & foreground 30s polling (pauses automatically when tab is hidden)
  // Non-blocking GPS: renders/fetches immediately from last known coordinates, then updates asynchronously once GPS resolves.
  useEffect(() => {
    if (
      !isVisible ||
      !isAuthenticated ||
      !authGateReady ||
      !authSession?.userId ||
      accountGateState !== 'ACTIVE' ||
      pendingPhotoSetup ||
      !user.onboardingCompleted
    ) {
      return;
    }
    if (radarScope === 'turkey') return;
    let cancelled = false;

    const runInitialMountSync = () => {
      // Skip duplicate RPC burst when handleActivateVisibility just synced location & radar
      if (Date.now() - lastActivatedAtRef.current < 4000) {
        return;
      }
      // 1. Immediately refresh Radar using last known real GPS state without blocking on navigator.geolocation
      // Never send fallback demo coordinates (`source !== 'gps'`) to nearby radar RPCs.
      const lastKnownCoord = liveCoordsRef.current;
      let didInitialFetch = false;
      if (
        lastKnownCoord.source === 'gps' &&
        Number.isFinite(lastKnownCoord.lat) &&
        Number.isFinite(lastKnownCoord.lng)
      ) {
        didInitialFetch = true;
        lastRadarFetchCoordRef.current = { lat: lastKnownCoord.lat, lng: lastKnownCoord.lng };
        void refreshNearbyProfiles({
          coords: lastKnownCoord,
          syncOwnFirst: false,
          forceLocationUpload: false,
        });
      }
      // 2. Request fresh GPS asynchronously and update Radar only if no initial fetch ran or movement >= threshold
      void requestCurrentGpsPosition().then((posRes) => {
        if (cancelled || !isVisibleRef.current) return;
        if (posRes.ok && posRes.coord) {
          liveCoordsRef.current = posRes.coord;
          countCoordsRef.current = { lat: posRes.coord.lat, lng: posRes.coord.lng };
          setNearbyCountPermission('granted');
          setLiveCoords(posRes.coord);
          const baselineCoord =
            lastRadarFetchCoordRef.current ?? (didInitialFetch ? lastKnownCoord : null);
          const movedMeters = baselineCoord
            ? calculateHaversineDistanceMeters(baselineCoord, posRes.coord)
            : Infinity;
          if (!didInitialFetch || movedMeters >= LOCATION_DRIFT_THRESHOLD_METERS) {
            lastRadarFetchCoordRef.current = { lat: posRes.coord.lat, lng: posRes.coord.lng };
            void refreshNearbyProfiles({
              coords: posRes.coord,
              syncOwnFirst: true,
              forceLocationUpload: false,
            });
          } else {
            void pushUserLocationToServer(posRes.coord, { force: false, silent: true });
          }
        }
      });
    };

    const pendingManualSwitch = manualScopeSwitchRef.current;
    const isManualSwitch = Boolean(
      pendingManualSwitch &&
        pendingManualSwitch.scope === radarScope &&
        Date.now() - pendingManualSwitch.at < 3000
    );
    if (pendingManualSwitch && pendingManualSwitch.scope === radarScope) {
      manualScopeSwitchRef.current = null;
    }

    if (!isManualSwitch) {
      runInitialMountSync();
    }

    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (!isVisibleRef.current) return;
      if (activeTabRef.current !== 'radar') return;
      void refreshNearbyProfiles({ syncOwnFirst: false });
    }, computeJitteredIntervalMs(RADAR_POLL_INTERVAL_MS));

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [
    isVisible,
    isAuthenticated,
    authGateReady,
    authSession?.userId,
    accountGateState,
    pendingPhotoSetup,
    user.onboardingCompleted,
    radarScope,
    refreshNearbyProfiles,
    pushUserLocationToServer,
  ]);

  const syncBlockedUsersFromServer = useCallback(async (uid?: string | null) => {
    const resolvedUid = toSupabaseUuid(uid || userRef.current.id || '');
    if (!resolvedUid) return null;
    const loadedBlockedUsers = await fetchBlockedUsersFromSupabase(resolvedUid);
    if (!loadedBlockedUsers) return null;

    const ids = loadedBlockedUsers.map((u) => u.id);
    blockedIdsRef.current = ids;
    setBlockedIds(ids);
    setBlockedUserRecords((prev) => {
      const next: Record<string, BlockedUserRecord> = {};
      for (const rec of loadedBlockedUsers) {
        const existing = prev[rec.id];
        next[rec.id] = {
          ...rec,
          displayName:
            rec.displayName !== 'Engellenen Kullanıcı'
              ? rec.displayName
              : (existing?.displayName ?? rec.displayName),
          avatarUrl: rec.avatarUrl ?? existing?.avatarUrl ?? null,
          areaLabel: rec.areaLabel || existing?.areaLabel || '',
        };
      }
      return next;
    });
    return loadedBlockedUsers;
  }, []);

  const syncBlockedUsersFromServerRef = useRef(syncBlockedUsersFromServer);
  syncBlockedUsersFromServerRef.current = syncBlockedUsersFromServer;

  const syncMatchBlockStates = useCallback(async () => {
    const res = await fetchMyMatchBlockStatesDetailedRpc();
    if (!res.ok) return null;
    const blockMap = res.map;
    setMatches((prev) => {
      const { matches: next, changed } = applyMatchBlockStates(
        prev,
        blockMap,
        (raw) => findPresetAvatar(raw)?.src ?? resolveAvatarUrl(raw),
        { authoritative: true }
      );
      return changed ? next : prev;
    });

    const extracted = extractBlockedPeerIdsFromMatchBlockStates(blockMap, userRef.current.id);
    if (extracted.allBlockedPeerIds.length > 0) {
      const blockedSet = new Set(extracted.allBlockedPeerIds);
      blockedPeerIdsRef.current = Array.from(
        new Set([...blockedIdsRef.current, ...extracted.allBlockedPeerIds])
      );
      setProfiles((prev) => {
        const next = prev.filter((p) => !blockedSet.has(p.id));
        return next.length === prev.length ? prev : next;
      });
      setSkippedHistory((prev) => {
        const next = prev.filter((p) => !blockedSet.has(p.id));
        return next.length === prev.length ? prev : next;
      });
    } else {
      blockedPeerIdsRef.current = [...blockedIdsRef.current];
    }

    return blockMap;
  }, []);

  const syncMatchBlockStatesRef = useRef(syncMatchBlockStates);
  syncMatchBlockStatesRef.current = syncMatchBlockStates;

  const autoOpenAcceptedMatch = useCallback(
    (
      candidate: MatchThread | null | undefined,
      opts?: { requireRecentWithin90s?: boolean; toastMessage?: string }
    ): boolean => {
      if (!candidate) return false;
      if (
        isMatchChatEnded(candidate) ||
        isMatchChatBlocked(candidate) ||
        (candidate.profileId &&
          (blockedIdsRef.current.includes(candidate.profileId) ||
            blockedPeerIdsRef.current.includes(candidate.profileId)))
      ) {
        return false;
      }
      const shouldOpen = shouldAutoOpenIncomingMatch({
        candidate: {
          id: candidate.id,
          status: candidate.status,
          endedAt: candidate.endedAt,
          blockedByMe: candidate.blockedByMe,
          blockedByOther: candidate.blockedByOther,
          createdAt: candidate.createdAt,
        },
        autoOpenedMatchIds: getAutoOpenedMatchIds(),
        activeTab: activeTabRef.current,
        activeMatchId: activeMatchIdRef.current,
        nowMs: Date.now(),
        requireRecentWithin90s: opts?.requireRecentWithin90s,
      });
      if (!shouldOpen) return false;

      markMatchIdAutoOpened(candidate.id);
      setExpiredPurgedMatchName(null);
      setActiveTab('chat');
      setActiveMatchId(candidate.id);
      setMatches((prev) =>
        prev.map((m) => (m.id === candidate.id ? { ...m, unreadCount: 0 } : m))
      );

      if (typeof window !== 'undefined') {
        try {
          // Keep base history entry at /?tab=chat so ChatScreen's pushed entry pops back cleanly
          const baseListUrl = buildChatListRouteUrl(window.location.href);
          window.history.replaceState(window.history.state, '', baseListUrl);
        } catch {
          // ignore history sync errors
        }
      }

      if (opts?.toastMessage) {
        showToast(opts.toastMessage);
      }
      return true;
    },
    [showToast]
  );

  const autoOpenAcceptedMatchRef = useRef(autoOpenAcceptedMatch);
  autoOpenAcceptedMatchRef.current = autoOpenAcceptedMatch;
  const lastAutoOpenResumeCheckAtRef = useRef<number>(0);

  // Visibility, Focus & Network Resume Resilience:
  // 1. Mark any timer-expired matches in place (`status: 'expired'`) without deleting them from inbox
  // 2. Check for freshly accepted active matches (within last 90s) on visibilitychange/focus
  // 3. Reconnect Realtime + sync block states/notifications/radar cleanly on resume/online
  useEffect(() => {
    if (!isAuthenticated || !authGateReady || !authSession?.userId || accountGateState !== 'ACTIVE') return;
    const currentUid = toSupabaseUuid(authSession.userId);
    if (!currentUid) return;

    const markExpiredMatchesImmediately = (nowMs: number) => {
      setNow(nowMs);
      setMatches((prev) => {
        const { matches: next, changed } = markExpiredMatchesInPlace(prev, nowMs);
        return changed ? next : prev;
      });
    };

    const tryAutoOpenRecentAcceptedMatch = (freshList: MatchThread[], nowMs: number) => {
      const sorted = [...freshList].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
      for (const candidate of sorted) {
        if (
          autoOpenAcceptedMatchRef.current(candidate, {
            requireRecentWithin90s: true,
            toastMessage:
              candidate.displayName && candidate.displayName !== 'Kullanıcı'
                ? `${candidate.displayName} ile eşleştin ✨ Sohbet açıldı.`
                : 'Tanışma isteğin kabul edildi ✨ Sohbet açıldı.',
          })
        ) {
          break;
        }
      }
      lastAutoOpenResumeCheckAtRef.current = nowMs;
    };

    const refreshMatchesAndCheckRecentAccepted = (nowMs: number, forceForAutoOpenCheck = false) => {
      const isStale = shouldRefreshOnResume(
        lastMatchesFetchedAtRef.current,
        nowMs,
        PWA_RESUME_STALE_REFRESH_MS
      );
      const canRunLightweightCheck =
        forceForAutoOpenCheck && nowMs - lastAutoOpenResumeCheckAtRef.current >= 4_000;
      if (!isStale && !canRunLightweightCheck) {
        return;
      }
      if (isFetchingMatchesRef.current) {
        return;
      }
      lastAutoOpenResumeCheckAtRef.current = nowMs;
      void withTimeout(
        handleRefreshMatchesListRef.current({
          onFreshMatches: (fresh) => {
            const freshNow = getServerNowMs();
            setMatches((prev) => {
              const { matches: marked, changed } = markExpiredMatchesInPlace(prev, freshNow);
              return changed ? marked : prev;
            });
            tryAutoOpenRecentAcceptedMatch(fresh, freshNow);
          },
        }),
        SHORT_RESUME_SYNC_TIMEOUT_MS,
        'resume_fetch_matches'
      ).catch(() => {});
    };

    let wasOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    let hiddenAtMs: number | null =
      typeof document !== 'undefined' && document.visibilityState === 'hidden'
        ? Date.now()
        : null;

    const handleOffline = () => {
      wasOffline = true;
      isChatRealtimeConnectedRef.current = false;
      setIsChatRealtimeConnected(false);
    };

    const ensureFreshSessionForShortResume = async (forceRefresh: boolean): Promise<boolean> => {
      try {
        const { data: sessionData, timedOut } = await getCentralizedSession({
          force: forceRefresh,
          timeoutMs: SHORT_RESUME_SYNC_TIMEOUT_MS,
        });
        if (timedOut || !sessionData.session?.user) {
          return false;
        }
        if (
          sessionData.session.access_token &&
          typeof supabase.realtime?.setAuth === 'function'
        ) {
          void supabase.realtime.setAuth(sessionData.session.access_token);
        }
        return true;
      } catch {
        return false;
      }
    };

    let lastFocusNotifFetchAt = 0;
    const refreshNotificationsThrottled = (nowMs: number, timeoutLabel: string) => {
      if (nowMs - lastFocusNotifFetchAt < 2_000) return;
      lastFocusNotifFetchAt = nowMs;
      const reqSeq = ++notificationsFetchSeqRef.current;
      const excluded = [...blockedIdsRef.current, ...blockedPeerIdsRef.current];
      void withTimeout(
        fetchNotificationsFromSupabase(currentUid, excluded),
        SHORT_RESUME_SYNC_TIMEOUT_MS,
        timeoutLabel
      )
        .then((freshNotifs) => {
          if (
            notificationsFetchSeqRef.current !== reqSeq ||
            activeAuthUidRef.current !== currentUid
          ) {
            return;
          }
          if (freshNotifs) {
            const filtered = filterNotificationsExcludingBlocked(freshNotifs, excluded);
            setNotificationsHydrated(true);
            setCachedUnreadNotificationsCount(computeUnreadNotificationCount(filtered));
            setNotifications(filtered);
            const chatUnread = matchesRef.current.reduce(
              (sum, match) => sum + resolveChatListUnreadCount(match, currentUid),
              0
            );
            const nextBadge = computeTotalUnreadBadgeCount(
              computeUnreadNotificationCount(filtered),
              chatUnread
            );
            void syncAppBadge(nextBadge);
          } else {
            void syncAppBadge(totalUnreadBadgeCountRef.current);
          }
        })
        .catch(() => {});
    };

    const handleResumeSync = async (options?: { fromOnlineEvent?: boolean }) => {
      const isVisible =
        typeof document === 'undefined' || document.visibilityState === 'visible';
      const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
      if (!isVisible) return;

      const nowMs = Date.now();
      const serverNowMs = getServerNowMs();

      // Mark any elapsed timers as expired in place using server-synced clock (keep visible in inbox)
      markExpiredMatchesImmediately(serverNowMs);

      const recoveringFromOffline = Boolean(options?.fromOnlineEvent || wasOffline);

      // Gate all short-resume network fetches behind an active/refreshed session so
      // an expired JWT on wake never fires a burst of 401s.
      if (isOnline) {
        const hasSession = await ensureFreshSessionForShortResume(recoveringFromOffline);
        if (!hasSession) {
          return;
        }
      }

      // EC-03: On offline-to-online recovery, bypass the wake-resync cooldown throttle so
      // session refresh + Realtime reconnect always run, and clear `wasOffline` only after they run.
      if (
        !(isOnline && recoveringFromOffline) &&
        !shouldRunWakeResync({
          lastResyncAtMs: lastResumeSyncAtRef.current,
          nowMs,
          isVisible,
          isOnline,
          throttleMs: RESUME_SYNC_COOLDOWN_MS,
        })
      ) {
        if (isOnline) {
          refreshMatchesAndCheckRecentAccepted(nowMs, true);
          refreshNotificationsThrottled(nowMs, 'focus_fetch_notifications');
        }
        return;
      }
      lastResumeSyncAtRef.current = nowMs;

      // Single-flight fallback check for freshly accepted matches (last 90s) + stale refresh
      if (isOnline) {
        refreshMatchesAndCheckRecentAccepted(nowMs, true);
      }

      // Reset channel retry backoff on explicit wake/reconnect and rebuild subscriptions cleanly
      realtimeRetryCountRef.current = 0;
      clearRealtimeRetryTimer();
      setRealtimeReconnectKey((prev) => prev + 1);
      if (isOnline && recoveringFromOffline) {
        wasOffline = false;
      }

      const currentOpenMatchId = activeMatchIdRef.current;
      if (currentOpenMatchId) {
        const currentMatch = matchesRef.current.find((m) => m.id === currentOpenMatchId);
        const wakeLoadRequestId = chatMessageLoadTrackerRef.current.next();
        void withTimeout(
          Promise.allSettled([
            fetchMatchMessagesFromSupabase(
              currentOpenMatchId,
              currentMatch?.createdAt ?? Date.now()
            ),
            fetchSingleMatchStatusFromSupabase(currentOpenMatchId, currentUid),
            syncMatchBlockStatesRef.current(),
          ]),
          SHORT_RESUME_SYNC_TIMEOUT_MS,
          'resume_sync_active_chat'
        )
          .then(([messagesResult, statusResult]) => {
            if (
              !chatMessageLoadTrackerRef.current.isLatest(wakeLoadRequestId) ||
              activeMatchIdRef.current !== currentOpenMatchId
            ) {
              return;
            }
            const loadedMessages =
              messagesResult.status === 'fulfilled' ? messagesResult.value : null;
            const matchSnap = statusResult.status === 'fulfilled' ? statusResult.value : null;

            if (matchSnap?.found && matchSnap.deletedByMe) {
              setMatches((prev) => prev.filter((m) => m.id !== currentOpenMatchId));
              if (activeMatchIdRef.current === currentOpenMatchId) {
                setActiveMatchId(null);
              }
              return;
            }

            setMatches((prev) =>
              prev.map((m) => {
                if (m.id !== currentOpenMatchId) return m;
                const nextMessages = loadedMessages
                  ? mergeChatMessages(m.messages, loadedMessages)
                  : m.messages;

                if (matchSnap && !matchSnap.found) {
                  return { ...m, status: 'expired', messages: nextMessages };
                }

                const mergedTimer = matchSnap?.found
                  ? mergeMatchTimerFields(m, {
                      status: matchSnap.status,
                      endedAt: matchSnap.endedAt,
                      timerStartedAt: matchSnap.timerStartedAt,
                      expiresAt: matchSnap.expiresAt,
                      extendedOnce: matchSnap.extendedOnce,
                      extensionRequestedBy: matchSnap.extensionRequestedBy,
                    })
                  : null;
                const mergedLifecycle = matchSnap?.found
                  ? mergeMatchLifecycleFields(m, {
                      status: matchSnap.status,
                      expiresAt: matchSnap.expiresAt,
                      userAId: matchSnap.userAId,
                      userBId: matchSnap.userBId,
                      endedBy: matchSnap.endedBy,
                      endedAt: matchSnap.endedAt,
                      clearedByAAt: matchSnap.clearedByAAt,
                      clearedByBAt: matchSnap.clearedByBAt,
                    })
                  : null;

                return {
                  ...m,
                  messages: nextMessages,
                  ...(matchSnap?.found && mergedTimer && mergedLifecycle
                    ? {
                        status: mergedTimer.status ?? m.status,
                        timerStartedAt: mergedTimer.timerStartedAt,
                        expiresAt: mergedTimer.expiresAt ?? null,
                        extendedOnce: mergedTimer.extendedOnce,
                        extensionRequestedBy: mergedTimer.extensionRequestedBy,
                        userAId: mergedLifecycle.userAId,
                        userBId: mergedLifecycle.userBId,
                        endedBy: mergedLifecycle.endedBy,
                        endedAt: mergedLifecycle.endedAt,
                        clearedByAAt: mergedLifecycle.clearedByAAt,
                        clearedByBAt: mergedLifecycle.clearedByBAt,
                        ...(matchSnap.chatTheme !== undefined
                          ? { chatTheme: matchSnap.chatTheme }
                          : {}),
                        ...(matchSnap.chatThemeA !== undefined
                          ? { chatThemeA: matchSnap.chatThemeA }
                          : {}),
                        ...(matchSnap.chatThemeB !== undefined
                          ? { chatThemeB: matchSnap.chatThemeB }
                          : {}),
                      }
                    : {}),
                };
              })
            );

            const isViewingOpenChat =
              activeTabRef.current === 'chat' &&
              activeMatchIdRef.current === currentOpenMatchId &&
              (typeof document === 'undefined' || document.visibilityState === 'visible');

            const effectiveClearedAt = resolveMyClearedAtMs(
              matchSnap?.found
                ? {
                    userAId: matchSnap.userAId ?? currentMatch?.userAId,
                    userBId: matchSnap.userBId ?? currentMatch?.userBId,
                    isCurrentUserA: currentMatch?.isCurrentUserA,
                    clearedByAAt: matchSnap.clearedByAAt ?? currentMatch?.clearedByAAt,
                    clearedByBAt: matchSnap.clearedByBAt ?? currentMatch?.clearedByBAt,
                  }
                : currentMatch,
              currentUid
            );
            const visibleLoadedMessages = loadedMessages
              ? filterVisibleMessagesForUser(loadedMessages, effectiveClearedAt)
              : null;

            if (
              isViewingOpenChat &&
              visibleLoadedMessages &&
              hasUnreadPartnerMessages(visibleLoadedMessages, currentUid)
            ) {
              markMatchIncomingMessagesReadRef.current(currentOpenMatchId);
            }

            void syncAppBadge(totalUnreadBadgeCountRef.current);
          })
          .catch(() => {});
      }

      refreshNotificationsThrottled(Date.now(), 'resume_fetch_notifications');

      if (activeTabRef.current === 'radar' && isVisibleRef.current) {
        void refreshNearbyProfiles({
          syncOwnFirst: radarScopeRef.current !== 'turkey',
          forceLocationUpload: false,
        });
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAtMs = Date.now();
        return;
      }
      if (document.visibilityState === 'visible') {
        const hiddenDurationMs = hiddenAtMs !== null ? Date.now() - hiddenAtMs : 0;
        hiddenAtMs = null;
        // Defer >LONG_IDLE_THRESHOLD_MS wakes to useLongIdleResume so short-resume does not race
        if (hiddenDurationMs > LONG_IDLE_THRESHOLD_MS) {
          return;
        }
        void handleResumeSync();
      }
    };

    const handleOnlineResume = () => {
      void handleResumeSync({ fromOnlineEvent: true });
    };

    const handleWindowFocus = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const hiddenDurationMs = hiddenAtMs !== null ? Date.now() - hiddenAtMs : 0;
      if (hiddenDurationMs > LONG_IDLE_THRESHOLD_MS) return;
      const nowMs = Date.now();
      markExpiredMatchesImmediately(getServerNowMs());
      if (typeof navigator === 'undefined' || navigator.onLine !== false) {
        void ensureFreshSessionForShortResume(false).then((hasSession) => {
          if (!hasSession) return;
          refreshMatchesAndCheckRecentAccepted(nowMs, true);
          refreshNotificationsThrottled(nowMs, 'focus_fetch_notifications');
        });
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleWindowFocus);
    window.addEventListener('online', handleOnlineResume);
    window.addEventListener('offline', handleOffline);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleWindowFocus);
      window.removeEventListener('online', handleOnlineResume);
      window.removeEventListener('offline', handleOffline);
    };
  }, [isAuthenticated, authGateReady, authSession?.userId, accountGateState, refreshNearbyProfiles, clearRealtimeRetryTimer]);

  // Long-Idle (>2 min / 120000ms) Foreground Resume & Zombie WebSocket Recovery:
  // Listens to `visibilitychange`, `online`, and `pageshow`, then runs a single debounced
  // session check/refresh, tears down stale Realtime channels & re-subscribes once, and
  // calls `get_app_bootstrap()` once (with mandatory fallback) to re-sync clock, config,
  // profile, location, unread counts, and active matches.
  useLongIdleResume({
    enabled:
      isAuthenticated &&
      authGateReady &&
      Boolean(authSession?.userId) &&
      accountGateState === 'ACTIVE',
    onLongIdleResume: async () => {
      const uid = toSupabaseUuid(userRef.current.id || authSession?.userId || '');
      if (!uid) return;

      // Prevent duplicate immediate wake resync from the short-resume handler
      lastResumeSyncAtRef.current = Date.now();

      // (a) Single debounced session check/refresh before reconnecting Realtime or querying
      const { data: sessionData, timedOut } = await getCentralizedSession({
        force: true,
        timeoutMs: NETWORK_REQUEST_TIMEOUT_MS,
      });
      // EDGE-01: Never forcibly sign out the user on a slow cellular wake-up timeout.
      if (timedOut) {
        return;
      }
      if (!sessionData.session?.user) {
        cancelPendingStartupCache();
        clearStartupCache();
        clearOAuthIntent();
        void clearAppBadge();
        resetClientSessionState(uid);
        return;
      }
      if (
        sessionData.session.access_token &&
        typeof supabase.realtime?.setAuth === 'function'
      ) {
        void supabase.realtime.setAuth(sessionData.session.access_token);
      }

      // (b) Cleanly unsubscribe/remove stale Realtime channels via effect cleanup and re-subscribe once
      realtimeRetryCountRef.current = 0;
      clearRealtimeRetryTimer();
      setRealtimeReconnectKey((prev) => prev + 1);

      // (c) Single-roundtrip `get_app_bootstrap()` refresh (re-calibrates server clock + state)
      let bootstrap: AppBootstrapData | null = null;
      try {
        bootstrap = await fetchAppBootstrapRpc(NETWORK_REQUEST_TIMEOUT_MS);
      } catch {
        bootstrap = null;
      }

      if (bootstrap) {
        const serverNow = getServerNowMs();
        lastNowStateSyncAtRef.current = serverNow;
        setNow(serverNow);
        setAppConfig(bootstrap.app_config);
        setCachedUnreadNotificationsCount(bootstrap.counts.unread_notifications);
        if (
          bootstrap.counts.unread_notifications !==
          computeUnreadNotificationCount(notificationsRef.current)
        ) {
          void handleRefreshNotificationsListRef.current();
        }

        if (bootstrap.profile) {
          if (bootstrap.profile.is_frozen === true) {
            applyLocalFrozenAccountState();
            return;
          } else if (typeof bootstrap.profile.is_visible === 'boolean') {
            isVisibleRef.current = bootstrap.profile.is_visible;
            setIsVisible(bootstrap.profile.is_visible);
            savePersistedVisibility(bootstrap.profile.is_visible);
          }

          const nextCity =
            bootstrap.profile.city !== undefined
              ? (normalizeTurkishCityName(bootstrap.profile.city) ?? userRef.current.city ?? null)
              : (userRef.current.city ?? null);
          const nextDistrict =
            bootstrap.profile.district ??
            bootstrap.location?.district ??
            userRef.current.district ??
            null;
          const nextNeighborhood =
            bootstrap.location?.venue_name ??
            bootstrap.location?.neighborhood ??
            bootstrap.profile.neighborhood ??
            userRef.current.neighborhood ??
            null;
          if (nextNeighborhood || nextDistrict || nextCity) {
            const locLabel = formatCurrentUserLocationLabel({
              neighborhood: nextNeighborhood,
              district: nextDistrict,
              city: nextCity,
            });
            if (locLabel) {
              liveLocationLabelRef.current = locLabel;
              setLiveLocationLabel(locLabel);
            }
          }
        }

        const bootMatches = mapBootstrapMatchesToThreads(bootstrap.active_matches, serverNow);
        lastMatchesFetchedAtRef.current = Date.now();
        setMatches((prev) => {
          const merged = mergeMatchesPreservingMessages(prev, bootMatches);
          return markExpiredMatchesInPlace(merged, serverNow).matches;
        });

        if (userRef.current.onboardingCompleted && bootstrap.profile?.is_frozen !== true) {
          const snapshot = buildStartupCacheSnapshot({
            userId: uid,
            user: userRef.current,
            isVisible: isVisibleRef.current,
            matches: bootMatches,
            unreadNotificationCount: bootstrap.counts.unread_notifications,
            pendingMeetupRequestCount: bootstrap.counts.pending_meetup_requests,
            unreadMessageCount: bootstrap.counts.unread_messages,
            appConfig: bootstrap.app_config,
            clockOffsetMs: getServerClockOffsetMs(),
          });
          if (snapshot) {
            scheduleStartupCacheWrite(snapshot);
          }
        }
      }

      // (d) Screen-specific refreshes (plus seamless fallback when bootstrap failed/timed out)
      const tab = activeTabRef.current;
      if (tab === 'radar') {
        if (isVisibleRef.current) {
          void refreshNearbyProfiles({
            force: true,
            syncOwnFirst: radarScopeRef.current !== 'turkey',
            forceLocationUpload: false,
          });
        }
      } else if (tab === 'chat') {
        if (!bootstrap) {
          void handleRefreshMatchesListRef.current();
        }
        const openMatchId = activeMatchIdRef.current;
        if (openMatchId) {
          const currentMatch = matchesRef.current.find((m) => m.id === openMatchId);
          const resumeLoadRequestId = chatMessageLoadTrackerRef.current.next();
          void Promise.allSettled([
            withTimeout(
              fetchMatchMessagesFromSupabase(openMatchId, currentMatch?.createdAt ?? Date.now()),
              NETWORK_REQUEST_TIMEOUT_MS,
              'resume_messages'
            ),
            withTimeout(
              fetchSingleMatchStatusFromSupabase(openMatchId, uid),
              NETWORK_REQUEST_TIMEOUT_MS,
              'resume_match_status'
            ),
            withTimeout(
              syncMatchBlockStatesRef.current(),
              NETWORK_REQUEST_TIMEOUT_MS,
              'resume_block_states'
            ),
          ]).then(([msgsSettled, matchStatusSettled]) => {
            if (
              !chatMessageLoadTrackerRef.current.isLatest(resumeLoadRequestId) ||
              activeMatchIdRef.current !== openMatchId
            ) {
              return;
            }
            const freshMsgs =
              msgsSettled.status === 'fulfilled' ? msgsSettled.value : null;
            const matchSnap =
              matchStatusSettled.status === 'fulfilled' ? matchStatusSettled.value : null;

            if (matchSnap?.found && matchSnap.deletedByMe) {
              setMatches((prev) => prev.filter((m) => m.id !== openMatchId));
              if (activeMatchIdRef.current === openMatchId) {
                setActiveMatchId(null);
              }
              return;
            }

            if (freshMsgs || matchSnap) {
              setMatches((prev) =>
                prev.map((m) => {
                  if (m.id !== openMatchId) return m;
                  const nextMessages = freshMsgs
                    ? mergeChatMessages(m.messages, freshMsgs)
                    : m.messages;

                  if (matchSnap && !matchSnap.found) {
                    return { ...m, status: 'expired', messages: nextMessages };
                  }

                  const mergedTimer = matchSnap?.found
                    ? mergeMatchTimerFields(m, {
                        status: matchSnap.status,
                        endedAt: matchSnap.endedAt,
                        timerStartedAt: matchSnap.timerStartedAt,
                        expiresAt: matchSnap.expiresAt,
                        extendedOnce: matchSnap.extendedOnce,
                        extensionRequestedBy: matchSnap.extensionRequestedBy,
                      })
                    : null;
                  const mergedLifecycle = matchSnap?.found
                    ? mergeMatchLifecycleFields(m, {
                        status: matchSnap.status,
                        expiresAt: matchSnap.expiresAt,
                        userAId: matchSnap.userAId,
                        userBId: matchSnap.userBId,
                        endedBy: matchSnap.endedBy,
                        endedAt: matchSnap.endedAt,
                        clearedByAAt: matchSnap.clearedByAAt,
                        clearedByBAt: matchSnap.clearedByBAt,
                      })
                    : null;

                  return {
                    ...m,
                    messages: nextMessages,
                    ...(matchSnap?.found && mergedTimer && mergedLifecycle
                      ? {
                          status: mergedTimer.status ?? m.status,
                          timerStartedAt: mergedTimer.timerStartedAt,
                          expiresAt: mergedTimer.expiresAt ?? null,
                          extendedOnce: mergedTimer.extendedOnce,
                          extensionRequestedBy: mergedTimer.extensionRequestedBy,
                          userAId: mergedLifecycle.userAId,
                          userBId: mergedLifecycle.userBId,
                          endedBy: mergedLifecycle.endedBy,
                          endedAt: mergedLifecycle.endedAt,
                          clearedByAAt: mergedLifecycle.clearedByAAt,
                          clearedByBAt: mergedLifecycle.clearedByBAt,
                          ...(matchSnap.chatTheme !== undefined
                            ? { chatTheme: matchSnap.chatTheme }
                            : {}),
                          ...(matchSnap.chatThemeA !== undefined
                            ? { chatThemeA: matchSnap.chatThemeA }
                            : {}),
                          ...(matchSnap.chatThemeB !== undefined
                            ? { chatThemeB: matchSnap.chatThemeB }
                            : {}),
                        }
                      : {}),
                  };
                })
              );
            }

            const isViewingOpenChat =
              activeTabRef.current === 'chat' &&
              activeMatchIdRef.current === openMatchId &&
              (typeof document === 'undefined' || document.visibilityState === 'visible');

            const effectiveClearedAt = resolveMyClearedAtMs(
              matchSnap?.found
                ? {
                    userAId: matchSnap.userAId ?? currentMatch?.userAId,
                    userBId: matchSnap.userBId ?? currentMatch?.userBId,
                    isCurrentUserA: currentMatch?.isCurrentUserA,
                    clearedByAAt: matchSnap.clearedByAAt ?? currentMatch?.clearedByAAt,
                    clearedByBAt: matchSnap.clearedByBAt ?? currentMatch?.clearedByBAt,
                  }
                : currentMatch,
              uid
            );
            const visibleLoadedMessages = freshMsgs
              ? filterVisibleMessagesForUser(freshMsgs, effectiveClearedAt)
              : null;

            if (
              isViewingOpenChat &&
              visibleLoadedMessages &&
              hasUnreadPartnerMessages(visibleLoadedMessages, uid)
            ) {
              markMatchIncomingMessagesReadRef.current(openMatchId);
            }
          });
        }
      } else if (tab === 'notifications') {
        void handleRefreshNotificationsListRef.current();
      } else if (tab === 'profile' && !bootstrap) {
        void withTimeout(
          checkMyAccountStatusRpc(),
          NETWORK_REQUEST_TIMEOUT_MS,
          'resume_account_status'
        )
          .then((status) => {
            if (status && typeof status.has_password === 'boolean') {
              setHasPassword(status.has_password);
            }
          })
          .catch(() => undefined);
      }
    },
  });

  const isFetchingMatchesRef = useRef<boolean>(false);
  const queuedForceMatchesRefreshRef = useRef<boolean>(false);
  const pendingMatchesRefreshCallbacksRef = useRef<Array<(fresh: MatchThread[]) => void>>([]);
  const handleRefreshMatchesListRef = useRef<
    (options?: { force?: boolean; onFreshMatches?: (fresh: MatchThread[]) => void }) => Promise<void>
  >(async () => {});
  const handleRefreshNotificationsListRef = useRef<() => Promise<void>>(async () => {});

  const markMatchIncomingMessagesRead = useCallback(
    (matchId: string) => {
      const uid = toSupabaseUuid(authSession?.userId || userRef.current.id || '');
      if (!uid || !matchId) return;
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;

      const readAtIso = new Date().toISOString();
      const nextChatUnread = matchesRef.current.reduce(
        (sum, m) => sum + (m.id === matchId ? 0 : resolveChatListUnreadCount(m, uid)),
        0
      );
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
      void syncAppBadge(
        computeTotalUnreadBadgeCount(
          computeUnreadNotificationCount(notificationsRef.current),
          nextChatUnread
        )
      );
      void markIncomingMessagesReadInSupabase(matchId, uid).finally(() => {
        void syncAppBadge(totalUnreadBadgeCountRef.current);
      });
    },
    [authSession?.userId]
  );

  const markMatchIncomingMessagesReadRef = useRef(markMatchIncomingMessagesRead);
  markMatchIncomingMessagesReadRef.current = markMatchIncomingMessagesRead;

  const activeMatchExistsInState = useMemo(
    () => Boolean(activeMatchId && matches.some((m) => m.id === activeMatchId)),
    [activeMatchId, matches]
  );

  // 4. Server-Enforced Chat Join (`join_match_chat`) + Lossless Merge of `public.messages`
  // Gated on `authGateReady` and re-runs once `activeMatchId` appears in `matches` after bootstrap
  // so cold-start push deep-links always load full message history cleanly.
  useEffect(() => {
    if (
      !activeMatchId ||
      !isAuthenticated ||
      !authGateReady ||
      accountGateState !== 'ACTIVE' ||
      activeTab !== 'chat'
    ) {
      return;
    }
    const targetMatchId = activeMatchId;
    const activeMatch = matchesRef.current.find((m) => m.id === targetMatchId);
    if (!activeMatch) {
      let cancelledMissing = false;
      void handleRefreshMatchesListRef.current({
        force: true,
        onFreshMatches: (freshMatches) => {
          if (cancelledMissing || activeMatchIdRef.current !== targetMatchId) return;
          if (!freshMatches.some((m) => m.id === targetMatchId)) {
            setActiveMatchId((current) => (current === targetMatchId ? null : current));
          }
        },
      });
      return () => {
        cancelledMissing = true;
      };
    }
    const matchCreatedAt = activeMatch.createdAt ?? Date.now();
    const requestId = chatMessageLoadTrackerRef.current.next();

    let cancelled = false;

    markMatchIdAutoOpened(targetMatchId);
    void syncMatchBlockStatesRef.current();

    // Apply join_match_chat immediately upon resolution (do not block on message history fetch)
    void joinMatchChatRpc(targetMatchId).then((joinRes) => {
      if (
        cancelled ||
        !chatMessageLoadTrackerRef.current.isLatest(requestId) ||
        activeMatchIdRef.current !== targetMatchId ||
        !joinRes.ok
      ) {
        return;
      }
      setMatches((prev) =>
        prev.map((m) => {
          if (m.id !== targetMatchId) return m;
          const mergedTimer = mergeMatchTimerFields(m, {
            timerStartedAt: joinRes.timerStartedAt,
            expiresAt: joinRes.expiresAt,
            extendedOnce: joinRes.extendedOnce,
            extensionRequestedBy: joinRes.extensionRequestedBy,
          });
          return {
            ...m,
            unreadCount: 0,
            timerStartedAt: mergedTimer.timerStartedAt,
            expiresAt: mergedTimer.expiresAt ?? null,
            extendedOnce: mergedTimer.extendedOnce,
            extensionRequestedBy: mergedTimer.extensionRequestedBy,
          };
        })
      );
    });

    void fetchMatchMessagesFromSupabase(targetMatchId, matchCreatedAt).then((loaded) => {
      if (
        cancelled ||
        !chatMessageLoadTrackerRef.current.isLatest(requestId) ||
        activeMatchIdRef.current !== targetMatchId
      ) {
        return;
      }
      if (loaded) {
        setMatches((prev) =>
          prev.map((m) =>
            m.id !== targetMatchId
              ? m
              : {
                  ...m,
                  messages: mergeChatMessages(m.messages, loaded),
                  unreadCount: 0,
                }
          )
        );
      }
      if (
        activeTabRef.current === 'chat' &&
        (typeof document === 'undefined' || document.visibilityState === 'visible')
      ) {
        markMatchIncomingMessagesReadRef.current(targetMatchId);
      }
    });

    return () => {
      cancelled = true;
      chatMessageLoadTrackerRef.current.invalidate();
    };
  }, [
    activeMatchId,
    activeTab,
    isAuthenticated,
    authGateReady,
    accountGateState,
    activeMatchExistsInState,
  ]);

  // 4a. Dedicated, Stable Supabase Realtime Subscription for Active Chat `public.messages`
  // Isolated from radar/profile re-renders so incoming/outgoing messages are never dropped.
  useEffect(() => {
    if (
      !isAuthenticated ||
      !authGateReady ||
      !authSession?.userId ||
      accountGateState !== 'ACTIVE' ||
      !activeMatchId
    ) {
      return;
    }
    const currentUid = toSupabaseUuid(authSession.userId || '');
    if (!currentUid) return;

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
            reply_to_id?: string | null;
            created_at?: string;
            delivered_at?: string | null;
            is_read?: boolean | null;
            read_at?: string | null;
            edited_at?: string | null;
            is_deleted?: boolean | null;
            is_pinned?: boolean | null;
          }
        | undefined;
      if (!row?.id || !row.match_id) return;

      const senderId = row.sender_id ? String(row.sender_id) : '';
      if (
        senderId &&
        senderId !== currentUid &&
        (blockedIdsRef.current.includes(senderId) || blockedPeerIdsRef.current.includes(senderId))
      ) {
        return;
      }

      const currentMatchSnap = matchesRef.current.find((m) => m.id === row.match_id);
      if (
        currentMatchSnap &&
        (isMatchChatBlocked(currentMatchSnap) ||
          isMatchChatEnded(currentMatchSnap) ||
          (currentMatchSnap.profileId &&
            (blockedIdsRef.current.includes(currentMatchSnap.profileId) ||
              blockedPeerIdsRef.current.includes(currentMatchSnap.profileId))))
      ) {
        return;
      }

      const isDeleted = Boolean(row.is_deleted);
      const body = isDeleted ? '' : sanitizeDisplayUnicode(String(row.body ?? ''));
      const createdAt = row.created_at ? Date.parse(row.created_at) : Date.now();
      const safeCreatedAt = Number.isFinite(createdAt) ? createdAt : Date.now();
      const scamScan = !isDeleted && body ? detectScamOrOffPlatformContent(body) : { detected: false };

      setMatches((prev) => {
        const targetIndex = prev.findIndex((m) => m.id === row.match_id);
        if (targetIndex === -1) return prev;
        const match = prev[targetIndex];
        if (
          isMatchChatBlocked(match) ||
          isMatchChatEnded(match) ||
          (match.profileId &&
            (blockedIdsRef.current.includes(match.profileId) ||
              blockedPeerIdsRef.current.includes(match.profileId)))
        ) {
          return prev;
        }
        const anomalyScan =
          !isDeleted && body
            ? scanMessageForAnomaly(body, match.createdAt, safeCreatedAt)
            : { triggered: false, matchedTriggers: [] as string[], warningText: undefined };
        const incoming: ChatMessage = {
          id: String(row.id),
          senderId: String(row.sender_id ?? ''),
          text: body,
          imageUrl: null,
          replyToId: row.reply_to_id ? String(row.reply_to_id) : null,
          createdAt: safeCreatedAt,
          deliveredAt:
            row.delivered_at ?? row.created_at ?? new Date(safeCreatedAt).toISOString(),
          isRead: Boolean(row.is_read || row.read_at),
          readAt: row.read_at ?? null,
          editedAt: row.edited_at ?? null,
          isDeleted,
          isPinned: isDeleted ? false : Boolean(row.is_pinned),
          anomalyTriggered: anomalyScan.triggered,
          anomalyTriggers: anomalyScan.matchedTriggers,
          scamWarningTriggered: scamScan.detected,
        };
        const applied = applyRealtimeMessageToMatchesIfChanged(prev, row.match_id!, incoming);
        const nextAnomalyActive = match.anomalyWarningActive || anomalyScan.triggered;
        const nextAnomalyText = anomalyScan.triggered
          ? anomalyScan.warningText
          : match.anomalyWarningText;
        if (
          !applied.changed &&
          nextAnomalyActive === match.anomalyWarningActive &&
          nextAnomalyText === match.anomalyWarningText
        ) {
          return prev;
        }
        const nextMatches = applied.changed ? applied.matches : [...prev];
        nextMatches[targetIndex] = {
          ...nextMatches[targetIndex],
          anomalyWarningActive: nextAnomalyActive,
          anomalyWarningText: nextAnomalyText,
        };
        return nextMatches;
      });

      if (eventType === 'INSERT' && row.sender_id && row.sender_id !== currentUid) {
        setPartnerTypingByMatch((prev) =>
          prev[activeMatchId] ? { ...prev, [activeMatchId]: false } : prev
        );

        const isActivelyViewingThisChat =
          activeTabRef.current === 'chat' &&
          activeMatchIdRef.current === activeMatchId &&
          (typeof document === 'undefined' || document.visibilityState === 'visible');

        if (isActivelyViewingThisChat) {
          markMatchIncomingMessagesReadRef.current(activeMatchId);
        }
      }
    };

    let cancelled = false;
    let messagesChannel: ReturnType<typeof supabase.channel> | null = null;
    const channelName = `kar-chat-messages-${activeMatchId}-${realtimeReconnectKey}`;

    void (async () => {
      const { data: sessionData, error: sessionError } = await getCentralizedSession();
      if (cancelled) return;
      if (sessionError) {
        console.error(
          '[Karşılaş Realtime] getSession failed for active messages channel:',
          sessionError.message || 'unknown'
        );
        return;
      }
      const sessionUid = toSupabaseUuid(sessionData.session?.user?.id ?? '');
      if (!sessionUid) return;
      if (sessionData.session?.access_token && typeof supabase.realtime?.setAuth === 'function') {
        void supabase.realtime.setAuth(sessionData.session.access_token);
      }

      messagesChannel = supabase
        .channel(channelName)
        .on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'messages',
            filter: `match_id=eq.${activeMatchId}`,
          },
          (payload) => handleRealtimeMessageEvent(payload, 'INSERT')
        )
        .on(
          'postgres_changes',
          {
            event: 'UPDATE',
            schema: 'public',
            table: 'messages',
            filter: `match_id=eq.${activeMatchId}`,
          },
          (payload) => handleRealtimeMessageEvent(payload, 'UPDATE')
        )
        .subscribe((status, err) => {
          if (!cancelled) {
            activeChatMessagesSubscribedMatchIdRef.current = isChatRealtimeSubscribedStatus(status)
              ? activeMatchId
              : null;
          }
          scheduleRealtimeRecovery(status, () => cancelled, channelName, err);
        });
    })();

    return () => {
      cancelled = true;
      if (activeChatMessagesSubscribedMatchIdRef.current === activeMatchId) {
        activeChatMessagesSubscribedMatchIdRef.current = null;
      }
      if (messagesChannel) {
        void supabase.removeChannel(messagesChannel);
      }
    };
  }, [
    isAuthenticated,
    authGateReady,
    authSession?.userId,
    accountGateState,
    activeMatchId,
    realtimeReconnectKey,
    scheduleRealtimeRecovery,
  ]);

  // 4b. Foreground Chat Read-Receipt Sync (NO global all-user Realtime Presence channel)
  // Online/active indicators rely strictly on server-filtered match/radar payloads and
  // scoped per-match `chat-room:<matchId>` presence so arbitrary users cannot observe all online accounts.
  useEffect(() => {
    if (
      !canRunPresenceHeartbeat({
        isAuthenticated,
        authGateReady,
        accountGateState,
        onboardingCompleted: user.onboardingCompleted,
        isFrozen: accountGateState === 'FROZEN',
      }) ||
      !authSession?.userId
    ) {
      setOnlineUserIds((prev) => (prev.size === 0 ? prev : new Set()));
      return;
    }

    const markVisibleChatRead = () => {
      if (
        typeof document !== 'undefined' &&
        document.visibilityState === 'visible' &&
        activeTabRef.current === 'chat' &&
        activeMatchIdRef.current
      ) {
        markMatchIncomingMessagesRead(activeMatchIdRef.current);
      }
    };

    document.addEventListener('visibilitychange', markVisibleChatRead);
    window.addEventListener('focus', markVisibleChatRead);

    return () => {
      document.removeEventListener('visibilitychange', markVisibleChatRead);
      window.removeEventListener('focus', markVisibleChatRead);
    };
  }, [
    isAuthenticated,
    authGateReady,
    authSession?.userId,
    accountGateState,
    user.onboardingCompleted,
    markMatchIncomingMessagesRead,
  ]);

  // 4b-2. Real Foreground Presence Heartbeat (`heartbeat_my_presence` RPC)
  // - Throttles online (`true`) heartbeats to at most once every 30s (safe under 15 calls / 300s).
  // - Immediately sends offline (`false`) via mobile-safe `keepalive: true` on `visibilitychange(hidden)` / `pagehide`
  //   so locking the phone never falsely suppresses push notifications.
  useEffect(() => {
    if (
      !canRunPresenceHeartbeat({
        isAuthenticated,
        authGateReady,
        accountGateState,
        onboardingCompleted: user.onboardingCompleted,
        isFrozen: accountGateState === 'FROZEN',
      }) ||
      !authSession?.userId
    ) {
      return;
    }

    let cancelled = false;
    let cachedAccessToken: string | null = null;
    let lastOnlineSentAtMs: number | null = null;
    let lastOfflineSentAtMs: number | null = null;

    void getCentralizedSession().then(({ data }) => {
      if (!cancelled) {
        cachedAccessToken = data.session?.access_token ?? null;
      }
    });
    const {
      data: { subscription: tokenSub },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      cachedAccessToken = session?.access_token ?? null;
    });

    const isVisibleNow = () =>
      typeof document === 'undefined' || document.visibilityState === 'visible';

    const sendOnlineThrottled = () => {
      lastOfflineSentAtMs = null;
      const nowMs = Date.now();
      if (!shouldSendOnlinePresenceHeartbeat(lastOnlineSentAtMs, nowMs)) return;
      lastOnlineSentAtMs = nowMs;
      void heartbeatMyPresenceRpc(true);
    };

    const sendOfflineImmediate = () => {
      const nowMs = Date.now();
      if (lastOfflineSentAtMs !== null && nowMs - lastOfflineSentAtMs < 2_000) return;
      lastOfflineSentAtMs = nowMs;
      if (cachedAccessToken) {
        sendHeartbeatPresenceKeepalive(false, cachedAccessToken);
      } else {
        void heartbeatMyPresenceRpc(false);
      }
    };

    if (isVisibleNow()) {
      sendOnlineThrottled();
    }

    const intervalId = window.setInterval(() => {
      if (cancelled || !isVisibleNow()) return;
      sendOnlineThrottled();
    }, computeJitteredIntervalMs(60_000));

    const handleVisibility = () => {
      if (cancelled) return;
      if (document.visibilityState === 'visible') {
        sendOnlineThrottled();
      } else if (document.visibilityState === 'hidden') {
        sendOfflineImmediate();
      }
    };

    const handlePageHide = () => {
      sendOfflineImmediate();
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
      tokenSub.unsubscribe();
      sendOfflineImmediate();
    };
  }, [isAuthenticated, authGateReady, authSession?.userId, accountGateState, user.onboardingCompleted]);

  // 4b-3. Active Chat Screen Presence (`set_active_chat_screen`)
  // Active room 25s refresh + `keepalive` teardown lives in `ChatScreen.tsx`;
  // ensure non-chat tabs always clear `active_chat_match_id` cleanly.
  useEffect(() => {
    if (!isAuthenticated || !authSession?.userId || accountGateState !== 'ACTIVE') return;
    if (activeTab !== 'chat' || !activeMatchId) {
      void setActiveChatScreenRpc(null);
    }
  }, [isAuthenticated, authSession?.userId, accountGateState, activeTab, activeMatchId]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      return;
    }

    const handleSwMessage = (event: MessageEvent) => {
      const data = event.data as
        | {
            type?: string;
            url?: string;
            payload?: {
              type?: string;
              title?: string;
              body?: string;
              url?: string;
              matchId?: string;
              badge_count?: number;
            };
          }
        | undefined;
      if (!data?.type) return;

      if (data.type === 'KARSILAS_NAVIGATE' && typeof data.url === 'string') {
        try {
          event.ports?.[0]?.postMessage({ ack: true });
        } catch {
          // ignore MessagePort ack errors
        }
        applyAppDeepLink(data.url);
        return;
      }

      if (!isAuthenticatedRef.current || accountGateStateRef.current !== 'ACTIVE') return;

      if (data.type === 'KARSILAS_PUSH_FOREGROUND' && data.payload) {
        const pushType = data.payload.type ?? 'message';
        const pushMatchId = data.payload.matchId ?? '';
        if (
          pushMatchId &&
          lastMatchesFetchedAtRef.current > 0 &&
          !matchesRef.current.some((m) => m.id === pushMatchId)
        ) {
          return;
        }
        const pushBadgeCount =
          typeof data.payload.badge_count === 'number' &&
          Number.isFinite(data.payload.badge_count) &&
          data.payload.badge_count >= 0
            ? Math.floor(data.payload.badge_count)
            : null;
        const viewingSameChat =
          pushType === 'message' &&
          activeTabRef.current === 'chat' &&
          Boolean(pushMatchId) &&
          activeMatchIdRef.current === pushMatchId &&
          (typeof document === 'undefined' || document.visibilityState === 'visible');

        if (viewingSameChat) {
          void syncAppBadge(totalUnreadBadgeCountRef.current);
          return;
        }

        const mappedType =
          pushType === 'request'
            ? 'meetup_request'
            : pushType === 'match'
              ? 'match'
              : 'message';

        presentInAppNotification(
          {
            id: `sw_fg_${Date.now()}`,
            type: mappedType,
            title: data.payload.title || 'Karşılaş',
            body: data.payload.body || 'Yeni bir bildirimin var.',
            referenceId: pushMatchId || null,
          },
          { category: pushType === 'message' ? 'message' : 'match' }
        );
        void syncAppBadge(
          pushBadgeCount !== null
            ? pushBadgeCount
            : Math.max(1, totalUnreadBadgeCountRef.current)
        );
      }
    };

    navigator.serviceWorker.addEventListener('message', handleSwMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', handleSwMessage);
    };
  }, [applyAppDeepLink, presentInAppNotification]);

  // 4c. Scoped Active Chat Room Channel (`chat-room:<matchId>`): typing broadcast + per-match presence
  const activeMatchForRoom = useMemo(
    () => (activeMatchId ? matches.find((m) => m.id === activeMatchId) ?? null : null),
    [matches, activeMatchId]
  );
  const activeMatchRoomPartnerId = activeMatchForRoom?.profileId ?? null;
  const isActiveMatchBlockedOrClosed = Boolean(
    activeMatchForRoom?.blockedByMe ||
      activeMatchForRoom?.blockedByOther ||
      activeMatchForRoom?.status === 'ended' ||
      activeMatchForRoom?.status === 'expired'
  );

  const hasVerifiedActiveMatchForRoom = Boolean(activeMatchForRoom);

  useEffect(() => {
    const canJoinScopedRoom =
      Boolean(authSession?.userId) &&
      hasVerifiedActiveMatchForRoom &&
      canTrackScopedChatPresence({
        isAuthenticated,
        authGateReady,
        accountGateState,
        onboardingCompleted: user.onboardingCompleted,
        isFrozen: accountGateState === 'FROZEN',
        matchId: activeMatchId,
        isMatchBlocked: isActiveMatchBlockedOrClosed,
      });

    if (!canJoinScopedRoom || !activeMatchId) {
      activeChatRoomChannelRef.current = null;
      setOnlineUserIds((prev) => (prev.size === 0 ? prev : new Set()));
      return;
    }
    const currentUid = toSupabaseUuid(authSession?.userId || '');
    if (!currentUid) return;

    let cancelled = false;
    let roomChannel: ReturnType<typeof supabase.channel> | null = null;
    let listenersAttached = false;
    const roomChannelName = `chat-room:${activeMatchId}`;

    const canTrackNow = () =>
      !cancelled &&
      hasVerifiedActiveMatchForRoom &&
      typeof document !== 'undefined' &&
      document.visibilityState === 'visible' &&
      canTrackScopedChatPresence({
        isAuthenticated: isAuthenticatedRef.current,
        authGateReady,
        accountGateState: accountGateStateRef.current,
        onboardingCompleted: userRef.current.onboardingCompleted,
        isFrozen: accountGateStateRef.current === 'FROZEN',
        matchId: activeMatchId,
        isMatchBlocked: isActiveMatchBlockedOrClosed,
      });

    const handleRoomVisibilityChange = () => {
      if (cancelled || !roomChannel) return;
      if (document.visibilityState === 'hidden') {
        void roomChannel.untrack();
      } else if (canTrackNow()) {
        void roomChannel.track({
          user_id: currentUid,
          online_at: new Date().toISOString(),
        });
      }
    };

    const handleRoomBeforeUnload = () => {
      if (roomChannel) {
        void roomChannel.untrack();
      }
    };

    void (async () => {
      const { data: sessionData, error: sessionError } = await getCentralizedSession();
      if (cancelled) return;
      if (sessionError) {
        console.error(
          '[Karşılaş Realtime] getSession failed for chat room channel:',
          sessionError.message || 'unknown'
        );
        return;
      }
      const sessionUid = toSupabaseUuid(sessionData.session?.user?.id ?? '');
      if (!sessionUid) return;
      if (sessionData.session?.access_token && typeof supabase.realtime?.setAuth === 'function') {
        void supabase.realtime.setAuth(sessionData.session.access_token);
      }

      const activeRoomChannel = supabase.channel(roomChannelName, {
        config: {
          broadcast: { self: false },
          presence: { key: sessionUid },
        },
      });
      roomChannel = activeRoomChannel;

      const syncRoomPresence = () => {
        if (cancelled) return;
        const next = extractScopedMatchOnlineUserIds(
          activeRoomChannel.presenceState() as Record<string, unknown>,
          {
            currentUserId: sessionUid,
            expectedPartnerId: activeMatchRoomPartnerId,
          }
        );
        setOnlineUserIds((prev) => {
          if (prev.size === next.size) {
            let unchanged = true;
            for (const id of next) {
              if (!prev.has(id)) {
                unchanged = false;
                break;
              }
            }
            if (unchanged) return prev;
          }
          return next;
        });
      };

      activeRoomChannel
        .on('broadcast', { event: 'typing' }, (msg) => {
          const payload = (msg as { payload?: { user_id?: string; is_typing?: boolean } })?.payload;
          if (!payload || !payload.user_id || payload.user_id === sessionUid) return;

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
        })
        .on('presence', { event: 'sync' }, syncRoomPresence)
        .on('presence', { event: 'join' }, syncRoomPresence)
        .on('presence', { event: 'leave' }, syncRoomPresence)
        .subscribe((status, err) => {
          if (status === 'SUBSCRIBED' && canTrackNow()) {
            void activeRoomChannel.track({
              user_id: sessionUid,
              online_at: new Date().toISOString(),
            });
          }
          scheduleRealtimeRecovery(status, () => cancelled, roomChannelName, err);
        });

      document.addEventListener('visibilitychange', handleRoomVisibilityChange);
      window.addEventListener('beforeunload', handleRoomBeforeUnload);
      listenersAttached = true;
      activeChatRoomChannelRef.current = activeRoomChannel;
    })();

    return () => {
      cancelled = true;
      if (listenersAttached) {
        document.removeEventListener('visibilitychange', handleRoomVisibilityChange);
        window.removeEventListener('beforeunload', handleRoomBeforeUnload);
      }
      if (typingStopTimerRef.current) {
        window.clearTimeout(typingStopTimerRef.current);
        typingStopTimerRef.current = null;
      }
      if (typingDebounceTimerRef.current) {
        window.clearTimeout(typingDebounceTimerRef.current);
        typingDebounceTimerRef.current = null;
      }
      if (partnerTypingTimerRef.current) {
        window.clearTimeout(partnerTypingTimerRef.current);
        partnerTypingTimerRef.current = null;
      }
      if (roomChannel && isBroadcastingTypingRef.current) {
        void roomChannel.send({
          type: 'broadcast',
          event: 'typing',
          payload: { user_id: currentUid, is_typing: false },
        });
      }
      isBroadcastingTypingRef.current = false;
      activeChatRoomChannelRef.current = null;
      setPartnerTypingByMatch((prev) =>
        prev[activeMatchId] ? { ...prev, [activeMatchId]: false } : prev
      );
      setOnlineUserIds((prev) => (prev.size === 0 ? prev : new Set()));
      if (roomChannel) {
        void roomChannel.untrack();
        void supabase.removeChannel(roomChannel);
      }
    };
  }, [
    isAuthenticated,
    authGateReady,
    authSession?.userId,
    accountGateState,
    user.onboardingCompleted,
    activeMatchId,
    hasVerifiedActiveMatchForRoom,
    activeMatchRoomPartnerId,
    isActiveMatchBlockedOrClosed,
    realtimeReconnectKey,
    scheduleRealtimeRecovery,
  ]);

  const handleStopTyping = useCallback(
    (matchId: string) => {
      if (typingDebounceTimerRef.current) {
        window.clearTimeout(typingDebounceTimerRef.current);
        typingDebounceTimerRef.current = null;
      }
      if (typingStopTimerRef.current) {
        window.clearTimeout(typingStopTimerRef.current);
        typingStopTimerRef.current = null;
      }
      typingLastSentRef.current = 0;
      if (!isBroadcastingTypingRef.current) return;
      isBroadcastingTypingRef.current = false;
      const roomChannel = activeChatRoomChannelRef.current;
      const currentUid = toSupabaseUuid(authSession?.userId || userRef.current.id || '');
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
      const currentUid = toSupabaseUuid(authSession?.userId || userRef.current.id || '');
      if (!currentUid || activeMatchIdRef.current !== matchId) return;

      // Debounce typing broadcasts (~450ms) so rapid keystrokes coalesce and never fire on every keystroke
      if (typingDebounceTimerRef.current) {
        window.clearTimeout(typingDebounceTimerRef.current);
      }
      typingDebounceTimerRef.current = window.setTimeout(() => {
        typingDebounceTimerRef.current = null;
        const ch = activeChatRoomChannelRef.current;
        if (!ch || activeMatchIdRef.current !== matchId) return;
        const nowMs = Date.now();
        if (nowMs - typingLastSentRef.current >= TYPING_BROADCAST_THROTTLE_MS) {
          typingLastSentRef.current = nowMs;
          isBroadcastingTypingRef.current = true;
          void ch.send({
            type: 'broadcast',
            event: 'typing',
            payload: { user_id: currentUid, is_typing: true },
          });
        }
      }, TYPING_BROADCAST_DEBOUNCE_MS);

      if (typingStopTimerRef.current) {
        window.clearTimeout(typingStopTimerRef.current);
      }
      typingStopTimerRef.current = window.setTimeout(() => {
        typingStopTimerRef.current = null;
        typingLastSentRef.current = 0;
        if (!isBroadcastingTypingRef.current) return;
        isBroadcastingTypingRef.current = false;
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

  // 5. Supabase Realtime Subscriptions (`matches` + `messages` + `notifications` + `meetup_requests` + `user_blocks`)
  useEffect(() => {
    if (!isAuthenticated || !authGateReady || !authSession?.userId || accountGateState !== 'ACTIVE') {
      hasChatRealtimeSubscribedOnceRef.current = false;
      isChatRealtimeConnectedRef.current = false;
      setIsChatRealtimeConnected(false);
      return;
    }
    const currentUid = toSupabaseUuid(authSession.userId);
    if (!currentUid) return;

    let cancelled = false;
    let channel: ReturnType<typeof supabase.channel> | null = null;
    const mainChannelName = `karsilas-live-${realtimeReconnectKey}`;

    void (async () => {
      const { data: sessionData, error: sessionError } = await getCentralizedSession();
      if (cancelled) return;
      if (sessionError) {
        console.error(
          '[Karşılaş Realtime] getSession failed for main Realtime channel:',
          sessionError.message || 'unknown'
        );
        return;
      }
      const sessionUid = toSupabaseUuid(sessionData.session?.user?.id ?? '');
      if (!sessionUid || sessionUid !== currentUid) {
        if (!sessionUid) return;
      }
      if (sessionData.session?.access_token && typeof supabase.realtime?.setAuth === 'function') {
        void supabase.realtime.setAuth(sessionData.session.access_token);
      }

      channel = supabase.channel(mainChannelName);

    // Global auto-redirect listener for newly created matches (`user_a` or `user_b` = currentUid)
    const handleRealtimeMatchInsert = (payload: { new?: Record<string, unknown> }) => {
      const row = payload.new as
        | {
            id?: string;
            user_a?: string;
            user_b?: string;
            status?: string | null;
            ended_at?: string | null;
            deleted_by_a_at?: string | null;
            deleted_by_b_at?: string | null;
          }
        | undefined;
      if (!row?.id) return;
      if (row.user_a !== currentUid && row.user_b !== currentUid) return;

      const isUserA = row.user_a === currentUid;
      const deletedByMe = isUserA ? Boolean(row.deleted_by_a_at) : Boolean(row.deleted_by_b_at);
      if (deletedByMe) return;

      void handleRefreshMatchesListRef.current({
        force: true,
        onFreshMatches: (fresh) => {
          const insertedMatch = fresh.find((m) => m.id === row.id);
          if (insertedMatch) {
            autoOpenAcceptedMatchRef.current(insertedMatch, {
              toastMessage:
                insertedMatch.displayName && insertedMatch.displayName !== 'Kullanıcı'
                  ? `${insertedMatch.displayName} ile eşleştin ✨ Sohbet açıldı.`
                  : 'Yeni eşleşme ✨ Sohbet açıldı.',
            });
          }
        },
      });
    };

    channel.on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'matches',
        filter: `user_a=eq.${currentUid}`,
      },
      handleRealtimeMatchInsert
    );

    channel.on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'matches',
        filter: `user_b=eq.${currentUid}`,
      },
      handleRealtimeMatchInsert
    );

    // Secondary auto-redirect listener: when the current user's sent meetup request is accepted,
    // fetch the newly created active match with `receiver_id` if `matches` INSERT hasn't navigated yet.
    channel.on(
      'postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'meetup_requests',
        filter: `sender_id=eq.${currentUid}`,
      },
      (payload) => {
        const row = payload.new as
          | {
              id?: string;
              sender_id?: string;
              receiver_id?: string;
              status?: string | null;
              match_id?: string | null;
            }
          | undefined;
        if (!row || row.sender_id !== currentUid) return;
        if (String(row.status ?? '').trim().toLowerCase() !== 'accepted') return;

        const receiverId = row.receiver_id ? String(row.receiver_id) : '';
        const explicitMatchId = row.match_id ? String(row.match_id) : '';

        void handleRefreshMatchesListRef.current({
          force: true,
          onFreshMatches: (fresh) => {
            const sortedFresh = [...fresh].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
            const targetMatch =
              (explicitMatchId ? sortedFresh.find((m) => m.id === explicitMatchId) : undefined) ??
              sortedFresh.find(
                (m) =>
                  (!receiverId || m.profileId === receiverId) &&
                  (m.status ?? 'active') === 'active' &&
                  !isMatchChatEnded(m) &&
                  !isMatchChatBlocked(m)
              );
            if (targetMatch) {
              autoOpenAcceptedMatchRef.current(targetMatch, {
                toastMessage:
                  targetMatch.displayName && targetMatch.displayName !== 'Kullanıcı'
                    ? `${targetMatch.displayName} tanışma isteğini kabul etti ✨ Sohbet açıldı.`
                    : 'Tanışma isteğin kabul edildi ✨ Sohbet açıldı.',
              });
            }
          },
        });
      }
    );

    const handleRealtimeMatchUpdate = (payload: { new?: Record<string, unknown> }) => {
      const row = payload.new as
        | {
            id?: string;
            user_a?: string;
            user_b?: string;
            status?: string | null;
            timer_started_at?: string | null;
            expires_at?: string | null;
            extended_once?: boolean | null;
            extension_requested_by?: string | null;
            chat_theme_a?: string | null;
            chat_theme_b?: string | null;
            deleted_by_a_at?: string | null;
            deleted_by_b_at?: string | null;
            cleared_by_a_at?: string | null;
            cleared_by_b_at?: string | null;
            ended_by?: string | null;
            ended_at?: string | null;
          }
        | undefined;
      if (!row?.id) return;
      if (row.user_a !== currentUid && row.user_b !== currentUid) return;

      const isUserA = row.user_a === currentUid;
      const deletedByMe = isUserA ? Boolean(row.deleted_by_a_at) : Boolean(row.deleted_by_b_at);
      if (deletedByMe) {
        setMatches((prev) => prev.filter((m) => m.id !== row.id));
        if (activeMatchIdRef.current === row.id) {
          setActiveMatchId(null);
        }
        return;
      }

      const myThemeRaw = isUserA ? row.chat_theme_a : row.chat_theme_b;

      const parsedTimerStart = parseNullableTimestampMs(row.timer_started_at);
      const parsedExpires = parseNullableTimestampMs(row.expires_at);
      const parsedEndedAt = parseNullableTimestampMs(row.ended_at);
      const parsedClearedByA = parseNullableTimestampMs(row.cleared_by_a_at);
      const parsedClearedByB = parseNullableTimestampMs(row.cleared_by_b_at);

      // PF-02: Skip redundant syncMatchBlockStates RPC on timer/theme-only match updates;
      // still sync immediately when match status, ended state, or peer deletion changes
      const existingMatch = matchesRef.current.find((m) => m.id === row.id);
      const statusChanged =
        row.status !== undefined &&
        row.status !== null &&
        String(row.status) !== String(existingMatch?.status ?? '');
      const nextEndedBy =
        row.ended_by !== undefined
          ? row.ended_by
            ? String(row.ended_by)
            : null
          : (existingMatch?.endedBy ?? null);
      const endedByChanged = nextEndedBy !== (existingMatch?.endedBy ?? null);
      const endedAtChanged =
        parsedEndedAt !== undefined && parsedEndedAt !== (existingMatch?.endedAt ?? null);
      const peerDeleted = isUserA ? Boolean(row.deleted_by_b_at) : Boolean(row.deleted_by_a_at);

      if (!existingMatch || statusChanged || endedByChanged || endedAtChanged || peerDeleted) {
        void syncMatchBlockStatesRef.current();
      }
      if (!existingMatch) {
        void handleRefreshMatchesListRef.current({ force: true });
      }

      setMatches((prev) =>
        prev.map((m) => {
          if (m.id !== row.id) return m;
          const mergedTimer = mergeMatchTimerFields(m, {
            status: row.status !== undefined && row.status !== null ? String(row.status) : undefined,
            endedAt: parsedEndedAt,
            timerStartedAt: parsedTimerStart,
            expiresAt: parsedExpires,
            extendedOnce: typeof row.extended_once === 'boolean' ? row.extended_once : undefined,
            extensionRequestedBy:
              row.extension_requested_by !== undefined ? row.extension_requested_by : undefined,
          });
          const mergedLifecycle = mergeMatchLifecycleFields(m, {
            status: row.status !== undefined && row.status !== null ? String(row.status) : undefined,
            expiresAt: parsedExpires,
            userAId: row.user_a ?? m.userAId,
            userBId: row.user_b ?? m.userBId,
            endedBy:
              row.ended_by !== undefined
                ? row.ended_by
                  ? String(row.ended_by)
                  : null
                : undefined,
            endedAt: parsedEndedAt,
            clearedByAAt: parsedClearedByA,
            clearedByBAt: parsedClearedByB,
          });
          const myClearedAtChanged = isUserA
            ? mergedLifecycle.clearedByAAt !== (m.clearedByAAt ?? null)
            : mergedLifecycle.clearedByBAt !== (m.clearedByBAt ?? null);
          return {
            ...m,
            isCurrentUserA: isUserA,
            status: mergedTimer.status ?? m.status,
            timerStartedAt: mergedTimer.timerStartedAt,
            expiresAt: mergedTimer.expiresAt ?? null,
            extendedOnce: mergedTimer.extendedOnce,
            extensionRequestedBy: mergedTimer.extensionRequestedBy,
            userAId: mergedLifecycle.userAId,
            userBId: mergedLifecycle.userBId,
            endedBy: mergedLifecycle.endedBy,
            endedAt: mergedLifecycle.endedAt,
            clearedByAAt: mergedLifecycle.clearedByAAt,
            clearedByBAt: mergedLifecycle.clearedByBAt,
            ...(myClearedAtChanged ? { unreadCount: 0 } : {}),
            ...(myThemeRaw !== undefined
              ? { chatTheme: normalizeChatThemeKey(myThemeRaw) }
              : {}),
            ...(row.chat_theme_a !== undefined
              ? { chatThemeA: normalizeChatThemeKey(row.chat_theme_a) }
              : {}),
            ...(row.chat_theme_b !== undefined
              ? { chatThemeB: normalizeChatThemeKey(row.chat_theme_b) }
              : {}),
          };
        })
      );
    };

    channel.on(
      'postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'matches',
        filter: `user_a=eq.${currentUid}`,
      },
      handleRealtimeMatchUpdate
    );

    channel.on(
      'postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'matches',
        filter: `user_b=eq.${currentUid}`,
      },
      handleRealtimeMatchUpdate
    );

    channel.on(
      'postgres_changes',
      { event: 'DELETE', schema: 'public', table: 'matches' },
      (payload) => {
        const row = payload.old as { id?: string } | undefined;
        if (!row?.id) return;
        if (activeMatchIdRef.current === row.id) {
          setMatches((prev) =>
            prev.map((m) => (m.id === row.id ? { ...m, status: 'expired' } : m))
          );
          return;
        }
        setMatches((prev) => prev.filter((m) => m.id !== row.id));
      }
    );

    // Global Realtime Block / Unblock lock on both devices (`public.user_blocks` INSERT & DELETE)
    const handleUserBlocksRealtimeEvent = (
      eventType: 'INSERT' | 'DELETE',
      payload: { new?: unknown; old?: unknown }
    ) => {
      const resolved = resolveUserBlockRealtimeEvent({
        eventType,
        currentUserId: currentUid,
        newRow: payload.new as UserBlockRealtimeRecord | undefined,
        oldRow: payload.old as UserBlockRealtimeRecord | undefined,
      });
      if (!resolved.relevant) return;

      if (eventType === 'INSERT') {
        if (resolved.peerId) {
          const peerId = resolved.peerId;
          evictCachedPublicProfile(peerId);
          if (!blockedPeerIdsRef.current.includes(peerId)) {
            blockedPeerIdsRef.current = [...blockedPeerIdsRef.current, peerId];
          }
          setProfiles((prev) => prev.filter((p) => p.id !== peerId));
          setSkippedHistory((prev) => removeProfileFromUndoStack(prev, peerId));
          setPassedIds((prev) => removeIdFromUndoIds(prev, peerId));
          setNotifications((prev) => filterNotificationsExcludingBlocked(prev, [peerId]));
          setMatches((prev) =>
            prev.map((m) => {
              if (m.profileId !== peerId) return m;
              if (resolved.direction === 'blocked_by_other') {
                return { ...m, blockedByOther: true };
              }
              if (resolved.direction === 'blocked_by_me') {
                return { ...m, blockedByMe: true };
              }
              return m;
            })
          );
        }
        void Promise.all([
          syncMatchBlockStatesRef.current(),
          syncBlockedUsersFromServerRef.current(currentUid),
        ]);
        return;
      }

      // eventType === 'DELETE' (unblock on either device)
      if (resolved.peerId) {
        const peerId = resolved.peerId;
        setMatches((prev) =>
          prev.map((m) => {
            if (m.profileId !== peerId) return m;
            if (resolved.direction === 'blocked_by_other') {
              return { ...m, blockedByOther: false };
            }
            if (resolved.direction === 'blocked_by_me') {
              return { ...m, blockedByMe: false };
            }
            return m;
          })
        );
      }

      void Promise.all([
        syncMatchBlockStatesRef.current(),
        syncBlockedUsersFromServerRef.current(currentUid),
      ]).then(() => {
        if (isVisibleRef.current) {
          void refreshNearbyProfiles({ force: true, syncOwnFirst: false });
        }
      });
    };

    channel.on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'user_blocks',
        filter: `blocker_id=eq.${currentUid}`,
      },
      (payload) => handleUserBlocksRealtimeEvent('INSERT', payload)
    );

    channel.on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'user_blocks',
        filter: `blocked_id=eq.${currentUid}`,
      },
      (payload) => handleUserBlocksRealtimeEvent('INSERT', payload)
    );

    // Keep DELETE unfiltered: `user_blocks` uses REPLICA IDENTITY DEFAULT (only carries `id`)
    channel.on(
      'postgres_changes',
      { event: 'DELETE', schema: 'public', table: 'user_blocks' },
      (payload) => handleUserBlocksRealtimeEvent('DELETE', payload)
    );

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
        if (!isInAppNotificationVisible(raw)) return;
        const actorId = raw.actor_id ? String(raw.actor_id).trim() : '';
        if (
          actorId &&
          (blockedIdsRef.current.includes(actorId) || blockedPeerIdsRef.current.includes(actorId))
        ) {
          return;
        }

        void enrichSingleNotificationRow(raw).then((enriched) => {
          if (
            enriched.actorId &&
            (blockedIdsRef.current.includes(enriched.actorId) ||
              blockedPeerIdsRef.current.includes(enriched.actorId))
          ) {
            return;
          }
          setNotifications((prev) => dedupeAndPrependNotification(prev, enriched));

          const category =
            enriched.type === 'message'
              ? 'message'
              : enriched.type === 'countdown_warning'
                ? 'countdown'
                : 'match';

          const isViewingSameChat =
            enriched.type === 'message' &&
            activeTabRef.current === 'chat' &&
            Boolean(enriched.referenceId) &&
            activeMatchIdRef.current === enriched.referenceId &&
            (typeof document === 'undefined' || document.visibilityState === 'visible');

          if (!isViewingSameChat) {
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
          }

          if (enriched.type === 'match') {
            void handleRefreshMatchesListRef.current({ force: true });
          }
        });
      }
    );

    channel.subscribe((status, err) => {
      if (cancelled) return;
      const connected = isChatRealtimeSubscribedStatus(status);
      const wasConnected = isChatRealtimeConnectedRef.current;
      isChatRealtimeConnectedRef.current = connected;
      setIsChatRealtimeConnected(connected);

      if (connected) {
        if (!wasConnected && hasChatRealtimeSubscribedOnceRef.current) {
          void handleRefreshMatchesListRef.current();
          void handleRefreshNotificationsListRef.current();
        }
        hasChatRealtimeSubscribedOnceRef.current = true;
      }

      scheduleRealtimeRecovery(status, () => cancelled, mainChannelName, err);
    });
    })();

    return () => {
      cancelled = true;
      isChatRealtimeConnectedRef.current = false;
      setIsChatRealtimeConnected(false);
      if (channel) {
        void supabase.removeChannel(channel);
      }
    };
  }, [
    isAuthenticated,
    authGateReady,
    authSession?.userId,
    accountGateState,
    realtimeReconnectKey,
    refreshNearbyProfiles,
    presentInAppNotification,
    showToast,
    scheduleRealtimeRecovery,
  ]);

  // 5b. Scoped Server-Filtered Inbox Messages Realtime Subscription (`match_id=in.(...)`)
  // Prioritizes the 50 most recently active matches, uses a unique monotonic topic per
  // subscription to avoid async teardown collisions, and runs a debounced catch-up refresh
  // upon SUBSCRIBED after a mid-session filter change so a peer's first message is never missed.
  const inboxMessagesRealtimeFilter = useMemo(
    () =>
      buildInboxMessagesMatchIdsFilter(
        matches
          .filter((m) => m.status !== 'expired' && !isMatchChatEnded(m))
          .map((m) => {
            const lastMsgAt =
              m.messages.length > 0 ? m.messages[m.messages.length - 1]?.createdAt : undefined;
            const lastActivityAt = Math.max(
              typeof lastMsgAt === 'number' && Number.isFinite(lastMsgAt) ? lastMsgAt : 0,
              Number.isFinite(m.createdAt) ? m.createdAt : 0
            );
            return { id: m.id, lastActivityAt };
          })
      ),
    [matches]
  );

  useEffect(() => {
    if (!isAuthenticated || !authGateReady || !authSession?.userId || accountGateState !== 'ACTIVE') {
      prevInboxMessagesFilterRef.current = undefined;
      return;
    }
    if (!inboxMessagesRealtimeFilter) {
      // Mark that auth booted with 0 active matches so the first mid-session match triggers catch-up
      prevInboxMessagesFilterRef.current = null;
      return;
    }
    const currentUid = toSupabaseUuid(authSession.userId);
    if (!currentUid) return;

    const prevFilter = prevInboxMessagesFilterRef.current;
    const filterChangedMidSession =
      prevFilter !== undefined && prevFilter !== inboxMessagesRealtimeFilter;
    prevInboxMessagesFilterRef.current = inboxMessagesRealtimeFilter;

    let cancelled = false;
    let didRunCatchupForChannel = false;
    let inboxChannel: ReturnType<typeof supabase.channel> | null = null;
    const channelSeq = (inboxChannelSeqRef.current += 1);
    const inboxChannelName = `kar-inbox-messages-${realtimeReconnectKey}-${channelSeq}`;

    const handleInboxRealtimeMessageEvent = (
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
            reply_to_id?: string | null;
            created_at?: string;
            delivered_at?: string | null;
            is_read?: boolean | null;
            read_at?: string | null;
            edited_at?: string | null;
            is_deleted?: boolean | null;
            is_pinned?: boolean | null;
          }
        | undefined;
      if (!row?.id || !row.match_id) return;
      // Active chat room already has a dedicated `match_id=eq.${activeMatchId}` Realtime channel
      if (activeChatMessagesSubscribedMatchIdRef.current === row.match_id) return;

      const senderId = row.sender_id ? String(row.sender_id) : '';
      if (
        senderId &&
        senderId !== currentUid &&
        (blockedIdsRef.current.includes(senderId) || blockedPeerIdsRef.current.includes(senderId))
      ) {
        return;
      }

      const localMatch = matchesRef.current.find((m) => m.id === row.match_id);
      if (!localMatch) {
        if (eventType === 'INSERT') {
          void handleRefreshMatchesListRef.current();
        }
        return;
      }
      if (
        isMatchChatBlocked(localMatch) ||
        isMatchChatEnded(localMatch) ||
        (localMatch.profileId &&
          (blockedIdsRef.current.includes(localMatch.profileId) ||
            blockedPeerIdsRef.current.includes(localMatch.profileId)))
      ) {
        return;
      }

      const isDeleted = Boolean(row.is_deleted);
      const body = isDeleted ? '' : sanitizeDisplayUnicode(String(row.body ?? ''));
      const createdAt = row.created_at ? Date.parse(row.created_at) : Date.now();
      const safeCreatedAt = Number.isFinite(createdAt) ? createdAt : Date.now();
      const scamScan =
        !isDeleted && body ? detectScamOrOffPlatformContent(body) : { detected: false };

      const incoming: ChatMessage = {
        id: String(row.id),
        senderId,
        text: body,
        imageUrl: null,
        replyToId: row.reply_to_id ? String(row.reply_to_id) : null,
        createdAt: safeCreatedAt,
        deliveredAt:
          row.delivered_at ?? row.created_at ?? new Date(safeCreatedAt).toISOString(),
        isRead: Boolean(row.is_read || row.read_at),
        readAt: row.read_at ?? null,
        editedAt: row.edited_at ?? null,
        isDeleted,
        isPinned: isDeleted ? false : Boolean(row.is_pinned),
        scamWarningTriggered: scamScan.detected,
      };

      setMatches((prev) => {
        const target = prev.find((m) => m.id === row.match_id);
        if (
          !target ||
          isMatchChatBlocked(target) ||
          isMatchChatEnded(target) ||
          (target.profileId &&
            (blockedIdsRef.current.includes(target.profileId) ||
              blockedPeerIdsRef.current.includes(target.profileId)))
        ) {
          return prev;
        }
        const applied = applyRealtimeMessageToMatchesIfChanged(prev, row.match_id!, incoming);
        return applied.matches;
      });

      if (
        eventType === 'INSERT' &&
        row.sender_id &&
        row.sender_id !== currentUid &&
        activeTabRef.current === 'chat' &&
        activeMatchIdRef.current === row.match_id &&
        (typeof document === 'undefined' || document.visibilityState === 'visible')
      ) {
        markMatchIncomingMessagesReadRef.current(row.match_id);
      }
    };

    void (async () => {
      const { data: sessionData, error: sessionError } = await getCentralizedSession();
      if (cancelled || sessionError) return;
      const sessionUid = toSupabaseUuid(sessionData.session?.user?.id ?? '');
      if (!sessionUid) return;
      if (sessionData.session?.access_token && typeof supabase.realtime?.setAuth === 'function') {
        void supabase.realtime.setAuth(sessionData.session.access_token);
      }

      inboxChannel = supabase.channel(inboxChannelName);

      inboxChannel.on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'messages',
          filter: inboxMessagesRealtimeFilter,
        },
        (payload) => handleInboxRealtimeMessageEvent(payload, 'INSERT')
      );

      inboxChannel.on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'messages',
          filter: inboxMessagesRealtimeFilter,
        },
        (payload) => handleInboxRealtimeMessageEvent(payload, 'UPDATE')
      );

      inboxChannel.subscribe((status, err) => {
        if (cancelled) return;
        if (
          status === 'SUBSCRIBED' &&
          filterChangedMidSession &&
          !didRunCatchupForChannel
        ) {
          didRunCatchupForChannel = true;
          if (inboxCatchupTimerRef.current) {
            window.clearTimeout(inboxCatchupTimerRef.current);
          }
          inboxCatchupTimerRef.current = window.setTimeout(() => {
            inboxCatchupTimerRef.current = null;
            if (!cancelled) {
              void handleRefreshMatchesListRef.current();
            }
          }, 350);
        }
        scheduleRealtimeRecovery(status, () => cancelled, inboxChannelName, err);
      });
    })();

    return () => {
      cancelled = true;
      if (inboxCatchupTimerRef.current) {
        window.clearTimeout(inboxCatchupTimerRef.current);
        inboxCatchupTimerRef.current = null;
      }
      if (inboxChannel) {
        void supabase.removeChannel(inboxChannel);
      }
    };
  }, [
    isAuthenticated,
    authGateReady,
    authSession?.userId,
    accountGateState,
    realtimeReconnectKey,
    inboxMessagesRealtimeFilter,
    scheduleRealtimeRecovery,
  ]);

  const hasActiveTimedMatch = useMemo(
    () =>
      matches.some(
        (m) =>
          m.status !== 'expired' &&
          !isMatchChatEnded(m) &&
          !isMatchChatBlocked(m) &&
          Boolean(m.timerStartedAt) &&
          typeof m.expiresAt === 'number' &&
          Number.isFinite(m.expiresAt)
      ),
    [matches]
  );

  // 6. Background 1-Second Check for Ephemeral Chat Expiry & 5m / 1m Countdown Warnings
  // (Runs only when authenticated with an active timed match; updates root `now` only on phase/expiry boundaries or foreground resume.)
  useEffect(() => {
    if (!isAuthenticated || accountGateState !== 'ACTIVE' || !hasActiveTimedMatch) return;

    const runCountdownTick = (forceSyncNow: boolean) => {
      const tick = getServerNowMs();
      let shouldSyncNowState = forceSyncNow;

      for (const match of matchesRef.current) {
        // Don't warn on chats whose server timer hasn't started yet or already ended/blocked
        if (
          match.status === 'expired' ||
          isMatchChatEnded(match) ||
          isMatchChatBlocked(match) ||
          !match.timerStartedAt ||
          typeof match.expiresAt !== 'number' ||
          !Number.isFinite(match.expiresAt)
        ) {
          continue;
        }
        const remainingMs = match.expiresAt - tick;

        // Sync `now` immediately only when a match crosses a visible phase boundary (5m, 1m, or expiry)
        const phaseBoundary =
          remainingMs <= 0
            ? 'expired'
            : remainingMs <= 60_000
              ? '1m'
              : remainingMs <= 5 * 60_000
                ? '5m'
                : null;
        if (phaseBoundary) {
          const phaseKey = `${match.id}:${match.expiresAt}:${phaseBoundary}`;
          if (!firedTimerPhaseSyncKeysRef.current.has(phaseKey)) {
            firedTimerPhaseSyncKeysRef.current.add(phaseKey);
            shouldSyncNowState = true;
          }
        }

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
                    : `${match.displayName} ile sohbetinin bitmesine 2 dakika kaldı.`,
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

      if (shouldSyncNowState) {
        lastNowStateSyncAtRef.current = tick;
        setNow(tick);
      }

      setMatches((prev) => {
        const { matches: next, changed } = markExpiredMatchesInPlace(prev, tick);
        return changed ? next : prev;
      });
    };

    const interval = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      runCountdownTick(false);
    }, 1000);

    const handleVisibilityChange = () => {
      if (!document.hidden) {
        runCountdownTick(true);
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [isAuthenticated, accountGateState, hasActiveTimedMatch, presentInAppNotification]);

  const activeMatchedProfileIdsKey = matches
    .filter((m) => isMatchActiveForRadarExclusion(m, now))
    .map((m) => m.profileId)
    .sort()
    .join(',');

  const matchedProfileIds = useMemo(
    () => (activeMatchedProfileIdsKey ? activeMatchedProfileIdsKey.split(',') : []),
    [activeMatchedProfileIdsKey]
  );

  const discoveryQueue = useMemo(
    () =>
      getDiscoveryQueue(profiles, {
        user,
        isVisible,
        blindZones: [],
        distanceBand: 'area',
        radarScope,
        intentFilter,
        mockGpsDetected: false,
        passedIds,
        wavedIds,
        matchedProfileIds,
        blockedIds,
        mutedIds: mutedRadarIds,
      }),
    [
      profiles,
      user,
      isVisible,
      radarScope,
      intentFilter,
      passedIds,
      wavedIds,
      matchedProfileIds,
      blockedIds,
      mutedRadarIds,
    ]
  );

  const showMixedGenderFallbackHint = useMemo(() => {
    if (discoveryQueue.length === 0) return false;
    if (user.gender !== 'male' && user.gender !== 'female') return false;
    const preferredOpposite = user.gender === 'male' ? 'female' : 'male';
    return discoveryQueue.some((p) => p.gender && p.gender !== preferredOpposite);
  }, [discoveryQueue, user.gender]);

  const totalUnreadCount = useMemo(() => {
    const activeUid = authSession?.userId || user.id;
    return matches.reduce(
      (sum, match) => sum + resolveChatListUnreadCount(match, activeUid),
      0
    );
  }, [matches, authSession?.userId, user.id]);

  const unreadNotificationsCount = useMemo(
    () =>
      resolveEffectiveUnreadNotificationCount({
        notifications,
        notificationsHydrated,
        cachedUnreadCount: cachedUnreadNotificationsCount,
      }),
    [notifications, notificationsHydrated, cachedUnreadNotificationsCount]
  );

  // Persist sanitized minimal startup cache (karsilas_cache_v1) for instant next-visit first paint
  // PF-07: Debounced (~1.5s) and flushed synchronously on `pagehide`.
  useEffect(() => {
    if (!isAuthenticated || !authGateReady || !authSession?.userId || accountGateState !== 'ACTIVE') {
      cancelPendingStartupCache();
      return;
    }
    if (!user.onboardingCompleted) return;
    const uid = toSupabaseUuid(user.id || authSession.userId);
    if (!uid) return;
    const snapshot = buildStartupCacheSnapshot({
      userId: uid,
      user,
      isVisible,
      matches,
      unreadNotificationCount: unreadNotificationsCount,
      unreadMessageCount: totalUnreadCount,
      appConfig,
      clockOffsetMs: getServerClockOffsetMs(),
    });
    if (snapshot) {
      scheduleStartupCacheWrite(snapshot);
    }
  }, [
    isAuthenticated,
    authGateReady,
    authSession?.userId,
    accountGateState,
    user,
    isVisible,
    matches,
    unreadNotificationsCount,
    totalUnreadCount,
    appConfig,
    scheduleStartupCacheWrite,
    cancelPendingStartupCache,
  ]);

  const totalUnreadBadgeCount = useMemo(
    () =>
      isAuthenticated
        ? computeTotalUnreadBadgeCount(unreadNotificationsCount, totalUnreadCount)
        : 0,
    [isAuthenticated, unreadNotificationsCount, totalUnreadCount]
  );
  totalUnreadBadgeCountRef.current = totalUnreadBadgeCount;

  // Keep OS-level PWA icon badge strictly synced with live unread count & foreground resume
  useEffect(() => {
    void syncAppBadge(totalUnreadBadgeCount);
  }, [totalUnreadBadgeCount]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const handleVisibilityBadgeSync = () => {
      if (document.visibilityState === 'visible') {
        void syncAppBadge(totalUnreadBadgeCountRef.current);
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityBadgeSync);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityBadgeSync);
    };
  }, []);

  const allBlockedUserIds = useMemo(
    () => Array.from(new Set([...blockedIds, ...blockedPeerIdsRef.current])),
    [blockedIds, profiles]
  );

  const protectedUndoUserIds = useMemo(
    () =>
      Array.from(
        new Set([
          ...allBlockedUserIds,
          ...mutedRadarIds,
          ...mutedRequesterRecords.map((rec) => rec.id),
        ])
      ),
    [allBlockedUserIds, mutedRadarIds, mutedRequesterRecords]
  );

  const canRewindRadar = useMemo(
    () => canRewindFromUndoStack(skippedHistory, passedIds, protectedUndoUserIds),
    [skippedHistory, passedIds, protectedUndoUserIds]
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    // Register through the single unified popstate coordinator so programmatic back closes
    // and stacked sub-views/modals NEVER collide with or trigger unexpected tab jumps.
    return registerFallbackPopStateHandler(() => {
      try {
        const url = new URL(window.location.href, window.location.origin);
        const matchParam =
          url.searchParams.get('chat') ||
          url.searchParams.get('matchId') ||
          url.searchParams.get('match');
        if (matchParam) {
          applyAppDeepLink(window.location.href);
          return;
        }
      } catch {
        // ignore URL parse errors
      }
      if (activeMatchIdRef.current) {
        setActiveMatchId(null);
      }
    });
  }, [applyAppDeepLink]);

  // Handlers
  const handleAuthenticated = async (session: AuthSession) => {
    if (!canAccessProfileSetupWithSession(session)) {
      isSigningUpRef.current = false;
      pendingPhotoSetupRef.current = false;
      setPendingPhotoSetup(false);
      setAuthSession(null);
      if (session.email && session.email.trim()) {
        setIntroDone(true);
        setPendingEmailVerification({ email: session.email.trim().toLowerCase() });
      }
      return;
    }
    isSigningUpRef.current = false;
    setPendingEmailVerification(null);
    setPendingPhotoSetup(false);
    setAuthSession(session);
    await hydrateLiveUserData(session);
    if (!pendingDeepLinkRef.current) {
      setActiveTab('radar');
    }
    showToast(`Hoş geldin, ${session.nickname}!`);
  };

  const handleSignedUp = async (session: AuthSession) => {
    if (!canAccessProfileSetupWithSession(session)) {
      isSigningUpRef.current = false;
      pendingPhotoSetupRef.current = false;
      setPendingPhotoSetup(false);
      setAuthSession(null);
      if (session.email && session.email.trim()) {
        setIntroDone(true);
        setPendingEmailVerification({ email: session.email.trim().toLowerCase() });
      }
      return;
    }
    isVisibleRef.current = false;
    setIsVisible(false);
    savePersistedVisibility(false);
    setPendingEmailVerification(null);
    setAuthSession(session);
    pendingPhotoSetupRef.current = true;
    setPendingPhotoSetup(true);
    await hydrateLiveUserData(session);
  };

  const handleCompletePhotoSetup = async (
    updatedSession: AuthSession,
    uploadedCount: number
  ): Promise<{ ok: boolean; error?: string }> => {
    setAuthSession(updatedSession);
    if (!userRef.current.kvkkAcceptedAt || !userRef.current.explicitConsentAt) {
      const pendingVersion = readValidPendingOAuthConsents() ?? CURRENT_KVKK_VERSION;
      const consentRes = await recordUserConsentsRpc(pendingVersion);
      if (!consentRes.ok) {
        const errMsg = consentRes.error ?? 'Yasal onaylar kaydedilemedi. Lütfen tekrar dene.';
        showToast(errMsg);
        return { ok: false, error: errMsg };
      }
      clearPendingOAuthConsents();
    }

    let nextGateState = await hydrateLiveUserData(updatedSession);

    if (nextGateState !== 'ACTIVE' || !userRef.current.onboardingCompleted) {
      const retryUpsertRes = await ensureUserProfileUpsert({
        userId: updatedSession.userId,
        displayName: updatedSession.nickname,
        nickname: updatedSession.nickname,
        age: updatedSession.age,
        gender: updatedSession.gender,
        profession: updatedSession.profession,
        category: updatedSession.category ?? 'coffee',
        statusNote: updatedSession.statusNote ?? 'Şu an yakın çevrede sohbete açığım.',
        avatarUrl: updatedSession.avatarUrl ?? null,
        photos: updatedSession.photoUrls,
        radarScope: 'turkey',
        onboardingCompleted: true,
      });
      if (!retryUpsertRes.ok) {
        const errMsg =
          retryUpsertRes.error ?? 'Profil tamamlanamadı. Lütfen tekrar dene.';
        showToast(errMsg);
        return { ok: false, error: errMsg };
      }
      nextGateState = await hydrateLiveUserData(updatedSession);
    }

    if (nextGateState !== 'ACTIVE' || !userRef.current.onboardingCompleted) {
      const errMsg = 'Profil kurulumu doğrulanamadı. Lütfen tekrar dene.';
      showToast(errMsg);
      return { ok: false, error: errMsg };
    }

    isSigningUpRef.current = false;
    pendingPhotoSetupRef.current = false;
    setPendingPhotoSetup(false);
    accountGateStateRef.current = 'ACTIVE';
    radarScopeRef.current = 'turkey';
    setRadarScope('turkey');
    intentFilterRef.current = 'all';
    setIntentFilter('all');
    setActiveTab('radar');
    void refreshNearbyProfiles({
      force: true,
      syncOwnFirst: false,
      scopeOverride: 'turkey',
      categoryOverride: 'all',
    });
    showToast(
      uploadedCount > 0
        ? `Hoş geldin, ${updatedSession.nickname}! Profil fotoğrafların kaydedildi.`
        : `Hoş geldin, ${updatedSession.nickname}!`
    );
    return { ok: true };
  };

  const handleCompleteOnboarding = async (
    completedUser: CurrentUserProfile
  ): Promise<{ ok: boolean; error?: string }> => {
    let finalUser: CurrentUserProfile = completedUser;

    if (isAuthenticated) {
      const existingProfile = await fetchUserProfileFromSupabase(completedUser.id);
      const chosenPreset = findPresetAvatar(completedUser.selectedAvatarId);
      const initialBirthDate =
        !existingProfile?.birth_date && completedUser.birthDate
          ? completedUser.birthDate
          : undefined;
      const profileUpsertBase = {
        userId: completedUser.id,
        nickname: completedUser.firstName,
        birthDate: initialBirthDate,
        age: completedUser.age,
        gender: completedUser.gender,
        profession: completedUser.occupation,
        category:
          (typeof completedUser.intent === 'string' && completedUser.intent.trim()
            ? completedUser.intent
            : (existingProfile?.category?.trim() as IntentId | undefined) ||
              userRef.current.intent ||
              'coffee'),
        statusNote: completedUser.liveNote.slice(0, 90),
        avatarId: chosenPreset ? chosenPreset.id : null,
        avatarUrl: chosenPreset
          ? formatPresetAvatarValue(chosenPreset.id)
          : completedUser.photos?.[0]?.src,
        radarScope: 'turkey' as const,
      };

      const pendingConsentVersion = readValidPendingOAuthConsents();
      const missingDbConsents =
        !existingProfile?.kvkk_accepted_at || !existingProfile?.explicit_consent_at;
      const shouldRecordConsents =
        needsOnboardingConsent || Boolean(pendingConsentVersion) || missingDbConsents;

      // BL-01: Record and verify KVKK/explicit consents BEFORE setting `onboarding_completed = true`.
      // If no profile row exists yet, create it with `onboardingCompleted: false` first so the RPC can update it.
      let createdInitialRow = false;
      if (shouldRecordConsents && !existingProfile) {
        const preUpsertRes = await ensureUserProfileUpsert({
          ...profileUpsertBase,
          onboardingCompleted: false,
        });
        if (!preUpsertRes.ok) {
          const errMsg =
            preUpsertRes.error ?? 'Profil bilgilerin kaydedilemedi. Lütfen tekrar dene.';
          showToast(errMsg);
          return { ok: false, error: errMsg };
        }
        createdInitialRow = true;
      }

      if (shouldRecordConsents) {
        const versionToRecord = pendingConsentVersion ?? CURRENT_KVKK_VERSION;
        const consentRes = await recordUserConsentsRpc(versionToRecord);
        if (!consentRes.ok) {
          setNeedsOnboardingConsent(true);
          const errMsg =
            consentRes.error ?? 'Yasal onaylar kaydedilemedi. Lütfen tekrar dene.';
          showToast(errMsg);
          return { ok: false, error: errMsg };
        }
        clearPendingOAuthConsents();
        setNeedsOnboardingConsent(false);
        const recordedAt = new Date().toISOString();
        finalUser = {
          ...completedUser,
          kvkkVersion: versionToRecord,
          kvkkAcceptedAt: existingProfile?.kvkk_accepted_at ?? recordedAt,
          explicitConsentAt: existingProfile?.explicit_consent_at ?? recordedAt,
        };
      }

      const upsertRes = await ensureUserProfileUpsert({
        ...profileUpsertBase,
        birthDate: createdInitialRow ? undefined : initialBirthDate,
        onboardingCompleted: true,
      });

      if (!upsertRes.ok) {
        const errMsg =
          upsertRes.error ?? 'Profil bilgilerin kaydedilemedi. Lütfen tekrar dene.';
        showToast(errMsg);
        return { ok: false, error: errMsg };
      }

      if (finalUser.city || finalUser.district) {
        const cleanCity = normalizeTurkishCityName(finalUser.city) ?? null;
        const cleanDistrict = finalUser.district?.trim() || null;
        lastSyncedCityDistrictRef.current = `${cleanCity ?? ''}|${cleanDistrict ?? ''}`;
        savePersistedUserPrefs(finalUser.id, {
          city: cleanCity,
          district: cleanDistrict,
        });
        await updateMyCityDistrictRpc({ city: cleanCity, district: cleanDistrict });
      }
    }

    finalUser = { ...finalUser, onboardingCompleted: true };
    userRef.current = finalUser;
    setUser(finalUser);
    accountGateStateRef.current = 'ACTIVE';
    setAccountGateState('ACTIVE');
    radarScopeRef.current = 'turkey';
    setRadarScope('turkey');
    intentFilterRef.current = 'all';
    setIntentFilter('all');
    cacheUserNickname(finalUser.id, finalUser.firstName);

    if (isAuthenticated) {
      void refreshNearbyProfiles({
        force: true,
        syncOwnFirst: false,
        scopeOverride: 'turkey',
        categoryOverride: 'all',
      });
      trackEvent('signup_completed');
    }
    setActiveTab('radar');
    return { ok: true };
  };

  const handleActivateVisibility = async () => {
    if (visibilityToggleInFlightRef.current) return;
    if (
      !userRef.current.onboardingCompleted ||
      accountGateStateRef.current !== 'ACTIVE' ||
      pendingPhotoSetupRef.current
    ) {
      if (!userRef.current.onboardingCompleted && !pendingPhotoSetupRef.current) {
        isVisibleRef.current = false;
        setIsVisible(false);
        savePersistedVisibility(false);
        accountGateStateRef.current = 'ONBOARDING_REQUIRED';
        setAccountGateState('ONBOARDING_REQUIRED');
      }
      showToast('Konum paylaşımını açmak için önce profil kurulumunu tamamla.');
      return;
    }

    const handleVisibilityActivationFailure = async (visRes: {
      ok: boolean;
      error?: string;
      onboardingRequired?: boolean;
      rawResponse?: unknown;
    }) => {
      console.warn('[Karşılaş Radar] set_radar_visibility failed:', visRes);
      let onboardingIncomplete = Boolean(visRes.onboardingRequired);
      if (!onboardingIncomplete && userRef.current.id) {
        try {
          const freshProfile = await fetchUserProfileFromSupabase(userRef.current.id);
          if (freshProfile?.onboarding_completed === false) {
            onboardingIncomplete = true;
          }
        } catch {
          // Ignore secondary profile lookup error and fall back to RPC error toast
        }
      }
      if (onboardingIncomplete) {
        isVisibleRef.current = false;
        setIsVisible(false);
        savePersistedVisibility(false);
        setUser((prev) => {
          const next = { ...prev, onboardingCompleted: false };
          userRef.current = next;
          return next;
        });
        accountGateStateRef.current = 'ONBOARDING_REQUIRED';
        setAccountGateState('ONBOARDING_REQUIRED');
        showToast('Konum paylaşımını açmak için önce profil kurulumunu tamamla.');
        return;
      }
      showToast(visRes.error ?? 'Konum paylaşımı açılamadı. Lütfen tekrar dene.');
    };

    visibilityToggleInFlightRef.current = true;
    activatingVisibilityRef.current = true;
    setIsVisibilityToggling(true);
    clearToast();
    setLocationUnavailable(false);
    setIsRadarLoading(true);
    const isTurkey = radarScopeRef.current === 'turkey';
    if (!isTurkey) {
      setIsLocating(true);
    }
    try {
      if (isTurkey) {
        const visRes = await setRadarVisibilityRpc({ visible: true });
        if (!visRes.ok) {
          await handleVisibilityActivationFailure(visRes);
          return;
        }

        lastActivatedAtRef.current = Date.now();
        setLocationPermissionDenied(false);
        setLocationUnavailable(false);
        isVisibleRef.current = true;
        setIsVisible(true);
        savePersistedVisibility(true);

        await refreshNearbyProfiles({
          force: true,
          showLoading: true,
          syncOwnFirst: false,
          scopeOverride: 'turkey',
        });

        showToast('Konum paylaşımı açıldı · Profil kartları listeleniyor.');

        // Non-blocking background geolocation probe so Türkiye Geneli is never blocked by slow laptop GPS
        void requestCurrentGpsPosition().then((bgPos) => {
          if (
            !isVisibleRef.current ||
            !userRef.current.onboardingCompleted ||
            accountGateStateRef.current !== 'ACTIVE' ||
            !bgPos.ok ||
            !bgPos.coord
          ) {
            return;
          }
          liveCoordsRef.current = bgPos.coord;
          countCoordsRef.current = { lat: bgPos.coord.lat, lng: bgPos.coord.lng };
          setLiveCoords(bgPos.coord);
          setNearbyCountPermission('granted');
          void syncOwnOsmLocation(bgPos.coord);
          void pushUserLocationToServer(bgPos.coord, { force: true, silent: true });
        });
        return;
      }

      const posRes = await requestCurrentGpsPosition({ forceFresh: true });

      if (!posRes.ok && posRes.errorReason === 'permission_denied') {
        setLocationPermissionDenied(true);
        setLocationUnavailable(false);
        forceRadarOffFromServer();
        return;
      }

      const visRes = await setRadarVisibilityRpc({ visible: true });
      if (!visRes.ok) {
        await handleVisibilityActivationFailure(visRes);
        return;
      }

      lastActivatedAtRef.current = Date.now();
      setLocationPermissionDenied(false);
      isVisibleRef.current = true;
      setIsVisible(true);
      savePersistedVisibility(true);

      const cachedRealCoord: LiveGpsCoordinate | null = countCoordsRef.current
        ? {
            lat: countCoordsRef.current.lat,
            lng: countCoordsRef.current.lng,
            accuracy: liveCoordsRef.current.accuracy || 50,
            timestamp: Date.now(),
            source: 'gps',
          }
        : liveCoordsRef.current.source === 'gps'
          ? liveCoordsRef.current
          : null;

      const resolvedCoord = posRes.ok && posRes.coord ? posRes.coord : cachedRealCoord;
      if (resolvedCoord) {
        setLocationUnavailable(false);
        await syncGpsCoordinate(resolvedCoord, {
          fetchAfter: true,
          forceUpload: true,
          forceGeocode: true,
        });
        showToast('Konum paylaşımı açıldı · Profil kartları listeleniyor.');
      } else {
        setLocationUnavailable(true);
        setProfiles([]);
        showToast('Konum şu an alınamadı. Tekrar deneyebilir veya Türkiye geneline geçebilirsin.');
      }
    } finally {
      activatingVisibilityRef.current = false;
      visibilityToggleInFlightRef.current = false;
      setIsVisibilityToggling(false);
      setIsLocating(false);
      setIsRadarLoading(false);
    }
  };

  const handleDeactivateVisibility = async () => {
    if (visibilityToggleInFlightRef.current) return;
    visibilityToggleInFlightRef.current = true;
    setIsVisibilityToggling(true);
    clearToast();
    try {
      forceRadarOffFromServer();
      setPassedIds([]);
      setSkippedHistory([]);
      setWavedIds([]);
      if (isAuthenticated) {
        await setRadarVisibilityRpc({ visible: false });
      }
      showToast('Konum paylaşımı kapatıldı · Profil kartları gizlendi.');
    } finally {
      visibilityToggleInFlightRef.current = false;
      setIsVisibilityToggling(false);
    }
  };

  // Manual GPS Refresh from Top-Left District Pill (strictly gated on Radar ON)
  const handleRefreshLocation = async () => {
    if (isRefreshingLocation) return;
    if (!isVisibleRef.current) {
      showToast('Konumu yenilemek için önce radarı aç.');
      return;
    }

    setIsRefreshingLocation(true);
    showToast('Konum güncelleniyor...', 0);
    const startMs = Date.now();

    try {
      const posRes = await requestCurrentGpsPosition({ forceFresh: true });
      if (!posRes.ok || !posRes.coord) {
        if (posRes.errorReason === 'permission_denied') {
          setNearbyCountPermission('denied');
          setLocationPermissionDenied(true);
          forceRadarOffFromServer();
          void setRadarVisibilityRpc({ visible: false });
        }
        showToast('Konum güncellenemedi. Konum iznini kontrol et.', 3200);
        return;
      }

      await syncGpsCoordinate(posRes.coord, {
        fetchAfter: true,
        forceGeocode: true,
        forceUpload: true,
      });
      if (isVisibleRef.current) {
        showToast('Konum güncellendi', 2500);
      }
    } catch {
      showToast('Konum güncellenemedi. Konum iznini kontrol et.', 3200);
    } finally {
      const elapsed = Date.now() - startMs;
      if (elapsed < 350) {
        await new Promise((resolve) => window.setTimeout(resolve, 350 - elapsed));
      }
      setIsRefreshingLocation(false);
    }
  };

  const handleRefreshMatchesList = useCallback(
    async (options?: {
      force?: boolean;
      onFreshMatches?: (fresh: MatchThread[]) => void;
    }): Promise<void> => {
      const uid = toSupabaseUuid(userRef.current.id || authSession?.userId || '');
      if (isFetchingMatchesRef.current) {
        if (options?.onFreshMatches) {
          pendingMatchesRefreshCallbacksRef.current.push(options.onFreshMatches);
        }
        if (options?.force) {
          queuedForceMatchesRefreshRef.current = true;
        }
        return;
      }

      if (
        !shouldRunSilentChatRefresh({
          isAuthenticated,
          userId: uid,
          isHidden: false,
          isOnline: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
          isFetching: isFetchingMatchesRef.current,
        })
      ) {
        return;
      }

      isFetchingMatchesRef.current = true;
      let shouldTriggerQueuedRefresh = false;
      try {
        lastMatchesFetchedAtRef.current = Date.now();
        const freshMatches = await fetchActiveMatchesFromSupabase(uid!);
        if (freshMatches && activeAuthUidRef.current === uid) {
          lastMatchesFetchedAtRef.current = Date.now();
          const openId =
            activeTabRef.current === 'chat' &&
            typeof document !== 'undefined' &&
            !document.hidden
              ? activeMatchIdRef.current
              : null;
          const prevMatches = matchesRef.current;
          const nextMatches = mergeMatchesPreservingMessagesIfChanged(prevMatches, freshMatches);
          setMatches((prev) => mergeMatchesPreservingMessagesIfChanged(prev, freshMatches));
          if (nextMatches !== prevMatches && openId) {
            const openMatch = nextMatches.find((m) => m.id === openId);
            if (openMatch && resolveChatListUnreadCount(openMatch, uid!) > 0) {
              markMatchIncomingMessagesReadRef.current(openId);
            }
          }
          options?.onFreshMatches?.(freshMatches);
          if (!queuedForceMatchesRefreshRef.current && pendingMatchesRefreshCallbacksRef.current.length > 0) {
            const queuedCallbacks = pendingMatchesRefreshCallbacksRef.current.splice(0);
            for (const cb of queuedCallbacks) {
              cb(freshMatches);
            }
          }
        }
      } finally {
        shouldTriggerQueuedRefresh = queuedForceMatchesRefreshRef.current;
        queuedForceMatchesRefreshRef.current = false;
        if (!shouldTriggerQueuedRefresh && pendingMatchesRefreshCallbacksRef.current.length > 0) {
          pendingMatchesRefreshCallbacksRef.current = [];
        }
        isFetchingMatchesRef.current = false;
      }

      if (shouldTriggerQueuedRefresh) {
        void handleRefreshMatchesListRef.current({ force: false });
      }
    },
    [authSession?.userId, isAuthenticated]
  );

  handleRefreshMatchesListRef.current = handleRefreshMatchesList;

  // 15000ms polling fallback ONLY when authenticated, page is visible, and Realtime is disconnected.
  // No interval timer is allocated while Supabase Realtime is connected; cleaned up on reconnect/unmount.
  useEffect(() => {
    if (
      !isAuthenticated ||
      accountGateState !== 'ACTIVE' ||
      !authSession?.userId ||
      isChatRealtimeConnected
    ) {
      return;
    }
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    const intervalId = window.setInterval(() => {
      if (accountGateStateRef.current !== 'ACTIVE') return;
      const uid = toSupabaseUuid(userRef.current.id || authSession?.userId || '');
      if (
        !shouldRunChatPollingFallback({
          isAuthenticated: true,
          userId: uid,
          isHidden: document.hidden,
          isOnline: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
          isRealtimeConnected: isChatRealtimeConnectedRef.current,
          isFetching: isFetchingMatchesRef.current,
        })
      ) {
        return;
      }
      void handleRefreshMatchesListRef.current();
    }, computeJitteredIntervalMs(CHAT_REALTIME_FALLBACK_POLL_MS));

    return () => {
      window.clearInterval(intervalId);
    };
  }, [isAuthenticated, accountGateState, authSession?.userId, isChatRealtimeConnected]);

  const handleRefreshNotificationsList = useCallback(async () => {
    if (!isAuthenticated) return;
    const uid = toSupabaseUuid(userRef.current.id || authSession?.userId || '');
    if (!uid) return;
    const reqSeq = ++notificationsFetchSeqRef.current;
    const excluded = [...blockedIdsRef.current, ...blockedPeerIdsRef.current];
    const freshNotifs = await fetchNotificationsFromSupabase(uid, excluded);
    if (notificationsFetchSeqRef.current !== reqSeq || activeAuthUidRef.current !== uid) {
      return;
    }
    if (freshNotifs) {
      const filtered = filterNotificationsExcludingBlocked(freshNotifs, excluded);
      const nextUnread = computeUnreadNotificationCount(filtered);
      setNotificationsHydrated(true);
      setCachedUnreadNotificationsCount(nextUnread);
      setNotifications(filtered);
      const chatUnread = matchesRef.current.reduce(
        (sum, match) => sum + resolveChatListUnreadCount(match, uid),
        0
      );
      void syncAppBadge(computeTotalUnreadBadgeCount(nextUnread, chatUnread));
    }
  }, [authSession?.userId, isAuthenticated]);

  handleRefreshNotificationsListRef.current = handleRefreshNotificationsList;

  const handleRefreshRadar = async () => {
    if (!isAuthenticated || isRefreshingRadar || !isVisibleRef.current) return;
    setIsRefreshingRadar(true);
    const startMs = Date.now();

    const syncAuxiliaryData = async () => {
      const uid = toSupabaseUuid(userRef.current.id || authSession?.userId || '');
      if (!uid) return;
      lastMatchesFetchedAtRef.current = Date.now();
      const [freshMatches, freshNotifs] = await Promise.all([
        fetchActiveMatchesFromSupabase(uid),
        fetchNotificationsFromSupabase(uid),
      ]);
      if (freshMatches) {
        lastMatchesFetchedAtRef.current = Date.now();
        setMatches((prev) => mergeMatchesPreservingMessages(prev, freshMatches));
      }
      if (freshNotifs) {
        const excluded = [...blockedIdsRef.current, ...blockedPeerIdsRef.current];
        const filteredNotifs = filterNotificationsExcludingBlocked(freshNotifs, excluded);
        setNotificationsHydrated(true);
        setCachedUnreadNotificationsCount(computeUnreadNotificationCount(filteredNotifs));
        setNotifications(filteredNotifs);
      }
    };

    try {
      if (radarScopeRef.current === 'turkey') {
        await Promise.all([
          refreshNearbyProfiles({
            force: true,
            syncOwnFirst: false,
            scopeOverride: 'turkey',
          }),
          syncAuxiliaryData(),
        ]);
        return;
      }

      const posRes = await requestCurrentGpsPosition({ forceFresh: true });
      if (!posRes.ok && posRes.errorReason === 'permission_denied') {
        setLocationPermissionDenied(true);
        forceRadarOffFromServer();
        void setRadarVisibilityRpc({ visible: false });
        return;
      }

      const cachedRealCoord: LiveGpsCoordinate | null = countCoordsRef.current
        ? {
            lat: countCoordsRef.current.lat,
            lng: countCoordsRef.current.lng,
            accuracy: liveCoordsRef.current.accuracy || 50,
            timestamp: Date.now(),
            source: 'gps',
          }
        : liveCoordsRef.current.source === 'gps'
          ? liveCoordsRef.current
          : null;

      const nextCoord = posRes.ok && posRes.coord ? posRes.coord : cachedRealCoord;
      if (!nextCoord) {
        setLocationUnavailable(true);
        await syncAuxiliaryData();
        return;
      }

      setLocationUnavailable(false);
      await Promise.all([
        syncGpsCoordinate(nextCoord, { fetchAfter: true, forceUpload: true }),
        syncAuxiliaryData(),
      ]);
    } finally {
      const elapsed = Date.now() - startMs;
      if (elapsed < 600) {
        await new Promise((resolve) => window.setTimeout(resolve, 600 - elapsed));
      }
      setIsRefreshingRadar(false);
    }
  };

  const handleRetryLocationPermission = () => {
    setLocationPermissionDenied(false);
    setLocationUnavailable(false);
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
    liveCoordsRef.current = posRes.coord;
    setLiveCoords(posRes.coord);
    setNearbyCountPermission('granted');
    setLocationPermissionDenied(false);
    setLocationUnavailable(false);
    await syncOwnOsmLocation(posRes.coord);
  };

  const handlePass = async (profileId: string) => {
    const currentUid = userRef.current.id || authSession?.userId || '';
    if (!profileId || isSelfInteraction(currentUid, profileId)) return;
    const lockKey = `pass:${profileId}`;
    if (!mutationLockRef.current.acquire(lockKey)) return;

    const target = profiles.find((p) => p.id === profileId);

    try {
      // RADAR-01: Invalidate any older in-flight fetch and immediately remove passed card from state
      radarFetchSeqRef.current += 1;
      if (target) {
        setSkippedHistory((prev) => pushSkippedProfile(prev, target));
      }
      setPassedIds((prev) => (prev.includes(profileId) ? prev : [...prev, profileId]));
      setProfiles((prev) => prev.filter((p) => p.id !== profileId));
      if (isAuthenticated) {
        const skipRes = await withTimeout(
          skipRadarProfileInSupabase({
            currentUserId: currentUid,
            targetId: profileId,
          }),
          MUTATION_RPC_TIMEOUT_MS,
          'skip_radar_profile'
        );
        if (!skipRes.ok) {
          setPassedIds((prev) => removeIdFromUndoIds(prev, profileId));
          setSkippedHistory((prev) => removeProfileFromUndoStack(prev, profileId));
          if (target) {
            setProfiles((prev) => promoteRestoredProfileToTop(prev, target));
          }
          showToast(
            skipRes.error ?? 'Profil geçilemedi. Bağlantını kontrol edip tekrar dene.',
            3800,
            'warning'
          );
        }
      }
    } catch {
      setPassedIds((prev) => removeIdFromUndoIds(prev, profileId));
      setSkippedHistory((prev) => removeProfileFromUndoStack(prev, profileId));
      if (target) {
        setProfiles((prev) => promoteRestoredProfileToTop(prev, target));
      }
      showToast('Bağlantı zaman aşımına uğradı. Lütfen tekrar dene.', 3800, 'warning');
    } finally {
      mutationLockRef.current.release(lockKey);
    }
  };

  const handleRewindLastPass = async (specificProfileId?: string) => {
    const lockKey = 'rewind-last-pass';
    if (!mutationLockRef.current.acquire(lockKey)) return;

    const prevSkippedHistory = skippedHistory;
    const prevPassedIds = passedIds;
    const prevProfiles = profiles;

    try {
      const { targetId, restored, nextStack, nextPassedIds } = popEligibleSkippedProfile(
        prevSkippedHistory,
        prevPassedIds,
        protectedUndoUserIds,
        specificProfileId
      );
      if (!targetId) {
        return;
      }

      setSkippedHistory(nextStack);
      setPassedIds(nextPassedIds);
      if (restored) {
        setProfiles((prev) => promoteRestoredProfileToTop(prev, restored));
      }

      const uid = userRef.current.id || authSession?.userId;
      if (isAuthenticated && uid) {
        try {
          const res = await withTimeout(
            undoLastPassInSupabase(uid, targetId),
            MUTATION_RPC_TIMEOUT_MS,
            'undo_last_pass'
          );
          if (!res.ok) {
            setSkippedHistory(prevSkippedHistory);
            setPassedIds(prevPassedIds);
            setProfiles(prevProfiles);
            showToast(
              res.error ?? 'Geri alma işlemi kaydedilemedi. Lütfen tekrar dene.',
              3800,
              'warning'
            );
          }
        } catch {
          setSkippedHistory(prevSkippedHistory);
          setPassedIds(prevPassedIds);
          setProfiles(prevProfiles);
          showToast('Bağlantı zaman aşımına uğradı. Lütfen tekrar dene.', 3800, 'warning');
        }
      }
    } finally {
      mutationLockRef.current.release(lockKey);
    }
  };

  const handleWave = async (profileId: string) => {
    const currentUid = userRef.current.id || authSession?.userId || '';
    if (!profileId || isSelfInteraction(currentUid, profileId)) {
      if (isSelfInteraction(currentUid, profileId)) {
        showToast(SELF_INTERACTION_ERROR_MESSAGE, 3600, 'warning');
      }
      return;
    }

    const target = profiles.find((p) => p.id === profileId);

    if (!isAuthenticated) {
      radarFetchSeqRef.current += 1;
      setWavedIds((prev) => (prev.includes(profileId) ? prev : [...prev, profileId]));
      setProfiles((prev) => prev.filter((p) => p.id !== profileId));
      return;
    }

    if (!hasRealProfilePhoto(userRef.current)) {
      setPhotoRequiredPromptOpen(true);
      return;
    }

    const lockKey = `wave:${profileId}`;
    if (!mutationLockRef.current.acquire(lockKey)) return;

    // RADAR-01: Invalidate any older in-flight fetch and immediately remove requested card from state
    radarFetchSeqRef.current += 1;
    setWavedIds((prev) => (prev.includes(profileId) ? prev : [...prev, profileId]));
    setProfiles((prev) => prev.filter((p) => p.id !== profileId));

    try {
      // Use hardened `send_meetup_request` RPC so rejected/muted senders are strictly enforced
      // server-side; DB triggers handle notifications & push (NEVER call `/api/send-push` on failure).
      const res = await withTimeout(
        sendMeetupRequestRpc(profileId),
        MUTATION_RPC_TIMEOUT_MS,
        'send_meetup_request'
      );
      if (!res.ok || res.limitReached || res.rejectedByTarget) {
        setWavedIds((prev) => prev.filter((id) => id !== profileId));
        if (target) {
          setProfiles((prev) => promoteRestoredProfileToTop(prev, target));
        }
        const trimmedServerErr = res.error?.trim();
        if (isPhotoRequiredMeetupError(trimmedServerErr)) {
          setPhotoRequiredPromptOpen(true);
          return;
        }
        showToast(
          trimmedServerErr ||
            (res.rejectedByTarget
              ? DEFAULT_MEETUP_REQUEST_REJECTED_MESSAGE
              : res.limitReached
                ? 'Günlük tanışma isteği limitine ulaştın. Yarın tekrar deneyebilirsin.'
                : 'Tanışma isteği gönderilemedi. Lütfen tekrar dene.'),
          4800,
          'warning'
        );
        return;
      }

      if (!res.alreadySent) {
        trackEvent('first_request_sent');
      }

      if (res.matched) {
        trackEvent('first_match');
        try {
          if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            navigator.vibrate([40, 30, 60]);
          }
        } catch {
          // ignore browser vibration restriction errors
        }

        const freshMatches = await withTimeout(
          fetchActiveMatchesFromSupabase(user.id),
          MUTATION_RPC_TIMEOUT_MS,
          'wave_fetch_matches'
        ).catch(() => null);
        if (freshMatches) {
          setMatches((prev) => mergeMatchesPreservingMessages(prev, freshMatches));
          const created =
            freshMatches.find((m) => m.id === res.matchId || m.profileId === profileId) ?? null;
          if (created) {
            setCelebrationMatch(created);
          }
        }
        return;
      }

      if (res.alreadySent) {
        showToast('Bu kullanıcıya zaten tanışma isteği göndermişsin.');
        return;
      }

      showToast('Tanışalım isteğin iletildi. Karşılıklı onay olduğunda sohbet açılacak.');
    } catch {
      setWavedIds((prev) => prev.filter((id) => id !== profileId));
      if (target) {
        setProfiles((prev) => promoteRestoredProfileToTop(prev, target));
      }
      showToast('Bağlantı zaman aşımına uğradı. Lütfen tekrar dene.', 4200, 'warning');
    } finally {
      mutationLockRef.current.release(lockKey);
    }
  };

  const handleAcceptMeetupRequest = async (notification: AppNotification) => {
    if (!isAuthenticated || !user.id) return;
    const lockKey = `notif-action:${notification.id}`;
    if (!mutationLockRef.current.acquire(lockKey)) return;

    try {
      const requesterId = notification.actorId;
      if (!requesterId || isSelfInteraction(user.id, requesterId)) {
        showToast(
          isSelfInteraction(user.id, requesterId)
            ? SELF_INTERACTION_ERROR_MESSAGE
            : 'İstek kabul edilemedi.',
          4200,
          'warning'
        );
        return;
      }

      const acceptRes = await withTimeout(
        acceptMeetupRequestRpc(requesterId, notification.id),
        MUTATION_RPC_TIMEOUT_MS,
        'accept_meetup_request'
      );
      if (!acceptRes.ok || !acceptRes.matchId) {
        showToast(acceptRes.error || 'İstek kabul edilemedi.', 4200, 'warning');
        return;
      }

      trackEvent('first_match');
      const matchId = acceptRes.matchId;

      const nextAcceptedPreview = notificationsRef.current.map((item) =>
        item.id === notification.id
          ? {
              ...item,
              status: 'accepted' as const,
              isRead: true,
              referenceId: matchId,
            }
          : item
      );
      setNotificationsHydrated(true);
      setCachedUnreadNotificationsCount(computeUnreadNotificationCount(nextAcceptedPreview));
      setNotifications((prev) =>
        prev.map((item) =>
          item.id === notification.id
            ? {
                ...item,
                status: 'accepted',
                isRead: true,
                referenceId: matchId,
              }
            : item
        )
      );

      // In-app match notification and Web Push are created/queued server-side atomically
      // by `accept_meetup_request` and DB trigger `trg_queue_new_match_notification`.

      const [freshMatches, freshNotifications] = await withTimeout(
        Promise.all([
          fetchActiveMatchesFromSupabase(user.id),
          fetchNotificationsFromSupabase(user.id),
        ]),
        MUTATION_RPC_TIMEOUT_MS,
        'accept_post_refresh'
      ).catch(() => [null, null] as const);

      if (freshNotifications) {
        const filteredNotifs = filterNotificationsExcludingBlocked(
          freshNotifications,
          blockedPeerIdsRef.current
        );
        setNotificationsHydrated(true);
        setCachedUnreadNotificationsCount(computeUnreadNotificationCount(filteredNotifs));
        setNotifications(filteredNotifs);
      }

      const matchedProfile = profiles.find((p) => p.id === requesterId);
      const fallbackAvatar =
        notification.actorAvatarUrl ??
        matchedProfile?.photos?.[0]?.src ??
        getDefaultAvatarForGender(notification.actorGender ?? matchedProfile?.gender).src;
      const fallbackName =
        notification.actorName?.trim() ||
        matchedProfile?.firstName?.trim() ||
        'Kullanıcı';

      const matchSeed = {
        matchId,
        profileId: requesterId,
        displayName: fallbackName,
        avatarSrc: fallbackAvatar,
        peerGender: notification.actorGender ?? matchedProfile?.gender,
        peerAvatarId: notification.actorAvatarId ?? matchedProfile?.avatarId ?? null,
        intent: matchedProfile?.intent ?? 'coffee',
        quotedLiveNote: matchedProfile?.liveNote ?? '',
      };

      const targetFromFresh = freshMatches?.find((m) => m.id === matchId) ?? null;

      setMatches((prev) => {
        const merged = freshMatches ? mergeMatchesPreservingMessages(prev, freshMatches) : prev;
        return ensureAcceptedMatchInList(merged, matchSeed);
      });

      markMatchIdAutoOpened(matchId);
      setExpiredPurgedMatchName(null);
      setActiveTab('chat');
      setActiveMatchId(matchId);

      if (typeof window !== 'undefined') {
        try {
          // Keep base history entry at /?tab=chat so ChatScreen's pushed entry pops back cleanly
          const baseListUrl = buildChatListRouteUrl(window.location.href);
          window.history.replaceState(window.history.state, '', baseListUrl);
        } catch {
          // ignore history sync errors
        }
      }

      const resolvedName = targetFromFresh?.displayName || fallbackName;
      showToast(
        resolvedName && resolvedName !== 'Kullanıcı'
          ? `${resolvedName} ile eşleştin ✨ Sohbet açıldı.`
          : 'Tanışma isteği kabul edildi ✨ Sohbet açıldı.'
      );
    } catch {
      showToast('Bağlantı zaman aşımına uğradı. Lütfen tekrar dene.', 4200, 'warning');
    } finally {
      mutationLockRef.current.release(lockKey);
    }
  };

  const handleRejectMeetupRequest = async (notification: AppNotification) => {
    const lockKey = `notif-action:${notification.id}`;
    if (!mutationLockRef.current.acquire(lockKey)) return;
    const prevStatus = notification.status;
    const prevIsRead = notification.isRead;
    try {
      const nextRejectedPreview = notificationsRef.current.map((item) =>
        item.id === notification.id ? { ...item, status: 'rejected' as const, isRead: true } : item
      );
      setNotificationsHydrated(true);
      setCachedUnreadNotificationsCount(computeUnreadNotificationCount(nextRejectedPreview));
      setNotifications((prev) =>
        prev.map((item) =>
          item.id === notification.id ? { ...item, status: 'rejected', isRead: true } : item
        )
      );
      const currentUid = userRef.current.id || authSession?.userId || undefined;
      const res = await withTimeout(
        respondToMeetupRequestInSupabase(notification.id, 'rejected', currentUid),
        MUTATION_RPC_TIMEOUT_MS,
        'reject_meetup_request'
      );
      if (!res.ok) {
        const restoredPreview = notificationsRef.current.map((item) =>
          item.id === notification.id
            ? { ...item, status: prevStatus, isRead: prevIsRead }
            : item
        );
        setCachedUnreadNotificationsCount(computeUnreadNotificationCount(restoredPreview));
        setNotifications((prev) =>
          prev.map((item) =>
            item.id === notification.id
              ? { ...item, status: prevStatus, isRead: prevIsRead }
              : item
          )
        );
        showToast(
          res.error ?? 'Tanışma isteği reddedilemedi. Lütfen tekrar dene.',
          4000,
          'warning'
        );
        return;
      }
      showToast('Tanışma isteği reddedildi.');
    } catch {
      const restoredPreview = notificationsRef.current.map((item) =>
        item.id === notification.id ? { ...item, status: prevStatus, isRead: prevIsRead } : item
      );
      setCachedUnreadNotificationsCount(computeUnreadNotificationCount(restoredPreview));
      setNotifications((prev) =>
        prev.map((item) =>
          item.id === notification.id
            ? { ...item, status: prevStatus, isRead: prevIsRead }
            : item
        )
      );
      showToast('Bağlantı zaman aşımına uğradı. Lütfen tekrar dene.', 4000, 'warning');
    } finally {
      mutationLockRef.current.release(lockKey);
    }
  };

  const handleMuteMeetupRequester = async (notification: AppNotification) => {
    if (!notification.actorId) return;
    const currentUid = userRef.current.id || authSession?.userId || '';
    if (isSelfInteraction(currentUid, notification.actorId)) {
      showToast(SELF_INTERACTION_ERROR_MESSAGE, 3600, 'warning');
      return;
    }
    const lockKey = `notif-action:${notification.id}`;
    if (!mutationLockRef.current.acquire(lockKey)) return;
    try {
      const res = await withTimeout(
        muteMeetupRequesterRpc(notification.actorId),
        MUTATION_RPC_TIMEOUT_MS,
        'mute_meetup_requester'
      );
      if (!res.ok) {
        showToast(res.error ?? 'İşlem tamamlanamadı. Lütfen tekrar dene.', 4200, 'warning');
        return;
      }
      const actorId = notification.actorId;
      setMutedRequesterRecords((prev) => {
        if (prev.some((item) => item.id === actorId)) return prev;
        return [
          {
            id: actorId,
            displayName: notification.actorName?.trim() || 'Kullanıcı',
            avatarUrl: notification.actorAvatarUrl ?? null,
            areaLabel: '',
            createdAt: new Date().toISOString(),
          },
          ...prev,
        ];
      });
      setMutedRadarIds((prev) => (prev.includes(actorId) ? prev : [...prev, actorId]));
      setSkippedHistory((prev) => removeProfileFromUndoStack(prev, actorId));
      setPassedIds((prev) => removeIdFromUndoIds(prev, actorId));
      await withTimeout(
        respondToMeetupRequestInSupabase(notification.id, 'rejected', currentUid),
        MUTATION_RPC_TIMEOUT_MS,
        'mute_reject_notification'
      ).catch(() => {});
      const remainingNotifs = notificationsRef.current.filter(
        (item) => item.id !== notification.id
      );
      setNotificationsHydrated(true);
      setCachedUnreadNotificationsCount(computeUnreadNotificationCount(remainingNotifs));
      setNotifications((prev) => prev.filter((item) => item.id !== notification.id));
      showToast('Bu kullanıcıdan gelen tanışma istekleri engellendi.');
    } catch {
      showToast('Bağlantı zaman aşımına uğradı. Lütfen tekrar dene.', 4200, 'warning');
    } finally {
      mutationLockRef.current.release(lockKey);
    }
  };

  const handleOpenNotification = (notification: AppNotification) => {
    if (!notification.isRead) {
      const uid = toSupabaseUuid(userRef.current.id || authSession?.userId || '');
      const nextNotifs = notificationsRef.current.map((item) =>
        item.id === notification.id ? { ...item, isRead: true } : item
      );
      const nextUnread = computeUnreadNotificationCount(nextNotifs);
      setNotificationsHydrated(true);
      setCachedUnreadNotificationsCount(nextUnread);
      setNotifications(nextNotifs);
      const chatUnread = matchesRef.current.reduce(
        (sum, match) => sum + resolveChatListUnreadCount(match, uid),
        0
      );
      void syncAppBadge(computeTotalUnreadBadgeCount(nextUnread, chatUnread));
      void markNotificationReadInSupabase(
        notification.id,
        userRef.current.id || authSession?.userId || undefined
      ).finally(() => {
        void syncAppBadge(totalUnreadBadgeCountRef.current);
      });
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
    const uid = toSupabaseUuid(userRef.current.id || authSession?.userId || '');
    const originallyUnreadIds = new Set(
      notificationsRef.current.filter((item) => !item.isRead).map((item) => item.id)
    );
    notificationsFetchSeqRef.current += 1;
    setNotificationsHydrated(true);
    setCachedUnreadNotificationsCount(0);
    setNotifications((prev) => prev.map((item) => ({ ...item, isRead: true })));
    const chatUnread = matchesRef.current.reduce(
      (sum, match) => sum + resolveChatListUnreadCount(match, uid),
      0
    );
    void syncAppBadge(computeTotalUnreadBadgeCount(0, chatUnread));
    if (isAuthenticated && uid) {
      void withTimeout(
        markAllNotificationsReadInSupabase(uid),
        MUTATION_RPC_TIMEOUT_MS,
        'mark_all_notifications_read'
      )
        .then((res) => {
          if (!res.ok) {
            if (activeAuthUidRef.current === uid) {
              const restoredPreview = rollbackFailedMarkAllNotificationsRead(
                notificationsRef.current,
                originallyUnreadIds
              );
              const restoredUnread = computeUnreadNotificationCount(restoredPreview);
              setCachedUnreadNotificationsCount(restoredUnread);
              setNotifications((cur) =>
                rollbackFailedMarkAllNotificationsRead(cur, originallyUnreadIds)
              );
              void syncAppBadge(computeTotalUnreadBadgeCount(restoredUnread, chatUnread));
            }
            showToast(res.error ?? 'Bildirimler güncellenemedi. Lütfen tekrar dene.', 3800, 'warning');
          } else {
            void syncAppBadge(totalUnreadBadgeCountRef.current);
            showToast('Tüm bildirimler okundu işaretlendi');
          }
        })
        .catch(() => {
          if (activeAuthUidRef.current === uid) {
            const restoredPreview = rollbackFailedMarkAllNotificationsRead(
              notificationsRef.current,
              originallyUnreadIds
            );
            const restoredUnread = computeUnreadNotificationCount(restoredPreview);
            setCachedUnreadNotificationsCount(restoredUnread);
            setNotifications((cur) =>
              rollbackFailedMarkAllNotificationsRead(cur, originallyUnreadIds)
            );
            void syncAppBadge(computeTotalUnreadBadgeCount(restoredUnread, chatUnread));
          }
          showToast('Bağlantı zaman aşımına uğradı. Lütfen tekrar dene.', 3800, 'warning');
        });
      return;
    }
    showToast('Tüm bildirimler okundu işaretlendi');
  };

  const handleClearAllNotifications = () => {
    const uid = toSupabaseUuid(userRef.current.id || authSession?.userId || '');
    const prevNotifications = notificationsRef.current;
    notificationsFetchSeqRef.current += 1;
    setNotificationsHydrated(true);
    setCachedUnreadNotificationsCount(0);
    setNotifications([]);
    if (isAuthenticated && uid) {
      void withTimeout(
        clearAllNotificationsInSupabase(uid),
        MUTATION_RPC_TIMEOUT_MS,
        'clear_all_notifications'
      )
        .then((res) => {
          if (!res.ok) {
            if (activeAuthUidRef.current === uid) {
              const restoredPreview = rollbackFailedClearAllNotifications(
                notificationsRef.current,
                prevNotifications
              );
              setCachedUnreadNotificationsCount(computeUnreadNotificationCount(restoredPreview));
              setNotifications((cur) =>
                rollbackFailedClearAllNotifications(cur, prevNotifications)
              );
              void handleRefreshNotificationsListRef.current();
            }
            showToast(res.error ?? 'Bildirimler temizlenemedi. Lütfen tekrar dene.', 3800, 'warning');
          } else {
            showToast('Bildirimler temizlendi');
          }
        })
        .catch(() => {
          if (activeAuthUidRef.current === uid) {
            const restoredPreview = rollbackFailedClearAllNotifications(
              notificationsRef.current,
              prevNotifications
            );
            setCachedUnreadNotificationsCount(computeUnreadNotificationCount(restoredPreview));
            setNotifications((cur) => rollbackFailedClearAllNotifications(cur, prevNotifications));
            void handleRefreshNotificationsListRef.current();
          }
          showToast('Bağlantı zaman aşımına uğradı. Lütfen tekrar dene.', 3800, 'warning');
        });
      return;
    }
    showToast('Bildirimler temizlendi');
  };

  const handleDeleteNotification = (notificationId: string) => {
    const uid = toSupabaseUuid(userRef.current.id || authSession?.userId || '');
    const failedItem = notificationsRef.current.find((item) => item.id === notificationId);
    const nextPreview = notificationsRef.current.filter((item) => item.id !== notificationId);
    notificationsFetchSeqRef.current += 1;
    setNotificationsHydrated(true);
    setCachedUnreadNotificationsCount(computeUnreadNotificationCount(nextPreview));
    setNotifications((prev) => prev.filter((item) => item.id !== notificationId));
    if (isAuthenticated && uid) {
      void withTimeout(
        deleteNotificationInSupabase(notificationId, uid),
        MUTATION_RPC_TIMEOUT_MS,
        'delete_notification'
      )
        .then((res) => {
          if (!res.ok) {
            if (activeAuthUidRef.current === uid) {
              const restoredPreview = rollbackFailedNotificationDelete(
                notificationsRef.current,
                failedItem
              );
              setCachedUnreadNotificationsCount(computeUnreadNotificationCount(restoredPreview));
              setNotifications((cur) => rollbackFailedNotificationDelete(cur, failedItem));
            }
            showToast(res.error ?? 'Bildirim silinemedi. Lütfen tekrar dene.', 3800, 'warning');
          }
        })
        .catch(() => {
          if (activeAuthUidRef.current === uid) {
            const restoredPreview = rollbackFailedNotificationDelete(
              notificationsRef.current,
              failedItem
            );
            setCachedUnreadNotificationsCount(computeUnreadNotificationCount(restoredPreview));
            setNotifications((cur) => rollbackFailedNotificationDelete(cur, failedItem));
          }
          showToast('Bağlantı zaman aşımına uğradı. Lütfen tekrar dene.', 3800, 'warning');
        });
    }
  };

  const handleClickTopBanner = (banner: TopBannerNotification) => {
    setTopBanner(null);
    if (topBannerTimerRef.current) {
      window.clearTimeout(topBannerTimerRef.current);
    }

    if (banner.notificationId) {
      const uid = toSupabaseUuid(userRef.current.id || authSession?.userId || '');
      const nextNotifs = notificationsRef.current.map((item) =>
        item.id === banner.notificationId ? { ...item, isRead: true } : item
      );
      const nextUnread = computeUnreadNotificationCount(nextNotifs);
      setNotificationsHydrated(true);
      setCachedUnreadNotificationsCount(nextUnread);
      setNotifications(nextNotifs);
      const chatUnread = matchesRef.current.reduce(
        (sum, match) => sum + resolveChatListUnreadCount(match, uid),
        0
      );
      void syncAppBadge(computeTotalUnreadBadgeCount(nextUnread, chatUnread));
      void markNotificationReadInSupabase(
        banner.notificationId,
        userRef.current.id || authSession?.userId || undefined
      ).finally(() => {
        void syncAppBadge(totalUnreadBadgeCountRef.current);
      });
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
    replyToId?: string | null
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!appConfigRef.current.chat_enabled) {
      return {
        ok: false,
        error:
          appConfigRef.current.maintenance_message?.trim() ||
          DEFAULT_CHAT_DISABLED_MESSAGE,
      };
    }

    const targetMatch = matchesRef.current.find((m) => m.id === matchId);
    if (!targetMatch || !isAuthenticated) {
      return { ok: false, error: 'Aktif sohbet bulunamadı.' };
    }

    const senderUid = userRef.current.id || authSession?.userId || user.id;
    const myClearedAt = resolveMyClearedAtMs(targetMatch, senderUid);
    const ts = Math.max(getServerNowMs(), (myClearedAt ?? 0) + 1);
    if (isSelfInteraction(senderUid, targetMatch.profileId)) {
      return { ok: false, error: SELF_INTERACTION_ERROR_MESSAGE };
    }

    if (targetMatch.blockedByOther) {
      return { ok: false, error: 'Bu kişi seni engelledi. Artık mesaj gönderemezsin.' };
    }

    if (targetMatch.blockedByMe) {
      return { ok: false, error: 'Bu kişiyi engelledin. Artık mesaj gönderemezsin.' };
    }

    if (isMatchChatEnded(targetMatch)) {
      return { ok: false, error: 'Bu sohbet bitirildi.' };
    }

    if (isMatchThreadTimerExpired(targetMatch, getServerNowMs())) {
      setMatches((prev) =>
        prev.map((m) => (m.id === matchId ? { ...m, status: 'expired' } : m))
      );
      return { ok: false, error: 'Sohbet süresi doldu. Eski mesajları okuyabilir veya sohbeti silebilirsin.' };
    }

    const safeText = typeof text === 'string' ? text.trim() : '';
    if (!safeText) {
      return { ok: false, error: 'Boş mesaj gönderilemez.' };
    }

    const lockKey = `send:${matchId}`;
    if (!mutationLockRef.current.acquire(lockKey)) {
      return { ok: false, error: 'Mesaj gönderiliyor, lütfen bekle.' };
    }

    try {
      const scamScan = detectScamOrOffPlatformContent(safeText);

      handleStopTyping(matchId);

      const tempId = `temp_out_${ts}_${Math.random().toString(36).slice(2, 6)}`;
      const optimisticMsg: ChatMessage = {
        id: tempId,
        senderId: senderUid,
        text: safeText,
        imageUrl: null,
        replyToId: replyToId ?? null,
        createdAt: ts,
        deliveredAt: null,
        isRead: false,
        readAt: null,
        scamWarningTriggered: scamScan.detected,
      };

      setMatches((prev) =>
        prev.map((match) =>
          match.id === matchId
            ? {
                ...match,
                unreadCount: 0,
                messages: mergeChatMessages(match.messages, [optimisticMsg]),
              }
            : match
        )
      );

      let sent: Awaited<ReturnType<typeof sendMessageToSupabase>>;
      const sendAbortController =
        typeof AbortController !== 'undefined' ? new AbortController() : null;
      const sendAbortTimer = setTimeout(() => {
        sendAbortController?.abort();
      }, 10_000);
      try {
        sent = await withTimeout(
          sendMessageToSupabase({
            matchId,
            senderId: senderUid,
            body: safeText,
            replyToId: replyToId ?? null,
            signal: sendAbortController?.signal,
          }),
          10_000,
          'send_message'
        );
      } catch {
        sendAbortController?.abort();
        sent = {
          ok: false,
          error: 'Mesaj zaman aşımına uğradı. Bağlantını kontrol edip tekrar dene.',
        };
      } finally {
        clearTimeout(sendAbortTimer);
      }

      if (!sent.ok) {
        const endedErr = isEndedMatchErrorText(sent.error);
        const blockedErr = isBlockedMessageErrorText(sent.error);
        const frozenOrForbiddenErr = isFrozenOrForbiddenAccountError(sent);
        setMatches((prev) =>
          prev.map((match) =>
            match.id === matchId
              ? {
                  ...match,
                  ...(endedErr ? { status: 'expired' } : {}),
                  messages: match.messages.filter((m) => m.id !== tempId),
                }
              : match
          )
        );
        if (frozenOrForbiddenErr) {
          void withTimeout(checkMyAccountStatusRpc(), 6_000, 'freeze_recheck')
            .then((status) => {
              if (status?.account_state === 'FROZEN' || status?.is_frozen === true) {
                setAccountGateState('FROZEN');
                isVisibleRef.current = false;
                setIsVisible(false);
                savePersistedVisibility(false);
              }
            })
            .catch(() => {});
        }
        if (blockedErr || !endedErr) {
          void syncMatchBlockStatesRef.current();
        }
        const errText = endedErr
          ? 'Bu sohbet sona erdi.'
          : sent.error || 'Mesaj gönderilemedi. Bağlantını kontrol et.';
        showToast(errText);
        return { ok: false, error: errText };
      }

      trackEvent('first_message_sent');

      const finalId = sent.id ?? `msg_out_${ts}`;
      const deliveredAt = sent.deliveredAt ?? new Date().toISOString();
      const confirmedMsg: ChatMessage = {
        ...optimisticMsg,
        id: finalId,
        deliveredAt,
        isRead: false,
        readAt: null,
      };

      setMatches((prev) =>
        prev.map((match) =>
          match.id !== matchId
            ? match
            : {
                ...match,
                unreadCount: 0,
                messages: reconcileOptimisticMessage(match.messages, tempId, confirmedMsg),
              }
        )
      );

      // Web Push for new chat messages is dispatched server-side by DB trigger
      // `trg_queue_new_message_notification` (do NOT fire a duplicate frontend push request here).
      return { ok: true };
    } finally {
      mutationLockRef.current.release(lockKey);
    }
  };

  const handleRequestChatExtension = async (matchId: string) => {
    if (!isAuthenticated) return;
    const targetMatch = matchesRef.current.find((m) => m.id === matchId);
    if (
      !targetMatch ||
      isMatchChatEnded(targetMatch) ||
      isMatchChatBlocked(targetMatch) ||
      !targetMatch.timerStartedAt ||
      targetMatch.extendedOnce ||
      targetMatch.status === 'expired' ||
      typeof targetMatch.expiresAt !== 'number' ||
      !Number.isFinite(targetMatch.expiresAt) ||
      targetMatch.expiresAt <= getServerNowMs()
    ) {
      return;
    }

    const lockKey = `extend:${matchId}`;
    if (!mutationLockRef.current.acquire(lockKey)) return;

    try {
      const res = await handleChatExtensionRpc(matchId);
      if (!res.ok) {
        showToast(res.error ?? 'Sohbet uzatma isteği işlenemedi.');
        return;
      }

      const serverNowMs = getServerNowMs();
      const hasFutureExtendedExpiry =
        typeof res.expiresAt === 'number' &&
        Number.isFinite(res.expiresAt) &&
        res.expiresAt > serverNowMs;

      setMatches((prev) =>
        prev.map((m) =>
          m.id !== matchId
            ? m
            : {
                ...m,
                ...(hasFutureExtendedExpiry && !isMatchChatEnded(m)
                  ? { status: 'active' as const }
                  : {}),
                ...(res.expiresAt !== undefined ? { expiresAt: res.expiresAt } : {}),
                ...(res.extendedOnce !== undefined ? { extendedOnce: res.extendedOnce } : {}),
                ...(res.extensionRequestedBy !== undefined
                  ? { extensionRequestedBy: res.extensionRequestedBy }
                  : {}),
              }
        )
      );

      if (res.extended || res.extendedOnce) {
        showToast('Sohbet +10 dakika uzatıldı!');
      } else {
        showToast('Uzatma isteği gönderildi. Karşı tarafın onayı bekleniyor.');
      }
    } finally {
      mutationLockRef.current.release(lockKey);
    }
  };

  const handleEditChatMessage = async (
    matchId: string,
    messageId: string,
    newBody: string
  ): Promise<{ ok: boolean; error?: string }> => {
    const trimmed = sanitizeDisplayUnicode(newBody).trim();
    if (!trimmed) return { ok: false, error: 'Mesaj metni boş olamaz.' };
    if (trimmed.length > 2000) {
      return { ok: false, error: 'Mesaj en fazla 2000 karakter olabilir.' };
    }
    const targetMatch = matchesRef.current.find((m) => m.id === matchId);
    if (
      !targetMatch ||
      isMatchChatEnded(targetMatch) ||
      isMatchChatBlocked(targetMatch) ||
      isMatchThreadTimerExpired(targetMatch, getServerNowMs())
    ) {
      const msg = 'Bu sohbette mesaj düzenlenemez.';
      showToast(msg, 3600, 'warning');
      return { ok: false, error: msg };
    }

    const lockKey = `edit-msg:${messageId}`;
    if (!mutationLockRef.current.acquire(lockKey)) {
      return { ok: false, error: 'İşlem devam ediyor, lütfen bekle.' };
    }

    try {
      if (isAuthenticated) {
        let res: { ok: boolean; error?: string };
        try {
          res = await withTimeout(
            editMessageRpc(messageId, trimmed),
            MUTATION_RPC_TIMEOUT_MS,
            'edit_message'
          );
        } catch {
          res = { ok: false, error: 'Bağlantı zaman aşımına uğradı. Lütfen tekrar dene.' };
        }
        if (!res.ok) {
          const msg = res.error ?? 'Mesaj düzenlenemedi.';
          showToast(msg, 3800, 'warning');
          return { ok: false, error: msg };
        }
      }
      const editedIso = new Date().toISOString();
      setMatches((prev) =>
        prev.map((m) =>
          m.id !== matchId
            ? m
            : {
                ...m,
                messages: m.messages.map((msg) =>
                  msg.id === messageId ? { ...msg, text: trimmed, editedAt: editedIso } : msg
                ),
              }
        )
      );
      return { ok: true };
    } finally {
      mutationLockRef.current.release(lockKey);
    }
  };

  const handleDeleteChatMessage = async (
    matchId: string,
    messageId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    const targetMatch = matchesRef.current.find((m) => m.id === matchId);
    if (
      !targetMatch ||
      isMatchChatEnded(targetMatch) ||
      isMatchChatBlocked(targetMatch) ||
      isMatchThreadTimerExpired(targetMatch, getServerNowMs())
    ) {
      const msg = 'Bu sohbette mesaj silinemez.';
      showToast(msg, 3600, 'warning');
      return { ok: false, error: msg };
    }

    const lockKey = `delete-msg:${messageId}`;
    if (!mutationLockRef.current.acquire(lockKey)) {
      return { ok: false, error: 'İşlem devam ediyor, lütfen bekle.' };
    }

    try {
      if (isAuthenticated) {
        let res: { ok: boolean; error?: string };
        try {
          res = await withTimeout(
            deleteMessageRpc(messageId),
            MUTATION_RPC_TIMEOUT_MS,
            'delete_message'
          );
        } catch {
          res = { ok: false, error: 'Bağlantı zaman aşımına uğradı. Lütfen tekrar dene.' };
        }
        if (!res.ok) {
          const msg = res.error ?? 'Mesaj silinemedi.';
          showToast(msg, 3800, 'warning');
          return { ok: false, error: msg };
        }
      }
      setMatches((prev) =>
        prev.map((m) =>
          m.id !== matchId
            ? m
            : {
                ...m,
                messages: m.messages.map((msg) =>
                  msg.id === messageId
                    ? {
                        ...msg,
                        text: '',
                        imageUrl: null,
                        isDeleted: true,
                        isPinned: false,
                        scamWarningTriggered: false,
                        anomalyTriggered: false,
                      }
                    : msg
                ),
              }
        )
      );
      showToast('Mesaj silindi.');
      return { ok: true };
    } finally {
      mutationLockRef.current.release(lockKey);
    }
  };

  const handleTogglePinChatMessage = async (
    matchId: string,
    messageId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    const targetMatch = matchesRef.current.find((m) => m.id === matchId);
    if (
      !targetMatch ||
      isMatchChatEnded(targetMatch) ||
      isMatchChatBlocked(targetMatch) ||
      isMatchThreadTimerExpired(targetMatch, getServerNowMs())
    ) {
      const msg = 'Bu sohbette mesaj sabitlenemez.';
      showToast(msg, 3600, 'warning');
      return { ok: false, error: msg };
    }
    if (isAuthenticated) {
      const res = await togglePinMessageRpc(messageId);
      if (!res.ok) {
        const msg = res.error ?? 'Sabitleme güncellenemedi.';
        showToast(msg);
        return { ok: false, error: msg };
      }
    }
    let nextPinnedState = true;
    setMatches((prev) =>
      prev.map((m) => {
        if (m.id !== matchId) return m;
        const target = m.messages.find((msg) => msg.id === messageId);
        nextPinnedState = !Boolean(target?.isPinned);
        return {
          ...m,
          messages: m.messages.map((msg) =>
            msg.id === messageId ? { ...msg, isPinned: nextPinnedState } : msg
          ),
        };
      })
    );
    showToast(nextPinnedState ? 'Mesaj sabitlendi.' : 'Mesaj sabitlemesi kaldırıldı.');
    return { ok: true };
  };

  const handleSelectChatTheme = async (
    matchId: string,
    theme: ChatThemeKey
  ): Promise<{ ok: boolean; error?: string }> => {
    const targetMatch = matchesRef.current.find((m) => m.id === matchId);
    if (
      !targetMatch ||
      isMatchChatEnded(targetMatch) ||
      isMatchChatBlocked(targetMatch) ||
      isMatchThreadTimerExpired(targetMatch, getServerNowMs())
    ) {
      const msg = 'Bu sohbette tema değiştirilemez.';
      showToast(msg, 3600, 'warning');
      return { ok: false, error: msg };
    }
    const normalized = normalizeChatThemeKey(theme);
    if (isAuthenticated) {
      const res = await setMatchThemeRpc(matchId, normalized);
      if (!res.ok) {
        const msg = res.error ?? 'Sohbet teması güncellenemedi.';
        showToast(msg);
        return { ok: false, error: msg };
      }
    }
    setMatches((prev) =>
      prev.map((m) => (m.id === matchId ? { ...m, chatTheme: normalized } : m))
    );
    return { ok: true };
  };

  const handleEndChat = async (
    match: MatchThread
  ): Promise<{ ok: boolean; error?: string }> => {
    const lockKey = `end-chat:${match.id}`;
    if (!mutationLockRef.current.acquire(lockKey)) {
      return { ok: false, error: 'İşlem devam ediyor, lütfen bekle.' };
    }
    try {
      const activeUid = authSession?.userId || user.id;
      let endedBy: string | null = activeUid;
      let endedAt = Date.now();
      let nextStatus: string = 'ended';

      if (isAuthenticated) {
        const res = await endMatchChatRpc(match.id);
        if (!res.ok) {
          const errorMsg = res.error?.trim() || 'Sohbet bitirilemedi. Lütfen tekrar dene.';
          showToast(errorMsg, 4500, 'warning');
          return { ok: false, error: errorMsg };
        }
        if (res.status) nextStatus = res.status;
        if (res.endedBy) endedBy = res.endedBy;
        if (typeof res.endedAt === 'number' && Number.isFinite(res.endedAt)) {
          endedAt = res.endedAt;
        }
      }

      handleStopTyping(match.id);
      setMatches((prev) =>
        prev.map((m) =>
          m.id === match.id
            ? {
                ...m,
                status: nextStatus === 'ended' ? 'ended' : 'ended',
                endedBy: endedBy ?? m.endedBy ?? null,
                endedAt: endedAt ?? m.endedAt ?? Date.now(),
              }
            : m
        )
      );
      showToast('Sohbet bitirildi.');
      return { ok: true };
    } finally {
      mutationLockRef.current.release(lockKey);
    }
  };

  const handleClearChatForUser = async (
    match: MatchThread
  ): Promise<{ ok: boolean; error?: string }> => {
    const lockKey = `clear-chat:${match.id}`;
    if (!mutationLockRef.current.acquire(lockKey)) {
      return { ok: false, error: 'İşlem devam ediyor, lütfen bekle.' };
    }
    try {
      const activeUid = authSession?.userId || user.id;
      let clearedAt = Date.now();

      if (isAuthenticated) {
        const res = await clearMatchForUserRpc(match.id);
        if (!res.ok) {
          const errorMsg = res.error?.trim() || 'Sohbet temizlenemedi. Lütfen tekrar dene.';
          showToast(errorMsg, 4500, 'warning');
          return { ok: false, error: errorMsg };
        }
        if (typeof res.clearedAt === 'number' && Number.isFinite(res.clearedAt)) {
          clearedAt = res.clearedAt;
        }
      }

      setMatches((prev) =>
        prev.map((m) => {
          if (m.id !== match.id) return m;
          const isUserA = m.userAId
            ? m.userAId === activeUid
            : m.userBId
              ? m.userBId !== activeUid
              : m.isCurrentUserA !== false;
          return {
            ...m,
            unreadCount: 0,
            ...(isUserA ? { clearedByAAt: clearedAt } : { clearedByBAt: clearedAt }),
          };
        })
      );
      showToast('Sohbet geçmişin temizlendi.');
      return { ok: true };
    } finally {
      mutationLockRef.current.release(lockKey);
    }
  };

  const handleDeleteChatForUser = async (
    match: MatchThread
  ): Promise<{ ok: boolean; error?: string }> => {
    const lockKey = `delete-chat:${match.id}`;
    if (!mutationLockRef.current.acquire(lockKey)) {
      return { ok: false, error: 'İşlem devam ediyor, lütfen bekle.' };
    }
    try {
      if (isAuthenticated) {
        const res = await deleteMatchForUserRpc(match.id);
        if (!res.ok) {
          const errorMsg = res.error?.trim() || 'Sohbet silinemedi. Lütfen tekrar dene.';
          showToast(errorMsg, 4500, 'warning');
          return { ok: false, error: errorMsg };
        }
      }

      handleStopTyping(match.id);
      setMatches((prev) => prev.filter((m) => m.id !== match.id));
      if (activeMatchIdRef.current === match.id) {
        setActiveMatchId(null);
      }
      showToast('Sohbet listenden silindi.');
      return { ok: true };
    } finally {
      mutationLockRef.current.release(lockKey);
    }
  };

  const clearLocalNotificationsForBlockedUser = useCallback(
    (targetId: string, matchId?: string) => {
      const removedNotifIds = new Set<string>();
      setNotifications((prev) => {
        for (const item of prev) {
          if (item.actorId?.trim() === targetId) {
            removedNotifIds.add(item.id);
          }
        }
        return filterNotificationsExcludingBlocked(prev, [targetId]);
      });
      setTopBanner((prev) => {
        if (!prev) return null;
        if (matchId && prev.referenceId === matchId) return null;
        if (prev.notificationId && removedNotifIds.has(prev.notificationId)) return null;
        return prev;
      });
    },
    []
  );

  const applyPostBlockLocalCleanup = useCallback(
    (
      targetId: string,
      meta?: {
        displayName?: string | null;
        avatarUrl?: string | null;
        areaLabel?: string | null;
        matchId?: string | null;
      }
    ) => {
      evictCachedPublicProfile(targetId);
      const matchedProfile = profiles.find((p) => p.id === targetId);
      const matchedThread = matchesRef.current.find(
        (m) => m.profileId === targetId || (meta?.matchId && m.id === meta.matchId)
      );
      const resolvedName =
        meta?.displayName?.trim() ||
        matchedThread?.displayName?.trim() ||
        matchedProfile?.firstName?.trim() ||
        'Engellenen Kullanıcı';
      const resolvedAvatar =
        meta?.avatarUrl ?? matchedThread?.avatarSrc ?? matchedProfile?.photos?.[0]?.src ?? null;
      const resolvedArea = meta?.areaLabel?.trim() || matchedProfile?.areaLabel || '';

      setBlockedUserRecords((prev) => ({
        ...prev,
        [targetId]: {
          id: targetId,
          displayName:
            resolvedName !== 'Engellenen Kullanıcı'
              ? resolvedName
              : (prev[targetId]?.displayName ?? resolvedName),
          avatarUrl: resolvedAvatar ?? prev[targetId]?.avatarUrl ?? null,
          areaLabel: resolvedArea || prev[targetId]?.areaLabel || '',
        },
      }));
      if (!blockedIdsRef.current.includes(targetId)) {
        blockedIdsRef.current = [...blockedIdsRef.current, targetId];
      }
      if (!blockedPeerIdsRef.current.includes(targetId)) {
        blockedPeerIdsRef.current = [...blockedPeerIdsRef.current, targetId];
      }
      setBlockedIds((prev) => (prev.includes(targetId) ? prev : [...prev, targetId]));
      setSkippedHistory((prev) => removeProfileFromUndoStack(prev, targetId));
      setPassedIds((prev) => removeIdFromUndoIds(prev, targetId));
      setProfiles((prev) => prev.filter((p) => p.id !== targetId));
      // WhatsApp-style: keep blocked conversation visible in inbox & open chat with read-only banner
      setMatches((prev) =>
        prev.map((m) =>
          m.profileId === targetId || (meta?.matchId && m.id === meta.matchId)
            ? { ...m, blockedByMe: true }
            : m
        )
      );
      clearLocalNotificationsForBlockedUser(targetId, meta?.matchId ?? undefined);

      if (isAuthenticated && userRef.current.id) {
        void syncMatchBlockStatesRef.current();
        void syncBlockedUsersFromServerRef.current(userRef.current.id);
        if (isVisibleRef.current) {
          void refreshNearbyActiveCount();
        }
      }
    },
    [clearLocalNotificationsForBlockedUser, isAuthenticated, profiles, refreshNearbyActiveCount]
  );

  const handleUnblockUser = async (
    targetId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    const lockKey = `unblock:${targetId}`;
    if (!mutationLockRef.current.acquire(lockKey)) {
      return { ok: false, error: 'İşlem devam ediyor, lütfen bekle.' };
    }
    try {
      if (isAuthenticated && user.id) {
        const res = await unblockUserInSupabase(user.id, targetId);
        if (!res.ok) {
          const errMsg = res.error || 'Engel kaldırılamadı. Lütfen tekrar dene.';
          showToast(errMsg);
          return { ok: false, error: errMsg };
        }
      }

      blockedIdsRef.current = blockedIdsRef.current.filter((item) => item !== targetId);
      blockedPeerIdsRef.current = blockedPeerIdsRef.current.filter((item) => item !== targetId);
      setBlockedIds((prev) => prev.filter((item) => item !== targetId));
      setPassedIds((prev) => prev.filter((item) => item !== targetId));
      setSkippedHistory((prev) => prev.filter((item) => item.id !== targetId));
      setWavedIds((prev) => prev.filter((item) => item !== targetId));
      setBlockedUserRecords((prev) => {
        if (!(targetId in prev)) return prev;
        const next = { ...prev };
        delete next[targetId];
        return next;
      });
      setMatches((prev) =>
        prev.map((m) => (m.profileId === targetId ? { ...m, blockedByMe: false } : m))
      );

      if (isAuthenticated && user.id) {
        await Promise.all([
          syncMatchBlockStatesRef.current(),
          syncBlockedUsersFromServerRef.current(user.id),
        ]);
        void refreshNearbyProfiles({ force: true, syncOwnFirst: false });
      }

      showToast('Kullanıcının engeli kaldırıldı.');
      return { ok: true };
    } finally {
      mutationLockRef.current.release(lockKey);
    }
  };

  const handleReportChatUser = async (
    match: MatchThread,
    reasonId: ChatReportReasonId,
    note: string,
    alsoBlock = false
  ): Promise<{ ok: boolean; error?: string }> => {
    const currentUid = userRef.current.id || authSession?.userId || user.id;
    if (isSelfInteraction(currentUid, match.profileId)) {
      showToast(SELF_INTERACTION_ERROR_MESSAGE, 3600, 'warning');
      return { ok: false, error: SELF_INTERACTION_ERROR_MESSAGE };
    }
    const lockKey = `report-chat:${match.profileId}`;
    if (!mutationLockRef.current.acquire(lockKey)) {
      return { ok: false, error: 'İşlem sürüyor, lütfen bekle.' };
    }

    try {
      const reasonLabel =
        CHAT_REPORT_REASONS.find((item) => item.id === reasonId)?.label ?? reasonId;
      if (isAuthenticated && user.id) {
        const res = await withTimeout(
          reportUserInSupabase({
            reporterId: user.id,
            targetId: match.profileId,
            matchId: match.id,
            reason: reasonLabel,
            details: note || null,
            alsoBlock,
          }),
          MUTATION_RPC_TIMEOUT_MS,
          'report_chat_user'
        );
        if (!res.ok) {
          const errMsg = res.error || 'Şikayet gönderilemedi. Lütfen tekrar dene.';
          showToast(errMsg);
          return { ok: false, error: errMsg };
        }
      }

      if (alsoBlock) {
        applyPostBlockLocalCleanup(match.profileId, {
          displayName: match.displayName,
          avatarUrl: match.avatarSrc ?? null,
          matchId: match.id,
        });
        showToast('Şikayetin alındı ve kullanıcı engellendi.');
      } else {
        showToast('Şikayetin alındı. Ekibimiz inceleyecektir.');
      }
      return { ok: true };
    } catch {
      const errMsg = 'Bağlantı zaman aşımına uğradı. Lütfen tekrar dene.';
      showToast(errMsg, 4000, 'warning');
      return { ok: false, error: errMsg };
    } finally {
      mutationLockRef.current.release(lockKey);
    }
  };

  const handleBlockChatUser = async (
    match: MatchThread
  ): Promise<{ ok: boolean; error?: string }> => {
    const targetId = match.profileId;
    const currentUid = userRef.current.id || authSession?.userId || user.id;
    if (isSelfInteraction(currentUid, targetId)) {
      showToast(SELF_INTERACTION_ERROR_MESSAGE, 3600, 'warning');
      return { ok: false, error: SELF_INTERACTION_ERROR_MESSAGE };
    }
    const lockKey = `block-chat:${targetId}`;
    if (!mutationLockRef.current.acquire(lockKey)) {
      return { ok: false, error: 'İşlem sürüyor, lütfen bekle.' };
    }

    try {
      if (isAuthenticated && user.id) {
        const res = await withTimeout(
          blockUserInSupabase({
            reporterId: user.id,
            targetId,
            matchId: match.id,
          }),
          MUTATION_RPC_TIMEOUT_MS,
          'block_chat_user'
        );
        if (!res.ok) {
          const errMsg = res.error || 'Kullanıcı engellenemedi. Lütfen tekrar dene.';
          showToast(errMsg);
          return { ok: false, error: errMsg };
        }
      }

      applyPostBlockLocalCleanup(targetId, {
        displayName: match.displayName,
        avatarUrl: match.avatarSrc ?? null,
        matchId: match.id,
      });
      showToast('Kullanıcı engellendi.');
      return { ok: true };
    } catch {
      const errMsg = 'Bağlantı zaman aşımına uğradı. Lütfen tekrar dene.';
      showToast(errMsg, 4000, 'warning');
      return { ok: false, error: errMsg };
    } finally {
      mutationLockRef.current.release(lockKey);
    }
  };

  const handleSubmitReport = async (
    category: ReportCategoryId,
    alsoBlock = false,
    details?: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!reportTarget) return { ok: false, error: 'Bildirilecek kullanıcı bulunamadı.' };
    const { id: targetId, name: targetName, matchId } = reportTarget;
    const currentUid = userRef.current.id || authSession?.userId || user.id;
    if (isSelfInteraction(currentUid, targetId)) {
      showToast(SELF_INTERACTION_ERROR_MESSAGE, 3600, 'warning');
      return { ok: false, error: SELF_INTERACTION_ERROR_MESSAGE };
    }
    const lockKey = `report-modal:${targetId}`;
    if (!mutationLockRef.current.acquire(lockKey)) {
      return { ok: false, error: 'İşlem sürüyor, lütfen bekle.' };
    }

    try {
      const reasonLabel =
        REPORT_CATEGORIES.find((item) => item.id === category)?.label ?? category;

      if (isAuthenticated && user.id) {
        const res = await withTimeout(
          reportUserInSupabase({
            reporterId: user.id,
            targetId,
            matchId: matchId ?? null,
            reason: reasonLabel,
            details: details?.trim() || null,
            alsoBlock,
          }),
          MUTATION_RPC_TIMEOUT_MS,
          'submit_report'
        );
        if (!res.ok) {
          const errMsg = res.error || 'Şikayet gönderilemedi. Lütfen tekrar dene.';
          showToast(errMsg);
          return { ok: false, error: errMsg };
        }
      }

      setReportTarget(null);
      if (alsoBlock) {
        applyPostBlockLocalCleanup(targetId, {
          displayName: targetName,
          matchId: matchId ?? null,
        });
        showToast(REPORT_CONFIRMATION_TOAST);
      } else {
        showToast('Şikayetin alındı. Ekibimiz inceleyecektir.');
      }
      return { ok: true };
    } catch {
      const errMsg = 'Bağlantı zaman aşımına uğradı. Lütfen tekrar dene.';
      showToast(errMsg, 4000, 'warning');
      return { ok: false, error: errMsg };
    } finally {
      mutationLockRef.current.release(lockKey);
    }
  };

  const handleReportInappropriatePhoto = async (profile: {
    id: string;
    displayName?: string;
    firstName?: string;
    photos?: Array<{ src: string }>;
    areaLabel?: string;
  }): Promise<{ ok: boolean; error?: string }> => {
    const targetId = profile.id;
    const currentUid = userRef.current.id || authSession?.userId || user.id;
    if (isSelfInteraction(currentUid, targetId)) {
      showToast(SELF_INTERACTION_ERROR_MESSAGE, 3600, 'warning');
      return { ok: false, error: SELF_INTERACTION_ERROR_MESSAGE };
    }
    const lockKey = `report-photo:${targetId}`;
    if (!mutationLockRef.current.acquire(lockKey)) {
      return { ok: false, error: 'İşlem sürüyor, lütfen bekle.' };
    }

    try {
      const resolvedName =
        profile.displayName?.trim() || profile.firstName?.trim() || 'Engellenen Kullanıcı';
      const resolvedAvatar = profile.photos?.[0]?.src ?? null;

      if (isAuthenticated && user.id) {
        const res = await withTimeout(
          reportUserInSupabase({
            reporterId: user.id,
            targetId,
            matchId: null,
            reason: 'Uygunsuz profil fotoğrafı',
            details: null,
            alsoBlock: true,
          }),
          MUTATION_RPC_TIMEOUT_MS,
          'report_inappropriate_photo'
        );
        if (!res.ok) {
          const errMsg = res.error || 'Şikayet gönderilemedi. Lütfen tekrar dene.';
          showToast(errMsg);
          return { ok: false, error: errMsg };
        }
      }

      applyPostBlockLocalCleanup(targetId, {
        displayName: resolvedName,
        avatarUrl: resolvedAvatar,
        areaLabel: profile.areaLabel ?? '',
      });
      showToast('Uygunsuz fotoğraf bildirildi ve kullanıcı engellendi.');
      return { ok: true };
    } catch {
      const errMsg = 'Bağlantı zaman aşımına uğradı. Lütfen tekrar dene.';
      showToast(errMsg, 4000, 'warning');
      return { ok: false, error: errMsg };
    } finally {
      mutationLockRef.current.release(lockKey);
    }
  };

  const handleBlockMeetupRequestsFromRadar = async (profile: {
    id: string;
    displayName?: string;
    firstName?: string;
    photos?: Array<{ src: string }>;
    areaLabel?: string;
  }): Promise<{ ok: boolean; error?: string }> => {
    const targetId = profile.id;
    const currentUid = userRef.current.id || authSession?.userId || user.id;
    if (isSelfInteraction(currentUid, targetId)) {
      showToast(SELF_INTERACTION_ERROR_MESSAGE, 3600, 'warning');
      return { ok: false, error: SELF_INTERACTION_ERROR_MESSAGE };
    }
    const lockKey = `mute-radar:${targetId}`;
    if (!mutationLockRef.current.acquire(lockKey)) {
      return { ok: false, error: 'İşlem sürüyor, lütfen bekle.' };
    }

    try {
      const resolvedName =
        profile.displayName?.trim() || profile.firstName?.trim() || 'Kullanıcı';
      const resolvedAvatar = profile.photos?.[0]?.src ?? null;

      if (isAuthenticated && user.id) {
        const res = await withTimeout(
          blockMeetupRequestsFromUserRpc(targetId),
          MUTATION_RPC_TIMEOUT_MS,
          'block_meetup_requests_radar'
        );
        if (!res.ok) {
          const errMsg = res.error ?? 'Tanışma istekleri engellenemedi. Lütfen tekrar dene.';
          showToast(errMsg, 4400, 'warning');
          return { ok: false, error: errMsg };
        }
      }

      setMutedRequesterRecords((prev) => {
        if (prev.some((item) => item.id === targetId)) return prev;
        return [
          {
            id: targetId,
            displayName: resolvedName,
            avatarUrl: resolvedAvatar,
            areaLabel: profile.areaLabel ?? '',
            createdAt: new Date().toISOString(),
          },
          ...prev,
        ];
      });

      // Advance the Radar card via mutedRadarIds and purge from Undo stack so "Geri Al" can NEVER restore a muted user
      setMutedRadarIds((prev) => (prev.includes(targetId) ? prev : [...prev, targetId]));
      setSkippedHistory((prev) => removeProfileFromUndoStack(prev, targetId));
      setPassedIds((prev) => removeIdFromUndoIds(prev, targetId));
      showToast('Bu kullanıcıdan gelen tanışma istekleri engellendi.');
      return { ok: true };
    } catch {
      const errMsg = 'Bağlantı zaman aşımına uğradı. Lütfen tekrar dene.';
      showToast(errMsg, 4400, 'warning');
      return { ok: false, error: errMsg };
    } finally {
      mutationLockRef.current.release(lockKey);
    }
  };

  const handleReportRadarProfile = (profile: {
    id: string;
    displayName?: string;
    firstName?: string;
  }) => {
    const currentUid = userRef.current.id || authSession?.userId || user.id;
    if (isSelfInteraction(currentUid, profile.id)) {
      showToast(SELF_INTERACTION_ERROR_MESSAGE, 3600, 'warning');
      return;
    }
    setReportTarget({
      id: profile.id,
      name: profile.displayName?.trim() || profile.firstName?.trim() || 'Kullanıcı',
    });
  };

  const handleBlockRadarProfile = async (profile: {
    id: string;
    displayName?: string;
    firstName?: string;
    photos?: Array<{ src: string }>;
    areaLabel?: string;
  }): Promise<{ ok: boolean; error?: string }> => {
    const targetId = profile.id;
    const currentUid = userRef.current.id || authSession?.userId || user.id;
    if (isSelfInteraction(currentUid, targetId)) {
      showToast(SELF_INTERACTION_ERROR_MESSAGE, 3600, 'warning');
      return { ok: false, error: SELF_INTERACTION_ERROR_MESSAGE };
    }
    const lockKey = `block-radar:${targetId}`;
    if (!mutationLockRef.current.acquire(lockKey)) {
      return { ok: false, error: 'İşlem sürüyor, lütfen bekle.' };
    }

    try {
      const resolvedName =
        profile.displayName?.trim() || profile.firstName?.trim() || 'Engellenen Kullanıcı';
      const resolvedAvatar = profile.photos?.[0]?.src ?? null;

      if (isAuthenticated && user.id) {
        const res = await withTimeout(
          blockUserInSupabase({
            reporterId: user.id,
            targetId,
          }),
          MUTATION_RPC_TIMEOUT_MS,
          'block_radar_profile'
        );
        if (!res.ok) {
          const errMsg = res.error || 'Kullanıcı engellenemedi. Lütfen tekrar dene.';
          showToast(errMsg);
          return { ok: false, error: errMsg };
        }
      }

      applyPostBlockLocalCleanup(targetId, {
        displayName: resolvedName,
        avatarUrl: resolvedAvatar,
        areaLabel: profile.areaLabel ?? '',
      });
      showToast('Kullanıcı engellendi.');
      return { ok: true };
    } catch {
      const errMsg = 'Bağlantı zaman aşımına uğradı. Lütfen tekrar dene.';
      showToast(errMsg, 4000, 'warning');
      return { ok: false, error: errMsg };
    } finally {
      mutationLockRef.current.release(lockKey);
    }
  };

  const handleUnmuteMeetupRequester = async (targetUserId: string) => {
    const lockKey = `unmute:${targetUserId}`;
    if (!mutationLockRef.current.acquire(lockKey)) return;
    try {
      const previousSnapshot = mutedRequesterRecords;
      setMutedRequesterRecords((prev) => prev.filter((item) => item.id !== targetUserId));
      setMutedRadarIds((prev) => removeIdFromUndoIds(prev, targetUserId));

      if (isAuthenticated && user.id) {
        try {
          const res = await withTimeout(
            unmuteMeetupRequesterInSupabase(user.id, targetUserId),
            MUTATION_RPC_TIMEOUT_MS,
            'unmute_meetup_requester'
          );
          if (!res.ok) {
            setMutedRequesterRecords(previousSnapshot);
            setMutedRadarIds((prev) => (prev.includes(targetUserId) ? prev : [...prev, targetUserId]));
            showToast(
              res.error ?? 'Tanışma isteği engeli kaldırılamadı. Lütfen tekrar dene.',
              4200,
              'warning'
            );
            return;
          }
        } catch {
          setMutedRequesterRecords(previousSnapshot);
          setMutedRadarIds((prev) => (prev.includes(targetUserId) ? prev : [...prev, targetUserId]));
          showToast('Bağlantı zaman aşımına uğradı. Lütfen tekrar dene.', 4200, 'warning');
          return;
        }
      }
      showToast('Tanışma isteği engeli kaldırıldı.');
    } finally {
      mutationLockRef.current.release(lockKey);
    }
  };

  const handleUpdateProfile = async (
    updates: Partial<CurrentUserProfile>
  ): Promise<{ ok: boolean; error?: string }> => {
    if (profileUpdateInFlightRef.current) {
      return { ok: false, error: 'Profil kaydediliyor, lütfen bekle.' };
    }
    profileUpdateInFlightRef.current = true;
    try {
      const resolvedSupabaseUserId = toSupabaseUuid(userRef.current.id || authSession?.userId || '');
      const { city: _ignoredCity, district: _ignoredDistrict, ...safeUpdates } = updates;
      void _ignoredCity;
      void _ignoredDistrict;
      const previousBirthDate = userRef.current.birthDate?.trim() || '';
      const candidateNextBirthDate =
        typeof safeUpdates.birthDate === 'string' ? safeUpdates.birthDate.trim() : '';
      const isSettingInitialBirthDate =
        !previousBirthDate && /^\d{4}-\d{2}-\d{2}$/.test(candidateNextBirthDate);

      const resolvedIntent: IntentId =
        (typeof safeUpdates.intent === 'string' && safeUpdates.intent.trim()
          ? safeUpdates.intent
          : userRef.current.intent || 'coffee') as IntentId;

      const nextUser: CurrentUserProfile = {
        ...userRef.current,
        ...safeUpdates,
        intent: resolvedIntent,
        liveNote:
          typeof safeUpdates.liveNote === 'string'
            ? safeUpdates.liveNote.slice(0, 90)
            : userRef.current.liveNote.slice(0, 90),
        birthDate: previousBirthDate || (isSettingInitialBirthDate ? candidateNextBirthDate : undefined),
        id: resolvedSupabaseUserId || userRef.current.id,
      };

      const previousPhotoUrls = [
        ...userRef.current.photos.map((photo) => photo.src),
        authSession?.avatarUrl ?? null,
        ...(authSession?.photoUrls ?? []),
      ];

      if (isAuthenticated) {
        const res = await withTimeout(
          updateUserProfileInSupabase(nextUser, 'area', {
            allowInitialBirthDate: isSettingInitialBirthDate,
            previousPhotoUrls,
          }),
          MUTATION_RPC_TIMEOUT_MS,
          'update_user_profile'
        );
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
        city: nextUser.city ?? null,
        district: nextUser.district ?? null,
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

      showToast('Profilin güncellendi!');
      return { ok: true };
    } catch {
      const errMsg = 'Bağlantı zaman aşımına uğradı. Lütfen tekrar dene.';
      showToast(`Değişiklikler kaydedilemedi: ${errMsg}`, 4200, 'warning');
      return { ok: false, error: errMsg };
    } finally {
      profileUpdateInFlightRef.current = false;
    }
  };

  const handleHydrateProfile = useCallback((hydrated: Partial<CurrentUserProfile>) => {
    setUser((prev) => {
      const next = { ...prev, ...hydrated };
      userRef.current = next;
      return next;
    });
  }, []);

  const syncBrowserUrlForTab = useCallback((nextTab: AppTab, nextMatchId?: string | null) => {
    if (typeof window === 'undefined' || !window.history?.replaceState) return;
    try {
      const nextUrl = buildTabRouteUrl(window.location.href, nextTab, nextMatchId);
      const currentRelative = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      if (currentRelative !== nextUrl) {
        window.history.replaceState(window.history.state, '', nextUrl);
      }
    } catch {
      // ignore restricted history API errors
    }
  }, []);

  const handleRequestTabSwitch = (nextTab: AppTab) => {
    if (nextTab === activeTab) {
      if (nextTab === 'profile') {
        setProfileRetapSeq((prev) => prev + 1);
      }
      return;
    }
    if (activeTab === 'profile' && profileEditDirtyRef.current) {
      setPendingTabSwitch(nextTab);
      return;
    }
    if (nextTab !== 'chat' && activeMatchIdRef.current) {
      setActiveMatchId(null);
    }
    syncBrowserUrlForTab(nextTab, nextTab === 'chat' ? activeMatchIdRef.current : null);
    setActiveTab(nextTab);
  };

  const handleChangeTheme = useCallback(
    (next: ThemePreference) => {
      setThemePreference(next);
      const uid = userRef.current.id || authSession?.userId;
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

  const handleSelectIntentFilter = useCallback(
    (nextCategory: IntentFilter) => {
      intentFilterRef.current = nextCategory;
      setIntentFilter(nextCategory);
      const uid = userRef.current.id || authSession?.userId;
      if (uid) {
        savePersistedUserPrefs(uid, { radarIntentFilter: nextCategory });
      }
      // RADAR-03: Immediately invalidate older fetches, clear stale cards, and show skeleton
      radarFetchSeqRef.current += 1;
      setProfiles([]);
      if (isVisibleRef.current) {
        setIsRadarLoading(true);
        void refreshNearbyProfiles({
          force: true,
          showLoading: true,
          syncOwnFirst: false,
          categoryOverride: nextCategory,
        });
      } else {
        setIsRadarLoading(false);
      }
    },
    [authSession?.userId, refreshNearbyProfiles]
  );

  const refreshAccountStatus = useCallback(async () => {
    if (!isAuthenticated) return;
    const status = await checkMyAccountStatusRpc();
    if (status && typeof status.has_password === 'boolean') {
      setHasPassword(status.has_password);
    }
  }, [isAuthenticated]);

  const handleLogout = async () => {
    const previousUserId = user.id;
    cancelPendingStartupCache();
    clearStartupCache();
    clearOAuthIntent();
    void clearAppBadge();
    if (isAuthenticated && previousUserId) {
      await Promise.allSettled([
        setActiveChatScreenRpc(null),
        heartbeatMyPresenceRpc(false),
        clearMyLocationInSupabase(previousUserId),
      ]);
      await signOutAccount();
    }
    resetClientSessionState(previousUserId);
    setHasPassword(true);
    setActiveTab('radar');
    showToast('Oturum kapatıldı.');
  };

  const handleUnfreezeAccount = async (): Promise<{ ok: boolean; error?: string }> => {
    const lockKey = 'account-lifecycle';
    if (!mutationLockRef.current.acquire(lockKey)) {
      return { ok: false, error: 'İşlem devam ediyor, lütfen bekle.' };
    }
    try {
      const res = await setAccountFrozenRpc(false);
      if (!res.ok) {
        const errMsg = res.error ?? 'Hesabın şu an aktifleştirilemedi. Lütfen tekrar dene.';
        showToast(errMsg);
        return { ok: false, error: errMsg };
      }

      if (authSession) {
        const nextGateState = await hydrateLiveUserData(authSession);
        if (
          nextGateState === 'FROZEN' ||
          nextGateState === 'STATUS_UNAVAILABLE' ||
          nextGateState === 'UNAUTHENTICATED'
        ) {
          const errMsg = 'Hesap durumun henüz doğrulanamadı. Lütfen tekrar dene.';
          showToast(errMsg, 4200, 'warning');
          return { ok: false, error: errMsg };
        }
        writeAccountFrozenSyncState(user.id || authSession.userId, false);
      } else {
        setAccountGateState('ACTIVE');
      }
      showToast('Hesabın yeniden aktifleştirildi. Tekrar hoş geldin!');
      return { ok: true };
    } finally {
      mutationLockRef.current.release(lockKey);
    }
  };

  const handleDeactivateAccount = async (mode: 'freeze' | 'delete'): Promise<boolean> => {
    const lockKey = 'account-lifecycle';
    if (!mutationLockRef.current.acquire(lockKey)) return false;

    try {
      if (mode === 'freeze') {
        if (isAuthenticated && user.id) {
          const freezeRes = await setAccountFrozenRpc(true);
          if (!freezeRes.ok) {
            showToast(freezeRes.error ?? 'Hesabın şu an dondurulamadı. Lütfen tekrar dene.');
            return false;
          }
          // PUSH-01: Delete ONLY the current device's push endpoint & unsubscribe locally (bounded, non-blocking)
          try {
            await withTimeout(
              unsubscribeFromPushNotifications(user.id),
              1500,
              'freeze_push_unsubscribe'
            ).catch(() => undefined);
          } catch {
            // Never block account deactivation on push cleanup errors
          }
          await clearMyLocationInSupabase(user.id);
          writeAccountFrozenSyncState(user.id, true);
        }
        applyLocalFrozenAccountState();
        showToast('Hesabın geçici olarak donduruldu. Görünürlüğün ve konumun kapatıldı.');
        return true;
      }

      // Hard Delete: call verified server API `/api/account/delete` (RPC + Storage + auth.users)
      const previousUserId = user.id;
      if (isAuthenticated && previousUserId) {
        const delRes = await deleteAccountProfileAndSignOut(previousUserId);
        if (!delRes.ok) {
          showToast(delRes.error ?? 'Hesabın şu an silinemedi. Lütfen tekrar dene.');
          return false;
        }
      }
      cancelPendingStartupCache();
      clearStartupCache();
      clearOAuthIntent();
      void clearAppBadge();
      resetClientSessionState(previousUserId);
      setHasPassword(true);
      setActiveTab('radar');
      showToast('Hesabın ve tüm verilerin kalıcı olarak silindi.');
      return true;
    } finally {
      mutationLockRef.current.release(lockKey);
    }
  };

  const blockedUsersSummary = useMemo(
    () => buildBlockedUsersSummary(blockedIds, blockedUserRecords, profiles, matches),
    [blockedIds, blockedUserRecords, profiles, matches]
  );

  const mutedMeetupRequestersSummary = useMemo(
    () =>
      mutedRequesterRecords.map((rec) => {
        const matchedProfile = profiles.find((p) => p.id === rec.id);
        const matchedThread = matches.find((m) => m.profileId === rec.id);
        return {
          id: rec.id,
          displayName:
            rec.displayName && rec.displayName !== 'Engellenen Kullanıcı'
              ? rec.displayName
              : matchedProfile?.firstName?.trim() ||
                matchedThread?.displayName?.trim() ||
                'Kullanıcı',
          avatarUrl:
            rec.avatarUrl ??
            matchedProfile?.photos?.[0]?.src ??
            matchedThread?.avatarSrc ??
            null,
          areaLabel: rec.areaLabel || matchedProfile?.areaLabel || '',
        };
      }),
    [mutedRequesterRecords, profiles, matches]
  );

  const isChatRoomOpen =
    activeTab === 'chat' && Boolean(activeMatchId && matches.some((m) => m.id === activeMatchId));

  const isMainAppShell =
    !authLoading &&
    !passwordRecoveryMode &&
    Boolean(authSession) &&
    accountGateState === 'ACTIVE' &&
    !pendingPhotoSetup &&
    Boolean(user.onboardingCompleted);

  const sidebarResolvingLocation = isLocating || isRefreshingLocation;
  const sidebarLocationLabel = sidebarResolvingLocation
    ? 'Konum...'
    : (normalizeTurkishCityName(liveLocationLabel.split(',')[0]?.trim()) ?? 'Konum Aktif');
  const sidebarVisibilityLocked = isVisibilityToggling || isLocating;

  return (
    <div
      className={`fixed inset-0 sm:static h-[100dvh] min-h-[100dvh] w-full max-w-[100vw] overflow-hidden bg-white dark:bg-[#0e0f17] sm:bg-[#EAEFF5] dark:sm:bg-[#050710] sm:bg-[radial-gradient(circle_at_top_left,_rgba(0,229,255,0.08),_transparent_45%),radial-gradient(circle_at_bottom_right,_rgba(236,72,153,0.08),_transparent_45%)] dark:sm:bg-[radial-gradient(circle_at_top_left,_rgba(0,229,255,0.09),_transparent_45%),radial-gradient(circle_at_bottom_right,_rgba(236,72,153,0.09),_transparent_45%)] flex flex-col sm:items-center sm:justify-center sm:py-4 ${
        isMainAppShell
          ? 'lg:fixed lg:inset-0 lg:w-full lg:max-w-none lg:h-screen lg:min-h-screen lg:py-0 lg:items-stretch lg:justify-start lg:bg-white dark:lg:bg-[#0b0d17] lg:bg-none dark:lg:bg-none'
          : 'lg:fixed lg:inset-0 lg:w-full lg:max-w-none lg:h-screen lg:min-h-screen lg:py-0 lg:items-stretch lg:justify-start lg:bg-[#F5F7FA] dark:lg:bg-[#070913] lg:bg-none dark:lg:bg-none'
      }`}
    >
      {showLaunchSplash && <SplashScreen onFinish={() => setShowLaunchSplash(false)} />}

      <div
        className={`relative w-full flex-1 min-h-0 h-full sm:flex-none sm:max-w-[430px] sm:h-[min(860px,calc(100dvh-2rem))] sm:rounded-[32px] bg-white dark:bg-[#0e0f17] sm:border sm:border-slate-200/90 dark:sm:border-white/10 sm:shadow-[0_24px_80px_rgba(15,23,42,0.12)] dark:sm:shadow-[0_24px_80px_rgba(0,0,0,0.75)] flex flex-col overflow-hidden ${
          isMainAppShell
            ? 'lg:flex-1 lg:w-full lg:max-w-none lg:h-full lg:rounded-none lg:border-0 lg:shadow-none dark:lg:shadow-none lg:flex-row lg:bg-[#F5F7FA] dark:lg:bg-[#070913]'
            : 'lg:flex-1 lg:w-full lg:max-w-none lg:h-full lg:rounded-none lg:border-0 lg:shadow-none dark:lg:shadow-none lg:bg-[#F5F7FA] dark:lg:bg-[#070913]'
        }`}
      >
        {isMainAppShell && (
          <aside
            data-testid="desktop-sidebar"
            aria-label="Ana menü"
            className="hidden lg:flex lg:flex-col lg:w-[260px] lg:shrink-0 lg:border-r lg:border-slate-200 dark:lg:border-white/10 lg:bg-white dark:lg:bg-[#0b0d17] lg:z-30 lg:select-none"
          >
            {/* Top: Matte Brand Logo + Wordmark */}
            <div className="px-5 pt-6 pb-5 border-b border-slate-900/[0.06] dark:border-white/[0.06] flex items-center gap-3 shrink-0">
              <img
                src="/assets/aistudio/Designer_7002221c.png"
                alt="Karşılaş"
                width={38}
                height={38}
                loading="eager"
                decoding="async"
                draggable={false}
                className="w-9 h-9 object-contain bg-transparent shadow-none shrink-0 pointer-events-none select-none"
              />
              <span className="text-[20px] font-bold tracking-tight text-slate-900 dark:text-[#F8FAFC] truncate">
                Karşılaş
              </span>
            </div>

            {/* Middle: Vertical Primary Navigation */}
            <nav
              aria-label="Masaüstü gezinme"
              className="flex-1 min-h-0 px-3 py-4 space-y-1.5 overflow-y-auto"
            >
              {(
                [
                  { id: 'radar', label: 'Radar', Icon: Radio },
                  { id: 'chat', label: 'Sohbetler', Icon: MessageCircle },
                  { id: 'notifications', label: 'Bildirimler', Icon: Bell },
                  { id: 'profile', label: 'Profil', Icon: null },
                ] as const
              ).map(({ id, label, Icon }) => {
                const active = activeTab === id;
                const isProfileTab = id === 'profile';
                const profileLabel = user.firstName?.trim() || 'Profil';
                const badgeCount =
                  id === 'chat'
                    ? totalUnreadCount
                    : id === 'notifications'
                      ? unreadNotificationsCount
                      : 0;
                return (
                  <button
                    key={id}
                    type="button"
                    data-testid={`desktop-nav-tab-${id}`}
                    aria-current={active ? 'page' : undefined}
                    onClick={() => handleRequestTabSwitch(id)}
                    className={`w-full min-h-[46px] px-3.5 rounded-xl flex items-center justify-between gap-3 text-sm transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/80 dark:focus-visible:ring-[#00E5FF]/80 ${
                      active
                        ? 'bg-slate-100 dark:bg-white/[0.08] text-slate-950 dark:text-[#F8FAFC] font-bold'
                        : 'text-slate-600 dark:text-[#94A3B8] hover:bg-slate-100/75 dark:hover:bg-white/[0.05] hover:text-slate-900 dark:hover:text-[#F8FAFC] font-semibold'
                    }`}
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      {isProfileTab ? (
                        <span
                          className={`w-6 h-6 aspect-square shrink-0 rounded-full overflow-hidden flex items-center justify-center bg-slate-200 dark:bg-[#161C34] ${
                            active
                              ? 'ring-2 ring-slate-900 dark:ring-white ring-offset-1 ring-offset-white dark:ring-offset-[#0b0d17]'
                              : 'ring-1 ring-slate-300/90 dark:ring-white/25'
                          }`}
                        >
                          <UserAvatar
                            photos={user.photos}
                            avatarId={user.selectedAvatarId}
                            gender={user.gender}
                            alt={profileLabel}
                            className="w-full h-full object-cover"
                          />
                        </span>
                      ) : (
                        Icon && (
                          <Icon
                            className="w-5 h-5 shrink-0 pointer-events-none"
                            strokeWidth={active ? 2.35 : 1.9}
                            aria-hidden="true"
                          />
                        )
                      )}
                      <span className="truncate">{label}</span>
                    </span>

                    {badgeCount > 0 && (
                      <span
                        data-testid={`desktop-nav-badge-${id}`}
                        className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#EC4899] text-white text-[11px] font-bold leading-none flex items-center justify-center tabular-nums shrink-0"
                      >
                        {formatChatUnreadBadgeCount(badgeCount)}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            {/* Bottom: Compact City Badge + Location Visibility Toggle */}
            <div className="p-3.5 border-t border-slate-900/[0.06] dark:border-white/[0.06] space-y-2 shrink-0">
              <button
                type="button"
                data-testid="desktop-sidebar-location-btn"
                aria-label="Konumu yenile"
                aria-busy={sidebarResolvingLocation}
                disabled={sidebarResolvingLocation}
                onClick={() => void handleRefreshLocation()}
                title={sidebarResolvingLocation ? 'Konum alınıyor...' : liveLocationLabel}
                className="w-full min-h-[38px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200/80 dark:bg-[#101426] dark:hover:bg-[#161C34] border border-slate-200 dark:border-white/12 text-xs font-semibold text-slate-800 dark:text-[#F1F5F9] flex items-center gap-2 transition-colors cursor-pointer disabled:cursor-wait"
              >
                {sidebarResolvingLocation ? (
                  <Loader2
                    className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF] shrink-0 animate-spin"
                    strokeWidth={2.2}
                  />
                ) : (
                  <MapPin
                    className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF] shrink-0"
                    strokeWidth={2.2}
                  />
                )}
                <span className="truncate">{sidebarLocationLabel}</span>
              </button>

              <button
                type="button"
                data-testid="desktop-sidebar-visibility-toggle"
                disabled={sidebarVisibilityLocked}
                aria-pressed={isVisible}
                aria-busy={sidebarVisibilityLocked}
                aria-label={
                  isVisible ? 'Konum açık, kapatmak için dokun' : 'Konum kapalı, açmak için dokun'
                }
                onClick={() => {
                  if (sidebarVisibilityLocked) return;
                  if (isVisible) {
                    void handleDeactivateVisibility();
                  } else {
                    void handleActivateVisibility();
                  }
                }}
                className={`w-full min-h-[38px] px-3 rounded-xl border text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-70 disabled:cursor-wait ${
                  isVisible
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100/70 dark:bg-[#0D1E1B] dark:border-emerald-500/40 dark:text-emerald-400 dark:hover:bg-[#112723]'
                    : 'bg-rose-50 border-rose-200 text-rose-700 hover:bg-rose-100/70 dark:bg-[#1E1018] dark:border-rose-500/35 dark:text-rose-300 dark:hover:bg-[#2A1420]'
                }`}
              >
                {sidebarVisibilityLocked ? (
                  <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" strokeWidth={2.2} />
                ) : isVisible ? (
                  <MapPin className="w-3.5 h-3.5 shrink-0" strokeWidth={2.2} />
                ) : (
                  <MapPinOff className="w-3.5 h-3.5 shrink-0" strokeWidth={2.2} />
                )}
                <span>{isVisible ? 'Konum Açık' : 'Konum Kapalı'}</span>
              </button>
            </div>
          </aside>
        )}

        <div className="relative flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">
          <OfflineIndicator />
          <InAppBrowserBanner />
          <TopInstallBanner isSplashActive={showLaunchSplash} />

          {accountGateState === 'ACTIVE' && (
            <TopNotificationBanner
              banner={topBanner}
              onClick={handleClickTopBanner}
              onDismiss={() => setTopBanner(null)}
            />
          )}

          {toastMessage && (
            <div
              role={toastTone === 'warning' ? 'alert' : 'status'}
              aria-live={toastTone === 'warning' ? 'assertive' : 'polite'}
              data-testid="app-toast"
              data-toast-tone={toastTone}
              className={`pointer-events-none fixed sm:absolute inset-x-4 z-[150] flex justify-center animate-toast-enter ${
                isChatRoomOpen
                  ? 'top-[calc(env(safe-area-inset-top)+12px)]'
                  : 'top-[calc(env(safe-area-inset-top)+84px)] sm:top-[88px]'
              } lg:fixed lg:top-5 lg:right-6 lg:left-auto lg:translate-x-0 lg:w-auto lg:justify-end`}
            >
              <div
                className={`max-w-[396px] rounded-2xl backdrop-blur-md px-4 py-2.5 text-xs font-semibold shadow-lg text-center leading-relaxed flex items-center gap-2 ${
                  toastTone === 'warning'
                    ? 'bg-amber-50/95 dark:bg-[#23190B]/95 border border-amber-400/80 dark:border-amber-400/55 text-amber-950 dark:text-amber-100 shadow-amber-900/20 dark:shadow-black/70 text-left'
                    : 'bg-white/95 dark:bg-[#101426]/95 border border-slate-200 dark:border-[#00E5FF]/35 text-slate-900 dark:text-[#F8FAFC] shadow-slate-900/10 dark:shadow-black/50'
                }`}
              >
                {toastTone === 'warning' && (
                  <AlertTriangle
                    className="w-4 h-4 text-amber-600 dark:text-amber-300 shrink-0"
                    strokeWidth={2.3}
                    aria-hidden="true"
                  />
                )}
                <span>{toastMessage}</span>
              </div>
            </div>
          )}

        {authLoading ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-3.5 bg-[#F5F7FA] dark:bg-[#070913]">
            <div className="w-[92px] h-[92px] rounded-[23px] shadow-neon-dual overflow-hidden flex items-center justify-center">
              <img
                src="/logo.png"
                alt="Karşılaş"
                className="w-full h-full object-cover scale-[1.03] block"
              />
            </div>
            <p className="text-xs text-slate-500 dark:text-[#94A3B8]">Oturum kontrol ediliyor...</p>
          </div>
        ) : passwordRecoveryMode ? (
          <Suspense fallback={SCREEN_SUSPENSE_FALLBACK}>
            <PasswordRecoveryScreen
              onSuccess={handlePasswordRecoverySuccess}
              onCancelToLogin={handleCancelPasswordRecovery}
            />
          </Suspense>
        ) : pendingEmailVerification ? (
          <Suspense fallback={SCREEN_SUSPENSE_FALLBACK}>
            <EmailOtpVerificationScreen
              email={pendingEmailVerification.email}
              signupDraft={pendingEmailVerification.signupDraft}
              onBeginVerify={() => {
                isSigningUpRef.current = true;
              }}
              onVerifyFailed={() => {
                isSigningUpRef.current = false;
              }}
              onVerified={(session) => void handleSignedUp(session)}
              onUseDifferentEmail={() => {
                isSigningUpRef.current = false;
                pendingPhotoSetupRef.current = false;
                setPendingPhotoSetup(false);
                setPendingEmailVerification(null);
                setAuthSession(null);
                setAuthInitialTab('signup');
                setIntroDone(true);
                if (isSupabaseConfigured) {
                  void supabase.auth.signOut().catch(() => undefined);
                }
              }}
            />
          </Suspense>
        ) : !authSession && !introDone && !recoveryAuthError ? (
          <Suspense fallback={SCREEN_SUSPENSE_FALLBACK}>
            <IntroOnboardingScreen onComplete={handleCompleteIntro} />
          </Suspense>
        ) : !authSession ? (
          <Suspense fallback={SCREEN_SUSPENSE_FALLBACK}>
            <AuthScreen
              initialTab={authInitialTab}
              initialError={recoveryAuthError}
              onClearInitialError={() => setRecoveryAuthError(null)}
              signupsEnabled={appConfig.signups_enabled}
              maintenanceMessage={appConfig.maintenance_message}
              onAuthenticated={(session) => void handleAuthenticated(session)}
              onSignedUp={(session) => void handleSignedUp(session)}
              onRequireEmailVerification={(email, signupDraft) => {
                const cleanEmail = email.trim();
                if (!cleanEmail) return;
                isSigningUpRef.current = false;
                pendingPhotoSetupRef.current = false;
                setPendingPhotoSetup(false);
                setIntroDone(true);
                setPendingEmailVerification({ email: cleanEmail, signupDraft });
              }}
              onBeginSignUp={() => {
                isSigningUpRef.current = true;
              }}
              onSignUpFailed={() => {
                isSigningUpRef.current = false;
              }}
            />
          </Suspense>
        ) : accountGateState === 'VERIFYING' ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-3.5 bg-[#F5F7FA] dark:bg-[#070913]">
            <div className="w-[92px] h-[92px] rounded-[23px] shadow-neon-dual overflow-hidden flex items-center justify-center">
              <img
                src="/logo.png"
                alt="Karşılaş"
                className="w-full h-full object-cover scale-[1.03] block"
              />
            </div>
            <p className="text-xs text-slate-500 dark:text-[#94A3B8]">
              Hesap durumu doğrulanıyor...
            </p>
          </div>
        ) : accountGateState === 'STATUS_UNAVAILABLE' ? (
          <div className="flex-1 flex flex-col items-center justify-center px-6 text-center gap-4 bg-[#F5F7FA] dark:bg-[#070913]">
            <div className="w-[76px] h-[76px] rounded-[20px] shadow-neon-dual overflow-hidden flex items-center justify-center">
              <img
                src="/logo.png"
                alt="Karşılaş"
                className="w-full h-full object-cover scale-[1.03] block"
              />
            </div>
            <div className="space-y-1.5 max-w-xs">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Hesap durumu doğrulanamadı
              </h2>
              <p className="text-xs leading-relaxed text-slate-500 dark:text-[#94A3B8]">
                Sunucuyla bağlantı kurulamadı. İnternet bağlantını kontrol edip tekrar dene.
              </p>
            </div>
            <div className="flex flex-col w-full max-w-xs gap-2.5 pt-1">
              <button
                type="button"
                disabled={accountStatusRetrying}
                onClick={async () => {
                  if (!authSession || accountStatusRetrying) return;
                  setAccountStatusRetrying(true);
                  try {
                    await hydrateLiveUserData(authSession);
                  } finally {
                    setAccountStatusRetrying(false);
                  }
                }}
                className="w-full py-3 rounded-2xl text-sm font-semibold text-white bg-gradient-to-r from-[#FF4F87] to-[#8A4FFF] disabled:opacity-60 cursor-pointer"
              >
                {accountStatusRetrying ? 'Kontrol ediliyor...' : 'Tekrar Dene'}
              </button>
              <button
                type="button"
                disabled={accountStatusRetrying}
                onClick={() => void handleLogout()}
                className="w-full py-2.5 rounded-2xl text-xs font-medium text-slate-600 dark:text-slate-300 bg-slate-200/70 dark:bg-white/10 disabled:opacity-60 cursor-pointer"
              >
                Çıkış Yap
              </button>
            </div>
          </div>
        ) : accountGateState === 'FROZEN' ? (
          <Suspense fallback={SCREEN_SUSPENSE_FALLBACK}>
            <FrozenAccountScreen
              displayName={user.firstName}
              onUnfreeze={handleUnfreezeAccount}
              onSignOut={() => void handleLogout()}
            />
          </Suspense>
        ) : !canAccessProfileSetupWithSession(authSession) ? (
          <Suspense fallback={SCREEN_SUSPENSE_FALLBACK}>
            <AuthScreen
              initialTab={authInitialTab}
              initialError={recoveryAuthError}
              onClearInitialError={() => setRecoveryAuthError(null)}
              signupsEnabled={appConfig.signups_enabled}
              maintenanceMessage={appConfig.maintenance_message}
              onAuthenticated={(session) => void handleAuthenticated(session)}
              onSignedUp={(session) => void handleSignedUp(session)}
              onRequireEmailVerification={(email, signupDraft) => {
                isSigningUpRef.current = false;
                pendingPhotoSetupRef.current = false;
                setPendingPhotoSetup(false);
                setIntroDone(true);
                setPendingEmailVerification({ email, signupDraft });
              }}
              onBeginSignUp={() => {
                isSigningUpRef.current = true;
              }}
              onSignUpFailed={() => {
                isSigningUpRef.current = false;
              }}
            />
          </Suspense>
        ) : pendingPhotoSetup ? (
          <Suspense fallback={SCREEN_SUSPENSE_FALLBACK}>
            <ProfilePhotoSetupScreen
              session={authSession}
              onComplete={(updatedSession, count) =>
                handleCompletePhotoSetup(updatedSession, count)
              }
            />
          </Suspense>
        ) : accountGateState === 'NOT_REGISTERED' ||
          accountGateState === 'ONBOARDING_REQUIRED' ||
          !user.onboardingCompleted ? (
          <SectionErrorBoundary resetKey={`onboarding:${user.id}`} sectionLabel="Kurulum ekranı">
            <Suspense fallback={SCREEN_SUSPENSE_FALLBACK}>
              <OnboardingFlow
                initialUser={user}
                useSupabaseStorage={true}
                needsConsentConfirmation={needsOnboardingConsent}
                onComplete={(completedUser) => handleCompleteOnboarding(completedUser)}
              />
            </Suspense>
          </SectionErrorBoundary>
        ) : (
          <>
            <div
              className={`flex-1 min-h-0 flex flex-col overflow-hidden ${
                isChatRoomOpen
                  ? 'pb-0'
                  : 'pb-[calc(53px+max(10px,calc(env(safe-area-inset-bottom)-10px)))] sm:pb-0 lg:pb-0'
              }`}
            >
              {activeTab === 'radar' && (
                <SectionErrorBoundary
                  resetKey={`radar:${user.id}:${radarScope}`}
                  sectionLabel="Radar"
                >
                  <RadarScreen
                    isVisible={isVisible}
                    liveLocationLabel={liveLocationLabel}
                    isLocating={isLocating}
                    isLoadingRadar={isRadarLoading}
                    isVisibilityToggling={isVisibilityToggling}
                    isRefreshingLocation={isRefreshingLocation}
                    isRefreshingRadar={isRefreshingRadar}
                    locationPermissionDenied={locationPermissionDenied}
                    locationUnavailable={locationUnavailable}
                    nearbyActiveCount={nearbyActiveCount}
                    nearbyCountPermission={nearbyCountPermission}
                    radarScope={radarScope}
                    intentFilter={intentFilter}
                    queue={discoveryQueue}
                    showMixedGenderFallbackHint={showMixedGenderFallbackHint}
                    canRewind={canRewindRadar}
                    proximityToast={proximityToast}
                    onActivateVisibility={() => handleActivateVisibility()}
                    onDeactivateVisibility={() => handleDeactivateVisibility()}
                    onRefreshLocation={() => void handleRefreshLocation()}
                    onRetryLocationPermission={handleRetryLocationPermission}
                    onRequestCountLocationPermission={() => void handleRequestCountLocationPermission()}
                    onSelectRadarScope={(nextScope) => void handleSelectRadarScope(nextScope)}
                    onSelectIntentFilter={handleSelectIntentFilter}
                    onPass={(id) => handlePass(id)}
                    onWave={(id) => handleWave(id)}
                    onRewind={() => handleRewindLastPass()}
                    onRefreshQueue={() => handleRefreshRadar()}
                    onBlockMeetupRequests={(profile) => handleBlockMeetupRequestsFromRadar(profile)}
                    onReportProfile={(profile) => handleReportRadarProfile(profile)}
                    onBlockProfile={(profile) => handleBlockRadarProfile(profile)}
                    onReportInappropriatePhoto={(profile) => handleReportInappropriatePhoto(profile)}
                    hasCurrentUserRealPhoto={!isAuthenticated || hasRealProfilePhoto(user)}
                    onRequireRealPhoto={() => setPhotoRequiredPromptOpen(true)}
                    currentUserId={user.id}
                    nationwideFeedEnabled={appConfig.nationwide_feed_enabled}
                    maintenanceMessage={appConfig.maintenance_message}
                    onNotify={showToast}
                    onDismissProximityToast={() => setProximityToast(null)}
                    onClickProximityToast={() => {
                      handleSelectIntentFilter('all');
                      setProximityToast(null);
                    }}
                  />
                </SectionErrorBoundary>
              )}

              {activeTab === 'chat' && (
                <SectionErrorBoundary
                  resetKey={`chat:${user.id}:${activeMatchId ?? 'list'}`}
                  sectionLabel="Sohbet"
                >
                  <Suspense fallback={SCREEN_SUSPENSE_FALLBACK}>
                    <ChatScreen
                      matches={matches}
                      profiles={profiles}
                      activeMatchId={activeMatchId}
                      expiredPurgedMatchName={expiredPurgedMatchName}
                      currentUserId={user.id}
                      currentUserAvatarSrc={
                        user.photos[0]?.src ?? findPresetAvatar(user.selectedAvatarId)?.src ?? null
                      }
                      currentUserAvatarId={user.selectedAvatarId}
                      currentUserGender={user.gender}
                      currentUserDisplayName={user.firstName}
                      now={now}
                      onlineUserIds={onlineUserIds}
                      realtimeReconnectKey={realtimeReconnectKey}
                      isPartnerTyping={Boolean(activeMatchId && partnerTypingByMatch[activeMatchId])}
                      onUserTyping={handleUserTyping}
                      onStopTyping={handleStopTyping}
                      onSelectMatch={(matchId) => {
                        setExpiredPurgedMatchName(null);
                        if (!matchId) {
                          if (typeof window !== 'undefined') {
                            try {
                              const currentState =
                                window.history.state && typeof window.history.state === 'object'
                                  ? { ...(window.history.state as Record<string, unknown>) }
                                  : {};
                              delete currentState.karsilasHistoryId;
                              delete currentState.karsilasScreen;
                              const nextListUrl = buildChatListRouteUrl(window.location.href);
                              window.history.replaceState(currentState, '', nextListUrl);
                            } catch {
                              // ignore restricted history API errors
                            }
                          }
                          setActiveMatchId(null);
                          setMatches((prev) => markExpiredMatchesInPlace(prev, getServerNowMs()).matches);
                          return;
                        }
                        setActiveMatchId(matchId);
                        markMatchIdAutoOpened(matchId);
                        setMatches((prev) =>
                          prev.map((m) => (m.id === matchId ? { ...m, unreadCount: 0 } : m))
                        );
                        void syncMatchBlockStatesRef.current();
                      }}
                      onDismissExpiredNotice={() => setExpiredPurgedMatchName(null)}
                      onSendMessage={(matchId, text, replyToId) =>
                        handleSendMessage(matchId, text, replyToId)
                      }
                      onEditMessage={(matchId, messageId, newBody) =>
                        handleEditChatMessage(matchId, messageId, newBody)
                      }
                      onDeleteMessage={(matchId, messageId) =>
                        handleDeleteChatMessage(matchId, messageId)
                      }
                      onTogglePinMessage={(matchId, messageId) =>
                        handleTogglePinChatMessage(matchId, messageId)
                      }
                      onSelectChatTheme={(matchId, theme) => handleSelectChatTheme(matchId, theme)}
                      onRequestExtension={(matchId) => handleRequestChatExtension(matchId)}
                      onEndChat={(match) => handleEndChat(match)}
                      onClearChat={(match) => handleClearChatForUser(match)}
                      onDeleteChat={(match) => handleDeleteChatForUser(match)}
                      onReportUser={handleReportChatUser}
                      onBlockUser={handleBlockChatUser}
                      onUnblockUser={(profileId) => handleUnblockUser(profileId)}
                      onNotify={showToast}
                      onGoToRadar={() => handleRequestTabSwitch('radar')}
                      onRefreshMatches={handleRefreshMatchesList}
                      chatEnabled={appConfig.chat_enabled}
                      chatMaintenanceMessage={appConfig.maintenance_message}
                    />
                  </Suspense>
                </SectionErrorBoundary>
              )}

              {activeTab === 'notifications' && (
                <SectionErrorBoundary
                  resetKey={`notifications:${user.id}`}
                  sectionLabel="Bildirimler"
                >
                  <Suspense fallback={SCREEN_SUSPENSE_FALLBACK}>
                    <NotificationsScreen
                      notifications={notifications}
                      now={now}
                      loading={notificationsLoading}
                      onAcceptRequest={handleAcceptMeetupRequest}
                      onRejectRequest={handleRejectMeetupRequest}
                      onMuteRequester={handleMuteMeetupRequester}
                      onOpenNotification={handleOpenNotification}
                      onDeleteNotification={handleDeleteNotification}
                      onMarkAllRead={handleMarkAllNotificationsRead}
                      onClearAllNotifications={handleClearAllNotifications}
                      onGoToRadar={() => handleRequestTabSwitch('radar')}
                      onSwipeBack={() => handleRequestTabSwitch('radar')}
                      onRefreshNotifications={handleRefreshNotificationsList}
                    />
                  </Suspense>
                </SectionErrorBoundary>
              )}

              {activeTab === 'profile' && (
                <SectionErrorBoundary
                  resetKey={`profile:${user.id}`}
                  sectionLabel="Profil"
                >
                  <Suspense fallback={SCREEN_SUSPENSE_FALLBACK}>
                    <ProfileScreen
                      user={user}
                      accountEmail={authSession.email}
                      retapSignal={profileRetapSeq}
                      autoOpenPhotoUpload={autoOpenPhotoUpload}
                      onAutoOpenPhotoUploadHandled={() => setAutoOpenPhotoUpload(false)}
                      hasPassword={hasPassword}
                      onPasswordUpdated={refreshAccountStatus}
                      blockedUsers={blockedUsersSummary}
                      mutedMeetupRequesters={mutedMeetupRequestersSummary}
                      notificationPrefs={notificationPrefs}
                      themePreference={themePreference}
                      intentFilter={intentFilter}
                      onSelectIntentFilter={handleSelectIntentFilter}
                      pushSyncVersion={pushSyncVersion}
                      onChangeTheme={handleChangeTheme}
                      onUpdateProfile={handleUpdateProfile}
                      onHydrateProfile={handleHydrateProfile}
                      onEditDirtyChange={(dirty) => {
                        profileEditDirtyRef.current = dirty;
                      }}
                      onUnmuteMeetupRequester={(id) => handleUnmuteMeetupRequester(id)}
                      onUnblockUser={(id) => handleUnblockUser(id)}
                      onUpdateNotificationPrefs={(next) => {
                        setNotificationPrefs(next);
                        saveNotificationPrefs(next);
                      }}
                      onDeactivateAccount={(mode) => handleDeactivateAccount(mode)}
                      onNotify={showToast}
                      onBackToRadar={() => handleRequestTabSwitch('radar')}
                      onLogout={() => void handleLogout()}
                    />
                  </Suspense>
                </SectionErrorBoundary>
              )}
            </div>

            {/* Instagram-inspired Icon-Only 4-Tab Bottom Navigation — hidden when inside an active 1-on-1 Chat Room or on Desktop (lg:) */}
            {!isChatRoomOpen && (
              <nav
                aria-label="Ana gezinme"
                data-testid="bottom-nav"
                className="ig-bottom-nav fixed bottom-0 left-0 right-0 sm:static lg:hidden w-full px-3 pt-1.5 pb-[max(10px,calc(env(safe-area-inset-bottom)-6px))] grid grid-cols-4 items-center gap-1 shrink-0 z-40 shadow-none select-none"
              >
                {(
                  [
                    { id: 'radar', label: 'Radar', Icon: Radio },
                    { id: 'chat', label: 'Sohbet', Icon: MessageCircle },
                    { id: 'notifications', label: 'Bildirimler', Icon: Bell },
                    { id: 'profile', label: 'Profil', Icon: null },
                  ] as const
                ).map(({ id, label, Icon }) => {
                  const active = activeTab === id;
                  const isProfileTab = id === 'profile';
                  const profileLabel = user.firstName?.trim() || 'Profil';
                  return (
                    <button
                      key={id}
                      type="button"
                      data-testid={`nav-tab-${id}`}
                      aria-label={label}
                      title={label}
                      aria-current={active ? 'page' : undefined}
                      onClick={() => handleRequestTabSwitch(id)}
                      className={`relative min-h-[48px] w-full rounded-xl flex items-center justify-center transition-all active:scale-95 cursor-pointer select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent] outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/80 dark:focus-visible:ring-[#00E5FF]/80 ${
                        active
                          ? 'text-slate-950 dark:text-[#F8FAFC]'
                          : 'text-slate-500 dark:text-[#94A3B8] hover:text-slate-900 dark:hover:text-[#F8FAFC]'
                      }`}
                    >
                      <div className="relative flex items-center justify-center w-8 h-8">
                        {isProfileTab ? (
                          <span
                            data-testid="nav-profile-avatar-ring"
                            className={`w-[26px] h-[26px] aspect-square shrink-0 rounded-full overflow-hidden flex items-center justify-center bg-slate-200 dark:bg-[#161C34] transition-all ${
                              active
                                ? 'ring-[2px] ring-slate-900 dark:ring-white ring-offset-[2px] ring-offset-white dark:ring-offset-[#0b0d17]'
                                : 'ring-1 ring-slate-300/90 dark:ring-white/25'
                            }`}
                          >
                            <UserAvatar
                              photos={user.photos}
                              avatarId={user.selectedAvatarId}
                              gender={user.gender}
                              alt={profileLabel}
                              data-testid="nav-profile-avatar"
                              className="w-full h-full object-cover"
                            />
                          </span>
                        ) : (
                          Icon && (
                            <Icon
                              className="w-[26px] h-[26px] shrink-0 pointer-events-none"
                              strokeWidth={active ? 2.4 : 1.85}
                              aria-hidden="true"
                            />
                          )
                        )}

                        {id === 'chat' && totalUnreadCount > 0 && (
                          <span
                            data-testid="nav-badge-chat"
                            aria-hidden="true"
                            className="pointer-events-none select-none absolute -top-0.5 -right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-[#EC4899] text-white text-[10px] font-bold leading-none flex items-center justify-center tabular-nums ring-2 ring-white dark:ring-[#0b0d17]"
                          >
                            {formatChatUnreadBadgeCount(totalUnreadCount)}
                          </span>
                        )}
                        {id === 'notifications' && unreadNotificationsCount > 0 && (
                          <span
                            data-testid="nav-badge-notifications"
                            aria-hidden="true"
                            className="pointer-events-none select-none absolute -top-0.5 -right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-[#EC4899] text-white text-[10px] font-bold leading-none flex items-center justify-center tabular-nums ring-2 ring-white dark:ring-[#0b0d17]"
                          >
                            {formatChatUnreadBadgeCount(unreadNotificationsCount)}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </nav>
            )}

            {/* Unsaved Profile Changes Guard on Tab Switch */}
            {pendingTabSwitch && (
              <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="tab-switch-discard-title"
                data-testid="tab-switch-discard-modal"
                className="absolute inset-0 lg:fixed z-[96] bg-slate-900/45 dark:bg-black/75 backdrop-blur-sm flex items-end sm:items-center lg:items-center lg:justify-center justify-center p-4"
              >
                <div className="w-full max-w-[380px] lg:max-w-lg rounded-3xl lg:rounded-2xl lg:my-auto bg-white dark:bg-[#0D101D] border border-slate-200 dark:border-white/12 p-5 space-y-4 animate-toast-enter">
                  <h2
                    id="tab-switch-discard-title"
                    className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC] leading-snug"
                  >
                    Kaydedilmemiş değişiklikler var. Çıkmak istediğine emin misin?
                  </h2>
                  <p className="text-xs text-slate-600 dark:text-[#94A3B8] leading-relaxed">
                    Başka sekmeye geçersen profil düzenlemelerin kaydedilmeyecek.
                  </p>
                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => setPendingTabSwitch(null)}
                      className="min-h-[44px] rounded-2xl bg-neon-gradient text-xs font-bold text-white cursor-pointer"
                    >
                      Düzenlemeye Devam Et
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const target = pendingTabSwitch;
                        profileEditDirtyRef.current = false;
                        setPendingTabSwitch(null);
                        if (target !== 'chat' && activeMatchIdRef.current) {
                          setActiveMatchId(null);
                        }
                        syncBrowserUrlForTab(target, target === 'chat' ? activeMatchIdRef.current : null);
                        setActiveTab(target);
                      }}
                      className="min-h-[44px] rounded-2xl bg-slate-100 dark:bg-white/[0.08] border border-slate-200 dark:border-white/10 text-xs font-semibold text-red-600 dark:text-[#FCA5A5] cursor-pointer"
                    >
                      Çık
                    </button>
                  </div>
                </div>
              </div>
            )}

            {celebrationMatch && (
              <Suspense fallback={null}>
                <MatchCelebrationModal
                  match={celebrationMatch}
                  onStartChat={(matchId) => {
                    setCelebrationMatch(null);
                    setActiveTab('chat');
                    setActiveMatchId(matchId);
                  }}
                  onContinueRadar={() => setCelebrationMatch(null)}
                />
              </Suspense>
            )}

            {reportTarget && (
              <Suspense fallback={null}>
                <ReportSheet
                  targetName={reportTarget.name}
                  onSubmit={(category, alsoBlock, details) =>
                    handleSubmitReport(category, alsoBlock, details)
                  }
                  onClose={() => setReportTarget(null)}
                />
              </Suspense>
            )}

            {showPushOptInModal && authSession?.userId && (
              <Suspense fallback={null}>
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
              </Suspense>
            )}

            {photoRequiredPromptOpen && (
              <div
                data-testid="photo-required-modal"
                role="dialog"
                aria-modal="true"
                aria-labelledby="photo-required-modal-title"
                className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
                onClick={() => setPhotoRequiredPromptOpen(false)}
              >
                <div
                  className="w-full max-w-[340px] rounded-3xl bg-white dark:bg-[#101426] border border-slate-200/80 dark:border-white/12 shadow-[0_24px_60px_rgba(0,0,0,0.45)] p-5 text-center space-y-4"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="mx-auto w-12 h-12 rounded-2xl bg-cyan-50 dark:bg-[#00E5FF]/12 border border-cyan-200 dark:border-[#00E5FF]/30 flex items-center justify-center">
                    <Camera className="w-6 h-6 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2} />
                  </div>
                  <div className="space-y-1.5">
                    <h2
                      id="photo-required-modal-title"
                      className="text-base font-bold text-slate-900 dark:text-[#F8FAFC] leading-snug"
                    >
                      Gerçek fotoğraf gerekli
                    </h2>
                    <p className="text-sm text-slate-600 dark:text-[#CBD5E1] leading-relaxed">
                      Tanışmak İstiyorum göndermek için en az 1 gerçek fotoğraf eklemelisin
                    </p>
                  </div>
                  <div className="flex flex-col gap-2 pt-1">
                    <button
                      type="button"
                      data-testid="photo-required-add-btn"
                      onClick={() => {
                        setPhotoRequiredPromptOpen(false);
                        setAutoOpenPhotoUpload(true);
                        setActiveTab('profile');
                      }}
                      className="w-full min-h-[44px] rounded-2xl bg-gradient-to-r from-[#00E5FF] to-[#3B82F6] text-[#070913] text-sm font-bold shadow-sm active:scale-[0.98] transition-transform cursor-pointer"
                    >
                      Fotoğraf Ekle
                    </button>
                    <button
                      type="button"
                      data-testid="photo-required-cancel-btn"
                      onClick={() => setPhotoRequiredPromptOpen(false)}
                      className="w-full min-h-[40px] rounded-2xl bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-[#94A3B8] text-xs font-semibold hover:bg-slate-200/70 dark:hover:bg-white/[0.1] transition-colors cursor-pointer"
                    >
                      Vazgeç
                    </button>
                  </div>
                </div>
              </div>
            )}
          </>
        )}

        {publicLegalTab !== null && (
          <Suspense fallback={null}>
            <LegalHubModal
              open={true}
              initialTab={publicLegalTab}
              requireScrollConfirm={false}
              onClose={() => {
                setPublicLegalTab(null);
                if (typeof window !== 'undefined' && parseLegalHashRoute(window.location.hash)) {
                  try {
                    window.history.replaceState(
                      window.history.state,
                      '',
                      `${window.location.pathname}${window.location.search}`
                    );
                  } catch {
                    // ignore history replace errors
                  }
                }
              }}
            />
          </Suspense>
        )}
        <CookieConsentBanner onOpenPrivacyPolicy={() => setPublicLegalTab('privacy')} />
        </div>
      </div>
    </div>
  );
}
