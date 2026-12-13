import type {
  Gender,
  IntentFilter,
  IntentId,
  NearbyProfileRecord,
  RadiusMeters,
} from '../types/radar';
import { calculateHaversineDistanceMeters } from './locationService';
import { findPresetAvatar, getDefaultAvatarForGender } from './complianceService';
import { resolveAvatarUrl, resolveUploadedPhotoUrl } from './avatarUrlService';

export { resolveAvatarUrl };

/** Generous UTC recency window (30 minutes) so active users never miss each other */
export const PRESENCE_ACTIVE_WINDOW_MS = 30 * 60 * 1000;

/** Automatic GPS & presence heartbeat interval (60 seconds while app is open and location is active) */
export const PRESENCE_HEARTBEAT_INTERVAL_MS = 60 * 1000;

/** Live Radar discovery polling interval while visible */
export const RADAR_POLL_INTERVAL_MS = 15 * 1000;

/** Lightweight polling interval for aggregate nearby active users count RPC */
export const NEARBY_COUNT_POLL_INTERVAL_MS = 20 * 1000;

/** Tolerance for minor device clock skew ahead of server UTC */
const FUTURE_CLOCK_SKEW_TOLERANCE_MS = 5 * 60 * 1000;

export interface RawSupabaseProfileRow {
  id: string;
  full_name?: string | null;
  nickname?: string | null;
  display_name?: string | null;
  gender?: string | null;
  profession?: string | null;
  birth_date?: string | null;
  age?: number | null;
  category?: string | null;
  bio?: string | null;
  status_note?: string | null;
  avatar_id?: string | null;
  avatar_url?: string | null;
  photos?: string[] | string | null;
  latitude?: number | string | null;
  longitude?: number | string | null;
  location_name?: string | null;
  district?: string | null;
  is_visible?: boolean | null;
  selective_visibility?: boolean | null;
  theme?: string | null;
  radar_radius?: number | string | null;
  radius_meters?: number | string | null;
  last_seen?: string | null;
  last_seen_at?: string | null;
  visible_until?: string | null;
  distance_meters?: number | string | null;
}

/**
 * Returns true only for permanent, cross-device photo URLs or resolvable Storage paths.
 * Explicitly rejects temporary `blob:` URLs and inline `data:` base64 strings so they are
 * never written to `public.profiles` or rendered as broken black slots after reload.
 */
export function isValidPersistablePhotoUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  return resolveUploadedPhotoUrl(raw) !== null;
}

/**
 * Extracts, resolves via `resolveUploadedPhotoUrl`, and deduplicates up to 3 valid permanent
 * photo URLs from a `photos` array (or JSON-encoded array) and optional `avatar_url`,
 * filtering out dead `blob:`, `data:`, `preset:`, and empty values while repairing relative paths
 * and malformed Supabase Storage domains.
 */
export function sanitizeProfilePhotoUrls(
  rawPhotos: unknown,
  fallbackAvatarUrl?: unknown,
  maxCount = 3
): string[] {
  let list: unknown[] = [];
  if (Array.isArray(rawPhotos)) {
    list = rawPhotos;
  } else if (typeof rawPhotos === 'string' && rawPhotos.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(rawPhotos);
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      list = [];
    }
  }

  const orderedCandidates: unknown[] =
    list.length > 0 ? [...list, fallbackAvatarUrl] : [fallbackAvatarUrl, ...list];

  const unique: string[] = [];
  const seen = new Set<string>();
  for (const item of orderedCandidates) {
    if (typeof item !== 'string') continue;
    const resolved = resolveUploadedPhotoUrl(item);
    if (!resolved) continue;
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    unique.push(resolved);
    if (unique.length >= maxCount) break;
  }
  return unique;
}

export function normalizeRadiusMeters(raw?: number | string | null): RadiusMeters {
  const num = typeof raw === 'string' ? Number(raw) : raw;
  if (num === 50 || num === 150 || num === 300 || num === 500 || num === 1000 || num === 5000) {
    return num;
  }
  // Guard against legacy km values accidentally stored as 1 or 5
  if (num === 1) return 1000;
  if (num === 5) return 5000;
  return 500;
}

