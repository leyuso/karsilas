import { supabase } from '../lib/supabase';
import type {
  BlindZone,
  ChatMessage,
  CurrentUserProfile,
  Gender,
  IntentFilter,
  IntentId,
  MatchThread,
  NearbyProfileRecord,
  RadiusMeters,
  ReportCategoryId,
} from '../types/radar';
import { formatPostgisPointWkt, getDefaultAvatarForGender } from './complianceService';
import { CONTINUOUS_VISIBILITY_RPC_MINUTES, MATCH_TTL_MS } from './radarService';
import {
  filterAndMapNearbyProfileRows,
  normalizeProfileGender,
  normalizeProfileIntent,
  normalizeRadiusMeters,
  parseMissingColumnFromPostgrestError,
  type RawSupabaseProfileRow,
} from './radarDiscoveryService';
import { detectScamOrOffPlatformContent, scanMessageForAnomaly } from './trustSafetyService';

const normalizeIntent = normalizeProfileIntent;
export const normalizeGender = normalizeProfileGender;

export type SupabaseProfileRow = RawSupabaseProfileRow;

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
  const payload: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(initialPayload)) {
    if (value !== undefined) {
      payload[key] = value;
    }
  }

  for (let attempt = 0; attempt < 12; attempt++) {
    const query =
      mode === 'upsert'
        ? supabase.from('profiles').upsert(payload, { onConflict: 'id' })
        : supabase.from('profiles').update(payload).eq('id', userId);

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
    if (missingCol && missingCol in payload && missingCol !== 'id') {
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
  avatarUrl?: string;
  radiusMeters?: RadiusMeters;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const defaultAvatar = getDefaultAvatarForGender(params.gender).src;
    const cleanName = params.nickname.trim() || 'Misafir';
    const cleanNote = params.statusNote?.trim() || 'Şu an yakın çevrede sohbete açığım.';
    const safeRadius = normalizeRadiusMeters(params.radiusMeters);

    return await executeProfileWrite('upsert', params.userId, {
      id: params.userId,
      full_name: cleanName,
      nickname: cleanName,
      birth_date: params.birthDate || undefined,
      age: typeof params.age === 'number' && params.age >= 18 ? Math.round(params.age) : undefined,
      gender: params.gender ?? null,
      profession: params.profession?.trim() || null,
      category: params.category ?? 'coffee',
      bio: cleanNote,
      status_note: cleanNote,
      avatar_url: params.avatarUrl || defaultAvatar,
      radar_radius: safeRadius,
      radius_meters: safeRadius,
      last_seen_at: new Date().toISOString(),
    });
  } catch (err) {
    console.error('[Karşılaş Supabase] ensureUserProfileUpsert exception:', err);
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Profil eşitlenemedi.',
    };
  }
}

export interface UpsertPresenceParams {
  userId: string;
  fullName: string;
  birthDate?: string;
  age?: number;
  gender?: Gender;
  profession?: string;
  category: IntentId;
  bio: string;
  avatarUrl?: string;
  lat: number | null;
  lng: number | null;
  locationName?: string | null;
  isVisible: boolean;
  radiusMeters: RadiusMeters;
}

/**
 * Immediately upserts the current user's live location, visibility, category, radius,
 * profile metadata, and UTC `last_seen_at` directly to `public.profiles`.
 */
