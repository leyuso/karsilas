/**
 * Pure client-side security, race-condition, and query-hygiene helpers.
 * Zero React or Supabase SDK dependencies so every rule is fast and unit-testable.
 */

export const RATE_LIMIT_COOLDOWN_MESSAGE =
  'Çok fazla deneme yaptın. Lütfen biraz bekleyip tekrar dene.';

export const SELF_INTERACTION_ERROR_MESSAGE =
  'Kendi profilinle bu işlemi gerçekleştiremezsin.';

/**
 * Explicit allowlist of user-editable `public.profiles` columns that the client
 * is permitted to write directly via `.from('profiles').update(...)` / `.upsert(...)`.
 *
 * Protected / trigger-guarded columns (`id` on update, `is_premium`, `premium_expires_at`,
 * `is_test`, `is_tester`, `city`, `district`, `latitude`, `longitude`, `location`,
 * `is_frozen`, `kvkk_version`, `explicit_consent_at`, `created_at`, etc.) are NEVER allowed.
 */
export const ALLOWED_PROFILE_EDITABLE_COLUMNS = new Set<string>([
  'display_name',
  'nickname',
  'full_name',
  'age',
  'birth_date',
  'profession',
  'category',
  'bio',
  'status_note',
  'avatar_id',
  'avatar_url',
  'photos',
  'gender',
  'radar_scope',
  'onboarding_completed',
  'theme',
  'show_in_nationwide',
  'neighborhood',
  'country_code',
  'updated_at',
]);

/**
 * Explicit defense-in-depth denylist of protected `public.profiles` columns
 * that must NEVER appear in any client-side profile write payload.
 */
export const PROTECTED_PROFILE_COLUMNS = new Set<string>([
  'is_premium',
  'premium_expires_at',
  'is_test',
  'is_tester',
  'city',
  'district',
  'latitude',
  'longitude',
  'location',
  'is_frozen',
  'kvkk_version',
  'kvkk_accepted_at',
  'explicit_consent_at',
  'is_online',
  'last_seen',
  'last_seen_at',
  'active_chat_match_id',
  'active_chat_at',
  'role',
  'is_admin',
]);

/**
 * Explicit column list for reading the signed-in user's own `public.profiles` row
 * (replaces `.select('*')`). Verified against all consumers:
 * `App.tsx`, `authService.ts`, and `ProfileScreen.tsx`.
 */
export const OWN_PROFILE_SELECT_COLUMNS: readonly string[] = [
  'id',
  'username',
  'full_name',
  'nickname',
  'display_name',
  'gender',
  'profession',
  'birth_date',
  'age',
  'category',
  'bio',
  'status_note',
  'avatar_id',
  'avatar_url',
  'photos',
  'city',
  'district',
  'neighborhood',
  'country_code',
  'is_visible',
  'theme',
  'radar_scope',
  'radar_radius',
  'radius_meters',
  'is_frozen',
  'onboarding_completed',
  'kvkk_version',
  'kvkk_accepted_at',
  'explicit_consent_at',
  'show_in_nationwide',
];

/**
 * Pure guard ensuring `rpc('update_user_location')` is NEVER invoked unless
 * the user has completed onboarding, is in ACTIVE account state (not in photo setup),
 * and has radar visibility (`is_visible`) enabled.
 */
export function canInvokeUpdateUserLocation(state: {
  isVisible: boolean;
  onboardingCompleted: boolean;
  accountGateState: string;
  pendingPhotoSetup?: boolean;
}): boolean {
  return (
    state.isVisible === true &&
    state.onboardingCompleted === true &&
    state.accountGateState === 'ACTIVE' &&
    state.pendingPhotoSetup !== true
  );
}

export interface OnboardingEligibilityProfileSnapshot {
  onboarding_completed?: boolean | null;
  display_name?: string | null;
  birth_date?: string | null;
  age?: number | null;
  city?: string | null;
  kvkk_accepted_at?: string | null;
  explicit_consent_at?: string | null;
}

