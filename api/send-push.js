import crypto from 'node:crypto';
import * as webpushModule from 'web-push';
import { createClient } from '@supabase/supabase-js';

const webpush = webpushModule.default ?? webpushModule;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_PUSH_TYPES = new Set(['request', 'match', 'message']);
const ALLOWED_PUSH_ENDPOINT_REGEX =
  /^https:\/\/((fcm|android)\.googleapis\.com|([a-z0-9-]+\.)?push\.services\.mozilla\.com|([a-z0-9-]+\.)?push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com|([a-z0-9-]+\.)?push\.samsungosp\.com|([a-z0-9-]+\.)?push\.opera\.com)\//i;

const RATE_LIMIT_WINDOW_MS = 60_000;
const MAX_PUSH_PER_SENDER_PER_MIN = 30;
const MAX_REQUEST_PUSH_PER_PAIR_PER_MIN = 3;
const rateLimitBuckets = new Map();

export const WEB_PUSH_DELIVERY_OPTIONS = {
  TTL: 86400,
  urgency: 'high',
  headers: {
    Urgency: 'high',
    TTL: '86400',
  },
};

function sanitizeSingleLine(raw, maxLen = 100) {
  if (typeof raw !== 'string') return '';
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

function sanitizeSafePath(rawUrl) {
  if (typeof rawUrl !== 'string') return '/';
  const trimmed = rawUrl.trim();
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }
  return '/';
}

export function isAllowedPushEndpoint(rawEndpoint) {
  if (typeof rawEndpoint !== 'string') return false;
  const endpoint = rawEndpoint.trim();
  if (!endpoint || endpoint.length > 1024) return false;
  if (!ALLOWED_PUSH_ENDPOINT_REGEX.test(endpoint)) return false;

  try {
    const parsed = new URL(endpoint);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

function consumeRateLimit(key, maxRequests, nowMs = Date.now()) {
  if (rateLimitBuckets.size > 2000) {
    for (const [bucketKey, timestamps] of rateLimitBuckets.entries()) {
      const fresh = timestamps.filter((ts) => nowMs - ts < RATE_LIMIT_WINDOW_MS);
      if (fresh.length === 0) {
        rateLimitBuckets.delete(bucketKey);
      } else {
        rateLimitBuckets.set(bucketKey, fresh);
      }
    }
  }

  const existing = rateLimitBuckets.get(key) ?? [];
  const recent = existing.filter((ts) => nowMs - ts < RATE_LIMIT_WINDOW_MS);
  if (recent.length >= maxRequests) {
    rateLimitBuckets.set(key, recent);
    return false;
  }

  recent.push(nowMs);
  rateLimitBuckets.set(key, recent);
  return true;
}

export function buildPushSubscriptionObject(row) {
  if (
    row?.subscription &&
    typeof row.subscription === 'object' &&
    typeof row.subscription.endpoint === 'string' &&
    row.subscription.endpoint.trim()
  ) {
    const subKeys = row.subscription.keys ?? {};
    const p256dh = subKeys.p256dh ?? row.p256dh;
    const auth = subKeys.auth ?? row.auth;
    if (p256dh && auth) {
      return {
        endpoint: row.subscription.endpoint.trim(),
        expirationTime: row.subscription.expirationTime ?? null,
        keys: { p256dh: String(p256dh), auth: String(auth) },
      };
    }
  }

  if (typeof row?.endpoint === 'string' && row.endpoint.trim() && row.p256dh && row.auth) {
    return {
      endpoint: row.endpoint.trim(),
      keys: {
        p256dh: String(row.p256dh),
        auth: String(row.auth),
      },
    };
  }

  return null;
}

/**
 * @param {{
 *   type: string;
 *   senderName?: string;
 *   messagePreview?: string;
 *   messageId?: string | number;
 *   matchId?: string | null;
 *   url?: string;
 *   nowMs?: number;
 *   nonce?: string;
 * }} params
 */
export function buildServerPushPayload({
  type,
  senderName = '',
  messagePreview = '',
  messageId = undefined,
  matchId = null,
  url = undefined,
  nowMs = Date.now(),
  nonce = crypto.randomBytes(3).toString('hex'),
}) {
  const safeSender = sanitizeSingleLine(senderName, 50) || 'Bir kullanıcı';
  const safeId =
    typeof messageId === 'string' || typeof messageId === 'number'
      ? String(messageId).trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 36)
      : '';
  const safeMatchId =
    typeof matchId === 'string' ? matchId.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) : '';

  if (type === 'request') {
    return {
      type: 'meetup_request',
      title: 'Yeni Tanışma İsteği',
      body: `${safeSender} seninle tanışmak istedi.`,
      icon: '/pwa-192x192.png',
      url: sanitizeSafePath(url || '/?tab=notifications'),
      tag: `req-${nowMs}-${nonce}`,
    };
  }

  if (type === 'match') {
    return {
      type: 'match',
      title: 'Yeni Eşleşme',
      body: `${safeSender} ile eşleştin! 10 dakikalık sohbet başladı.`,
      icon: '/pwa-192x192.png',
      url: sanitizeSafePath(url || (safeMatchId ? `/?tab=chat&match=${safeMatchId}` : '/?tab=chat')),
      tag: `match-${safeMatchId || nowMs}-${nonce}`,
    };
  }

  const cleanSender = sanitizeSingleLine(senderName, 50);
  const safePreview = sanitizeSingleLine(messagePreview, 120);
  const title = cleanSender || 'Karşılaş';
  const body = safePreview || 'Yeni bir bildirimin var.';

  return {
    type: 'message',
    title,
    body,
    senderName: cleanSender || undefined,
    icon: '/pwa-192x192.png',
    url: sanitizeSafePath(url || (safeMatchId ? `/?tab=chat&match=${safeMatchId}` : '/?tab=chat')),
    messageId: safeId || undefined,
    tag: safeId ? `msg-${safeId}-${nowMs}-${nonce}` : `msg-${nowMs}-${nonce}`,
  };
}

