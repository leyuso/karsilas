import { supabase } from './supabaseClient';
import { resolveAvatarUrl } from './avatarUrlService';
import {
  findPresetAvatar,
  getDefaultAvatarForGender,
} from './complianceService';
import {
  computeAdultAgeFromBirthDate,
  isValidPersistablePhotoUrl,
  normalizeProfileGender,
  normalizeProfileIntent,
  type RawSupabaseProfileRow,
} from './radarDiscoveryService';
import { parsePublicProfilesRpcRows } from '../utils/chatViewport';
import { toSupabaseUuid } from '../utils/userId';
import { sanitizeDisplayUnicode } from '../utils/contentSafety';
import type { Gender, IntentId } from '../types/radar';

export const PUBLIC_PROFILE_CACHE_TTL_MS = 60_000;
export const MAX_PUBLIC_PROFILE_CACHE_ENTRIES = 200;

export const PROFILE_UNAVAILABLE_MESSAGE = 'Bu profil şu an görüntülenemiyor.';
export const PROFILE_RATE_LIMITED_MESSAGE =
  'Çok fazla profil görüntülendi. Lütfen kısa bir süre sonra tekrar dene.';

export interface InitialUserProfilePreview {
  displayName?: string | null;
  avatarUrl?: string | null;
  avatarId?: string | null;
  age?: number | null;
  gender?: Gender | string | null;
  profession?: string | null;
  category?: IntentId | string | null;
  isOnline?: boolean | null;
  city?: string | null;
  district?: string | null;
  statusNote?: string | null;
  bio?: string | null;
  photos?: string[] | null;
}

export interface NormalizedPublicProfileCard {
  id: string;
  displayName: string;
  age: number | null;
  gender: Gender | null;
  category: IntentId | null;
  isOnline: boolean | null;
  city: string | null;
  district: string | null;
  profession: string | null;
  statusNote: string | null;
  bio: string | null;
  photos: string[];
  fallbackAvatarSrc: string;
}

export type PublicProfileFetchResult =
  | {
      ok: true;
      profile: NormalizedPublicProfileCard;
      fromCache: boolean;
    }
  | {
      ok: false;
      reason: 'unavailable' | 'rate_limited' | 'error';
      message: string;
    };

interface CacheEntry {
  profile: NormalizedPublicProfileCard;
  expiresAt: number;
}

const publicProfileCache = new Map<string, CacheEntry>();

const INVALID_LITERAL_STRINGS = new Set(['null', 'undefined', 'nan']);

/**
 * Strips empty, whitespace-only, or literal "null"/"undefined"/"NaN" values
 * so the profile modal never renders placeholder artifacts.
 */
export function sanitizeCardText(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = sanitizeDisplayUnicode(raw).trim();
  if (!trimmed) return null;
  if (INVALID_LITERAL_STRINGS.has(trimmed.toLowerCase())) return null;
  return trimmed;
}

function parseRawPhotosInput(raw?: string[] | string | null): string[] {
  if (Array.isArray(raw)) {
    return raw.filter((item): item is string => typeof item === 'string');
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          return parsed.filter((item): item is string => typeof item === 'string');
        }
      } catch {
        return [];
      }
    }
    return [trimmed];
  }
  return [];
}

/**
 * Combines `photos` array and `avatar_url` into an ordered, deduplicated gallery of
 * valid renderable URLs. Preset avatar tokens (`avatar:...`) are excluded from the
 * photo gallery and handled by `resolveFallbackAvatarSrc`.
 */
export function deduplicateProfileGallery(
  rawPhotos?: string[] | string | null,
  rawAvatarUrl?: string | null
): string[] {
  const result: string[] = [];
  const seen = new Set<string>();

  const pushCandidate = (candidate?: string | null) => {
    const clean = sanitizeCardText(candidate);
    if (!clean) return;
    if (clean.toLowerCase().startsWith('avatar:') || findPresetAvatar(clean)) return;
    if (!isValidPersistablePhotoUrl(clean)) return;
    const resolved = resolveAvatarUrl(clean) ?? clean;
    if (!resolved || seen.has(resolved)) return;
    seen.add(resolved);
    result.push(resolved);
  };

  for (const photo of parseRawPhotosInput(rawPhotos)) {
    pushCandidate(photo);
  }
  pushCandidate(rawAvatarUrl);

  return result;
}

function resolveFallbackAvatarSrc(params: {
  avatarId?: string | null;
  avatarUrl?: string | null;
  gender?: Gender | null;
}): string {
  const preset = findPresetAvatar(params.avatarId) ?? findPresetAvatar(params.avatarUrl);
  if (preset) return preset.src;
  return getDefaultAvatarForGender(params.gender ?? undefined).src;
}

