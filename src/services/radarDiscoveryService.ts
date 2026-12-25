import type {
  DistanceBand,
  Gender,
  IntentFilter,
  IntentId,
  NearbyProfileRecord,
  RadarScope,
  RadiusMeters,
} from '../types/radar';
import { findPresetAvatar, getDefaultAvatarForGender } from './complianceService';
import { resolveAvatarUrl, resolveUploadedPhotoUrl } from './avatarUrlService';
import { normalizeTurkishCityName } from '../constants/turkishCities';
import { resolveProfileOccupation } from '../utils/radarCardHelpers';
import {
  MAX_ADULT_AGE,
  MIN_ADULT_AGE,
  getDaysInMonth,
  getIstanbulDateParts,
} from '../utils/birthDatePicker';
import { sanitizeDisplayUnicode } from '../utils/contentSafety';

export { resolveAvatarUrl };

/** Generous UTC recency window (30 minutes) so active users never miss each other */
export const PRESENCE_ACTIVE_WINDOW_MS = 30 * 60 * 1000;

/** 5-minute foreground GPS refresh interval while radar visibility is ON */
export const PRESENCE_HEARTBEAT_INTERVAL_MS = 5 * 60 * 1000;

/** Live Radar discovery polling interval while visible */
export const RADAR_POLL_INTERVAL_MS = 30 * 1000;

/** Lightweight polling interval for aggregate nearby active users count */
export const NEARBY_COUNT_POLL_INTERVAL_MS = 45 * 1000;

/** Tolerance for minor device clock skew ahead of server UTC */
const FUTURE_CLOCK_SKEW_TOLERANCE_MS = 5 * 60 * 1000;

/**
 * Public / self profile row returned from `profiles` (own row only) or `get_public_profiles` RPC.
 * Zero coordinate columns (`latitude` / `longitude`) are ever read or stored on the client.
 */
export interface RawSupabaseProfileRow {
  id: string;
  username?: string | null;
  full_name?: string | null;
  nickname?: string | null;
  display_name?: string | null;
  gender?: string | null;
  profession?: string | null;
  occupation?: string | null;
  job_title?: string | null;
  job?: string | null;
  title?: string | null;
  birth_date?: string | null;
  age?: number | null;
  category?: string | null;
  bio?: string | null;
  status_note?: string | null;
  avatar_id?: string | null;
  avatar_url?: string | null;
  photos?: string[] | string | null;
  photo_urls?: string[] | string | null;
  images?: string[] | string | null;
  gallery?: string[] | string | null;
  location_name?: string | null;
  city?: string | null;
  district?: string | null;
  neighborhood?: string | null;
  country_code?: string | null;
  is_visible?: boolean | null;
  selective_visibility?: boolean | null;
  theme?: string | null;
  distance_band?: string | null;
  radar_scope?: string | null;
  radar_radius?: number | string | null;
  radius_meters?: number | string | null;
  last_seen?: string | null;
  last_seen_at?: string | null;
  visible_until?: string | null;
  is_online?: boolean | null;
  is_frozen?: boolean | null;
  onboarding_completed?: boolean | null;
  kvkk_version?: string | null;
  kvkk_accepted_at?: string | null;
  explicit_consent_at?: string | null;
  show_in_nationwide?: boolean | null;
}

export const DISTANCE_BAND_RANK: Record<DistanceBand, number> = {
  very_close: 1,
  nearby: 2,
  area: 3,
};

export const DISTANCE_BAND_LABELS: Record<DistanceBand, string> = {
  very_close: 'Çok yakında',
  nearby: 'Yakın çevrede',
  area: 'Türkiye Geneli',
};

/**
 * Normalizes any raw band value (or legacy radius) into one of the 3 strictly allowed V2 bands:
 * `'very_close' | 'nearby' | 'area'` (default `'nearby'`). Rejects `'wide'` and 5km.
 */
