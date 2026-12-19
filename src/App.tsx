import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Bell, MessageCircle, Radio, X } from 'lucide-react';
import {
  INTENT_OPTIONS,
  type AccountGateState,
  type AppNotification,
  type AppTab,
  type ChatMessage,
  type ChatThemeKey,
  type CurrentUserProfile,
  type IntentFilter,
  type LiveGpsCoordinate,
  type MatchThread,
  type NearbyProfileRecord,
  type RadarScope,
  type ReportCategoryId,
  type TopBannerNotification,
} from './types/radar';
import {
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
  clearOAuthIntent,
  readValidOAuthIntent,
  restoreSupabaseSession,
  signOutAccount,
  type AuthSession,
} from './services/authService';
import {
  DEFAULT_DEMO_AREA,
  calculateHaversineDistanceMeters,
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
  findPresetAvatar,
  formatPresetAvatarValue,
  getDefaultAvatarForGender,
} from './services/complianceService';
import { resolveUploadedPhotoUrl } from './services/avatarUrlService';
import { isSupabaseConfigured, supabase } from './lib/supabase';
import {
  cacheUserNickname,
  loadPersistedUserPrefs,
  savePersistedUserPrefs,
  toSupabaseUuid,
} from './utils/userId';
import {
  isPushSupported,
  syncPushSubscriptionIfGranted,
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
  blockAndReportUserInSupabase,
  blockMeetupRequestsFromUserRpc,
  blockUserInSupabase,
  buildBlockedUsersSummary,
  checkMyAccountStatusRpc,
  clearMyLocationInSupabase,
  deleteAccountProfileAndSignOut,
  deleteMessageRpc,
  deleteMyAccountViaApi,
  editMessageRpc,
  endMatchChatInSupabase,
  ensureUserProfileUpsert,
  fetchActiveMatchesFromSupabase,
  fetchAllBlockedPeerIdsFromSupabase,
  fetchBlockedUsersFromSupabase,
  fetchMatchMessagesFromSupabase,
  fetchMutedMeetupRequestersFromSupabase,
  fetchNearbyActiveUsersCountRpc,
  fetchNearbyUsersViaRpc,
  fetchSingleMatchStatusFromSupabase,
  fetchUserProfileFromSupabase,
  getMyActiveMatchesRpc,
  type BlockedUserRecord,
  handleChatExtensionRpc,
  heartbeatMyPresenceRpc,
  joinMatchChatRpc,
  markIncomingMessagesReadInSupabase,
  muteMeetupRequesterRpc,
  normalizeChatThemeKey,
  patchUserProfileFieldsInSupabase,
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
  updateRadarScopeInSupabase,
  updateUserLocationRpc,
  updateUserProfileInSupabase,
} from './services/betaSupabaseService';
import {
  buildAppRouteUrl,
  ensureMatchThreadInList,
  resolveMatchIdFromActiveMatches,
} from './utils/acceptMeetupFlow';
import { DEFAULT_MEETUP_REQUEST_REJECTED_MESSAGE } from './utils/meetupRequestProtection';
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
  CHAT_REALTIME_FALLBACK_POLL_MS,
  GLOBAL_PRESENCE_CHANNEL_NAME,
  PRESENCE_DB_HEARTBEAT_INTERVAL_MS,
  TYPING_BROADCAST_THROTTLE_MS,
  TYPING_INACTIVITY_STOP_MS,
  TYPING_PARTNER_STALE_MS,
  applyRealtimeMessageToMatchesIfChanged,
  extractOnlineUserIdsFromPresenceState,
  isChatRealtimeSubscribedStatus,
  markIncomingMessagesReadLocally,
  mergeChatMessages,
  mergeMatchesPreservingMessages,
  mergeMatchesPreservingMessagesIfChanged,
  mergeRealtimeMessageRow,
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
import { AuthScreen } from './components/AuthScreen';
import { FrozenAccountScreen } from './components/FrozenAccountScreen';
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
import { UserAvatar } from './components/UserAvatar';
import {
  NOTIF_STORAGE_KEY,
  loadNotificationPrefs,
  saveNotificationPrefs,
  type NotificationPrefs,
} from './utils/notificationPrefs';
import { ReportSheet } from './components/ReportSheet';
import { MatchCelebrationModal } from './components/MatchCelebrationModal';
import { OfflineIndicator } from './components/PWAInstallBanner';
import { initPWAInstallPromptListener } from './hooks/usePWAInstall';

initPWAInstallPromptListener();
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
  clearAllNotificationsInSupabase,
  computeUnreadNotificationCount,
  createNotificationInSupabase,
  dedupeAndPrependNotification,
  deleteNotificationInSupabase,
  enrichSingleNotificationRow,
  fetchNotificationsFromSupabase,
  filterNotificationsExcludingBlocked,
  getCountdownWarningThreshold,
  isInAppNotificationVisible,
  markAllNotificationsReadInSupabase,
  markNotificationReadInSupabase,
  respondToMeetupRequestInSupabase,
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
const REALTIME_RADAR_DEBOUNCE_MS = 2500;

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

