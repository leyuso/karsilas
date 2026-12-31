import {
  SUPABASE_ANON_KEY,
  SUPABASE_URL,
  isSupabaseConfigured,
  supabase,
} from '../lib/supabase';
import { resetCentralizedSessionGate } from './sessionGate';
import {
  NETWORK_REQUEST_TIMEOUT_MS,
  clearStartupCache,
  withTimeout,
} from '../utils/startupPerformance';
import {
  parseAppBootstrapPayload,
  type AppBootstrapData,
} from '../utils/appBootstrap';
import { getServerNowMs, syncServerClock } from '../utils/serverClock';
import { unsubscribeFromPushNotifications } from '../utils/pushNotifications';
import type {
  AccountGateState,
  AccountStatusResult,
  ChatMessage,
  ChatThemeKey,
  CurrentUserProfile,
  DistanceBand,
  Gender,
  IntentFilter,
  IntentId,
  MatchThread,
  NearbyProfileRecord,
  RadarScope,
  RadiusMeters,
  ReportCategoryId,
} from '../types/radar';
import {
  findPresetAvatar,
  formatPresetAvatarValue,
  getDefaultAvatarForGender,
} from './complianceService';
import { CURRENT_KVKK_VERSION } from '../constants/legal';
import { MATCH_TTL_MS } from './radarService';
import {
  isMeetupRequestRejectedErrorText,
  parseMeetupRequestRpcPayload,
  resolveMeetupRequestRejectedMessage,
} from '../utils/meetupRequestProtection';
import {
  parseAcceptMeetupResponse,
  parseJoinMatchChatPayload,
  parseNullableTimestampMs,
  type AcceptMeetupRpcResult,
} from '../utils/acceptMeetupFlow';
import {
  isMatchRowVisibleInInbox,
  type MatchBlockStateRow,
} from '../utils/matchChatLifecycle';
import {
  extractBlockedPeerIdsFromMatchBlockStates,
  filterSelfOutOfBlockedUserRows,
} from '../utils/userBlockRealtime';
import {
  collectRadarProfileIdsNeedingEnrichment,
  computeAdultAgeFromBirthDate,
  isBlindZoneError,
  isLocationRpcThrottled,
  isRadarClosedError,
  mapNearbyUsersRpcRows,
  normalizeDistanceBand,
  normalizeProfileGender,
  normalizeProfileIntent,
  normalizeRadarScope,
  parseMissingColumnFromPostgrestError,
  parseNearbyProfilesRpcData,
  radarScopeToRadiusMeters,
  sanitizeProfilePhotoUrls,
  type RawSupabaseProfileRow,
} from './radarDiscoveryService';
import { resolveAvatarUrl } from './avatarUrlService';
import { detectScamOrOffPlatformContent, scanMessageForAnomaly } from './trustSafetyService';
import {
  parsePublicProfilesRpcRows,
  resolveProfileDisplayName,
} from '../utils/chatViewport';
import { sanitizeDisplayUnicode } from '../utils/contentSafety';
import { isValidLatLng } from './locationService';
import {
  cacheUserNickname,
  getCachedUserNickname,
  resolveNonEmptyNickname,
  toSupabaseUuid,
} from '../utils/userId';
import {
  OWN_PROFILE_SELECT_COLUMNS,
  RATE_LIMIT_COOLDOWN_MESSAGE,
  SAFE_QUERY_LIMITS,
  SELF_INTERACTION_ERROR_MESSAGE,
  createInFlightKeyLock,
  extractRemovedOwnedStoragePaths,
  extractTurkishRpcError,
  isOnboardingRequiredRpcError,
  isRateLimitError,
  isSelfInteraction,
  sanitizeProfileWritePayload,
} from '../utils/clientSecurityGuards';

export { extractTurkishRpcError };

const normalizeIntent = normalizeProfileIntent;
export const normalizeGender = normalizeProfileGender;

export type SupabaseProfileRow = RawSupabaseProfileRow;

const MAX_PROFILE_DISPLAY_NAME_LENGTH = 50;
const MAX_PROFILE_PROFESSION_LENGTH = 40;
const MAX_PROFILE_STATUS_NOTE_LENGTH = 90;
const MAX_PROFILE_BIO_LENGTH = 160;
const MAX_CHAT_MESSAGE_BODY_LENGTH = 2000;
const MAX_INTERACTION_NOTE_LENGTH = 300;

const serviceRpcLock = createInFlightKeyLock();
const IN_FLIGHT_DUPLICATE_ERROR = 'İşlem zaten devam ediyor, lütfen bekle.';

function isMissingRpcFunctionError(error: { code?: unknown; message?: unknown } | null | undefined): boolean {
  if (!error) return false;
  const code = typeof error.code === 'string' ? error.code.trim().toUpperCase() : '';
  const msg = typeof error.message === 'string' ? error.message.toLowerCase() : '';
  return (
    code === 'PGRST202' ||
    code === '42883' ||
    msg.includes('could not find the function') ||
    (msg.includes('function') && msg.includes('does not exist'))
  );
}

function resolveNonEmptyCategory(
  candidate: string | null | undefined,
  fallback: IntentId = 'coffee'
): IntentId {
  const trimmed = typeof candidate === 'string' ? candidate.trim() : '';
  return (trimmed || fallback) as IntentId;
}

function formatSafeErrorLog(err: unknown): string {
  if (!err) return 'unknown';
  if (typeof err === 'string') return err.slice(0, 160);
  if (err instanceof Error) return err.message.slice(0, 160) || err.name;
  if (typeof err === 'object') {
    const rec = err as { code?: unknown; message?: unknown; error?: unknown };
    const code = typeof rec.code === 'string' && rec.code.trim() ? rec.code.trim() : '';
    const msg =
      typeof rec.message === 'string' && rec.message.trim()
        ? rec.message.trim()
        : typeof rec.error === 'string' && rec.error.trim()
          ? rec.error.trim()
          : '';
    if (code && msg) return `${code}: ${msg.slice(0, 140)}`;
    if (code) return code;
    if (msg) return msg.slice(0, 160);
  }
  return 'unknown';
}

/**
 * Resolves a guaranteed non-empty nickname for a Supabase user UUID.
 */
export function resolveProfileNickname(
  userId: string,
  candidates?: {
    formNickname?: string | null;
    profileNickname?: string | null;
    fullName?: string | null;
    displayName?: string | null;
    authDisplayName?: string | null;
  }
): string {
  const safe = resolveNonEmptyNickname({
    formNickname: candidates?.formNickname,
    profileNickname: candidates?.profileNickname,
    fullName: candidates?.fullName,
    displayName: candidates?.displayName,
    authDisplayName: candidates?.authDisplayName,
    cachedNickname: getCachedUserNickname(userId),
  });
  cacheUserNickname(userId, safe);
  return safe;
}

export const ALLOWED_PROFILE_PHOTO_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;

export const MAX_PROFILE_PHOTO_BYTES = 5 * 1024 * 1024; // 5 MB

/**
 * Validates profile/avatar photo MIME type and size client-side before upload.
 */
export function validateProfilePhotoFile(file: {
  type?: string;
  size?: number;
}): { valid: boolean; error?: string } {
  const mime = (file.type ?? '').trim().toLowerCase();
  if (
    !ALLOWED_PROFILE_PHOTO_MIME_TYPES.includes(
      mime as (typeof ALLOWED_PROFILE_PHOTO_MIME_TYPES)[number]
    )
  ) {
    return {
      valid: false,
      error: 'Yalnızca JPEG, PNG veya WebP formatında fotoğraf yükleyebilirsin.',
    };
  }
  if (typeof file.size === 'number' && file.size > MAX_PROFILE_PHOTO_BYTES) {
    return {
      valid: false,
      error: 'Fotoğraf boyutu en fazla 5 MB olabilir.',
    };
  }
  return { valid: true };
}



const knownMissingColsByTable = new Map<string, Set<string>>();

function getKnownMissingCols(table: string): Set<string> | undefined {
  return knownMissingColsByTable.get(table);
}

function rememberMissingColumn(table: string, col: string): void {
  let missingSet = knownMissingColsByTable.get(table);
  if (!missingSet) {
    missingSet = new Set<string>();
    knownMissingColsByTable.set(table, missingSet);
  }
  missingSet.add(col);
}

/**
 * Executes an upsert/update against the signed-in user's own `public.profiles` row
 * using an explicit user-editable column whitelist (`sanitizeProfileWritePayload`).
 * Never writes protected/trigger-guarded columns (`id` on update, `is_premium`,
 * `premium_expires_at`, `is_test`, `is_tester`, `city`, `district`, coordinates, etc.).
 */
async function executeProfileWrite(
  mode: 'upsert' | 'update',
  userId: string,
  initialPayload: Record<string, unknown>,
  options?: { allowInitialBirthDate?: boolean }
): Promise<{ ok: boolean; error?: string }> {
  const supabaseUserId = toSupabaseUuid(userId);
  if (!supabaseUserId) {
    return { ok: false, error: 'Geçerli kullanıcı kimliği bulunamadı.' };
  }

  const payload = sanitizeProfileWritePayload(mode, supabaseUserId, initialPayload, options);
  if (mode === 'upsert') {
    const rawNickname = typeof payload.nickname === 'string' ? payload.nickname : null;
    const rawFullName = typeof payload.full_name === 'string' ? payload.full_name : null;
    const rawDisplayName = typeof payload.display_name === 'string' ? payload.display_name : null;
    payload.nickname = resolveProfileNickname(supabaseUserId, {
      formNickname: rawNickname,
      fullName: rawFullName,
      displayName: rawDisplayName,
    });
  }

  const knownMissingProfileCols = getKnownMissingCols('profiles');
  if (knownMissingProfileCols) {
    for (const col of knownMissingProfileCols) {
      if (col in payload && col !== 'id' && col !== 'nickname' && col !== 'onboarding_completed') {
        delete payload[col];
      }
    }
  }

  if (Object.keys(payload).length === 0) {
    return { ok: true };
  }

  for (let attempt = 0; attempt < 12; attempt++) {
    const query =
      mode === 'upsert'
        ? supabase.from('profiles').upsert(payload, { onConflict: 'id' })
        : supabase.from('profiles').update(payload).eq('id', supabaseUserId);

    const { error } = await query;
    if (!error) {
      return { ok: true };
    }

    console.error(
      `[Karşılaş Supabase] profiles ${mode} error:`,
      formatSafeErrorLog(error)
    );

    if (isRateLimitError(error)) {
      return { ok: false, error: RATE_LIMIT_COOLDOWN_MESSAGE };
    }

    const missingCol = parseMissingColumnFromPostgrestError(error.message);
    if (
      missingCol &&
      missingCol in payload &&
      missingCol !== 'id' &&
      missingCol !== 'nickname' &&
      missingCol !== 'onboarding_completed'
    ) {
      rememberMissingColumn('profiles', missingCol);
      delete payload[missingCol];
      if (Object.keys(payload).length === 0) {
        return {
          ok: false,
          error: extractTurkishRpcError(error, 'Profil kaydedilemedi. Lütfen tekrar dene.'),
        };
      }
      continue;
    }

    return {
      ok: false,
      error: extractTurkishRpcError(error, 'Profil kaydedilemedi. Lütfen tekrar dene.'),
    };
  }

  return { ok: false, error: 'Profil kaydedilemedi (şema uyuşmazlığı).' };
}

export async function ensureUserProfileUpsert(params: {
  userId: string;
  nickname: string;
  displayName?: string;
  birthDate?: string;
  age?: number;
  gender?: Gender;
  profession?: string;
  category?: IntentId;
  statusNote?: string;
  avatarUrl?: string | null;
  avatarId?: string | null;
  photos?: string[];
  distanceBand?: DistanceBand;
  radarScope?: RadarScope;
  radiusMeters?: RadiusMeters;
  theme?: string;
  kvkkAcceptedAt?: string;
  onboardingCompleted?: boolean;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const supabaseUserId = toSupabaseUuid(params.userId);
    const cleanName = resolveProfileNickname(supabaseUserId, {
      formNickname: params.displayName ?? params.nickname,
    }).slice(0, MAX_PROFILE_DISPLAY_NAME_LENGTH);
    const cleanBio =
      sanitizeDisplayUnicode(params.statusNote ?? '').trim().slice(0, MAX_PROFILE_BIO_LENGTH) ||
      null;
    const cleanStatusNote =
      sanitizeDisplayUnicode(params.statusNote ?? '')
        .trim()
        .slice(0, MAX_PROFILE_STATUS_NOTE_LENGTH) || null;
    const cleanProfession =
      sanitizeDisplayUnicode(params.profession ?? '')
        .trim()
        .slice(0, MAX_PROFILE_PROFESSION_LENGTH) || null;
    const candidateBirthDate =
      typeof params.birthDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(params.birthDate.trim())
        ? params.birthDate.trim()
        : undefined;
    const birthDateAdultAge = candidateBirthDate
      ? computeAdultAgeFromBirthDate(candidateBirthDate)
      : undefined;
    const cleanBirthDate =
      typeof birthDateAdultAge === 'number' ? candidateBirthDate : undefined;
    const parsedAge =
      typeof birthDateAdultAge === 'number'
        ? birthDateAdultAge
        : typeof params.age === 'number' && params.age >= 18 && params.age <= 120
          ? Math.round(params.age)
          : undefined;

    const hasPhotoArgs =
      params.photos !== undefined ||
      params.avatarUrl !== undefined ||
      params.avatarId !== undefined;
    const cleanPhotos = hasPhotoArgs
      ? sanitizeProfilePhotoUrls(params.photos ?? [], params.avatarUrl ?? null)
      : undefined;
    const explicitPresetAvatar =
      findPresetAvatar(params.avatarId) ?? findPresetAvatar(params.avatarUrl);
    const presetAvatar =
      explicitPresetAvatar ??
      (hasPhotoArgs && (!cleanPhotos || cleanPhotos.length === 0)
        ? getDefaultAvatarForGender(params.gender)
        : null);
    const persistedAvatarUrl = hasPhotoArgs
      ? presetAvatar
        ? formatPresetAvatarValue(presetAvatar.id)
        : cleanPhotos?.[0] ?? null
      : undefined;
    const persistedAvatarId = hasPhotoArgs ? (presetAvatar ? presetAvatar.id : null) : undefined;

    return await executeProfileWrite('upsert', supabaseUserId, {
      id: supabaseUserId,
      display_name: cleanName,
      nickname: cleanName,
      full_name: cleanName,
      ...(parsedAge !== undefined ? { age: parsedAge } : {}),
      ...(cleanBirthDate ? { birth_date: cleanBirthDate } : {}),
      profession: cleanProfession,
      category: resolveNonEmptyCategory(params.category, 'coffee'),
      bio: cleanBio,
      status_note: cleanStatusNote,
      avatar_id: persistedAvatarId,
      avatar_url: persistedAvatarUrl,
      photos: cleanPhotos,
      gender: params.gender ?? null,
      ...(params.radarScope ? { radar_scope: normalizeRadarScope(params.radarScope) } : {}),
      ...(typeof params.onboardingCompleted === 'boolean'
        ? { onboarding_completed: params.onboardingCompleted }
        : {}),
      theme: params.theme,
      kvkk_accepted_at: params.kvkkAcceptedAt,
      updated_at: new Date().toISOString(),
    });
  } catch (err) {
    console.error('[Karşılaş Supabase] ensureUserProfileUpsert exception:', formatSafeErrorLog(err));
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Profil eşitlenemedi.',
    };
  }
}

export async function patchUserProfileFieldsInSupabase(params: {
  userId: string;
  nickname?: string | null;
  gender?: Gender | null;
  category?: IntentId;
  avatarId?: string | null;
  avatarUrl?: string | null;
  photos?: string[];
  distanceBand?: DistanceBand;
  radarScope?: RadarScope;
  radiusMeters?: RadiusMeters;
  theme?: string;
  onboardingCompleted?: boolean;
}): Promise<{ ok: boolean; error?: string }> {
  const supabaseUserId = toSupabaseUuid(params.userId);
  if (!supabaseUserId) {
    return { ok: false, error: 'Kullanıcı oturumu bulunamadı.' };
  }

  const payload: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };

  if (params.nickname !== undefined && params.nickname !== null && params.nickname.trim()) {
    const safeNickname = resolveProfileNickname(supabaseUserId, {
      formNickname: params.nickname,
    });
    payload.display_name = safeNickname;
    payload.nickname = safeNickname;
    payload.full_name = safeNickname;
  }
  if (params.gender !== undefined) payload.gender = params.gender;
  if (typeof params.category === 'string' && params.category.trim()) {
    payload.category = params.category.trim();
  }
  if (params.avatarId !== undefined) payload.avatar_id = params.avatarId;
  if (params.avatarUrl !== undefined) payload.avatar_url = params.avatarUrl;
  if (params.photos !== undefined) payload.photos = sanitizeProfilePhotoUrls(params.photos);
  if (params.radarScope !== undefined) payload.radar_scope = normalizeRadarScope(params.radarScope);
  if (params.theme !== undefined) {
    payload.theme = params.theme;
  }
  if (typeof params.onboardingCompleted === 'boolean') {
    payload.onboarding_completed = params.onboardingCompleted;
  }

  return executeProfileWrite('update', supabaseUserId, payload);
}

