import crypto from 'node:crypto';
import * as webpushModule from 'web-push';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { isAllowedPushEndpoint } from '../../lib/pushEndpoint.js';
import { enforceIpRateLimit } from '../../lib/ipRateLimit.js';
import { parseBoundedJsonBody, validateJsonRequestEnvelope } from '../../lib/apiBodyGuards.js';

export const MAX_PUSH_BODY_BYTES = 16 * 1024; // 16 KB raw JSON cap

const webpush =
  (webpushModule as unknown as { default?: typeof webpushModule }).default ?? webpushModule;

export interface PushApiRequest {
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
  body?: unknown;
  socket?: { remoteAddress?: string | null };
}

export interface PushApiResponse {
  setHeader: (name: string, value: string) => void;
  status: (code: number) => PushApiResponse;
  json: (payload: unknown) => unknown;
}

export type PushEventType = 'message' | 'match' | 'request' | 'test';

export interface PushDeliveryErrorDetail {
  statusCode: number;
  message: string;
}

export interface PushSubscriptionRow {
  endpoint?: string | null;
  p256dh?: string | null;
  auth?: string | null;
  subscription?: {
    endpoint?: string | null;
    expirationTime?: number | null;
    keys?: {
      p256dh?: string | null;
      auth?: string | null;
    } | null;
  } | null;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const POSITIVE_INT_ID_REGEX = /^\d{1,20}$/;
const ALLOWED_TYPES = new Set<PushEventType>(['message', 'match', 'request', 'test']);

const FIXED_PUSH_BODY_BY_TYPE: Record<Exclude<PushEventType, 'message'>, string> = {
  match: 'Yeni bir eşleşmen var! 10 dakikalık sohbet başladı.',
  request: 'Yeni bir tanışma isteğin var.',
  test: 'Arka plan bildirimleri sorunsuz çalışıyor!',
};

function parseValidMessageId(raw: unknown): string {
  if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw > 0) {
    return String(raw);
  }
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (UUID_REGEX.test(trimmed) || POSITIVE_INT_ID_REGEX.test(trimmed)) {
    return trimmed;
  }
  return '';
}

function isMissingColumnError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  if (err.code === '42703' || err.code === 'PGRST204') return true;
  const msg = typeof err.message === 'string' ? err.message : '';
  return /does not exist|could not find the .* column/i.test(msg);
}

export const PUSH_DELIVERY_OPTIONS = {
  TTL: 86400,
  urgency: 'high' as const,
  timeout: 8000,
};

function sanitizeText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

function sanitizeSafeRelativeUrl(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed.slice(0, 240);
  }
  return fallback;
}

function extractBearerToken(req: PushApiRequest): string {
  const headerVal = req.headers?.authorization ?? req.headers?.Authorization;
  const raw = Array.isArray(headerVal) ? headerVal[0] : headerVal;
  if (typeof raw !== 'string') return '';
  const match = /^Bearer\s+(.+)$/i.exec(raw.trim());
  return match ? match[1].trim() : '';
}

export function resolvePushEnvConfig(env: NodeJS.ProcessEnv = process.env):
  | {
      ok: true;
      vapidPublicKey: string;
      vapidPrivateKey: string;
      vapidSubject: string;
      supabaseUrl: string;
      supabaseServiceRoleKey: string;
    }
  | {
      ok: false;
      missingVar: string;
      error: string;
    } {
  const vapidPublicKey = (
    env.VAPID_PUBLIC_KEY ||
    env.VITE_VAPID_PUBLIC_KEY ||
    env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ||
    ''
  ).trim();
  if (!vapidPublicKey) {
    return { ok: false, missingVar: 'VAPID_PUBLIC_KEY', error: 'Missing env var: VAPID_PUBLIC_KEY' };
  }

  const vapidPrivateKey = (env.VAPID_PRIVATE_KEY || '').trim();
  if (!vapidPrivateKey) {
    return {
      ok: false,
      missingVar: 'VAPID_PRIVATE_KEY',
      error: 'Missing env var: VAPID_PRIVATE_KEY',
    };
  }

  const supabaseUrl = (
    env.SUPABASE_URL ||
    env.VITE_SUPABASE_URL ||
    env.NEXT_PUBLIC_SUPABASE_URL ||
    ''
  )
    .trim()
    .replace(/\/$/, '');
  if (!supabaseUrl) {
    return { ok: false, missingVar: 'SUPABASE_URL', error: 'Missing env var: SUPABASE_URL' };
  }

  const supabaseServiceRoleKey = (env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!supabaseServiceRoleKey) {
    return {
      ok: false,
      missingVar: 'SUPABASE_SERVICE_ROLE_KEY',
      error: 'Missing env var: SUPABASE_SERVICE_ROLE_KEY',
    };
  }

  const rawSubject = (env.VAPID_SUBJECT || '').trim();
  const vapidSubject =
    rawSubject && (rawSubject.startsWith('mailto:') || rawSubject.startsWith('https://'))
      ? rawSubject
      : 'mailto:destek@karsilas.app';

  return {
    ok: true,
    vapidPublicKey,
    vapidPrivateKey,
    vapidSubject,
    supabaseUrl,
    supabaseServiceRoleKey,
  };
}