function resolveNumericAge(age?: number | null, birthDate?: string | null): number | null {
  const fromBirth = computeAdultAgeFromBirthDate(birthDate);
  if (typeof fromBirth === 'number') return fromBirth;
  if (typeof age === 'number' && Number.isFinite(age) && age >= 18 && age < 120) {
    return Math.round(age);
  }
  return null;
}

/**
 * Builds an instant optimistic card payload from known preview metadata
 * (e.g. Chat header / Notifications row) while the full RPC response hydrates.
 */
export function buildOptimisticProfileCard(
  userId: string,
  preview?: InitialUserProfilePreview
): NormalizedPublicProfileCard {
  const gender = normalizeProfileGender(preview?.gender) ?? null;
  const displayName = sanitizeCardText(preview?.displayName) ?? 'Kullanıcı';
  const photos = deduplicateProfileGallery(preview?.photos ?? null, preview?.avatarUrl ?? null);
  const fallbackAvatarSrc = resolveFallbackAvatarSrc({
    avatarId: preview?.avatarId,
    avatarUrl: preview?.avatarUrl,
    gender,
  });

  const statusNote = sanitizeCardText(preview?.statusNote);
  const rawBio = sanitizeCardText(preview?.bio);
  const bio = rawBio && rawBio !== statusNote ? rawBio : null;

  return {
    id: userId,
    displayName,
    age: resolveNumericAge(preview?.age ?? null, null),
    gender,
    category: normalizeProfileIntent(preview?.category) ?? null,
    isOnline: typeof preview?.isOnline === 'boolean' ? preview.isOnline : null,
    city: sanitizeCardText(preview?.city),
    district: sanitizeCardText(preview?.district),
    profession: sanitizeCardText(preview?.profession),
    statusNote,
    bio,
    photos,
    fallbackAvatarSrc,
  };
}

/**
 * Normalizes a `get_public_profiles` RPC row (merged cleanly with optional preview fallbacks
 * for display name / online state when omitted) into a safe UI-ready profile card model.
 */
export function normalizePublicProfileRow(
  row: RawSupabaseProfileRow,
  preview?: InitialUserProfilePreview
): NormalizedPublicProfileCard {
  const gender = normalizeProfileGender(row.gender) ?? normalizeProfileGender(preview?.gender) ?? null;
  const displayName =
    sanitizeCardText(row.display_name) ??
    sanitizeCardText(row.nickname) ??
    sanitizeCardText(row.full_name) ??
    sanitizeCardText(preview?.displayName) ??
    'Kullanıcı';

  const combinedPhotosInput = [
    ...parseRawPhotosInput(row.photos),
    ...parseRawPhotosInput(row.photo_urls),
  ];
  const photos = deduplicateProfileGallery(combinedPhotosInput, row.avatar_url);
  const fallbackAvatarSrc = resolveFallbackAvatarSrc({
    avatarId: row.avatar_id ?? preview?.avatarId,
    avatarUrl: row.avatar_url ?? preview?.avatarUrl,
    gender,
  });

  const statusNote = sanitizeCardText(row.status_note);
  const rawBio = sanitizeCardText(row.bio);
  // Avoid duplicating identical strings when backend mirrors status_note & bio
  const bio = rawBio && rawBio !== statusNote ? rawBio : null;

  const isOnline =
    typeof row.is_online === 'boolean'
      ? row.is_online
      : typeof preview?.isOnline === 'boolean'
        ? preview.isOnline
        : null;

  return {
    id: row.id,
    displayName,
    age: resolveNumericAge(row.age ?? preview?.age ?? null, row.birth_date),
    gender,
    category: normalizeProfileIntent(row.category) ?? normalizeProfileIntent(preview?.category) ?? null,
    isOnline,
    city: sanitizeCardText(row.city),
    district: sanitizeCardText(row.district),
    profession:
      sanitizeCardText(row.profession) ??
      sanitizeCardText(row.occupation) ??
      sanitizeCardText(row.job_title) ??
      sanitizeCardText(row.job) ??
      sanitizeCardText(row.title) ??
      sanitizeCardText(preview?.profession),
    statusNote,
    bio,
    photos,
    fallbackAvatarSrc,
  };
}

export function classifyPublicProfileRpcError(error: unknown): {
  reason: 'rate_limited' | 'error';
  message: string;
} {
  const rawMessage =
    typeof error === 'string'
      ? error
      : error && typeof error === 'object' && 'message' in error
        ? String((error as { message?: unknown }).message ?? '')
        : '';
  const lower = rawMessage.toLowerCase();

  if (
    lower.includes('rate_limit') ||
    lower.includes('rate limit') ||
    lower.includes('too many') ||
    lower.includes('429') ||
    lower.includes('çok fazla')
  ) {
    return {
      reason: 'rate_limited',
      message: PROFILE_RATE_LIMITED_MESSAGE,
    };
  }

  return {
    reason: 'error',
    message: PROFILE_UNAVAILABLE_MESSAGE,
  };
}