export async function updateRadarScopeInSupabase(
  userId: string,
  scope: RadarScope
): Promise<{ ok: boolean; error?: string }> {
  const supabaseUserId = toSupabaseUuid(userId);
  if (!supabaseUserId) return { ok: false, error: 'Kullanıcı oturumu bulunamadı.' };
  return executeProfileWrite('update', supabaseUserId, {
    radar_scope: normalizeRadarScope(scope),
    updated_at: new Date().toISOString(),
  });
}

export async function persistUserPhotosInSupabase(
  userId: string,
  rawPhotoUrls: string[],
  options?: { nickname?: string | null; activePresetAvatarId?: string | null }
): Promise<{ ok: boolean; avatarUrl: string | null; photos: string[]; error?: string }> {
  const cleanPhotos = sanitizeProfilePhotoUrls(rawPhotoUrls);
  const preset = findPresetAvatar(options?.activePresetAvatarId);
  const avatarUrl = preset ? formatPresetAvatarValue(preset.id) : cleanPhotos[0] ?? null;
  const supabaseUserId = toSupabaseUuid(userId);

  if (!supabaseUserId) {
    return { ok: false, avatarUrl, photos: cleanPhotos, error: 'Kullanıcı oturumu bulunamadı.' };
  }

  const safeNickname = resolveProfileNickname(supabaseUserId, {
    formNickname: options?.nickname,
  });

  const res = await executeProfileWrite('upsert', supabaseUserId, {
    id: supabaseUserId,
    nickname: safeNickname,
    avatar_id: preset ? preset.id : null,
    avatar_url: avatarUrl,
    photos: cleanPhotos,
    updated_at: new Date().toISOString(),
  });

  if (!res.ok) {
    console.error('persistUserPhotosInSupabase error:', res.error);
    return { ok: false, avatarUrl, photos: cleanPhotos, error: res.error };
  }

  saveLocalUserPhotoUrls(supabaseUserId, cleanPhotos);
  return { ok: true, avatarUrl, photos: cleanPhotos };
}

/**
 * Hardened V2 RPC: `set_radar_visibility({ p_visible })`
 * Indefinite On/Off toggle — stays ON until the user explicitly turns it OFF.
 */
export async function setRadarVisibilityRpc(params: {
  visible: boolean;
}): Promise<{ ok: boolean; error?: string; onboardingRequired?: boolean; rawResponse?: unknown }> {
  try {
    const { data, error } = await supabase.rpc('set_radar_visibility', {
      p_visible: params.visible,
    });

    if (error) {
      console.warn('[Karşılaş Supabase] set_radar_visibility RPC error:', error);
      return {
        ok: false,
        error: extractTurkishRpcError(error, 'Görünürlük durumu güncellenemedi.'),
        onboardingRequired: isOnboardingRequiredRpcError(error),
        rawResponse: error,
      };
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (row && typeof row === 'object') {
      const rec = row as { ok?: unknown; is_visible?: unknown; error?: unknown };
      if (rec.ok === false || (params.visible && rec.is_visible === false)) {
        console.warn('[Karşılaş Supabase] set_radar_visibility non-ok response:', row);
        return {
          ok: false,
          error: extractTurkishRpcError(rec.error, 'Görünürlük durumu güncellenemedi.'),
          onboardingRequired: isOnboardingRequiredRpcError(row),
          rawResponse: row,
        };
      }
    }

    return { ok: true };
  } catch (err) {
    console.warn('[Karşılaş Supabase] set_radar_visibility exception:', err);
    return {
      ok: false,
      error: extractTurkishRpcError(err, 'Görünürlük durumu güncellenemedi.'),
      onboardingRequired: isOnboardingRequiredRpcError(err),
      rawResponse: err,
    };
  }
}

/**
 * Hardened V2 RPC: `update_user_location({ p_lat, p_lng })`
 * Only updates coordinates server-side when radar visibility is ON.
 * Silently treats `{ ok: true, throttled: true }` (15s server window) as success.
 * Detects `in_blind_zone` from backend response and never re-enables radar if closed.
 */
export async function updateUserLocationRpc(params: {
  lat: number;
  lng: number;
}): Promise<{
  ok: boolean;
  throttled?: boolean;
  radarClosed?: boolean;
  inBlindZone?: boolean;
  error?: string;
}> {
  if (!isValidLatLng(params.lat, params.lng)) {
    return { ok: false, error: 'Geçersiz konum koordinatları.' };
  }

  try {
    const { data, error } = await supabase.rpc('update_user_location', {
      p_lat: params.lat,
      p_lng: params.lng,
    });

    if (error) {
      const closed = isRadarClosedError(error.message);
      const inBlindZone = isBlindZoneError(error.message);
      if (!closed && !inBlindZone) {
        console.error('[Karşılaş Supabase] update_user_location RPC error:', error.message);
      }
      return {
        ok: false,
        radarClosed: closed,
        inBlindZone,
        error: extractTurkishRpcError(error, 'Konum güncellenemedi.'),
      };
    }

    const row = Array.isArray(data) ? data[0] : data;
    const inBlindZone = Boolean(
      row && typeof row === 'object' && (row as { in_blind_zone?: unknown }).in_blind_zone === true
    );
    const throttled = isLocationRpcThrottled(data);
    return { ok: true, throttled, inBlindZone };
  } catch (err) {
    const msg = extractTurkishRpcError(err, 'Konum güncellenemedi.');
    return {
      ok: false,
      radarClosed: isRadarClosedError(msg),
      inBlindZone: isBlindZoneError(msg),
      error: msg,
    };
  }
}

export async function upsertRadarLocationRpc(params: {
  lat: number;
  lng: number;
  district?: string | null;
}): Promise<{ ok: boolean; inBlindZone?: boolean; error?: string }> {
  if (!isValidLatLng(params.lat, params.lng)) {
    return { ok: false, error: 'Geçersiz konum koordinatları.' };
  }
  try {
    const { data, error } = await supabase.rpc('upsert_radar_location', {
      p_lat: params.lat,
      p_lng: params.lng,
      ...(params.district ? { p_district: params.district } : {}),
    });
    if (error) {
      return {
        ok: false,
        inBlindZone: isBlindZoneError(error.message),
        error: extractTurkishRpcError(error, 'Konum güncellenemedi.'),
      };
    }
    const row = Array.isArray(data) ? data[0] : data;
    const inBlindZone = Boolean(
      row && typeof row === 'object' && (row as { in_blind_zone?: unknown }).in_blind_zone === true
    );
    return { ok: true, inBlindZone };
  } catch (err) {
    return {
      ok: false,
      error: extractTurkishRpcError(err, 'Konum güncellenemedi.'),
    };
  }
}

/**
 * Persists the signed-in user's own `{ city, district, neighborhood, country_code }`
 * to `public.profiles` (own row only) and invokes `update_my_city_district(p_city, p_district)`
 * so both RPC-protected columns and 3-level geographic fields stay in sync without blocking.
 */
export async function updateMyCityDistrictRpc(params: {
  userId?: string | null;
  city?: string | null;
  district?: string | null;
  neighborhood?: string | null;
  countryCode?: string | null;
}): Promise<{ ok: boolean; error?: string }> {
  const cleanCity = typeof params.city === 'string' && params.city.trim() ? params.city.trim() : null;
  const cleanDistrict =
    typeof params.district === 'string' && params.district.trim() ? params.district.trim() : null;
  const cleanNeighborhood =
    typeof params.neighborhood === 'string' && params.neighborhood.trim()
      ? params.neighborhood.trim()
      : null;
  const cleanCountryCode =
    typeof params.countryCode === 'string' && /^[A-Za-z]{2}$/.test(params.countryCode.trim())
      ? params.countryCode.trim().toUpperCase()
      : null;

  let anySucceeded = false;
  let lastError: string | undefined;

  // 1. Invoke hardened `update_my_city_district` RPC for trigger-protected city/district columns
  if (cleanCity !== null || cleanDistrict !== null) {
    try {
      const { error } = await supabase.rpc('update_my_city_district', {
        p_city: cleanCity,
        p_district: cleanDistrict,
      });
      if (!error) {
        anySucceeded = true;
      } else {
        lastError = extractTurkishRpcError(error, 'Şehir bilgisi kaydedilemedi.');
      }
    } catch (err) {
      lastError = extractTurkishRpcError(err, 'Şehir bilgisi kaydedilemedi.');
    }
  }

  // 2. Persist non-protected supplementary fields (`neighborhood`, `country_code`) via whitelisted profile update
  if (cleanNeighborhood !== null || cleanCountryCode !== null) {
    try {
      let uid = toSupabaseUuid(params.userId ?? '');
      if (!uid) {
        const { data: userData } = await supabase.auth.getUser();
        uid = toSupabaseUuid(userData?.user?.id ?? '');
      }

      if (uid) {
        const extraRes = await executeProfileWrite('update', uid, {
          neighborhood: cleanNeighborhood,
          country_code: cleanCountryCode,
        });
        if (extraRes.ok) {
          anySucceeded = true;
        } else if (extraRes.error && !lastError) {
          lastError = extraRes.error;
        }
      }
    } catch (err) {
      if (!lastError) {
        lastError = extractTurkishRpcError(err, 'Şehir bilgisi kaydedilemedi.');
      }
    }
  }

  if (anySucceeded) {
    return { ok: true };
  }
  return {
    ok: false,
    error: lastError ?? 'Şehir bilgisi kaydedilemedi.',
  };
}

/**
 * Invokes `update_my_radar_place(p_city, p_district, p_neighborhood, p_venue_name)`
 * to persist the user's tiered location metadata (with `p_venue_name` strictly limited to
 * sanitized public venues or `null`). Wrapped in try/catch so errors never block Radar loading.
 */
export async function updateMyRadarPlaceRpc(params: {
  city?: string | null;
  district?: string | null;
  neighborhood?: string | null;
  venueName?: string | null;
}): Promise<{ ok: boolean; error?: string }> {
  const p_city = typeof params.city === 'string' && params.city.trim() ? params.city.trim() : null;
  const p_district =
    typeof params.district === 'string' && params.district.trim() ? params.district.trim() : null;
  const p_neighborhood =
    typeof params.neighborhood === 'string' && params.neighborhood.trim()
      ? params.neighborhood.trim()
      : null;
  const p_venue_name =
    typeof params.venueName === 'string' && sanitizeDisplayUnicode(params.venueName).trim()
      ? sanitizeDisplayUnicode(params.venueName).trim()
      : null;

  try {
    const { error } = await supabase.rpc('update_my_radar_place', {
      p_city,
      p_district,
      p_neighborhood,
      p_venue_name,
    });
    if (error) {
      return {
        ok: false,
        error: extractTurkishRpcError(error, 'Konum etiketi güncellenemedi.'),
      };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: extractTurkishRpcError(err, 'Konum etiketi güncellenemedi.'),
    };
  }
}

/**
 * Updates `profiles.show_in_nationwide` for the authenticated user.
 */
export async function updateShowInNationwideInSupabase(
  userId: string,
  showInNationwide: boolean
): Promise<{ ok: boolean; error?: string }> {
  const supabaseUserId = toSupabaseUuid(userId);
  if (!supabaseUserId) {
    return { ok: false, error: 'Kullanıcı oturumu doğrulanamadı.' };
  }
  try {
    const res = await executeProfileWrite('update', supabaseUserId, {
      show_in_nationwide: showInNationwide,
    });

    if (!res.ok) {
      return {
        ok: false,
        error: extractTurkishRpcError(
          res.error,
          'Görünürlük ayarı kaydedilemedi. Lütfen tekrar dene.'
        ),
      };
    }
    return { ok: true };
  } catch (err) {
    console.error('[Karşılaş Supabase] updateShowInNationwide exception:', formatSafeErrorLog(err));
    return {
      ok: false,
      error: extractTurkishRpcError(err, 'Bağlantı hatası oluştu. Lütfen tekrar dene.'),
    };
  }
}

/**
 * Pure parser for `check_my_account_status` RPC payload.
 */
export function parseAccountStatusRpcResult(raw: unknown): AccountStatusResult | null {
  const row = (Array.isArray(raw) ? raw[0] : raw) as Record<string, unknown> | null | undefined;
  if (!row || typeof row !== 'object') return null;

  const validStates: AccountGateState[] = [
    'UNAUTHENTICATED',
    'NOT_REGISTERED',
    'FROZEN',
    'ONBOARDING_REQUIRED',
    'ACTIVE',
  ];
  const rawState = typeof row.account_state === 'string' ? row.account_state.trim().toUpperCase() : '';
  const isFrozen = Boolean(row.is_frozen);
  const authenticated = row.authenticated !== false;
  const hasProfile = Boolean(row.has_profile);
  const onboardingCompleted = Boolean(row.onboarding_completed);

  const account_state: AccountGateState = validStates.includes(rawState as AccountGateState)
    ? (rawState as AccountGateState)
    : !authenticated
      ? 'UNAUTHENTICATED'
      : isFrozen
        ? 'FROZEN'
        : !hasProfile
          ? 'NOT_REGISTERED'
          : !onboardingCompleted
            ? 'ONBOARDING_REQUIRED'
            : 'ACTIVE';

  const providers = Array.isArray(row.providers)
    ? row.providers.filter((p): p is string => typeof p === 'string')
    : [];

  return {
    authenticated,
    account_state,
    has_profile: hasProfile,
    onboarding_completed: onboardingCompleted,
    is_frozen: isFrozen || account_state === 'FROZEN',
    radar_scope: normalizeRadarScope(row.radar_scope),
    has_kvkk: Boolean(row.has_kvkk),
    has_password: Boolean(row.has_password),
    providers,
  };
}

/**
 * Checks authoritative account state on boot / session restore via `check_my_account_status`.
 */
export async function checkMyAccountStatusRpc(): Promise<AccountStatusResult | null> {
  try {
    const { data, error } = await supabase.rpc('check_my_account_status');
    if (error) {
      console.error('[Karşılaş Supabase] check_my_account_status RPC error:', error.message);
      return null;
    }
    return parseAccountStatusRpcResult(data);
  } catch (err) {
    console.error('[Karşılaş Supabase] check_my_account_status exception:', formatSafeErrorLog(err));
    return null;
  }
}

/**
 * Single-roundtrip bootstrap RPC (`get_app_bootstrap()`) for fast cold start and >2-min resume.
 * Wrapped in try/catch + timeout; syncs server clock offset on success and returns `null`
 * on any failure/unexpected shape so callers seamlessly fall back to legacy startup queries.
 */
export async function fetchAppBootstrapRpc(
  timeoutMs: number = NETWORK_REQUEST_TIMEOUT_MS
): Promise<AppBootstrapData | null> {
  if (!isSupabaseConfigured) return null;
  try {
    const res = await withTimeout(
      Promise.resolve(supabase.rpc('get_app_bootstrap')),
      timeoutMs,
      'get_app_bootstrap'
    );
    if (res.error) {
      console.error('[Karşılaş Supabase] get_app_bootstrap RPC error:', res.error.message);
      return null;
    }
    const parsed = parseAppBootstrapPayload(res.data);
    if (!parsed) {
      return null;
    }
    syncServerClock(parsed.server_time);
    return parsed;
  } catch (err) {
    console.error('[Karşılaş Supabase] get_app_bootstrap exception:', formatSafeErrorLog(err));
    return null;
  }
}

/**
 * Records the signed-in user's KVKK notice & explicit consent timestamps
 * via `public.record_user_consents(p_kvkk_version)`.
 */
export async function recordUserConsentsRpc(
  kvkkVersion: string = CURRENT_KVKK_VERSION
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured) {
    return { ok: false, error: 'Supabase bağlantısı yapılandırılmamış.' };
  }
  const cleanVersion = kvkkVersion.trim() || CURRENT_KVKK_VERSION;
  try {
    const { error } = await supabase.rpc('record_user_consents', {
      p_kvkk_version: cleanVersion,
    });
    if (error) {
      console.error('[Karşılaş Supabase] record_user_consents RPC error:', error.message);
      return {
        ok: false,
        error: extractTurkishRpcError(error, 'Yasal onaylar kaydedilemedi. Lütfen tekrar dene.'),
      };
    }
    return { ok: true };
  } catch (err) {
    console.error('[Karşılaş Supabase] record_user_consents exception:', formatSafeErrorLog(err));
    return {
      ok: false,
      error: extractTurkishRpcError(err, 'Yasal onaylar kaydedilemedi. Lütfen tekrar dene.'),
    };
  }
}

/**
 * Freezes or unfreezes the signed-in account via `set_account_frozen(p_frozen)`.
 */
export async function setAccountFrozenRpc(
  frozen: boolean
): Promise<{ ok: boolean; error?: string }> {
  try {
    const { error } = await supabase.rpc('set_account_frozen', {
      p_frozen: frozen,
    });
    if (error) {
      return {
        ok: false,
        error: extractTurkishRpcError(
          error,
          frozen ? 'Hesap dondurulamadı. Lütfen tekrar dene.' : 'Hesap aktifleştirilemedi. Lütfen tekrar dene.'
        ),
      };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: extractTurkishRpcError(
        err,
        frozen ? 'Hesap dondurulamadı. Lütfen tekrar dene.' : 'Hesap aktifleştirilemedi. Lütfen tekrar dene.'
      ),
    };
  }
}

/**
 * Loads ONLY the signed-in user's own `public.profiles` row (strict RLS compliant).
 */
