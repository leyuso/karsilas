import { supabase } from '../lib/supabase';
import { auth as firebaseAuth } from '../lib/firebase';
import type {
  BlindZone,
  ChatMessage,
  CurrentUserProfile,
  DistanceBand,
  Gender,
  IntentId,
  MatchThread,
  NearbyProfileRecord,
  RadiusMeters,
  ReportCategoryId,
  VisibilityDurationHours,
} from '../types/radar';
import {
  findPresetAvatar,
  formatPresetAvatarValue,
  getDefaultAvatarForGender,
} from './complianceService';
import { MATCH_TTL_MS } from './radarService';
import {
  computeAdultAgeFromBirthDate,
  distanceBandToLegacyMeters,
  isRadarClosedError,
  isRateLimitOrSpeedError,
  mapNearbyUsersRpcRows,
  normalizeDistanceBand,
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
 * Resolves a guaranteed non-empty nickname for a Supabase user UUID.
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
 * Executes an upsert/update against the signed-in user's own `public.profiles` row.
 * Never writes coordinates (`latitude`/`longitude`/`location`) to `profiles`.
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
  distanceBand?: DistanceBand;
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
    const safeBand = params.distanceBand
      ? normalizeDistanceBand(params.distanceBand)
      : normalizeDistanceBand(params.radiusMeters);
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
      distance_band: safeBand,
      radius_meters: distanceBandToLegacyMeters(safeBand),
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

export async function patchUserProfileFieldsInSupabase(params: {
  userId: string;
  nickname?: string | null;
  gender?: Gender | null;
  category?: IntentId;
  avatarId?: string | null;
  avatarUrl?: string | null;
  photos?: string[];
  distanceBand?: DistanceBand;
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
  if (params.distanceBand !== undefined) {
    const safeBand = normalizeDistanceBand(params.distanceBand);
    payload.distance_band = safeBand;
    payload.radius_meters = distanceBandToLegacyMeters(safeBand);
  } else if (params.radiusMeters !== undefined) {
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
 * Hardened V2 RPC: `set_radar_visibility`
 * Turns radar visibility ON for a chosen duration (1 | 2 | 4 hours) or permanently OFF.
 */
export async function setRadarVisibilityRpc(params: {
  visible: boolean;
  durationHours?: VisibilityDurationHours;
}): Promise<{ ok: boolean; visibleUntil?: number | null; rateLimited?: boolean; error?: string }> {
  try {
    const rpcArgs = params.visible
      ? { p_visible: true, p_duration_hours: params.durationHours ?? 2 }
      : { p_visible: false };

    const { data, error } = await supabase.rpc('set_radar_visibility', rpcArgs);

    if (error) {
      console.error('[Karşılaş Supabase] set_radar_visibility RPC error:', error.message);
      return {
        ok: false,
        rateLimited: isRateLimitOrSpeedError(error.message),
        error: error.message,
      };
    }

    const row = (Array.isArray(data) ? data[0] : data) as
      | { visible_until?: string | null; expires_at?: string | null }
      | null
      | undefined;

    let visibleUntil: number | null = null;
    if (params.visible) {
      const rawUntil = row?.visible_until ?? row?.expires_at ?? null;
      const parsed = rawUntil ? Date.parse(rawUntil) : NaN;
      visibleUntil = Number.isFinite(parsed)
        ? parsed
        : Date.now() + (params.durationHours ?? 2) * 60 * 60 * 1000;
    }

    return { ok: true, visibleUntil };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Görünürlük durumu güncellenemedi.';
    return {
      ok: false,
      rateLimited: isRateLimitOrSpeedError(msg),
      error: msg,
    };
  }
}

/**
 * Hardened V2 RPC: `update_user_location({ p_lat, p_lng })`
 * Only updates coordinates server-side when radar visibility is ON.
 * Never re-enables radar if the server responds with "Radar kapalı".
 */
export async function updateUserLocationRpc(params: {
  lat: number;
  lng: number;
}): Promise<{ ok: boolean; radarClosed?: boolean; rateLimited?: boolean; error?: string }> {
  if (!Number.isFinite(params.lat) || !Number.isFinite(params.lng)) {
    return { ok: false, error: 'Geçersiz konum koordinatları.' };
  }

  try {
    const { error } = await supabase.rpc('update_user_location', {
      p_lat: params.lat,
      p_lng: params.lng,
    });

    if (error) {
      const closed = isRadarClosedError(error.message);
      const rateLimited = isRateLimitOrSpeedError(error.message);
      if (!closed) {
        console.error('[Karşılaş Supabase] update_user_location RPC error:', error.message);
      }
      return {
        ok: false,
        radarClosed: closed,
        rateLimited,
        error: error.message,
      };
    }

    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Konum güncellenemedi.';
    return {
      ok: false,
      radarClosed: isRadarClosedError(msg),
      rateLimited: isRateLimitOrSpeedError(msg),
      error: msg,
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
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', supabaseUserId)
      .maybeSingle();

    if (error) {
      console.error('[Karşılaş Supabase] fetchUserProfileFromSupabase error:', error.message);
      return null;
    }
    if (!data) return null;
    return data as SupabaseProfileRow;
  } catch (err) {
    console.error('[Karşılaş Supabase] fetchUserProfileFromSupabase exception:', err);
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

    const rows = Array.isArray(data) ? (data as RawSupabaseProfileRow[]) : [];
    for (const row of rows) {
      if (row && typeof row === 'object' && row.id) {
        map.set(String(row.id), row);
      }
    }
  } catch (err) {
    console.error('[Karşılaş Supabase] get_public_profiles exception:', err);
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

export async function updateUserProfileInSupabase(
  user: CurrentUserProfile,
  distanceBand: DistanceBand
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
  const safeBand = normalizeDistanceBand(distanceBand);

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
    distance_band: safeBand,
    radius_meters: distanceBandToLegacyMeters(safeBand),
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

  const maxDim = 900;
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

  const quality = 0.78;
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
    const { blob, mimeType, extension } = await compressImageFileToJpeg(file);
    const filePath = `${supabaseUserId}/avatar-${Date.now()}.${extension}`;

    const { error: uploadError } = await supabase.storage
      .from('avatars')
      .upload(filePath, blob, {
        contentType: mimeType,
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
    const isWebp = blob.type === 'image/webp';
    const ext = isWebp ? 'webp' : 'jpg';
    const contentType = isWebp ? 'image/webp' : 'image/jpeg';
    const filePath = `${supabaseUserId}/avatar-${Date.now()}-${slotIndex}.${ext}`;
    const { error: uploadError } = await supabase.storage
      .from('avatars')
      .upload(filePath, blob, {
        contentType,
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

export async function clearMyLocationInSupabase(_userId?: string): Promise<void> {
  await setRadarVisibilityRpc({ visible: false });
}

/**
 * Hardened V2 RPC: `get_nearby_profiles({ p_band })`
 * Accepts ONLY `'very_close' | 'nearby' | 'area'`. Zero client coordinates sent or received.
 */
export async function fetchNearbyUsersViaRpc(params: {
  currentUserId: string;
  band: DistanceBand;
}): Promise<{
  profiles: NearbyProfileRecord[];
  radarClosed?: boolean;
  rateLimited?: boolean;
  error?: string;
}> {
  const supabaseUserId = toSupabaseUuid(params.currentUserId || firebaseAuth.currentUser?.uid || '');
  if (!supabaseUserId) {
    return { profiles: [] };
  }

  const safeBand = normalizeDistanceBand(params.band);

  try {
    const { data, error } = await supabase.rpc('get_nearby_profiles', {
      p_band: safeBand,
    });

    if (error) {
      const closed = isRadarClosedError(error.message);
      const rateLimited = isRateLimitOrSpeedError(error.message);
      if (!closed) {
        console.error('[Karşılaş Supabase] get_nearby_profiles RPC error:', error.message);
      }
      return {
        profiles: [],
        radarClosed: closed,
        rateLimited,
        error: error.message,
      };
    }

    const rpcRows = parseNearbyProfilesRpcData(data);
    if (rpcRows.length === 0) {
      return { profiles: [] };
    }

    return {
      profiles: mapNearbyUsersRpcRows(rpcRows, {
        currentUserId: supabaseUserId,
        requestedBand: safeBand,
      }),
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Yakındaki kullanıcılar alınamadı.';
    return {
      profiles: [],
      radarClosed: isRadarClosedError(msg),
      rateLimited: isRateLimitOrSpeedError(msg),
      error: msg,
    };
  }
}

export async function fetchNearbyActiveUsersCountRpc(params: {
  currentUserId?: string;
  band: DistanceBand;
  blockedIds?: string[];
}): Promise<{ count: number | null; radarClosed?: boolean; rateLimited?: boolean }> {
  const supabaseUserId = toSupabaseUuid(params.currentUserId || firebaseAuth.currentUser?.uid || '');
  if (!supabaseUserId) {
    return { count: 0 };
  }

  const res = await fetchNearbyUsersViaRpc({
    currentUserId: supabaseUserId,
    band: params.band,
  });

  if (res.radarClosed || res.rateLimited) {
    return { count: null, radarClosed: res.radarClosed, rateLimited: res.rateLimited };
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
}): Promise<{ ok: boolean }> {
  const targetUuid = toSupabaseUuid(params.targetId);
  const currentUuid = toSupabaseUuid(params.currentUserId || firebaseAuth.currentUser?.uid || '');
  if (!targetUuid || !currentUuid) return { ok: false };

  try {
    await supabase.from('radar_skips').upsert(
      {
        user_id: currentUuid,
        skipped_user_id: targetUuid,
      },
      { onConflict: 'user_id,skipped_user_id' }
    );
  } catch {
    // non-fatal if table policy differs
  }

  try {
    await swipeUserRpc({ currentUserId: currentUuid, targetId: targetUuid, action: 'pass' });
  } catch {
    // ignore
  }

  return { ok: true };
}

export async function swipeUserRpc(params: {
  currentUserId?: string;
  targetId: string;
  action: 'like' | 'pass';
}): Promise<{ ok: boolean; matched: boolean; matchId?: string }> {
  const targetUuid = toSupabaseUuid(params.targetId);
  const currentUuid = toSupabaseUuid(params.currentUserId || firebaseAuth.currentUser?.uid || '');
  if (!targetUuid) return { ok: false, matched: false };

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
    // fallback below
  }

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
      console.error('[Karşılaş Supabase] direct swipes upsert error:', swipeErr.message);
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
      .from('radar_skips')
      .delete()
      .eq('user_id', fromUuid)
      .eq('skipped_user_id', toUuid);
  } catch {
    // ignore
  }

  try {
    await supabase
      .from('swipes')
      .delete()
      .eq('from_user', fromUuid)
      .eq('to_user', toUuid)
      .eq('action', 'pass');
  } catch {
    // ignore
  }
}

/**
 * Hardened V2 Blind Zone RPCs (zero direct table queries):
 * - `list_my_blind_zones()`
 * - `add_blind_zone({ p_label, p_lat, p_lng, p_radius_meters })`
 * - `delete_blind_zone({ p_zone_id })`
 */
export async function fetchBlindZonesFromSupabase(
  _userId?: string
): Promise<BlindZone[] | null> {
  try {
    const { data, error } = await supabase.rpc('list_my_blind_zones');
    if (error || !Array.isArray(data)) return null;

    return data.map((row: Record<string, unknown>) => {
      const label = String(row.label ?? 'Kör Bölge');
      const lower = label.toLocaleLowerCase('tr-TR');
      const category: 'home' | 'work' | 'other' = lower.includes('ev')
        ? 'home'
        : lower.includes('iş') || lower.includes('ofis')
          ? 'work'
          : 'other';

      return {
        id: String(row.id ?? ''),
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
  userId?: string;
  label: string;
  radiusMeters: number;
  lat: number;
  lng: number;
}): Promise<{ ok: boolean; zone?: BlindZone; error?: string }> {
  if (!Number.isFinite(params.lat) || !Number.isFinite(params.lng)) {
    return { ok: false, error: 'Geçerli GPS konumu alınamadı.' };
  }

  try {
    const { data, error } = await supabase.rpc('add_blind_zone', {
      p_label: params.label.trim(),
      p_lat: params.lat,
      p_lng: params.lng,
      p_radius_meters: params.radiusMeters,
    });

    if (error) {
      return { ok: false, error: error.message || 'Kör bölge kaydedilemedi.' };
    }

    const row = (Array.isArray(data) ? data[0] : data) as
      | { id?: string; label?: string; radius_meters?: number }
      | string
      | null
      | undefined;

    const zoneId =
      typeof row === 'string'
        ? row
        : row && typeof row === 'object' && row.id
          ? String(row.id)
          : `bz_${Date.now()}`;
    const zoneLabel =
      row && typeof row === 'object' && row.label ? String(row.label) : params.label.trim();
    const zoneRadius =
      row && typeof row === 'object' && row.radius_meters
        ? Number(row.radius_meters)
        : params.radiusMeters;

    const lower = zoneLabel.toLocaleLowerCase('tr-TR');
    return {
      ok: true,
      zone: {
        id: zoneId,
        label: zoneLabel,
        category: lower.includes('ev') ? 'home' : lower.includes('iş') ? 'work' : 'other',
        radiusMeters: zoneRadius,
        enabled: true,
        simulatedInside: false,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Kör bölge eklenemedi.',
    };
  }
}

export async function deleteBlindZoneInSupabase(zoneId: string): Promise<{ ok: boolean; error?: string }> {
  if (!zoneId) return { ok: false, error: 'Kör bölge kimliği eksik.' };
  try {
    const { error } = await supabase.rpc('delete_blind_zone', {
      p_zone_id: zoneId,
    });
    if (error) {
      return { ok: false, error: error.message };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Kör bölge silinemedi.' };
  }
}

export async function updateUserOnlinePresenceInSupabase(
  userId: string,
  isOnline: boolean,
  nickname?: string | null
): Promise<{ ok: boolean; error?: string }> {
  const supabaseUserId = toSupabaseUuid(userId);
  if (!supabaseUserId) return { ok: false, error: 'Geçerli kullanıcı kimliği bulunamadı.' };
  const nowIso = new Date().toISOString();
  return executeProfileWrite('update', supabaseUserId, {
    ...(nickname && nickname.trim() ? { nickname: nickname.trim() } : {}),
    is_online: isOnline,
    last_seen_at: nowIso,
    last_seen: nowIso,
  });
}

async function selectRowsWithMissingColumnFallback<T>(
  table: string,
  initialColumns: string[],
  buildQuery: (columnsCsv: string) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
): Promise<{ rows: T[] | null; error: { message?: string } | null }> {
  const cols = [...initialColumns];
  for (let attempt = 0; attempt < initialColumns.length; attempt++) {
    const res = await buildQuery(cols.join(', '));
    if (!res.error) {
      return { rows: (res.data as T[] | null) ?? [], error: null };
    }
    const missingCol = parseMissingColumnFromPostgrestError(res.error.message ?? '');
    if (missingCol && cols.includes(missingCol)) {
      const idx = cols.indexOf(missingCol);
      cols.splice(idx, 1);
      if (cols.length === 0) return { rows: null, error: res.error };
      continue;
    }
    return { rows: null, error: res.error };
  }
  return { rows: null, error: { message: `${table} sorgulanamadı.` } };
}

export async function fetchActiveMatchesFromSupabase(
  currentUserId: string
): Promise<MatchThread[] | null> {
  const supabaseUserId = toSupabaseUuid(currentUserId);
  if (!supabaseUserId) return null;
  try {
    type RawMatchRow = {
      id: string;
      user_a: string;
      user_b: string;
      created_at?: string | null;
      expires_at?: string | null;
      timer_started_at?: string | null;
      extended_once?: boolean | null;
      extension_requested_by?: string | null;
    };

    const { rows: matchRows, error } = await selectRowsWithMissingColumnFallback<RawMatchRow>(
      'matches',
      [
        'id',
        'user_a',
        'user_b',
        'created_at',
        'expires_at',
        'timer_started_at',
        'extended_once',
        'extension_requested_by',
      ],
      (cols) =>
        supabase
          .from('matches')
          .select(cols)
          .order('created_at', { ascending: false })
    );

    if (error || !Array.isArray(matchRows)) return null;

    const nowMs = Date.now();
    const myMatches = matchRows.filter((row) => {
      if (row.user_a !== supabaseUserId && row.user_b !== supabaseUserId) return false;
      // Keep matches whose timer hasn't started yet (timer_started_at === null) OR haven't expired
      if (row.timer_started_at === null) return true;
      if (!row.expires_at) return true;
      const exp = Date.parse(row.expires_at);
      return !Number.isFinite(exp) || exp > nowMs;
    });

    if (myMatches.length === 0) return [];

    const peerIds = Array.from(
      new Set(
        myMatches.map((row) =>
          row.user_a === supabaseUserId ? String(row.user_b) : String(row.user_a)
        )
      )
    );

    // Strictly use hardened `get_public_profiles` RPC (never direct `.from('profiles').select` for other users)
    const peerMap = await fetchPublicProfilesRpc(peerIds);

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
        delivered_at?: string | null;
        is_read?: boolean | null;
        read_at?: string | null;
      };

      const { rows, error: queryError } = await selectRowsWithMissingColumnFallback<RawMessageRow>(
        'messages',
        ['id', 'match_id', 'sender_id', 'body', 'image_url', 'created_at', 'delivered_at', 'is_read', 'read_at'],
        (cols) =>
          supabase
            .from('messages')
            .select(cols)
            .in('match_id', matchIds)
            .order('created_at', { ascending: true })
      );

      if (!queryError && Array.isArray(rows)) {
        for (const raw of rows) {
          if (!raw.id || !raw.match_id) continue;
          const createdAt = raw.created_at ? Date.parse(raw.created_at) : Date.now();
          const safeCreatedAt = Number.isFinite(createdAt) ? createdAt : Date.now();
          latestMsgByMatch.set(String(raw.match_id), {
            id: String(raw.id),
            senderId: String(raw.sender_id ?? ''),
            text: String(raw.body ?? ''),
            imageUrl: sanitizeChatImageUrl(raw.image_url),
            createdAt: safeCreatedAt,
            deliveredAt: raw.delivered_at ?? raw.created_at ?? new Date(safeCreatedAt).toISOString(),
            isRead: Boolean(raw.is_read || raw.read_at),
            readAt: raw.read_at ?? null,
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
      const timerStartedMs =
        row.timer_started_at === null
          ? null
          : row.timer_started_at
            ? Date.parse(row.timer_started_at)
            : undefined;
      const expiresMs = row.expires_at ? Date.parse(row.expires_at) : createdMs + MATCH_TTL_MS;
      const latestMsg = latestMsgByMatch.get(matchId);

      return {
        id: matchId,
        profileId: peerId,
        displayName: (peer?.nickname ?? '').trim() || 'Karşılaşma',
        avatarSrc:
          resolveAvatarUrl(peer?.avatar_url) || getDefaultAvatarForGender(peerGender).src,
        intent: normalizeIntent(peer?.category),
        quotedLiveNote: peer?.status_note || peer?.bio || '',
        createdAt: Number.isFinite(createdMs) ? createdMs : Date.now(),
        timerStartedAt:
          timerStartedMs === null
            ? null
            : typeof timerStartedMs === 'number' && Number.isFinite(timerStartedMs)
              ? timerStartedMs
              : undefined,
        expiresAt: Number.isFinite(expiresMs) ? expiresMs : Date.now() + MATCH_TTL_MS,
        extendedOnce: Boolean(row.extended_once),
        extensionRequestedBy: row.extension_requested_by ? String(row.extension_requested_by) : null,
        unreadCount: 0,
        messages: latestMsg ? [latestMsg] : [],
        anomalyWarningActive: false,
        isSupabaseMatch: true,
        partnerIsOnline: typeof peer?.is_online === 'boolean' ? peer.is_online : undefined,
        partnerLastSeenAt: peer?.last_seen_at ?? peer?.last_seen ?? null,
      };
    });
  } catch {
    return null;
  }
}

export interface JoinMatchChatResult {
  ok: boolean;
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
      return { ok: false, error: error.message };
    }

    const row = (Array.isArray(data) ? data[0] : data) as
      | {
          timer_started_at?: string | null;
          expires_at?: string | null;
          extended_once?: boolean | null;
          extension_requested_by?: string | null;
        }
      | null
      | undefined;

    if (!row || typeof row !== 'object') {
      return { ok: true };
    }

    const startedMs =
      row.timer_started_at === null
        ? null
        : row.timer_started_at
          ? Date.parse(row.timer_started_at)
          : undefined;
    const expiresMs = row.expires_at ? Date.parse(row.expires_at) : NaN;

    return {
      ok: true,
      timerStartedAt:
        startedMs === null
          ? null
          : typeof startedMs === 'number' && Number.isFinite(startedMs)
            ? startedMs
            : undefined,
      expiresAt: Number.isFinite(expiresMs) ? expiresMs : undefined,
      extendedOnce: typeof row.extended_once === 'boolean' ? row.extended_once : undefined,
      extensionRequestedBy:
        row.extension_requested_by !== undefined
          ? row.extension_requested_by
            ? String(row.extension_requested_by)
            : null
          : undefined,
    };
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
export async function handleChatExtensionRpc(matchId: string): Promise<ChatExtensionResult> {
  if (!matchId) return { ok: false, error: 'Sohbet kimliği eksik.' };
  try {
    const { data, error } = await supabase.rpc('handle_chat_extension', {
      p_match_id: matchId,
    });

    if (error) {
      console.error('[Karşılaş Supabase] handle_chat_extension RPC error:', error.message);
      return { ok: false, error: error.message };
    }

    const row = (Array.isArray(data) ? data[0] : data) as
      | {
          extended?: boolean | null;
          expires_at?: string | null;
          extended_once?: boolean | null;
          extension_requested_by?: string | null;
        }
      | null
      | undefined;

    const expiresMs = row?.expires_at ? Date.parse(row.expires_at) : NaN;

    return {
      ok: true,
      extended: Boolean(row?.extended || row?.extended_once),
      expiresAt: Number.isFinite(expiresMs) ? expiresMs : undefined,
      extendedOnce: typeof row?.extended_once === 'boolean' ? row.extended_once : undefined,
      extensionRequestedBy:
        row?.extension_requested_by !== undefined
          ? row.extension_requested_by
            ? String(row.extension_requested_by)
            : null
          : undefined,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Süre uzatma başarısız.' };
  }
}

export async function endMatchChatInSupabase(matchId: string): Promise<{ ok: boolean; error?: string }> {
  if (!matchId) return { ok: false, error: 'Sohbet kimliği eksik.' };
  try {
    const { error } = await supabase.from('matches').delete().eq('id', matchId);
    if (error) {
      return { ok: false, error: error.message };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Sohbet sonlandırılamadı.' };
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
    };

    const { rows, error: queryError } = await selectRowsWithMissingColumnFallback<RawMatchMessageRow>(
      'messages',
      ['id', 'match_id', 'sender_id', 'body', 'image_url', 'created_at', 'delivered_at', 'is_read', 'read_at'],
      (cols) =>
        supabase
          .from('messages')
          .select(cols)
          .eq('match_id', matchId)
          .order('created_at', { ascending: true })
    );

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
      const safeCreatedAt = Number.isFinite(createdAt) ? createdAt : Date.now();
      const scamScan = text ? detectScamOrOffPlatformContent(text) : { detected: false };
      const anomalyScan = text
        ? scanMessageForAnomaly(text, matchCreatedAt, safeCreatedAt)
        : { triggered: false, matchedTriggers: [] as string[] };

      return {
        id: String(row.id),
        senderId: String(row.sender_id),
        text,
        imageUrl,
        createdAt: safeCreatedAt,
        deliveredAt: row.delivered_at ?? row.created_at ?? new Date(safeCreatedAt).toISOString(),
        isRead: Boolean(row.is_read || row.read_at),
        readAt: row.read_at ?? null,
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
}): Promise<{ ok: boolean; id?: string; deliveredAt?: string; error?: string }> {
  const senderUuid = toSupabaseUuid(params.senderId);
  if (!senderUuid) return { ok: false, error: 'Oturum bilgisi bulunamadı.' };
  try {
    const nowIso = new Date().toISOString();
    const safeBody = typeof params.body === 'string' ? params.body : '';
    const safeImageUrl = sanitizeChatImageUrl(params.imageUrl);
    const payload: Record<string, unknown> = {
      match_id: params.matchId,
      sender_id: senderUuid,
      body: safeBody,
      delivered_at: nowIso,
      is_read: false,
      read_at: null,
    };
    if (safeImageUrl) {
      payload.image_url = safeImageUrl;
    }

    for (let attempt = 0; attempt < 6; attempt++) {
      const { data, error } = await supabase
        .from('messages')
        .insert(payload)
        .select('id')
        .single();

      if (!error) {
        return {
          ok: true,
          id: data?.id ? String(data.id) : undefined,
          deliveredAt: nowIso,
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
        delete payload[missingCol];
        continue;
      }

      console.error('[Karşılaş Supabase] sendMessageToSupabase error:', error.message);
      return { ok: false, error: error.message };
    }

    return { ok: false, error: 'Mesaj gönderilemedi.' };
  } catch (err) {
    console.error('[Karşılaş Supabase] sendMessageToSupabase exception:', err);
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Mesaj gönderilemedi.',
    };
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

      const missingCol = parseMissingColumnFromPostgrestError(error.message);
      if (missingCol && missingCol in payload) {
        delete payload[missingCol];
        if (Object.keys(payload).length === 0) {
          return { ok: true, readAt: nowIso };
        }
        continue;
      }

      return { ok: false, error: error.message };
    }

    return { ok: true, readAt: nowIso };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Okundu bilgisi güncellenemedi.',
    };
  }
}

/**
 * Hardened V2 Report RPC: `create_user_report({ p_reported_id, p_match_id, p_reason, p_details })`
 */
export async function reportUserInSupabase(params: {
  reporterId?: string;
  targetId: string;
  matchId?: string | null;
  reason: string;
  details?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const targetUuid = toSupabaseUuid(params.targetId);
  if (!targetUuid) return { ok: false, error: 'Kullanıcı kimliği eksik.' };

  const cleanDetails = (params.details ?? '').trim().slice(0, 1000) || null;
  try {
    const { error } = await supabase.rpc('create_user_report', {
      p_reported_id: targetUuid,
      p_match_id: params.matchId ?? null,
      p_reason: params.reason,
      p_details: cleanDetails,
    });
    if (error) {
      console.error('[Karşılaş Supabase] create_user_report RPC error:', error.message);
      return { ok: false, error: error.message };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Şikayet gönderilemedi.',
    };
  }
}

/**
 * Hardened V2 Block: inserts into `public.user_blocks` (`blocker_id`, `blocked_id`)
 * and removes active match cleanly.
 */
export async function blockUserInSupabase(params: {
  reporterId: string;
  targetId: string;
  matchId?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const blockerUuid = toSupabaseUuid(params.reporterId);
  const blockedUuid = toSupabaseUuid(params.targetId);
  if (!blockerUuid || !blockedUuid) return { ok: false, error: 'Kullanıcı kimliği eksik.' };
  try {
    const { error: blockErr } = await supabase.from('user_blocks').upsert(
      {
        blocker_id: blockerUuid,
        blocked_id: blockedUuid,
      },
      { onConflict: 'blocker_id,blocked_id' }
    );

    if (params.matchId) {
      await supabase.from('matches').delete().eq('id', params.matchId);
    } else {
      await supabase
        .from('matches')
        .delete()
        .eq('user_a', blockerUuid)
        .eq('user_b', blockedUuid);
      await supabase
        .from('matches')
        .delete()
        .eq('user_a', blockedUuid)
        .eq('user_b', blockerUuid);
    }

    if (blockErr) {
      console.error('[Karşılaş Supabase] user_blocks error:', blockErr.message);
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

export async function unblockUserInSupabase(
  blockerId: string,
  blockedId: string
): Promise<{ ok: boolean; error?: string }> {
  const blockerUuid = toSupabaseUuid(blockerId);
  const blockedUuid = toSupabaseUuid(blockedId);
  if (!blockerUuid || !blockedUuid) return { ok: false, error: 'Kullanıcı kimliği eksik.' };
  try {
    const { error } = await supabase
      .from('user_blocks')
      .delete()
      .eq('blocker_id', blockerUuid)
      .eq('blocked_id', blockedUuid);
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Engel kaldırılamadı.' };
  }
}

export async function fetchBlockedUserIdsFromSupabase(userId: string): Promise<string[] | null> {
  const supabaseUserId = toSupabaseUuid(userId);
  if (!supabaseUserId) return null;
  try {
    const { data, error } = await supabase
      .from('user_blocks')
      .select('blocked_id')
      .eq('blocker_id', supabaseUserId);

    if (error || !Array.isArray(data)) return null;

    const blockedSet = new Set<string>();
    for (const row of data as Array<{ blocked_id?: string | null }>) {
      const targetId = typeof row.blocked_id === 'string' ? row.blocked_id.trim() : '';
      if (targetId) blockedSet.add(targetId);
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
  await reportUserInSupabase({
    reporterId: params.reporterId,
    targetId: params.targetId,
    matchId: params.matchId ?? null,
    reason: params.reason,
  });
  await blockUserInSupabase({
    reporterId: params.reporterId,
    targetId: params.targetId,
    matchId: params.matchId,
  });
}

export async function deleteAccountProfileAndSignOut(userId: string): Promise<void> {
  const supabaseUserId = toSupabaseUuid(userId);
  if (supabaseUserId) {
    try {
      await setRadarVisibilityRpc({ visible: false });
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
