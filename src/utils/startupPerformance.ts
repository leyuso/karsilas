import type { AuthSession } from '../services/authService';
import type { CurrentUserProfile, Gender, IntentId, MatchThread } from '../types/radar';
import { normalizeAppConfig, type AppConfig } from './appConfig';

export const STARTUP_CACHE_STORAGE_KEY = 'karsilas_cache_v1';
export const STARTUP_CACHE_VERSION = 1 as const;
export const STARTUP_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const NETWORK_REQUEST_TIMEOUT_MS = 8_000;
export const LONG_IDLE_THRESHOLD_MS = 120_000;

export interface CachedProfileSummary {
  firstName: string;
  age: number;
  gender?: Gender;
  intent: IntentId;
  occupation?: string;
  city?: string | null;
  district?: string | null;
  neighborhood?: string | null;
  liveNote: string;
  selectedAvatarId: string | null;
  primaryPhotoSrc: string | null;
  onboardingCompleted: boolean;
  isVisible: boolean;
  showInNationwide: boolean;
}

export interface CachedMatchSummary {
  id: string;
  profileId: string;
  displayName: string;
  avatarSrc: string;
  avatarId: string | null;
  gender?: Gender;
  status: string;
  createdAt: number;
  timerStartedAt: number | null;
  expiresAt: number | null;
  extendedOnce: boolean;
  endedAt: number | null;
  endedBy: string | null;
  blockedByMe?: boolean;
  blockedByOther?: boolean;
  clearedByAAt?: number | null;
  clearedByBAt?: number | null;
  isCurrentUserA?: boolean;
  unreadCount: number;
  lastMessageText: string | null;
  lastMessageAt: number | null;
  lastMessageSenderId: string | null;
}

export interface StartupCacheV1 {
  v: 1;
  cachedAt: number;
  userId: string;
  profile: CachedProfileSummary;
  recentMatches: CachedMatchSummary[];
  unreadNotificationCount: number;
  pendingMeetupRequestCount?: number;
  unreadMessageCount?: number;
  appConfig?: AppConfig;
  clockOffsetMs?: number;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const VALID_INTENTS = new Set<IntentId>(['coffee', 'cowork', 'event', 'social']);
const VALID_GENDERS = new Set<Gender>(['male', 'female', 'prefer_not_to_say']);

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // ignore private browsing / storage errors
  }
  return null;
}

