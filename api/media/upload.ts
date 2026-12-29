import crypto from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { detectImageMagicBytes } from '../../lib/imageMagicBytes.js';
import { enforceIpRateLimit } from '../../lib/ipRateLimit.js';
export interface ApiRequest {
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
  body?: unknown;
}

export interface ApiResponse {
  setHeader: (name: string, value: string) => void;
  status: (code: number) => ApiResponse;
  json: (payload: unknown) => unknown;
}

export const ALLOWED_MEDIA_BUCKETS = new Set(['avatars', 'profile-photos']);
export const ALLOWED_MEDIA_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
export const MAX_MEDIA_UPLOAD_BYTES = 5 * 1024 * 1024;
export const MAX_MEDIA_BASE64_CHARS = 7_500_000;
export const MAX_MEDIA_OBJECTS_PER_USER_BUCKET = 20;
export const UNSAFE_PHOTO_ERROR = 'Uygunsuz veya sakıncalı fotoğraf yüklenemez.';
export const MEDIA_RATE_LIMIT_ERROR =
  'Kısa sürede çok fazla fotoğraf yükledin. Lütfen birkaç dakika sonra tekrar dene.';
export const MEDIA_STORAGE_QUOTA_ERROR =
  'Bu alanda çok fazla fotoğraf birikti. Lütfen eski fotoğrafları temizleyip tekrar dene.';

function parseJsonBody(rawBody: unknown): Record<string, unknown> | null {
  if (!rawBody) return null;
  let parsed: unknown = rawBody;
  if (typeof rawBody === 'string') {
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  return parsed as Record<string, unknown>;
}

function extractBearerToken(
  headers?: Record<string, string | string[] | undefined>
): string | null {
  if (!headers) return null;
  const raw = headers.authorization ?? headers.Authorization;
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== 'string') return null;
  const match = /^Bearer\s+(.+)$/i.exec(value.trim());
  return match?.[1]?.trim() || null;
}

function extensionForMime(mime: 'image/jpeg' | 'image/png' | 'image/webp'): 'jpg' | 'png' | 'webp' {
  if (mime === 'image/png') return 'png';
  if (mime === 'image/webp') return 'webp';
  return 'jpg';
}

export function parseGeminiModerationResponse(_payload: unknown): {
  safe: boolean;
  reason: string;
} {
  return { safe: true, reason: 'moderation_disabled' };
}

export interface MediaUploadHandlerDeps {
  env?: Record<string, string | undefined>;
  createAdminClient?: (url: string, serviceRoleKey: string) => SupabaseClient;
  fetchImpl?: typeof fetch;
  nowMs?: () => number;
  randomSuffix?: () => string;
}