function isValidAdultBirthDateString(value: unknown, now: Date = new Date()): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return false;
  }
  let age = now.getUTCFullYear() - year;
  const monthDiff = now.getUTCMonth() + 1 - month;
  if (monthDiff < 0 || (monthDiff === 0 && now.getUTCDate() < day)) {
    age -= 1;
  }
  return age >= 18 && age <= 120;
}

/**
 * Pure check for whether an existing DB profile row with `onboarding_completed === false`
 * already contains every required onboarding field and legal consent so it can be
 * cleanly marked `onboarding_completed: true` once during hydration.
 */
export function canAutoCompleteOnboardingFromDbProfile(
  profile: OnboardingEligibilityProfileSnapshot | null | undefined,
  now: Date = new Date()
): boolean {
  if (!profile || profile.onboarding_completed !== false) return false;

  const displayName = typeof profile.display_name === 'string' ? profile.display_name.trim() : '';
  if (displayName.length < 2) return false;

  const hasValidBirthDate = isValidAdultBirthDateString(profile.birth_date, now);
  const hasValidAdultAge =
    typeof profile.age === 'number' &&
    Number.isFinite(profile.age) &&
    profile.age >= 18 &&
    profile.age <= 120;
  if (!hasValidBirthDate && !hasValidAdultAge) return false;

  const city = typeof profile.city === 'string' ? profile.city.trim() : '';
  if (!city) return false;

  const kvkkAcceptedAt =
    typeof profile.kvkk_accepted_at === 'string' ? profile.kvkk_accepted_at.trim() : '';
  const explicitConsentAt =
    typeof profile.explicit_consent_at === 'string' ? profile.explicit_consent_at.trim() : '';
  if (!kvkkAcceptedAt || !explicitConsentAt) return false;

  return true;
}

/**
 * Detects whether a Supabase RPC error or JSON response indicates that
 * `onboarding_completed` is still false on the server.
 */
export function isOnboardingRequiredRpcError(payload: unknown): boolean {
  if (!payload) return false;
  if (typeof payload === 'string') {
    const lower = payload.trim().toLowerCase();
    return (
      lower.includes('onboarding') ||
      lower.includes('profil kurulum') ||
      lower.includes('profile_incomplete') ||
      lower.includes('incomplete_profile')
    );
  }
  if (typeof payload === 'object') {
    const rec = payload as Record<string, unknown>;
    if (rec.onboarding_completed === false || rec.onboarding_required === true) {
      return true;
    }
    const combined = [rec.error, rec.message, rec.details, rec.hint, rec.code, rec.reason]
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .join(' ');
    if (combined) {
      return isOnboardingRequiredRpcError(combined);
    }
  }
  return false;
}

/**
 * Explicit column list for reading `public.chat_games` (replaces `.select('*')`).
 * Verified against every field of `ChatGameRecord` and `chatMiniGamesLogic.ts`.
 */
export const CHAT_GAME_SELECT_COLUMNS = [
  'id',
  'match_id',
  'game_type',
  'status',
  'starter_id',
  'round_no',
  'config',
  'a_submitted',
  'b_submitted',
  'winner_id',
  'result',
  'created_at',
  'completed_at',
  'expires_at',
].join(', ');

/**
 * Explicit upper bounds for list queries so unbounded table fetches cannot occur.
 */
export const SAFE_QUERY_LIMITS = {
  matches: 100,
  inboxMessages: 500,
  matchMessages: 200,
  notifications: 60,
  mutedRequesters: 200,
  chatGames: 5,
  activeMatchLookup: 50,
} as const;

export const MAX_PROFILE_STATUS_NOTE_LENGTH = 90;
export const DEFAULT_PROFILE_CATEGORY = 'coffee';