export async function upsertUserPresenceInSupabase(
  params: UpsertPresenceParams
): Promise<{ ok: boolean; error?: string }> {
  if (!params.userId) {
    return { ok: false, error: 'Kullanıcı oturumu bulunamadı.' };
  }

  try {
    const nowIso = new Date().toISOString();
    const visibleUntilIso = params.isVisible
      ? new Date(Date.now() + CONTINUOUS_VISIBILITY_RPC_MINUTES * 60_000).toISOString()
      : null;
    const cleanName = params.fullName.trim() || 'Misafir';
    const cleanBio = params.bio.trim() || 'Şu an yakın çevrede sohbete açığım.';
    const defaultAvatar = getDefaultAvatarForGender(params.gender).src;
    const safeRadius = normalizeRadiusMeters(params.radiusMeters);
    const hasCoords =
      params.isVisible &&
      typeof params.lat === 'number' &&
      Number.isFinite(params.lat) &&
      typeof params.lng === 'number' &&
      Number.isFinite(params.lng);

    return await executeProfileWrite('upsert', params.userId, {
      id: params.userId,
      full_name: cleanName,
      nickname: cleanName,
      birth_date: params.birthDate || undefined,
      age: typeof params.age === 'number' && params.age >= 18 ? Math.round(params.age) : undefined,
      gender: params.gender ?? null,
      profession: params.profession?.trim() || null,
      category: params.category,
      bio: cleanBio,
      status_note: cleanBio,
      avatar_url: params.avatarUrl || defaultAvatar,
      latitude: hasCoords ? params.lat : null,
      longitude: hasCoords ? params.lng : null,
      location_name: hasCoords ? params.locationName?.trim() || 'Konum Aktif' : null,
      district: hasCoords ? params.locationName?.trim() || 'Konum Aktif' : null,
      is_visible: params.isVisible,
      radar_radius: safeRadius,
      radius_meters: safeRadius,
      last_seen_at: nowIso,
      visible_until: visibleUntilIso,
    });
  } catch (err) {
    console.error('[Karşılaş Supabase] upsertUserPresenceInSupabase exception:', err);
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Konum ve görünürlük kaydedilemedi.',
    };
  }
}

