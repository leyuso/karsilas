import { supabase } from '../lib/supabase';
import { auth as firebaseAuth } from '../lib/firebase';
import type {
  BlindZone,
  ChatMessage,
  CurrentUserProfile,
  Gender,
  IntentId,
  MatchThread,
  NearbyProfileRecord,
  RadiusMeters,
  ReportCategoryId,
} from '../types/radar';
import {
  findPresetAvatar,
  formatPostgisPointWkt,
  formatPresetAvatarValue,
  getDefaultAvatarForGender,
} from './complianceService';
import { MATCH_TTL_MS } from './radarService';
import {
  computeAdultAgeFromBirthDate,
  mapNearbyUsersRpcRows,
  normalizeProfileGender,
  normalizeProfileIntent,
  normalizeRadiusMeters,
  parseMissingColumnFromPostgrestError,
  parseNearbyProfilesRpcData,
  sanitizeProfilePhotoUrls,
  type RawSupabaseProfileRow,
} from './radarDiscoveryService';
import { resolveAvatarUrl } from './avatarUrlService';
import { sanitizeChatImageUrl } from './chatPhotoService';
import { detectScamOrOffPlatformContent, scanMessageForAnomaly } from './trustSafetyService';
import {
  cacheUserNickname,
  getCachedUserNickname,
  resolveNonEmptyNickname,
  toSupabaseUuid,
} from '../utils/userId';

const normalizeIntent = normalizeProfileIntent;
export const normalizeGender = normalizeProfileGender;

export type SupabaseProfileRow = RawSupabaseProfileRow;

/**
 * Resolves a guaranteed non-empty nickname for a Supabase user UUID, using explicit
 * form/profile candidates first, then Firebase displayName, then cached nickname, then 'Kullanıcı'.
 */
export function resolveProfileNickname(
  userId: string,
  candidates?: {
    formNickname?: string | null;
    profileNickname?: string | null;
    fullName?: string | null;
    displayName?: string | null;
  }
): string {
  const safe = resolveNonEmptyNickname({
    formNickname: candidates?.formNickname,
    profileNickname: candidates?.profileNickname,
    fullName: candidates?.fullName,
    displayName: candidates?.displayName,
    firebaseDisplayName: firebaseAuth.currentUser?.displayName,
    cachedNickname: getCachedUserNickname(userId),
  });
  cacheUserNickname(userId, safe);
  return safe;
}

/**
 * Executes an upsert/update against `public.profiles`, always logging Supabase errors
 * clearly to `console.error`. If a column is not yet present in the remote schema,
 * strips only that column and retries so valid presence fields still persist cleanly.
 */
async function executeProfileWrite(
  mode: 'upsert' | 'update',
  userId: string,
  initialPayload: Record<string, unknown>
): Promise<{ ok: boolean; error?: string }> {
  const supabaseUserId = toSupabaseUuid(userId);
  if (!supabaseUserId) {
    return { ok: false, error: 'Geçerli kullanıcı kimliği bulunamadı.' };
  }

  const payload: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(initialPayload)) {
    if (value !== undefined) {
      payload[key] = key === 'id' ? supabaseUserId : value;
    }
  }
  if (mode === 'upsert') {
    payload.id = supabaseUserId;
  }

  // Always guarantee a non-empty `nickname` on EVERY profiles upsert or update
  // so PostgreSQL NOT NULL constraints on `profiles.nickname` can never fail.
  const rawNickname = typeof payload.nickname === 'string' ? payload.nickname : null;
  const rawFullName = typeof payload.full_name === 'string' ? payload.full_name : null;
  const rawDisplayName = typeof payload.display_name === 'string' ? payload.display_name : null;
  payload.nickname = resolveProfileNickname(supabaseUserId, {
    formNickname: rawNickname,
    fullName: rawFullName,
    displayName: rawDisplayName,
  });

  for (let attempt = 0; attempt < 12; attempt++) {
    const query =
      mode === 'upsert'
        ? supabase.from('profiles').upsert(payload, { onConflict: 'id' })
        : supabase.from('profiles').update(payload).eq('id', supabaseUserId);

    const { error } = await query;
    if (!error) {
      return { ok: true };
    }

    console.error(`[Karşılaş Supabase] profiles ${mode} error:`, {
      code: error.code,
      message: error.message,
      details: error.details,
      hint: error.hint,
    });

    const missingCol = parseMissingColumnFromPostgrestError(error.message);
    if (missingCol && missingCol in payload && missingCol !== 'id' && missingCol !== 'nickname') {
      delete payload[missingCol];
      if (Object.keys(payload).length === 0) {
        return { ok: false, error: error.message };
      }
      continue;
    }

    return { ok: false, error: error.message };
  }

  return { ok: false, error: 'Profil kaydedilemedi (şema uyuşmazlığı).' };
}