export async function fetchUserProfileFromSupabase(
  userId: string
): Promise<SupabaseProfileRow | null> {
  const supabaseUserId = toSupabaseUuid(userId);
  if (!supabaseUserId) return null;
  try {
    const { rows, error } = await selectRowsWithMissingColumnFallback<SupabaseProfileRow>(
      'profiles',
      [...OWN_PROFILE_SELECT_COLUMNS],
      (cols) => supabase.from('profiles').select(cols).eq('id', supabaseUserId).limit(1)
    );

    if (error) {
      console.error('[Karşılaş Supabase] fetchUserProfileFromSupabase error:', error.message);
      return null;
    }
    if (!rows || rows.length === 0) return null;
    return rows[0];
  } catch (err) {
    console.error('[Karşılaş Supabase] fetchUserProfileFromSupabase exception:', formatSafeErrorLog(err));
    return null;
  }
}

/**
 * Hardened V2 RPC: `get_public_profiles({ p_user_ids })`
 * The ONLY way other users' public profile info is read on the client.
 */
export async function fetchPublicProfilesRpc(
  userIds: string[]
): Promise<Map<string, RawSupabaseProfileRow>> {
  const map = new Map<string, RawSupabaseProfileRow>();
  const cleanIds = Array.from(
    new Set(userIds.map((id) => toSupabaseUuid(id)).filter((id) => id.length > 0))
  );
  if (cleanIds.length === 0) return map;

  try {
    const { data, error } = await supabase.rpc('get_public_profiles', {
      p_user_ids: cleanIds,
    });

    if (error) {
      console.error('[Karşılaş Supabase] get_public_profiles RPC error:', error.message);
      return map;
    }

    const rows = parsePublicProfilesRpcRows<RawSupabaseProfileRow>(data);
    for (const row of rows) {
      map.set(row.id, row);
    }
  } catch (err) {
    console.error('[Karşılaş Supabase] get_public_profiles exception:', formatSafeErrorLog(err));
  }

  return map;
}