export function normalizeDistanceBand(raw?: unknown): DistanceBand {
  if (typeof raw === 'string') {
    const trimmed = raw.trim().toLowerCase();
    if (trimmed === 'very_close' || trimmed === 'çok yakında' || trimmed === 'cok yakinda') {
      return 'very_close';
    }
    if (trimmed === 'nearby' || trimmed === 'yakın çevrede' || trimmed === 'yakin cevrede') {
      return 'nearby';
    }
    if (
      trimmed === 'area' ||
      trimmed === 'türkiye geneli' ||
      trimmed === 'turkiye geneli' ||
      trimmed === 'aynı semtte' ||
      trimmed === 'ayni semtte'
    ) {
      return 'area';
    }
    const numeric = Number(trimmed);
    if (Number.isFinite(numeric) && numeric > 0) {
      return radiusToDistanceBand(numeric);
    }
  }
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return radiusToDistanceBand(raw);
  }
  return 'nearby';
}

export function radiusToDistanceBand(meters: number): DistanceBand {
  if (meters <= 150) return 'very_close';
  if (meters <= 500) return 'nearby';
  return 'area';
}

export function distanceBandToLegacyMeters(band: DistanceBand): RadiusMeters {
  switch (band) {
    case 'very_close':
      return 150;
    case 'area':
      return 1000;
    case 'nearby':
    default:
      return 500;
  }
}

export function getDistanceBandLabel(band?: unknown): string {
  return DISTANCE_BAND_LABELS[normalizeDistanceBand(band)];
}

export function normalizeRadarScope(raw?: unknown): RadarScope {
  if (typeof raw === 'string') {
    const clean = raw.trim().toLocaleLowerCase('tr-TR');
    if (
      clean === 'near_500m' ||
      clean === '500m' ||
      clean === 'very_close' ||
      clean === 'çok yakınında' ||
      clean === 'cok yakininda' ||
      clean === 'çok yakında' ||
      clean === 'cok yakinda'
    ) {
      return 'near_500m';
    }
    if (
      clean === 'near_5km' ||
      clean === '5km' ||
      clean === 'nearby' ||
      clean === 'area' ||
      clean === 'yakın çevre' ||
      clean === 'yakin cevre' ||
      clean === 'yakın çevrende' ||
      clean === 'yakin cevrende' ||
      clean === 'yakın çevrede' ||
      clean === 'yakin cevrede'
    ) {
      return 'near_5km';
    }
    if (
      clean === 'turkey' ||
      clean === 'tr' ||
      clean === 'turkiye' ||
      clean === 'türkiye' ||
      clean === 'türkiye geneli' ||
      clean === 'turkiye geneli' ||
      clean === 'türkiye genelinde' ||
      clean === 'turkiye genelinde'
    ) {
      return 'turkey';
    }
  }
  return 'turkey';
}

export function radarScopeToRadiusMeters(scope: RadarScope): number {
  switch (scope) {
    case 'near_5km':
      return 5000;
    case 'near_500m':
      return 500;
    case 'turkey':
    default:
      return 2000000;
  }
}

function cleanNonGenericLocationLabel(raw?: string | null): string {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed) return '';
  const lower = trimmed.toLocaleLowerCase('tr-TR');
  if (
    lower === 'türkiye' ||
    lower === 'turkiye' ||
    lower === 'turkey' ||
    lower === 'yakın çevre' ||
    lower === 'yakin cevre' ||
    lower === 'null' ||
    lower === 'undefined' ||
    lower === 'nan' ||
    lower === '0 m'
  ) {
    return '';
  }
  return trimmed;
}

