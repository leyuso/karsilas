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
import { detectScamOrOffPlatformContent, scanMessageForAnomaly } from './trustSafetyService';

function normalizeIntent(raw?: string | null): IntentId {
  if (raw === 'coffee' || raw === 'cowork' || raw === 'event' || raw === 'social') {
    return raw;
  }
  return 'coffee';
}

export function normalizeGender(raw?: unknown): Gender | undefined {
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

function computeAgeFromIsoDate(raw?: string | null): number | undefined {
  if (!raw || !/^\d{4}-\d{2}-\d{2}/.test(raw)) return undefined;
  const [y, m, d] = raw.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return undefined;
  const now = new Date();
  let age = now.getFullYear() - y;
  const monthDiff = now.getMonth() - (m - 1);
  if (monthDiff < 0 || (monthDiff === 0 && now.getDate() < d)) {
    age -= 1;
  }
  return age >= 18 && age < 120 ? age : undefined;
}

export interface SupabaseProfileRow {
  id: string;
  nickname?: string | null;
  gender?: string | null;
  profession?: string | null;
  birth_date?: string | null;
  age?: number | null;
  category?: string | null;
  status_note?: string | null;
  avatar_url?: string | null;
  radius_meters?: number | null;
  district?: string | null;
  visible_until?: string | null;
  distance_meters?: number | null;
}

export async function ensureUserProfileUpsert(params: {
  userId: string;
  nickname: string;
  gender?: Gender;
  profession?: string;
  category?: IntentId;
  statusNote?: string;
  avatarUrl?: string;
  radiusMeters?: RadiusMeters;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const defaultAvatar = getDefaultAvatarForGender(params.gender).src;
    const basePayload = {
      id: params.userId,
      nickname: params.nickname.trim() || 'Misafir',
      profession: params.profession?.trim() || null,
      category: params.category ?? 'coffee',
      status_note: params.statusNote?.trim() || 'Şu an yakın çevrede sohbete açığım.',
      avatar_url: params.avatarUrl || defaultAvatar,
      radius_meters: params.radiusMeters ?? 500,
    };

    const fullPayload = {
      ...basePayload,
      gender: params.gender ?? null,
    };

    const { error } = await supabase
      .from('profiles')
      .upsert(fullPayload, { onConflict: 'id' });

    if (error) {
      // Fallback if DB schema doesn't yet have the `gender` column
      if (error.message.toLowerCase().includes('gender')) {
        const retry = await supabase
          .from('profiles')
          .upsert(basePayload, { onConflict: 'id' });
        if (!retry.error) return { ok: true };
        return { ok: false, error: retry.error.message };
      }
      return { ok: false, error: error.message };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Profil eşitlenemedi.',
    };
  }
}

export async function fetchUserProfileFromSupabase(
  userId: string
): Promise<SupabaseProfileRow | null> {
  try {
    const { data, error } = await supabase
      .from('profiles')
      .select('id, nickname, gender, profession, category, status_note, avatar_url, radius_meters, visible_until')
      .eq('id', userId)
      .maybeSingle();

    if (error && error.message.toLowerCase().includes('gender')) {
      const retry = await supabase
        .from('profiles')
        .select('id, nickname, profession, category, status_note, avatar_url, radius_meters, visible_until')
        .eq('id', userId)
        .maybeSingle();
      if (retry.error || !retry.data) return null;
      return retry.data as SupabaseProfileRow;
    }

    if (error || !data) return null;
    return data as SupabaseProfileRow;
  } catch {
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
    return {
      status: 'error',
      error: err instanceof Error ? err.message : 'Konum güncellenemedi.',
    };
  }
}

export async function clearMyLocationInSupabase(userId: string): Promise<void> {
  try {
    await supabase
      .from('profiles')
      .update({ location: null, visible_until: null })
      .eq('id', userId);
  } catch {
    // ignore transient network failure
  }
}

export async function fetchNearbyProfilesRpc(params: {
  lat: number;
  lng: number;
  radiusMeters: RadiusMeters;
  category: IntentFilter;
}): Promise<NearbyProfileRecord[] | null> {
  try {
    const { data, error } = await supabase.rpc('get_nearby_profiles', {
      p_lat: params.lat,
      p_lng: params.lng,
      p_radius_meters: params.radiusMeters,
      p_category: params.category === 'all' ? null : params.category,
    });

    if (error || !Array.isArray(data)) {
      return null;
    }

    const now = Date.now();
    return (data as SupabaseProfileRow[]).map((row) => {
      const nickname = (row.nickname ?? '').trim() || 'Kullanıcı';
      const gender = normalizeGender(row.gender);
      const avatarSrc = row.avatar_url || getDefaultAvatarForGender(gender).src;
      const visibleUntil = row.visible_until ? Date.parse(row.visible_until) : now + 25 * 60 * 1000;
      const resolvedAge =
        typeof row.age === 'number' && row.age >= 18
          ? Math.round(row.age)
          : computeAgeFromIsoDate(row.birth_date);

      return {
        id: String(row.id),
        firstName: nickname,
        lastInitial: '',
        age: resolvedAge,
        gender,
        occupation: row.profession?.trim() || undefined,
        photos: [
          {
            id: `sb_${row.id}_0`,
            src: avatarSrc,
            alt: `${nickname} profil görseli`,
            objectPosition: 'center 20%',
          },
        ],
        intent: normalizeIntent(row.category),
        liveNote: row.status_note || 'Şu an yakın çevrede aktif.',
        isVerified: true,
        status: 'active',
        serverDistanceMeters:
          typeof row.distance_meters === 'number' ? Math.round(row.distance_meters) : 50,
        areaLabel: row.district || 'Yakın Çevre',
        sessionExpiresAt: Number.isFinite(visibleUntil) ? visibleUntil : now + 25 * 60 * 1000,
        willMutualMatch: false,
        icebreakers: [],
        behavioral: {
          accountAgeDays: 14,
          sameSpotWaveStreak: 0,
        },
        uniqueReporterIds: [],
        reports: [],
      };
    });
  } catch {
    return null;
  }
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