export async function fetchUserProfileFromSupabase(
  userId: string
): Promise<SupabaseProfileRow | null> {
  try {
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', userId)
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
  const defaultAvatar = getDefaultAvatarForGender(user.gender).src;
  const photoUrls = user.photos.map((p) => p.src).filter(Boolean).slice(0, 3);
  const resolvedPhotos = photoUrls.length > 0 ? photoUrls : [defaultAvatar];
  saveLocalUserPhotoUrls(user.id, resolvedPhotos);

  try {
    await supabase.auth.updateUser({
      data: {
        full_name: user.firstName.trim(),
        gender: user.gender ?? null,
        profession: user.occupation?.trim() || null,
        photo_urls: resolvedPhotos,
      },
    });
  } catch {
    // ignore transient metadata sync error
  }

  return ensureUserProfileUpsert({
    userId: user.id,
    nickname: user.firstName,
    birthDate: user.birthDate,
    age: user.age,
    gender: user.gender,
    profession: user.occupation,
    category: user.intent,
    statusNote: user.liveNote,
    avatarUrl: resolvedPhotos[0],
    radiusMeters,
  });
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
 * Compresses and uploads a user avatar to Supabase Storage bucket `avatars`
 * at `${userId}/avatar-${Date.now()}.jpg`. Falls back to compressed data URL
 * if running in preview/offline mode.
 */
export async function uploadProfileAvatarToSupabase(
  userId: string,
  file: File,
  useSupabaseStorage: boolean
): Promise<{ ok: boolean; publicUrl?: string; error?: string }> {
  try {
    const { blob, dataUrl } = await compressImageFileToJpeg(file);
    if (!useSupabaseStorage) {
      return { ok: true, publicUrl: dataUrl };
    }

    const path = `${userId}/avatar-${Date.now()}.jpg`;
    const { error: uploadError } = await supabase.storage
      .from('avatars')
      .upload(path, blob, {
        upsert: true,
        contentType: 'image/jpeg',
      });

    if (uploadError) {
      return { ok: true, publicUrl: dataUrl };
    }

    const { data } = supabase.storage.from('avatars').getPublicUrl(path);
    const publicUrl = data?.publicUrl || dataUrl;

    await supabase
      .from('profiles')
      .update({ avatar_url: publicUrl })
      .eq('id', userId);

    return { ok: true, publicUrl };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Fotoğraf yüklenemedi.',
    };
  }
}

export async function uploadCompressedPhotoBlobToSupabase(
  userId: string,
  blob: Blob,
  fallbackDataUrl: string,
  slotIndex = 0
): Promise<string> {
  try {
    const path = `${userId}/photo-${slotIndex}-${Date.now()}.jpg`;
    const { error: uploadError } = await supabase.storage
      .from('avatars')
      .upload(path, blob, {
        upsert: true,
        contentType: 'image/jpeg',
      });

    if (uploadError) {
      return fallbackDataUrl;
    }

    const { data } = supabase.storage.from('avatars').getPublicUrl(path);
    return data?.publicUrl || fallbackDataUrl;
  } catch {
    return fallbackDataUrl;
  }
}

export type UpdateLocationRpcResult =
  | { status: 'visible' }
  | { status: 'in_blind_zone'; zoneLabel: string }
  | { status: 'error'; error: string };

export async function updateMyLocationRpc(params: {
  lat: number;
  lng: number;
  district: string;
  durationMinutes?: number;
}): Promise<UpdateLocationRpcResult> {
  try {
    const { data, error } = await supabase.rpc('update_my_location', {
      p_lat: params.lat,
      p_lng: params.lng,
      p_district: params.district,
      p_duration_minutes: params.durationMinutes ?? CONTINUOUS_VISIBILITY_RPC_MINUTES,
    });

    if (error) {
      console.error('[Karşılaş Supabase] update_my_location RPC error:', error);
      return { status: 'error', error: error.message };
    }

    const payload = (Array.isArray(data) ? data[0] : data) as
      | { status?: string; zone_label?: string }
      | null
      | undefined;

    if (payload?.status === 'in_blind_zone') {
      return {
        status: 'in_blind_zone',
        zoneLabel: payload.zone_label || 'Kör Bölge',
      };
    }

    return { status: 'visible' };
  } catch (err) {
    console.error('[Karşılaş Supabase] update_my_location RPC exception:', err);
    return {
      status: 'error',
      error: err instanceof Error ? err.message : 'Konum güncellenemedi.',
    };
  }
}

export async function clearMyLocationInSupabase(userId: string): Promise<void> {
  if (!userId) return;
  try {
    await executeProfileWrite('update', userId, {
      is_visible: false,
      latitude: null,
      longitude: null,
      location_name: null,
      district: null,
      location: null,
      visible_until: null,
      last_seen_at: new Date().toISOString(),
    });
  } catch (err) {
    console.error('[Karşılaş Supabase] clearMyLocationInSupabase exception:', err);
  }
}

/**
 * Fetches live visible nearby users directly from `public.profiles` (`is_visible = true`,
 * `id != currentUserId`, `latitude IS NOT NULL`, `longitude IS NOT NULL`), computing Haversine
 * distance in meters and applying the viewing user's selected radius and category filter.
 * Falls back to `get_nearby_profiles` RPC if direct table columns are not yet present.
 */
export async function fetchNearbyProfilesFromSupabase(params: {
  currentUserId: string;
  lat: number;
  lng: number;
  radiusMeters: RadiusMeters;
  category: IntentFilter;
}): Promise<NearbyProfileRecord[]> {
  const safeRadius = normalizeRadiusMeters(params.radiusMeters);
  const directRows: RawSupabaseProfileRow[] = [];
  let directQuerySucceeded = false;

  try {
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('is_visible', true)
      .neq('id', params.currentUserId)
      .not('latitude', 'is', null)
      .not('longitude', 'is', null);

    if (error) {
      console.error('[Karşılaş Supabase] direct nearby profiles query error:', {
        code: error.code,
        message: error.message,
        details: error.details,
        hint: error.hint,
      });
    } else if (Array.isArray(data)) {
      directQuerySucceeded = true;
      directRows.push(...(data as RawSupabaseProfileRow[]));
    }
  } catch (err) {
    console.error('[Karşılaş Supabase] direct nearby profiles query exception:', err);
  }

  const mappedDirect = filterAndMapNearbyProfileRows(directRows, {
    currentUserId: params.currentUserId,
    viewerLat: params.lat,
    viewerLng: params.lng,
    radiusMeters: safeRadius,
    categoryFilter: params.category,
  });

  if (directQuerySucceeded && mappedDirect.length > 0) {
    return mappedDirect;
  }

  // Fallback / supplemental check via PostGIS RPC if direct table query failed or returned 0 rows
  try {
    const { data: rpcData, error: rpcError } = await supabase.rpc('get_nearby_profiles', {
      p_lat: params.lat,
      p_lng: params.lng,
      p_radius_meters: safeRadius,
      p_category: params.category === 'all' ? null : params.category,
    });

    if (rpcError) {
      if (!directQuerySucceeded) {
        console.error('[Karşılaş Supabase] get_nearby_profiles RPC error:', rpcError);
      }
      return mappedDirect;
    }

    if (Array.isArray(rpcData) && rpcData.length > 0) {
      return filterAndMapNearbyProfileRows(rpcData as RawSupabaseProfileRow[], {
        currentUserId: params.currentUserId,
        viewerLat: params.lat,
        viewerLng: params.lng,
        radiusMeters: safeRadius,
        categoryFilter: params.category,
      });
    }
  } catch (err) {
    if (!directQuerySucceeded) {
      console.error('[Karşılaş Supabase] get_nearby_profiles RPC exception:', err);
    }
  }

  return mappedDirect;
}

export async function fetchNearbyProfilesRpc(params: {
  currentUserId?: string;
  lat: number;
  lng: number;
  radiusMeters: RadiusMeters;
  category: IntentFilter;
}): Promise<NearbyProfileRecord[] | null> {
  return fetchNearbyProfilesFromSupabase({
    currentUserId: params.currentUserId ?? '',
    lat: params.lat,
    lng: params.lng,
    radiusMeters: params.radiusMeters,
    category: params.category,
  });
}

export async function swipeUserRpc(params: {
  targetId: string;
  action: 'like' | 'pass';
}): Promise<{ ok: boolean; matched: boolean; matchId?: string }> {
  try {
    const { data, error } = await supabase.rpc('swipe_user', {
      p_target_id: params.targetId,
      p_action: params.action,
    });

    if (error) {
      return { ok: false, matched: false };
    }

    const payload = (Array.isArray(data) ? data[0] : data) as
      | { matched?: boolean; match_id?: string }
      | null
      | undefined;

    return {
      ok: true,
      matched: Boolean(payload?.matched),
      matchId: payload?.match_id ? String(payload.match_id) : undefined,
    };
  } catch {
    return { ok: false, matched: false };
  }
}

export async function undoLastPassInSupabase(
  currentUserId: string,
  targetUserId: string
): Promise<void> {
  try {
    await supabase
      .from('swipes')
      .delete()
      .eq('from_user', currentUserId)
      .eq('to_user', targetUserId)
      .eq('action', 'pass');
  } catch {
    // ignore transient error
  }
}

export async function fetchBlindZonesFromSupabase(
  userId: string
): Promise<BlindZone[] | null> {
  try {
    const { data, error } = await supabase
      .from('blind_zones')
      .select('id, label, radius_meters')
      .eq('user_id', userId)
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
  const centerWkt = formatPostgisPointWkt(params.lat, params.lng);
  try {
    const { data, error } = await supabase
      .from('blind_zones')
      .insert({
        user_id: params.userId,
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
  try {
    const nowIso = new Date().toISOString();
    const { data: matchRows, error } = await supabase
      .from('matches')
      .select('id, user_a, user_b, created_at, expires_at')
      .gt('expires_at', nowIso)
      .order('created_at', { ascending: false });

    if (error || !Array.isArray(matchRows)) return null;

    const myMatches = matchRows.filter(
      (row) => row.user_a === currentUserId || row.user_b === currentUserId
    );
    if (myMatches.length === 0) return [];

    const peerIds = Array.from(
      new Set(
        myMatches.map((row) =>
          row.user_a === currentUserId ? String(row.user_b) : String(row.user_a)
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

    return myMatches.map((row) => {
      const peerId = row.user_a === currentUserId ? String(row.user_b) : String(row.user_a);
      const peer = peerMap.get(peerId);
      const peerGender = normalizeGender(peer?.gender);
      const createdMs = row.created_at ? Date.parse(row.created_at) : Date.now();
      const expiresMs = row.expires_at ? Date.parse(row.expires_at) : createdMs + MATCH_TTL_MS;

      return {
        id: String(row.id),
        profileId: peerId,
        displayName: (peer?.nickname ?? '').trim() || 'Karşılaşma',
        avatarSrc: peer?.avatar_url || getDefaultAvatarForGender(peerGender).src,
        intent: normalizeIntent(peer?.category),
        quotedLiveNote: peer?.status_note || '',
        createdAt: Number.isFinite(createdMs) ? createdMs : Date.now(),
        expiresAt: Number.isFinite(expiresMs) ? expiresMs : Date.now() + MATCH_TTL_MS,
        unreadCount: 0,
        messages: [],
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
    const { data, error } = await supabase
      .from('messages')
      .select('id, match_id, sender_id, body, created_at')
      .eq('match_id', matchId)
      .order('created_at', { ascending: true });

    if (error || !Array.isArray(data)) return null;

    return data.map((row) => {
      const text = String(row.body ?? '');
      const createdAt = row.created_at ? Date.parse(row.created_at) : Date.now();
      const scamScan = detectScamOrOffPlatformContent(text);
      const anomalyScan = scanMessageForAnomaly(text, matchCreatedAt, createdAt);

      return {
        id: String(row.id),
        senderId: String(row.sender_id),
        text,
        createdAt: Number.isFinite(createdAt) ? createdAt : Date.now(),
        anomalyTriggered: anomalyScan.triggered,
        anomalyTriggers: anomalyScan.matchedTriggers,
        scamWarningTriggered: scamScan.detected,
      };
    });
  } catch {
    return null;
  }
}

export async function sendMessageToSupabase(params: {
  matchId: string;
  senderId: string;
  body: string;
}): Promise<{ ok: boolean; id?: string; error?: string }> {
  try {
    const { data, error } = await supabase
      .from('messages')
      .insert({
        match_id: params.matchId,
        sender_id: params.senderId,
        body: params.body,
      })
      .select('id')
      .single();

    if (error) {
      return { ok: false, error: error.message };
    }
    return { ok: true, id: data?.id ? String(data.id) : undefined };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Mesaj gönderilemedi.',
    };
  }
}

export async function blockAndReportUserInSupabase(params: {
  reporterId: string;
  targetId: string;
  reason: ReportCategoryId;
  matchId?: string;
}): Promise<void> {
  try {
    await supabase.from('blocks_reports').insert({
      reporter_id: params.reporterId,
      target_id: params.targetId,
      reason: params.reason,
    });

    if (params.matchId) {
      await supabase.from('matches').delete().eq('id', params.matchId);
    } else {
      await supabase
        .from('matches')
        .delete()
        .eq('user_a', params.reporterId)
        .eq('user_b', params.targetId);
      await supabase
        .from('matches')
        .delete()
        .eq('user_a', params.targetId)
        .eq('user_b', params.reporterId);
    }
  } catch {
    // ignore transient failure
  }
}

export async function deleteAccountProfileAndSignOut(userId: string): Promise<void> {
  try {
    await supabase.from('profiles').delete().eq('id', userId);
  } catch {
    // ignore
  }
  try {
    await supabase.auth.signOut();
  } catch {
    // ignore
  }
}
