/**
 * Deterministic, synchronous, dependency-free converter from raw Firebase Auth UIDs
 * (or any non-UUID external user ID) to valid RFC-4122 UUID strings for Supabase `uuid` columns,
 * plus shared non-empty nickname resolution and local preference persistence helpers.
 */

export const STANDARD_UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const DEFAULT_FALLBACK_NICKNAME = 'Kullanıcı';

/**
 * Checks whether a string is already a valid standard UUID (v1–v5/etc.).
 */
export function isValidUuid(raw: string | null | undefined): boolean {
  if (typeof raw !== 'string') return false;
  return STANDARD_UUID_REGEX.test(raw.trim());
}

/**
 * Computes a 32-bit FNV-1a + Murmur3-finalizer hash for a given input and domain seed.
 * Pure, synchronous, and completely deterministic across all JS engines.
 */
function hash32WithSeed(input: string, seed: number): number {
  let h = (0x811c9dc5 ^ seed) >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  // Murmur3 fmix32 avalanche for uniform hex distribution
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

function toHex8(value: number): string {
  return (value >>> 0).toString(16).padStart(8, '0');
}

/**
 * Converts any user ID to a valid lowercase Supabase UUID:
 * - If `rawId` already matches a standard UUID, returns it lowercased unchanged.
 * - Otherwise, deterministically hashes `rawId` into a valid RFC-4122 UUID
 *   (`xxxxxxxx-xxxx-5xxx-8xxx-xxxxxxxxxxxx`) so the same Firebase UID always maps
 *   to the exact same UUID across every session and device.
 */
export function toSupabaseUuid(rawId: string): string {
  const trimmed = typeof rawId === 'string' ? rawId.trim() : '';
  if (!trimmed) return '';

  if (STANDARD_UUID_REGEX.test(trimmed)) {
    return trimmed.toLowerCase();
  }

  // Four independent domain-separated 32-bit hashes -> 128 bits (32 hex chars)
  const h1 = hash32WithSeed(`karsilas:uid:v1:p0:${trimmed}`, 0x1a2b3c4d);
  const h2 = hash32WithSeed(`karsilas:uid:v1:p1:${trimmed}`, 0x5e6f7a8b);
  const h3 = hash32WithSeed(`karsilas:uid:v1:p2:${trimmed}`, 0x9c0d1e2f);
  const h4 = hash32WithSeed(`karsilas:uid:v1:p3:${trimmed}`, 0x3f4e5d6c);

  const hex = `${toHex8(h1)}${toHex8(h2)}${toHex8(h3)}${toHex8(h4)}`;

  // Format as RFC-4122 UUID with version nibble '5' and variant nibble '8'
  const part1 = hex.slice(0, 8);
  const part2 = hex.slice(8, 12);
  const part3 = `5${hex.slice(13, 16)}`;
  const part4 = `8${hex.slice(17, 20)}`;
  const part5 = hex.slice(20, 32);

  return `${part1}-${part2}-${part3}-${part4}-${part5}`;
}

export interface NicknameCandidateInputs {
  formNickname?: string | null;
  profileNickname?: string | null;
  fullName?: string | null;
  displayName?: string | null;
  firebaseDisplayName?: string | null;
  cachedNickname?: string | null;
}

/**
 * Resolves a guaranteed non-empty `nickname` string for every `public.profiles`
 * `upsert` or `update` payload so PostgreSQL NOT NULL constraints on `nickname`
 * can never be violated.
 */
export function resolveNonEmptyNickname(inputs: NicknameCandidateInputs): string {
  const ordered = [
    inputs.formNickname,
    inputs.profileNickname,
    inputs.fullName,
    inputs.displayName,
    inputs.firebaseDisplayName,
    inputs.cachedNickname,
  ];
  for (const candidate of ordered) {
    if (typeof candidate === 'string') {
      const trimmed = candidate.trim();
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
  selectedAvatarId?: string | null;
  distanceBand?: 'very_close' | 'nearby' | 'area';
  radiusMeters?: number;
  selectiveVisibilityEnabled?: boolean;
  themePreference?: string;
}

export function cacheUserNickname(rawUserId: string, nickname: string | null | undefined): void {
  const uuid = toSupabaseUuid(rawUserId);
  const clean = typeof nickname === 'string' ? nickname.trim() : '';
  if (!uuid || !clean) return;
  nicknameMemoryCache.set(uuid, clean);
  savePersistedUserPrefs(uuid, { nickname: clean });
}

export function getCachedUserNickname(rawUserId: string): string | null {
  const uuid = toSupabaseUuid(rawUserId);
  if (!uuid) return null;
  const fromMem = nicknameMemoryCache.get(uuid);
  if (fromMem) return fromMem;
  const prefs = loadPersistedUserPrefs(uuid);
  if (prefs.nickname && prefs.nickname.trim()) {
    nicknameMemoryCache.set(uuid, prefs.nickname.trim());
    return prefs.nickname.trim();
  }
  return null;
}

export function loadPersistedUserPrefs(rawUserId: string): PersistedUserPrefs {
  const uuid = toSupabaseUuid(rawUserId);
  if (!uuid || typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(`${USER_PREFS_PREFIX}${uuid}`);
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
  const uuid = toSupabaseUuid(rawUserId);
  if (!uuid) return {};
  const existing = loadPersistedUserPrefs(uuid);
  const next: PersistedUserPrefs = { ...existing };
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined) {
      (next as Record<string, unknown>)[key] = value;
    }
  }
  if (typeof next.nickname === 'string' && next.nickname.trim()) {
    nicknameMemoryCache.set(uuid, next.nickname.trim());
  }
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(`${USER_PREFS_PREFIX}${uuid}`, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  }
  return next;
}