export function buildPushSubscriptionFromRow(
  row: PushSubscriptionRow
): webpushModule.PushSubscription | null {
  const directEndpoint = typeof row?.endpoint === 'string' ? row.endpoint.trim() : '';
  const directP256dh = typeof row?.p256dh === 'string' ? row.p256dh.trim() : '';
  const directAuth = typeof row?.auth === 'string' ? row.auth.trim() : '';

  if (directEndpoint && directP256dh && directAuth) {
    return {
      endpoint: directEndpoint,
      keys: {
        p256dh: directP256dh,
        auth: directAuth,
      },
    };
  }

  const jsonSub = row?.subscription;
  const fallbackEndpoint =
    typeof jsonSub?.endpoint === 'string' ? jsonSub.endpoint.trim() : directEndpoint;
  const fallbackP256dh =
    typeof jsonSub?.keys?.p256dh === 'string' ? jsonSub.keys.p256dh.trim() : directP256dh;
  const fallbackAuth =
    typeof jsonSub?.keys?.auth === 'string' ? jsonSub.keys.auth.trim() : directAuth;

  if (fallbackEndpoint && fallbackP256dh && fallbackAuth) {
    return {
      endpoint: fallbackEndpoint,
      keys: {
        p256dh: fallbackP256dh,
        auth: fallbackAuth,
      },
    };
  }

  return null;
}

const GENERIC_MESSAGE_TITLES = new Set(['yeni mesaj', 'karşılaş', 'karsilas', 'yeni bildirim']);

function stripRedundantSenderPrefix(bodyText: string, senderName: string): string {
  const trimmedBody = bodyText.trim();
  const trimmedSender = senderName.trim();
  if (!trimmedBody || !trimmedSender) return trimmedBody;
  const escaped = trimmedSender.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const prefixRegex = new RegExp(`^${escaped}\\s*:\\s*`, 'i');
  const stripped = trimmedBody.replace(prefixRegex, '').trim();
  return stripped || trimmedBody;
}

function extractMatchIdFromRelativeUrl(urlStr: string): string {
  try {
    const parsed = new URL(urlStr, 'https://karsilas.local');
    const raw =
      parsed.searchParams.get('chat') ||
      parsed.searchParams.get('matchId') ||
      parsed.searchParams.get('match') ||
      '';
    return raw.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
  } catch {
    return '';
  }
}