function sanitizeShortString(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function sanitizeOptionalString(value: unknown, maxLen: number): string | null {
  const s = sanitizeShortString(value, maxLen);
  return s ? s : null;
}

function sanitizeOptionalGender(value: unknown): Gender | undefined {
  return typeof value === 'string' && VALID_GENDERS.has(value as Gender)
    ? (value as Gender)
    : undefined;
}

function sanitizeIntent(value: unknown): IntentId {
  return typeof value === 'string' && VALID_INTENTS.has(value as IntentId)
    ? (value as IntentId)
    : 'coffee';
}

function sanitizeFiniteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * Reads and strictly validates `karsilas_cache_v1` from localStorage.
 * Returns `null` if missing, malformed, wrong version, or expired.
 */
export function readStartupCache(
  storage: StorageLike | null = getDefaultStorage(),
  nowMs: number = Date.now()
): StartupCacheV1 | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(STARTUP_CACHE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StartupCacheV1> | null;
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.v !== STARTUP_CACHE_VERSION) return null;

    const cachedAt = sanitizeFiniteNumber(parsed.cachedAt);
    if (cachedAt === null || nowMs - cachedAt > STARTUP_CACHE_MAX_AGE_MS || cachedAt > nowMs + 60_000) {
      return null;
    }

    const userId = sanitizeShortString(parsed.userId, 64);
    if (!userId) return null;

    const rawProfile = parsed.profile as Partial<CachedProfileSummary> | undefined;
    if (!rawProfile || typeof rawProfile !== 'object') return null;

    const firstName = sanitizeShortString(rawProfile.firstName, 60) || 'Kullanıcı';
    const rawAge = sanitizeFiniteNumber(rawProfile.age);
    const age = rawAge !== null && rawAge >= 18 && rawAge < 120 ? Math.round(rawAge) : 25;

    const profile: CachedProfileSummary = {
      firstName,
      age,
      gender: sanitizeOptionalGender(rawProfile.gender),
      intent: sanitizeIntent(rawProfile.intent),
      occupation: sanitizeOptionalString(rawProfile.occupation, 60) ?? undefined,
      city: sanitizeOptionalString(rawProfile.city, 50),
      district: sanitizeOptionalString(rawProfile.district, 50),
      neighborhood: sanitizeOptionalString(rawProfile.neighborhood, 60),
      liveNote: sanitizeShortString(rawProfile.liveNote, 160),
      selectedAvatarId: sanitizeOptionalString(rawProfile.selectedAvatarId, 64),
      primaryPhotoSrc: sanitizeOptionalString(rawProfile.primaryPhotoSrc, 512),
      onboardingCompleted: rawProfile.onboardingCompleted === true,
      isVisible: rawProfile.isVisible === true,
      showInNationwide: rawProfile.showInNationwide !== false,
    };

    const recentMatches: CachedMatchSummary[] = Array.isArray(parsed.recentMatches)
      ? parsed.recentMatches
          .slice(0, 20)
          .map((item): CachedMatchSummary | null => {
            if (!item || typeof item !== 'object') return null;
            const m = item as Partial<CachedMatchSummary>;
            const id = sanitizeShortString(m.id, 64);
            const profileId = sanitizeShortString(m.profileId, 64);
            if (!id || !profileId) return null;
            return {
              id,
              profileId,
              displayName: sanitizeShortString(m.displayName, 60) || 'Kullanıcı',
              avatarSrc: sanitizeShortString(m.avatarSrc, 512),
              avatarId: sanitizeOptionalString(m.avatarId, 64),
              gender: sanitizeOptionalGender(m.gender),
              status: sanitizeShortString(m.status, 32) || 'active',
              createdAt: sanitizeFiniteNumber(m.createdAt) ?? cachedAt,
              timerStartedAt: sanitizeFiniteNumber(m.timerStartedAt),
              expiresAt: sanitizeFiniteNumber(m.expiresAt),
              extendedOnce: m.extendedOnce === true,
              endedAt: sanitizeFiniteNumber(m.endedAt),
              endedBy: sanitizeOptionalString(m.endedBy, 64),
              blockedByMe: m.blockedByMe === true,
              blockedByOther: m.blockedByOther === true,
              clearedByAAt: sanitizeFiniteNumber(m.clearedByAAt),
              clearedByBAt: sanitizeFiniteNumber(m.clearedByBAt),
              isCurrentUserA: typeof m.isCurrentUserA === 'boolean' ? m.isCurrentUserA : undefined,
              unreadCount:
                typeof m.unreadCount === 'number' && Number.isFinite(m.unreadCount) && m.unreadCount > 0
                  ? Math.min(999, Math.floor(m.unreadCount))
                  : 0,
              lastMessageText: sanitizeOptionalString(m.lastMessageText, 160),
              lastMessageAt: sanitizeFiniteNumber(m.lastMessageAt),
              lastMessageSenderId: sanitizeOptionalString(m.lastMessageSenderId, 64),
            };
          })
          .filter((item): item is CachedMatchSummary => item !== null)
      : [];

    const unreadNotificationCount =
      typeof parsed.unreadNotificationCount === 'number' &&
      Number.isFinite(parsed.unreadNotificationCount) &&
      parsed.unreadNotificationCount > 0
        ? Math.min(999, Math.floor(parsed.unreadNotificationCount))
        : 0;

    const pendingMeetupRequestCount =
      typeof parsed.pendingMeetupRequestCount === 'number' &&
      Number.isFinite(parsed.pendingMeetupRequestCount) &&
      parsed.pendingMeetupRequestCount > 0
        ? Math.min(999, Math.floor(parsed.pendingMeetupRequestCount))
        : undefined;

    const unreadMessageCount =
      typeof parsed.unreadMessageCount === 'number' &&
      Number.isFinite(parsed.unreadMessageCount) &&
      parsed.unreadMessageCount > 0
        ? Math.min(999, Math.floor(parsed.unreadMessageCount))
        : undefined;

    const appConfig =
      parsed.appConfig && typeof parsed.appConfig === 'object'
        ? normalizeAppConfig(parsed.appConfig)
        : undefined;

    const clockOffsetMs = sanitizeFiniteNumber(parsed.clockOffsetMs) ?? undefined;

    return {
      v: STARTUP_CACHE_VERSION,
      cachedAt,
      userId,
      profile,
      recentMatches,
      unreadNotificationCount,
      ...(pendingMeetupRequestCount !== undefined ? { pendingMeetupRequestCount } : {}),
      ...(unreadMessageCount !== undefined ? { unreadMessageCount } : {}),
      ...(appConfig ? { appConfig } : {}),
      ...(clockOffsetMs !== undefined ? { clockOffsetMs } : {}),
    };
  } catch {
    return null;
  }
}

