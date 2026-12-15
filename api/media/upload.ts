import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { detectImageMagicBytes } from '../../src/utils/contentSafety.js';
import type { ApiRequest, ApiResponse } from '../auth/username-signup';

export const ALLOWED_MEDIA_BUCKETS = new Set(['avatars', 'profile-photos']);
export const ALLOWED_MEDIA_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
export const MAX_MEDIA_UPLOAD_BYTES = 5 * 1024 * 1024;
export const UNSAFE_PHOTO_ERROR = 'Uygunsuz veya sakıncalı fotoğraf yüklenemez.';
export const MEDIA_RATE_LIMIT_ERROR =
  'Kısa sürede çok fazla fotoğraf yükledin. Lütfen birkaç dakika sonra tekrar dene.';

const MODERATION_PROMPT =
  'You are a strict safety moderator for a social meetup app. Inspect this photo carefully. ' +
  'Block any nudity, sexually explicit or suggestive content (including lingerie/revealing intimate photos), ' +
  'graphic violence, gore, self-harm, hate symbols, weapons threats, or illegal content. ' +
  'Normal portraits, selfies, everyday social scenes, pets, coffee, and landscapes are safe. ' +
  'Respond ONLY with a valid JSON object matching {"safe": boolean, "reason": string}.';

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

export function parseGeminiModerationResponse(payload: unknown): {
  safe: boolean;
  reason: string;
} {
  if (!payload || typeof payload !== 'object') {
    return { safe: false, reason: 'invalid_response' };
  }

  const root = payload as {
    promptFeedback?: { blockReason?: string };
    candidates?: Array<{
      finishReason?: string;
      content?: { parts?: Array<{ text?: string }> };
    }>;
  };

  if (root.promptFeedback?.blockReason) {
    return { safe: false, reason: root.promptFeedback.blockReason };
  }

  const candidate = root.candidates?.[0];
  if (!candidate) {
    return { safe: false, reason: 'no_candidate' };
  }

  if (
    candidate.finishReason &&
    ['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII'].includes(
      candidate.finishReason.toUpperCase()
    )
  ) {
    return { safe: false, reason: candidate.finishReason };
  }

  const rawText = (candidate.content?.parts ?? [])
    .map((p) => (typeof p?.text === 'string' ? p.text : ''))
    .join('')
    .trim();

  if (!rawText) {
    return { safe: false, reason: 'empty_output' };
  }

  // Strip optional markdown code fences before parsing JSON
  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    const parsed = JSON.parse(cleaned) as { safe?: unknown; reason?: unknown };
    if (parsed && parsed.safe === true) {
      return {
        safe: true,
        reason: typeof parsed.reason === 'string' ? parsed.reason : 'ok',
      };
    }
    return {
      safe: false,
      reason: typeof parsed?.reason === 'string' ? parsed.reason : 'unsafe_content',
    };
  } catch {
    return { safe: false, reason: 'unparseable_json' };
  }
}

export interface MediaUploadHandlerDeps {
  env?: Record<string, string | undefined>;
  createAdminClient?: (url: string, serviceRoleKey: string) => SupabaseClient;
  fetchImpl?: typeof fetch;
  nowMs?: () => number;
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

    // Strip optional data URI prefix
    const cleanBase64 = rawBase64.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '').replace(/\s+/g, '');
    if (!cleanBase64 || !/^[A-Za-z0-9+/=]+$/.test(cleanBase64)) {
      return res.status(422).json({ error: UNSAFE_PHOTO_ERROR });
    }

    const buffer = Buffer.from(cleanBase64, 'base64');
    if (buffer.length === 0) {
      return res.status(422).json({ error: UNSAFE_PHOTO_ERROR });
    }
    if (buffer.length > MAX_MEDIA_UPLOAD_BYTES) {
      return res
        .status(413)
        .json({ error: 'Fotoğraf 5 MB sınırını aşıyor. Lütfen daha küçük bir görsel seç.' });
    }

    // Strict binary magic bytes validation (JPEG / PNG / WebP)
    const detectedMime = detectImageMagicBytes(new Uint8Array(buffer));
    if (!detectedMime) {
      return res.status(422).json({ error: UNSAFE_PHOTO_ERROR });
    }

    const env = deps.env ?? process.env;
    const supabaseUrl = (env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').trim();
    const serviceRoleKey = (env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    const geminiApiKey = (env.GEMINI_API_KEY || '').trim();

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

    // Verify caller JWT strictly server-side (never trust client-supplied userId)
    const { data: userData, error: authError } = await adminClient.auth.getUser(token);
    const verifiedUserId = userData?.user?.id;
    if (authError || !verifiedUserId) {
      return res.status(401).json({ error: 'Oturum geçersiz veya süresi dolmuş.' });
    }

    // Per-user upload rate limit: max 10 uploads per 10 minutes
    const { data: rateLimitAllowed } = await adminClient.rpc('check_rpc_rate_limit', {
      p_user_id: verifiedUserId,
      p_action: 'media_upload',
      p_max_requests: 10,
      p_window_seconds: 600,
    });

    if (rateLimitAllowed === false) {
      return res.status(429).json({ error: MEDIA_RATE_LIMIT_ERROR });
    }

    // Fail-closed Gemini Vision moderation
    if (!geminiApiKey) {
      return res.status(422).json({ error: UNSAFE_PHOTO_ERROR });
    }

    const fetchFn = deps.fetchImpl ?? fetch;
    try {
      const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(
        geminiApiKey
      )}`;

      const geminiResponse = await fetchFn(geminiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'aistudio-build',
        },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                {
                  inlineData: {
                    mimeType: detectedMime,
                    data: cleanBase64,
                  },
                },
                {
                  text: MODERATION_PROMPT,
                },
              ],
            },
          ],
          generationConfig: {
            temperature: 0,
            responseMimeType: 'application/json',
          },
        }),
      });

      if (!geminiResponse.ok) {
        return res.status(422).json({ error: UNSAFE_PHOTO_ERROR });
      }

      const geminiJson = await geminiResponse.json().catch(() => null);
      const verdict = parseGeminiModerationResponse(geminiJson);
      if (verdict.safe !== true) {
        return res.status(422).json({ error: UNSAFE_PHOTO_ERROR });
      }
    } catch {
      // Fail-closed on network/API errors
      return res.status(422).json({ error: UNSAFE_PHOTO_ERROR });
    }

    // Safe -> upload using service-role client under verified user's folder
    const ext = extensionForMime(detectedMime);
    const timestamp = deps.nowMs ? deps.nowMs() : Date.now();
    const path = `${verifiedUserId}/${timestamp}.${ext}`;

    const { error: uploadError } = await adminClient.storage.from(bucket).upload(path, buffer, {
      contentType: detectedMime,
      upsert: true,
    });

    if (uploadError) {
      return res.status(500).json({
        error: 'Fotoğraf depolama alanına yüklenemedi. Lütfen tekrar dene.',
      });
    }

    const { data: urlData } = adminClient.storage.from(bucket).getPublicUrl(path);
    const publicUrl = urlData?.publicUrl ?? '';
    if (!publicUrl) {
      return res.status(500).json({ error: 'Fotoğraf bağlantısı oluşturulamadı.' });
    }

    return res.status(200).json({ publicUrl, path });
  };
}

export default createMediaUploadHandler();