export function formatRadarDistanceLabel(params: {
  distanceMeters?: number | null;
  city?: string | null;
  district?: string | null;
  scope?: RadarScope;
  fallbackBand?: DistanceBand;
  isOnline?: boolean;
}): string {
  const { distanceMeters, city, scope = 'turkey', isOnline } = params;
  const cleanCity = normalizeTurkishCityName(city) || cleanNonGenericLocationLabel(city);

  // In Türkiye Geneli scope: show city ONLY (never district, neighborhood, "Türkiye", null, or "0 m")
  if (scope === 'turkey') {
    return cleanCity || '';
  }

  // Passive users never display raw 0 m / null / NaN — show city if available, else ''
  if (isOnline === false) {
    return cleanCity || '';
  }

  if (
    typeof distanceMeters === 'number' &&
    Number.isFinite(distanceMeters) &&
    distanceMeters >= 0
  ) {
    let distStr: string;
    if (distanceMeters < 1000) {
      const rounded = Math.max(10, Math.round(distanceMeters / 10) * 10);
      distStr = `~${rounded} m`;
    } else {
      const km = (distanceMeters / 1000).toFixed(1).replace(/\.0$/, '');
      distStr = `${km} km`;
    }
    return cleanCity ? `${distStr} · ${cleanCity}` : distStr;
  }

  return cleanCity || '';
}

export function isBlindZoneError(message?: string | null): boolean {
  if (!message) return false;
  const lower = message.toLocaleLowerCase('tr-TR');
  return (
    lower.includes('in_blind_zone') ||
    lower.includes('blind_zone') ||
    lower.includes('kör bölge') ||
    lower.includes('kor bolge')
  );
}

export function isRadarClosedError(message?: string | null): boolean {
  if (!message) return false;
  const lower = message.toLocaleLowerCase('tr-TR');
  return (
    lower.includes('radar kapalı') ||
    lower.includes('radar kapali') ||
    lower.includes('radar_closed') ||
    lower.includes('süresi doldu') ||
    lower.includes('suresi doldu') ||
    lower.includes('visibility is off')
  );
}

/**
 * Returns true when `update_user_location` responds with `{ ok: true, throttled: true }`
 * (expected silent 15-second server throttle — treated as success, never an error).
 */
export function isLocationRpcThrottled(data: unknown): boolean {
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== 'object') return false;
  const record = row as { ok?: unknown; throttled?: unknown };
  return record.throttled === true && record.ok !== false;
}

/**
 * Returns true only for permanent, cross-device photo URLs or resolvable Storage paths.
 */
export function isValidPersistablePhotoUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  return resolveUploadedPhotoUrl(raw) !== null;
}

function extractRawPhotoList(rawPhotos: unknown): unknown[] {
  if (Array.isArray(rawPhotos)) {
    return rawPhotos;
  }
  if (typeof rawPhotos === 'string') {
    const trimmed = rawPhotos.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) return parsed;
      } catch {
        return [];
      }
    }
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      const inner = trimmed.slice(1, -1).trim();
      if (!inner) return [];
      return inner
        .split(',')
        .map((part) => part.trim().replace(/^"(.*)"$/, '$1').replace(/\\"/g, '"'))
        .filter(Boolean);
    }
    return [trimmed];
  }
  return [];
}

function extractPhotoCandidateUrl(item: unknown): string | null {
  if (typeof item === 'string') return item;
  if (item && typeof item === 'object') {
    const obj = item as { src?: unknown; url?: unknown; publicUrl?: unknown; photo_url?: unknown };
    const candidate = obj.src ?? obj.url ?? obj.publicUrl ?? obj.photo_url;
    if (typeof candidate === 'string') return candidate;
  }
  return null;
}

/**
 * Extracts, resolves via `resolveUploadedPhotoUrl`, and deduplicates up to `maxCount` valid permanent
 * photo URLs from a `photos` / `photo_urls` array (or JSON / Postgres array string) and optional `avatar_url`.
 */