function extractBearerToken(req) {
  const raw = req.headers?.authorization ?? req.headers?.Authorization;
  if (typeof raw !== 'string') return '';
  const match = /^Bearer\s+(.+)$/i.exec(raw.trim());
  return match ? match[1].trim() : '';
}

function parseJsonBody(req) {
  if (!req.body) return {};
  if (typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    try {
      const parsed = JSON.parse(req.body);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const accessToken = extractBearerToken(req);
  if (!accessToken) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const body = parseJsonBody(req);
  const recipientId = typeof body.recipientId === 'string' ? body.recipientId.trim() : '';
  const pushType = typeof body.type === 'string' ? body.type.trim().toLowerCase() : '';

  if (!UUID_REGEX.test(recipientId)) {
    return res.status(400).json({ error: 'Invalid recipientId' });
  }

  if (!ALLOWED_PUSH_TYPES.has(pushType)) {
    return res.status(400).json({ error: 'Invalid push type' });
  }

  const rawSupabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const vapidPublicKey = process.env.VAPID_PUBLIC_KEY || process.env.VITE_VAPID_PUBLIC_KEY;
  const vapidPrivateKey = process.env.VAPID_PRIVATE_KEY;

  if (!rawSupabaseUrl || !serviceRoleKey || !vapidPublicKey || !vapidPrivateKey) {
    console.error('[Karşılaş Send Push API] Missing required server environment variables.');
    return res.status(500).json({ error: 'Server push configuration incomplete' });
  }

  try {
    const supabaseUrl = rawSupabaseUrl.replace(/\/$/, '');
    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // Verify caller JWT strictly on the server
    const { data: authData, error: authError } = await supabaseAdmin.auth.getUser(accessToken);
    const senderId = authData?.user?.id ?? '';
    if (authError || !UUID_REGEX.test(senderId)) {
      return res.status(401).json({ error: 'Invalid or expired session token' });
    }

    if (senderId === recipientId) {
      return res.status(400).json({ error: 'Cannot send push notification to self' });
    }

    // Per-sender & per-pair rate limiting against push flood
    if (!consumeRateLimit(`sender:${senderId}`, MAX_PUSH_PER_SENDER_PER_MIN)) {
      return res.status(429).json({ error: 'Too many push requests' });
    }
    if (
      pushType === 'request' &&
      !consumeRateLimit(`req:${senderId}:${recipientId}`, MAX_REQUEST_PUSH_PER_PAIR_PER_MIN)
    ) {
      return res.status(429).json({ error: 'Too many request notifications to this user' });
    }

    // Fail-closed block check against real `user_blocks` table
    const { data: blockRows, error: blockErr } = await supabaseAdmin
      .from('user_blocks')
      .select('id')
      .or(
        `and(blocker_id.eq.${recipientId},blocked_id.eq.${senderId}),and(blocker_id.eq.${senderId},blocked_id.eq.${recipientId})`
      )
      .limit(1);

    if (blockErr) {
      console.error('[Karşılaş Send Push API] Block verification failed:', blockErr.message);
      return res.status(500).json({ error: 'Block check failed' });
    }

    if (Array.isArray(blockRows) && blockRows.length > 0) {
      return res.status(200).json({ ok: true, sent: 0, skipped: 'blocked' });
    }

    // Verify real DB relation before sending any background push
    const requestedMatchId =
      typeof body.matchId === 'string' && UUID_REGEX.test(body.matchId.trim())
        ? body.matchId.trim()
        : null;
    let verifiedMatchId = null;

    if (pushType === 'request') {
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
          .limit(5),
        supabaseAdmin
          .from('interactions')
          .select('id')
          .eq('sender_id', senderId)
          .eq('receiver_id', recipientId)
          .in('action', ['wave', 'priority_note'])
          .limit(1),
        supabaseAdmin
          .from('meetup_request_rejections')
          .select('id')
          .eq('rejector_id', recipientId)
          .eq('rejected_sender_id', senderId)
          .limit(1),
      ]);

      if (!rejErr && Array.isArray(rejRows) && rejRows.length > 0) {
        return res.status(200).json({ ok: true, sent: 0, skipped: 'rejected' });
      }

      if (reqErr && intErr) {
        console.error('[Karşılaş Send Push API] Request verification failed:', reqErr.message);
        return res.status(500).json({ error: 'Failed to verify meetup request' });
      }

      const hasValidMeetupReq =
        Array.isArray(reqRows) &&
        reqRows.some((r) => r?.status !== 'rejected' && r?.status !== 'declined');
      const hasValidInteraction = Array.isArray(intRows) && intRows.length > 0;

      if (!hasValidMeetupReq && !hasValidInteraction) {
        return res.status(403).json({ error: 'No valid meetup request between sender and recipient' });
      }
    } else if (pushType === 'message' || pushType === 'match') {
      const { data: matchRows, error: matchErr } = await supabaseAdmin
        .from('matches')
        .select('id, status, expires_at')
        .or(
          `and(user_a.eq.${senderId},user_b.eq.${recipientId}),and(user_a.eq.${recipientId},user_b.eq.${senderId})`
        )
        .limit(5);

      if (matchErr) {
        console.error('[Karşılaş Send Push API] Match verification failed:', matchErr.message);
        return res.status(500).json({ error: 'Failed to verify match' });
      }

      const nowMs = Date.now();
      const activeMatches = (Array.isArray(matchRows) ? matchRows : []).filter((m) => {
        const isActiveStatus = m?.status == null || m.status === 'active';
        const expiresMs = m?.expires_at ? Date.parse(m.expires_at) : NaN;
        const isNotExpired = !m?.expires_at || (Number.isFinite(expiresMs) && expiresMs > nowMs);
        return isActiveStatus && isNotExpired;
      });

      if (activeMatches.length === 0) {
        return res.status(403).json({ error: 'No active match between sender and recipient' });
      }

      verifiedMatchId =
        requestedMatchId && activeMatches.some((m) => m.id === requestedMatchId)
          ? requestedMatchId
          : activeMatches[0].id;
    }

    // Resolve authoritative sender display name from profiles (fallback to sanitized request value)
    let resolvedSenderName = sanitizeSingleLine(body.senderName, 50);
    try {
      const { data: senderProfile } = await supabaseAdmin
        .from('profiles')
        .select('nickname, display_name, full_name')
        .eq('id', senderId)
        .maybeSingle();

      const dbName = sanitizeSingleLine(
        senderProfile?.nickname || senderProfile?.display_name || senderProfile?.full_name || '',
        50
      );
      if (dbName) {
        resolvedSenderName = dbName;
      }
    } catch {
      // keep sanitized fallback name
    }

    // Fetch ALL push subscriptions for recipient across iOS, Android, and desktop devices
    const { data: subscriptionRows, error: subError } = await supabaseAdmin
      .from('push_subscriptions')
      .select('*')
      .eq('user_id', recipientId);

    if (subError) {
      console.error('[Karşılaş Send Push API] Failed to load recipient subscriptions:', subError.message);
      return res.status(500).json({ error: 'Failed to load recipient push subscriptions' });
    }

    const rows = Array.isArray(subscriptionRows) ? subscriptionRows : [];
    if (rows.length === 0) {
      return res.status(200).json({ ok: true, sent: 0, failed: 0, removed: 0 });
    }

    webpush.setVapidDetails(
      'mailto:bildirim@karsilas.app',
      vapidPublicKey.trim(),
      vapidPrivateKey.trim()
    );

    const notificationPayload = buildServerPushPayload({
      type: pushType,
      senderName: resolvedSenderName,
      messagePreview: typeof body.messagePreview === 'string' ? body.messagePreview : '',
      messageId: body.messageId,
      matchId: verifiedMatchId,
      url: typeof body.url === 'string' ? body.url : undefined,
    });
    const payloadJson = JSON.stringify(notificationPayload);

    let sent = 0;
    let failed = 0;
    const expiredEndpoints = [];

    const results = await Promise.allSettled(
      rows.map(async (row) => {
        const pushSub = buildPushSubscriptionObject(row);
        if (!pushSub || !isAllowedPushEndpoint(pushSub.endpoint)) {
          if (typeof row?.endpoint === 'string' && row.endpoint.trim()) {
            expiredEndpoints.push(row.endpoint.trim());
          }
          throw Object.assign(new Error('Invalid or disallowed subscription endpoint'), {
            statusCode: 410,
          });
        }

        try {
          await webpush.sendNotification(pushSub, payloadJson, WEB_PUSH_DELIVERY_OPTIONS);
          return { ok: true };
        } catch (err) {
          const statusCode = Number(err?.statusCode ?? err?.status ?? 0);
          if (statusCode === 404 || statusCode === 410) {
            expiredEndpoints.push(pushSub.endpoint);
          } else {
            console.error('[Karşılaş Send Push API] Delivery error:', {
              type: pushType,
              statusCode,
              message: err instanceof Error ? err.message : String(err),
            });
          }
          throw err;
        }
      })
    );

    for (const result of results) {
      if (result.status === 'fulfilled') {
        sent += 1;
      } else {
        failed += 1;
      }
    }

    // Delete ONLY permanently expired or disallowed endpoints (HTTP 404 / 410)
    const uniqueExpired = Array.from(new Set(expiredEndpoints));
    let removed = 0;
    if (uniqueExpired.length > 0) {
      const { error: deleteError, count } = await supabaseAdmin
        .from('push_subscriptions')
        .delete({ count: 'exact' })
        .in('endpoint', uniqueExpired);

      if (deleteError) {
        console.error('[Karşılaş Send Push API] Cleanup delete error:', deleteError.message);
      } else {
        removed = typeof count === 'number' ? count : uniqueExpired.length;
      }
    }

    return res.status(200).json({
      ok: true,
      type: pushType,
      sent,
      failed,
      removed,
    });
  } catch (err) {
    console.error('[Karşılaş Send Push API] Unhandled error:', err instanceof Error ? err.message : err);
    return res.status(500).json({ error: 'Internal Server Error' });
  }
}