export async function ensureUserProfileUpsert(params: {
  userId: string;
  nickname: string;
  birthDate?: string;
  age?: number;
  gender?: Gender;
  profession?: string;
  category?: IntentId;
  statusNote?: string;
  avatarUrl?: string | null;
  avatarId?: string | null;
  photos?: string[];
  radiusMeters?: RadiusMeters;
  selectiveVisibility?: boolean;
  theme?: string;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const supabaseUserId = toSupabaseUuid(params.userId);
    const cleanName = resolveProfileNickname(supabaseUserId, {
      formNickname: params.nickname,
    });
    const cleanNote = params.statusNote?.trim() || null;
    const safeRadius = normalizeRadiusMeters(params.radiusMeters);
    const parsedAge =
      typeof params.age === 'number' && params.age >= 18 && params.age < 120
        ? Math.round(params.age)
        : (computeAdultAgeFromBirthDate(params.birthDate) ?? null);

    const hasPhotoArgs =
      params.photos !== undefined ||
      params.avatarUrl !== undefined ||
      params.avatarId !== undefined;
    const cleanPhotos = hasPhotoArgs
      ? sanitizeProfilePhotoUrls(params.photos ?? [], params.avatarUrl ?? null)
      : undefined;
    const presetAvatar = findPresetAvatar(params.avatarId) ?? findPresetAvatar(params.avatarUrl);
    const persistedAvatarUrl = hasPhotoArgs
      ? presetAvatar
        ? formatPresetAvatarValue(presetAvatar.id)
        : cleanPhotos?.[0] ?? null
      : undefined;
    const persistedAvatarId = hasPhotoArgs ? (presetAvatar ? presetAvatar.id : null) : undefined;

    return await executeProfileWrite('upsert', supabaseUserId, {
      id: supabaseUserId,
      nickname: cleanName,
      age: parsedAge,
      birth_date: params.birthDate || null,
      profession: params.profession?.trim() || null,
      category: params.category ?? 'coffee',
      bio: cleanNote,
      status_note: cleanNote,
      avatar_id: persistedAvatarId,
      avatar_url: persistedAvatarUrl,
      photos: cleanPhotos,
      gender: params.gender ?? null,
      radius_meters: safeRadius,
      selective_visibility: params.selectiveVisibility,
      theme: params.theme,
      updated_at: new Date().toISOString(),
    });
  } catch (err) {
    console.error('[Karşılaş Supabase] ensureUserProfileUpsert exception:', err);
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Profil eşitlenemedi.',
    };
  }
}

/**
 * Instant auto-save helper for individual profile selections (gender, category, preset avatar,
 * radar radius, selective visibility, theme). Always includes a guaranteed non-empty `nickname`.
 */
export async function patchUserProfileFieldsInSupabase(params: {
  userId: string;
  nickname?: string | null;
  gender?: Gender | null;
  category?: IntentId;
  avatarId?: string | null;
  avatarUrl?: string | null;
  photos?: string[];
  radiusMeters?: RadiusMeters;
  selectiveVisibility?: boolean;
  theme?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const supabaseUserId = toSupabaseUuid(params.userId);
  if (!supabaseUserId) {
    return { ok: false, error: 'Kullanıcı oturumu bulunamadı.' };
  }

  const safeNickname = resolveProfileNickname(supabaseUserId, {
    formNickname: params.nickname,
  });

  const payload: Record<string, unknown> = {
    id: supabaseUserId,
    nickname: safeNickname,
    updated_at: new Date().toISOString(),
  };

  if (params.gender !== undefined) payload.gender = params.gender;
  if (params.category !== undefined) payload.category = params.category;
  if (params.avatarId !== undefined) payload.avatar_id = params.avatarId;
  if (params.avatarUrl !== undefined) payload.avatar_url = params.avatarUrl;
  if (params.photos !== undefined) payload.photos = sanitizeProfilePhotoUrls(params.photos);
  if (params.radiusMeters !== undefined) {
    payload.radius_meters = normalizeRadiusMeters(params.radiusMeters);
  }
  if (params.selectiveVisibility !== undefined) {
    payload.selective_visibility = params.selectiveVisibility;
  }
  if (params.theme !== undefined) {
    payload.theme = params.theme;
  }

  return executeProfileWrite('upsert', supabaseUserId, payload);
}

/**
 * Immediately persists the user's ordered permanent photo URLs (`photos`, max 3)
 * and primary cover (`avatar_url = photos[0] || null`) to `public.profiles`.
 * Always includes a guaranteed non-empty `nickname`.
 */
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

  try {
    const { data: sessionData } = await supabase.auth.getSession();
    if (sessionData.session) {
      await supabase.auth.updateUser({
        data: {
          photo_urls: cleanPhotos,
        },
      });
    }
  } catch {
    // non-fatal metadata sync
  }

  return { ok: true, avatarUrl, photos: cleanPhotos };
}

/**
 * Persists the current user's live GPS coordinates & Radar visibility directly via the
 * Firebase-compatible `upsert_my_location` Supabase RPC (`p_user_id`, `p_lat`, `p_lng`,
 * `p_radius_meters`, `p_nickname`). Does NOT depend on `auth.uid()`.
 * When `isVisible` is false, persists hidden status with a guaranteed non-empty `nickname`.
 */