export function getCachedPublicProfile(
  userId: string,
  nowMs: number = Date.now()
): NormalizedPublicProfileCard | null {
  const cleanId = toSupabaseUuid(userId);
  if (!cleanId) return null;

  const entry = publicProfileCache.get(cleanId);
  if (!entry) return null;
  if (nowMs >= entry.expiresAt) {
    publicProfileCache.delete(cleanId);
    return null;
  }
  return entry.profile;
}

export function setCachedPublicProfile(
  userId: string,
  profile: NormalizedPublicProfileCard,
  nowMs: number = Date.now()
): void {
  const cleanId = toSupabaseUuid(userId);
  if (!cleanId) return;
  if (publicProfileCache.has(cleanId)) {
    publicProfileCache.delete(cleanId);
  }
  if (publicProfileCache.size >= MAX_PUBLIC_PROFILE_CACHE_ENTRIES) {
    for (const [key, entry] of publicProfileCache.entries()) {
      if (nowMs >= entry.expiresAt) {
        publicProfileCache.delete(key);
      }
    }
  }
  while (publicProfileCache.size >= MAX_PUBLIC_PROFILE_CACHE_ENTRIES) {
    const oldestKey = publicProfileCache.keys().next().value;
    if (oldestKey === undefined) break;
    publicProfileCache.delete(oldestKey);
  }
  publicProfileCache.set(cleanId, {
    profile,
    expiresAt: nowMs + PUBLIC_PROFILE_CACHE_TTL_MS,
  });
}

export function evictCachedPublicProfile(userId: string): void {
  const cleanId = toSupabaseUuid(userId);
  if (!cleanId) return;
  publicProfileCache.delete(cleanId);
}

export function clearPublicProfileCache(): void {
  publicProfileCache.clear();
}

export function shouldFallbackToOptimisticProfile(
  reason: 'unavailable' | 'rate_limited' | 'error',
  preferInitialOnError: boolean
): boolean {
  if (!preferInitialOnError) return false;
  return reason !== 'unavailable';
}

export type PublicProfileRpcInvoker = (
  userIds: string[]
) => Promise<{ data: unknown; error: { message?: string } | null }>;

const defaultRpcInvoker: PublicProfileRpcInvoker = async (userIds) => {
  const { data, error } = await supabase.rpc('get_public_profiles', {
    p_user_ids: userIds,
  });
  return { data, error };
};

/**
 * Fetches another user's public profile strictly via `get_public_profiles` RPC
 * with a 60-second in-memory TTL cache to protect the 60 req/min backend rate limit.
 * Never queries `public.profiles` directly.
 */
export async function fetchPublicProfileCardById(
  userId: string,
  options?: {
    preview?: InitialUserProfilePreview;
    nowMs?: number;
    rpcInvoker?: PublicProfileRpcInvoker;
  }
): Promise<PublicProfileFetchResult> {
  const cleanId = toSupabaseUuid(userId);
  if (!cleanId) {
    return {
      ok: false,
      reason: 'unavailable',
      message: PROFILE_UNAVAILABLE_MESSAGE,
    };
  }

  const nowMs = options?.nowMs ?? Date.now();
  const cached = getCachedPublicProfile(cleanId, nowMs);
  if (cached) {
    // Keep live preview online status fresh if caller knows a newer online signal
    const mergedProfile =
      typeof options?.preview?.isOnline === 'boolean' && cached.isOnline === null
        ? { ...cached, isOnline: options.preview.isOnline }
        : cached;
    return {
      ok: true,
      profile: mergedProfile,
      fromCache: true,
    };
  }

  const invoker = options?.rpcInvoker ?? defaultRpcInvoker;

  try {
    const { data, error } = await invoker([cleanId]);
    if (error) {
      const classified = classifyPublicProfileRpcError(error);
      return {
        ok: false,
        reason: classified.reason,
        message: classified.message,
      };
    }

    const rows = parsePublicProfilesRpcRows<RawSupabaseProfileRow>(data);
    const matched = rows.find((row) => toSupabaseUuid(row.id) === cleanId) ?? rows[0];

    if (!matched) {
      return {
        ok: false,
        reason: 'unavailable',
        message: PROFILE_UNAVAILABLE_MESSAGE,
      };
    }

    const normalized = normalizePublicProfileRow(matched, options?.preview);
    setCachedPublicProfile(cleanId, normalized, nowMs);

    return {
      ok: true,
      profile: normalized,
      fromCache: false,
    };
  } catch (err) {
    const classified = classifyPublicProfileRpcError(err);
    return {
      ok: false,
      reason: classified.reason,
      message: classified.message,
    };
  }
}