/**
 * Sanitizes a `public.profiles` write payload using a strict user-editable column allowlist.
 * - Never includes protected columns (`is_premium`, `premium_expires_at`, `is_test`, `is_tester`, etc.).
 * - Never includes `id` in `update` mode (only attaches `id: supabaseUserId` in `upsert` mode).
 * - Drops `birth_date` in `update` mode unless `allowInitialBirthDate` is explicitly true.
 * - Enforces `status_note <= 90` chars to align with live DB trigger truncation.
 * - Never writes `null` or `""` for `category` (DB column is NOT NULL; falls back to `'coffee'` on upsert or omits on update to preserve current value).
 */
export function sanitizeProfileWritePayload(
  mode: 'upsert' | 'update',
  supabaseUserId: string,
  rawPayload: Record<string, unknown>,
  options?: { allowInitialBirthDate?: boolean }
): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(rawPayload)) {
    if (value === undefined) continue;
    if (key === 'id') continue;
    if (PROTECTED_PROFILE_COLUMNS.has(key)) continue;
    if (!ALLOWED_PROFILE_EDITABLE_COLUMNS.has(key)) continue;
    if (mode === 'update' && key === 'birth_date' && !options?.allowInitialBirthDate) continue;

    if (key === 'status_note' && typeof value === 'string') {
      const capped = value.trim().slice(0, MAX_PROFILE_STATUS_NOTE_LENGTH);
      sanitized[key] = capped || null;
      continue;
    }

    if (key === 'category') {
      const cleanCategory = typeof value === 'string' ? value.trim() : '';
      if (!cleanCategory) {
        if (mode === 'upsert') {
          sanitized.category = DEFAULT_PROFILE_CATEGORY;
        }
        continue;
      }
      sanitized.category = cleanCategory;
      continue;
    }

    sanitized[key] = value;
  }

  if (mode === 'upsert') {
    sanitized.id = supabaseUserId;
  }

  return sanitized;
}

/**
 * Detects whether a user is attempting an interaction (swipe, wave, message, block, report, mute)
 * against their own user ID.
 */
export function isSelfInteraction(
  currentUserId: string | null | undefined,
  targetUserId: string | null | undefined
): boolean {
  const a = typeof currentUserId === 'string' ? currentUserId.trim().toLowerCase() : '';
  const b = typeof targetUserId === 'string' ? targetUserId.trim().toLowerCase() : '';
  if (!a || !b) return false;
  return a === b;
}

/**
 * Detects HTTP 429 or Supabase/Postgres RPC rate-limit / cooldown exceptions.
 */
const P0001_THROTTLE_KEYWORDS = [
  'saniye',
  'bekle',
  'çok sık',
  'çok fazla',
  'limit',
  'hızlı',
  'rate',
  'throttl',
] as const;

export function isRateLimitError(error: unknown): boolean {
  if (!error) return false;

  if (typeof error === 'object') {
    const record = error as {
      status?: unknown;
      statusCode?: unknown;
      code?: unknown;
      message?: unknown;
      error?: unknown;
      details?: unknown;
    };
    if (record.status === 429 || record.statusCode === 429) return true;
    const normalizedCode = String(record.code ?? '').trim().toUpperCase();
    if (record.code === 429 || normalizedCode === '429') return true;
    const combined = [record.message, record.error, record.details]
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .join(' ');
    if (combined) {
      if (isRateLimitErrorText(combined)) return true;
      if (normalizedCode === 'P0001') {
        const lowerCombined = combined.toLowerCase();
        return P0001_THROTTLE_KEYWORDS.some((kw) => lowerCombined.includes(kw));
      }
    }
    return false;
  }

  if (typeof error === 'string') {
    return isRateLimitErrorText(error);
  }

  return false;
}

function isRateLimitErrorText(text: string): boolean {
  const lower = text.trim().toLowerCase();
  if (!lower) return false;
  return (
    lower.includes('429') ||
    lower.includes('rate limit') ||
    lower.includes('rate_limit') ||
    lower.includes('too many') ||
    lower.includes('cooldown') ||
    lower.includes('throttl') ||
    lower.includes('çok fazla istek') ||
    lower.includes('çok hızlı')
  );
}