export function loadLocalUserPhotoUrls(userId: string): string[] {
  try {
    if (typeof window === 'undefined' || !userId) return [];
    const raw = window.localStorage.getItem(`karsilas_user_photos_${userId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .slice(0, 3);
  } catch {
    return [];
  }
}

export function saveLocalUserPhotoUrls(userId: string, photoUrls: string[]): void {
  try {
    if (typeof window === 'undefined' || !userId) return;
    const clean = photoUrls.filter(Boolean).slice(0, 3);
    window.localStorage.setItem(`karsilas_user_photos_${userId}`, JSON.stringify(clean));
  } catch {
    // ignore storage quota errors
  }
}

export function clearLocalUserPhotoUrls(userId?: string | null): void {
  try {
    if (typeof window === 'undefined') return;
    const raw = typeof userId === 'string' ? userId.trim() : '';
    if (!raw) {
      const keysToRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const key = window.localStorage.key(i);
        if (key && key.startsWith('karsilas_user_photos_')) {
          keysToRemove.push(key);
        }
      }
      for (const key of keysToRemove) {
        window.localStorage.removeItem(key);
      }
      return;
    }
    window.localStorage.removeItem(`karsilas_user_photos_${raw}`);
    const normalized = toSupabaseUuid(raw);
    if (normalized && normalized !== raw) {
      window.localStorage.removeItem(`karsilas_user_photos_${normalized}`);
    }
  } catch {
    // ignore storage errors
  }
}

async function cleanupRemovedOwnedProfilePhotos(
  supabaseUserId: string,
  previousUrls: readonly (string | null | undefined)[],
  nextUrls: readonly (string | null | undefined)[]
): Promise<void> {
  const removed = extractRemovedOwnedStoragePaths({
    userId: supabaseUserId,
    previousUrls,
    nextUrls,
  });

  const buckets = ['avatars', 'profile-photos'] as const;
  for (const bucket of buckets) {
    const paths = removed[bucket];
    if (paths.length === 0) continue;
    try {
      const { error } = await supabase.storage.from(bucket).remove(paths);
      if (error) {
        console.warn(
          `[Karşılaş Supabase] Best-effort removed photo cleanup failed for "${bucket}":`,
          error.message
        );
      }
    } catch (err) {
      console.warn(
        `[Karşılaş Supabase] Best-effort removed photo cleanup exception for "${bucket}":`,
        err
      );
    }
  }
}

export async function updateUserProfileInSupabase(
  user: CurrentUserProfile,
  _distanceBand: DistanceBand,
  options?: {
    allowInitialBirthDate?: boolean;
    previousPhotoUrls?: readonly (string | null | undefined)[];
  }
): Promise<{ ok: boolean; error?: string }> {
  const supabaseUserId = toSupabaseUuid(user.id || '');
  if (!supabaseUserId) {
    return { ok: false, error: 'Kullanıcı oturumu bulunamadı.' };
  }

  const resolvedPhotosArray = sanitizeProfilePhotoUrls(user.photos.map((p) => p.src));
  const selectedPreset =
    findPresetAvatar(user.selectedAvatarId) ??
    (resolvedPhotosArray.length === 0
      ? (findPresetAvatar(user.photos[0]?.src) ?? getDefaultAvatarForGender(user.gender))
      : null);
  const resolvedPrimaryPhoto = selectedPreset
    ? formatPresetAvatarValue(selectedPreset.id)
    : resolvedPhotosArray[0] ?? null;
  const resolvedAvatarId = selectedPreset ? selectedPreset.id : null;
  const allowInitialBirthDate = options?.allowInitialBirthDate === true;
  const candidateBirthDate =
    allowInitialBirthDate &&
    typeof user.birthDate === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(user.birthDate.trim())
      ? user.birthDate.trim()
      : undefined;
  const birthDateAdultAge = candidateBirthDate
    ? computeAdultAgeFromBirthDate(candidateBirthDate)
    : undefined;
  const safeInitialBirthDate =
    typeof birthDateAdultAge === 'number' ? candidateBirthDate : undefined;

  const parsedAge =
    typeof birthDateAdultAge === 'number'
      ? birthDateAdultAge
      : typeof user.age === 'number' && user.age >= 18 && user.age <= 120
        ? Math.round(user.age)
        : (computeAdultAgeFromBirthDate(user.birthDate) ?? null);
  const cleanBio =
    sanitizeDisplayUnicode(user.liveNote ?? '').trim().slice(0, MAX_PROFILE_BIO_LENGTH) || null;
  const cleanStatusNote =
    sanitizeDisplayUnicode(user.liveNote ?? '')
      .trim()
      .slice(0, MAX_PROFILE_STATUS_NOTE_LENGTH) || null;
  const cleanProfession =
    sanitizeDisplayUnicode(user.occupation ?? '')
      .trim()
      .slice(0, MAX_PROFILE_PROFESSION_LENGTH) || null;
  const safeNickname = resolveProfileNickname(supabaseUserId, {
    formNickname: user.firstName,
  }).slice(0, MAX_PROFILE_DISPLAY_NAME_LENGTH);

  // Never send protected columns (is_premium, premium_expires_at, city, district);
  // only send `birth_date` on first-time fill (NULL -> valid 18+ YYYY-MM-DD) for guard_profile_integrity compatibility.
  const dbRes = await executeProfileWrite(
    'update',
    supabaseUserId,
    {
      display_name: safeNickname,
      nickname: safeNickname,
      full_name: safeNickname,
      age: parsedAge,
      ...(safeInitialBirthDate ? { birth_date: safeInitialBirthDate } : {}),
      profession: cleanProfession,
      category: resolveNonEmptyCategory(user.intent, 'coffee'),
      bio: cleanBio,
      status_note: cleanStatusNote,
      avatar_id: resolvedAvatarId,
      avatar_url: resolvedPrimaryPhoto,
      photos: resolvedPhotosArray,
      gender: user.gender ?? null,
      updated_at: new Date().toISOString(),
    },
    { allowInitialBirthDate: Boolean(safeInitialBirthDate) }
  );

  if (!dbRes.ok) {
    console.error('[Karşılaş Supabase] updateUserProfileInSupabase failed:', dbRes.error);
    return {
      ok: false,
      error: extractTurkishRpcError(dbRes.error, 'Profil kaydedilemedi. Lütfen tekrar dene.'),
    };
  }

  saveLocalUserPhotoUrls(supabaseUserId, resolvedPhotosArray);

  if (options?.previousPhotoUrls && options.previousPhotoUrls.length > 0) {
    const nextStorageUrls: (string | null)[] = [...resolvedPhotosArray, resolvedPrimaryPhoto];
    void cleanupRemovedOwnedProfilePhotos(
      supabaseUserId,
      options.previousPhotoUrls,
      nextStorageUrls
    );
  }

  try {
    const { data: sessionData } = await supabase.auth.getSession();
    if (sessionData.session) {
      await supabase.auth.updateUser({
        data: {
          full_name: safeNickname,
          gender: user.gender ?? null,
          ...(safeInitialBirthDate ? { birth_date: safeInitialBirthDate } : {}),
          profession: cleanProfession,
          avatar_url: resolvedPrimaryPhoto,
          photo_urls: resolvedPhotosArray,
        },
      });
    }
  } catch {
    // non-fatal auth metadata mirror
  }

  return { ok: true };
}

/**
 * Resizes and compresses a selected image file on an offscreen <canvas>
 * (max 900px dimension, quality 0.78, WebP with automatic JPEG fallback).
 */
export async function compressImageFileToJpeg(file: File): Promise<{
  blob: Blob;
  dataUrl: string;
  mimeType: string;
  extension: 'webp' | 'jpg';
}> {
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Görsel okunamadı.'));
    };
    reader.onerror = () => reject(new Error('Görsel okunamadı.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Görsel işlenemedi.'));
    el.src = rawDataUrl;
  });

  const maxDim = 1280;
  const scale = Math.min(1, maxDim / Math.max(img.width || maxDim, img.height || maxDim));
  const width = Math.max(1, Math.round((img.width || maxDim) * scale));
  const height = Math.max(1, Math.round((img.height || maxDim) * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Görsel tuvali başlatılamadı.');
  }
  ctx.drawImage(img, 0, 0, width, height);

  const quality = 0.8;
  const webpDataUrl = canvas.toDataURL('image/webp', quality);
  const supportsWebp = webpDataUrl.startsWith('data:image/webp');
  const mimeType = supportsWebp ? 'image/webp' : 'image/jpeg';
  const extension: 'webp' | 'jpg' = supportsWebp ? 'webp' : 'jpg';
  const compressedDataUrl = supportsWebp ? webpDataUrl : canvas.toDataURL('image/jpeg', quality);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => {
        if (result) resolve(result);
        else reject(new Error('Görsel sıkıştırılamadı.'));
      },
      mimeType,
      quality
    );
  });

  return { blob, dataUrl: compressedDataUrl, mimeType, extension };
}

async function blobToRawBase64(blob: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        reject(new Error('Görsel okunamadı.'));
        return;
      }
      const commaIdx = reader.result.indexOf(',');
      resolve(commaIdx >= 0 ? reader.result.slice(commaIdx + 1) : reader.result);
    };
    reader.onerror = () => reject(new Error('Görsel okunamadı.'));
    reader.readAsDataURL(blob);
  });
}

function normalizeUploadMime(rawMime: string): 'image/jpeg' | 'image/png' | 'image/webp' {
  const lower = rawMime.trim().toLowerCase();
  if (lower === 'image/png') return 'image/png';
  if (lower === 'image/webp') return 'image/webp';
  return 'image/jpeg';
}

/**
 * Uploads an EXIF-stripped compressed image Blob strictly through the server-side
 * Gemini Vision moderation endpoint (`POST /api/media/upload`) with the caller's JWT.
 */
export async function uploadModeratedPhotoViaApi(
  blob: Blob,
  bucket: 'avatars' | 'profile-photos' = 'avatars'
): Promise<{ ok: boolean; publicUrl?: string; path?: string; error?: string }> {
  if (!blob || blob.size === 0) {
    return { ok: false, error: 'Geçersiz fotoğraf dosyası.' };
  }
  if (blob.size > MAX_PROFILE_PHOTO_BYTES) {
    return { ok: false, error: 'Fotoğraf boyutu en fazla 5 MB olabilir.' };
  }

  try {
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    const accessToken = sessionData?.session?.access_token;
    if (sessionError || !accessToken) {
      return { ok: false, error: 'Fotoğraf yüklemek için oturum açık olmalıdır.' };
    }

    const fileBase64 = await blobToRawBase64(blob);
    const mimeType = normalizeUploadMime(blob.type || 'image/jpeg');

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 15_000) : null;
    let response: Response;
    try {
      response = await fetch('/api/media/upload', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          bucket,
          fileBase64,
          mimeType,
        }),
        signal: controller?.signal,
      });
    } finally {
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
      }
    }

    const payload = (await response.json().catch(() => ({}))) as {
      publicUrl?: string;
      path?: string;
      error?: string;
    };

    if (!response.ok || !payload.publicUrl) {
      return {
        ok: false,
        error:
          payload.error ||
          (response.status === 422
            ? 'Uygunsuz veya sakıncalı fotoğraf yüklenemez.'
            : 'Fotoğraf depolama alanına yüklenemedi. Lütfen tekrar dene.'),
      };
    }

    const publicUrl = resolveAvatarUrl(payload.publicUrl) ?? payload.publicUrl;
    return { ok: true, publicUrl, path: payload.path };
  } catch (err) {
    console.error('uploadModeratedPhotoViaApi exception:', formatSafeErrorLog(err));
    return {
      ok: false,
      error: 'Fotoğraf yüklenirken bağlantı hatası oluştu. Lütfen tekrar dene.',
    };
  }
}

export async function uploadProfileAvatarToSupabase(
  userId: string,
  file: File,
  _useSupabaseStorage = true
): Promise<{ ok: boolean; publicUrl?: string; error?: string }> {
  const supabaseUserId = toSupabaseUuid(userId);
  if (!supabaseUserId) {
    return { ok: false, error: 'Fotoğraf yüklemek için oturum açık olmalıdır.' };
  }

  const validation = validateProfilePhotoFile(file);
  if (!validation.valid) {
    return { ok: false, error: validation.error };
  }

  try {
    const { blob } = await compressImageFileToJpeg(file);
    return await uploadModeratedPhotoViaApi(blob, 'avatars');
  } catch (err) {
    console.error('uploadProfileAvatarToSupabase exception:', formatSafeErrorLog(err));
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Fotoğraf yüklenemedi.',
    };
  }
}

export async function uploadCompressedPhotoBlobWithResult(
  userId: string,
  blob: Blob,
  bucket: 'avatars' | 'profile-photos' = 'avatars'
): Promise<{ ok: boolean; publicUrl?: string; error?: string }> {
  const supabaseUserId = toSupabaseUuid(userId);
  if (!supabaseUserId) {
    return { ok: false, error: 'Fotoğraf yüklemek için oturum açık olmalıdır.' };
  }
  return uploadModeratedPhotoViaApi(blob, bucket);
}

export async function uploadCompressedPhotoBlobToSupabase(
  userId: string,
  blob: Blob,
  _fallbackDataUrl: string,
  _slotIndex = 0
): Promise<string | null> {
  const result = await uploadCompressedPhotoBlobWithResult(userId, blob, 'avatars');
  return result.ok && result.publicUrl ? result.publicUrl : null;
}

export async function clearMyLocationInSupabase(_userId?: string): Promise<void> {
  await setRadarVisibilityRpc({ visible: false });
}

/**
 * Hardened RPC-only Radar Discovery:
 * `get_nearby_radar_profiles({ p_lat, p_lng, p_radius_meters, p_category, p_scope })`
 * where `p_scope` is `'near_500m' | 'near_5km' | 'turkey'`.
 */
export async function fetchNearbyUsersViaRpc(params: {
  currentUserId: string;
  band?: DistanceBand;
  scope?: RadarScope;
  lat?: number | null;
  lng?: number | null;
  category?: IntentFilter;
}): Promise<{
  profiles: NearbyProfileRecord[];
  radarClosed?: boolean;
  inBlindZone?: boolean;
  error?: string;
}> {
  const supabaseUserId = toSupabaseUuid(params.currentUserId || '');
  if (!supabaseUserId) {
    return { profiles: [] };
  }

  const safeScope = normalizeRadarScope(params.scope ?? 'turkey');
  const safeBand = normalizeDistanceBand(params.band ?? (safeScope === 'near_500m' ? 'nearby' : 'area'));
  const radiusMeters = radarScopeToRadiusMeters(safeScope);
  const pCategory = params.category && params.category !== 'all' ? params.category : null;
  const hasValidCoords = isValidLatLng(params.lat, params.lng);
  const pLat = hasValidCoords ? (params.lat as number) : null;
  const pLng = hasValidCoords ? (params.lng as number) : null;

  try {
    const { data, error } = await supabase.rpc('get_nearby_radar_profiles', {
      p_lat: pLat,
      p_lng: pLng,
      p_radius_meters: radiusMeters,
      p_category: pCategory,
      p_scope: safeScope,
    });

    if (error) {
      const closed = isRadarClosedError(error.message);
      const inBlindZone = isBlindZoneError(error.message);
      if (!closed && !inBlindZone) {
        console.error('[Karşılaş Supabase] get_nearby_radar_profiles RPC error:', error.message);
      }
      return {
        profiles: [],
        radarClosed: safeScope === 'turkey' ? false : closed,
        inBlindZone: safeScope === 'turkey' ? false : inBlindZone,
        error: extractTurkishRpcError(error, 'Yakındaki kullanıcılar alınamadı.'),
      };
    }

    const enrichAndMapRows = async (rows: ReturnType<typeof parseNearbyProfilesRpcData>) => {
      if (rows.length === 0) return [];
      const idsToEnrich = collectRadarProfileIdsNeedingEnrichment(rows, supabaseUserId);
      const profileById =
        idsToEnrich.length > 0
          ? await fetchPublicProfilesRpc(idsToEnrich).catch(
              () => new Map<string, RawSupabaseProfileRow>()
            )
          : undefined;
      return mapNearbyUsersRpcRows(rows, {
        currentUserId: supabaseUserId,
        requestedBand: safeBand,
        requestedScope: safeScope,
        profileById,
      });
    };

    // Handle object wrapper `{ in_blind_zone: true, profiles: [...] }` if returned
    if (data && !Array.isArray(data) && typeof data === 'object') {
      const record = data as { in_blind_zone?: unknown; profiles?: unknown; rows?: unknown };
      if (safeScope !== 'turkey' && record.in_blind_zone === true) {
        return { profiles: [], inBlindZone: true };
      }
      const nestedRows = parseNearbyProfilesRpcData(record.profiles ?? record.rows ?? []);
      return {
        profiles: await enrichAndMapRows(nestedRows),
      };
    }

    const rpcRows = parseNearbyProfilesRpcData(data);
    if (safeScope !== 'turkey' && rpcRows.some((r) => r.in_blind_zone === true)) {
      return { profiles: [], inBlindZone: true };
    }
    if (rpcRows.length === 0) {
      return { profiles: [] };
    }

    return {
      profiles: await enrichAndMapRows(rpcRows),
    };
  } catch (err) {
    const msg = extractTurkishRpcError(err, 'Yakındaki kullanıcılar alınamadı.');
    return {
      profiles: [],
      radarClosed: isRadarClosedError(msg),
      inBlindZone: isBlindZoneError(msg),
      error: msg,
    };
  }
}

export async function fetchNearbyActiveUsersCountRpc(params: {
  currentUserId?: string;
  band?: DistanceBand;
  scope?: RadarScope;
  lat?: number | null;
  lng?: number | null;
  category?: IntentFilter;
  blockedIds?: string[];
}): Promise<{ count: number | null; radarClosed?: boolean; inBlindZone?: boolean }> {
  const supabaseUserId = toSupabaseUuid(params.currentUserId || '');
  if (!supabaseUserId) {
    return { count: 0 };
  }

  const res = await fetchNearbyUsersViaRpc({
    currentUserId: supabaseUserId,
    band: params.band,
    scope: params.scope,
    lat: params.lat,
    lng: params.lng,
    category: params.category,
  });

  if (res.inBlindZone) {
    return { count: 0, inBlindZone: true };
  }
  if (res.radarClosed || res.error) {
    return { count: null, radarClosed: res.radarClosed };
  }

  if (!params.blockedIds || params.blockedIds.length === 0) {
    return { count: res.profiles.length };
  }

  const blockedSet = new Set(params.blockedIds.map((id) => toSupabaseUuid(id)));
  return { count: res.profiles.filter((p) => !blockedSet.has(toSupabaseUuid(p.id))).length };
}

/**
 * Permanently skips a profile in `public.radar_skips` (and legacy `swipe_user` pass).
 */
export async function skipRadarProfileInSupabase(params: {
  currentUserId?: string;
  targetId: string;
}): Promise<{ ok: boolean; error?: string }> {
  const targetUuid = toSupabaseUuid(params.targetId);
  const currentUuid = toSupabaseUuid(params.currentUserId || '');
  if (!targetUuid || !currentUuid || isSelfInteraction(currentUuid, targetUuid)) {
    return { ok: false, error: 'Geçersiz profil bilgisi.' };
  }

  let skipTableOk = false;
  let skipTableError: unknown = null;
  try {
    const { error } = await supabase.from('radar_skips').upsert(
      {
        user_id: currentUuid,
        skipped_user_id: targetUuid,
      },
      { onConflict: 'user_id,skipped_user_id' }
    );
    if (!error) {
      skipTableOk = true;
    } else {
      skipTableError = error;
    }
  } catch (err) {
    skipTableError = err;
  }

  let swipeOk = false;
  let swipeError: string | undefined;
  try {
    const swipeRes = await swipeUserRpc({
      currentUserId: currentUuid,
      targetId: targetUuid,
      action: 'pass',
    });
    swipeOk = swipeRes.ok;
    if (!swipeRes.ok) {
      swipeError = swipeRes.error;
    }
  } catch (err) {
    swipeError = extractTurkishRpcError(err, 'Profil geçilemedi. Lütfen tekrar dene.');
  }

  if (!skipTableOk && !swipeOk) {
    return {
      ok: false,
      error:
        swipeError ??
        extractTurkishRpcError(skipTableError, 'Profil geçilemedi. Bağlantını kontrol edip tekrar dene.'),
    };
  }

  return { ok: true };
}

export async function swipeUserRpc(params: {
  currentUserId?: string;
  targetId: string;
  action: 'like' | 'pass';
}): Promise<{
  ok: boolean;
  matched: boolean;
  matchId?: string;
  limitReached?: boolean;
  rejectedByTarget?: boolean;
  error?: string;
}> {
  const targetUuid = toSupabaseUuid(params.targetId);
  if (!targetUuid) {
    return { ok: false, matched: false, error: 'Hedef kullanıcı bulunamadı.' };
  }
  if (isSelfInteraction(params.currentUserId, targetUuid)) {
    return { ok: false, matched: false, error: SELF_INTERACTION_ERROR_MESSAGE };
  }

  const lockKey = `swipe_user:${targetUuid}:${params.action}`;
  if (!serviceRpcLock.acquire(lockKey)) {
    return { ok: false, matched: false, error: IN_FLIGHT_DUPLICATE_ERROR };
  }

  try {
    const { data, error } = await supabase.rpc('swipe_user', {
      p_target_id: targetUuid,
      p_action: params.action,
    });

    if (error) {
      if (isMeetupRequestRejectedErrorText(error)) {
        return {
          ok: false,
          matched: false,
          rejectedByTarget: true,
          error: resolveMeetupRequestRejectedMessage(error.message),
        };
      }
      return {
        ok: false,
        matched: false,
        error: extractTurkishRpcError(error, 'İşlem tamamlanamadı. Lütfen tekrar dene.'),
      };
    }

    const parsed = parseMeetupRequestRpcPayload(data);

    if (parsed.isRejected) {
      return {
        ok: false,
        matched: false,
        rejectedByTarget: true,
        error: resolveMeetupRequestRejectedMessage(parsed.message),
      };
    }

    if (parsed.isLimitReached) {
      return {
        ok: false,
        matched: false,
        limitReached: true,
        error:
          parsed.message ||
          'Günlük etkileşim limitine ulaştın. Yarın tekrar deneyebilirsin.',
      };
    }

    if (parsed.isFailure) {
      return {
        ok: false,
        matched: false,
        error: parsed.message || 'İşlem tamamlanamadı. Lütfen tekrar dene.',
      };
    }

    return {
      ok: true,
      matched: parsed.matched,
      matchId: parsed.matchId,
    };
  } catch (err) {
    if (isMeetupRequestRejectedErrorText(err)) {
      return {
        ok: false,
        matched: false,
        rejectedByTarget: true,
        error: resolveMeetupRequestRejectedMessage(
          err instanceof Error ? err.message : undefined
        ),
      };
    }
    return {
      ok: false,
      matched: false,
      error: extractTurkishRpcError(err, 'İşlem tamamlanamadı. Lütfen tekrar dene.'),
    };
  } finally {
    serviceRpcLock.release(lockKey);
  }
}

export async function sendInteractionRpc(params: {
  targetId: string;
  type?: 'wave' | 'like' | 'pass';
  noteText?: string | null;
}): Promise<{
  ok: boolean;
  matched: boolean;
  matchId?: string;
  limitReached?: boolean;
  rejectedByTarget?: boolean;
  error?: string;
}> {
  const targetUuid = toSupabaseUuid(params.targetId);
  if (!targetUuid) {
    return { ok: false, matched: false, error: 'Hedef kullanıcı bulunamadı.' };
  }

  let safeNoteText: string | undefined;
  if (typeof params.noteText === 'string') {
    const trimmedNote = sanitizeDisplayUnicode(params.noteText).trim();
    if (trimmedNote.length > MAX_INTERACTION_NOTE_LENGTH) {
      return {
        ok: false,
        matched: false,
        error: `Not en fazla ${MAX_INTERACTION_NOTE_LENGTH} karakter olabilir.`,
      };
    }
    if (trimmedNote.length > 0) {
      safeNoteText = trimmedNote;
    }
  }

  const interactionType = params.type ?? 'like';
  const lockKey = `send_interaction:${targetUuid}:${interactionType}`;
  if (!serviceRpcLock.acquire(lockKey)) {
    return { ok: false, matched: false, error: IN_FLIGHT_DUPLICATE_ERROR };
  }

  try {
    const rpcArgs: Record<string, unknown> = {
      p_target_id: targetUuid,
      p_type: interactionType,
      ...(safeNoteText !== undefined ? { p_note_text: safeNoteText } : {}),
    };
    const { data, error } = await supabase.rpc('send_interaction', rpcArgs);

    if (error) {
      if (isMeetupRequestRejectedErrorText(error)) {
        return {
          ok: false,
          matched: false,
          rejectedByTarget: true,
          error: resolveMeetupRequestRejectedMessage(error.message),
        };
      }
      return {
        ok: false,
        matched: false,
        error: extractTurkishRpcError(error, 'Etkileşim gönderilemedi. Lütfen tekrar dene.'),
      };
    }

    const parsed = parseMeetupRequestRpcPayload(data);

    if (parsed.isRejected) {
      return {
        ok: false,
        matched: false,
        rejectedByTarget: true,
        error: resolveMeetupRequestRejectedMessage(parsed.message),
      };
    }

    if (parsed.isLimitReached) {
      return {
        ok: false,
        matched: false,
        limitReached: true,
        error:
          parsed.message ||
          'Günlük etkileşim limitine ulaştın. Yarın tekrar deneyebilirsin.',
      };
    }

    if (parsed.isFailure) {
      return {
        ok: false,
        matched: false,
        error: parsed.message || 'Etkileşim gönderilemedi. Lütfen tekrar dene.',
      };
    }

    return {
      ok: true,
      matched: parsed.matched,
      matchId: parsed.matchId,
    };
  } catch (err) {
    if (isMeetupRequestRejectedErrorText(err)) {
      return {
        ok: false,
        matched: false,
        rejectedByTarget: true,
        error: resolveMeetupRequestRejectedMessage(
          err instanceof Error ? err.message : undefined
        ),
      };
    }
    return {
      ok: false,
      matched: false,
      error: extractTurkishRpcError(err, 'Etkileşim gönderilemedi. Lütfen tekrar dene.'),
    };
  } finally {
    serviceRpcLock.release(lockKey);
  }
}

async function getCurrentSessionUserId(): Promise<string | null> {
  try {
    const { data } = await supabase.auth.getSession();
    return data?.session?.user?.id ?? null;
  } catch {
    return null;
  }
}

export async function sendMeetupRequestRpc(targetId: string): Promise<{
  ok: boolean;
  matched?: boolean;
  matchId?: string;
  alreadySent?: boolean;
  limitReached?: boolean;
  rejectedByTarget?: boolean;
  error?: string;
}> {
  const targetUuid = toSupabaseUuid(targetId);
  if (!targetUuid) return { ok: false, error: 'Hedef kullanıcı bulunamadı.' };

  const lockKey = `send_meetup_request:${targetUuid}`;
  if (!serviceRpcLock.acquire(lockKey)) {
    return { ok: false, error: IN_FLIGHT_DUPLICATE_ERROR };
  }

  try {
    const currentUid = await getCurrentSessionUserId();
    if (isSelfInteraction(currentUid, targetUuid)) {
      return { ok: false, error: SELF_INTERACTION_ERROR_MESSAGE };
    }

    const { data, error } = await supabase.rpc('send_meetup_request', {
      p_target_id: targetUuid,
    });
    if (error) {
      if (isMeetupRequestRejectedErrorText(error)) {
        return {
          ok: false,
          rejectedByTarget: true,
          error: resolveMeetupRequestRejectedMessage(error.message),
        };
      }
      const msg = (error.message || '').toLowerCase();
      if (msg.includes('already') || msg.includes('zaten') || msg.includes('duplicate')) {
        return { ok: true, alreadySent: true };
      }
      return {
        ok: false,
        error: extractTurkishRpcError(error, 'Tanışma isteği gönderilemedi. Lütfen tekrar dene.'),
      };
    }

    const parsed = parseMeetupRequestRpcPayload(data);

    if (parsed.isRejected) {
      return {
        ok: false,
        rejectedByTarget: true,
        error: resolveMeetupRequestRejectedMessage(parsed.message),
      };
    }
    if (parsed.isLimitReached) {
      return {
        ok: false,
        limitReached: true,
        error:
          parsed.message ||
          'Günlük tanışma isteği limitine ulaştın. Yarın tekrar deneyebilirsin.',
      };
    }
    if (parsed.isAlreadySent) {
      return {
        ok: true,
        alreadySent: true,
        matched: parsed.matched,
        matchId: parsed.matchId,
      };
    }
    if (parsed.isFailure) {
      return {
        ok: false,
        error: parsed.message || 'Tanışma isteği gönderilemedi.',
      };
    }
    return {
      ok: true,
      matched: parsed.matched,
      matchId: parsed.matchId,
    };
  } catch (err) {
    if (isMeetupRequestRejectedErrorText(err)) {
      return {
        ok: false,
        rejectedByTarget: true,
        error: resolveMeetupRequestRejectedMessage(
          err instanceof Error ? err.message : undefined
        ),
      };
    }
    return {
      ok: false,
      error: extractTurkishRpcError(err, 'Tanışma isteği gönderilemedi. Lütfen tekrar dene.'),
    };
  } finally {
    serviceRpcLock.release(lockKey);
  }
}

/**
 * Blocks future meetup requests from a specific user via the hardened
 * `SECURITY DEFINER` RPC `block_meetup_requests_from_user({ p_target_user_id })`.
 */
export async function blockMeetupRequestsFromUserRpc(
  targetUserId: string
): Promise<{ ok: boolean; error?: string }> {
  const targetUuid = toSupabaseUuid(targetUserId);
  if (!targetUuid) return { ok: false, error: 'Kullanıcı kimliği bulunamadı.' };
  const currentUid = await getCurrentSessionUserId();
  if (isSelfInteraction(currentUid, targetUuid)) {
    return { ok: false, error: SELF_INTERACTION_ERROR_MESSAGE };
  }

  try {
    const { data, error } = await supabase.rpc('block_meetup_requests_from_user', {
      p_target_user_id: targetUuid,
    });

    if (error) {
      return {
        ok: false,
        error: extractTurkishRpcError(
          error,
          'Tanışma istekleri engellenemedi. Lütfen tekrar dene.'
        ),
      };
    }

    const row = Array.isArray(data) ? data[0] : data;
    const payload =
      row && typeof row === 'object'
        ? (row as { ok?: boolean; success?: boolean; message?: string })
        : null;

    if (payload?.ok === false || payload?.success === false) {
      return {
        ok: false,
        error:
          payload.message?.trim() ||
          'Tanışma istekleri engellenemedi. Lütfen tekrar dene.',
      };
    }

    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: extractTurkishRpcError(
        err,
        'Tanışma istekleri engellenemedi. Lütfen tekrar dene.'
      ),
    };
  }
}

export async function muteMeetupRequesterRpc(
  senderId: string
): Promise<{ ok: boolean; error?: string }> {
  const senderUuid = toSupabaseUuid(senderId);
  if (!senderUuid) return { ok: false, error: 'Kullanıcı kimliği bulunamadı.' };
  const currentUid = await getCurrentSessionUserId();
  if (isSelfInteraction(currentUid, senderUuid)) {
    return { ok: false, error: SELF_INTERACTION_ERROR_MESSAGE };
  }

  try {
    const { error } = await supabase.rpc('mute_meetup_requester', {
      p_sender_id: senderUuid,
    });
    if (error) {
      return {
        ok: false,
        error: extractTurkishRpcError(error, 'İstek kapatılamadı. Lütfen tekrar dene.'),
      };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: extractTurkishRpcError(err, 'İstek kapatılamadı. Lütfen tekrar dene.'),
    };
  }
}

/**
 * Fetches users whose meetup requests have been blocked/muted by the current user
 * from `public.meetup_request_rejections` (`rejector_id = currentUserId`) and
 * enriches display names and avatars via `fetchPublicProfilesRpc`.
 */
export async function fetchMutedMeetupRequestersFromSupabase(
  userId: string
): Promise<BlockedUserRecord[] | null> {
  const supabaseUserId = toSupabaseUuid(userId);
  if (!supabaseUserId) return null;

  try {
    const { data, error } = await supabase
      .from('meetup_request_rejections')
      .select('rejected_sender_id, created_at')
      .eq('rejector_id', supabaseUserId)
      .order('created_at', { ascending: false })
      .limit(SAFE_QUERY_LIMITS.mutedRequesters);

    if (error || !Array.isArray(data)) return null;

    const orderedRows: Array<{ id: string; createdAt: string | null }> = [];
    const seen = new Set<string>();
    for (const row of data as Array<{
      rejected_sender_id?: string | null;
      created_at?: string | null;
    }>) {
      const senderId =
        typeof row.rejected_sender_id === 'string' ? row.rejected_sender_id.trim() : '';
      if (!senderId || seen.has(senderId)) continue;
      seen.add(senderId);
      orderedRows.push({ id: senderId, createdAt: row.created_at ?? null });
    }

    if (orderedRows.length === 0) return [];

    const profileMap = await fetchPublicProfilesRpc(orderedRows.map((r) => r.id));
    return orderedRows.map(({ id, createdAt }) => {
      const profile = profileMap.get(id) ?? null;
      const photos = sanitizeProfilePhotoUrls(profile?.photos, profile?.avatar_url, 1);
      return {
        id,
        displayName: resolveBlockedUserDisplayName(profile),
        avatarUrl: resolveAvatarUrl(photos[0] ?? profile?.avatar_url),
        areaLabel: '',
        createdAt,
      };
    });
  } catch {
    return null;
  }
}

/**
 * Removes a user from `public.meetup_request_rejections` so they can send
 * meetup requests to the current user again (`rejector_id = rejectorId`).
 */
export async function unmuteMeetupRequesterInSupabase(
  rejectorId: string,
  rejectedSenderId: string
): Promise<{ ok: boolean; error?: string }> {
  const rejectorUuid = toSupabaseUuid(rejectorId);
  const senderUuid = toSupabaseUuid(rejectedSenderId);
  if (!rejectorUuid || !senderUuid) {
    return { ok: false, error: 'Kullanıcı kimliği eksik.' };
  }

  try {
    const { error } = await supabase
      .from('meetup_request_rejections')
      .delete()
      .eq('rejector_id', rejectorUuid)
      .eq('rejected_sender_id', senderUuid);
    if (error) {
      return {
        ok: false,
        error: extractTurkishRpcError(
          error,
          'Tanışma isteği engeli kaldırılamadı. Lütfen tekrar dene.'
        ),
      };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: extractTurkishRpcError(
        err,
        'Tanışma isteği engeli kaldırılamadı. Lütfen tekrar dene.'
      ),
    };
  }
}

export async function setActiveChatScreenRpc(
  matchId: string | null
): Promise<{ ok: boolean; error?: string }> {
  try {
    const { error } = await supabase.rpc('set_active_chat_screen', {
      p_match_id: matchId && matchId.trim() ? matchId.trim() : null,
    });
    if (error) {
      return { ok: false, error: error.message };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Active chat status failed',
    };
  }
}

/**
 * Mobile-safe `keepalive: true` RPC beacon to immediately clear/update `set_active_chat_screen`
 * on `visibilitychange` (hidden), `pagehide`, or unmount without browser cancellation.
 */
export function sendActiveChatScreenKeepalive(
  matchId: string | null,
  accessToken: string | null
): void {
  if (!isSupabaseConfigured || !accessToken || typeof fetch === 'undefined') return;
  const endpoint = `${SUPABASE_URL.replace(/\/+$/, '')}/rest/v1/rpc/set_active_chat_screen`;
  try {
    void fetch(endpoint, {
      method: 'POST',
      keepalive: true,
      headers: {
        'Content-Type': 'application/json',
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        p_match_id: matchId && matchId.trim() ? matchId.trim() : null,
      }),
    }).catch(() => {
      // fail-silent on background teardown
    });
  } catch {
    // ignore fetch teardown errors
  }
}

export function parseRedeemPremiumCodePayload(
  data: unknown
): { ok: boolean; message: string } {
  const payload = (Array.isArray(data) ? data[0] : data) as
    | { success?: unknown; message?: unknown }
    | null
    | undefined;

  const rawMessage =
    payload && typeof payload === 'object' && typeof payload.message === 'string'
      ? payload.message.trim()
      : '';

  if (!payload || typeof payload !== 'object' || payload.success !== true) {
    return {
      ok: false,
      message: rawMessage || 'Geçersiz veya kullanılmış kod.',
    };
  }

  return {
    ok: true,
    message: rawMessage || 'Kod başarıyla tanımlandı.',
  };
}

const PREMIUM_CODE_PATTERN = /^[A-Z0-9-]{4,32}$/;
const REDEEM_PREMIUM_FAILURE_COOLDOWN_MS = 3_000;
let redeemPremiumCodeInFlight = false;
let redeemPremiumCodeCooldownUntilMs = 0;

export function resetRedeemPremiumCodeGuardForTests(): void {
  redeemPremiumCodeInFlight = false;
  redeemPremiumCodeCooldownUntilMs = 0;
}

export async function redeemPremiumCodeRpc(
  code: string
): Promise<{ ok: boolean; message: string }> {
  const cleanCode = code.trim().toUpperCase();
  if (!PREMIUM_CODE_PATTERN.test(cleanCode)) {
    return {
      ok: false,
      message: 'Lütfen geçerli bir kod gir (4-32 karakter, harf, rakam veya tire).',
    };
  }

  if (redeemPremiumCodeInFlight) {
    return { ok: false, message: 'Kod doğrulanıyor. Lütfen bekle.' };
  }

  const nowMs = Date.now();
  if (nowMs < redeemPremiumCodeCooldownUntilMs) {
    return {
      ok: false,
      message: 'Çok sık deneme yaptın. Lütfen birkaç saniye bekleyip tekrar dene.',
    };
  }

  redeemPremiumCodeInFlight = true;
  try {
    const { data, error } = await supabase.rpc('redeem_premium_code', {
      p_code: cleanCode,
    });

    if (error) {
      redeemPremiumCodeCooldownUntilMs = Date.now() + REDEEM_PREMIUM_FAILURE_COOLDOWN_MS;
      return {
        ok: false,
        message: extractTurkishRpcError(error, 'Kod doğrulanamadı. Lütfen tekrar dene.'),
      };
    }

    const parsed = parseRedeemPremiumCodePayload(data);
    if (!parsed.ok) {
      redeemPremiumCodeCooldownUntilMs = Date.now() + REDEEM_PREMIUM_FAILURE_COOLDOWN_MS;
    } else {
      redeemPremiumCodeCooldownUntilMs = 0;
    }
    return parsed;
  } catch (err) {
    redeemPremiumCodeCooldownUntilMs = Date.now() + REDEEM_PREMIUM_FAILURE_COOLDOWN_MS;
    return {
      ok: false,
      message: extractTurkishRpcError(err, 'Kod doğrulanamadı. Lütfen tekrar dene.'),
    };
  } finally {
    redeemPremiumCodeInFlight = false;
  }
}

export async function undoLastPassInSupabase(
  currentUserId: string,
  targetUserId: string
): Promise<{ ok: boolean; error?: string }> {
  const fromUuid = toSupabaseUuid(currentUserId);
  const toUuid = toSupabaseUuid(targetUserId);
  if (!fromUuid || !toUuid) {
    return { ok: false, error: 'Kullanıcı kimliği eksik.' };
  }
  if (isSelfInteraction(fromUuid, toUuid)) {
    return { ok: false, error: SELF_INTERACTION_ERROR_MESSAGE };
  }

  const lockKey = `undo_last_pass:${toUuid}`;
  if (!serviceRpcLock.acquire(lockKey)) {
    return { ok: false, error: IN_FLIGHT_DUPLICATE_ERROR };
  }

  try {
    const { data, error } = await supabase.rpc('undo_last_pass', {
      p_target_user_id: toUuid,
    });
    if (error) {
      console.error(
        '[Karşılaş Supabase] undo_last_pass RPC error:',
        formatSafeErrorLog(error)
      );
      return {
        ok: false,
        error: extractTurkishRpcError(error, 'Geri alma işlemi kaydedilemedi.'),
      };
    }

    if (
      data &&
      typeof data === 'object' &&
      'ok' in data &&
      (data as { ok?: unknown }).ok === false
    ) {
      const rpcErr =
        typeof (data as { error?: unknown }).error === 'string'
          ? ((data as { error?: string }).error ?? '').trim()
          : typeof (data as { message?: unknown }).message === 'string'
            ? ((data as { message?: string }).message ?? '').trim()
            : '';
      return {
        ok: false,
        error: isRateLimitError(rpcErr)
          ? RATE_LIMIT_COOLDOWN_MESSAGE
          : rpcErr || 'Geri alma işlemi kaydedilemedi.',
      };
    }

    return { ok: true };
  } catch (err) {
    console.error(
      '[Karşılaş Supabase] undo_last_pass exception:',
      formatSafeErrorLog(err)
    );
    return {
      ok: false,
      error: extractTurkishRpcError(err, 'Geri alma işlemi kaydedilemedi.'),
    };
  } finally {
    serviceRpcLock.release(lockKey);
  }
}

/**
 * Real foreground presence heartbeat via hardened `heartbeat_my_presence(p_online boolean)` RPC.
 * Fail-silent on network hiccups so it never throws or blocks the UI.
 */
export async function heartbeatMyPresenceRpc(
  online: boolean
): Promise<{ ok: boolean; error?: string }> {
  try {
    const { error } = await supabase.rpc('heartbeat_my_presence', {
      p_online: online,
    });
    if (error) {
      return {
        ok: false,
        error: extractTurkishRpcError(error, 'Çevrimiçi durumu güncellenemedi.'),
      };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Presence heartbeat failed',
    };
  }
}

/**
 * Mobile-safe `keepalive: true` RPC beacon to immediately mark presence offline/online
 * via `heartbeat_my_presence(p_online boolean)` on `visibilitychange` (hidden) or `pagehide`
 * so locking the phone never leaks online state or suppresses push notifications.
 */
export function sendHeartbeatPresenceKeepalive(
  online: boolean,
  accessToken: string | null
): void {
  if (!isSupabaseConfigured || !accessToken || typeof fetch === 'undefined') return;
  const endpoint = `${SUPABASE_URL.replace(/\/+$/, '')}/rest/v1/rpc/heartbeat_my_presence`;
  try {
    void fetch(endpoint, {
      method: 'POST',
      keepalive: true,
      headers: {
        'Content-Type': 'application/json',
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        p_online: online,
      }),
    }).catch(() => {
      // fail-silent on background teardown
    });
  } catch {
    // ignore fetch teardown errors
  }
}

const PRESENCE_WRITE_COOLDOWN_MS = 15_000;
let lastPresenceWrite: { uid: string; online: boolean; at: number } | null = null;
let presenceWriteInFlight: Promise<{ ok: boolean; error?: string }> | null = null;

export async function updateUserOnlinePresenceInSupabase(
  userId: string,
  isOnline: boolean,
  nickname?: string | null
): Promise<{ ok: boolean; error?: string }> {
  const supabaseUserId = toSupabaseUuid(userId);
  if (!supabaseUserId) return { ok: false, error: 'Geçerli kullanıcı kimliği bulunamadı.' };

  const nowMs = Date.now();
  if (
    lastPresenceWrite &&
    lastPresenceWrite.uid === supabaseUserId &&
    lastPresenceWrite.online === isOnline &&
    nowMs - lastPresenceWrite.at < PRESENCE_WRITE_COOLDOWN_MS
  ) {
    return { ok: true };
  }

  if (presenceWriteInFlight && isOnline && lastPresenceWrite?.online === true) {
    return presenceWriteInFlight;
  }

  lastPresenceWrite = { uid: supabaseUserId, online: isOnline, at: nowMs };
  const nowIso = new Date(nowMs).toISOString();
  const req = executeProfileWrite('update', supabaseUserId, {
    ...(nickname && nickname.trim() ? { nickname: nickname.trim() } : {}),
    is_online: isOnline,
    last_seen_at: nowIso,
    last_seen: nowIso,
  }).finally(() => {
    if (presenceWriteInFlight === req) {
      presenceWriteInFlight = null;
    }
  });

  presenceWriteInFlight = req;
  return req;
}

async function selectRowsWithMissingColumnFallback<T>(
  table: string,
  initialColumns: string[],
  buildQuery: (columnsCsv: string) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
): Promise<{ rows: T[] | null; error: { message?: string } | null }> {
  const knownMissing = getKnownMissingCols(table);
  const cols = knownMissing
    ? initialColumns.filter((col) => !knownMissing.has(col))
    : [...initialColumns];
  if (cols.length === 0) {
    return { rows: null, error: { message: `${table} sorgulanamadı.` } };
  }
  const maxAttempts = cols.length;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const res = await buildQuery(cols.join(', '));
    if (!res.error) {
      return { rows: (res.data as T[] | null) ?? [], error: null };
    }
    if (isRateLimitError(res.error)) {
      return { rows: null, error: res.error };
    }
    const missingCol = parseMissingColumnFromPostgrestError(res.error.message ?? '');
    if (missingCol && cols.includes(missingCol)) {
      rememberMissingColumn(table, missingCol);
      const idx = cols.indexOf(missingCol);
      cols.splice(idx, 1);
      if (cols.length === 0) return { rows: null, error: res.error };
      continue;
    }
    return { rows: null, error: res.error };
  }
  return { rows: null, error: { message: `${table} sorgulanamadı.` } };
}

/**
 * Hardened server RPC: `accept_meetup_request({ p_sender_id, p_notification_id })`
 * Exclusively handles accepting meetup requests, reopening previously expired matches,
 * updating notification/request state under RLS, and returning `{ success, match_id, message }`.
 */
export async function acceptMeetupRequestRpc(
  senderId: string,
  notificationId?: string | null
): Promise<AcceptMeetupRpcResult> {
  const senderUuid = toSupabaseUuid(senderId);
  if (!senderUuid) {
    return { ok: false, error: 'İstek kabul edilemedi.' };
  }
  const lockKey = `accept_meetup_request:${senderUuid}:${notificationId ?? ''}`;
  if (!serviceRpcLock.acquire(lockKey)) {
    return { ok: false, error: IN_FLIGHT_DUPLICATE_ERROR };
  }
  try {
    const { data, error } = await supabase.rpc('accept_meetup_request', {
      p_sender_id: senderUuid,
      p_notification_id: notificationId ?? null,
    });
    if (error) {
      console.error('[Karşılaş Supabase] accept_meetup_request RPC error:', error.message);
    }
    return parseAcceptMeetupResponse(data, error);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error && err.message ? err.message : 'İstek kabul edilemedi.',
    };
  } finally {
    serviceRpcLock.release(lockKey);
  }
}

export async function fetchActiveMatchesFromSupabase(
  currentUserId: string
): Promise<MatchThread[] | null> {
  const supabaseUserId = toSupabaseUuid(currentUserId);
  if (!supabaseUserId) return null;
  try {
    type RawMatchRow = {
      id?: string | null;
      match_id?: string | null;
      user_a?: string | null;
      user_b?: string | null;
      other_user_id?: string | null;
      created_at?: string | null;
      expires_at?: string | null;
      timer_started_at?: string | null;
      user_a_joined_at?: string | null;
      user_b_joined_at?: string | null;
      both_joined?: boolean | null;
      status?: string | null;
      extended_once?: boolean | null;
      extension_requested_by?: string | null;
      chat_theme?: string | null;
      chat_theme_a?: string | null;
      chat_theme_b?: string | null;
      deleted_by_a_at?: string | null;
      deleted_by_b_at?: string | null;
      cleared_by_a_at?: string | null;
      cleared_by_b_at?: string | null;
      ended_by?: string | null;
      ended_at?: string | null;
    };

    const [directMatchesRes, blockStatesByMatchId] = await Promise.all([
      selectRowsWithMissingColumnFallback<RawMatchRow>(
        'matches',
        [
          'id',
          'user_a',
          'user_b',
          'created_at',
          'expires_at',
          'timer_started_at',
          'status',
          'extended_once',
          'extension_requested_by',
          'chat_theme_a',
          'chat_theme_b',
          'deleted_by_a_at',
          'deleted_by_b_at',
          'cleared_by_a_at',
          'cleared_by_b_at',
          'ended_by',
          'ended_at',
          'chat_theme',
        ],
        (cols) =>
          supabase
            .from('matches')
            .select(cols)
            .or(`user_a.eq.${supabaseUserId},user_b.eq.${supabaseUserId}`)
            .order('created_at', { ascending: false })
            .limit(SAFE_QUERY_LIMITS.matches)
      ),
      fetchMyMatchBlockStatesRpc(),
    ]);

    let matchRows: RawMatchRow[] | null = null;
    if (!directMatchesRes.error && Array.isArray(directMatchesRes.rows)) {
      matchRows = directMatchesRes.rows;
    } else {
      if (directMatchesRes.error) {
        console.error(
          'fetchActiveMatchesFromSupabase matches query failed:',
          formatSafeErrorLog(directMatchesRes.error)
        );
      }
      const rpcRes = await supabase.rpc('get_my_active_matches');
      if (!rpcRes.error && Array.isArray(rpcRes.data)) {
        matchRows = rpcRes.data as RawMatchRow[];
      } else {
        if (rpcRes.error) {
          console.error('get_my_active_matches failed:', formatSafeErrorLog(rpcRes.error));
        }
        return null;
      }
    }

    const nowMs = getServerNowMs();
    // WhatsApp-style inbox: NEVER filter out `ended`, `expired`, `ended_at IS NOT NULL`, or blocked matches.
    // Exclude ONLY rows explicitly deleted by the current user (`deleted_by_a_at` / `deleted_by_b_at`).
    const myMatches = matchRows.filter((row) => isMatchRowVisibleInInbox(row, supabaseUserId));

    if (myMatches.length === 0) return [];

    const resolveRowMatchId = (row: RawMatchRow): string => String(row.match_id ?? row.id ?? '');
    const resolveRowPeerId = (row: RawMatchRow): string => {
      if (row.other_user_id) return String(row.other_user_id);
      return row.user_a === supabaseUserId ? String(row.user_b ?? '') : String(row.user_a ?? '');
    };

    const peerIds = Array.from(new Set(myMatches.map(resolveRowPeerId).filter(Boolean)));
    const matchIds = myMatches.map(resolveRowMatchId).filter(Boolean);

    // If a fallback RPC omits `ended_by`/`ended_at`/`cleared_by_*_at` or participant IDs,
    // hydrate them directly from `public.matches` so ended locks and per-user clears always sync.
    const needsLifecycleHydration =
      matchIds.length > 0 &&
      myMatches.some(
        (row) =>
          !('ended_at' in row) ||
          !('cleared_by_a_at' in row) ||
          !('cleared_by_b_at' in row) ||
          (!row.user_a && !row.user_b)
      );

    type LifecycleRow = {
      id?: string;
      user_a?: string | null;
      user_b?: string | null;
      ended_by?: string | null;
      ended_at?: string | null;
      cleared_by_a_at?: string | null;
      cleared_by_b_at?: string | null;
    };

    type RawMessageRow = {
      id?: string;
      match_id?: string;
      sender_id?: string;
      body?: string | null;
      image_url?: string | null;
      created_at?: string | null;
      delivered_at?: string | null;
      is_read?: boolean | null;
      read_at?: string | null;
      edited_at?: string | null;
      is_deleted?: boolean | null;
      is_pinned?: boolean | null;
      reply_to_id?: string | null;
    };

    // PF-08: Run hardened `get_public_profiles` RPC, inbox messages query, and optional
    // lifecycle hydration concurrently to eliminate sequential round-trip waterfalls.
    const [peerMap, messagesRes, lifecycleRes] = await Promise.all([
      fetchPublicProfilesRpc(peerIds),
      matchIds.length > 0
        ? selectRowsWithMissingColumnFallback<RawMessageRow>(
            'messages',
            [
              'id',
              'match_id',
              'sender_id',
              'body',
              'image_url',
              'created_at',
              'delivered_at',
              'is_read',
              'read_at',
              'edited_at',
              'is_deleted',
              'is_pinned',
              'reply_to_id',
            ],
            (cols) =>
              supabase
                .from('messages')
                .select(cols)
                .in('match_id', matchIds)
                .order('created_at', { ascending: false })
                .limit(SAFE_QUERY_LIMITS.inboxMessages)
          )
        : Promise.resolve({ rows: null as RawMessageRow[] | null, error: null }),
      needsLifecycleHydration
        ? selectRowsWithMissingColumnFallback<LifecycleRow>(
            'matches',
            ['id', 'user_a', 'user_b', 'ended_by', 'ended_at', 'cleared_by_a_at', 'cleared_by_b_at'],
            (cols) =>
              supabase
                .from('matches')
                .select(cols)
                .in('id', matchIds)
                .limit(Math.max(matchIds.length, SAFE_QUERY_LIMITS.matches))
          )
        : Promise.resolve({ rows: null as LifecycleRow[] | null, error: null }),
    ]);

    const lifecycleByMatchId = new Map<
      string,
      {
        user_a?: string | null;
        user_b?: string | null;
        ended_by?: string | null;
        ended_at?: string | null;
        cleared_by_a_at?: string | null;
        cleared_by_b_at?: string | null;
      }
    >();
    if (Array.isArray(lifecycleRes.rows)) {
      for (const lr of lifecycleRes.rows) {
        if (lr?.id) {
          lifecycleByMatchId.set(String(lr.id), lr);
        }
      }
    }

    const messagesByMatch = new Map<string, ChatMessage[]>();
    if (!messagesRes.error && Array.isArray(messagesRes.rows)) {
      const chronologicalRows = [...messagesRes.rows].reverse();
      for (const raw of chronologicalRows) {
        if (!raw.id || !raw.match_id) continue;
        const matchKey = String(raw.match_id);
        const createdAt = raw.created_at ? Date.parse(raw.created_at) : Date.now();
        const safeCreatedAt = Number.isFinite(createdAt) ? createdAt : Date.now();
        const isDeleted = Boolean(raw.is_deleted);
        const list = messagesByMatch.get(matchKey) ?? [];
        list.push({
          id: String(raw.id),
          senderId: String(raw.sender_id ?? ''),
          text: isDeleted ? '' : sanitizeDisplayUnicode(String(raw.body ?? '')),
          imageUrl: null,
          createdAt: safeCreatedAt,
          deliveredAt: raw.delivered_at ?? raw.created_at ?? new Date(safeCreatedAt).toISOString(),
          isRead: Boolean(raw.is_read || raw.read_at),
          readAt: raw.read_at ?? null,
          editedAt: raw.edited_at ?? null,
          isDeleted,
          isPinned: isDeleted ? false : Boolean(raw.is_pinned),
          replyToId: raw.reply_to_id ? String(raw.reply_to_id) : null,
        });
        messagesByMatch.set(matchKey, list);
      }
    }

    return myMatches.map((row) => {
      const matchId = resolveRowMatchId(row);
      const hydrated = lifecycleByMatchId.get(matchId);
      const blockState = blockStatesByMatchId.get(matchId);
      const resolvedUserA = row.user_a ?? hydrated?.user_a ?? null;
      const resolvedUserB = row.user_b ?? hydrated?.user_b ?? null;
      const isUserA = resolvedUserA ? resolvedUserA === supabaseUserId : true;
      const peerId = resolveRowPeerId(row) || blockState?.peer_id || '';
      const peer = peerMap.get(peerId);
      const peerGender = normalizeGender(peer?.gender);
      const createdMs = row.created_at ? Date.parse(row.created_at) : Date.now();
      const parsedTimerStart = parseNullableTimestampMs(row.timer_started_at);
      // Preserve `expires_at === null` explicitly as `null` (reopened/waiting match is ACTIVE)
      const parsedExpires = parseNullableTimestampMs(row.expires_at);
      const parsedEndedAt = parseNullableTimestampMs(row.ended_at ?? hydrated?.ended_at);
      const resolvedEndedByRaw = row.ended_by ?? hydrated?.ended_by ?? null;
      const parsedClearedByA = parseNullableTimestampMs(
        row.cleared_by_a_at ?? hydrated?.cleared_by_a_at
      );
      const parsedClearedByB = parseNullableTimestampMs(
        row.cleared_by_b_at ?? hydrated?.cleared_by_b_at
      );
      const matchMessages = messagesByMatch.get(matchId) ?? [];
      const myThemeRaw =
        resolvedUserA || resolvedUserB
          ? isUserA
            ? (row.chat_theme_a ?? row.chat_theme)
            : (row.chat_theme_b ?? row.chat_theme)
          : (row.chat_theme ?? row.chat_theme_a ?? row.chat_theme_b);
      const resolvedTheme = normalizeChatThemeKey(myThemeRaw ?? 'default');

      const fallbackAvatarRaw = blockState?.peer_avatar_url ?? null;
      const peerPresetAvatar =
        findPresetAvatar(peer?.avatar_id) ??
        findPresetAvatar(peer?.avatar_url) ??
        findPresetAvatar(fallbackAvatarRaw);
      const peerFirstPhoto = Array.isArray(peer?.photos) ? peer.photos[0] : null;
      const resolvedPeerAvatarSrc =
        peerPresetAvatar?.src ??
        resolveAvatarUrl(peer?.avatar_url) ??
        resolveAvatarUrl(peerFirstPhoto) ??
        resolveAvatarUrl(fallbackAvatarRaw) ??
        getDefaultAvatarForGender(peerGender).src;

      const resolvedDisplayName = peer
        ? resolveProfileDisplayName(peer)
        : sanitizeDisplayUnicode(blockState?.peer_display_name ?? '').trim() ||
          resolveProfileDisplayName(peer);

      const rawStatus = row.status ? String(row.status).trim().toLowerCase() : 'active';
      const resolvedStatus =
        rawStatus === 'ended' || parsedEndedAt != null
          ? 'ended'
          : rawStatus === 'expired' ||
              (parsedTimerStart != null && parsedExpires != null && parsedExpires <= nowMs)
            ? 'expired'
            : rawStatus || 'active';

      return {
        id: matchId,
        profileId: peerId,
        displayName: resolvedDisplayName,
        avatarSrc: resolvedPeerAvatarSrc,
        peerGender,
        peerAvatarId: peerPresetAvatar?.id ?? null,
        intent: normalizeIntent(peer?.category),
        quotedLiveNote: sanitizeDisplayUnicode(peer?.status_note || peer?.bio || '').trim(),
        createdAt: Number.isFinite(createdMs) ? createdMs : nowMs,
        timerStartedAt: parsedTimerStart,
        expiresAt: parsedExpires === undefined ? null : parsedExpires,
        status: resolvedStatus,
        extendedOnce: Boolean(row.extended_once),
        extensionRequestedBy: row.extension_requested_by ? String(row.extension_requested_by) : null,
        isCurrentUserA: isUserA,
        userAId: resolvedUserA ? String(resolvedUserA) : null,
        userBId: resolvedUserB ? String(resolvedUserB) : null,
        endedBy: resolvedEndedByRaw ? String(resolvedEndedByRaw) : null,
        endedAt: parsedEndedAt ?? null,
        clearedByAAt: parsedClearedByA ?? null,
        clearedByBAt: parsedClearedByB ?? null,
        blockedByMe: Boolean(blockState?.blocked_by_me),
        blockedByOther: Boolean(blockState?.blocked_by_other),
        chatThemeA: normalizeChatThemeKey(row.chat_theme_a),
        chatThemeB: normalizeChatThemeKey(row.chat_theme_b),
        chatTheme: resolvedTheme,
        unreadCount: 0,
        messages: matchMessages,
        anomalyWarningActive: false,
        isSupabaseMatch: true,
        partnerIsOnline: typeof peer?.is_online === 'boolean' ? peer.is_online : undefined,
        partnerLastSeenAt: peer?.last_seen_at ?? peer?.last_seen ?? null,
      };
    });
  } catch (err) {
    console.error('fetchActiveMatchesFromSupabase exception:', formatSafeErrorLog(err));
    return null;
  }
}

/**
 * Fetches per-match block states and fallback peer identity via `get_my_match_block_states()`,
 * returning an explicit `{ ok, map, error }` so callers can distinguish an authoritative empty
 * list from an RPC error.
 */
export async function fetchMyMatchBlockStatesDetailedRpc(): Promise<{
  ok: boolean;
  map: Map<string, MatchBlockStateRow>;
  error?: string;
}> {
  const result = new Map<string, MatchBlockStateRow>();
  try {
    const { data, error } = await supabase.rpc('get_my_match_block_states');
    if (error) {
      console.error(
        '[Karşılaş Supabase] get_my_match_block_states failed:',
        formatSafeErrorLog(error)
      );
      return { ok: false, map: result, error: error.message };
    }
    if (!Array.isArray(data)) {
      return { ok: true, map: result };
    }
    for (const raw of data as Array<Partial<MatchBlockStateRow>>) {
      const matchId = raw?.match_id ? String(raw.match_id) : '';
      if (!matchId) continue;
      result.set(matchId, {
        match_id: matchId,
        peer_id: raw.peer_id ? String(raw.peer_id) : '',
        blocked_by_me: Boolean(raw.blocked_by_me),
        blocked_by_other: Boolean(raw.blocked_by_other),
        peer_display_name:
          typeof raw.peer_display_name === 'string' && raw.peer_display_name.trim()
            ? raw.peer_display_name.trim()
            : null,
        peer_avatar_url:
          typeof raw.peer_avatar_url === 'string' && raw.peer_avatar_url.trim()
            ? raw.peer_avatar_url.trim()
            : null,
      });
    }
    return { ok: true, map: result };
  } catch (err) {
    console.error(
      '[Karşılaş Supabase] get_my_match_block_states exception:',
      formatSafeErrorLog(err)
    );
    return {
      ok: false,
      map: result,
      error: err instanceof Error ? err.message : 'Engel durumları yüklenemedi.',
    };
  }
}

/**
 * Fetches per-match block states and fallback peer identity via `get_my_match_block_states()`.
 * Used on inbox load, chat open, and Realtime `matches` UPDATE so blocked peers never vanish
 * even when direct profile visibility is restricted by RLS.
 */
export async function fetchMyMatchBlockStatesRpc(): Promise<Map<string, MatchBlockStateRow>> {
  const res = await fetchMyMatchBlockStatesDetailedRpc();
  return res.map;
}

export interface SingleMatchStatusSnapshot {
  found: boolean;
  deletedByMe?: boolean;
  userAId?: string | null;
  userBId?: string | null;
  endedBy?: string | null;
  endedAt?: number | null;
  clearedByAAt?: number | null;
  clearedByBAt?: number | null;
  status?: string;
  timerStartedAt?: number | null;
  expiresAt?: number | null;
  extendedOnce?: boolean;
  extensionRequestedBy?: string | null;
  chatTheme?: ChatThemeKey;
  chatThemeA?: ChatThemeKey;
  chatThemeB?: ChatThemeKey;
}

/**
 * Lightweight single-row `matches` refresh for the currently open chat room on PWA wake/reconnect
 * so timer starts, extensions, or partner deletions appear immediately without refetching all matches.
 * Returns `null` on transient network errors so a live room is never falsely marked expired.
 */
export async function fetchSingleMatchStatusFromSupabase(
  matchId: string,
  currentUserId: string
): Promise<SingleMatchStatusSnapshot | null> {
  const supabaseUserId = toSupabaseUuid(currentUserId);
  if (!matchId || !supabaseUserId) return null;

  try {
    type RawSingleMatchRow = {
      id: string;
      user_a?: string | null;
      user_b?: string | null;
      status?: string | null;
      timer_started_at?: string | null;
      expires_at?: string | null;
      extended_once?: boolean | null;
      extension_requested_by?: string | null;
      deleted_by_a_at?: string | null;
      deleted_by_b_at?: string | null;
      cleared_by_a_at?: string | null;
      cleared_by_b_at?: string | null;
      ended_by?: string | null;
      ended_at?: string | null;
      chat_theme_a?: string | null;
      chat_theme_b?: string | null;
    };

    const { rows, error } = await selectRowsWithMissingColumnFallback<RawSingleMatchRow>(
      'matches',
      [
        'id',
        'user_a',
        'user_b',
        'status',
        'timer_started_at',
        'expires_at',
        'extended_once',
        'extension_requested_by',
        'deleted_by_a_at',
        'deleted_by_b_at',
        'cleared_by_a_at',
        'cleared_by_b_at',
        'ended_by',
        'ended_at',
        'chat_theme_a',
        'chat_theme_b',
      ],
      (cols) =>
        supabase
          .from('matches')
          .select(cols)
          .eq('id', matchId)
          .or(`user_a.eq.${supabaseUserId},user_b.eq.${supabaseUserId}`)
          .limit(1)
    );

    if (error || !Array.isArray(rows)) return null;
    const row = rows[0];
    if (!row) {
      return { found: false };
    }

    const isUserA = row.user_a === supabaseUserId;
    const isUserB = row.user_b === supabaseUserId;
    const deletedByMe =
      (isUserA && Boolean(row.deleted_by_a_at)) || (isUserB && Boolean(row.deleted_by_b_at));
    const parsedTimerStart = parseNullableTimestampMs(row.timer_started_at);
    const parsedExpires = parseNullableTimestampMs(row.expires_at);
    const parsedEndedAt = parseNullableTimestampMs(row.ended_at);
    const parsedClearedByA = parseNullableTimestampMs(row.cleared_by_a_at);
    const parsedClearedByB = parseNullableTimestampMs(row.cleared_by_b_at);
    const myThemeRaw = isUserA ? row.chat_theme_a : isUserB ? row.chat_theme_b : undefined;

    return {
      found: true,
      deletedByMe,
      userAId: row.user_a ? String(row.user_a) : null,
      userBId: row.user_b ? String(row.user_b) : null,
      endedBy: row.ended_by ? String(row.ended_by) : null,
      endedAt: parsedEndedAt ?? null,
      clearedByAAt: parsedClearedByA ?? null,
      clearedByBAt: parsedClearedByB ?? null,
      status: row.status ? String(row.status) : 'active',
      timerStartedAt: parsedTimerStart,
      expiresAt: parsedExpires,
      extendedOnce: typeof row.extended_once === 'boolean' ? row.extended_once : undefined,
      extensionRequestedBy:
        row.extension_requested_by !== undefined
          ? row.extension_requested_by
            ? String(row.extension_requested_by)
            : null
          : undefined,
      ...(myThemeRaw !== undefined ? { chatTheme: normalizeChatThemeKey(myThemeRaw) } : {}),
      ...(row.chat_theme_a !== undefined
        ? { chatThemeA: normalizeChatThemeKey(row.chat_theme_a) }
        : {}),
      ...(row.chat_theme_b !== undefined
        ? { chatThemeB: normalizeChatThemeKey(row.chat_theme_b) }
        : {}),
    };
  } catch {
    return null;
  }
}

export interface JoinMatchChatResult {
  ok: boolean;
  bothJoined?: boolean;
  userAJoinedAt?: number | null;
  userBJoinedAt?: number | null;
  timerStartedAt?: number | null;
  expiresAt?: number | null;
  extendedOnce?: boolean;
  extensionRequestedBy?: string | null;
  error?: string;
}

/**
 * Hardened V2 RPC: `join_match_chat({ p_match_id })`
 * Server-controlled chat timer start when both users join.
 */
export async function joinMatchChatRpc(matchId: string): Promise<JoinMatchChatResult> {
  if (!matchId) return { ok: false, error: 'Sohbet kimliği eksik.' };
  try {
    const { data, error } = await supabase.rpc('join_match_chat', {
      p_match_id: matchId,
    });

    if (error) {
      console.error('[Karşılaş Supabase] join_match_chat RPC error:', error.message);
    }

    return parseJoinMatchChatPayload(data, error);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Sohbete katılınamadı.' };
  }
}

export interface ChatExtensionResult {
  ok: boolean;
  extended?: boolean;
  expiresAt?: number | null;
  extendedOnce?: boolean;
  extensionRequestedBy?: string | null;
  error?: string;
}

/**
 * Hardened V2 RPC: `handle_chat_extension({ p_match_id })`
 * Mutual +30 min chat extension request / confirmation.
 */
export function parseChatExtensionPayload(data: unknown): ChatExtensionResult {
  const row = (Array.isArray(data) ? data[0] : data) as
    | {
        extended?: boolean | null;
        expires_at?: string | null;
        extended_once?: boolean | null;
        extension_requested_by?: string | null;
      }
    | null
    | undefined;

  if (
    !row ||
    typeof row !== 'object' ||
    Array.isArray(row) ||
    (!('extended' in row) &&
      !('extended_once' in row) &&
      !('expires_at' in row) &&
      !('extension_requested_by' in row))
  ) {
    return { ok: false, error: 'Süre uzatma yanıtı alınamadı. Lütfen tekrar dene.' };
  }

  const parsedExpires = parseNullableTimestampMs(row.expires_at);

  return {
    ok: true,
    extended: Boolean(row.extended || row.extended_once),
    expiresAt: parsedExpires,
    extendedOnce: typeof row.extended_once === 'boolean' ? row.extended_once : undefined,
    extensionRequestedBy:
      row.extension_requested_by !== undefined
        ? row.extension_requested_by
          ? String(row.extension_requested_by)
          : null
        : undefined,
  };
}

export async function handleChatExtensionRpc(matchId: string): Promise<ChatExtensionResult> {
  if (!matchId) return { ok: false, error: 'Sohbet kimliği eksik.' };
  const lockKey = `handle_chat_extension:${matchId}`;
  if (!serviceRpcLock.acquire(lockKey)) {
    return { ok: false, error: IN_FLIGHT_DUPLICATE_ERROR };
  }
  try {
    const { data, error } = await supabase.rpc('handle_chat_extension', {
      p_match_id: matchId,
    });

    if (error) {
      console.error('[Karşılaş Supabase] handle_chat_extension RPC error:', error.message);
      return {
        ok: false,
        error: extractTurkishRpcError(error, 'Süre uzatma başarısız.'),
      };
    }

    return parseChatExtensionPayload(data);
  } catch (err) {
    return {
      ok: false,
      error: extractTurkishRpcError(err, 'Süre uzatma başarısız.'),
    };
  } finally {
    serviceRpcLock.release(lockKey);
  }
}

export interface EndMatchChatRpcResult {
  ok: boolean;
  id?: string;
  status?: string;
  endedBy?: string | null;
  endedAt?: number | null;
  alreadyEnded?: boolean;
  error?: string;
}

/**
 * Permanently locks a match chat for both participants via `end_match_chat({ p_match_id })`.
 * Uses ONLY the `end_match_chat` RPC (never direct `matches.update`).
 */
export async function endMatchChatRpc(matchId: string): Promise<EndMatchChatRpcResult> {
  if (!matchId) return { ok: false, error: 'Sohbet kimliği eksik.' };
  try {
    const { data, error } = await supabase.rpc('end_match_chat', {
      p_match_id: matchId,
    });
    if (error) {
      console.error('end_match_chat failed:', formatSafeErrorLog(error));
      return {
        ok: false,
        error: extractTurkishRpcError(error, 'Sohbet bitirilemedi. Lütfen tekrar dene.'),
      };
    }

    const row = (Array.isArray(data) ? data[0] : data) as
      | {
          id?: string | null;
          status?: string | null;
          ended_by?: string | null;
          ended_at?: string | null;
          already_ended?: boolean | null;
        }
      | null
      | undefined;

    const parsedEndedAt = parseNullableTimestampMs(row?.ended_at);
    return {
      ok: true,
      id: row?.id ? String(row.id) : matchId,
      status: row?.status ? String(row.status) : 'ended',
      endedBy: row?.ended_by ? String(row.ended_by) : undefined,
      endedAt: parsedEndedAt ?? undefined,
      alreadyEnded: Boolean(row?.already_ended),
    };
  } catch (err) {
    console.error('end_match_chat failed:', formatSafeErrorLog(err));
    return {
      ok: false,
      error: extractTurkishRpcError(err, 'Sohbet bitirilemedi. Lütfen tekrar dene.'),
    };
  }
}

export interface ClearMatchForUserRpcResult {
  ok: boolean;
  clearedAt?: number | null;
  error?: string;
}

/**
 * Clears chat history only for the calling user via `clear_match_for_user({ p_match_id })`.
 * Sets `cleared_by_a_at` or `cleared_by_b_at` to `now()` without locking the chat or affecting
 * the other participant.
 */
export async function clearMatchForUserRpc(
  matchId: string
): Promise<ClearMatchForUserRpcResult> {
  if (!matchId) return { ok: false, error: 'Sohbet kimliği eksik.' };
  try {
    const { data, error } = await supabase.rpc('clear_match_for_user', {
      p_match_id: matchId,
    });
    if (error) {
      console.error('clear_match_for_user failed:', formatSafeErrorLog(error));
      return {
        ok: false,
        error: extractTurkishRpcError(error, 'Sohbet temizlenemedi. Lütfen tekrar dene.'),
      };
    }

    const row = (Array.isArray(data) ? data[0] : data) as
      | {
          cleared_at?: string | null;
          cleared_by_a_at?: string | null;
          cleared_by_b_at?: string | null;
        }
      | string
      | null
      | undefined;

    const rawTimestamp =
      typeof row === 'string'
        ? row
        : (row?.cleared_at ?? row?.cleared_by_a_at ?? row?.cleared_by_b_at ?? null);
    const parsedClearedAt = parseNullableTimestampMs(rawTimestamp);

    return {
      ok: true,
      clearedAt: parsedClearedAt ?? undefined,
    };
  } catch (err) {
    console.error('clear_match_for_user failed:', formatSafeErrorLog(err));
    return {
      ok: false,
      error: extractTurkishRpcError(err, 'Sohbet temizlenemedi. Lütfen tekrar dene.'),
    };
  }
}

/**
 * Deletes a match conversation ONLY from the calling user's inbox via
 * `delete_match_for_user({ p_match_id })` (sets `deleted_by_a_at` or `deleted_by_b_at`),
 * leaving the conversation intact for the other user.
 */
export async function deleteMatchForUserRpc(
  matchId: string
): Promise<{ ok: boolean; error?: string }> {
  if (!matchId) return { ok: false, error: 'Sohbet kimliği eksik.' };
  try {
    const { error } = await supabase.rpc('delete_match_for_user', {
      p_match_id: matchId,
    });
    if (error) {
      console.error('delete_match_for_user failed:', formatSafeErrorLog(error));
      return {
        ok: false,
        error: extractTurkishRpcError(error, 'Sohbet silinemedi. Lütfen tekrar dene.'),
      };
    }
    return { ok: true };
  } catch (err) {
    console.error('delete_match_for_user failed:', formatSafeErrorLog(err));
    return {
      ok: false,
      error: extractTurkishRpcError(err, 'Sohbet silinemedi. Lütfen tekrar dene.'),
    };
  }
}

export async function deleteMyChatRpc(matchId: string): Promise<{ ok: boolean; error?: string }> {
  return deleteMatchForUserRpc(matchId);
}

export async function endMatchChatInSupabase(
  matchId: string
): Promise<EndMatchChatRpcResult> {
  return endMatchChatRpc(matchId);
}

export function normalizeChatThemeKey(raw?: string | null): 'default' | 'midnight' | 'ocean' | 'sunset' | 'forest' | 'rose' {
  switch ((raw ?? '').trim().toLowerCase()) {
    case 'midnight':
      return 'midnight';
    case 'ocean':
      return 'ocean';
    case 'sunset':
      return 'sunset';
    case 'forest':
      return 'forest';
    case 'rose':
      return 'rose';
    default:
      return 'default';
  }
}

export async function fetchMatchMessagesFromSupabase(
  matchId: string,
  matchCreatedAt: number
): Promise<ChatMessage[] | null> {
  try {
    type RawMatchMessageRow = {
      id: string;
      match_id: string;
      sender_id: string;
      body?: string | null;
      image_url?: string | null;
      created_at?: string | null;
      delivered_at?: string | null;
      is_read?: boolean | null;
      read_at?: string | null;
      edited_at?: string | null;
      is_deleted?: boolean | null;
      is_pinned?: boolean | null;
      reply_to_id?: string | null;
    };

    const { rows, error: queryError } = await selectRowsWithMissingColumnFallback<RawMatchMessageRow>(
      'messages',
      [
        'id',
        'match_id',
        'sender_id',
        'body',
        'image_url',
        'created_at',
        'delivered_at',
        'is_read',
        'read_at',
        'edited_at',
        'is_deleted',
        'is_pinned',
        'reply_to_id',
      ],
      (cols) =>
        supabase
          .from('messages')
          .select(cols)
          .eq('match_id', matchId)
          .order('created_at', { ascending: false })
          .limit(SAFE_QUERY_LIMITS.matchMessages)
    );

    if (queryError || !Array.isArray(rows)) {
      if (queryError) {
        console.error(
          '[Karşılaş Supabase] fetchMatchMessagesFromSupabase error:',
          formatSafeErrorLog(queryError)
        );
      }
      return null;
    }

    return [...rows].reverse().map((row) => {
      const isDeleted = Boolean(row.is_deleted);
      const text = isDeleted ? '' : sanitizeDisplayUnicode(String(row.body ?? ''));
      const createdAt = row.created_at ? Date.parse(row.created_at) : Date.now();
      const safeCreatedAt = Number.isFinite(createdAt) ? createdAt : Date.now();
      const scamScan = !isDeleted && text ? detectScamOrOffPlatformContent(text) : { detected: false };
      const anomalyScan =
        !isDeleted && text
          ? scanMessageForAnomaly(text, matchCreatedAt, safeCreatedAt)
          : { triggered: false, matchedTriggers: [] as string[] };

      return {
        id: String(row.id),
        senderId: String(row.sender_id),
        text,
        imageUrl: null,
        createdAt: safeCreatedAt,
        deliveredAt: row.delivered_at ?? row.created_at ?? new Date(safeCreatedAt).toISOString(),
        isRead: Boolean(row.is_read || row.read_at),
        readAt: row.read_at ?? null,
        editedAt: row.edited_at ?? null,
        isDeleted,
        isPinned: isDeleted ? false : Boolean(row.is_pinned),
        replyToId: row.reply_to_id ? String(row.reply_to_id) : null,
        anomalyTriggered: anomalyScan.triggered,
        anomalyTriggers: anomalyScan.matchedTriggers,
        scamWarningTriggered: scamScan.detected,
      };
    });
  } catch (err) {
    console.error(
      '[Karşılaş Supabase] fetchMatchMessagesFromSupabase exception:',
      formatSafeErrorLog(err)
    );
    return null;
  }
}

export async function sendMessageToSupabase(params: {
  matchId: string;
  senderId: string;
  body: string;
  replyToId?: string | null;
  signal?: AbortSignal;
}): Promise<{ ok: boolean; id?: string; deliveredAt?: string; code?: string; error?: string }> {
  const senderUuid = toSupabaseUuid(params.senderId);
  if (!senderUuid) return { ok: false, error: 'Oturum bilgisi bulunamadı.' };
  try {
    const nowIso = new Date().toISOString();
    const safeBody =
      typeof params.body === 'string' ? sanitizeDisplayUnicode(params.body).trim() : '';
    if (!safeBody) return { ok: false, error: 'Boş mesaj gönderilemez.' };
    if (safeBody.length > MAX_CHAT_MESSAGE_BODY_LENGTH) {
      return { ok: false, error: `Mesaj en fazla ${MAX_CHAT_MESSAGE_BODY_LENGTH} karakter olabilir.` };
    }

    const payload: Record<string, unknown> = {
      match_id: params.matchId,
      sender_id: senderUuid,
      body: safeBody,
      delivered_at: nowIso,
      is_read: false,
      read_at: null,
      ...(params.replyToId ? { reply_to_id: params.replyToId } : {}),
    };

    const knownMissingMessageCols = getKnownMissingCols('messages');
    if (knownMissingMessageCols) {
      for (const col of knownMissingMessageCols) {
        if (col in payload && col !== 'match_id' && col !== 'sender_id' && col !== 'body') {
          delete payload[col];
        }
      }
    }

    for (let attempt = 0; attempt < 6; attempt++) {
      if (params.signal?.aborted) {
        return {
          ok: false,
          error: 'Mesaj zaman aşımına uğradı. Bağlantını kontrol edip tekrar dene.',
        };
      }

      let insertQuery = supabase.from('messages').insert(payload).select('id');
      if (params.signal) {
        insertQuery = insertQuery.abortSignal(params.signal);
      }

      const { data, error } = await insertQuery.single();

      if (!error) {
        return {
          ok: true,
          id: data?.id ? String(data.id) : undefined,
          deliveredAt: nowIso,
        };
      }

      if (params.signal?.aborted) {
        return {
          ok: false,
          error: 'Mesaj zaman aşımına uğradı. Bağlantını kontrol edip tekrar dene.',
        };
      }

      if (isRateLimitError(error)) {
        return {
          ok: false,
          code: error.code ? String(error.code) : undefined,
          error: RATE_LIMIT_COOLDOWN_MESSAGE,
        };
      }

      const missingCol = parseMissingColumnFromPostgrestError(error.message);
      if (
        missingCol &&
        missingCol in payload &&
        missingCol !== 'match_id' &&
        missingCol !== 'sender_id' &&
        missingCol !== 'body'
      ) {
        rememberMissingColumn('messages', missingCol);
        delete payload[missingCol];
        continue;
      }

      console.error('[Karşılaş Supabase] sendMessageToSupabase error:', error.message);
      return {
        ok: false,
        code: error.code ? String(error.code) : undefined,
        error: extractTurkishRpcError(error, 'Mesaj gönderilemedi. Lütfen tekrar dene.'),
      };
    }

    return { ok: false, error: 'Mesaj gönderilemedi.' };
  } catch (err) {
    if (params.signal?.aborted) {
      return {
        ok: false,
        error: 'Mesaj zaman aşımına uğradı. Bağlantını kontrol edip tekrar dene.',
      };
    }
    console.error('[Karşılaş Supabase] sendMessageToSupabase exception:', formatSafeErrorLog(err));
    return {
      ok: false,
      error: extractTurkishRpcError(err, 'Mesaj gönderilemedi.'),
    };
  }
}

export async function editMessageRpc(
  messageId: string,
  newBody: string
): Promise<{ ok: boolean; error?: string }> {
  const trimmed = sanitizeDisplayUnicode(newBody).trim();
  if (!messageId || !trimmed) return { ok: false, error: 'Mesaj metni boş olamaz.' };
  if (trimmed.length > MAX_CHAT_MESSAGE_BODY_LENGTH) {
    return { ok: false, error: `Mesaj en fazla ${MAX_CHAT_MESSAGE_BODY_LENGTH} karakter olabilir.` };
  }
  try {
    const { error } = await supabase.rpc('edit_message', {
      p_message_id: messageId,
      p_new_body: trimmed,
    });
    if (error) {
      return { ok: false, error: extractTurkishRpcError(error, 'Mesaj düzenlenemedi.') };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: extractTurkishRpcError(err, 'Mesaj düzenlenemedi.') };
  }
}

export async function deleteMessageRpc(
  messageId: string
): Promise<{ ok: boolean; error?: string }> {
  if (!messageId) return { ok: false, error: 'Mesaj kimliği eksik.' };
  try {
    const { error } = await supabase.rpc('delete_message', {
      p_message_id: messageId,
    });
    if (error) {
      return { ok: false, error: extractTurkishRpcError(error, 'Mesaj silinemedi.') };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: extractTurkishRpcError(err, 'Mesaj silinemedi.') };
  }
}

export async function togglePinMessageRpc(
  messageId: string
): Promise<{ ok: boolean; error?: string }> {
  if (!messageId) return { ok: false, error: 'Mesaj kimliği eksik.' };
  try {
    const { error } = await supabase.rpc('toggle_pin_message', {
      p_message_id: messageId,
    });
    if (error) {
      return { ok: false, error: extractTurkishRpcError(error, 'Sabitleme güncellenemedi.') };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: extractTurkishRpcError(err, 'Sabitleme güncellenemedi.') };
  }
}

export async function setMatchThemeRpc(
  matchId: string,
  theme: string
): Promise<{ ok: boolean; error?: string }> {
  if (!matchId || !theme.trim()) return { ok: false, error: 'Tema seçimi geçersiz.' };
  try {
    const { error } = await supabase.rpc('set_match_theme', {
      p_match_id: matchId,
      p_theme: theme.trim(),
    });
    if (error) {
      return { ok: false, error: extractTurkishRpcError(error, 'Sohbet teması güncellenemedi.') };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: extractTurkishRpcError(err, 'Sohbet teması güncellenemedi.') };
  }
}

export async function markIncomingMessagesReadInSupabase(
  matchId: string,
  currentUserId: string
): Promise<{ ok: boolean; readAt?: string; error?: string }> {
  const currentUuid = toSupabaseUuid(currentUserId);
  if (!currentUuid || !matchId) return { ok: false, error: 'Eksik oturum veya sohbet bilgisi.' };
  try {
    const nowIso = new Date().toISOString();

    // Primary hardened path: `mark_match_messages_read(p_match_id)` RPC
    const { error: rpcError } = await supabase.rpc('mark_match_messages_read', {
      p_match_id: matchId,
    });
    if (!rpcError) {
      return { ok: true, readAt: nowIso };
    }
    if (isRateLimitError(rpcError)) {
      return { ok: false, error: RATE_LIMIT_COOLDOWN_MESSAGE };
    }
    if (!isMissingRpcFunctionError(rpcError)) {
      return {
        ok: false,
        error: extractTurkishRpcError(rpcError, 'Okundu bilgisi güncellenemedi.'),
      };
    }

    // Zero-downtime fallback ONLY if `mark_match_messages_read` RPC is not yet deployed
    const payload: Record<string, unknown> = {
      is_read: true,
      read_at: nowIso,
    };

    for (let attempt = 0; attempt < 4; attempt++) {
      let query = supabase
        .from('messages')
        .update(payload)
        .eq('match_id', matchId)
        .neq('sender_id', currentUuid);

      if ('is_read' in payload) {
        query = query.eq('is_read', false);
      }

      const { error } = await query;
      if (!error) {
        return { ok: true, readAt: nowIso };
      }

      if (isRateLimitError(error)) {
        return { ok: false, error: RATE_LIMIT_COOLDOWN_MESSAGE };
      }

      const missingCol = parseMissingColumnFromPostgrestError(error.message);
      if (missingCol && missingCol in payload) {
        delete payload[missingCol];
        if (Object.keys(payload).length === 0) {
          return { ok: true, readAt: nowIso };
        }
        continue;
      }

      return { ok: false, error: extractTurkishRpcError(error, 'Okundu bilgisi güncellenemedi.') };
    }

    return { ok: true, readAt: nowIso };
  } catch (err) {
    return {
      ok: false,
      error: extractTurkishRpcError(err, 'Okundu bilgisi güncellenemedi.'),
    };
  }
}

/**
 * Standard Report RPC: `create_user_report({ p_reported_id, p_match_id, p_reason, p_details, p_also_block })`
 */
export async function reportUserInSupabase(params: {
  reporterId?: string;
  targetId: string;
  matchId?: string | null;
  reason: string;
  details?: string | null;
  alsoBlock?: boolean;
}): Promise<{ ok: boolean; data?: unknown; error?: string }> {
  const targetUuid = toSupabaseUuid(params.targetId);
  if (!targetUuid) return { ok: false, error: 'Kullanıcı kimliği eksik.' };
  if (isSelfInteraction(params.reporterId, targetUuid)) {
    return { ok: false, error: SELF_INTERACTION_ERROR_MESSAGE };
  }

  const lockKey = `create_user_report:${targetUuid}:${params.matchId ?? ''}`;
  if (!serviceRpcLock.acquire(lockKey)) {
    return { ok: false, error: IN_FLIGHT_DUPLICATE_ERROR };
  }

  const cleanDetails = (params.details ?? '').trim().slice(0, 1000) || null;
  const alsoBlock = Boolean(params.alsoBlock);
  try {
    const { data, error } = await supabase.rpc('create_user_report', {
      p_reported_id: targetUuid,
      p_match_id: params.matchId ?? null,
      p_reason: params.reason,
      p_details: cleanDetails,
      p_also_block: alsoBlock,
    });
    if (error) {
      console.error('[Karşılaş Supabase] create_user_report RPC error:', formatSafeErrorLog(error));
      return {
        ok: false,
        error: extractTurkishRpcError(error, 'Şikayet gönderilemedi.'),
      };
    }
    if (
      data &&
      typeof data === 'object' &&
      'ok' in data &&
      (data as { ok?: unknown }).ok === false
    ) {
      const rpcErr =
        typeof (data as { error?: unknown }).error === 'string'
          ? ((data as { error?: string }).error ?? '').trim()
          : '';
      const message = isRateLimitError(rpcErr)
        ? RATE_LIMIT_COOLDOWN_MESSAGE
        : rpcErr || 'Şikayet gönderilemedi.';
      console.error('[Karşılaş Supabase] create_user_report RPC rejected:', formatSafeErrorLog(data));
      return { ok: false, error: message };
    }
    return { ok: true, data };
  } catch (err) {
    console.error('[Karşılaş Supabase] create_user_report exception:', formatSafeErrorLog(err));
    return {
      ok: false,
      error: extractTurkishRpcError(err, 'Şikayet gönderilemedi.'),
    };
  } finally {
    serviceRpcLock.release(lockKey);
  }
}

export interface BlockedUserRecord {
  id: string;
  displayName: string;
  avatarUrl: string | null;
  areaLabel: string;
  createdAt?: string | null;
}

export function resolveBlockedUserDisplayName(
  profile?: {
    display_name?: string | null;
    nickname?: string | null;
    full_name?: string | null;
  } | null,
  cachedName?: string | null
): string {
  const fromProfile =
    (profile?.nickname ?? '').trim() ||
    (profile?.display_name ?? '').trim() ||
    (profile?.full_name ?? '').trim();
  if (fromProfile) return fromProfile;
  const fromCache = (cachedName ?? '').trim();
  if (fromCache && fromCache !== 'Engellenen Kullanıcı') return fromCache;
  return 'Engellenen Kullanıcı';
}

export function buildBlockedUsersSummary(
  blockedIds: readonly string[],
  blockedRecords: Readonly<Record<string, BlockedUserRecord>>,
  activeProfiles: readonly Pick<NearbyProfileRecord, 'id' | 'firstName' | 'areaLabel' | 'photos'>[],
  activeMatches: readonly Pick<MatchThread, 'profileId' | 'displayName' | 'avatarSrc'>[]
): Array<{ id: string; displayName: string; areaLabel: string; avatarUrl: string | null }> {
  return blockedIds.map((id) => {
    const rec = blockedRecords[id];
    const foundProfile = activeProfiles.find((p) => p.id === id);
    const foundMatch = activeMatches.find((m) => m.profileId === id);

    const candidateName =
      (rec?.displayName && rec.displayName !== 'Engellenen Kullanıcı' ? rec.displayName : '') ||
      foundProfile?.firstName?.trim() ||
      foundMatch?.displayName?.trim() ||
      rec?.displayName?.trim() ||
      'Engellenen Kullanıcı';

    const avatarUrl =
      rec?.avatarUrl ??
      foundProfile?.photos?.[0]?.src ??
      foundMatch?.avatarSrc ??
      null;

    const areaLabel = rec?.areaLabel || foundProfile?.areaLabel || '';

    return {
      id,
      displayName: candidateName,
      areaLabel,
      avatarUrl,
    };
  });
}

/**
 * Standard Block RPC: `block_user({ p_target_user_id })`.
 * Uses ONLY the single server-side RPC (no direct inserts into `user_blocks`/`blocks_reports`
 * and no direct deletes on `matches`).
 */
export async function blockUserInSupabase(params: {
  reporterId?: string;
  targetId: string;
  matchId?: string;
}): Promise<{ ok: boolean; data?: unknown; error?: string }> {
  const targetUuid = toSupabaseUuid(params.targetId);
  if (!targetUuid) return { ok: false, error: 'Kullanıcı kimliği eksik.' };
  if (isSelfInteraction(params.reporterId, targetUuid)) {
    return { ok: false, error: SELF_INTERACTION_ERROR_MESSAGE };
  }
  const lockKey = `block_user:${targetUuid}`;
  if (!serviceRpcLock.acquire(lockKey)) {
    return { ok: false, error: IN_FLIGHT_DUPLICATE_ERROR };
  }
  try {
    const { data, error } = await supabase.rpc('block_user', {
      p_target_user_id: targetUuid,
    });
    if (error) {
      console.error('[Karşılaş Supabase] block_user RPC error:', formatSafeErrorLog(error));
      return {
        ok: false,
        error: extractTurkishRpcError(error, 'Kullanıcı engellenemedi.'),
      };
    }
    if (
      data &&
      typeof data === 'object' &&
      'ok' in data &&
      (data as { ok?: unknown }).ok === false
    ) {
      const rpcErr =
        typeof (data as { error?: unknown }).error === 'string'
          ? ((data as { error?: string }).error ?? '').trim()
          : '';
      const message = isRateLimitError(rpcErr)
        ? RATE_LIMIT_COOLDOWN_MESSAGE
        : rpcErr || 'Kullanıcı engellenemedi.';
      console.error('[Karşılaş Supabase] block_user RPC rejected:', formatSafeErrorLog(data));
      return { ok: false, error: message };
    }
    return { ok: true, data };
  } catch (err) {
    console.error('[Karşılaş Supabase] block_user exception:', formatSafeErrorLog(err));
    return {
      ok: false,
      error: extractTurkishRpcError(err, 'Kullanıcı engellenemedi.'),
    };
  } finally {
    serviceRpcLock.release(lockKey);
  }
}

/**
 * Standard Unblock RPC: `unblock_user({ p_target_user_id })`.
 * Uses ONLY the single server-side RPC (no direct deletes on `user_blocks`/`blocks_reports`).
 */
export async function unblockUserInSupabase(
  _blockerId: string,
  blockedId: string
): Promise<{ ok: boolean; data?: unknown; error?: string }> {
  const targetUuid = toSupabaseUuid(blockedId);
  if (!targetUuid) return { ok: false, error: 'Kullanıcı kimliği eksik.' };
  const actorUid = toSupabaseUuid(_blockerId) ?? (await getCurrentSessionUserId());
  if (isSelfInteraction(actorUid, targetUuid)) {
    return { ok: false, error: SELF_INTERACTION_ERROR_MESSAGE };
  }
  try {
    const { data, error } = await supabase.rpc('unblock_user', {
      p_target_user_id: targetUuid,
    });
    if (error) {
      console.error('[Karşılaş Supabase] unblock_user RPC error:', formatSafeErrorLog(error));
      return {
        ok: false,
        error: extractTurkishRpcError(error, 'Engel kaldırılamadı.'),
      };
    }
    if (
      data &&
      typeof data === 'object' &&
      'ok' in data &&
      (data as { ok?: unknown }).ok === false
    ) {
      const rpcErr =
        typeof (data as { error?: unknown }).error === 'string'
          ? ((data as { error?: string }).error ?? '').trim()
          : '';
      const message = extractTurkishRpcError(rpcErr, 'Engel kaldırılamadı.');
      console.error('[Karşılaş Supabase] unblock_user RPC rejected:', formatSafeErrorLog(data));
      return { ok: false, error: message };
    }
    return { ok: true, data };
  } catch (err) {
    console.error('[Karşılaş Supabase] unblock_user exception:', formatSafeErrorLog(err));
    return {
      ok: false,
      error: extractTurkishRpcError(err, 'Engel kaldırılamadı.'),
    };
  }
}

/**
 * Fetches all users blocked by the current user ONLY via `get_my_blocked_users()` RPC.
 * Never queries `blocks_reports` or `user_blocks` directly, and never returns rows where
 * `blocked_id === currentUserId`.
 */
export async function fetchBlockedUsersFromSupabase(
  userId: string
): Promise<BlockedUserRecord[] | null> {
  const supabaseUserId = toSupabaseUuid(userId);
  if (!supabaseUserId) return null;

  try {
    const { data: rpcData, error: rpcError } = await supabase.rpc('get_my_blocked_users');
    if (rpcError) {
      console.error(
        '[Karşılaş Supabase] get_my_blocked_users RPC error:',
        formatSafeErrorLog(rpcError)
      );
      return null;
    }
    if (!Array.isArray(rpcData)) {
      return [];
    }

    const filtered = filterSelfOutOfBlockedUserRows(
      rpcData as Array<{
        blocked_id?: string | null;
        target_user_id?: string | null;
        user_id?: string | null;
        display_name?: string | null;
        nickname?: string | null;
        full_name?: string | null;
        avatar_url?: string | null;
        created_at?: string | null;
      }>,
      supabaseUserId
    );

    return filtered.map(({ id, row }) => ({
      id,
      displayName: resolveBlockedUserDisplayName(row),
      avatarUrl: resolveAvatarUrl(row.avatar_url),
      areaLabel: '',
      createdAt: row.created_at ?? null,
    }));
  } catch (err) {
    console.error('[Karşılaş Supabase] get_my_blocked_users exception:', formatSafeErrorLog(err));
    return null;
  }
}

export async function fetchBlockedUserIdsFromSupabase(userId: string): Promise<string[] | null> {
  const records = await fetchBlockedUsersFromSupabase(userId);
  if (!records) return null;
  return records.map((rec) => rec.id);
}

/**
 * Fetches all peer user IDs that have a block relationship with the current user
 * in EITHER direction via SECURITY DEFINER RPCs (`get_my_blocked_peer_ids`, with
 * fallback to `get_my_blocked_users` + `get_my_match_block_states`).
 */
export async function fetchAllBlockedPeerIdsFromSupabase(userId: string): Promise<string[]> {
  const supabaseUserId = toSupabaseUuid(userId);
  if (!supabaseUserId) return [];

  try {
    const { data: rpcData, error: rpcError } = await supabase.rpc('get_my_blocked_peer_ids');
    if (!rpcError && Array.isArray(rpcData)) {
      const peers = new Set<string>();
      for (const row of rpcData as Array<string | { peer_id?: string | null }>) {
        const id =
          typeof row === 'string'
            ? row.trim()
            : typeof row?.peer_id === 'string'
              ? row.peer_id.trim()
              : '';
        if (id && id !== supabaseUserId) peers.add(id);
      }
      return Array.from(peers);
    }
  } catch (err) {
    console.error('[Karşılaş Supabase] get_my_blocked_peer_ids exception:', formatSafeErrorLog(err));
  }

  const [myBlocked, blockStates] = await Promise.all([
    fetchBlockedUsersFromSupabase(supabaseUserId),
    fetchMyMatchBlockStatesRpc(),
  ]);
  const peers = new Set<string>();
  for (const rec of myBlocked ?? []) {
    if (rec.id && rec.id !== supabaseUserId) peers.add(rec.id);
  }
  const fromMatches = extractBlockedPeerIdsFromMatchBlockStates(blockStates, supabaseUserId);
  for (const peerId of fromMatches.allBlockedPeerIds) {
    peers.add(peerId);
  }
  return Array.from(peers);
}

/**
 * Unified Report + Block via single `create_user_report(..., p_also_block: true)` RPC.
 */
export async function blockAndReportUserInSupabase(params: {
  reporterId?: string;
  targetId: string;
  reason: ReportCategoryId | string;
  details?: string | null;
  matchId?: string | null;
}): Promise<{ ok: boolean; error?: string }> {
  return reportUserInSupabase({
    reporterId: params.reporterId,
    targetId: params.targetId,
    matchId: params.matchId ?? null,
    reason: params.reason,
    details: params.details ?? null,
    alsoBlock: true,
  });
}

export async function deleteMyAccountViaApi(
  mode: 'full' | 'unregistered_only' = 'full'
): Promise<{ ok: boolean; status?: number; error?: string }> {
  try {
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    const accessToken = sessionData?.session?.access_token;
    if (sessionError || !accessToken) {
      return {
        ok: false,
        status: 401,
        error: 'Oturum doğrulanamadı. Lütfen tekrar giriş yapıp dene.',
      };
    }

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 15_000) : null;
    let response: Response;
    try {
      response = await fetch('/api/account/delete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ mode }),
        signal: controller?.signal,
      });
    } finally {
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
      }
    }

    const payload = (await response.json().catch(() => null)) as
      | { deleted?: boolean; error?: string }
      | null;

    if (!response.ok || payload?.deleted !== true) {
      return {
        ok: false,
        status: response.status,
        error:
          payload?.error?.trim() ||
          'Hesabın kalıcı olarak silinemedi. Lütfen tekrar dene.',
      };
    }

    return { ok: true, status: response.status };
  } catch {
    return {
      ok: false,
      error: 'Sunucuya ulaşılamadı. Bağlantını kontrol edip tekrar dene.',
    };
  }
}

export async function deleteAccountProfileAndSignOut(
  userId: string
): Promise<{ ok: boolean; error?: string }> {
  const supabaseUserId = toSupabaseUuid(userId);
  if (!supabaseUserId) {
    return { ok: false, error: 'Geçerli bir hesap oturumu bulunamadı.' };
  }

  // Best-effort turn radar visibility off and clear browser push subscription before server-side deletion
  try {
    await setRadarVisibilityRpc({ visible: false });
  } catch {
    // non-fatal; server delete_my_account clears location rows
  }

  try {
    await unsubscribeFromPushNotifications(supabaseUserId);
  } catch {
    // non-fatal; browser may not support push or subscription may already be gone
  }

  const apiRes = await deleteMyAccountViaApi('full');
  if (!apiRes.ok) {
    // Strictly do NOT fall back to silent local sign-out if /api/account/delete failed
    return {
      ok: false,
      error: apiRes.error ?? 'Hesabın kalıcı olarak silinemedi. Lütfen tekrar dene.',
    };
  }

  clearStartupCache();
  resetCentralizedSessionGate();
  try {
    await supabase.auth.signOut();
  } catch {
    // ignore signOut failure after server-side auth.users deletion
  }
  return { ok: true };
}