export interface NearbyUserRpcRow {
  user_id?: string | null;
  id?: string | null;
  nickname?: string | null;
  full_name?: string | null;
  display_name?: string | null;
  age?: number | string | null;
  birth_date?: string | null;
  gender?: string | null;
  profession?: string | null;
  bio?: string | null;
  status_note?: string | null;
  category?: string | null;
  avatar_id?: string | null;
  avatar_url?: string | null;
  photos?: string[] | string | null;
  distance_meters?: number | string | null;
  last_seen?: string | null;
  updated_at?: string | null;
  visible_until?: string | null;
  location_name?: string | null;
  district?: string | null;
  get_nearby_active_users?: NearbyUserRpcRow | null;
  get_nearby_profiles?: NearbyUserRpcRow | null;
}

/**
 * Safely parses the JSONB array returned by `get_nearby_profiles` (or legacy array rows)
 * into a flat array of NearbyUserRpcRow objects.
 */
export function parseNearbyProfilesRpcData(raw: unknown): NearbyUserRpcRow[] {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.filter((item): item is NearbyUserRpcRow => Boolean(item && typeof item === 'object'));
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed.filter(
          (item): item is NearbyUserRpcRow => Boolean(item && typeof item === 'object')
        );
      }
    } catch {
      return [];
    }
  }
  return [];
}

export function isValidIntentId(raw?: string | null): raw is IntentId {
  return raw === 'coffee' || raw === 'cowork' || raw === 'event' || raw === 'social';
}

export function parseOptionalIntentId(raw?: string | null): IntentId | null {
  if (!raw) return null;
  const trimmed = raw.trim().toLocaleLowerCase('tr-TR');
  if (isValidIntentId(trimmed)) return trimmed;
  if (trimmed.includes('kahve') || trimmed.includes('sohbet')) return 'coffee';
  if (trimmed.includes('çalışma') || trimmed.includes('calisma') || trimmed.includes('networking')) {
    return 'cowork';
  }
  if (trimmed.includes('etkinlik') || trimmed.includes('konser')) return 'event';
  if (trimmed.includes('sosyal') || trimmed.includes('spor') || trimmed.includes('yürüyüş')) {
    return 'social';
  }
  return null;
}

export function normalizeProfileIntent(raw?: string | null): IntentId {
  if (isValidIntentId(raw)) {
    return raw;
  }
  return 'coffee';
}

export function normalizeProfileGender(raw?: unknown): Gender | undefined {
  if (typeof raw !== 'string') return undefined;
  const val = raw.trim().toLocaleLowerCase('tr-TR');
  if (val === 'male' || val === 'erkek') return 'male';
  if (val === 'female' || val === 'kadın' || val === 'kadin') return 'female';
  if (
    val === 'prefer_not_to_say' ||
    val === 'belirtmek istemiyorum' ||
    val === 'belirtmek_istemiyorum' ||
    val === 'unspecified' ||
    val === 'neutral'
  ) {
    return 'prefer_not_to_say';
  }
  return undefined;
}

export function computeAdultAgeFromBirthDate(
  raw?: string | null,
  nowDate: Date = new Date()
): number | undefined {
  if (!raw || !/^\d{4}-\d{2}-\d{2}/.test(raw)) return undefined;
  const [y, m, d] = raw.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return undefined;
  let age = nowDate.getFullYear() - y;
  const monthDiff = nowDate.getMonth() - (m - 1);
  if (monthDiff < 0 || (monthDiff === 0 && nowDate.getDate() < d)) {
    age -= 1;
  }
  return age >= 18 && age < 120 ? age : undefined;
}

export function parseCoordinateNumber(raw?: number | string | null): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string' && raw.trim() !== '') {
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

/**
 * Checks presence recency using UTC epoch milliseconds with a generous 30-minute window.
 * If `last_seen_at` is absent on a visible row, falls back safely to `visible_until` or allows
 * the explicitly visible profile through so active users never miss each other.
 */
export function isPresenceRecentlyActive(
  lastSeenAt?: string | null,
  visibleUntil?: string | null,
  nowMs: number = Date.now(),
  windowMs: number = PRESENCE_ACTIVE_WINDOW_MS
): boolean {
  if (lastSeenAt) {
    const parsedLastSeen = Date.parse(lastSeenAt);
    if (Number.isFinite(parsedLastSeen)) {
      const elapsedMs = nowMs - parsedLastSeen;
      return elapsedMs <= windowMs && elapsedMs >= -FUTURE_CLOCK_SKEW_TOLERANCE_MS;
    }
  }

  if (visibleUntil) {
    const parsedUntil = Date.parse(visibleUntil);
    if (Number.isFinite(parsedUntil)) {
      return parsedUntil > nowMs;
    }
  }

  return true;
}