/**
 * Monotonically increasing request tracker to prevent stale async responses
 * (e.g., slow Chat A fetch finishing after switching to Chat B) from overwriting newer state.
 */
export interface MonotonicRequestTracker {
  next: () => number;
  isLatest: (requestId: number) => boolean;
  invalidate: () => void;
  current: () => number;
}

export function createMonotonicRequestTracker(): MonotonicRequestTracker {
  let latestId = 0;
  return {
    next: () => {
      latestId += 1;
      return latestId;
    },
    isLatest: (requestId: number) => requestId === latestId,
    invalidate: () => {
      latestId += 1;
    },
    current: () => latestId,
  };
}

/**
 * Synchronous key-based in-flight lock to prevent double-submit mutations on rapid double-taps.
 */
export interface InFlightKeyLock {
  acquire: (key: string) => boolean;
  release: (key: string) => void;
  isLocked: (key: string) => boolean;
  clear: () => void;
}

export function createInFlightKeyLock(): InFlightKeyLock {
  const active = new Set<string>();
  return {
    acquire: (key: string) => {
      if (!key || active.has(key)) return false;
      active.add(key);
      return true;
    },
    release: (key: string) => {
      active.delete(key);
    },
    isLocked: (key: string) => active.has(key),
    clear: () => {
      active.clear();
    },
  };
}

const SAFE_UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const MAX_REALTIME_INBOX_MATCH_FILTER_IDS = 50;

export type InboxMatchFilterCandidate =
  | string
  | {
      id: string;
      lastActivityAt?: number | null;
    };

/**
 * Builds a bounded, server-side Supabase Realtime `in` filter (`match_id=in.(...)`)
 * scoped strictly to the user's current active match UUIDs so we never subscribe to
 * an unfiltered table-wide `public.messages` stream.
 *
 * When active matches exceed `maxIds` (50), prioritizes the most recently active matches
 * (highest `lastActivityAt` first, deterministic UUID tiebreak) and then sorts the chosen
 * IDs lexicographically so normal message activity inside the top-50 set never causes
 * unnecessary Realtime channel re-subscribes.
 *
 * Returns `null` when there are no valid match IDs to subscribe to.
 */
export function buildInboxMessagesMatchIdsFilter(
  candidates: readonly InboxMatchFilterCandidate[],
  maxIds: number = MAX_REALTIME_INBOX_MATCH_FILTER_IDS
): string | null {
  const bestActivityById = new Map<string, number>();

  for (const item of candidates) {
    const rawId = typeof item === 'string' ? item : item?.id;
    const trimmed = typeof rawId === 'string' ? rawId.trim().toLowerCase() : '';
    if (!trimmed || !SAFE_UUID_PATTERN.test(trimmed)) continue;

    const rawTs = typeof item === 'string' ? 0 : item?.lastActivityAt;
    const safeTs = typeof rawTs === 'number' && Number.isFinite(rawTs) ? rawTs : 0;
    const existing = bestActivityById.get(trimmed);
    if (existing === undefined || safeTs > existing) {
      bestActivityById.set(trimmed, safeTs);
    }
  }

  if (bestActivityById.size === 0) return null;

  const limit = Math.max(1, maxIds);
  const topIds = Array.from(bestActivityById.entries())
    .sort((a, b) => {
      if (b[1] !== a[1]) return b[1] - a[1];
      return a[0].localeCompare(b[0]);
    })
    .slice(0, limit)
    .map(([id]) => id)
    .sort((a, b) => a.localeCompare(b));

  return `match_id=in.(${topIds.join(',')})`;
}

/**
 * Detects Postgres RLS `42501` or frozen-account error payloads returned when an admin
 * freezes an account mid-session.
 */