/**
 * Serializes ONLY minimal, non-sensitive startup data (never auth tokens, passwords,
 * email addresses, or exact GPS coordinates) into a `StartupCacheV1` snapshot.
 */
export function buildStartupCacheSnapshot(params: {
  userId: string;
  user: CurrentUserProfile;
  isVisible: boolean;
  matches: readonly MatchThread[];
  unreadNotificationCount: number;
  pendingMeetupRequestCount?: number;
  unreadMessageCount?: number;
  appConfig?: AppConfig;
  clockOffsetMs?: number;
  nowMs?: number;
}): StartupCacheV1 | null {
  const userId = sanitizeShortString(params.userId, 64);
  if (!userId) return null;

  const nowMs = params.nowMs ?? Date.now();
  const primaryPhotoSrc = sanitizeOptionalString(params.user.photos?.[0]?.src, 512);

  const recentMatches: CachedMatchSummary[] = params.matches
    .filter((m) => m && m.id && m.profileId)
    .slice(0, 20)
    .map((m) => {
      const clearedByAAt = sanitizeFiniteNumber(m.clearedByAAt);
      const clearedByBAt = sanitizeFiniteNumber(m.clearedByBAt);
      const isUserA =
        typeof m.isCurrentUserA === 'boolean'
          ? m.isCurrentUserA
          : m.userAId
            ? m.userAId === userId
            : m.userBId
              ? m.userBId !== userId
              : true;
      const myClearedAt = isUserA ? clearedByAAt : clearedByBAt;
      const lastMsg = m.messages.length > 0 ? m.messages[m.messages.length - 1] : null;
      const lastMsgAt = lastMsg ? sanitizeFiniteNumber(lastMsg.createdAt) : null;
      const isPreviewCleared =
        myClearedAt !== null && lastMsgAt !== null && myClearedAt >= lastMsgAt;
      return {
        id: m.id,
        profileId: m.profileId,
        displayName: sanitizeShortString(m.displayName, 60) || 'Kullanıcı',
        avatarSrc: sanitizeShortString(m.avatarSrc, 512),
        avatarId: sanitizeOptionalString(m.peerAvatarId, 64),
        gender: sanitizeOptionalGender(m.peerGender),
        status: sanitizeShortString(m.status, 32) || 'active',
        createdAt: Number.isFinite(m.createdAt) ? m.createdAt : nowMs,
        timerStartedAt: sanitizeFiniteNumber(m.timerStartedAt),
        expiresAt: sanitizeFiniteNumber(m.expiresAt),
        extendedOnce: Boolean(m.extendedOnce),
        endedAt: sanitizeFiniteNumber(m.endedAt),
        endedBy: sanitizeOptionalString(m.endedBy, 64),
        blockedByMe: Boolean(m.blockedByMe),
        blockedByOther: Boolean(m.blockedByOther),
        clearedByAAt,
        clearedByBAt,
        isCurrentUserA: typeof m.isCurrentUserA === 'boolean' ? m.isCurrentUserA : undefined,
        unreadCount:
          typeof m.unreadCount === 'number' && Number.isFinite(m.unreadCount) && m.unreadCount > 0
            ? Math.min(999, Math.floor(m.unreadCount))
            : 0,
        lastMessageText: isPreviewCleared
          ? null
          : sanitizeOptionalString(lastMsg && !lastMsg.isDeleted ? lastMsg.text : null, 160),
        lastMessageAt: isPreviewCleared ? null : lastMsgAt,
        lastMessageSenderId:
          isPreviewCleared || !lastMsg ? null : sanitizeOptionalString(lastMsg.senderId, 64),
      };
    });

  return {
    v: STARTUP_CACHE_VERSION,
    cachedAt: nowMs,
    userId,
    profile: {
      firstName: sanitizeShortString(params.user.firstName, 60) || 'Kullanıcı',
      age:
        typeof params.user.age === 'number' && params.user.age >= 18 && params.user.age < 120
          ? Math.round(params.user.age)
          : 25,
      gender: sanitizeOptionalGender(params.user.gender),
      intent: sanitizeIntent(params.user.intent),
      occupation: sanitizeOptionalString(params.user.occupation, 60) ?? undefined,
      city: sanitizeOptionalString(params.user.city, 50),
      district: sanitizeOptionalString(params.user.district, 50),
      neighborhood: sanitizeOptionalString(params.user.neighborhood, 60),
      liveNote: sanitizeShortString(params.user.liveNote, 160),
      selectedAvatarId: sanitizeOptionalString(params.user.selectedAvatarId, 64),
      primaryPhotoSrc,
      onboardingCompleted: params.user.onboardingCompleted === true,
      isVisible: params.isVisible === true,
      showInNationwide: params.user.showInNationwide !== false,
    },
    recentMatches,
    unreadNotificationCount:
      typeof params.unreadNotificationCount === 'number' &&
      Number.isFinite(params.unreadNotificationCount) &&
      params.unreadNotificationCount > 0
        ? Math.min(999, Math.floor(params.unreadNotificationCount))
        : 0,
    ...(typeof params.pendingMeetupRequestCount === 'number' &&
    Number.isFinite(params.pendingMeetupRequestCount) &&
    params.pendingMeetupRequestCount > 0
      ? { pendingMeetupRequestCount: Math.min(999, Math.floor(params.pendingMeetupRequestCount)) }
      : {}),
    ...(typeof params.unreadMessageCount === 'number' &&
    Number.isFinite(params.unreadMessageCount) &&
    params.unreadMessageCount > 0
      ? { unreadMessageCount: Math.min(999, Math.floor(params.unreadMessageCount)) }
      : {}),
    ...(params.appConfig ? { appConfig: normalizeAppConfig(params.appConfig) } : {}),
    ...(typeof params.clockOffsetMs === 'number' && Number.isFinite(params.clockOffsetMs)
      ? { clockOffsetMs: params.clockOffsetMs }
      : {}),
  };
}