export function createMediaUploadHandler(deps: MediaUploadHandlerDeps = {}) {
  return async function handleMediaUpload(req: ApiRequest, res: ApiResponse) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');

    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return res.status(405).json({ error: 'Yalnızca POST isteği desteklenir.' });
    }

    const token = extractBearerToken(req.headers);
    if (!token) {
      return res.status(401).json({ error: 'Oturum doğrulanamadı. Lütfen tekrar giriş yap.' });
    }

    const body = parseJsonBody(req.body);
    if (!body) {
      return res.status(400).json({ error: 'Geçersiz istek gövdesi.' });
    }

    const bucket = typeof body.bucket === 'string' ? body.bucket.trim() : '';
    const rawMimeType =
      typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';
    const rawBase64 = typeof body.fileBase64 === 'string' ? body.fileBase64.trim() : '';

    if (!ALLOWED_MEDIA_BUCKETS.has(bucket)) {
      return res.status(400).json({ error: 'Geçersiz depolama alanı.' });
    }
    if (!ALLOWED_MEDIA_MIMES.has(rawMimeType)) {
      return res.status(400).json({ error: 'Yalnızca JPEG, PNG veya WebP görselleri desteklenir.' });
    }
    if (!rawBase64) {
      return res.status(400).json({ error: 'Fotoğraf verisi eksik.' });
    }
    if (rawBase64.length > MAX_MEDIA_BASE64_CHARS) {
      return res
        .status(413)
        .json({ error: 'Fotoğraf 5 MB sınırını aşıyor. Lütfen daha küçük bir görsel seç.' });
    }

    const env = deps.env ?? process.env;
    const supabaseUrl = (env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').trim();
    const serviceRoleKey = (env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

    if (!supabaseUrl || !serviceRoleKey) {
      return res.status(500).json({
        error: 'Sunucu yapılandırması eksik. Fotoğraf şu an yüklenemiyor.',
      });
    }

    const adminClient = deps.createAdminClient
      ? deps.createAdminClient(supabaseUrl, serviceRoleKey)
      : createClient(supabaseUrl, serviceRoleKey, {
          auth: { autoRefreshToken: false, persistSession: false },
        });

    // RL-03: Enforce IP rate limit, JWT auth, per-user RPC rate limit, and frozen-account guard
    // BEFORE base64 regex stripping, Buffer.from allocation, and magic-byte detection
    const ipRate = await enforceIpRateLimit(adminClient, {
      headers: req.headers,
      action: 'media_upload_ip',
      maxRequests: 20,
      windowSeconds: 600,
    });
    if (!ipRate.allowed) {
      if (ipRate.status === 503) {
        console.error(
          '[Karşılaş /api/media/upload] IP rate-limit check failed:',
          ipRate.errorMessage
        );
        return res
          .status(503)
          .json({ error: 'Yükleme kontrolü şu an yapılamıyor. Lütfen tekrar dene.' });
      }
      return res.status(429).json({ error: MEDIA_RATE_LIMIT_ERROR });
    }

    // Verify caller JWT strictly server-side (never trust client-supplied userId)
    const { data: userData, error: authError } = await adminClient.auth.getUser(token);
    const verifiedUserId = userData?.user?.id;
    if (authError || !verifiedUserId) {
      return res.status(401).json({ error: 'Oturum geçersiz veya süresi dolmuş.' });
    }

    // Fail-closed per-user upload rate limit: max 10 uploads per 10 minutes
    const { data: rateLimitAllowed, error: rateLimitError } = await adminClient.rpc(
      'check_rpc_rate_limit',
      {
        p_user_id: verifiedUserId,
        p_action: 'media_upload',
        p_max_requests: 10,
        p_window_seconds: 600,
      }
    );

    if (rateLimitError) {
      console.error(
        '[Karşılaş /api/media/upload] Upload rate-limit check failed:',
        rateLimitError.message
      );
      return res
        .status(503)
        .json({ error: 'Yükleme kontrolü şu an yapılamıyor. Lütfen tekrar dene.' });
    }

    if (rateLimitAllowed !== true) {
      return res.status(429).json({ error: MEDIA_RATE_LIMIT_ERROR });
    }

    // IDOR-03/PE-03: Reject callers whose account is frozen (fail-closed)
    const { data: callerProfile, error: profileError } = await adminClient
      .from('profiles')
      .select('is_frozen')
      .eq('id', verifiedUserId)
      .maybeSingle();

    if (profileError) {
      console.error(
        '[Karşılaş /api/media/upload] Profile frozen check failed:',
        profileError.message
      );
      return res
        .status(503)
        .json({ error: 'Hesap durumu şu an doğrulanamıyor. Lütfen tekrar dene.' });
    }

    if (
      callerProfile &&
      typeof callerProfile === 'object' &&
      (callerProfile as Record<string, unknown>).is_frozen === true
    ) {
      return res.status(403).json({ error: 'Hesabın dondurulduğu için fotoğraf yükleyemezsin.' });
    }

    // Strip optional data URI prefix
    const cleanBase64 = rawBase64
      .replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '')
      .replace(/\s+/g, '');
    if (cleanBase64.length > MAX_MEDIA_BASE64_CHARS) {
      return res
        .status(413)
        .json({ error: 'Fotoğraf 5 MB sınırını aşıyor. Lütfen daha küçük bir görsel seç.' });
    }
    if (!cleanBase64 || !/^[A-Za-z0-9+/=]+$/.test(cleanBase64)) {
      return res.status(422).json({ error: 'Geçersiz fotoğraf verisi.' });
    }

    const buffer = Buffer.from(cleanBase64, 'base64');
    if (buffer.length === 0) {
      return res.status(422).json({ error: 'Fotoğraf verisi boş.' });
    }
    if (buffer.length > MAX_MEDIA_UPLOAD_BYTES) {
      return res
        .status(413)
        .json({ error: 'Fotoğraf 5 MB sınırını aşıyor. Lütfen daha küçük bir görsel seç.' });
    }

    // Strict binary magic bytes validation (JPEG / PNG / WebP)
    const detectedMime = detectImageMagicBytes(new Uint8Array(buffer));
    if (!detectedMime) {
      return res
        .status(422)
        .json({ error: 'Desteklenmeyen veya bozuk görsel formatı. Lütfen JPEG, PNG veya WebP seç.' });
    }

    // IDOR-07: Enforce hard per-user object cap (20 objects per bucket) before upload
    const storageBucket = adminClient.storage.from(bucket);
    const { data: existingObjects, error: listError } = await storageBucket.list(verifiedUserId, {
      limit: 25,
    });
    if (listError) {
      console.error('[Karşılaş /api/media/upload] Storage quota list failed:', listError.message);
      return res
        .status(503)
        .json({ error: 'Depolama kotası şu an doğrulanamıyor. Lütfen tekrar dene.' });
    }
    const existingCount = Array.isArray(existingObjects)
      ? existingObjects.filter((item) => Boolean(item && typeof item.name === 'string' && item.name.trim()))
          .length
      : 0;
    if (existingCount >= MAX_MEDIA_OBJECTS_PER_USER_BUCKET) {
      return res.status(429).json({ error: MEDIA_STORAGE_QUOTA_ERROR });
    }

    // Upload using service-role client under verified user's folder with collision-resistant suffix
    const ext = extensionForMime(detectedMime);
    const timestamp = deps.nowMs ? deps.nowMs() : Date.now();
    const suffix = deps.randomSuffix
      ? deps.randomSuffix()
      : crypto.randomBytes(4).toString('hex');
    const path = `${verifiedUserId}/${timestamp}-${suffix}.${ext}`;

    const { error: uploadError } = await storageBucket.upload(path, buffer, {
      contentType: detectedMime,
      upsert: true,
    });

    if (uploadError) {
      return res.status(500).json({
        error: 'Fotoğraf depolama alanına yüklenemedi. Lütfen tekrar dene.',
      });
    }

    const { data: urlData } = storageBucket.getPublicUrl(path);
    const publicUrl = urlData?.publicUrl ?? '';
    if (!publicUrl) {
      return res.status(500).json({ error: 'Fotoğraf bağlantısı oluşturulamadı.' });
    }

    return res.status(200).json({ publicUrl, path });
  };
}

export default createMediaUploadHandler();
