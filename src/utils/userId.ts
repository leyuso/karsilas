/**
 * Native Supabase Auth UUID validation/normalization helpers, shared non-empty
 * nickname resolution, and per-user local preference persistence helpers.
 */

import { sanitizeDisplayUnicode } from './contentSafety';

export const STANDARD_UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const DEFAULT_FALLBACK_NICKNAME = 'Kullanıcı';

/**
 * Checks whether a string is a valid standard UUID.
 */
export function isValidUuid(raw: string | null | undefined): boolean {
  if (typeof raw !== 'string') return false;
  return STANDARD_UUID_REGEX.test(raw.trim());
}

/**
 * Normalizes a Supabase Auth user UUID (`session.user.id`) to trimmed lowercase.
 * Returns empty string for missing or non-UUID values so invalid IDs are never sent
 * to PostgreSQL `uuid` columns.
 */
export function toSupabaseUuid(rawId: string): string {
  const trimmed = typeof rawId === 'string' ? rawId.trim() : '';
  if (!trimmed) return '';
  if (STANDARD_UUID_REGEX.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  return '';
}

export interface NicknameCandidateInputs {
  formNickname?: string | null;
  profileNickname?: string | null;
  fullName?: string | null;
  displayName?: string | null;
  authDisplayName?: string | null;
  cachedNickname?: string | null;
}

/**
 * Resolves a guaranteed non-empty `nickname` / `display_name` string for every
 * `public.profiles` upsert or update payload so PostgreSQL NOT NULL constraints
 * can never be violated.
 */
export function resolveNonEmptyNickname(inputs: NicknameCandidateInputs): string {
  const ordered = [
    inputs.formNickname,
    inputs.profileNickname,
    inputs.fullName,
    inputs.displayName,
    inputs.authDisplayName,
    inputs.cachedNickname,
  ];
  for (const candidate of ordered) {
    if (typeof candidate === 'string') {
      const trimmed = sanitizeDisplayUnicode(candidate).trim().slice(0, 50).trim();
      if (trimmed.length > 0) {
        return trimmed;
      }
    }
  }
  return DEFAULT_FALLBACK_NICKNAME;
}

const nicknameMemoryCache = new Map<string, string>();
const USER_PREFS_PREFIX = 'karsilas_user_prefs_v1_';

export interface PersistedUserPrefs {
  nickname?: string;
  gender?: string;
  category?: string;
  city?: string | null;
  district?: string | null;
  selectedAvatarId?: string | null;
  distanceBand?: 'very_close' | 'nearby' | 'area';
  radiusMeters?: number;
  selectiveVisibilityEnabled?: boolean;
  themePreference?: string;
  radarIntentFilter?: string;
}

function normalizeCacheKey(rawUserId: string): string {
  const uuid = toSupabaseUuid(rawUserId);
  if (uuid) return uuid;
  return typeof rawUserId === 'string' ? rawUserId.trim().toLowerCase() : '';
}

export function cacheUserNickname(rawUserId: string, nickname: string | null | undefined): void {
  const key = normalizeCacheKey(rawUserId);
  const clean = typeof nickname === 'string' ? sanitizeDisplayUnicode(nickname).trim() : '';
  if (!key || !clean) return;
  nicknameMemoryCache.set(key, clean);
  savePersistedUserPrefs(key, { nickname: clean });
}

export function getCachedUserNickname(rawUserId: string): string | null {
  const key = normalizeCacheKey(rawUserId);
  if (!key) return null;
  const fromMem = nicknameMemoryCache.get(key);
  if (fromMem) return fromMem;
  const prefs = loadPersistedUserPrefs(key);
  if (prefs.nickname && prefs.nickname.trim()) {
    nicknameMemoryCache.set(key, prefs.nickname.trim());
    return prefs.nickname.trim();
  }
  return null;
}

export function loadPersistedUserPrefs(rawUserId: string): PersistedUserPrefs {
  const key = normalizeCacheKey(rawUserId);
  if (!key || typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(`${USER_PREFS_PREFIX}${key}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as PersistedUserPrefs) : {};
  } catch {
    return {};
  }
}

export function savePersistedUserPrefs(
  rawUserId: string,
  patch: Partial<PersistedUserPrefs>
): PersistedUserPrefs {
  const key = normalizeCacheKey(rawUserId);
  if (!key) return {};
  const existing = loadPersistedUserPrefs(key);
  const next: PersistedUserPrefs = { ...existing };
  for (const [field, value] of Object.entries(patch)) {
    if (value !== undefined) {
      (next as Record<string, unknown>)[field] = value;
    }
  }
  if (typeof next.nickname === 'string' && next.nickname.trim()) {
    nicknameMemoryCache.set(key, next.nickname.trim());
  }
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(`${USER_PREFS_PREFIX}${key}`, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  }
  return next;
}

/**
 * PRIV-05: Clears per-user localStorage preferences (`karsilas_user_prefs_v1_*`) and
 * in-memory nickname cache on sign-out / account freeze / account deletion.
 */
export function clearPersistedUserPrefs(rawUserId?: string | null): void {
  const key = rawUserId ? normalizeCacheKey(rawUserId) : '';
  if (key) {
    nicknameMemoryCache.delete(key);
  } else {
    nicknameMemoryCache.clear();
  }

  if (typeof window === 'undefined') return;
  try {
    if (key) {
      window.localStorage.removeItem(`${USER_PREFS_PREFIX}${key}`);
      const rawTrimmed = typeof rawUserId === 'string' ? rawUserId.trim() : '';
      if (rawTrimmed && rawTrimmed !== key) {
        window.localStorage.removeItem(`${USER_PREFS_PREFIX}${rawTrimmed}`);
      }
    }
    // Also sweep all user preference entries on logout so shared devices keep zero residue
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(USER_PREFS_PREFIX)) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      window.localStorage.removeItem(k);
    }
    nicknameMemoryCache.clear();
  } catch {
    // ignore storage errors
  }
}