export function formatApproximateDistanceLabel(distanceMeters: number): string {
  const safeMeters = Number.isFinite(distanceMeters) ? Math.max(0, distanceMeters) : 0;
  if (safeMeters < 50) {
    return '50m içinde';
  }
  if (safeMeters < 1000) {
    return `${Math.round(safeMeters)} m`;
  }
  return `${(safeMeters / 1000).toFixed(1)} km`;
}

/**
 * Extracts an unknown column name from PostgREST or Postgres schema errors
 * so upserts can retry without silently dropping valid core presence fields.
 */
export function parseMissingColumnFromPostgrestError(errorMessage: string): string | null {
  const schemaCacheMatch = errorMessage.match(
    /Could not find the ['"]([^'"]+)['"] column/i
  );
  if (schemaCacheMatch?.[1]) return schemaCacheMatch[1];

  const pgColumnMatch = errorMessage.match(
    /column\s+(?:[a-zA-Z0-9_]+\.)?["']?([a-zA-Z0-9_]+)["']?\s+does not exist/i
  );
  if (pgColumnMatch?.[1]) return pgColumnMatch[1];

  return null;
}

export interface NearbyFilterParams {
  currentUserId: string;
  viewerLat: number;
  viewerLng: number;
  radiusMeters: RadiusMeters;
  categoryFilter: IntentFilter;
  nowMs?: number;
}

/**
 * Pure filtering, UTC recency check, Haversine meter distance computation,
 * category matching ("Tümü" shows all categories), and sorting for Radar discovery.
 */
export function filterAndMapNearbyProfileRows(
  rows: RawSupabaseProfileRow[],
  params: NearbyFilterParams
): NearbyProfileRecord[] {
  const nowMs = params.nowMs ?? Date.now();
  const maxRadiusMeters = normalizeRadiusMeters(params.radiusMeters);
  const results: NearbyProfileRecord[] = [];

  for (const row of rows) {
    if (!row?.id || String(row.id) === params.currentUserId) continue;

    // Require explicit visibility (or active visible_until on legacy RPC rows without is_visible)
    if (row.is_visible === false) continue;

    if (!isPresenceRecentlyActive(row.last_seen_at, row.visible_until, nowMs)) {
      continue;
    }

    // Compute exact Haversine distance in meters (R = 6371000) when lat/lng exist
    const lat = parseCoordinateNumber(row.latitude);
    const lng = parseCoordinateNumber(row.longitude);
    const rpcDistance = parseCoordinateNumber(row.distance_meters);

    let distanceMeters: number | null = null;
    if (lat !== null && lng !== null) {
      distanceMeters = calculateHaversineDistanceMeters(
        { lat: params.viewerLat, lng: params.viewerLng },
        { lat, lng }
      );
    } else if (rpcDistance !== null) {
      distanceMeters = rpcDistance;
    }

    if (distanceMeters === null || !Number.isFinite(distanceMeters)) continue;

    // Only compare distance against the viewing user's selected radar_radius (in meters)
    if (distanceMeters > maxRadiusMeters) continue;

    const intent = normalizeProfileIntent(row.category);
    // "Tümü" ('all') shows ALL visible nearby users regardless of category
    if (params.categoryFilter !== 'all' && intent !== params.categoryFilter) {
      continue;
    }

    const displayName =
      (row.full_name ?? '').trim() ||
      (row.nickname ?? '').trim() ||
      'Kullanıcı';
    const gender = normalizeProfileGender(row.gender);
    const avatarSrc = resolveAvatarUrl(row.avatar_url) || getDefaultAvatarForGender(gender).src;
    const resolvedAge =
      typeof row.age === 'number' && row.age >= 18
        ? Math.round(row.age)
        : computeAdultAgeFromBirthDate(row.birth_date, new Date(nowMs));
    const parsedVisibleUntil = row.visible_until ? Date.parse(row.visible_until) : NaN;
    const roundedMeters = Math.max(0, Math.round(distanceMeters));

    results.push({
      id: String(row.id),
      firstName: displayName,
      lastInitial: '',
      age: resolvedAge,
      gender,
      occupation: row.profession?.trim() || undefined,
      photos: [
        {
          id: `sb_${row.id}_0`,
          src: avatarSrc,
          alt: `${displayName} profil görseli`,
          objectPosition: 'center 20%',
        },
      ],
      intent,
      liveNote:
        (row.bio ?? '').trim() ||
        (row.status_note ?? '').trim() ||
        'Şu an yakın çevrede aktif.',
      isVerified: true,
      status: 'active',
      serverDistanceMeters: roundedMeters,
      areaLabel:
        (row.location_name ?? '').trim() ||
        (row.district ?? '').trim() ||
        'Yakın Çevre',
      sessionExpiresAt: Number.isFinite(parsedVisibleUntil)
        ? parsedVisibleUntil
        : nowMs + PRESENCE_ACTIVE_WINDOW_MS,
      willMutualMatch: false,
      icebreakers: [],
      behavioral: {
        accountAgeDays: 14,
        sameSpotWaveStreak: 0,
      },
      uniqueReporterIds: [],
      reports: [],
    });
  }

  return results.sort((a, b) => a.serverDistanceMeters - b.serverDistanceMeters);
}

/**
 * Maps rows returned directly by the Supabase PostGIS `get_nearby_users` RPC
 * (`{ user_id, nickname, age, profession, bio, category, avatar_url, distance_meters, updated_at }`)
 * into Radar cards. NEVER drops returned users when optional fields are null or empty.
 */
export function mapNearbyUsersRpcRows(
  rows: NearbyUserRpcRow[],
  options: {
    currentUserId?: string;
    profileById?: Map<string, RawSupabaseProfileRow>;
    nowMs?: number;
  } = {}
): NearbyProfileRecord[] {
  const nowMs = options.nowMs ?? Date.now();
  const seenIds = new Set<string>();
  const mapped: NearbyProfileRecord[] = [];

  for (const rawEntry of rows) {
    const row =
      rawEntry &&
      typeof rawEntry === 'object' &&
      rawEntry.get_nearby_profiles &&
      typeof rawEntry.get_nearby_profiles === 'object'
        ? rawEntry.get_nearby_profiles
        : rawEntry &&
            typeof rawEntry === 'object' &&
            rawEntry.get_nearby_active_users &&
            typeof rawEntry.get_nearby_active_users === 'object'
          ? rawEntry.get_nearby_active_users
          : rawEntry;
    if (!row || typeof row !== 'object') continue;

    const uid = String(row.user_id ?? row.id ?? '').trim();
    if (!uid) continue;
    if (options.currentUserId && uid === options.currentUserId) continue;
    if (seenIds.has(uid)) continue;
    seenIds.add(uid);

    const enriched = options.profileById?.get(uid);
    const displayName =
      (row.nickname ?? '').trim() ||
      (row.full_name ?? '').trim() ||
      (row.display_name ?? '').trim() ||
      (enriched?.nickname ?? '').trim() ||
      (enriched?.full_name ?? '').trim() ||
      'Kullanıcı';

    const profession =
      (row.profession ?? '').trim() ||
      (enriched?.profession ?? '').trim() ||
      undefined;

    const rawDistance = parseCoordinateNumber(row.distance_meters);
    const safeDistanceMeters = rawDistance !== null ? Math.max(0, rawDistance) : 0;

    const gender = normalizeProfileGender(row.gender ?? enriched?.gender);
    const defaultAvatarSrc = getDefaultAvatarForGender(gender).src;

    // Check if the user explicitly activated a preset avatar (`avatar_url: 'preset:...'` or `avatar_id`)
    const activePreset =
      findPresetAvatar(row.avatar_url) ??
      findPresetAvatar(row.avatar_id) ??
      findPresetAvatar(enriched?.avatar_url) ??
      findPresetAvatar(enriched?.avatar_id);

    // Prioritize active preset avatar if selected, otherwise uploaded avatar_url + photos
    const rpcUrls = sanitizeProfilePhotoUrls(
      row.photos,
      row.avatar_url
    );
    const enrichedUrls = sanitizeProfilePhotoUrls(
      enriched?.photos,
      enriched?.avatar_url
    );
    const combinedRealUrls: string[] = [];
    const seenUrls = new Set<string>();
    const visualCandidates = activePreset
      ? [activePreset.src]
      : [row.avatar_url, ...rpcUrls, enriched?.avatar_url, ...enrichedUrls];

    for (const candidate of visualCandidates) {
      const resolved = resolveAvatarUrl(candidate);
      if (!resolved) continue;
      if (seenUrls.has(resolved)) continue;
      seenUrls.add(resolved);
      combinedRealUrls.push(resolved);
      if (combinedRealUrls.length >= 3) break;
    }

    const resolvedPhotos =
      combinedRealUrls.length > 0
        ? combinedRealUrls.map((src, idx) => ({
            id: `rpc_${uid}_${idx}`,
            src,
            alt: `${displayName} profil fotoğrafı ${idx + 1}`,
            objectPosition: 'center 20%',
          }))
        : [
            {
              id: `rpc_${uid}_default`,
              src: defaultAvatarSrc,
              alt: `${displayName} varsayılan avatar`,
              objectPosition: 'center 20%',
            },
          ];

    const parsedRpcAge = parseCoordinateNumber(row.age);
    const parsedProfileAge = parseCoordinateNumber(enriched?.age);
    const resolvedAge =
      parsedRpcAge !== null && parsedRpcAge >= 18 && parsedRpcAge < 120
        ? Math.round(parsedRpcAge)
        : parsedProfileAge !== null && parsedProfileAge >= 18 && parsedProfileAge < 120
          ? Math.round(parsedProfileAge)
          : computeAdultAgeFromBirthDate(row.birth_date ?? enriched?.birth_date, new Date(nowMs));

    const parsedCategory = parseOptionalIntentId(row.category ?? enriched?.category);
    const hasExplicitCategory = parsedCategory !== null;
    const intent: IntentId = parsedCategory ?? 'coffee';

    const liveNote =
      (row.bio ?? '').trim() ||
      (row.status_note ?? '').trim() ||
      (enriched?.bio ?? '').trim() ||
      (enriched?.status_note ?? '').trim() ||
      '';

    const recencyIso = row.last_seen ?? row.updated_at;
    const updatedMs = recencyIso ? Date.parse(recencyIso) : NaN;
    const sessionExpiresAt = Number.isFinite(updatedMs)
      ? updatedMs + PRESENCE_ACTIVE_WINDOW_MS
      : nowMs + PRESENCE_ACTIVE_WINDOW_MS;

    mapped.push({
      id: uid,
      firstName: displayName,
      lastInitial: '',
      age: resolvedAge,
      gender,
      occupation: profession,
      photos: resolvedPhotos,
      intent,
      hasExplicitCategory,
      liveNote,
      isVerified: true,
      status: 'active',
      serverDistanceMeters: safeDistanceMeters,
      fromNearbyRpc: true,
      areaLabel:
        (enriched?.location_name ?? '').trim() ||
        (enriched?.district ?? '').trim() ||
        'Yakın Çevre',
      sessionExpiresAt,
      willMutualMatch: false,
      icebreakers: [],
      behavioral: {
        accountAgeDays: 14,
        sameSpotWaveStreak: 0,
      },
      uniqueReporterIds: [],
      reports: [],
    });
  }

  return mapped.sort((a, b) => a.serverDistanceMeters - b.serverDistanceMeters);
}

export type NearbyCountPermissionState = 'unknown' | 'granted' | 'prompt' | 'denied';

export interface NearbyCountBadgeState {
  visible: boolean;
  tone: 'active' | 'empty' | 'prompt';
  label: string;
}

/**
 * Safely parses the scalar integer returned by `get_nearby_active_users_count`.
 * Never reads or expects user rows or coordinates.
 */
export function parseNearbyActiveCountRpcResult(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.max(0, Math.floor(raw));
  }
  if (typeof raw === 'string' && raw.trim().length > 0) {
    const parsed = Number(raw.trim());
    if (Number.isFinite(parsed)) {
      return Math.max(0, Math.floor(parsed));
    }
  }
  return null;
}

/**
 * Resolves the Turkish label and visual state for the local-area-only
 * Nearby Active Users Counter pill on the Radar screen.
 * Always remains visible (including 0 and pre-permission prompt states).
 */
export function formatNearbyActiveCountBadge(params: {
  count: number | null;
  permissionState: NearbyCountPermissionState;
}): NearbyCountBadgeState {
  if (typeof params.count === 'number' && Number.isFinite(params.count)) {
    const safeCount = Math.max(0, Math.floor(params.count));
    if (safeCount > 0) {
      return {
        visible: true,
        tone: 'active',
        label: `Çevrende ${safeCount} kişi aktif`,
      };
    }
    return {
      visible: true,
      tone: 'empty',
      label: 'Çevrende 0 kişi aktif',
    };
  }

  return {
    visible: true,
    tone: 'prompt',
    label: 'Çevrendekileri görmek için konum izni ver',
  };
}