export async function persistUserLocationToProfiles(params: {
  userId: string;
  lat: number;
  lng: number;
  isVisible: boolean;
  radiusMeters?: RadiusMeters;
  nickname?: string | null;
}): Promise<{ ok: boolean; error?: string }> {
  const supabaseUserId = toSupabaseUuid(params.userId);
  if (!supabaseUserId) {
    return { ok: false, error: 'Kullanıcı oturumu bulunamadı.' };
  }
  if (!Number.isFinite(params.lat) || !Number.isFinite(params.lng)) {
    return { ok: false, error: 'Geçersiz konum koordinatları.' };
  }

  const safeRadius = normalizeRadiusMeters(params.radiusMeters ?? 500);
  const safeNickname = resolveProfileNickname(supabaseUserId, {
    formNickname: params.nickname,
  });

  if (!params.isVisible) {
    return executeProfileWrite('upsert', supabaseUserId, {
      id: supabaseUserId,
      nickname: safeNickname,
      latitude: params.lat,
      longitude: params.lng,
      is_visible: false,
      radius_meters: safeRadius,
      last_seen: new Date().toISOString(),
    });
  }

  try {
    const { error } = await supabase.rpc('upsert_my_location', {
      p_user_id: supabaseUserId,
      p_lat: params.lat,
      p_lng: params.lng,
      p_radius_meters: safeRadius,
      p_nickname: safeNickname,
    });

    if (error) {
      console.error('[Karşılaş Supabase] upsert_my_location RPC error:', error);
      return { ok: false, error: error.message };
    }

    return { ok: true };
  } catch (err) {
    console.error('[Karşılaş Supabase] upsert_my_location exception:', err);
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Konum kaydedilemedi.',
    };
  }
}

/**
 * Persists the current user's live GPS location via `upsert_my_location` RPC.
 */
export async function upsertUserLocationRpc(
  lat: number,
  lng: number,
  options?: { userId?: string; isVisible?: boolean; radiusMeters?: RadiusMeters; nickname?: string | null }
): Promise<{ ok: boolean; error?: string }> {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { ok: false, error: 'Geçersiz konum koordinatları.' };
  }

  const resolvedId = options?.userId || firebaseAuth.currentUser?.uid || '';
  if (!resolvedId) {
    return { ok: false, error: 'Kullanıcı oturumu bulunamadı.' };
  }

  return persistUserLocationToProfiles({
    userId: resolvedId,
    lat,
    lng,
    isVisible: options?.isVisible ?? true,
    radiusMeters: options?.radiusMeters,
    nickname: options?.nickname,
  });
}