export function sanitizeProfilePhotoUrls(
  rawPhotos: unknown,
  fallbackAvatarUrl?: unknown,
  maxCount = 3
): string[] {
  const list = extractRawPhotoList(rawPhotos);

  const orderedCandidates: unknown[] =
    list.length > 0 ? [...list, fallbackAvatarUrl] : [fallbackAvatarUrl, ...list];

  const unique: string[] = [];
  const seen = new Set<string>();
  for (const item of orderedCandidates) {
    const rawUrl = extractPhotoCandidateUrl(item);
    if (!rawUrl) continue;
    const resolved = resolveUploadedPhotoUrl(rawUrl);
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
  if (num === 50 || num === 150 || num === 300 || num === 500 || num === 1000) {
    return num;
  }
  if (num === 1) return 1000;
  if (typeof num === 'number' && num > 1000) return 1000;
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
  occupation?: string | null;
  job_title?: string | null;
  job?: string | null;
  title?: string | null;
  bio?: string | null;
  status_note?: string | null;
  category?: string | null;
  avatar_id?: string | null;
  avatar_url?: string | null;
  cover_photo?: string | null;
  photo_url?: string | null;
  photos?: string[] | string | null;
  photo_urls?: string[] | string | null;
  images?: string[] | string | null;
  gallery?: string[] | string | null;
  distance_band?: string | null;
  distance_meters?: number | string | null;
  is_online?: boolean | null;
  last_seen?: string | null;
  last_seen_at?: string | null;
  updated_at?: string | null;
  visible_until?: string | null;
  location_name?: string | null;
  city?: string | null;
  district?: string | null;
  neighborhood?: string | null;
  neighbourhood?: string | null;
  has_chatted_before?: boolean | null;
  previous_chat_notice?: string | null;
  in_blind_zone?: boolean | null;
  get_nearby_active_users?: NearbyUserRpcRow | null;
  get_nearby_profiles?: NearbyUserRpcRow | null;
  get_nearby_radar_profiles?: NearbyUserRpcRow | null;
}

/**
 * Safely parses the JSONB array returned by `get_nearby_profiles`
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

/**
 * Unwraps nested RPC wrapper shapes (`get_nearby_radar_profiles`, `get_nearby_profiles`, etc.)
 * into the underlying NearbyUserRpcRow.
 */
function unwrapNearbyRpcRow(rawEntry: NearbyUserRpcRow): NearbyUserRpcRow | null {
  if (!rawEntry || typeof rawEntry !== 'object') return null;
  if (rawEntry.get_nearby_radar_profiles && typeof rawEntry.get_nearby_radar_profiles === 'object') {
    return rawEntry.get_nearby_radar_profiles;
  }
  if (rawEntry.get_nearby_profiles && typeof rawEntry.get_nearby_profiles === 'object') {
    return rawEntry.get_nearby_profiles;
  }
  if (rawEntry.get_nearby_active_users && typeof rawEntry.get_nearby_active_users === 'object') {
    return rawEntry.get_nearby_active_users;
  }
  return rawEntry;
}

/**
 * Returns user IDs from nearby RPC rows that lack multi-photo gallery data (`<= 1` photo)
 * or lack a profession/occupation string, so `get_public_profiles` can enrich them in one batch.
 */
export function collectRadarProfileIdsNeedingEnrichment(
  rows: NearbyUserRpcRow[],
  currentUserId?: string
): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();

  for (const rawEntry of rows) {
    const row = unwrapNearbyRpcRow(rawEntry);
    if (!row) continue;

    const uid = String(row.user_id ?? row.id ?? '').trim();
    if (!uid) continue;
    if (currentUserId && uid === currentUserId) continue;
    if (seen.has(uid)) continue;

    const rowPhotos = sanitizeProfilePhotoUrls(
      [
        ...extractRawPhotoList(row.photos),
        ...extractRawPhotoList(row.photo_urls),
        ...extractRawPhotoList(row.images),
        ...extractRawPhotoList(row.gallery),
      ],
      row.cover_photo ?? row.avatar_url ?? row.photo_url,
      10
    );
    const hasOccupation = resolveProfileOccupation(row) !== null;

    if (rowPhotos.length <= 1 || !hasOccupation) {
      seen.add(uid);
      ids.push(uid);
    }
  }

  return ids;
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
  if (!val || val === 'null' || val === 'undefined') return undefined;
  if (val === 'male' || val === 'erkek' || val === 'm') return 'male';
  if (val === 'female' || val === 'kadın' || val === 'kadin' || val === 'f') return 'female';
  return 'prefer_not_to_say';
}