export function writeStartupCache(
  snapshot: StartupCacheV1,
  storage: StorageLike | null = getDefaultStorage()
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(STARTUP_CACHE_STORAGE_KEY, JSON.stringify(snapshot));
    return true;
  } catch {
    return false;
  }
}

export function clearStartupCache(storage: StorageLike | null = getDefaultStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(STARTUP_CACHE_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

/**
 * Hydrates a lightweight AuthSession stub for instant first paint from `karsilas_cache_v1`.
 * Real Supabase session tokens remain managed exclusively by Supabase Auth and verified via the auth gate.
 */
export function hydrateCachedSessionStub(cache: StartupCacheV1): AuthSession {
  return {
    userId: cache.userId,
    nickname: cache.profile.firstName,
    email: '',
    provider: 'email',
    age: cache.profile.age,
    gender: cache.profile.gender,
    profession: cache.profile.occupation,
    category: cache.profile.intent,
    statusNote: cache.profile.liveNote,
    avatarUrl: cache.profile.primaryPhotoSrc ?? undefined,
    photoUrls: cache.profile.primaryPhotoSrc ? [cache.profile.primaryPhotoSrc] : [],
    isNewAccount: false,
    isDemoSession: false,
    signedInAt: cache.cachedAt,
  };
}

export function hydrateCachedUserProfile(cache: StartupCacheV1): CurrentUserProfile {
  return {
    id: cache.userId,
    firstName: cache.profile.firstName,
    lastInitial: '',
    age: cache.profile.age,
    gender: cache.profile.gender,
    occupation: cache.profile.occupation,
    city: cache.profile.city ?? null,
    district: cache.profile.district ?? null,
    neighborhood: cache.profile.neighborhood ?? null,
    countryCode: null,
    intent: cache.profile.intent,
    liveNote: cache.profile.liveNote,
    selectedAvatarId: cache.profile.selectedAvatarId,
    photos: cache.profile.primaryPhotoSrc
      ? [
          {
            id: 'primary_avatar',
            src: cache.profile.primaryPhotoSrc,
            alt: `${cache.profile.firstName} profil fotoğrafı`,
            objectPosition: 'center 20%',
          },
        ]
      : [],
    isVerified: false,
    locationPermissionGranted: false,
    showInNationwide: cache.profile.showInNationwide,
    onboardingCompleted: cache.profile.onboardingCompleted,
  };
}

export function hydrateCachedMatches(cache: StartupCacheV1): MatchThread[] {
  return cache.recentMatches.map((m) => {
    const clearedByAAt = sanitizeFiniteNumber(m.clearedByAAt);
    const clearedByBAt = sanitizeFiniteNumber(m.clearedByBAt);
    const myClearedAt = m.isCurrentUserA === false ? clearedByBAt : clearedByAAt;
    const isPreviewCleared =
      myClearedAt !== null && m.lastMessageAt !== null && myClearedAt >= m.lastMessageAt;
    return {
      id: m.id,
      profileId: m.profileId,
      displayName: m.displayName,
      peerGender: m.gender,
      peerAvatarId: m.avatarId,
      intent: 'coffee',
      quotedLiveNote: '',
      avatarSrc: m.avatarSrc,
      createdAt: m.createdAt,
      status: m.status,
      timerStartedAt: m.timerStartedAt,
      expiresAt: m.expiresAt,
      extendedOnce: m.extendedOnce,
      endedAt: m.endedAt,
      endedBy: m.endedBy,
      blockedByMe: m.blockedByMe === true,
      blockedByOther: m.blockedByOther === true,
      clearedByAAt,
      clearedByBAt,
      isCurrentUserA: m.isCurrentUserA,
      unreadCount: m.unreadCount,
      anomalyWarningActive: false,
      isSupabaseMatch: true,
      messages:
        !isPreviewCleared && m.lastMessageText && m.lastMessageAt
          ? [
              {
                id: `cached_preview_${m.id}`,
                senderId: m.lastMessageSenderId ?? m.profileId,
                text: m.lastMessageText,
                createdAt: m.lastMessageAt,
              },
            ]
          : [],
    };
  });
}

/**
 * Applies symmetric per-client random jitter (default ±18%) to a foreground polling interval
 * so hundreds of concurrent clients do not hit Supabase in synchronized bursts.
 */
export function computeJitteredIntervalMs(
  baseMs: number,
  jitterRatio = 0.18,
  randomFn: () => number = Math.random
): number {
  const clampedRatio = Math.max(0, Math.min(0.5, jitterRatio));
  const offset = (randomFn() * 2 - 1) * clampedRatio;
  return Math.max(1_000, Math.round(baseMs * (1 + offset)));
}

/**
 * Guards any promise with a clean timeout (default 8000ms) so a stalled mobile connection
 * never freezes startup or resume hydration. Always clears its timer on settle.
 */
export function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number = NETWORK_REQUEST_TIMEOUT_MS,
  label = 'request'
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timeout after ${timeoutMs}ms (${label})`));
    }, timeoutMs);

    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

/**
 * Single-flight wrapper around `supabase.auth.getSession()` so concurrent startup
 * or resume hooks share ONE session check/refresh promise and never trigger
 * simultaneous 401 refresh races.
 */
export interface SingleFlightSessionGate<TSessionResult> {
  getSession(options?: { force?: boolean; timeoutMs?: number }): Promise<TSessionResult>;
  reset(): void;
}

export function createSingleFlightSessionGate<TSessionResult>(
  fetchSession: () => Promise<TSessionResult>,
  fallbackOnTimeout: TSessionResult,
  options: { coalesceWindowMs?: number; defaultTimeoutMs?: number; nowFn?: () => number } = {}
): SingleFlightSessionGate<TSessionResult> {
  const coalesceWindowMs = options.coalesceWindowMs ?? 1_500;
  const defaultTimeoutMs = options.defaultTimeoutMs ?? NETWORK_REQUEST_TIMEOUT_MS;
  const nowFn = options.nowFn ?? (() => Date.now());

  let inFlight: Promise<TSessionResult> | null = null;
  let lastSettled: { value: TSessionResult; at: number } | null = null;

  return {
    getSession(callOptions?: { force?: boolean; timeoutMs?: number }): Promise<TSessionResult> {
      const force = callOptions?.force === true;
      const timeoutMs = callOptions?.timeoutMs ?? defaultTimeoutMs;

      if (!force && inFlight) {
        return inFlight;
      }

      if (!force && lastSettled && nowFn() - lastSettled.at < coalesceWindowMs) {
        return Promise.resolve(lastSettled.value);
      }

      const run = withTimeout(fetchSession(), timeoutMs, 'auth.getSession')
        .then((res) => {
          lastSettled = { value: res, at: nowFn() };
          return res;
        })
        .catch(() => fallbackOnTimeout)
        .finally(() => {
          if (inFlight === run) {
            inFlight = null;
          }
        });

      inFlight = run;
      return run;
    },
    reset(): void {
      inFlight = null;
      lastSettled = null;
    },
  };
}

export interface LongIdleResumeDecision {
  shouldRun: boolean;
  isLongIdle: boolean;
  hiddenDurationMs: number;
}

/**
 * Determines whether returning to foreground requires full long-idle recovery
 * (session check + Realtime teardown/re-subscribe + active view refresh).
 */
export function evaluateLongIdleResume(params: {
  lastHiddenAt: number | null;
  nowMs: number;
  isHidden: boolean;
  isOnline: boolean;
  persistedPageShow?: boolean;
  thresholdMs?: number;
}): LongIdleResumeDecision {
  const thresholdMs = params.thresholdMs ?? LONG_IDLE_THRESHOLD_MS;
  if (params.isHidden || !params.isOnline) {
    return { shouldRun: false, isLongIdle: false, hiddenDurationMs: 0 };
  }

  const hiddenDurationMs =
    params.lastHiddenAt !== null && Number.isFinite(params.lastHiddenAt)
      ? Math.max(0, params.nowMs - params.lastHiddenAt)
      : 0;

  const isLongIdle =
    hiddenDurationMs > thresholdMs ||
    (params.persistedPageShow === true && params.lastHiddenAt !== null && hiddenDurationMs > thresholdMs);

  return {
    shouldRun: true,
    isLongIdle,
    hiddenDurationMs,
  };
}