export function buildNormalizedPushPayload(params: {
  type: PushEventType;
  title?: unknown;
  body?: unknown;
  url?: unknown;
  messageId?: unknown;
  matchId?: unknown;
  senderName?: unknown;
  nowMs?: number;
  nonce?: string;
}) {
  const nowMs = params.nowMs ?? Date.now();
  const nonce = params.nonce ?? crypto.randomBytes(3).toString('hex');
  const safeMessageId =
    typeof params.messageId === 'string' || typeof params.messageId === 'number'
      ? String(params.messageId).trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48)
      : '';

  const cleanSenderName = sanitizeText(params.senderName, 60);
  const rawTitle = sanitizeText(params.title, 70);

  const defaultTitle =
    params.type === 'message'
      ? cleanSenderName || 'Karşılaş'
      : params.type === 'match'
        ? 'Yeni Karşılaşma! ✨'
        : params.type === 'request'
          ? 'Yeni Karşılaşma! ✨'
          : 'Test Bildirimi';

  const defaultBody =
    params.type === 'message'
      ? 'Yeni bir bildirimin var.'
      : params.type === 'match'
        ? 'Yeni bir eşleşmen var! 10 dakikalık sohbet başladı.'
        : params.type === 'request'
          ? 'Yeni bir tanışma isteğin var.'
          : 'Arka plan bildirimleri sorunsuz çalışıyor!';

  const defaultUrl =
    params.type === 'request'
      ? '/?tab=notifications'
      : params.type === 'test'
        ? '/?tab=profile'
        : '/?tab=chat';

  let title = rawTitle || defaultTitle;
  if (params.type === 'message') {
    if (cleanSenderName && (!rawTitle || GENERIC_MESSAGE_TITLES.has(rawTitle.toLowerCase()))) {
      title = cleanSenderName;
    } else if (!rawTitle || GENERIC_MESSAGE_TITLES.has(rawTitle.toLowerCase())) {
      title = cleanSenderName || 'Karşılaş';
    }
  }

  const maxBodyLen = params.type === 'message' ? 120 : 160;
  const rawBodyText = typeof params.body === 'string' ? params.body : '';
  const dedupedBodyText =
    params.type === 'message'
      ? stripRedundantSenderPrefix(rawBodyText, cleanSenderName || title)
      : rawBodyText;
  const body = sanitizeText(dedupedBodyText, maxBodyLen) || defaultBody;
  const url = sanitizeSafeRelativeUrl(params.url, defaultUrl);
  const explicitMatchId =
    typeof params.matchId === 'string'
      ? params.matchId.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48)
      : '';
  const safeMatchId = explicitMatchId || extractMatchIdFromRelativeUrl(url);
  const tag =
    params.type === 'message'
      ? `msg-${safeMessageId || nowMs}-${nonce}`
      : `${params.type}-${nowMs}-${nonce}`;

  return {
    type: params.type,
    title,
    body,
    senderName: cleanSenderName || undefined,
    url,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    messageId: safeMessageId || undefined,
    matchId: safeMatchId || undefined,
    tag,
    data: {
      url,
      type: params.type,
      messageId: safeMessageId || undefined,
      matchId: safeMatchId || undefined,
    },
  };
}

export interface PushSendHandlerDeps {
  env?: NodeJS.ProcessEnv;
  createAdminClient?: (url: string, serviceRoleKey: string) => SupabaseClient;
  sendNotification?: (
    subscription: webpushModule.PushSubscription,
    payload: string,
    options: typeof PUSH_DELIVERY_OPTIONS
  ) => Promise<unknown>;
  nowMs?: () => number;
}

const INTERACTION_LOOKBACK_MS = 24 * 60 * 60 * 1000;

