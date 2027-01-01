import crypto from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { detectImageMagicBytes } from '../../lib/imageMagicBytes.js';
import { enforceIpRateLimit } from '../../lib/ipRateLimit.js';
import { stripImageMetadata } from '../../lib/stripImageMetadata.js';
import { parseBoundedJsonBody, validateJsonRequestEnvelope } from '../../lib/apiBodyGuards.js';
export interface ApiRequest {
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
  body?: unknown;
  socket?: { remoteAddress?: string | null };
}

export interface ApiResponse {
  setHeader: (name: string, value: string) => void;
  status: (code: number) => ApiResponse;
  json: (payload: unknown) => unknown;
}

export const ALLOWED_MEDIA_BUCKETS = new Set(['avatars', 'profile-photos']);
export const ALLOWED_MEDIA_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
export const MAX_MEDIA_RAW_BODY_BYTES = 4 * 1024 * 1024; // 4 MB raw JSON envelope cap
export const MAX_MEDIA_UPLOAD_BYTES = 2_900_000; // ~2.9 MB decoded binary (~3.87 MB base64)
export const MAX_MEDIA_BASE64_CHARS = Math.ceil((MAX_MEDIA_UPLOAD_BYTES * 4) / 3) + 128;
export const MAX_MEDIA_OBJECTS_PER_USER_BUCKET = 20;
export const MEDIA_IP_RATE_LIMIT_MAX = 15;
export const MEDIA_IP_RATE_LIMIT_WINDOW_SECONDS = 600;
export const MEDIA_USER_RATE_LIMIT_MAX = 6;
export const MEDIA_USER_RATE_LIMIT_WINDOW_SECONDS = 600;
// Fresh email signup (`signUpWithSupabase`) and Google OAuth `ProfilePhotoSetupScreen`
// upload initial photos BEFORE `ensureUserProfileUpsert` creates the `public.profiles` row.
// Therefore `!callerProfile` is permitted ONLY within a 24h onboarding window for an unbanned
// auth user, and fails closed (403) for older or deleted accounts whose profile row was removed.
export const ONBOARDING_MISSING_PROFILE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const UNSAFE_PHOTO_ERROR =
  'Desteklenmeyen veya bozuk görsel formatı. Lütfen geçerli bir JPEG, PNG veya WebP fotoğrafı seç.';
export const MEDIA_RATE_LIMIT_ERROR =
  'Kısa sürede çok fazla fotoğraf yükledin. Lütfen birkaç dakika sonra tekrar dene.';
export const MEDIA_STORAGE_QUOTA_ERROR =
  'Bu alanda çok fazla fotoğraf birikti. Lütfen eski fotoğrafları temizleyip tekrar dene.';

function isEligibleFreshOnboardingAuthUser(
  authUser: { created_at?: string | null; banned_until?: string | null } | null | undefined,
  nowMs: number
): boolean {
  if (!authUser) return false;
  if (typeof authUser.banned_until === 'string' && authUser.banned_until.trim().length > 0) {
    const bannedUntilMs = Date.parse(authUser.banned_until);
    if (Number.isFinite(bannedUntilMs) && bannedUntilMs > nowMs) {
      return false;
    }
  }
  if (typeof authUser.created_at !== 'string' || authUser.created_at.trim().length === 0) {
    return false;
  }
  const createdMs = Date.parse(authUser.created_at);
  if (!Number.isFinite(createdMs)) return false;
  const ageMs = nowMs - createdMs;
  return ageMs >= -60_000 && ageMs <= ONBOARDING_MISSING_PROFILE_MAX_AGE_MS;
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

function sanitizeSafeLogMessage(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[REDACTED_JWT]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[REDACTED_EMAIL]')
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '[REDACTED_IP]')
    .trim()
    .slice(0, 180);
}