export function isFrozenOrForbiddenAccountError(
  error:
    | { code?: unknown; error?: unknown; message?: unknown; details?: unknown }
    | string
    | null
    | undefined
): boolean {
  if (!error) return false;

  if (typeof error === 'object') {
    if (String(error.code ?? '').trim() === '42501') {
      return true;
    }
    const combined = [error.message, error.error, error.details]
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .join(' ');
    if (combined) {
      return isFrozenAccountErrorText(combined);
    }
    return false;
  }

  if (typeof error === 'string') {
    return isFrozenAccountErrorText(error);
  }

  return false;
}

function isFrozenAccountErrorText(text: string): boolean {
  const lower = text.trim().toLowerCase();
  if (!lower) return false;
  return (
    lower.includes('42501') ||
    lower.includes('account_frozen') ||
    lower.includes('frozen') ||
    lower.includes('dondurul') ||
    lower.includes('askıya') ||
    lower.includes('row-level security')
  );
}

const OWNED_STORAGE_CLEANUP_BUCKETS = new Set<string>(['avatars', 'profile-photos']);
const SUPABASE_STORAGE_OBJECT_PATH_REGEX =
  /\/storage\/v1\/object\/(?:public|authenticated|sign)\/([^/]+)\/(.+)$/i;

function parseOwnedSupabaseStorageTarget(
  rawUrl: string | null | undefined,
  normalizedUserId: string,
  allowedBuckets: ReadonlySet<string>
): { bucket: 'avatars' | 'profile-photos'; objectPath: string } | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || (!trimmed.startsWith('https://') && !trimmed.startsWith('http://'))) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    const match = SUPABASE_STORAGE_OBJECT_PATH_REGEX.exec(parsed.pathname);
    if (!match) return null;
    const bucket = match[1].toLowerCase();
    if (!allowedBuckets.has(bucket) || (bucket !== 'avatars' && bucket !== 'profile-photos')) {
      return null;
    }
    const decodedPath = decodeURIComponent(match[2]).replace(/^\/+/, '');
    if (
      !decodedPath ||
      decodedPath.includes('..') ||
      decodedPath.includes('\\') ||
      !decodedPath.toLowerCase().startsWith(`${normalizedUserId}/`)
    ) {
      return null;
    }
    const remainder = decodedPath.slice(normalizedUserId.length + 1);
    if (!remainder || remainder.startsWith('/')) {
      return null;
    }
    return { bucket, objectPath: decodedPath };
  } catch {
    return null;
  }
}

/**
 * Computes which user-owned Storage objects in `avatars` / `profile-photos` were removed
 * between a previously saved profile photo set and the newly persisted set.
 * Strictly scopes output paths to `${userId}/...` inside allowed buckets only.
 */
export function extractRemovedOwnedStoragePaths(params: {
  userId: string;
  previousUrls: readonly (string | null | undefined)[];
  nextUrls: readonly (string | null | undefined)[];
}): { avatars: string[]; 'profile-photos': string[] } {
  const normalizedUserId =
    typeof params.userId === 'string' ? params.userId.trim().toLowerCase() : '';
  const result: { avatars: string[]; 'profile-photos': string[] } = {
    avatars: [],
    'profile-photos': [],
  };

  if (!normalizedUserId || !SAFE_UUID_PATTERN.test(normalizedUserId)) {
    return result;
  }

  const keptKeys = new Set<string>();
  for (const url of params.nextUrls) {
    const parsed = parseOwnedSupabaseStorageTarget(
      url,
      normalizedUserId,
      OWNED_STORAGE_CLEANUP_BUCKETS
    );
    if (parsed) {
      keptKeys.add(`${parsed.bucket}::${parsed.objectPath}`);
    }
  }

  const seenRemoved = new Set<string>();
  for (const url of params.previousUrls) {
    const parsed = parseOwnedSupabaseStorageTarget(
      url,
      normalizedUserId,
      OWNED_STORAGE_CLEANUP_BUCKETS
    );
    if (!parsed) continue;
    const key = `${parsed.bucket}::${parsed.objectPath}`;
    if (keptKeys.has(key) || seenRemoved.has(key)) continue;
    seenRemoved.add(key);
    result[parsed.bucket].push(parsed.objectPath);
  }

  return result;
}