export function createPushSendHandler(deps: PushSendHandlerDeps = {}) {
  return async function handler(req: PushApiRequest, res: PushApiResponse) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
    }

    const envConfig = resolvePushEnvConfig(deps.env ?? process.env);
    if (!envConfig.ok) {
      console.error('[Karşılaş /api/push/send]', envConfig.error);
      return res.status(500).json({ ok: false, error: 'Server push configuration incomplete' });
    }

    // PRIV-01/UPL-01: Enforce Content-Type: application/json and 16 KB raw byte limit BEFORE JSON.parse
    const envelopeCheck = validateJsonRequestEnvelope(req, {
      maxBytes: MAX_PUSH_BODY_BYTES,
      allowEmptyBody: false,
    });
    if (!envelopeCheck.ok) {
      return res.status(envelopeCheck.status).json({ ok: false, error: envelopeCheck.error });
    }

    const accessToken = extractBearerToken(req);
    if (!accessToken) {
      return res.status(401).json({ ok: false, error: 'Unauthorized: missing Bearer token' });
    }

    const nowMs = deps.nowMs ? deps.nowMs() : Date.now();

    try {
      const supabaseAdmin = deps.createAdminClient
        ? deps.createAdminClient(envConfig.supabaseUrl, envConfig.supabaseServiceRoleKey)
        : createClient(envConfig.supabaseUrl, envConfig.supabaseServiceRoleKey, {
            auth: { persistSession: false, autoRefreshToken: false },
          });

      // PRIV-01/UPL-01: Enforce fail-closed IP-level rate limit BEFORE JSON body parsing & auth.getUser
      const ipRate = await enforceIpRateLimit(supabaseAdmin, {
        headers: req.headers,
        remoteAddress: req.socket?.remoteAddress,
        action: 'push_send_ip',
        maxRequests: 60,
        windowSeconds: 60,
      });
      if (!ipRate.allowed) {
        if (ipRate.status === 503) {
          console.error(
            '[Karşılaş /api/push/send] IP rate limit check failed:',
            ipRate.errorMessage
          );
          return res.status(503).json({ ok: false, error: 'Service temporarily unavailable' });
        }
        return res.status(429).json({ ok: false, error: 'Too many push requests' });
      }

      const parsedBody = parseBoundedJsonBody(req.body, {
        maxBytes: MAX_PUSH_BODY_BYTES,
        allowEmptyBody: false,
      });
      if (!parsedBody.ok) {
        return res.status(parsedBody.status).json({ ok: false, error: parsedBody.error });
      }
      const body = parsedBody.data;
      const recipientId = typeof body.recipientId === 'string' ? body.recipientId.trim() : '';
      const pushTypeRaw = typeof body.type === 'string' ? body.type.trim().toLowerCase() : '';

      if (!UUID_REGEX.test(recipientId)) {
        return res.status(400).json({ ok: false, error: 'Invalid recipientId' });
      }

      if (!ALLOWED_TYPES.has(pushTypeRaw as PushEventType)) {
        return res.status(400).json({ ok: false, error: 'Invalid push type' });
      }
      const pushType = pushTypeRaw as PushEventType;

      // Verify caller session strictly on the server
      const { data: authData, error: authError } = await supabaseAdmin.auth.getUser(accessToken);
      const senderId = authData?.user?.id ?? '';
      if (authError || !UUID_REGEX.test(senderId)) {
        return res.status(401).json({ ok: false, error: 'Invalid or expired session token' });
      }

      // RL-01: Fail-closed server-side RPC rate limiting for ALL push types (including 'test')
      const rateLimitConfig =
        pushType === 'test'
          ? { action: 'push_test', maxRequests: 5, windowSeconds: 600 }
          : pushType === 'request'
            ? { action: 'push_request', maxRequests: 10, windowSeconds: 600 }
            : { action: 'push_send', maxRequests: 30, windowSeconds: 60 };

      const { data: rateAllowed, error: rateError } = await supabaseAdmin.rpc(
        'check_rpc_rate_limit',
        {
          p_user_id: senderId,
          p_action: rateLimitConfig.action,
          p_max_requests: rateLimitConfig.maxRequests,
          p_window_seconds: rateLimitConfig.windowSeconds,
        }
      );

      if (rateError) {
        console.error('[Karşılaş /api/push/send] Rate limit check failed:', rateError.message);
        return res.status(503).json({ ok: false, error: 'Service temporarily unavailable' });
      }

      if (rateAllowed !== true) {
        return res.status(429).json({ ok: false, error: 'Too many push requests' });
      }

      // IDOR-03/PE-03: Reject frozen or incomplete-onboarding callers (fail-closed) and load sender display name once
      const { data: senderProfile, error: senderProfileErr } = await supabaseAdmin
        .from('profiles')
        .select('is_frozen, onboarding_completed, display_name, nickname, full_name')
        .eq('id', senderId)
        .maybeSingle();

      if (senderProfileErr) {
        console.error(
          '[Karşılaş /api/push/send] Sender profile check failed:',
          senderProfileErr.message
        );
        return res.status(503).json({ ok: false, error: 'Service temporarily unavailable' });
      }

      // PRIV-03: Fail closed when sender profile is missing (e.g., deleted account with unexpired JWT)
      if (!senderProfile || typeof senderProfile !== 'object') {
        return res.status(403).json({ ok: false, error: 'Sender profile not found' });
      }

      const senderRecord = senderProfile as Record<string, unknown>;
      if (senderRecord.is_frozen === true) {
        return res.status(403).json({ ok: false, error: 'Account is frozen' });
      }
      if (senderRecord.onboarding_completed !== true) {
        return res.status(403).json({ ok: false, error: 'Profile onboarding not completed' });
      }

      let verifiedMatchId = '';
      let verifiedMessageId = '';
      let verifiedMessageBody = '';

      // Enforce authorization rules by event type
      if (pushType === 'test') {
        if (recipientId !== senderId) {
          return res
            .status(403)
            .json({ ok: false, error: 'Test notifications can only target your own account' });
        }
      } else {
        if (recipientId === senderId) {
          return res.status(400).json({ ok: false, error: 'Cannot send push notification to self' });
        }

        // Fail-closed block check against `user_blocks` in either direction
        const { data: blockRows, error: blockErr } = await supabaseAdmin
          .from('user_blocks')
          .select('id')
          .or(
            `and(blocker_id.eq.${recipientId},blocked_id.eq.${senderId}),and(blocker_id.eq.${senderId},blocked_id.eq.${recipientId})`
          )
          .limit(1);

        if (blockErr) {
          console.error('[Karşılaş /api/push/send] Block check failed:', blockErr.message);
          return res.status(503).json({ ok: false, error: 'Service temporarily unavailable' });
        }

        if (Array.isArray(blockRows) && blockRows.length > 0) {
          return res.status(200).json({ ok: true });
        }

        // For `request` pushes, verify a real pending meetup_requests row (or recent 24h interaction)
        if (pushType === 'request') {
          const interactionCutoffIso = new Date(nowMs - INTERACTION_LOOKBACK_MS).toISOString();
          const [
            { data: reqRows, error: reqErr },
            { data: intRows, error: intErr },
            { data: rejRows, error: rejErr },
          ] = await Promise.all([
            supabaseAdmin
              .from('meetup_requests')
              .select('id, status')
              .eq('sender_id', senderId)
              .eq('receiver_id', recipientId)
              .eq('status', 'pending')
              .limit(1),
            supabaseAdmin
              .from('interactions')
              .select('id')
              .eq('sender_id', senderId)
              .eq('receiver_id', recipientId)
              .in('action', ['wave', 'priority_note'])
              .gte('created_at', interactionCutoffIso)
              .limit(1),
            supabaseAdmin
              .from('meetup_request_rejections')
              .select('id')
              .eq('rejector_id', recipientId)
              .eq('rejected_sender_id', senderId)
              .limit(1),
          ]);

          if (rejErr) {
            console.error('[Karşılaş /api/push/send] Rejection check failed:', rejErr.message);
            return res.status(503).json({ ok: false, error: 'Service temporarily unavailable' });
          }

          if (Array.isArray(rejRows) && rejRows.length > 0) {
            return res.status(200).json({ ok: true });
          }

          const hasPendingMeetupReq = !reqErr && Array.isArray(reqRows) && reqRows.length > 0;
          const hasRecentInteraction = !intErr && Array.isArray(intRows) && intRows.length > 0;

          if (!hasPendingMeetupReq && !hasRecentInteraction) {
            if (reqErr || intErr) {
              console.error(
                '[Karşılaş /api/push/send] Request verification failed:',
                reqErr?.message ?? intErr?.message
              );
              return res.status(503).json({ ok: false, error: 'Service temporarily unavailable' });
            }
            return res
              .status(403)
              .json({ ok: false, error: 'No pending meetup request between sender and recipient' });
          }
        }

        // Require an active, unended, non-expired match for message / match pushes (fail-closed)
        if (pushType === 'message' || pushType === 'match') {
          const { data: matchRows, error: matchErr } = await supabaseAdmin
            .from('matches')
            .select('id, status, ended_at, expires_at')
            .or(
              `and(user_a.eq.${senderId},user_b.eq.${recipientId}),and(user_a.eq.${recipientId},user_b.eq.${senderId})`
            )
            .limit(5);

          if (matchErr) {
            console.error('[Karşılaş /api/push/send] Match verification failed:', matchErr.message);
            return res.status(503).json({ ok: false, error: 'Service temporarily unavailable' });
          }

          const activeMatches = (Array.isArray(matchRows) ? matchRows : []).filter((m) => {
            const rec = m as {
              id?: string;
              status?: string | null;
              ended_at?: string | null;
              expires_at?: string | null;
            };
            const isActiveStatus = rec.status === 'active';
            const isNotEnded = rec.ended_at === null || rec.ended_at === undefined;
            const expiresMs = rec.expires_at ? Date.parse(rec.expires_at) : Number.NaN;
            const isNotExpired =
              rec.expires_at === null ||
              rec.expires_at === undefined ||
              (Number.isFinite(expiresMs) && expiresMs > nowMs);
            return isActiveStatus && isNotEnded && isNotExpired;
          });

          if (activeMatches.length === 0) {
            return res
              .status(403)
              .json({ ok: false, error: 'No active match between sender and recipient' });
          }

          const requestedMatchId =
            (typeof body.matchId === 'string'
              ? body.matchId.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48)
              : '') ||
            extractMatchIdFromRelativeUrl(typeof body.url === 'string' ? body.url : '');
          const matchedActiveRow = requestedMatchId
            ? activeMatches.find((m) => String((m as { id?: string }).id ?? '') === requestedMatchId)
            : undefined;
          verifiedMatchId = String(
            (matchedActiveRow as { id?: string } | undefined)?.id ??
              (activeMatches[0] as { id?: string } | undefined)?.id ??
              ''
          );

          if (pushType === 'match') {
            if (!verifiedMatchId) {
              return res
                .status(403)
                .json({ ok: false, error: 'No active match between sender and recipient' });
            }
            // Server-side per-(match_id, recipient_id) deduplication (max 1 match push per 24h)
            const { data: matchDedupAllowed, error: matchDedupErr } = await supabaseAdmin.rpc(
              'check_rpc_rate_limit',
              {
                p_user_id: recipientId,
                p_action: `push_match_dedup:${verifiedMatchId}`,
                p_max_requests: 1,
                p_window_seconds: 86400,
              }
            );
            if (matchDedupErr) {
              console.error(
                '[Karşılaş /api/push/send] Match push deduplication check failed:',
                matchDedupErr.message
              );
              return res.status(503).json({ ok: false, error: 'Service temporarily unavailable' });
            }
            if (matchDedupAllowed !== true) {
              return res.status(200).json({ ok: true });
            }
          }

          // PE-01: For 'message' pushes, verify the real public.messages row by (id, match_id, sender_id)
          // and derive preview text strictly from the database row (never trusting client body.body)
          if (pushType === 'message') {
            const candidateMessageId = parseValidMessageId(body.messageId);
            if (!candidateMessageId || !verifiedMatchId) {
              return res.status(400).json({ ok: false, error: 'Invalid or missing messageId' });
            }

            let messageRow: Record<string, unknown> | null = null;
            const firstMsgQuery = await supabaseAdmin
              .from('messages')
              .select('id, match_id, sender_id, body, image_url, is_deleted')
              .eq('id', candidateMessageId)
              .eq('match_id', verifiedMatchId)
              .eq('sender_id', senderId)
              .maybeSingle();

            if (firstMsgQuery.error && isMissingColumnError(firstMsgQuery.error)) {
              const fallbackMsgQuery = await supabaseAdmin
                .from('messages')
                .select('id, match_id, sender_id, body')
                .eq('id', candidateMessageId)
                .eq('match_id', verifiedMatchId)
                .eq('sender_id', senderId)
                .maybeSingle();
              if (fallbackMsgQuery.error) {
                console.error(
                  '[Karşılaş /api/push/send] Message verification failed:',
                  fallbackMsgQuery.error.message
                );
                return res.status(503).json({ ok: false, error: 'Service temporarily unavailable' });
              }
              messageRow = (fallbackMsgQuery.data as Record<string, unknown> | null) ?? null;
            } else if (firstMsgQuery.error) {
              console.error(
                '[Karşılaş /api/push/send] Message verification failed:',
                firstMsgQuery.error.message
              );
              return res.status(503).json({ ok: false, error: 'Service temporarily unavailable' });
            } else {
              messageRow = (firstMsgQuery.data as Record<string, unknown> | null) ?? null;
            }

            if (!messageRow) {
              return res
                .status(403)
                .json({ ok: false, error: 'Message not found or not authorized' });
            }

            if (messageRow.is_deleted === true) {
              return res.status(200).json({ ok: true });
            }

            verifiedMessageId = String(messageRow.id ?? candidateMessageId);
            const dbBodyText = sanitizeText(messageRow.body, 120);
            const hasImage =
              typeof messageRow.image_url === 'string' && messageRow.image_url.trim().length > 0;
            verifiedMessageBody = dbBodyText || (hasImage ? '📷 Fotoğraf' : 'Yeni bir mesajın var.');
          }
        }

        // Verify recipient profile is active (not frozen), has notifications enabled,
        // and for 'message' pushes suppress duplicate OS push if recipient is viewing this exact chat.
        let recipientProfile: Record<string, unknown> | null = null;
        let recipientProfileErr: { code?: string; message?: string } | null = null;

        const primaryRecipientQuery = await supabaseAdmin
          .from('profiles')
          .select('id, is_frozen, notifications_enabled, active_chat_match_id, last_seen_at')
          .eq('id', recipientId)
          .maybeSingle();
        recipientProfile = (primaryRecipientQuery.data as Record<string, unknown> | null) ?? null;
        recipientProfileErr = primaryRecipientQuery.error;

        if (recipientProfileErr && isMissingColumnError(recipientProfileErr)) {
          const fallbackRecipientQuery = await supabaseAdmin
            .from('profiles')
            .select('id, is_frozen, notifications_enabled')
            .eq('id', recipientId)
            .maybeSingle();
          recipientProfile = (fallbackRecipientQuery.data as Record<string, unknown> | null) ?? null;
          recipientProfileErr = fallbackRecipientQuery.error;

          if (recipientProfileErr && isMissingColumnError(recipientProfileErr)) {
            const minimalRecipientQuery = await supabaseAdmin
              .from('profiles')
              .select('id, is_frozen')
              .eq('id', recipientId)
              .maybeSingle();
            recipientProfile =
              (minimalRecipientQuery.data as Record<string, unknown> | null) ?? null;
            recipientProfileErr = minimalRecipientQuery.error;
          }
        }

        if (recipientProfileErr) {
          console.error(
            '[Karşılaş /api/push/send] Recipient profile check failed:',
            recipientProfileErr.message
          );
          return res.status(503).json({ ok: false, error: 'Service temporarily unavailable' });
        }

        if (
          !recipientProfile ||
          recipientProfile.is_frozen === true ||
          recipientProfile.notifications_enabled === false
        ) {
          return res.status(200).json({ ok: true });
        }

        if (pushType === 'message' && verifiedMatchId) {
          const activeChatId = String(recipientProfile.active_chat_match_id ?? '');
          const lastSeenRaw = String(recipientProfile.last_seen_at ?? '');
          const lastSeenMs = lastSeenRaw ? Date.parse(lastSeenRaw) : Number.NaN;
          const isFreshHeartbeat =
            Number.isFinite(lastSeenMs) && nowMs - lastSeenMs <= 120_000;
          if (activeChatId === verifiedMatchId && isFreshHeartbeat) {
            return res.status(200).json({ ok: true });
          }
        }
      }

      // Fetch push subscriptions for recipient across iOS PWA, Android, and desktop using Service Role (capped to 20)
      const { data: subscriptionRows, error: subError } = await supabaseAdmin
        .from('push_subscriptions')
        .select('endpoint, p256dh, auth, subscription')
        .eq('user_id', recipientId)
        .limit(20);

      if (subError) {
        console.error(
          '[Karşılaş /api/push/send] Failed to query push_subscriptions:',
          subError.message
        );
        return res.status(500).json({
          ok: false,
          error: 'Failed to load push subscriptions',
        });
      }

      const rows = (Array.isArray(subscriptionRows) ? subscriptionRows : []) as PushSubscriptionRow[];
      if (rows.length === 0) {
        if (pushType === 'test') {
          return res.status(200).json({
            ok: true,
            total: 0,
            sent: 0,
            failed: 0,
            reason: 'no_subscriptions',
            errors: [],
          });
        }
        return res.status(200).json({ ok: true });
      }

      if (!deps.sendNotification) {
        webpush.setVapidDetails(
          envConfig.vapidSubject,
          envConfig.vapidPublicKey,
          envConfig.vapidPrivateKey
        );
      }

      // Derive sender display name strictly server-side from public.profiles (never trust client senderName/title/url/body)
      let resolvedSenderName = '';
      if (pushType === 'message') {
        if (senderProfile && typeof senderProfile === 'object') {
          const rec = senderProfile as Record<string, unknown>;
          resolvedSenderName =
            sanitizeText(rec.display_name, 60) ||
            sanitizeText(rec.nickname, 60) ||
            sanitizeText(rec.full_name, 60);
        }
        if (!resolvedSenderName) {
          resolvedSenderName = 'Karşılaş';
        }
      }

      const canonicalTitle =
        pushType === 'message'
          ? resolvedSenderName
          : pushType === 'match'
            ? 'Yeni Karşılaşma! ✨'
            : pushType === 'request'
              ? 'Yeni Karşılaşma! ✨'
              : 'Test Bildirimi';

      const canonicalBody =
        pushType === 'message'
          ? verifiedMessageBody
          : FIXED_PUSH_BODY_BY_TYPE[pushType];

      const canonicalUrl =
        pushType === 'message' || pushType === 'match'
          ? verifiedMatchId
            ? `/?tab=chat&matchId=${encodeURIComponent(verifiedMatchId)}`
            : '/?tab=chat'
          : pushType === 'request'
            ? '/?tab=notifications'
            : '/?tab=profile';

      const payload = buildNormalizedPushPayload({
        type: pushType,
        title: canonicalTitle,
        body: canonicalBody,
        url: canonicalUrl,
        matchId: verifiedMatchId || undefined,
        messageId: pushType === 'message' ? verifiedMessageId : undefined,
        senderName: resolvedSenderName || undefined,
      });
      const payloadJson = JSON.stringify(payload);

      const deliverPush =
        deps.sendNotification ??
        ((sub, json, opts) => webpush.sendNotification(sub, json, opts));

      let sent = 0;
      let failed = 0;
      const errors: PushDeliveryErrorDetail[] = [];
      const expiredEndpoints: string[] = [];

      const results = await Promise.allSettled(
        rows.map(async (row) => {
          const pushSub = buildPushSubscriptionFromRow(row);
          if (!pushSub || !isAllowedPushEndpoint(pushSub.endpoint)) {
            if (typeof row?.endpoint === 'string' && row.endpoint.trim()) {
              expiredEndpoints.push(row.endpoint.trim());
            } else if (pushSub?.endpoint) {
              expiredEndpoints.push(pushSub.endpoint);
            }
            const shapeErr = Object.assign(new Error('Invalid or disallowed subscription endpoint'), {
              statusCode: 410,
            });
            throw shapeErr;
          }

          try {
            await deliverPush(pushSub, payloadJson, PUSH_DELIVERY_OPTIONS);
            return { ok: true };
          } catch (err: unknown) {
            const webPushErr = err as {
              statusCode?: number;
              status?: number;
              body?: string;
              message?: string;
            };
            const statusCode = Number(webPushErr?.statusCode ?? webPushErr?.status ?? 0);
            const detailMessage =
              (typeof webPushErr?.body === 'string' && webPushErr.body.trim()) ||
              (typeof webPushErr?.message === 'string' && webPushErr.message.trim()) ||
              'Web Push delivery failed';

            if (statusCode === 404 || statusCode === 410) {
              expiredEndpoints.push(pushSub.endpoint);
            } else {
              console.error('[Karşılaş /api/push/send] Delivery error:', {
                type: pushType,
                statusCode,
                message: detailMessage,
              });
            }

            throw Object.assign(new Error('Web Push delivery failed'), { statusCode });
          }
        })
      );

      for (const result of results) {
        if (result.status === 'fulfilled') {
          sent += 1;
        } else {
          failed += 1;
          const reason = result.reason as { statusCode?: number; message?: string } | undefined;
          errors.push({
            statusCode: Number(reason?.statusCode ?? 0),
            message: reason?.message ? String(reason.message).slice(0, 200) : 'Delivery failed',
          });
        }
      }

      // Delete ONLY permanently expired or disallowed endpoints (HTTP 404 / 410)
      const uniqueExpired = Array.from(new Set(expiredEndpoints));
      if (uniqueExpired.length > 0) {
        const { error: deleteErr } = await supabaseAdmin
          .from('push_subscriptions')
          .delete()
          .eq('user_id', recipientId)
          .in('endpoint', uniqueExpired);
        if (deleteErr) {
          console.error(
            '[Karşılaş /api/push/send] Failed to prune expired subscriptions:',
            deleteErr.message
          );
        }
      }

      if (pushType === 'test') {
        return res.status(200).json({
          ok: true,
          total: rows.length,
          sent,
          failed,
          errors,
        });
      }

      return res.status(200).json({ ok: true });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Internal Server Error';
      console.error('[Karşılaş /api/push/send] Unhandled error:', message);
      return res.status(500).json({ ok: false, error: 'Internal Server Error' });
    }
  };
}

export default createPushSendHandler();