export function computeAdultAgeFromBirthDate(
  raw?: string | null,
  nowDate: Date = new Date()
): number | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return undefined;

  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (
    !Number.isInteger(y) ||
    !Number.isInteger(m) ||
    !Number.isInteger(d) ||
    y < 1900 ||
    m < 1 ||
    m > 12 ||
    d < 1 ||
    d > getDaysInMonth(y, m)
  ) {
    return undefined;
  }

  const today = getIstanbulDateParts(nowDate);
  let age = today.year - y;
  if (today.month < m || (today.month === m && today.day < d)) {
    age -= 1;
  }
  return age >= MIN_ADULT_AGE && age <= MAX_ADULT_AGE ? age : undefined;
}

export function parseNumericField(raw?: number | string | null): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string' && raw.trim() !== '') {
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

/**
 * Checks presence recency using UTC epoch milliseconds with a generous 30-minute window.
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

/**
 * Maps coarse distance band (or approximate legacy bucket) to Turkish label.
 * NEVER displays exact meters on Radar cards.
 */
export function formatApproximateDistanceLabel(bandOrBucket: DistanceBand | number): string {
  if (typeof bandOrBucket === 'string') {
    return getDistanceBandLabel(bandOrBucket);
  }
  return getDistanceBandLabel(radiusToDistanceBand(bandOrBucket));
}

/**
 * Extracts an unknown column name from PostgREST or Postgres schema errors
 * so writes can retry without silently dropping valid core fields.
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
  selectedBand: DistanceBand;
  categoryFilter: IntentFilter;
  nowMs?: number;
}

/**
 * Pure zero-coordinate filtering & mapping for profile rows using server-assigned `distance_band`.
 */