export async function fetchUserProfileFromSupabase(
  userId: string
): Promise<SupabaseProfileRow | null> {
  const supabaseUserId = toSupabaseUuid(userId);
  if (!supabaseUserId) return null;
  try {
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', supabaseUserId)
      .maybeSingle();

    if (error) {
      console.error('[Karşılaş Supabase] fetchUserProfileFromSupabase error:', error);
      return null;
    }
    if (!data) return null;
    return data as SupabaseProfileRow;
  } catch (err) {
    console.error('[Karşılaş Supabase] fetchUserProfileFromSupabase exception:', err);
    return null;
  }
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

export async function updateUserProfileInSupabase(
  user: CurrentUserProfile,
  radiusMeters: RadiusMeters
): Promise<{ ok: boolean; error?: string }> {
  const supabaseUserId = toSupabaseUuid(user.id || firebaseAuth.currentUser?.uid || '');
  if (!supabaseUserId) {
    return { ok: false, error: 'Kullanıcı oturumu bulunamadı.' };
  }

  const resolvedPhotosArray = sanitizeProfilePhotoUrls(user.photos.map((p) => p.src));
  const selectedPreset =
    findPresetAvatar(user.selectedAvatarId) ??
    (resolvedPhotosArray.length === 0 ? findPresetAvatar(user.photos[0]?.src) : null);
  const resolvedPrimaryPhoto = selectedPreset
    ? formatPresetAvatarValue(selectedPreset.id)
    : resolvedPhotosArray[0] ?? null;
  const resolvedAvatarId = selectedPreset ? selectedPreset.id : null;
  const parsedAge =
    typeof user.age === 'number' && user.age >= 18 && user.age < 120
      ? Math.round(user.age)
      : (computeAdultAgeFromBirthDate(user.birthDate) ?? null);
  const cleanBio = user.liveNote.trim() || null;
  const safeNickname = resolveProfileNickname(supabaseUserId, {
    formNickname: user.firstName,
  });

  // Strictly persist directly to `public.profiles` FIRST so DB errors are never swallowed
  const dbRes = await executeProfileWrite('upsert', supabaseUserId, {
    id: supabaseUserId,
    nickname: safeNickname,
    age: parsedAge,
    birth_date: user.birthDate || null,
    profession: user.occupation?.trim() || null,
    category: user.intent,
    bio: cleanBio,
    status_note: cleanBio,
    avatar_id: resolvedAvatarId,
    avatar_url: resolvedPrimaryPhoto,
    photos: resolvedPhotosArray,
    gender: user.gender ?? null,
    radius_meters: normalizeRadiusMeters(radiusMeters),
    updated_at: new Date().toISOString(),
  });

  if (!dbRes.ok) {
    console.error('[Karşılaş Supabase] updateUserProfileInSupabase failed:', dbRes.error);
    return dbRes;
  }

  saveLocalUserPhotoUrls(supabaseUserId, resolvedPhotosArray);

  try {
    const { data: sessionData } = await supabase.auth.getSession();
    if (sessionData.session) {
      await supabase.auth.updateUser({
        data: {
          full_name: safeNickname,
          gender: user.gender ?? null,
          profession: user.occupation?.trim() || null,
          birth_date: user.birthDate ?? null,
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
 * (max 512x512, JPEG quality 0.8) so mobile uploads stay fast and lightweight.
 */
export async function compressImageFileToJpeg(file: File): Promise<{
  blob: Blob;
  dataUrl: string;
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

  const maxDim = 512;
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

  const compressedDataUrl = canvas.toDataURL('image/jpeg', 0.8);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => {
        if (result) resolve(result);
        else reject(new Error('Görsel sıkıştırılamadı.'));
      },
      'image/jpeg',
      0.8
    );
  });

  return { blob, dataUrl: compressedDataUrl };
}

/**
 * Compresses and uploads a user photo to Supabase Storage bucket `avatars`
 * at `${userId}/avatar-${Date.now()}.jpg` and returns its permanent public URL.
 * Never falls back to base64 or `blob:` URLs for database persistence.
 */
export async function uploadProfileAvatarToSupabase(
  userId: string,
  file: File,
  _useSupabaseStorage = true
): Promise<{ ok: boolean; publicUrl?: string; error?: string }> {
  const supabaseUserId = toSupabaseUuid(userId);
  if (!supabaseUserId) {
    return { ok: false, error: 'Fotoğraf yüklemek için oturum açık olmalıdır.' };
  }

  try {
    const { blob } = await compressImageFileToJpeg(file);
    const filePath = `${supabaseUserId}/avatar-${Date.now()}.jpg`;

    const { error: uploadError } = await supabase.storage
      .from('avatars')
      .upload(filePath, blob, {
        contentType: 'image/jpeg',
        upsert: true,
      });

    if (uploadError) {
      console.error('Supabase Storage avatars upload error:', uploadError);
      return {
        ok: false,
        error: 'Fotoğraf depolama alanına yüklenemedi. Lütfen tekrar dene.',
      };
    }

    const { data } = supabase.storage.from('avatars').getPublicUrl(filePath);
    const publicUrl = resolveAvatarUrl(data?.publicUrl);
    if (!publicUrl) {
      console.error('Supabase Storage avatars getPublicUrl returned empty URL for:', filePath);
      return { ok: false, error: 'Fotoğraf bağlantısı oluşturulamadı.' };
    }

    return { ok: true, publicUrl };
  } catch (err) {
    console.error('uploadProfileAvatarToSupabase exception:', err);
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Fotoğraf yüklenemedi.',
    };
  }
}

export async function uploadCompressedPhotoBlobToSupabase(
  userId: string,
  blob: Blob,
  _fallbackDataUrl: string,
  slotIndex = 0
): Promise<string | null> {
  const supabaseUserId = toSupabaseUuid(userId);
  if (!supabaseUserId) return null;
  try {
    const filePath = `${supabaseUserId}/avatar-${Date.now()}-${slotIndex}.jpg`;
    const { error: uploadError } = await supabase.storage
      .from('avatars')
      .upload(filePath, blob, {
        contentType: 'image/jpeg',
        upsert: true,
      });

    if (uploadError) {
      console.error('Supabase Storage avatars blob upload error:', uploadError);
      return null;
    }

    const { data } = supabase.storage.from('avatars').getPublicUrl(filePath);
    return resolveAvatarUrl(data?.publicUrl);
  } catch (err) {
    console.error('uploadCompressedPhotoBlobToSupabase exception:', err);
    return null;
  }
}

export async function clearMyLocationInSupabase(userId: string): Promise<void> {
  const supabaseUserId = toSupabaseUuid(userId);
  if (!supabaseUserId) return;
  const res = await executeProfileWrite('update', supabaseUserId, {
    is_visible: false,
    last_seen: new Date().toISOString(),
  });
  if (!res.ok) {
    console.error('clear profiles visibility error:', res.error);
  }
}

/**
 * Fetches nearby active users via the Firebase-compatible `get_nearby_profiles` Supabase RPC
 * (`{ p_user_id, p_lat, p_lng, p_radius_meters }`), which returns a JSONB array containing all
 * `public.profiles` columns plus `distance_meters`. Does NOT depend on `auth.uid()`.
 */
export async function fetchNearbyUsersViaRpc(params: {
  currentUserId: string;
  lat: number;
  lng: number;
  radiusMeters: RadiusMeters;
}): Promise<NearbyProfileRecord[]> {
  if (!Number.isFinite(params.lat) || !Number.isFinite(params.lng)) {
    return [];
  }

  const supabaseUserId = toSupabaseUuid(params.currentUserId || firebaseAuth.currentUser?.uid || '');
  if (!supabaseUserId) {
    return [];
  }

  const safeRadiusMeters = normalizeRadiusMeters(params.radiusMeters);

  try {
    const { data, error } = await supabase.rpc('get_nearby_profiles', {
      p_user_id: supabaseUserId,
      p_lat: params.lat,
      p_lng: params.lng,
      p_radius_meters: safeRadiusMeters,
    });

    if (error) {
      console.error('[Karşılaş Supabase] get_nearby_profiles RPC error:', error);
      return [];
    }

    const rpcRows = parseNearbyProfilesRpcData(data);
    if (rpcRows.length === 0) {
      return [];
    }

    return mapNearbyUsersRpcRows(rpcRows, {
      currentUserId: supabaseUserId,
    });
  } catch (err) {
    console.error('[Karşılaş Supabase] get_nearby_profiles exception:', err);
    return [];
  }
}

/**
 * Computes the accurate nearby active users count via `get_nearby_profiles` RPC
 * (using `toSupabaseUuid`, never relying on `auth.uid()`).
 */
export async function fetchNearbyActiveUsersCountRpc(params: {
  currentUserId?: string;
  lat: number;
  lng: number;
  radiusMeters: RadiusMeters;
  blockedIds?: string[];
}): Promise<number> {
  if (!Number.isFinite(params.lat) || !Number.isFinite(params.lng)) {
    return 0;
  }

  const supabaseUserId = toSupabaseUuid(params.currentUserId || firebaseAuth.currentUser?.uid || '');
  if (!supabaseUserId) {
    return 0;
  }

  const nearby = await fetchNearbyUsersViaRpc({
    currentUserId: supabaseUserId,
    lat: params.lat,
    lng: params.lng,
    radiusMeters: params.radiusMeters,
  });

  if (!params.blockedIds || params.blockedIds.length === 0) {
    return nearby.length;
  }

  const blockedSet = new Set(params.blockedIds.map((id) => toSupabaseUuid(id)));
  return nearby.filter((p) => !blockedSet.has(toSupabaseUuid(p.id))).length;
}

export async function swipeUserRpc(params: {
  currentUserId?: string;
  targetId: string;
  action: 'like' | 'pass';
}): Promise<{ ok: boolean; matched: boolean; matchId?: string }> {
  const targetUuid = toSupabaseUuid(params.targetId);
  const currentUuid = toSupabaseUuid(params.currentUserId || firebaseAuth.currentUser?.uid || '');
  if (!targetUuid) return { ok: false, matched: false };

  // 1. Try existing RPC first (works for native Supabase Auth users)
  try {
    const { data, error } = await supabase.rpc('swipe_user', {
      p_target_id: targetUuid,
      p_action: params.action,
    });

    if (!error) {
      const payload = (Array.isArray(data) ? data[0] : data) as
        | { matched?: boolean; match_id?: string }
        | null
        | undefined;

      return {
        ok: true,
        matched: Boolean(payload?.matched),
        matchId: payload?.match_id ? String(payload.match_id) : undefined,
      };
    }
  } catch {
    // Fall through to Firebase-Auth-compatible direct table writes below
  }

  // 2. Direct table fallback using deterministic `toSupabaseUuid` (no `auth.uid()` required)
  if (!currentUuid) {
    return { ok: false, matched: false };
  }

  try {
    const { error: swipeErr } = await supabase.from('swipes').upsert(
      {
        from_user: currentUuid,
        to_user: targetUuid,
        action: params.action,
      },
      { onConflict: 'from_user,to_user' }
    );

    if (swipeErr) {
      console.error('[Karşılaş Supabase] direct swipes upsert error:', swipeErr);
      return { ok: false, matched: false };
    }

    if (params.action !== 'like') {
      return { ok: true, matched: false };
    }

    const { data: reciprocal } = await supabase
      .from('swipes')
      .select('from_user')
      .eq('from_user', targetUuid)
      .eq('to_user', currentUuid)
      .eq('action', 'like')
      .maybeSingle();

    if (!reciprocal) {
      return { ok: true, matched: false };
    }

    const nowIso = new Date().toISOString();
    const { data: existingMatches } = await supabase
      .from('matches')
      .select('id, user_a, user_b, expires_at')
      .gt('expires_at', nowIso);

    if (Array.isArray(existingMatches)) {
      const existing = existingMatches.find(
        (m) =>
          (m.user_a === currentUuid && m.user_b === targetUuid) ||
          (m.user_a === targetUuid && m.user_b === currentUuid)
      );
      if (existing?.id) {
        return { ok: true, matched: true, matchId: String(existing.id) };
      }
    }

    const expiresAtIso = new Date(Date.now() + MATCH_TTL_MS).toISOString();
    const { data: created, error: matchErr } = await supabase
      .from('matches')
      .insert({
        user_a: currentUuid,
        user_b: targetUuid,
        expires_at: expiresAtIso,
      })
      .select('id')
      .maybeSingle();

    if (!matchErr && created?.id) {
      return { ok: true, matched: true, matchId: String(created.id) };
    }

    return { ok: true, matched: false };
  } catch (err) {
    console.error('[Karşılaş Supabase] swipe fallback exception:', err);
    return { ok: false, matched: false };
  }
}

export async function undoLastPassInSupabase(
  currentUserId: string,
  targetUserId: string
): Promise<void> {
  const fromUuid = toSupabaseUuid(currentUserId);
  const toUuid = toSupabaseUuid(targetUserId);
  if (!fromUuid || !toUuid) return;
  try {
    await supabase
      .from('swipes')
      .delete()
      .eq('from_user', fromUuid)
      .eq('to_user', toUuid)
      .eq('action', 'pass');
  } catch {
    // ignore transient error
  }
}

export async function fetchBlindZonesFromSupabase(
  userId: string
): Promise<BlindZone[] | null> {
  const supabaseUserId = toSupabaseUuid(userId);
  if (!supabaseUserId) return null;
  try {
    const { data, error } = await supabase
      .from('blind_zones')
      .select('id, label, radius_meters')
      .eq('user_id', supabaseUserId)
      .order('created_at', { ascending: false });

    if (error || !Array.isArray(data)) return null;

    return data.map((row) => {
      const label = String(row.label ?? 'Kör Bölge');
      const lower = label.toLocaleLowerCase('tr-TR');
      const category: 'home' | 'work' | 'other' = lower.includes('ev')
        ? 'home'
        : lower.includes('iş') || lower.includes('ofis')
          ? 'work'
          : 'other';

      return {
        id: String(row.id),
        label,
        category,
        radiusMeters: Number(row.radius_meters) || 250,
        enabled: true,
        simulatedInside: false,
      };
    });
  } catch {
    return null;
  }
}

export async function addBlindZoneInSupabase(params: {
  userId: string;
  label: string;
  radiusMeters: number;
  lat: number;
  lng: number;
}): Promise<{ ok: boolean; zone?: BlindZone; error?: string }> {
  const supabaseUserId = toSupabaseUuid(params.userId);
  if (!supabaseUserId) {
    return { ok: false, error: 'Kullanıcı oturumu bulunamadı.' };
  }
  const centerWkt = formatPostgisPointWkt(params.lat, params.lng);
  try {
    const { data, error } = await supabase
      .from('blind_zones')
      .insert({
        user_id: supabaseUserId,
        label: params.label.trim(),
        radius_meters: params.radiusMeters,
        center: centerWkt,
      })
      .select('id, label, radius_meters')
      .single();

    if (error || !data) {
      return { ok: false, error: error?.message || 'Kör bölge kaydedilemedi.' };
    }

    const lower = params.label.toLocaleLowerCase('tr-TR');
    return {
      ok: true,
      zone: {
        id: String(data.id),
        label: String(data.label),
        category: lower.includes('ev') ? 'home' : lower.includes('iş') ? 'work' : 'other',
        radiusMeters: Number(data.radius_meters) || params.radiusMeters,
        enabled: true,
        simulatedInside: false,
        centerWkt,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Kör bölge eklenemedi.',
    };
  }
}

export async function deleteBlindZoneInSupabase(zoneId: string): Promise<void> {
  try {
    await supabase.from('blind_zones').delete().eq('id', zoneId);
  } catch {
    // ignore
  }
}

export async function fetchActiveMatchesFromSupabase(
  currentUserId: string
): Promise<MatchThread[] | null> {
  const supabaseUserId = toSupabaseUuid(currentUserId);
  if (!supabaseUserId) return null;
  try {
    const nowIso = new Date().toISOString();
    const { data: matchRows, error } = await supabase
      .from('matches')
      .select('id, user_a, user_b, created_at, expires_at')
      .gt('expires_at', nowIso)
      .order('created_at', { ascending: false });

    if (error || !Array.isArray(matchRows)) return null;

    const myMatches = matchRows.filter(
      (row) => row.user_a === supabaseUserId || row.user_b === supabaseUserId
    );
    if (myMatches.length === 0) return [];

    const peerIds = Array.from(
      new Set(
        myMatches.map((row) =>
          row.user_a === supabaseUserId ? String(row.user_b) : String(row.user_a)
        )
      )
    );

    const { data: peerProfiles } = await supabase
      .from('profiles')
      .select('id, nickname, gender, category, status_note, avatar_url')
      .in('id', peerIds);

    const peerMap = new Map<string, SupabaseProfileRow>();
    for (const row of (peerProfiles ?? []) as SupabaseProfileRow[]) {
      peerMap.set(String(row.id), row);
    }

    const matchIds = myMatches.map((row) => String(row.id));
    const latestMsgByMatch = new Map<string, ChatMessage>();

    if (matchIds.length > 0) {
      type RawMessageRow = {
        id?: string;
        match_id?: string;
        sender_id?: string;
        body?: string | null;
        image_url?: string | null;
        created_at?: string | null;
      };

      const initialQuery = await supabase
        .from('messages')
        .select('id, match_id, sender_id, body, image_url, created_at')
        .in('match_id', matchIds)
        .order('created_at', { ascending: true });

      let rows: RawMessageRow[] | null = initialQuery.data as RawMessageRow[] | null;
      let queryError = initialQuery.error;

      if (queryError && parseMissingColumnFromPostgrestError(queryError.message) === 'image_url') {
        const fallbackQuery = await supabase
          .from('messages')
          .select('id, match_id, sender_id, body, created_at')
          .in('match_id', matchIds)
          .order('created_at', { ascending: true });
        rows = fallbackQuery.data as RawMessageRow[] | null;
        queryError = fallbackQuery.error;
      }

      if (!queryError && Array.isArray(rows)) {
        for (const raw of rows) {
          if (!raw.id || !raw.match_id) continue;
          const createdAt = raw.created_at ? Date.parse(raw.created_at) : Date.now();
          latestMsgByMatch.set(String(raw.match_id), {
            id: String(raw.id),
            senderId: String(raw.sender_id ?? ''),
            text: String(raw.body ?? ''),
            imageUrl: sanitizeChatImageUrl(raw.image_url),
            createdAt: Number.isFinite(createdAt) ? createdAt : Date.now(),
          });
        }
      }
    }

    return myMatches.map((row) => {
      const matchId = String(row.id);
      const peerId = row.user_a === supabaseUserId ? String(row.user_b) : String(row.user_a);
      const peer = peerMap.get(peerId);
      const peerGender = normalizeGender(peer?.gender);
      const createdMs = row.created_at ? Date.parse(row.created_at) : Date.now();
      const expiresMs = row.expires_at ? Date.parse(row.expires_at) : createdMs + MATCH_TTL_MS;
      const latestMsg = latestMsgByMatch.get(matchId);

      return {
        id: matchId,
        profileId: peerId,
        displayName: (peer?.nickname ?? '').trim() || 'Karşılaşma',
        avatarSrc:
          resolveAvatarUrl(peer?.avatar_url) || getDefaultAvatarForGender(peerGender).src,
        intent: normalizeIntent(peer?.category),
        quotedLiveNote: peer?.status_note || '',
        createdAt: Number.isFinite(createdMs) ? createdMs : Date.now(),
        expiresAt: Number.isFinite(expiresMs) ? expiresMs : Date.now() + MATCH_TTL_MS,
        unreadCount: 0,
        messages: latestMsg ? [latestMsg] : [],
        anomalyWarningActive: false,
        isSupabaseMatch: true,
      };
    });
  } catch {
    return null;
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
    };

    const initialQuery = await supabase
      .from('messages')
      .select('id, match_id, sender_id, body, image_url, created_at')
      .eq('match_id', matchId)
      .order('created_at', { ascending: true });

    let rows: RawMatchMessageRow[] | null = initialQuery.data as RawMatchMessageRow[] | null;
    let queryError = initialQuery.error;

    if (queryError && parseMissingColumnFromPostgrestError(queryError.message) === 'image_url') {
      const fallbackQuery = await supabase
        .from('messages')
        .select('id, match_id, sender_id, body, created_at')
        .eq('match_id', matchId)
        .order('created_at', { ascending: true });
      rows = fallbackQuery.data as RawMatchMessageRow[] | null;
      queryError = fallbackQuery.error;
    }

    if (queryError || !Array.isArray(rows)) {
      if (queryError) {
        console.error('[Karşılaş Supabase] fetchMatchMessagesFromSupabase error:', queryError);
      }
      return null;
    }

    return rows.map((row) => {
      const text = String(row.body ?? '');
      const imageUrl = sanitizeChatImageUrl(row.image_url);
      const createdAt = row.created_at ? Date.parse(row.created_at) : Date.now();
      const scamScan = text ? detectScamOrOffPlatformContent(text) : { detected: false };
      const anomalyScan = text
        ? scanMessageForAnomaly(text, matchCreatedAt, createdAt)
        : { triggered: false, matchedTriggers: [] as string[] };

      return {
        id: String(row.id),
        senderId: String(row.sender_id),
        text,
        imageUrl,
        createdAt: Number.isFinite(createdAt) ? createdAt : Date.now(),
        anomalyTriggered: anomalyScan.triggered,
        anomalyTriggers: anomalyScan.matchedTriggers,
        scamWarningTriggered: scamScan.detected,
      };
    });
  } catch (err) {
    console.error('[Karşılaş Supabase] fetchMatchMessagesFromSupabase exception:', err);
    return null;
  }
}

export async function sendMessageToSupabase(params: {
  matchId: string;
  senderId: string;
  body: string;
  imageUrl?: string | null;
}): Promise<{ ok: boolean; id?: string; error?: string }> {
  const senderUuid = toSupabaseUuid(params.senderId);
  if (!senderUuid) return { ok: false, error: 'Oturum bilgisi bulunamadı.' };
  try {
    const safeBody = typeof params.body === 'string' ? params.body : '';
    const safeImageUrl = sanitizeChatImageUrl(params.imageUrl);
    const payload: Record<string, unknown> = {
      match_id: params.matchId,
      sender_id: senderUuid,
      body: safeBody,
    };
    if (safeImageUrl) {
      payload.image_url = safeImageUrl;
    }

    const { data, error } = await supabase
      .from('messages')
      .insert(payload)
      .select('id')
      .single();

    if (error) {
      console.error('[Karşılaş Supabase] sendMessageToSupabase error:', error);
      return { ok: false, error: error.message };
    }
    return { ok: true, id: data?.id ? String(data.id) : undefined };
  } catch (err) {
    console.error('[Karşılaş Supabase] sendMessageToSupabase exception:', err);
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Mesaj gönderilemedi.',
    };
  }
}

export async function reportUserInSupabase(params: {
  reporterId: string;
  targetId: string;
  reason: string;
}): Promise<{ ok: boolean; error?: string }> {
  const reporterUuid = toSupabaseUuid(params.reporterId);
  const targetUuid = toSupabaseUuid(params.targetId);
  if (!reporterUuid || !targetUuid) return { ok: false, error: 'Kullanıcı kimliği eksik.' };
  try {
    const { error } = await supabase.from('blocks_reports').insert({
      reporter_id: reporterUuid,
      target_id: targetUuid,
      reason: params.reason,
    });
    if (error) {
      return { ok: false, error: error.message };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Bildirim kaydedilemedi.',
    };
  }
}

export async function blockUserInSupabase(params: {
  reporterId: string;
  targetId: string;
  matchId?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const reporterUuid = toSupabaseUuid(params.reporterId);
  const targetUuid = toSupabaseUuid(params.targetId);
  if (!reporterUuid || !targetUuid) return { ok: false, error: 'Kullanıcı kimliği eksik.' };
  try {
    const { error: blockErr } = await supabase.from('blocks_reports').insert({
      reporter_id: reporterUuid,
      target_id: targetUuid,
      reason: 'blocked',
    });

    if (params.matchId) {
      await supabase.from('matches').delete().eq('id', params.matchId);
    } else {
      await supabase
        .from('matches')
        .delete()
        .eq('user_a', reporterUuid)
        .eq('user_b', targetUuid);
      await supabase
        .from('matches')
        .delete()
        .eq('user_a', targetUuid)
        .eq('user_b', reporterUuid);
    }

    if (blockErr) {
      return { ok: false, error: blockErr.message };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Kullanıcı engellenemedi.',
    };
  }
}

export async function fetchBlockedUserIdsFromSupabase(userId: string): Promise<string[] | null> {
  const supabaseUserId = toSupabaseUuid(userId);
  if (!supabaseUserId) return null;
  try {
    const { data, error } = await supabase
      .from('blocks_reports')
      .select('target_id, reason')
      .eq('reporter_id', supabaseUserId);

    if (error || !Array.isArray(data)) return null;

    const blockedSet = new Set<string>();
    for (const row of data as Array<{ target_id?: string | null; reason?: string | null }>) {
      const targetId = typeof row.target_id === 'string' ? row.target_id.trim() : '';
      const reason = typeof row.reason === 'string' ? row.reason.trim().toLowerCase() : '';
      // Treat explicit blocks and legacy block+report categories as blocked users
      if (
        targetId &&
        (reason === 'blocked' ||
          reason === 'harassment' ||
          reason === 'fake_account' ||
          reason === 'commercial_marketing' ||
          reason === 'underage_suspicion')
      ) {
        blockedSet.add(targetId);
      }
    }
    return Array.from(blockedSet);
  } catch {
    return null;
  }
}

export async function blockAndReportUserInSupabase(params: {
  reporterId: string;
  targetId: string;
  reason: ReportCategoryId;
  matchId?: string;
}): Promise<void> {
  const reporterUuid = toSupabaseUuid(params.reporterId);
  const targetUuid = toSupabaseUuid(params.targetId);
  if (!reporterUuid || !targetUuid) return;
  try {
    await supabase.from('blocks_reports').insert({
      reporter_id: reporterUuid,
      target_id: targetUuid,
      reason: params.reason,
    });

    if (params.matchId) {
      await supabase.from('matches').delete().eq('id', params.matchId);
    } else {
      await supabase
        .from('matches')
        .delete()
        .eq('user_a', reporterUuid)
        .eq('user_b', targetUuid);
      await supabase
        .from('matches')
        .delete()
        .eq('user_a', targetUuid)
        .eq('user_b', reporterUuid);
    }
  } catch {
    // ignore transient failure
  }
}

export async function deleteAccountProfileAndSignOut(userId: string): Promise<void> {
  const supabaseUserId = toSupabaseUuid(userId);
  if (supabaseUserId) {
    try {
      await supabase.from('profiles').delete().eq('id', supabaseUserId);
    } catch {
      // ignore
    }
  }
  try {
    await supabase.auth.signOut();
  } catch {
    // ignore
  }
}