function classifyUserRateLimitFailure(error: { message?: unknown } | null | undefined): string {
  const msg = typeof error?.message === 'string' ? error.message.toLowerCase() : '';
  if (msg.includes('ip_hash_salt') || msg.includes('hash_salt')) {
    return 'missing_ip_hash_salt';
  }
  return 'user_rate_limit_rpc_error';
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

    // PRIV-01/UPL-01: Enforce Content-Type: application/json and <= 4 MB raw body limit BEFORE JSON.parse
    const envelopeCheck = validateJsonRequestEnvelope(req, {
      maxBytes: MAX_MEDIA_RAW_BODY_BYTES,
      allowEmptyBody: false,
    });
    if (!envelopeCheck.ok) {
      return res.status(envelopeCheck.status).json({ error: envelopeCheck.error });
    }

    const token = extractBearerToken(req.headers);
    if (!token) {
      return res.status(401).json({ error: 'Oturum doğrulanamadı. Lütfen tekrar giriş yap.' });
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

    // PRIV-01/UPL-01/RL-03: Enforce IP rate limit via `service_role` adminClient BEFORE JSON body parsing, auth.getUser, and base64 decode
    const ipRate = await enforceIpRateLimit(adminClient, {
      headers: req.headers,
      remoteAddress: req.socket?.remoteAddress,
      action: 'media_upload_ip',
      maxRequests: MEDIA_IP_RATE_LIMIT_MAX,
      windowSeconds: MEDIA_IP_RATE_LIMIT_WINDOW_SECONDS,
    });
    if (!ipRate.allowed) {
      if (ipRate.status === 503) {
        console.error('[Karşılaş /api/media/upload] IP rate-limit check failed:', {
          reasonCode: ipRate.reasonCode,
          rpc: 'check_ip_rate_limit',
          errorCode: ipRate.errorCode ?? null,
          errorMessage: sanitizeSafeLogMessage(ipRate.errorMessage),
        });
        return res
          .status(503)
          .json({ error: 'Yükleme kontrolü şu an yapılamıyor. Lütfen tekrar dene.' });
      }
      return res.status(429).json({ error: MEDIA_RATE_LIMIT_ERROR });
    }

    const parsedBody = parseBoundedJsonBody(req.body, {
      maxBytes: MAX_MEDIA_RAW_BODY_BYTES,
      allowEmptyBody: false,
    });
    if (!parsedBody.ok) {
      return res.status(parsedBody.status).json({ error: parsedBody.error });
    }
    const body = parsedBody.data;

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
        .json({ error: 'Fotoğraf izin verilen boyut sınırını aşıyor. Lütfen daha küçük bir görsel seç.' });
    }

    // Verify caller JWT strictly server-side (never trust client-supplied userId)
    const { data: userData, error: authError } = await adminClient.auth.getUser(token);
    const verifiedUserId = userData?.user?.id;
    if (authError || !verifiedUserId) {
      return res.status(401).json({ error: 'Oturum geçersiz veya süresi dolmuş.' });
    }

    // Fail-closed per-user upload rate limit via `service_role` adminClient: max 6 uploads per 10 minutes
    const { data: rateLimitAllowed, error: rateLimitError } = await adminClient.rpc(
      'check_rpc_rate_limit',
      {
        p_user_id: verifiedUserId,
        p_action: 'media_upload',
        p_max_requests: MEDIA_USER_RATE_LIMIT_MAX,
        p_window_seconds: MEDIA_USER_RATE_LIMIT_WINDOW_SECONDS,
      }
    );

    if (rateLimitError) {
      console.error('[Karşılaş /api/media/upload] Upload rate-limit check failed:', {
        reasonCode: classifyUserRateLimitFailure(rateLimitError),
        rpc: 'check_rpc_rate_limit',
        errorCode: typeof rateLimitError.code === 'string' ? rateLimitError.code : null,
        errorMessage: sanitizeSafeLogMessage(rateLimitError.message),
      });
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

    const nowMs = deps.nowMs ? deps.nowMs() : Date.now();
    // PRIV-03: Guard missing `public.profiles` strictly — only fresh onboarding/signup users
    // (created within 24h and not banned) may upload before `ensureUserProfileUpsert` runs.
    if (!callerProfile) {
      const authUserMeta = userData?.user as
        | { created_at?: string | null; banned_until?: string | null }
        | undefined;
      if (!isEligibleFreshOnboardingAuthUser(authUserMeta, nowMs)) {
        return res
          .status(403)
          .json({ error: 'Profil kaydı bulunamadı. Lütfen yeniden giriş yap.' });
      }
    }

    // Strip optional data URI prefix
    const cleanBase64 = rawBase64
      .replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '')
      .replace(/\s+/g, '');
    if (cleanBase64.length > MAX_MEDIA_BASE64_CHARS) {
      return res
        .status(413)
        .json({ error: 'Fotoğraf izin verilen boyut sınırını aşıyor. Lütfen daha küçük bir görsel seç.' });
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
        .json({ error: 'Fotoğraf izin verilen boyut sınırını aşıyor. Lütfen daha küçük bir görsel seç.' });
    }

    // Strict binary magic bytes validation (JPEG / PNG / WebP)
    const detectedMime = detectImageMagicBytes(new Uint8Array(buffer));
    if (!detectedMime) {
      return res
        .status(422)
        .json({ error: 'Desteklenmeyen veya bozuk görsel formatı. Lütfen JPEG, PNG veya WebP seç.' });
    }

    // PRIV-01: Strip EXIF/GPS/XMP/IPTC/comment metadata server-side before public storage upload
    const stripped = stripImageMetadata(buffer, detectedMime);
    if (!stripped.ok) {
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

    // Upload metadata-stripped buffer under verified user's folder with collision-resistant suffix (no overwrites)
    const ext = extensionForMime(detectedMime);
    const timestamp = nowMs;
    const suffix = deps.randomSuffix
      ? deps.randomSuffix()
      : crypto.randomBytes(8).toString('hex');
    const path = `${verifiedUserId}/${timestamp}-${suffix}.${ext}`;

    const { error: uploadError } = await storageBucket.upload(path, stripped.buffer, {
      contentType: detectedMime,
      upsert: false,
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