export function filterAndMapNearbyProfileRows(
  rows: RawSupabaseProfileRow[],
  params: NearbyFilterParams
): NearbyProfileRecord[] {
  const nowMs = params.nowMs ?? Date.now();
  const maxRank = DISTANCE_BAND_RANK[normalizeDistanceBand(params.selectedBand)];
  const results: NearbyProfileRecord[] = [];

  for (const row of rows) {
    if (!row?.id || String(row.id) === params.currentUserId) continue;
    if (row.is_visible === false) continue;

    if (!isPresenceRecentlyActive(row.last_seen_at ?? row.last_seen, row.visible_until, nowMs)) {
      continue;
    }

    const band = normalizeDistanceBand(row.distance_band ?? params.selectedBand);
    if (DISTANCE_BAND_RANK[band] > maxRank) continue;

    const intent = normalizeProfileIntent(row.category);
    if (params.categoryFilter !== 'all' && intent !== params.categoryFilter) {
      continue;
    }

    const displayName =
      sanitizeDisplayUnicode(row.full_name ?? '').trim() ||
      sanitizeDisplayUnicode(row.nickname ?? '').trim() ||
      'Kullanıcı';
    const gender = normalizeProfileGender(row.gender);
    const presetAvatar = findPresetAvatar(row.avatar_id) ?? findPresetAvatar(row.avatar_url);
    const avatarSrc =
      presetAvatar?.src || resolveAvatarUrl(row.avatar_url) || getDefaultAvatarForGender(gender).src;
    const resolvedAge =
      typeof row.age === 'number' && row.age >= MIN_ADULT_AGE && row.age <= MAX_ADULT_AGE
        ? Math.round(row.age)
        : computeAdultAgeFromBirthDate(row.birth_date, new Date(nowMs));
    const parsedVisibleUntil = row.visible_until ? Date.parse(row.visible_until) : NaN;

    results.push({
      id: String(row.id),
      firstName: displayName,
      lastInitial: '',
      age: resolvedAge,
      gender,
      occupation: resolveProfileOccupation(row) ?? undefined,
      avatarId: presetAvatar?.id ?? (row.avatar_id?.trim() || null),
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
        sanitizeDisplayUnicode(row.bio ?? '').trim() ||
        sanitizeDisplayUnicode(row.status_note ?? '').trim() ||
        '',
      isVerified: true,
      status: 'active',
      distanceBand: band,
      serverDistanceMeters: distanceBandToLegacyMeters(band),
      fromNearbyRpc: true,
      areaLabel: normalizeTurkishCityName(row.city) || '',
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

  return results.sort(
    (a, b) =>
      DISTANCE_BAND_RANK[a.distanceBand ?? 'nearby'] -
      DISTANCE_BAND_RANK[b.distanceBand ?? 'nearby']
  );
}

/**
 * Maps rows returned directly by the hardened Supabase V2 `get_nearby_profiles({ p_band })` RPC
 * into Radar cards using coarse `distance_band` — zero coordinates, zero exact meters.
 */
export function mapNearbyUsersRpcRows(
  rows: NearbyUserRpcRow[],
  options: {
    currentUserId?: string;
    requestedBand?: DistanceBand;
    requestedScope?: RadarScope;
    profileById?: Map<string, RawSupabaseProfileRow>;
    nowMs?: number;
  } = {}
): NearbyProfileRecord[] {
  const nowMs = options.nowMs ?? Date.now();
  const scope: RadarScope = options.requestedScope ?? 'turkey';
  const seenIds = new Set<string>();
  const mapped: NearbyProfileRecord[] = [];

  for (const rawEntry of rows) {
    const row =
      rawEntry &&
      typeof rawEntry === 'object' &&
      rawEntry.get_nearby_radar_profiles &&
      typeof rawEntry.get_nearby_radar_profiles === 'object'
        ? rawEntry.get_nearby_radar_profiles
        : rawEntry &&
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
      sanitizeDisplayUnicode(row.display_name ?? '').trim() ||
      sanitizeDisplayUnicode(row.full_name ?? '').trim() ||
      sanitizeDisplayUnicode(row.nickname ?? '').trim() ||
      sanitizeDisplayUnicode(enriched?.display_name ?? '').trim() ||
      sanitizeDisplayUnicode(enriched?.full_name ?? '').trim() ||
      sanitizeDisplayUnicode(enriched?.nickname ?? '').trim() ||
      'Kullanıcı';

    const profession =
      resolveProfileOccupation(row) ??
      resolveProfileOccupation(enriched) ??
      undefined;

    const rawDistanceMeters = parseNumericField(row.distance_meters);
    const distanceMeters =
      rawDistanceMeters !== null && rawDistanceMeters >= 0 ? rawDistanceMeters : null;

    const isOnline = typeof row.is_online === 'boolean' ? row.is_online : undefined;

    // In nearby scopes ('near_500m' / 'near_5km'), honor 500 m / 5 km radius while including BOTH online & offline users returned by backend
    if (options.requestedScope === 'near_500m' || options.requestedScope === 'near_5km') {
      const maxRadiusMeters = radarScopeToRadiusMeters(options.requestedScope);
      if (distanceMeters !== null && distanceMeters > maxRadiusMeters) continue;
    }

    const distanceBand = row.distance_band
      ? normalizeDistanceBand(row.distance_band)
      : distanceMeters !== null
        ? radiusToDistanceBand(distanceMeters)
        : normalizeDistanceBand(options.requestedBand ?? 'nearby');

    const cityLabel =
      normalizeTurkishCityName(row.city) ||
      normalizeTurkishCityName(enriched?.city) ||
      cleanNonGenericLocationLabel(row.city) ||
      cleanNonGenericLocationLabel(enriched?.city) ||
      '';

    const districtLabel =
      cleanNonGenericLocationLabel(row.district) ||
      cleanNonGenericLocationLabel(row.location_name) ||
      cleanNonGenericLocationLabel(enriched?.district) ||
      cleanNonGenericLocationLabel(enriched?.location_name) ||
      '';

    const rawNeighborhoodLabel =
      cleanNonGenericLocationLabel(row.neighborhood) ||
      cleanNonGenericLocationLabel(row.neighbourhood) ||
      cleanNonGenericLocationLabel(enriched?.neighborhood) ||
      '';
    const neighborhoodLabel = sanitizeDisplayUnicode(rawNeighborhoodLabel)
      .replace(/\s+(Mahallesi|Mah\.|Mah)$/iu, '')
      .trim();

    const formattedDistanceLabel = options.requestedScope
      ? formatRadarDistanceLabel({
          distanceMeters,
          city: cityLabel,
          district: districtLabel,
          scope,
          fallbackBand: distanceBand,
          isOnline,
        })
      : distanceMeters !== null || isOnline === false
        ? formatRadarDistanceLabel({
            distanceMeters,
            city: cityLabel,
            district: districtLabel,
            scope,
            fallbackBand: distanceBand,
            isOnline,
          })
        : getDistanceBandLabel(distanceBand);

    const gender = normalizeProfileGender(row.gender ?? enriched?.gender);
    const defaultAvatarSrc = getDefaultAvatarForGender(gender).src;

    const activePreset =
      findPresetAvatar(row.cover_photo) ??
      findPresetAvatar(row.avatar_url) ??
      findPresetAvatar(row.avatar_id) ??
      findPresetAvatar(enriched?.avatar_url) ??
      findPresetAvatar(enriched?.avatar_id);

    const rpcUrls = sanitizeProfilePhotoUrls(
      [
        ...extractRawPhotoList(row.photos),
        ...extractRawPhotoList(row.photo_urls),
        ...extractRawPhotoList(row.images),
        ...extractRawPhotoList(row.gallery),
      ],
      row.cover_photo ?? row.avatar_url ?? row.photo_url,
      10
    );
    const enrichedUrls = sanitizeProfilePhotoUrls(
      [
        ...extractRawPhotoList(enriched?.photos),
        ...extractRawPhotoList(enriched?.photo_urls),
        ...extractRawPhotoList(enriched?.images),
        ...extractRawPhotoList(enriched?.gallery),
      ],
      enriched?.avatar_url,
      10
    );
    const combinedRealUrls: string[] = [];
    const seenUrls = new Set<string>();
    const visualCandidates = activePreset
      ? [activePreset.src, ...rpcUrls, ...enrichedUrls]
      : [
          row.cover_photo,
          row.avatar_url,
          row.photo_url,
          ...rpcUrls,
          enriched?.avatar_url,
          ...enrichedUrls,
        ];

    for (const candidate of visualCandidates) {
      const resolved = resolveAvatarUrl(candidate);
      if (!resolved) continue;
      if (seenUrls.has(resolved)) continue;
      seenUrls.add(resolved);
      combinedRealUrls.push(resolved);
      if (combinedRealUrls.length >= 10) break;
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

    const parsedRpcAge = parseNumericField(row.age);
    const parsedProfileAge = parseNumericField(enriched?.age);
    const resolvedAge =
      parsedRpcAge !== null && parsedRpcAge >= MIN_ADULT_AGE && parsedRpcAge <= MAX_ADULT_AGE
        ? Math.round(parsedRpcAge)
        : parsedProfileAge !== null &&
            parsedProfileAge >= MIN_ADULT_AGE &&
            parsedProfileAge <= MAX_ADULT_AGE
          ? Math.round(parsedProfileAge)
          : computeAdultAgeFromBirthDate(row.birth_date ?? enriched?.birth_date, new Date(nowMs));

    const parsedCategory = parseOptionalIntentId(row.category ?? enriched?.category);
    const hasExplicitCategory = parsedCategory !== null;
    const intent: IntentId = parsedCategory ?? 'coffee';

    const liveNote =
      sanitizeDisplayUnicode(row.status_note ?? '').trim() ||
      sanitizeDisplayUnicode(row.bio ?? '').trim() ||
      sanitizeDisplayUnicode(enriched?.status_note ?? '').trim() ||
      sanitizeDisplayUnicode(enriched?.bio ?? '').trim() ||
      '';

    const recencyIso = row.last_seen_at ?? row.last_seen ?? row.updated_at ?? null;
    const updatedMs = recencyIso ? Date.parse(recencyIso) : NaN;
    const sessionExpiresAt = Number.isFinite(updatedMs)
      ? updatedMs + PRESENCE_ACTIVE_WINDOW_MS
      : nowMs + PRESENCE_ACTIVE_WINDOW_MS;

    const hasChattedBefore = Boolean(row.has_chatted_before);
    const previousChatNotice =
      typeof row.previous_chat_notice === 'string' && row.previous_chat_notice.trim().length > 0
        ? row.previous_chat_notice.trim()
        : null;

    const resolvedAvatarId =
      activePreset?.id ??
      (typeof row.avatar_id === 'string' && row.avatar_id.trim() ? row.avatar_id.trim() : null) ??
      (typeof enriched?.avatar_id === 'string' && enriched.avatar_id.trim()
        ? enriched.avatar_id.trim()
        : null);

    mapped.push({
      id: uid,
      firstName: displayName,
      lastInitial: '',
      age: resolvedAge,
      gender,
      occupation: profession,
      avatarId: resolvedAvatarId,
      photos: resolvedPhotos,
      intent,
      hasExplicitCategory,
      liveNote,
      isVerified: true,
      status: 'active',
      distanceBand,
      distanceMeters,
      formattedDistanceLabel,
      serverDistanceMeters:
        distanceMeters !== null ? Math.round(distanceMeters) : distanceBandToLegacyMeters(distanceBand),
      fromNearbyRpc: true,
      city: cityLabel || null,
      district: scope === 'turkey' ? null : districtLabel || null,
      neighborhood: scope === 'near_500m' ? neighborhoodLabel || null : null,
      areaLabel: cityLabel || '',
      isOnline,
      lastSeenAt: recencyIso,
      hasChattedBefore,
      previousChatNotice,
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

  // Preserve exact backend ordering from get_nearby_radar_profiles across all 3 scopes
  if (
    options.requestedScope === 'turkey' ||
    options.requestedScope === 'near_5km' ||
    options.requestedScope === 'near_500m'
  ) {
    return mapped;
  }

  return mapped.sort((a, b) => {
    if (typeof a.distanceMeters === 'number' && typeof b.distanceMeters === 'number') {
      return a.distanceMeters - b.distanceMeters;
    }
    return (
      DISTANCE_BAND_RANK[a.distanceBand ?? 'nearby'] -
      DISTANCE_BAND_RANK[b.distanceBand ?? 'nearby']
    );
  });
}

export type NearbyCountPermissionState = 'unknown' | 'granted' | 'prompt' | 'denied';

export interface NearbyCountBadgeState {
  visible: boolean;
  tone: 'active' | 'empty' | 'prompt';
  label: string;
}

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

export function formatNearbyActiveCountBadge(params: {
  count: number | null;
  permissionState: NearbyCountPermissionState;
  scope?: RadarScope;
}): NearbyCountBadgeState {
  if (params.scope === 'turkey') {
    if (typeof params.count === 'number' && Number.isFinite(params.count)) {
      const safeCount = Math.max(0, Math.floor(params.count));
      if (safeCount > 0) {
        return {
          visible: true,
          tone: 'active',
          label: `Türkiye genelinde ${safeCount} kişi`,
        };
      }
    }
    return {
      visible: false,
      tone: 'empty',
      label: '',
    };
  }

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