function triggerBrowserNotification(title: string, body: string, tag?: string): void {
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
      new Notification(title, {
        body,
        icon: '/logo.png',
        ...(tag ? { tag } : {}),
      });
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
  const [accountGateState, setAccountGateState] = useState<AccountGateState>('ACTIVE');
  const [hasPassword, setHasPassword] = useState<boolean>(true);
  const [pendingPhotoSetup, setPendingPhotoSetup] = useState<boolean>(false);
  const isSigningUpRef = useRef<boolean>(false);
  const [user, setUser] = useState<CurrentUserProfile>(() => createEmptyUserProfile());

  const handleCompleteIntro = useCallback(() => {
    markIntroOnboardingDone(typeof window !== 'undefined' ? window.localStorage : null);
    setIntroDone(true);
  }, []);

  const [showLaunchSplash, setShowLaunchSplash] = useState<boolean>(true);
  const [activeTab, setActiveTab] = useState<AppTab>('radar');
  const [profileRetapSeq, setProfileRetapSeq] = useState<number>(0);
  const [isVisible, setIsVisible] = useState<boolean>(() => loadPersistedVisibility(false));
  const [radarScope, setRadarScope] = useState<RadarScope>('turkey');

  const [intentFilter, setIntentFilter] = useState<IntentFilter>('all');
  const [locationPermissionDenied, setLocationPermissionDenied] = useState<boolean>(false);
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
  const [liveLocationLabel, setLiveLocationLabel] = useState<string>(() => {
    const cached = loadCachedOsmGeocode();
    return cached ? formatCurrentUserLocationLabel(cached) : DEFAULT_DEMO_AREA;
  });
  const [isLocating, setIsLocating] = useState<boolean>(false);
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

  const clearRealtimeRetryTimer = useCallback(() => {
    if (realtimeRetryTimerRef.current !== null) {
      window.clearTimeout(realtimeRetryTimerRef.current);
      realtimeRetryTimerRef.current = null;
    }
  }, []);

  const scheduleRealtimeRecovery = useCallback(
    (status: string, isEffectCancelled: () => boolean) => {
      if (status === 'SUBSCRIBED') {
        realtimeRetryCountRef.current = 0;
        clearRealtimeRetryTimer();
        return;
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
  const radarRequestTrackerRef = useRef<RadarRequestTracker | null>(null);
  if (!radarRequestTrackerRef.current) {
    radarRequestTrackerRef.current = createRadarRequestTracker();
  }
  const lastNearbyRefreshAtRef = useRef<number>(0);
  const lastAuthHydratedRef = useRef<{ uid: string; at: number } | null>(null);
  const lastActivatedAtRef = useRef<number>(0);
  const lastResumeSyncAtRef = useRef<number>(0);
  const acceptingNotifIdsRef = useRef<Set<string>>(new Set());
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
    isAuthenticated,
    authLoading,
    passwordRecoveryMode,
    pendingPhotoSetup,
    accountGateState,
    user.onboardingCompleted,
  ]);

  // Multi-device Web Push sync (iOS PWA + Android Chrome simultaneously)
  useEffect(() => {
    if (!isAuthenticated || !authSession?.userId) return;
    let cancelled = false;

    void syncPushSubscriptionIfGranted(authSession.userId).then((res) => {
      if (!cancelled && res.synced) {
        setPushSyncVersion((v) => v + 1);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, authSession?.userId]);

  const syncAppRouteUrl = useCallback((tab: AppTab, matchId: string | null) => {
    if (typeof window === 'undefined' || !window.history?.replaceState) return;
    try {
      const nextUrl = buildAppRouteUrl(window.location.href, tab, matchId);
      const currentRelative = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      if (nextUrl !== currentRelative) {
        window.history.replaceState(window.history.state, '', nextUrl);
      }
    } catch (err) {
      console.error('[Karşılaş Router] URL sync error:', err);
    }
  }, []);

  const openChatRoom = useCallback(
    (matchId: string) => {
      const cleanMatchId = matchId.trim();
      if (!cleanMatchId) return;
      setExpiredPurgedMatchName(null);
      setActiveTab('chat');
      setActiveMatchId(cleanMatchId);
      syncAppRouteUrl('chat', cleanMatchId);
    },
    [syncAppRouteUrl]
  );

  // Deep-link handling when opening the app from a Web Push notification (?chat=<matchId>, ?tab=chat&match=<matchId>, ?tab=notifications, ?tab=chats)
  const applyAppDeepLink = useCallback(
    (rawUrl: string) => {
      try {
        const url = new URL(rawUrl, window.location.origin);
        const tabParam = url.searchParams.get('tab');
        const matchParam =
          url.searchParams.get('match') ||
          url.searchParams.get('chat') ||
          url.searchParams.get('matchId');
        if (!tabParam && !matchParam) return false;

        if (matchParam && matchParam.trim()) {
          openChatRoom(matchParam.trim());
          return true;
        }

        const normalizedTab = tabParam === 'chats' ? 'chat' : tabParam;
        if (
          normalizedTab === 'radar' ||
          normalizedTab === 'chat' ||
          normalizedTab === 'notifications' ||
          normalizedTab === 'profile'
        ) {
          setActiveTab(normalizedTab);
          if (normalizedTab !== 'chat') {
            setActiveMatchId(null);
          }
          syncAppRouteUrl(normalizedTab, null);
        }
        return true;
      } catch (err) {
        console.error('[Karşılaş Router] applyAppDeepLink error:', err);
        return false;
      }
    },
    [openChatRoom, syncAppRouteUrl]
  );

  useEffect(() => {
    if (!isAuthenticated || typeof window === 'undefined') return;
    applyAppDeepLink(window.location.href);
  }, [isAuthenticated, applyAppDeepLink]);

  // Keep browser URL (`/?tab=chat&match=<matchId>`) synchronized with active chat room state
  useEffect(() => {
    if (!isAuthenticated || typeof window === 'undefined') return;
    syncAppRouteUrl(activeTab, activeTab === 'chat' ? activeMatchId : null);
  }, [isAuthenticated, activeTab, activeMatchId, syncAppRouteUrl]);

  // Reflect browser URL query param changes (`/?tab=chat&match=<id>`) into activeTab/activeMatchId
  useEffect(() => {
    if (!isAuthenticated || typeof window === 'undefined') return;
    const handlePopState = () => {
      try {
        const url = new URL(window.location.href);
        const matchParam =
          url.searchParams.get('match') ||
          url.searchParams.get('chat') ||
          url.searchParams.get('matchId');
        if (matchParam && matchParam.trim() && matchParam.trim() !== activeMatchIdRef.current) {
          setActiveTab('chat');
          setActiveMatchId(matchParam.trim());
        }
      } catch {
        // ignore invalid URLs
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [isAuthenticated]);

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
        city: normalizeTurkishCityName(localPrefs.city) ?? baseProfile.city ?? null,
        district: localPrefs.district ?? baseProfile.district ?? null,
        selectedAvatarId:
          localPrefs.selectedAvatarId !== undefined
            ? (localPreset?.id ?? null)
            : baseProfile.selectedAvatarId,
      };
      userRef.current = initialProfile;
      setUser(initialProfile);

      if (typeof localPrefs.themePreference === 'string' && localPrefs.themePreference.trim()) {
        setThemePreference(parseThemePreference(localPrefs.themePreference));
      }

      setNotificationsLoading(true);
      const [
        accountStatus,
        profileRow,
        activeMatches,
        loadedNotifications,
        loadedBlockedUsers,
        loadedAllBlockedPeers,
        loadedMutedRequesters,
      ] = await Promise.all([
        checkMyAccountStatusRpc(),
        fetchUserProfileFromSupabase(supabaseUid),
        fetchActiveMatchesFromSupabase(supabaseUid),
        fetchNotificationsFromSupabase(supabaseUid),
        fetchBlockedUsersFromSupabase(supabaseUid),
        fetchAllBlockedPeerIdsFromSupabase(supabaseUid),
        fetchMutedMeetupRequestersFromSupabase(supabaseUid),
      ]);
      lastMatchesFetchedAtRef.current = Date.now();
      setNotificationsLoading(false);

      setHasPassword(
        typeof accountStatus?.has_password === 'boolean' ? accountStatus.has_password : true
      );

      // Guard against direct Google OAuth login with an unregistered account
      const oauthIntent = readValidOAuthIntent();
      if (oauthIntent) {
        clearOAuthIntent();
      }
      const isUnregisteredOrIncomplete =
        accountStatus?.account_state === 'ONBOARDING_REQUIRED' ||
        accountStatus?.account_state === 'NOT_REGISTERED';
      if (oauthIntent === 'login' && isUnregisteredOrIncomplete) {
        try {
          await deleteMyAccountViaApi('unregistered_only');
        } catch {
          // Best-effort cleanup of newly auto-provisioned unregistered Google auth row
        }
        await signOutAccount();
        setAuthSession(null);
        setAccountGateState('ACTIVE');
        setHasPassword(true);
        setUser(createEmptyUserProfile());
        isVisibleRef.current = false;
        setIsVisible(false);
        savePersistedVisibility(false);
        setProfiles([]);
        setMatches([]);
        setNotifications([]);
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
          "Bu Google hesabıyla kayıtlı bir üyelik bulunamadı. Önce 'Kayıt Ol' sekmesinden üye olmalısın."
        );
        return;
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
      const needsOnboardingFromServer =
        accountStatus?.account_state === 'NOT_REGISTERED' ||
        accountStatus?.account_state === 'ONBOARDING_REQUIRED' ||
        accountStatus?.onboarding_completed === false;

      if (isServerFrozen) {
        setAccountGateState('FROZEN');
        isVisibleRef.current = false;
        setIsVisible(false);
        savePersistedVisibility(false);
      } else if (needsOnboardingFromServer) {
        setAccountGateState(
          accountStatus?.account_state === 'NOT_REGISTERED'
            ? 'NOT_REGISTERED'
            : 'ONBOARDING_REQUIRED'
        );
      } else {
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
          (profileRow.bio ?? '').trim() ||
          (profileRow.status_note ?? '').trim() ||
          initialProfile.liveNote;
        const dbProfession =
          typeof profileRow.profession === 'string'
            ? profileRow.profession.trim() || undefined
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

        const resolvedOnboardingCompleted = needsOnboardingFromServer
          ? false
          : accountStatus?.onboarding_completed === true ||
              profileRow.onboarding_completed === true
            ? true
            : initialProfile.onboardingCompleted;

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
          onboardingCompleted: resolvedOnboardingCompleted,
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

        // Hydrate server visibility state cleanly (indefinite On/Off toggle)
        if (!isServerFrozen && typeof profileRow.is_visible === 'boolean') {
          isVisibleRef.current = profileRow.is_visible;
          setIsVisible(profileRow.is_visible);
          savePersistedVisibility(profileRow.is_visible);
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
        const fallbackOnboardingProfile: CurrentUserProfile = {
          ...initialProfile,
          firstName: initialProfile.firstName || 'Kullanıcı',
          onboardingCompleted: false,
        };
        userRef.current = fallbackOnboardingProfile;
        setUser(fallbackOnboardingProfile);
      }

      if (activeMatches) {
        setMatches((prev) => mergeMatchesPreservingMessages(prev, activeMatches));
      }
      const loadedBlockedIds = loadedBlockedUsers ? loadedBlockedUsers.map((u) => u.id) : null;
      const mergedBlockedPeers = Array.from(
        new Set([...(loadedBlockedIds ?? []), ...loadedAllBlockedPeers])
      );
      blockedPeerIdsRef.current = mergedBlockedPeers;

      if (loadedNotifications) {
        setNotifications(
          filterNotificationsExcludingBlocked(loadedNotifications, mergedBlockedPeers)
        );
      }
      if (loadedBlockedUsers) {
        const ids = loadedBlockedUsers.map((u) => u.id);
        blockedIdsRef.current = ids;
        setBlockedIds(ids);
        setBlockedUserRecords((prev) => {
          const next = { ...prev };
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
      }
      if (loadedMutedRequesters) {
        setMutedRequesterRecords(loadedMutedRequesters);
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

    let initialAuthResolved = false;

    const finishAuthLoading = () => {
      initialAuthResolved = true;
      if (!cancelled) setAuthLoading(false);
    };

    const applyAuthenticatedUser = (
      sbUser: {
        id: string;
        email?: string | null;
        app_metadata?: Record<string, unknown>;
        user_metadata?: Record<string, unknown>;
      },
      options?: { skipIfRecentlyHydrated?: boolean }
    ) => {
      if (cancelled || isSigningUpRef.current || isPasswordRecoveryRef.current) return;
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
      lastAuthHydratedRef.current = { uid: sbUser.id, at: nowMs };
      void buildSessionFromSupabaseUser(sbUser).then(async (built) => {
        if (cancelled || isSigningUpRef.current || isPasswordRecoveryRef.current) return;
        setAuthSession(built);
        await hydrateLiveUserData(built);
        finishAuthLoading();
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
        isSigningUpRef.current = false;
        isPasswordRecoveryRef.current = false;
        lastAuthHydratedRef.current = null;
        setPasswordRecoveryMode(false);
        setPendingPhotoSetup(false);
        setAccountGateState('ACTIVE');
        radarScopeRef.current = 'turkey';
        setRadarScope('turkey');
        intentFilterRef.current = 'all';
        setIntentFilter('all');
        setAuthSession(null);
        setIsVisible(false);
        savePersistedVisibility(false);
        setProfiles([]);
        setMatches([]);
        setNotifications([]);
        setTopBanner(null);
        setActiveMatchId(null);
        finishAuthLoading();
        return;
      }

      if (event === 'INITIAL_SESSION') {
        if (sbSession?.user) {
          applyAuthenticatedUser(sbSession.user);
        } else if (urlState.status === 'none') {
          setAuthSession(null);
          finishAuthLoading();
        }
        return;
      }

      if (event === 'TOKEN_REFRESHED') {
        // Silent JWT refresh does not require re-hydrating profile/matches/radar when already active
        if (sbSession?.user && !lastAuthHydratedRef.current) {
          applyAuthenticatedUser(sbSession.user);
        }
        return;
      }

      if ((event === 'SIGNED_IN' || event === 'USER_UPDATED') && sbSession?.user) {
        if (isPasswordRecoveryRef.current) return;
        if (isSigningUpRef.current) return;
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
        finishAuthLoading();
        return;
      }

      if (urlState.status === 'pkce_code') {
        const existing = await supabase.auth.getSession();
        if (cancelled) return;
        if (!existing.data.session) {
          const { error } = await supabase.auth.exchangeCodeForSession(urlState.code);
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
        const { data: postCodeData } = await supabase.auth.getSession();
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
          const existing = await supabase.auth.getSession();
          if (!existing.data.session) {
            const { error } = await supabase.auth.setSession({
              access_token: urlState.accessToken,
              refresh_token: urlState.refreshToken,
            });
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

      // Safety fallback in case INITIAL_SESSION has not fired yet
      if (!initialAuthResolved) {
        const { data } = await supabase.auth.getSession();
        if (cancelled) return;
        if (data.session?.user && !isPasswordRecoveryRef.current) {
          applyAuthenticatedUser(data.session.user);
        } else {
          finishAuthLoading();
        }
      }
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

  // Permanent OFF Guarantee Helper: immediately turns radar OFF locally when server says "Radar kapalı"
  const forceRadarOffFromServer = useCallback(
    (toastText?: string) => {
      isVisibleRef.current = false;
      setIsVisible(false);
      savePersistedVisibility(false);
      setProfiles([]);
      setNearbyActiveCount(null);
      lastLocationUploadRef.current = null;
      if (toastText) {
        showToast(toastText);
      }
    },
    [showToast]
  );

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
      if (!isVisibleRef.current) {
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

  // 3. Live Radar Discovery via hardened `get_nearby_radar_profiles` (deduped + debounced)
  // In 'turkey' scope, fetches immediately without requiring GPS permission or isVisible === true.
  const refreshNearbyProfiles = useCallback(
    async (options?: {
      coords?: LiveGpsCoordinate;
      syncOwnFirst?: boolean;
      forceLocationUpload?: boolean;
      force?: boolean;
      scopeOverride?: RadarScope;
      categoryOverride?: IntentFilter;
    }) => {
      const uid = userRef.current.id || authSession?.userId;
      if (!uid) return;

      const activeScope = options?.scopeOverride ?? radarScopeRef.current;
      if (!isVisibleRef.current) return;

      const activeCategory = options?.categoryOverride ?? intentFilterRef.current;

      const explicitGps = options?.coords?.source === 'gps' ? options.coords : null;
      const realGpsCoord =
        explicitGps ??
        (countCoordsRef.current
          ? { lat: countCoordsRef.current.lat, lng: countCoordsRef.current.lng }
          : liveCoordsRef.current.source === 'gps'
            ? { lat: liveCoordsRef.current.lat, lng: liveCoordsRef.current.lng }
            : null);

      const pLat =
        realGpsCoord?.lat ??
        (activeScope !== 'turkey' && options?.coords ? options.coords.lat : null);
      const pLng =
        realGpsCoord?.lng ??
        (activeScope !== 'turkey' && options?.coords ? options.coords.lng : null);

      const tracker = radarRequestTrackerRef.current!;
      const requestKey = buildRadarRequestKey({
        userId: uid,
        scope: activeScope,
        category: activeCategory,
        lat: pLat,
        lng: pLng,
        syncOwnFirst: Boolean(options?.syncOwnFirst && isVisibleRef.current && realGpsCoord),
      });

      // Deduplicate identical concurrent requests even when force=true (e.g. rapid double-taps)
      const existingIdentical = tracker.getInFlight(requestKey);
      if (existingIdentical) {
        return existingIdentical;
      }

      if (nearbyRefreshInFlightRef.current && !options?.force) {
        return nearbyRefreshInFlightRef.current;
      }

      const nowMs = Date.now();
      if (!options?.force && nowMs - lastNearbyRefreshAtRef.current < NEARBY_REFRESH_DEBOUNCE_MS) {
        return;
      }

      const requestHandle = tracker.begin(requestKey);
      const { requestId } = requestHandle;

      const task = (async () => {
        if (options?.syncOwnFirst && isVisibleRef.current && realGpsCoord) {
          const locRes = await pushUserLocationToServer(options?.coords, {
            force: options?.forceLocationUpload,
            silent: true,
          });
          if (!tracker.isLatest(requestId)) return;
          if (activeScope !== 'turkey' && locRes.radarClosed) return;
        }

        const res = await fetchNearbyUsersViaRpc({
          currentUserId: uid,
          lat: pLat,
          lng: pLng,
          scope: activeScope,
          category: activeCategory,
        });

        // Stale response guard & location-off guard: ignore responses if superseded or user toggled location OFF
        if (!tracker.isLatest(requestId) || !isVisibleRef.current) return;

        lastNearbyRefreshAtRef.current = Date.now();

        if (activeScope !== 'turkey' && res.radarClosed) {
          forceRadarOffFromServer();
          return;
        }
        if (res.error) {
          if (options?.force) {
            showToast(res.error);
          }
          return;
        }

        setProfiles(res.profiles);
        const visibleCount = res.profiles.filter((p) => !blockedIdsRef.current.includes(p.id)).length;
        setNearbyActiveCount(visibleCount);
      })().finally(() => {
        requestHandle.finish();
        if (nearbyRefreshInFlightRef.current === task) {
          nearbyRefreshInFlightRef.current = null;
        }
      });

      requestHandle.attachPromise(task);
      nearbyRefreshInFlightRef.current = task;
      return task;
    },
    [authSession?.userId, pushUserLocationToServer, forceRadarOffFromServer, showToast]
  );

  // Reverse-geocode ONLY the signed-in user's own GPS (cached 1 km / 30 min) and persist city/district/neighborhood/country_code
  const syncOwnOsmLocation = useCallback(
    async (coord: { lat: number; lng: number }, options?: { force?: boolean }) => {
      const geo = await reverseGeocodeCityAndDistrict(coord.lat, coord.lng, {
        force: options?.force,
      });
      liveLocationLabelRef.current = geo.label;
      setLiveLocationLabel(geo.label);

      if (!isAuthenticated) return geo;
      if (!geo.city && !geo.district && !geo.neighborhood && !geo.country_code) return geo;

      const nextCity = geo.city ?? userRef.current.city ?? null;
      const nextDistrict = geo.district ?? userRef.current.district ?? null;
      const nextNeighborhood = geo.neighborhood ?? userRef.current.neighborhood ?? null;
      const nextCountryCode = geo.country_code ?? userRef.current.countryCode ?? null;
      const syncKey = `${nextCity ?? ''}|${nextDistrict ?? ''}|${nextNeighborhood ?? ''}|${nextCountryCode ?? ''}`;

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
        void updateMyCityDistrictRpc({
          userId: uid,
          city: nextCity,
          district: nextDistrict,
          neighborhood: nextNeighborhood,
          countryCode: nextCountryCode,
        });
      }
      return geo;
    },
    [authSession?.userId, isAuthenticated]
  );

  const handleSelectRadarScope = useCallback(
    async (nextScope: RadarScope) => {
      const normalized = normalizeRadarScope(nextScope);
      radarScopeRef.current = normalized;
      setRadarScope(normalized);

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
        }
        return;
      }

      if (normalized === 'turkey') {
        setLocationPermissionDenied(false);
        await refreshNearbyProfiles({
          force: true,
          syncOwnFirst: false,
          scopeOverride: 'turkey',
        });
        return;
      }

      // Nearby scopes ('near_500m' / 'near_5km'): only request GPS if coordinates are missing
      const hasRealGps = Boolean(countCoordsRef.current || liveCoordsRef.current.source === 'gps');
      if (!hasRealGps) {
        setIsLocating(true);
        const posRes = await requestCurrentGpsPosition({ forceFresh: true });
        setIsLocating(false);

        if (!posRes.ok || !posRes.coord) {
          if (posRes.errorReason === 'permission_denied') {
            setNearbyCountPermission('denied');
            setLocationPermissionDenied(true);
            showToast('Yakındaki kişileri görmek için konum izni ver.');
          } else {
            showToast('Konum şu an alınamadı. Lütfen tekrar dene.');
          }
          return;
        }

        liveCoordsRef.current = posRes.coord;
        countCoordsRef.current = { lat: posRes.coord.lat, lng: posRes.coord.lng };
        setLiveCoords(posRes.coord);
        setNearbyCountPermission('granted');
        setLocationPermissionDenied(false);
        void syncOwnOsmLocation(posRes.coord);

        if (isVisibleRef.current) {
          await refreshNearbyProfiles({
            force: true,
            coords: posRes.coord,
            syncOwnFirst: true,
            scopeOverride: normalized,
          });
        }
        return;
      }

      if (isVisibleRef.current) {
        await refreshNearbyProfiles({
          force: true,
          syncOwnFirst: true,
          scopeOverride: normalized,
        });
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
      }
      setLiveCoords(coord);
      setIsLocating(false);
      setLocationPermissionDenied(false);

      if (coord.source === 'gps') {
        await syncOwnOsmLocation(coord, { force: options?.forceGeocode });
      }

      if (isAuthenticated && isVisibleRef.current) {
        const locRes = await pushUserLocationToServer(coord, {
          force: options?.forceUpload,
          silent: !options?.forceUpload,
        });
        if (locRes.radarClosed) return;
        if (options?.fetchAfter !== false) {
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

  // Silent geolocation permission probe for district label (NEVER sends coordinates when radar is OFF)
  useEffect(() => {
    if (!isAuthenticated || !authSession?.userId) return;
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
  }, [isAuthenticated, authSession?.userId, syncOwnOsmLocation]);

  // Foreground 5-minute location refresh while Radar is ON and app is visible
  useEffect(() => {
    if (!isAuthenticated || !authSession?.userId || !isVisible) return;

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
    authSession?.userId,
    isVisible,
    pushUserLocationToServer,
    refreshNearbyProfiles,
    syncOwnOsmLocation,
  ]);

  // Watch GPS live updates while visible (throttled via 20m / 2-min drift guard inside syncGpsCoordinate)
  useEffect(() => {
    if (!isVisible) {
      setIsLocating(false);
      return;
    }

    let cancelled = false;
    setIsLocating(true);

    const stopWatch = startHighAccuracyWatch({
      onPosition: (coord) => {
        if (cancelled || !isVisibleRef.current) return;
        void syncGpsCoordinate(coord, { fetchAfter: true, forceUpload: false });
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
        if (cancelled || !isVisibleRef.current) return;
        setIsLocating(false);
        if (isAuthenticated) {
          void refreshNearbyProfiles({ syncOwnFirst: false });
        }
      },
    });

    return () => {
      cancelled = true;
      stopWatch();
    };
  }, [isVisible, isAuthenticated, syncGpsCoordinate, refreshNearbyProfiles, forceRadarOffFromServer]);

  // Türkiye Geneli discovery fetch & polling — strictly gated on isVisible === true
  useEffect(() => {
    if (
      !isVisible ||
      !isAuthenticated ||
      !authSession?.userId ||
      accountGateState !== 'ACTIVE' ||
      pendingPhotoSetup ||
      !user.onboardingCompleted
    ) {
      return;
    }
    if (radarScope !== 'turkey') return;

    // Skip duplicate RPC burst when handleActivateVisibility just synced location & radar
    if (Date.now() - lastActivatedAtRef.current >= 4000) {
      void refreshNearbyProfiles({
        force: true,
        syncOwnFirst: false,
        scopeOverride: 'turkey',
        categoryOverride: intentFilterRef.current,
      });
    }

    const turkeyPollTimer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (!isVisibleRef.current) return;
      if (activeTabRef.current !== 'radar') return;
      if (radarScopeRef.current !== 'turkey') return;
      void refreshNearbyProfiles({ syncOwnFirst: false, scopeOverride: 'turkey' });
    }, RADAR_POLL_INTERVAL_MS);

    return () => {
      window.clearInterval(turkeyPollTimer);
    };
  }, [
    isVisible,
    isAuthenticated,
    authSession?.userId,
    accountGateState,
    pendingPhotoSetup,
    user.onboardingCompleted,
    radarScope,
    refreshNearbyProfiles,
  ]);

  // On Radar mount (with Visibility ON) & foreground 30s polling (pauses automatically when tab is hidden)
  useEffect(() => {
    if (!isVisible || !isAuthenticated || !authSession?.userId) return;
    if (radarScope === 'turkey') return;
    let cancelled = false;

    const runInitialMountSync = async () => {
      // Skip duplicate RPC burst when handleActivateVisibility just synced location & radar
      if (Date.now() - lastActivatedAtRef.current < 4000) {
        return;
      }
      const posRes = await requestCurrentGpsPosition();
      if (cancelled || !isVisibleRef.current) return;
      const coord = posRes.ok && posRes.coord ? posRes.coord : liveCoordsRef.current;
      if (posRes.ok && posRes.coord) {
        liveCoordsRef.current = posRes.coord;
        countCoordsRef.current = { lat: posRes.coord.lat, lng: posRes.coord.lng };
        setNearbyCountPermission('granted');
        setLiveCoords(posRes.coord);
      }
      await refreshNearbyProfiles({
        coords: coord,
        syncOwnFirst: true,
        forceLocationUpload: false,
      });
    };

    void runInitialMountSync();

    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (!isVisibleRef.current) return;
      if (activeTabRef.current !== 'radar') return;
      void refreshNearbyProfiles({ syncOwnFirst: false });
    }, RADAR_POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [isVisible, isAuthenticated, authSession?.userId, radarScope, refreshNearbyProfiles]);

  // Visibility, Focus & Network Resume Resilience:
  // 1. Immediately purge expired cached matches (`expiresAt <= Date.now()`) on visibilitychange/focus
  // 2. If > 60s have elapsed since last matches fetch, silently refresh active chats (respecting RPC limits)
  // 3. Reconnect Realtime + sync notifications/radar cleanly on resume/online
  useEffect(() => {
    if (!isAuthenticated || !authSession?.userId) return;
    const currentUid = toSupabaseUuid(authSession.userId);
    if (!currentUid) return;

    const purgeExpiredMatchesImmediately = (nowMs: number) => {
      setNow(nowMs);
      setMatches((prev) => {
        const openMatchId = activeMatchIdRef.current;
        const { activeMatches, purgedMatchIds } = purgeExpiredMatches(prev, nowMs, openMatchId);
        const openMatchBecameExpired =
          Boolean(openMatchId) &&
          activeMatches.some(
            (m) =>
              m.id === openMatchId &&
              m.status === 'expired' &&
              prev.find((p) => p.id === openMatchId)?.status !== 'expired'
          );
        if (purgedMatchIds.length === 0 && !openMatchBecameExpired) return prev;
        return activeMatches;
      });
    };

    const refreshActiveMatchesIfStale = (nowMs: number) => {
      if (!shouldRefreshOnResume(lastMatchesFetchedAtRef.current, nowMs, PWA_RESUME_STALE_REFRESH_MS)) {
        return;
      }
      lastMatchesFetchedAtRef.current = nowMs;
      void fetchActiveMatchesFromSupabase(currentUid).then((fresh) => {
        if (!fresh) return;
        const freshNow = Date.now();
        lastMatchesFetchedAtRef.current = freshNow;
        setMatches((prev) => {
          const openMatchId = activeMatchIdRef.current;
          const prevOpenMatch = openMatchId ? prev.find((m) => m.id === openMatchId) : undefined;
          const merged = mergeMatchesPreservingMessages(prev, fresh);
          if (prevOpenMatch && !merged.some((m) => m.id === prevOpenMatch.id)) {
            merged.unshift({ ...prevOpenMatch, status: 'expired' });
          }
          const { activeMatches } = purgeExpiredMatches(merged, freshNow, openMatchId);
          return activeMatches;
        });
      });
    };

    const handleResumeSync = () => {
      const isVisible =
        typeof document === 'undefined' || document.visibilityState === 'visible';
      const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
      if (!isVisible) return;

      const nowMs = Date.now();

      // Always purge stale expired matches immediately so users never tap a dead chat
      purgeExpiredMatchesImmediately(nowMs);
      // Silently refresh active chats only when > 60s stale
      if (isOnline) {
        refreshActiveMatchesIfStale(nowMs);
      }

      if (
        !shouldRunWakeResync({
          lastResyncAtMs: lastResumeSyncAtRef.current,
          nowMs,
          isVisible,
          isOnline,
          throttleMs: RESUME_SYNC_COOLDOWN_MS,
        })
      ) {
        return;
      }
      lastResumeSyncAtRef.current = nowMs;

      // Reset channel retry backoff on explicit wake/reconnect and rebuild subscriptions cleanly
      realtimeRetryCountRef.current = 0;
      clearRealtimeRetryTimer();
      setRealtimeReconnectKey((prev) => prev + 1);

      const currentOpenMatchId = activeMatchIdRef.current;
      if (currentOpenMatchId) {
        const currentMatch = matchesRef.current.find((m) => m.id === currentOpenMatchId);
        void Promise.all([
          fetchMatchMessagesFromSupabase(
            currentOpenMatchId,
            currentMatch?.createdAt ?? Date.now()
          ),
          fetchSingleMatchStatusFromSupabase(currentOpenMatchId, currentUid),
        ]).then(([loadedMessages, matchSnap]) => {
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

              return {
                ...m,
                messages: nextMessages,
                ...(matchSnap?.found
                  ? {
                      ...(matchSnap.status ? { status: matchSnap.status } : {}),
                      ...(matchSnap.timerStartedAt !== undefined
                        ? { timerStartedAt: matchSnap.timerStartedAt }
                        : {}),
                      ...(matchSnap.expiresAt !== undefined
                        ? { expiresAt: matchSnap.expiresAt }
                        : {}),
                      ...(matchSnap.extendedOnce !== undefined
                        ? { extendedOnce: matchSnap.extendedOnce }
                        : {}),
                      ...(matchSnap.extensionRequestedBy !== undefined
                        ? { extensionRequestedBy: matchSnap.extensionRequestedBy }
                        : {}),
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

          if (
            isViewingOpenChat &&
            loadedMessages &&
            hasUnreadPartnerMessages(loadedMessages, currentUid)
          ) {
            markMatchIncomingMessagesReadRef.current(currentOpenMatchId);
          }

          void syncAppBadge(totalUnreadBadgeCountRef.current);
        });
      }

      void fetchNotificationsFromSupabase(currentUid, blockedPeerIdsRef.current).then(
        (freshNotifs) => {
          if (freshNotifs) {
            setNotifications(
              filterNotificationsExcludingBlocked(freshNotifs, blockedPeerIdsRef.current)
            );
          }
          void syncAppBadge(totalUnreadBadgeCountRef.current);
        }
      );

      if (activeTabRef.current === 'radar' && isVisibleRef.current) {
        void refreshNearbyProfiles({
          syncOwnFirst: radarScopeRef.current !== 'turkey',
          forceLocationUpload: false,
        });
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        handleResumeSync();
      }
    };

    const handleWindowFocus = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const nowMs = Date.now();
      purgeExpiredMatchesImmediately(nowMs);
      if (typeof navigator === 'undefined' || navigator.onLine !== false) {
        refreshActiveMatchesIfStale(nowMs);
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleWindowFocus);
    window.addEventListener('online', handleResumeSync);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleWindowFocus);
      window.removeEventListener('online', handleResumeSync);
    };
  }, [isAuthenticated, authSession?.userId, refreshNearbyProfiles, clearRealtimeRetryTimer]);

  const isFetchingMatchesRef = useRef<boolean>(false);
  const activeAuthUidRef = useRef<string | null>(null);
  activeAuthUidRef.current = isAuthenticated
    ? toSupabaseUuid(user.id || authSession?.userId || '')
    : null;
  const handleRefreshMatchesListRef = useRef<() => Promise<void>>(async () => {});

  const markMatchIncomingMessagesRead = useCallback(
    (matchId: string) => {
      const uid = toSupabaseUuid(authSession?.userId || userRef.current.id || '');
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
      void markIncomingMessagesReadInSupabase(matchId, uid).finally(() => {
        if (
          typeof document !== 'undefined' &&
          !document.hidden &&
          (typeof navigator === 'undefined' || navigator.onLine !== false)
        ) {
          void handleRefreshMatchesListRef.current();
        }
      });
    },
    [authSession?.userId]
  );

  const markMatchIncomingMessagesReadRef = useRef(markMatchIncomingMessagesRead);
  markMatchIncomingMessagesReadRef.current = markMatchIncomingMessagesRead;

  // 4. Server-Enforced Chat Join (`join_match_chat`) + Lossless Merge of `public.messages`
  // Re-fetches and merges deduplicated messages whenever entering/re-entering an active chat.
  useEffect(() => {
    if (!activeMatchId || !isAuthenticated || activeTab !== 'chat') return;
    const activeMatch = matchesRef.current.find((m) => m.id === activeMatchId);
    const matchCreatedAt = activeMatch?.createdAt ?? Date.now();

    let cancelled = false;
    void Promise.all([
      joinMatchChatRpc(activeMatchId),
      fetchMatchMessagesFromSupabase(activeMatchId, matchCreatedAt),
    ])
      .then(([joinRes, loaded]) => {
        if (cancelled) return;
        if (!joinRes.ok) {
          console.error('[Karşılaş Chat] join_match_chat failed on room entry:', {
            matchId: activeMatchId,
            error: joinRes.error,
          });
          showToast(
            joinRes.error
              ? `Sohbet oturumu başlatılamadı: ${joinRes.error}`
              : 'Sohbet oturumu senkronize edilemedi. Bağlantını kontrol et.',
            4200,
            'warning'
          );
        }

        setMatches((prev) =>
          prev.map((m) => {
            if (m.id !== activeMatchId) return m;
            return {
              ...m,
              ...(loaded ? { messages: mergeChatMessages(m.messages, loaded) } : {}),
              unreadCount: 0,
              ...(joinRes.ok
                ? {
                    timerStartedAt:
                      joinRes.timerStartedAt !== undefined
                        ? joinRes.timerStartedAt
                        : m.timerStartedAt,
                    expiresAt: joinRes.expiresAt ?? m.expiresAt,
                    extendedOnce:
                      joinRes.extendedOnce !== undefined ? joinRes.extendedOnce : m.extendedOnce,
                    extensionRequestedBy:
                      joinRes.extensionRequestedBy !== undefined
                        ? joinRes.extensionRequestedBy
                        : m.extensionRequestedBy,
                  }
                : {}),
            };
          })
        );
        if (
          activeTabRef.current === 'chat' &&
          (typeof document === 'undefined' || document.visibilityState === 'visible')
        ) {
          markMatchIncomingMessagesReadRef.current(activeMatchId);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        console.error('[Karşılaş Chat] Unexpected error while entering chat room:', {
          matchId: activeMatchId,
          err,
        });
        showToast('Sohbet odasına bağlanırken bir hata oluştu. Lütfen tekrar dene.', 4200, 'warning');
      });

    return () => {
      cancelled = true;
    };
  }, [activeMatchId, activeTab, isAuthenticated, showToast]);

  // 4a. Dedicated, Stable Supabase Realtime Subscription for Active Chat `public.messages`
  // Isolated from radar/profile re-renders so incoming/outgoing messages are never dropped.
  useEffect(() => {
    if (!isAuthenticated || !authSession?.userId || !activeMatchId) return;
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

      const isDeleted = Boolean(row.is_deleted);
      const body = isDeleted ? '' : String(row.body ?? '');
      const createdAt = row.created_at ? Date.parse(row.created_at) : Date.now();
      const safeCreatedAt = Number.isFinite(createdAt) ? createdAt : Date.now();
      const scamScan = !isDeleted && body ? detectScamOrOffPlatformContent(body) : { detected: false };

      setMatches((prev) =>
        prev.map((match) => {
          if (match.id !== row.match_id) return match;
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
        setPartnerTypingByMatch((prev) =>
          prev[activeMatchId] ? { ...prev, [activeMatchId]: false } : prev
        );

        const isActivelyViewingThisChat =
          activeTabRef.current === 'chat' &&
          activeMatchIdRef.current === activeMatchId &&
          (typeof document === 'undefined' || document.visibilityState === 'visible');

        if (isActivelyViewingThisChat) {
          markMatchIncomingMessagesReadRef.current(activeMatchId);
        } else if (notifPrefsRef.current.messages) {
          triggerBrowserNotification(
            'Yeni Mesaj',
            '10 dakikalık sohbetinden yeni bir mesaj var.',
            `msg-${row.id || Date.now()}`
          );
        }
      }
    };

    let cancelled = false;
    const messagesChannel = supabase
      .channel(`kar-chat-messages-${activeMatchId}-${realtimeReconnectKey}`)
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
      .subscribe((status) => {
        scheduleRealtimeRecovery(status, () => cancelled);
      });

    return () => {
      cancelled = true;
      void supabase.removeChannel(messagesChannel);
    };
  }, [
    isAuthenticated,
    authSession?.userId,
    activeMatchId,
    realtimeReconnectKey,
    scheduleRealtimeRecovery,
  ]);

  // 4b. Global Online/Offline Presence (`kar-presence-global` Realtime Presence + 30s DB heartbeat)
  useEffect(() => {
    if (!isAuthenticated || !authSession?.userId) {
      setOnlineUserIds(new Set());
      return;
    }
    const currentUid = toSupabaseUuid(authSession.userId || '');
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
        scheduleRealtimeRecovery(status, () => cancelled);
      });

    const heartbeatTimer = window.setInterval(() => {
      if (cancelled) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void presenceChannel.track({
        user_id: currentUid,
        online_at: new Date().toISOString(),
      });
    }, PRESENCE_DB_HEARTBEAT_INTERVAL_MS);

    const handleVisibilityChange = () => {
      if (cancelled) return;
      if (document.visibilityState === 'hidden') {
        void presenceChannel.untrack();
      } else {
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
      if (activeTabRef.current === 'chat' && activeMatchIdRef.current) {
        markMatchIncomingMessagesRead(activeMatchIdRef.current);
      }
    };

    const handleBeforeUnload = () => {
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
      void presenceChannel.untrack();
      void supabase.removeChannel(presenceChannel);
    };
  }, [
    isAuthenticated,
    authSession?.userId,
    realtimeReconnectKey,
    markMatchIncomingMessagesRead,
    scheduleRealtimeRecovery,
  ]);

  // 4b-2. Real Foreground Presence Heartbeat (`heartbeat_my_presence` RPC)
  // - Throttles online (`true`) heartbeats to at most once every 30s (safe under 15 calls / 300s).
  // - Immediately sends offline (`false`) via mobile-safe `keepalive: true` on `visibilitychange(hidden)` / `pagehide`
  //   so locking the phone never falsely suppresses push notifications.
  useEffect(() => {
    if (!isAuthenticated || !authSession?.userId || accountGateState !== 'ACTIVE') return;

    let cancelled = false;
    let cachedAccessToken: string | null = null;
    let lastOnlineSentAtMs: number | null = null;
    let lastOfflineSentAtMs: number | null = null;

    void supabase.auth.getSession().then(({ data }) => {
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
    }, 60_000);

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
  }, [isAuthenticated, authSession?.userId, accountGateState]);

  // 4b-3. Active Chat Screen Presence (`set_active_chat_screen`)
  // Active room 25s refresh + `keepalive` teardown lives in `ChatScreen.tsx`;
  // ensure non-chat tabs always clear `active_chat_match_id` cleanly.
  useEffect(() => {
    if (!isAuthenticated || !authSession?.userId || accountGateState !== 'ACTIVE') return;
    if (activeTab !== 'chat' || !activeMatchId) {
      void setActiveChatScreenRpc(null).then((res) => {
        if (!res.ok) {
          console.error('[Karşılaş Chat] Failed to clear active chat screen:', res.error);
        }
      });
    }
  }, [isAuthenticated, authSession?.userId, accountGateState, activeTab, activeMatchId]);

  useEffect(() => {
    if (!isAuthenticated || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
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
            };
          }
        | undefined;
      if (!data?.type) return;

      if (data.type === 'KARSILAS_NAVIGATE' && typeof data.url === 'string') {
        applyAppDeepLink(data.url);
        return;
      }

      if (data.type === 'KARSILAS_PUSH_FOREGROUND' && data.payload) {
        const pushType = data.payload.type ?? 'message';
        const pushMatchId = data.payload.matchId ?? '';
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
        void syncAppBadge(Math.max(1, totalUnreadBadgeCountRef.current));
      }
    };

    navigator.serviceWorker.addEventListener('message', handleSwMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', handleSwMessage);
    };
  }, [isAuthenticated, applyAppDeepLink, presentInAppNotification]);

  // 4c. Active Chat Room Typing Broadcast Channel (`chat-room:<matchId>`)
  useEffect(() => {
    if (!isAuthenticated || !authSession?.userId || !activeMatchId) {
      activeChatRoomChannelRef.current = null;
      return;
    }
    const currentUid = toSupabaseUuid(authSession.userId || '');
    if (!currentUid) return;

    let cancelled = false;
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

    roomChannel.subscribe((status) => {
      scheduleRealtimeRecovery(status, () => cancelled);
    });
    activeChatRoomChannelRef.current = roomChannel;

    return () => {
      cancelled = true;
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
  }, [
    isAuthenticated,
    authSession?.userId,
    activeMatchId,
    realtimeReconnectKey,
    scheduleRealtimeRecovery,
  ]);

  const handleStopTyping = useCallback(
    (matchId: string) => {
      if (typingStopTimerRef.current) {
        window.clearTimeout(typingStopTimerRef.current);
        typingStopTimerRef.current = null;
      }
      typingLastSentRef.current = 0;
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
      const roomChannel = activeChatRoomChannelRef.current;
      const currentUid = toSupabaseUuid(authSession?.userId || userRef.current.id || '');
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
    if (!isAuthenticated || !authSession?.userId) {
      hasChatRealtimeSubscribedOnceRef.current = false;
      isChatRealtimeConnectedRef.current = false;
      setIsChatRealtimeConnected(false);
      return;
    }
    const currentUid = toSupabaseUuid(authSession.userId);
    if (!currentUid) return;

    let cancelled = false;
    const radarProfilesChannel = supabase.channel(
      `radar-profiles-live-${realtimeReconnectKey}`
    );
    const channel = supabase.channel(`karsilas-live-${realtimeReconnectKey}`);

    // Subscribe to live presence/location/profile updates on `public.profiles`
    // Strictly debounced and active only while Radar is ON and user is viewing Radar tab
    const handleRemotePresenceChange = (changedUid: string) => {
      if (changedUid && changedUid === currentUid) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (!isVisibleRef.current || activeTabRef.current !== 'radar') return;

      if (realtimeRefreshTimerRef.current) {
        window.clearTimeout(realtimeRefreshTimerRef.current);
      }
      realtimeRefreshTimerRef.current = window.setTimeout(() => {
        if (isVisibleRef.current && activeTabRef.current === 'radar') {
          void refreshNearbyProfiles({ syncOwnFirst: false });
        }
      }, REALTIME_RADAR_DEBOUNCE_MS);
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

    radarProfilesChannel.subscribe((status) => {
      scheduleRealtimeRecovery(status, () => cancelled);
    });

    // Listen to matches INSERT, UPDATE (timer_started_at, expires_at, extended_once, extension_requested_by), and DELETE
    channel.on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'matches' },
      (payload) => {
        const row = payload.new as { id?: string; user_a?: string; user_b?: string } | undefined;
        if (!row) return;
        if (row.user_a !== currentUid && row.user_b !== currentUid) return;

        void fetchActiveMatchesFromSupabase(currentUid).then((fresh) => {
          if (!fresh) return;
          setMatches((prev) => mergeMatchesPreservingMessages(prev, fresh));
          if (notifPrefsRef.current.newMatches) {
            triggerBrowserNotification(
              'Yeni Eşleşme ✨',
              'Yeni bir karşılıklı onay aldın ✨ 10 dk sohbet açıldı.',
              `match-${row.id || Date.now()}`
            );
          }
        });
      }
    );

    channel.on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'matches' },
      (payload) => {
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

        const isRowExpired = row.status === 'expired';
        if (isRowExpired && activeMatchIdRef.current !== row.id) {
          setMatches((prev) => prev.filter((m) => m.id !== row.id));
          return;
        }

        const myThemeRaw = isUserA ? row.chat_theme_a : row.chat_theme_b;

        const parsedTimerStart =
          row.timer_started_at === null
            ? null
            : row.timer_started_at && Number.isFinite(Date.parse(row.timer_started_at))
              ? Date.parse(row.timer_started_at)
              : undefined;
        const parsedExpires =
          row.expires_at && Number.isFinite(Date.parse(row.expires_at))
            ? Date.parse(row.expires_at)
            : undefined;

        setMatches((prev) =>
          prev.map((m) =>
            m.id !== row.id
              ? m
              : {
                  ...m,
                  ...(row.status !== undefined && row.status !== null
                    ? { status: String(row.status) }
                    : {}),
                  ...(parsedTimerStart !== undefined ? { timerStartedAt: parsedTimerStart } : {}),
                  ...(parsedExpires !== undefined ? { expiresAt: parsedExpires } : {}),
                  ...(typeof row.extended_once === 'boolean'
                    ? { extendedOnce: row.extended_once }
                    : {}),
                  ...(row.extension_requested_by !== undefined
                    ? { extensionRequestedBy: row.extension_requested_by }
                    : {}),
                  ...(myThemeRaw !== undefined
                    ? { chatTheme: normalizeChatThemeKey(myThemeRaw) }
                    : {}),
                  ...(row.chat_theme_a !== undefined
                    ? { chatThemeA: normalizeChatThemeKey(row.chat_theme_a) }
                    : {}),
                  ...(row.chat_theme_b !== undefined
                    ? { chatThemeB: normalizeChatThemeKey(row.chat_theme_b) }
                    : {}),
                }
          )
        );
      }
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
            void fetchActiveMatchesFromSupabase(currentUid).then((fresh) => {
              if (!fresh) return;
              setMatches((prev) => mergeMatchesPreservingMessages(prev, fresh));
            });
          }
        });
      }
    );

    // Global Real-Time Messages subscription (`public.messages` INSERT/UPDATE across all matches)
    // Primary driver for bottom-nav "Sohbet" & per-thread unread counts without polling.
    const handleGlobalRealtimeMessageEvent = (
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

      const isDeleted = Boolean(row.is_deleted);
      const body = isDeleted ? '' : String(row.body ?? '');
      const createdAt = row.created_at ? Date.parse(row.created_at) : Date.now();
      const safeCreatedAt = Number.isFinite(createdAt) ? createdAt : Date.now();
      const scamScan =
        !isDeleted && body ? detectScamOrOffPlatformContent(body) : { detected: false };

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
        scamWarningTriggered: scamScan.detected,
      };

      const localMatchExists = matchesRef.current.some((m) => m.id === row.match_id);
      if (!localMatchExists) {
        if (eventType === 'INSERT') {
          void handleRefreshMatchesListRef.current();
        }
        return;
      }

      setMatches((prev) => {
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

    channel.on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'messages' },
      (payload) => handleGlobalRealtimeMessageEvent(payload, 'INSERT')
    );

    channel.on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'messages' },
      (payload) => handleGlobalRealtimeMessageEvent(payload, 'UPDATE')
    );

    channel.subscribe((status) => {
      if (cancelled) return;
      const connected = isChatRealtimeSubscribedStatus(status);
      const wasConnected = isChatRealtimeConnectedRef.current;
      isChatRealtimeConnectedRef.current = connected;
      setIsChatRealtimeConnected(connected);

      if (connected) {
        if (!wasConnected && hasChatRealtimeSubscribedOnceRef.current) {
          void handleRefreshMatchesListRef.current();
        }
        hasChatRealtimeSubscribedOnceRef.current = true;
      }

      scheduleRealtimeRecovery(status, () => cancelled);
    });

    return () => {
      cancelled = true;
      isChatRealtimeConnectedRef.current = false;
      setIsChatRealtimeConnected(false);
      if (realtimeRefreshTimerRef.current) {
        window.clearTimeout(realtimeRefreshTimerRef.current);
        realtimeRefreshTimerRef.current = null;
      }
      void supabase.removeChannel(radarProfilesChannel);
      void supabase.removeChannel(channel);
    };
  }, [
    isAuthenticated,
    authSession?.userId,
    realtimeReconnectKey,
    refreshNearbyProfiles,
    presentInAppNotification,
    showToast,
    scheduleRealtimeRecovery,
  ]);

  // 6. 1-Second Clock for Ephemeral Chat Auto-Purge & 5m / 1m Critical Countdown Warnings
  useEffect(() => {
    const interval = window.setInterval(() => {
      const tick = Date.now();
      setNow(tick);

      for (const match of matchesRef.current) {
        // Don't warn on chats whose server timer hasn't started yet or already ended
        if (match.status === 'expired' || !match.timerStartedAt) continue;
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

      setMatches((prev) => {
        const openMatchId = activeMatchIdRef.current;
        const { activeMatches, purgedMatchIds } = purgeExpiredMatches(prev, tick, openMatchId);
        const openMatchBecameExpired =
          Boolean(openMatchId) &&
          activeMatches.some(
            (m) =>
              m.id === openMatchId &&
              m.status === 'expired' &&
              prev.find((p) => p.id === openMatchId)?.status !== 'expired'
          );
        if (purgedMatchIds.length === 0 && !openMatchBecameExpired) return prev;
        return activeMatches;
      });
    }, 1000);

    return () => window.clearInterval(interval);
  }, [activeMatchId, presentInAppNotification, forceRadarOffFromServer]);

  const matchedProfileIds = useMemo(() => matches.map((m) => m.profileId), [matches]);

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
    () => computeUnreadNotificationCount(notifications),
    [notifications]
  );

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
    const handlePopState = () => {
      applyAppDeepLink(window.location.href);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [applyAppDeepLink]);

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
  };

  const handleCompleteOnboarding = async (completedUser: CurrentUserProfile) => {
    userRef.current = completedUser;
    setUser(completedUser);
    setAccountGateState('ACTIVE');
    radarScopeRef.current = 'turkey';
    setRadarScope('turkey');
    intentFilterRef.current = 'all';
    setIntentFilter('all');
    cacheUserNickname(completedUser.id, completedUser.firstName);
    if (isAuthenticated) {
      const existingProfile = await fetchUserProfileFromSupabase(completedUser.id);
      const chosenPreset = findPresetAvatar(completedUser.selectedAvatarId);
      const initialBirthDate =
        !existingProfile?.birth_date && completedUser.birthDate
          ? completedUser.birthDate
          : undefined;
      await ensureUserProfileUpsert({
        userId: completedUser.id,
        nickname: completedUser.firstName,
        birthDate: initialBirthDate,
        age: completedUser.age,
        gender: completedUser.gender,
        profession: completedUser.occupation,
        category: completedUser.intent,
        statusNote: completedUser.liveNote,
        avatarId: chosenPreset ? chosenPreset.id : null,
        avatarUrl: chosenPreset
          ? formatPresetAvatarValue(chosenPreset.id)
          : completedUser.photos?.[0]?.src,
        radarScope: 'turkey',
        onboardingCompleted: true,
      });
      if (completedUser.city || completedUser.district) {
        const cleanCity = normalizeTurkishCityName(completedUser.city) ?? null;
        const cleanDistrict = completedUser.district?.trim() || null;
        lastSyncedCityDistrictRef.current = `${cleanCity ?? ''}|${cleanDistrict ?? ''}`;
        savePersistedUserPrefs(completedUser.id, {
          city: cleanCity,
          district: cleanDistrict,
        });
        await updateMyCityDistrictRpc({ city: cleanCity, district: cleanDistrict });
      }
      void refreshNearbyProfiles({
        force: true,
        syncOwnFirst: false,
        scopeOverride: 'turkey',
        categoryOverride: 'all',
      });
    }
    setActiveTab('radar');
  };

  const handleActivateVisibility = async () => {
    setIsLocating(true);
    const posRes = await requestCurrentGpsPosition({ forceFresh: true });
    setIsLocating(false);

    if (!posRes.ok && posRes.errorReason === 'permission_denied') {
      setLocationPermissionDenied(true);
      forceRadarOffFromServer();
      return;
    }

    const visRes = await setRadarVisibilityRpc({ visible: true });
    if (!visRes.ok) {
      showToast(visRes.error ?? 'Görünürlük açılamadı. Lütfen tekrar dene.');
      return;
    }

    lastActivatedAtRef.current = Date.now();
    setLocationPermissionDenied(false);
    isVisibleRef.current = true;
    setIsVisible(true);
    savePersistedVisibility(true);

    const activeCoord = posRes.ok && posRes.coord ? posRes.coord : createFallbackCoordinate();
    await syncGpsCoordinate(activeCoord, { fetchAfter: true, forceUpload: true, forceGeocode: true });

    showToast('Konumun açıldı · Yakındaki kişiler listeleniyor.');
  };

  const handleDeactivateVisibility = async () => {
    forceRadarOffFromServer('Konumun kapatıldı · Artık görünmezsin.');
    setPassedIds([]);
    setSkippedHistory([]);
    setWavedIds([]);
    if (isAuthenticated) {
      await setRadarVisibilityRpc({ visible: false });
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

  const handleRefreshMatchesList = useCallback(async () => {
    const uid = toSupabaseUuid(userRef.current.id || authSession?.userId || '');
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
      }
    } finally {
      isFetchingMatchesRef.current = false;
    }
  }, [authSession?.userId, isAuthenticated]);

  handleRefreshMatchesListRef.current = handleRefreshMatchesList;

  // Immediate silent chat/unread sync on visibilitychange, window focus, and network reconnect.
  // Primary unread sync runs over Supabase Realtime (`karsilas-live`), with listeners cleaned up on unmount.
  useEffect(() => {
    if (!isAuthenticated || !authSession?.userId) return;
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    const triggerImmediateChatSync = () => {
      const uid = toSupabaseUuid(userRef.current.id || authSession?.userId || '');
      if (
        !shouldRunSilentChatRefresh({
          isAuthenticated: true,
          userId: uid,
          isHidden: document.hidden,
          isOnline: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
          isFetching: isFetchingMatchesRef.current,
        })
      ) {
        return;
      }
      void handleRefreshMatchesListRef.current();
    };

    const handleVisibilityChange = () => {
      if (!document.hidden) {
        triggerImmediateChatSync();
      }
    };
    const handleWindowFocus = () => {
      triggerImmediateChatSync();
    };
    const handleOnline = () => {
      triggerImmediateChatSync();
    };
    const handleOffline = () => {
      isChatRealtimeConnectedRef.current = false;
      setIsChatRealtimeConnected(false);
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleWindowFocus);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleWindowFocus);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [isAuthenticated, authSession?.userId]);

  // 15000ms polling fallback ONLY when authenticated, page is visible, and Realtime is disconnected.
  // No interval timer is allocated while Supabase Realtime is connected; cleaned up on reconnect/unmount.
  useEffect(() => {
    if (!isAuthenticated || !authSession?.userId || isChatRealtimeConnected) return;
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    const intervalId = window.setInterval(() => {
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
    }, CHAT_REALTIME_FALLBACK_POLL_MS);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [isAuthenticated, authSession?.userId, isChatRealtimeConnected]);

  const handleRefreshNotificationsList = useCallback(async () => {
    if (!isAuthenticated) return;
    const uid = toSupabaseUuid(userRef.current.id || authSession?.userId || '');
    if (!uid) return;
    const freshNotifs = await fetchNotificationsFromSupabase(uid, blockedPeerIdsRef.current);
    if (freshNotifs) {
      const excluded = [...blockedIdsRef.current, ...blockedPeerIdsRef.current];
      setNotifications(filterNotificationsExcludingBlocked(freshNotifs, excluded));
    }
  }, [authSession?.userId, isAuthenticated]);

  const handleRefreshRadar = async () => {
    if (!isAuthenticated || isRefreshingRadar) return;
    if (!isVisibleRef.current) return;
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
        setNotifications(filterNotificationsExcludingBlocked(freshNotifs, excluded));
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

      const nextCoord = posRes.ok && posRes.coord ? posRes.coord : liveCoordsRef.current;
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
    await syncOwnOsmLocation(posRes.coord);
  };

  const handlePass = async (profileId: string) => {
    const target = profiles.find((p) => p.id === profileId);

    if (target) {
      setSkippedHistory((prev) => pushSkippedProfile(prev, target));
    }
    setPassedIds((prev) => (prev.includes(profileId) ? prev : [...prev, profileId]));
    if (isAuthenticated) {
      await skipRadarProfileInSupabase({
        currentUserId: userRef.current.id || authSession?.userId,
        targetId: profileId,
      });
    }
  };

  const handleRewindLastPass = async (specificProfileId?: string) => {
    const { targetId, restored, nextStack, nextPassedIds } = popEligibleSkippedProfile(
      skippedHistory,
      passedIds,
      protectedUndoUserIds,
      specificProfileId
    );
    setSkippedHistory(nextStack);
    setPassedIds(nextPassedIds);
    if (!targetId) {
      return;
    }

    if (restored) {
      setProfiles((prev) => promoteRestoredProfileToTop(prev, restored));
    }
    const uid = userRef.current.id || authSession?.userId;
    if (isAuthenticated && uid) {
      await undoLastPassInSupabase(uid, targetId);
    }
  };

  const handleWave = async (profileId: string) => {
    if (!isAuthenticated) {
      setWavedIds((prev) => (prev.includes(profileId) ? prev : [...prev, profileId]));
      return;
    }

    // Use hardened `send_meetup_request` RPC so rejected/muted senders are strictly enforced
    // server-side; DB triggers handle notifications & push (NEVER call `/api/send-push` on failure).
    const res = await sendMeetupRequestRpc(profileId);
    if (!res.ok || res.limitReached || res.rejectedByTarget) {
      setWavedIds((prev) => prev.filter((id) => id !== profileId));
      const trimmedServerErr = res.error?.trim();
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

    setWavedIds((prev) => (prev.includes(profileId) ? prev : [...prev, profileId]));

    if (res.matched) {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate([40, 30, 60]);
      }

      const freshMatches = await fetchActiveMatchesFromSupabase(user.id);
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
  };

  const handleAcceptMeetupRequest = async (notification: AppNotification) => {
    if (!isAuthenticated || !user.id) return;
    if (acceptingNotifIdsRef.current.has(notification.id)) return;
    acceptingNotifIdsRef.current.add(notification.id);

    try {
      const requesterId = notification.actorId;
      if (!requesterId) {
        console.error('[Karşılaş Notifications] Missing senderId (actorId) on notification:', notification.id);
        setNotifications((prev) =>
          prev.map((item) =>
            item.id === notification.id ? { ...item, status: 'accepted', isRead: true } : item
          )
        );
        void respondToMeetupRequestInSupabase(notification.id, 'accepted').then((res) => {
          if (!res.ok) {
            console.error('[Karşılaş Notifications] Non-blocking status update failed:', res.error);
          }
        });
        if (notification.referenceId) {
          openChatRoom(notification.referenceId);
        }
        return;
      }

      // 1. Primary accept RPC: accept_meetup_request(senderId, notificationId)
      const acceptRes = await acceptMeetupRequestRpc(requesterId, notification.id);
      let resolvedMatchId: string | null = acceptRes.matchId;

      // 2. Refresh notifications & active matches (get_my_active_matches()) in parallel
      const [freshMatchesResult, freshNotifsResult] = await Promise.allSettled([
        fetchActiveMatchesFromSupabase(user.id),
        fetchNotificationsFromSupabase(user.id, blockedPeerIdsRef.current),
      ]);

      const freshMatches =
        freshMatchesResult.status === 'fulfilled' ? freshMatchesResult.value : null;
      const freshNotifs =
        freshNotifsResult.status === 'fulfilled' ? freshNotifsResult.value : null;

      if (freshMatchesResult.status === 'rejected') {
        console.error(
          '[Karşılaş Notifications] Active matches refresh failed after accept:',
          freshMatchesResult.reason
        );
      }
      if (freshNotifsResult.status === 'rejected') {
        console.error(
          '[Karşılaş Notifications] Notifications refresh failed after accept:',
          freshNotifsResult.reason
        );
      }

      // 3. Fallback: if match_id was missing in accept_meetup_request payload,
      // resolve from get_my_active_matches() by matching other_user_id (requesterId) before aborting.
      if (!resolvedMatchId && freshMatches) {
        resolvedMatchId = resolveMatchIdFromActiveMatches(freshMatches, requesterId);
      }
      if (!resolvedMatchId) {
        const directActiveRes = await getMyActiveMatchesRpc();
        if (directActiveRes.ok && directActiveRes.rows) {
          resolvedMatchId = resolveMatchIdFromActiveMatches(directActiveRes.rows, requesterId);
        }
      }

      if (!resolvedMatchId) {
        console.error('[Karşılaş Notifications] Could not resolve match_id after accept_meetup_request:', {
          notificationId: notification.id,
          senderId: requesterId,
          acceptError: acceptRes.error,
        });
        showToast(
          acceptRes.error || 'Tanışma isteği kabul edilemedi. Lütfen tekrar dene.',
          4200,
          'warning'
        );
        return;
      }

      // 4. Non-blocking notification row status/read sync (must never block chat navigation)
      const applyAcceptedNotification = (items: AppNotification[]): AppNotification[] =>
        items.map((item) =>
          item.id === notification.id
            ? {
                ...item,
                status: 'accepted',
                isRead: true,
                referenceId: resolvedMatchId ?? item.referenceId,
              }
            : item
        );

      if (freshNotifs) {
        setNotifications(applyAcceptedNotification(freshNotifs));
      } else {
        setNotifications((prev) => applyAcceptedNotification(prev));
      }

      void respondToMeetupRequestInSupabase(notification.id, 'accepted')
        .then((res) => {
          if (!res.ok) {
            console.error('[Karşılaş Notifications] Non-blocking notification update failed:', res.error);
          }
        })
        .catch((err) => {
          console.error('[Karşılaş Notifications] Non-blocking notification update exception:', err);
        });

      const myName = userRef.current.firstName.trim() || 'Bir kullanıcı';
      void createNotificationInSupabase({
        userId: requesterId,
        actorId: user.id,
        type: 'match',
        title: 'Eşleştiniz ✨',
        body: `${myName} tanışma isteğini kabul etti ✨ 10 dakikalık sohbet başladı.`,
        status: 'info',
        referenceId: resolvedMatchId,
      }).catch((err) => {
        console.error('[Karşılaş Notifications] Match notification create error:', err);
      });

      // 5. Merge fresh matches and guarantee the accepted match exists in state even if
      // timer_started_at is null or the list hasn't caught up yet, so ChatScreen mounts the room.
      const matchedPeerFromList =
        freshMatches?.find((m) => m.id === resolvedMatchId || m.profileId === requesterId) ?? null;

      setMatches((prev) => {
        const merged = freshMatches ? mergeMatchesPreservingMessages(prev, freshMatches) : prev;
        return ensureMatchThreadInList(merged, resolvedMatchId, {
          senderId: requesterId,
          displayName: matchedPeerFromList?.displayName ?? notification.actorName,
          avatarSrc: matchedPeerFromList?.avatarSrc ?? notification.actorAvatarUrl,
          avatarId: matchedPeerFromList?.peerAvatarId ?? notification.actorAvatarId ?? null,
          gender: matchedPeerFromList?.peerGender ?? notification.actorGender ?? null,
          intent: matchedPeerFromList?.intent ?? null,
          liveNote: matchedPeerFromList?.quotedLiveNote ?? '',
        });
      });

      // 6. Switch active tab to chat, set selectedMatchId = resolvedMatchId, and sync /?tab=chat&match=<matchId>
      openChatRoom(resolvedMatchId);

      const partnerDisplayName =
        matchedPeerFromList?.displayName || notification.actorName?.trim() || '';
      showToast(
        partnerDisplayName
          ? `${partnerDisplayName} ile eşleştin ✨ Sohbet açıldı.`
          : 'Tanışma isteği kabul edildi ✨ Sohbet açıldı.'
      );
    } catch (err) {
      console.error('[Karşılaş Notifications] handleAcceptMeetupRequest unexpected error:', err);
      showToast('Tanışma isteği kabul edilirken bir hata oluştu. Lütfen tekrar dene.', 4200, 'warning');
    } finally {
      acceptingNotifIdsRef.current.delete(notification.id);
    }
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

  const handleMuteMeetupRequester = async (notification: AppNotification) => {
    if (!notification.actorId) return;
    const res = await muteMeetupRequesterRpc(notification.actorId);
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
    await respondToMeetupRequestInSupabase(notification.id, 'rejected');
    setNotifications((prev) => prev.filter((item) => item.id !== notification.id));
    showToast('Bu kullanıcıdan gelen tanışma istekleri engellendi.');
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
      const targetMatchId = targetMatch?.id ?? notification.referenceId ?? null;
      if (targetMatchId) {
        openChatRoom(targetMatchId);
      } else {
        setActiveTab('chat');
      }
    }
  };

  const handleMarkAllNotificationsRead = () => {
    setNotifications((prev) => prev.map((item) => ({ ...item, isRead: true })));
    if (isAuthenticated && user.id) {
      void markAllNotificationsReadInSupabase(user.id);
    }
    showToast('Tüm bildirimler okundu işaretlendi');
  };

  const handleClearAllNotifications = () => {
    setNotifications([]);
    if (isAuthenticated && user.id) {
      void clearAllNotificationsInSupabase(user.id);
    }
    showToast('Bildirimler temizlendi');
  };

  const handleDeleteNotification = (notificationId: string) => {
    setNotifications((prev) => prev.filter((item) => item.id !== notificationId));
    if (isAuthenticated) {
      void deleteNotificationInSupabase(notificationId);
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
    replyToId?: string | null
  ): Promise<{ ok: boolean; error?: string }> => {
    const ts = Date.now();
    const targetMatch = matchesRef.current.find((m) => m.id === matchId);
    if (!targetMatch || !isAuthenticated) {
      return { ok: false, error: 'Aktif sohbet bulunamadı.' };
    }

    if (
      targetMatch.status === 'expired' ||
      (Boolean(targetMatch.timerStartedAt) && targetMatch.expiresAt <= ts)
    ) {
      setMatches((prev) =>
        prev.map((m) => (m.id === matchId ? { ...m, status: 'expired' } : m))
      );
      return { ok: false, error: 'Bu sohbet sona erdi.' };
    }

    const safeText = typeof text === 'string' ? text.trim() : '';
    if (!safeText) {
      return { ok: false, error: 'Boş mesaj gönderilemez.' };
    }
    const scamScan = detectScamOrOffPlatformContent(safeText);

    handleStopTyping(matchId);

    const tempId = `temp_out_${ts}_${Math.random().toString(36).slice(2, 6)}`;
    const senderUid = userRef.current.id || authSession?.userId || user.id;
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

    const sent = await sendMessageToSupabase({
      matchId,
      senderId: senderUid,
      body: safeText,
      replyToId: replyToId ?? null,
    });

    if (!sent.ok) {
      const endedErr = isEndedMatchErrorText(sent.error);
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
      const errText = endedErr
        ? 'Bu sohbet sona erdi.'
        : sent.error || 'Mesaj gönderilemedi. Bağlantını kontrol et.';
      showToast(errText);
      return { ok: false, error: errText };
    }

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
  };

  const handleRequestChatExtension = async (matchId: string) => {
    if (!isAuthenticated) return;
    const targetMatch = matchesRef.current.find((m) => m.id === matchId);
    if (
      !targetMatch ||
      !targetMatch.timerStartedAt ||
      targetMatch.extendedOnce ||
      targetMatch.status === 'expired' ||
      targetMatch.expiresAt <= Date.now()
    ) {
      return;
    }
    const res = await handleChatExtensionRpc(matchId);
    if (!res.ok) {
      showToast(res.error ?? 'Sohbet uzatma isteği işlenemedi.');
      return;
    }

    setMatches((prev) =>
      prev.map((m) =>
        m.id !== matchId
          ? m
          : {
              ...m,
              ...(res.expiresAt ? { expiresAt: res.expiresAt } : {}),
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
  };

  const handleEditChatMessage = async (
    matchId: string,
    messageId: string,
    newBody: string
  ): Promise<{ ok: boolean; error?: string }> => {
    const trimmed = newBody.trim();
    if (!trimmed) return { ok: false, error: 'Mesaj metni boş olamaz.' };
    if (isAuthenticated) {
      const res = await editMessageRpc(messageId, trimmed);
      if (!res.ok) {
        const msg = res.error ?? 'Mesaj düzenlenemedi.';
        showToast(msg);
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
  };

  const handleDeleteChatMessage = async (
    matchId: string,
    messageId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (isAuthenticated) {
      const res = await deleteMessageRpc(messageId);
      if (!res.ok) {
        const msg = res.error ?? 'Mesaj silinemedi.';
        showToast(msg);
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
  };

  const handleTogglePinChatMessage = async (
    matchId: string,
    messageId: string
  ): Promise<{ ok: boolean; error?: string }> => {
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

  const handleEndChat = async (match: MatchThread) => {
    setMatches((prev) => prev.filter((m) => m.id !== match.id));
    if (activeMatchIdRef.current === match.id) {
      setActiveMatchId(null);
    }
    if (isAuthenticated) {
      await endMatchChatInSupabase(match.id);
    }
    showToast('Sohbet sonlandırıldı.');
  };

  const handleReportChatUser = async (
    match: MatchThread,
    reasonId: ChatReportReasonId,
    note: string
  ): Promise<boolean> => {
    const reasonLabel =
      CHAT_REPORT_REASONS.find((item) => item.id === reasonId)?.label ?? reasonId;
    if (isAuthenticated && user.id) {
      const res = await reportUserInSupabase({
        reporterId: user.id,
        targetId: match.profileId,
        matchId: match.id,
        reason: reasonLabel,
        details: note,
      });
      if (!res.ok) {
        showToast(res.error ?? 'Şikayet gönderilemedi. Lütfen tekrar dene.');
        return false;
      }
    }
    showToast('Şikayetin alındı. Ekibimiz inceleyecektir.');
    return true;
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

  const handleBlockChatUser = async (match: MatchThread) => {
    const targetId = match.profileId;
    const matchedProfile = profiles.find((p) => p.id === targetId);
    const resolvedName =
      match.displayName?.trim() || matchedProfile?.firstName?.trim() || 'Engellenen Kullanıcı';
    const resolvedAvatar = match.avatarSrc ?? matchedProfile?.photos?.[0]?.src ?? null;
    const resolvedArea = matchedProfile?.areaLabel ?? '';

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
    setMatches((prev) => prev.filter((m) => m.profileId !== targetId && m.id !== match.id));
    clearLocalNotificationsForBlockedUser(targetId, match.id);
    setActiveMatchId(null);

    if (isAuthenticated && user.id) {
      await blockUserInSupabase({
        reporterId: user.id,
        targetId,
        matchId: match.id,
      });
      if (isVisibleRef.current) {
        void refreshNearbyActiveCount();
      }
    }

    showToast('Kullanıcı engellendi.');
  };

  const handleSubmitReport = async (category: ReportCategoryId) => {
    if (!reportTarget) return;
    const { id: targetId, name: targetName, matchId } = reportTarget;
    const matchedProfile = profiles.find((p) => p.id === targetId);
    const matchedThread = matches.find((m) => m.profileId === targetId);
    const resolvedName =
      targetName?.trim() ||
      matchedProfile?.firstName?.trim() ||
      matchedThread?.displayName?.trim() ||
      'Engellenen Kullanıcı';
    const resolvedAvatar =
      matchedProfile?.photos?.[0]?.src ?? matchedThread?.avatarSrc ?? null;
    const resolvedArea = matchedProfile?.areaLabel ?? '';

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

    const result = submitProfileReport(profiles, targetId, user.id, category);
    setProfiles(result.profiles);
    if (!blockedIdsRef.current.includes(targetId)) {
      blockedIdsRef.current = [...blockedIdsRef.current, targetId];
    }
    if (!blockedPeerIdsRef.current.includes(targetId)) {
      blockedPeerIdsRef.current = [...blockedPeerIdsRef.current, targetId];
    }
    setBlockedIds((prev) => (prev.includes(targetId) ? prev : [...prev, targetId]));
    setMatches((prev) => prev.filter((m) => m.profileId !== targetId));
    clearLocalNotificationsForBlockedUser(targetId, matchId);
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

  const handleReportInappropriatePhoto = async (profile: {
    id: string;
    displayName?: string;
    firstName?: string;
    photos?: Array<{ src: string }>;
    areaLabel?: string;
  }) => {
    const targetId = profile.id;
    const resolvedName =
      profile.displayName?.trim() || profile.firstName?.trim() || 'Engellenen Kullanıcı';
    const resolvedAvatar = profile.photos?.[0]?.src ?? null;

    setBlockedUserRecords((prev) => ({
      ...prev,
      [targetId]: {
        id: targetId,
        displayName: resolvedName,
        avatarUrl: resolvedAvatar ?? prev[targetId]?.avatarUrl ?? null,
        areaLabel: profile.areaLabel || prev[targetId]?.areaLabel || '',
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
    setMatches((prev) => prev.filter((m) => m.profileId !== targetId));
    clearLocalNotificationsForBlockedUser(targetId);

    if (isAuthenticated && user.id) {
      await blockAndReportUserInSupabase({
        reporterId: user.id,
        targetId,
        reason: 'Uygunsuz profil fotoğrafı',
      });
    }
    showToast('Uygunsuz fotoğraf bildirildi ve kullanıcı engellendi.');
  };

  const handleBlockMeetupRequestsFromRadar = async (profile: {
    id: string;
    displayName?: string;
    firstName?: string;
    photos?: Array<{ src: string }>;
    areaLabel?: string;
  }): Promise<{ ok: boolean; error?: string }> => {
    const targetId = profile.id;
    const resolvedName =
      profile.displayName?.trim() || profile.firstName?.trim() || 'Kullanıcı';
    const resolvedAvatar = profile.photos?.[0]?.src ?? null;

    if (isAuthenticated && user.id) {
      const res = await blockMeetupRequestsFromUserRpc(targetId);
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
  };

  const handleReportRadarProfile = (profile: {
    id: string;
    displayName?: string;
    firstName?: string;
  }) => {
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
  }) => {
    const targetId = profile.id;
    const resolvedName =
      profile.displayName?.trim() || profile.firstName?.trim() || 'Engellenen Kullanıcı';
    const resolvedAvatar = profile.photos?.[0]?.src ?? null;

    setBlockedUserRecords((prev) => ({
      ...prev,
      [targetId]: {
        id: targetId,
        displayName: resolvedName,
        avatarUrl: resolvedAvatar ?? prev[targetId]?.avatarUrl ?? null,
        areaLabel: profile.areaLabel || prev[targetId]?.areaLabel || '',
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
    setMatches((prev) => prev.filter((m) => m.profileId !== targetId));
    clearLocalNotificationsForBlockedUser(targetId);

    if (isAuthenticated && user.id) {
      await blockUserInSupabase({
        reporterId: user.id,
        targetId,
      });
      if (isVisibleRef.current) {
        void refreshNearbyActiveCount();
      }
    }
    showToast('Kullanıcı engellendi.');
  };

  const handleUnmuteMeetupRequester = async (targetUserId: string) => {
    const previousSnapshot = mutedRequesterRecords;
    setMutedRequesterRecords((prev) => prev.filter((item) => item.id !== targetUserId));
    setMutedRadarIds((prev) => removeIdFromUndoIds(prev, targetUserId));

    if (isAuthenticated && user.id) {
      const res = await unmuteMeetupRequesterInSupabase(user.id, targetUserId);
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
    }
    showToast('Tanışma isteği engeli kaldırıldı.');
  };

  const handleUpdateProfile = async (
    updates: Partial<CurrentUserProfile>
  ): Promise<{ ok: boolean; error?: string }> => {
    const resolvedSupabaseUserId = toSupabaseUuid(userRef.current.id || authSession?.userId || '');
    const { city: _ignoredCity, district: _ignoredDistrict, ...safeUpdates } = updates;
    void _ignoredCity;
    void _ignoredDistrict;
    const previousBirthDate = userRef.current.birthDate?.trim() || '';
    const candidateNextBirthDate =
      typeof safeUpdates.birthDate === 'string' ? safeUpdates.birthDate.trim() : '';
    const isSettingInitialBirthDate =
      !previousBirthDate && /^\d{4}-\d{2}-\d{2}$/.test(candidateNextBirthDate);

    const nextUser: CurrentUserProfile = {
      ...userRef.current,
      ...safeUpdates,
      birthDate: previousBirthDate || (isSettingInitialBirthDate ? candidateNextBirthDate : undefined),
      id: resolvedSupabaseUserId || userRef.current.id,
    };

    if (isAuthenticated) {
      const res = await updateUserProfileInSupabase(nextUser, 'area', {
        allowInitialBirthDate: isSettingInitialBirthDate,
      });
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
  };

  const handleHydrateProfile = useCallback((hydrated: Partial<CurrentUserProfile>) => {
    setUser((prev) => {
      const next = { ...prev, ...hydrated };
      userRef.current = next;
      return next;
    });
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
      if (isVisibleRef.current) {
        void refreshNearbyProfiles({
          force: true,
          syncOwnFirst: false,
          categoryOverride: nextCategory,
        });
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
    clearOAuthIntent();
    void clearAppBadge();
    if (isAuthenticated && user.id) {
      await Promise.allSettled([
        setActiveChatScreenRpc(null),
        heartbeatMyPresenceRpc(false),
        clearMyLocationInSupabase(user.id),
      ]);
      await signOutAccount();
    }
    setAuthSession(null);
    setAccountGateState('ACTIVE');
    setHasPassword(true);
    radarScopeRef.current = 'turkey';
    setRadarScope('turkey');
    intentFilterRef.current = 'all';
    setIntentFilter('all');
    isVisibleRef.current = false;
    setIsVisible(false);
    setProfiles([]);
    setMatches([]);
    setNotifications([]);
    setBlockedIds([]);
    setBlockedUserRecords({});
    setMutedRequesterRecords([]);
    blockedIdsRef.current = [];
    blockedPeerIdsRef.current = [];
    setNearbyActiveCount(null);
    setNearbyCountPermission('unknown');
    countCoordsRef.current = null;
    lastSyncedCityDistrictRef.current = '';
    setTopBanner(null);
    savePersistedVisibility(false);
    setActiveMatchId(null);
    setCelebrationMatch(null);
    setReportTarget(null);
    setActiveTab('radar');
    showToast('Oturum kapatıldı.');
  };

  const handleUnfreezeAccount = async (): Promise<{ ok: boolean; error?: string }> => {
    const res = await setAccountFrozenRpc(false);
    if (!res.ok) {
      const errMsg = res.error ?? 'Hesabın şu an aktifleştirilemedi. Lütfen tekrar dene.';
      showToast(errMsg);
      return { ok: false, error: errMsg };
    }

    if (authSession) {
      await hydrateLiveUserData(authSession);
    } else {
      setAccountGateState('ACTIVE');
    }
    showToast('Hesabın yeniden aktifleştirildi. Tekrar hoş geldin!');
    return { ok: true };
  };

  const handleDeactivateAccount = async (mode: 'freeze' | 'delete') => {
    if (mode === 'freeze') {
      if (isAuthenticated && user.id) {
        const freezeRes = await setAccountFrozenRpc(true);
        if (!freezeRes.ok) {
          showToast(freezeRes.error ?? 'Hesabın şu an dondurulamadı. Lütfen tekrar dene.');
          return;
        }
        await clearMyLocationInSupabase(user.id);
      }
      isVisibleRef.current = false;
      setIsVisible(false);
      savePersistedVisibility(false);
      setProfiles([]);
      setAccountGateState('FROZEN');
      void clearAppBadge();
      showToast('Hesabın geçici olarak donduruldu. Görünürlüğün ve konumun kapatıldı.');
      return;
    }

    // Hard Delete: call verified server API `/api/account/delete` (RPC + Storage + auth.users)
    if (isAuthenticated && user.id) {
      const delRes = await deleteAccountProfileAndSignOut(user.id);
      if (!delRes.ok) {
        showToast(delRes.error ?? 'Hesabın şu an silinemedi. Lütfen tekrar dene.');
        return;
      }
    }
    clearOAuthIntent();
    void clearAppBadge();
    try {
      window.localStorage.removeItem(NOTIF_STORAGE_KEY);
      window.localStorage.removeItem(CHAT_SAFETY_ACK_STORAGE_KEY);
      window.localStorage.removeItem(FEEDBACK_STORAGE_KEY);
      window.localStorage.removeItem('karsilas_osm_geocode_cache_v1');
    } catch {
      // ignore
    }
    setAuthSession(null);
    setAccountGateState('ACTIVE');
    setHasPassword(true);
    setUser(createEmptyUserProfile());
    isVisibleRef.current = false;
    setIsVisible(false);
    savePersistedVisibility(false);
    setMatches([]);
    setNotifications([]);
    setBlockedIds([]);
    setBlockedUserRecords({});
    setMutedRequesterRecords([]);
    blockedIdsRef.current = [];
    blockedPeerIdsRef.current = [];
    setTopBanner(null);
    setActiveMatchId(null);
    setActiveTab('radar');
    showToast('Hesabın ve tüm verilerin kalıcı olarak silindi.');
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
            role={toastTone === 'warning' ? 'alert' : 'status'}
            aria-live={toastTone === 'warning' ? 'assertive' : 'polite'}
            data-testid="app-toast"
            data-toast-tone={toastTone}
            className={`pointer-events-none fixed sm:absolute inset-x-4 z-[150] flex justify-center animate-toast-enter ${
              isChatRoomOpen
                ? 'top-[calc(env(safe-area-inset-top)+12px)]'
                : 'bottom-[calc(env(safe-area-inset-bottom)+76px)] sm:bottom-[82px]'
            }`}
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
        ) : accountGateState === 'FROZEN' ? (
          <FrozenAccountScreen
            displayName={user.firstName}
            onUnfreeze={handleUnfreezeAccount}
            onSignOut={() => void handleLogout()}
          />
        ) : pendingPhotoSetup ? (
          <ProfilePhotoSetupScreen
            session={authSession}
            onComplete={(updatedSession, count) =>
              void handleCompletePhotoSetup(updatedSession, count)
            }
          />
        ) : accountGateState === 'NOT_REGISTERED' ||
          accountGateState === 'ONBOARDING_REQUIRED' ||
          !user.onboardingCompleted ? (
          <OnboardingFlow
            initialUser={user}
            useSupabaseStorage={true}
            onComplete={(completedUser) => void handleCompleteOnboarding(completedUser)}
          />
        ) : (
          <>
            <div
              className={`flex-1 min-h-0 flex flex-col overflow-hidden ${
                isChatRoomOpen
                  ? 'pb-0'
                  : 'pb-[calc(53px+max(10px,calc(env(safe-area-inset-bottom)-10px)))] sm:pb-0'
              }`}
            >
              {activeTab === 'radar' && (
                <RadarScreen
                  isVisible={isVisible}
                  liveLocationLabel={liveLocationLabel}
                  isLocating={isLocating}
                  isRefreshingLocation={isRefreshingLocation}
                  isRefreshingRadar={isRefreshingRadar}
                  locationPermissionDenied={locationPermissionDenied}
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
                  onDismissProximityToast={() => setProximityToast(null)}
                  onClickProximityToast={() => {
                    handleSelectIntentFilter('all');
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
                  currentUserAvatarSrc={
                    user.photos[0]?.src ?? findPresetAvatar(user.selectedAvatarId)?.src ?? null
                  }
                  currentUserAvatarId={user.selectedAvatarId}
                  currentUserGender={user.gender}
                  currentUserDisplayName={user.firstName}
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
                      void handleRefreshMatchesListRef.current();
                    } else {
                      setMatches((prev) => purgeExpiredMatches(prev, Date.now()).activeMatches);
                    }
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
                  onReportUser={handleReportChatUser}
                  onBlockUser={handleBlockChatUser}
                  onNotify={showToast}
                  onGoToRadar={() => handleRequestTabSwitch('radar')}
                  onRefreshMatches={handleRefreshMatchesList}
                />
              )}

              {activeTab === 'notifications' && (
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
              )}

              {activeTab === 'profile' && (
                <ProfileScreen
                  user={user}
                  accountEmail={authSession.email}
                  retapSignal={profileRetapSeq}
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
                  onUnblockUser={(id) => {
                    blockedIdsRef.current = blockedIdsRef.current.filter((item) => item !== id);
                    blockedPeerIdsRef.current = blockedPeerIdsRef.current.filter(
                      (item) => item !== id
                    );
                    setBlockedIds((prev) => prev.filter((item) => item !== id));
                    setPassedIds((prev) => prev.filter((item) => item !== id));
                    setSkippedHistory((prev) => prev.filter((item) => item.id !== id));
                    setWavedIds((prev) => prev.filter((item) => item !== id));
                    setBlockedUserRecords((prev) => {
                      if (!(id in prev)) return prev;
                      const next = { ...prev };
                      delete next[id];
                      return next;
                    });
                    if (isAuthenticated && user.id) {
                      void unblockUserInSupabase(user.id, id).then(() => {
                        void refreshNearbyProfiles({ force: true, syncOwnFirst: false });
                      });
                    }
                    showToast('Kullanıcının engeli kaldırıldı.');
                  }}
                  onUpdateNotificationPrefs={(next) => {
                    setNotificationPrefs(next);
                    saveNotificationPrefs(next);
                  }}
                  onDeactivateAccount={(mode) => void handleDeactivateAccount(mode)}
                  onNotify={showToast}
                  onBackToRadar={() => handleRequestTabSwitch('radar')}
                  onLogout={() => void handleLogout()}
                />
              )}
            </div>

            {/* Instagram-inspired Icon-Only 4-Tab Bottom Navigation — hidden when inside an active 1-on-1 Chat Room */}
            {!isChatRoomOpen && (
              <nav
                aria-label="Ana gezinme"
                data-testid="bottom-nav"
                className="ig-bottom-nav fixed bottom-0 left-0 right-0 sm:static w-full px-3 pt-1.5 pb-[max(10px,calc(env(safe-area-inset-bottom)-6px))] grid grid-cols-4 items-center gap-1 shrink-0 z-40 shadow-none select-none"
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
                className="absolute inset-0 z-[96] bg-slate-900/45 dark:bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-4"
              >
                <div className="w-full max-w-[380px] rounded-3xl bg-white dark:bg-[#0D101D] border border-slate-200 dark:border-white/12 p-5 space-y-4 animate-toast-enter">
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
                onSubmit={(category) => handleSubmitReport(category)}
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
      </div>
    </div>
  );
}