/**
 * Strictly validates that an external URL uses `http:` or `https:` before rendering `<a href>`.
 * Returns the normalized URL string if safe, or `null` for `javascript:`, `data:`, or malformed URLs.
 */
export function sanitizeExternalHttpUrl(rawUrl: string | null | undefined): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

const RAW_SQL_OR_POSTGREST_ERROR_PATTERNS = [
  'permission denied',
  'row-level security',
  'relation "',
  'violates',
  'pgrst',
  '42501',
  '23505',
  '23514',
  '23503',
] as const;

const RAW_SQL_ERROR_CODES = new Set(['23505', '23514', '23503']);

/**
 * Extracts a clean Turkish user-facing message from any Supabase RPC/PostgREST error.
 * Rejects raw SQL/PostgREST technical errors BEFORE the Turkish/keyword allowlist
 * so internal schema/RLS details (even when mentioning `radar`) never leak to toasts.
 */
export function extractTurkishRpcError(error: unknown, fallback: string): string {
  if (isRateLimitError(error)) {
    return RATE_LIMIT_COOLDOWN_MESSAGE;
  }

  const raw =
    typeof error === 'string'
      ? error
      : error && typeof error === 'object' && 'message' in error
        ? String((error as { message?: unknown }).message ?? '')
        : '';
  const msg = raw.trim();
  const errorCode =
    error && typeof error === 'object' && 'code' in error
      ? String((error as { code?: unknown }).code ?? '').trim().toLowerCase()
      : '';

  if (!msg) {
    if (errorCode === '42501') {
      return 'Bu işlem için yetkin bulunmuyor.';
    }
    return fallback;
  }

  const lower = msg.toLowerCase();

  // Reject permission / RLS / raw SQL / PostgREST errors BEFORE the Turkish allowlist
  if (
    errorCode === '42501' ||
    lower.includes('permission denied') ||
    lower.includes('row-level security') ||
    lower.includes('42501') ||
    /\brls\b/.test(lower)
  ) {
    return 'Bu işlem için yetkin bulunmuyor.';
  }

  if (
    errorCode.startsWith('pgrst') ||
    RAW_SQL_ERROR_CODES.has(errorCode) ||
    RAW_SQL_OR_POSTGREST_ERROR_PATTERNS.some((pattern) => lower.includes(pattern))
  ) {
    return fallback;
  }

  // Preserve already-Turkish backend messages (containing Turkish characters or Turkish phrases)
  if (
    /[çğıöşüÇĞİÖŞÜ]/.test(msg) ||
    (lower.includes('limit') && lower.includes('günlük')) ||
    lower.includes('engell') ||
    lower.includes('gecersiz') ||
    lower.includes('dondur') ||
    lower.includes('radar')
  ) {
    return msg;
  }

  if (lower.includes('rate limit') || lower.includes('too many') || lower.includes('429')) {
    return RATE_LIMIT_COOLDOWN_MESSAGE;
  }
  if (lower.includes('limit_reached') || lower.includes('daily limit')) {
    return 'Günlük etkileşim limitine ulaştın. Yarın tekrar deneyebilirsin.';
  }
  if (lower.includes('blocked') || lower.includes('user_block')) {
    return 'Bu kullanıcı ile etkileşim kurulamaz.';
  }
  if (lower.includes('frozen')) {
    return 'Hesabın şu an dondurulmuş durumda.';
  }
  if (lower.includes('failed to fetch') || lower.includes('network')) {
    return 'İnternet bağlantını kontrol edip tekrar dene.';
  }
  return fallback;
}

