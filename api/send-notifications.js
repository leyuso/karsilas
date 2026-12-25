import crypto from 'node:crypto';
import * as webpushModule from 'web-push';
import { createClient } from '@supabase/supabase-js';
import { isAllowedPushEndpoint } from './send-push.js';

const webpush = webpushModule.default ?? webpushModule;

const GENERIC_APP_TITLE_REGEX = /^kar[şs][ıiİ]la[şs]$/i;

function normalizePushTitle(rawTitle, type) {
  const trimmed = typeof rawTitle === 'string' ? rawTitle.trim() : '';
  if (trimmed && !GENERIC_APP_TITLE_REGEX.test(trimmed)) {
    return trimmed;
  }
  const normalizedType = typeof type === 'string' ? type.trim().toLowerCase() : '';
  if (normalizedType === 'message' || normalizedType === 'new_message' || normalizedType === 'chat_message') {
    return 'Yeni Mesaj';
  }
  if (normalizedType === 'match' || normalizedType === 'new_match') {
    return 'Yeni Eşleşme';
  }
  if (normalizedType === 'meetup_request' || normalizedType === 'connection_request' || normalizedType === 'wave') {
    return 'Yeni Tanışma İsteği';
  }
  return 'Yeni Bildirim';
}

const FALLBACK_MESSAGES = [
  {
    type: 'general',
    title: 'Yeni Bildirim',
    body: 'Şu an bulunduğun çevrede yeni insanlar aktif olabilir. Radarı açıp keşfet!',
    url: '/',
  },
  {
    type: 'general',
    title: 'Yeni Bildirim',
    body: 'Aynı ortamda yeni bir kahve ya da sohbet molasına hazır mısın?',
    url: '/',
  },
];

function isAuthorizedCronRequest(authHeader, cronSecret) {
  if (typeof cronSecret !== 'string' || !cronSecret.trim()) {
    return false;
  }
  if (typeof authHeader !== 'string' || !authHeader) {
    return false;
  }
  const expected = `Bearer ${cronSecret}`;
  const providedBuf = Buffer.from(authHeader, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

function buildPushSubscriptionObject(row) {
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
        keys: { p256dh, auth },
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

async function fetchRandomDailyNotification(supabase, slot) {
  let query = await supabase
    .from('daily_notifications')
    .select('*')
    .eq('is_active', true);

  if (query.error) {
    // Fallback cleanly if `is_active` column does not exist in the table
    query = await supabase.from('daily_notifications').select('*');
  }

  const rows = Array.isArray(query.data) ? query.data : [];
  if (rows.length === 0) {
    return FALLBACK_MESSAGES[Math.floor(Math.random() * FALLBACK_MESSAGES.length)];
  }

  const slotFiltered =
    typeof slot === 'string' && slot.trim()
      ? rows.filter((row) => typeof row.slot === 'string' && row.slot.toLowerCase() === slot.toLowerCase())
      : [];

  const pool = slotFiltered.length > 0 ? slotFiltered : rows;
  const chosen = pool[Math.floor(Math.random() * pool.length)];

  const type = typeof chosen.type === 'string' && chosen.type.trim() ? chosen.type.trim() : 'general';
  const title = normalizePushTitle(chosen.title, type);
  const body =
    typeof chosen.body === 'string' && chosen.body.trim()
      ? chosen.body.trim()
      : typeof chosen.message === 'string' && chosen.message.trim()
        ? chosen.message.trim()
        : FALLBACK_MESSAGES[0].body;
  const url =
    typeof chosen.url === 'string' && chosen.url.trim().startsWith('/')
      ? chosen.url.trim()
      : '/';

  return { type, title, body, url };
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const cronSecret = process.env.CRON_SECRET;
  const authHeader = req.headers?.authorization ?? req.headers?.Authorization;
  if (!isAuthorizedCronRequest(authHeader, cronSecret)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const rawSupabaseUrl = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const vapidPublicKey = process.env.VAPID_PUBLIC_KEY;
  const vapidPrivateKey = process.env.VAPID_PRIVATE_KEY;

  if (!rawSupabaseUrl || !serviceRoleKey || !vapidPublicKey || !vapidPrivateKey) {
    console.error('[Karşılaş Push API] Missing required server environment variables.');
    return res.status(500).json({ error: 'Server push configuration incomplete' });
  }

  try {
    const supabaseUrl = rawSupabaseUrl.replace(/\/$/, '');
    const supabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    webpush.setVapidDetails(
      'mailto:bildirim@karsilas.app',
      vapidPublicKey,
      vapidPrivateKey
    );

    const slot = typeof req.query?.slot === 'string' ? req.query.slot : null;
    const message = await fetchRandomDailyNotification(supabase, slot);

    const { data: subscriptionRows, error: subError } = await supabase
      .from('push_subscriptions')
      .select('*');

    if (subError) {
      console.error('[Karşılaş Push API] Failed to fetch push_subscriptions:', subError.message);
      return res.status(500).json({ error: 'Failed to load push subscriptions' });
    }

    const rows = Array.isArray(subscriptionRows) ? subscriptionRows : [];
    const uniqueTag = `daily-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const payload = JSON.stringify({
      type: message.type || 'general',
      title: message.title,
      body: message.body,
      icon: '/pwa-192x192.png',
      url: message.url,
      tag: uniqueTag,
    });

    let sent = 0;
    let failed = 0;
    const expiredEndpoints = [];

    const results = await Promise.allSettled(
      rows.map(async (row) => {
        const pushSub = buildPushSubscriptionObject(row);
        if (!pushSub || !isAllowedPushEndpoint(pushSub.endpoint)) {
          if (typeof row?.endpoint === 'string' && row.endpoint.trim()) {
            expiredEndpoints.push(row.endpoint.trim());
          } else if (pushSub?.endpoint) {
            expiredEndpoints.push(pushSub.endpoint);
          }
          throw Object.assign(new Error('Invalid or disallowed subscription endpoint'), {
            statusCode: 410,
          });
        }

        try {
          await webpush.sendNotification(pushSub, payload, {
            TTL: 86400,
            urgency: 'high',
            headers: {
              Urgency: 'high',
              TTL: '86400',
            },
          });
          return { ok: true };
        } catch (err) {
          const statusCode = Number(err?.statusCode ?? err?.status ?? 0);
          if (statusCode === 404 || statusCode === 410) {
            expiredEndpoints.push(pushSub.endpoint);
          } else {
            console.error('[Karşılaş Push API] Delivery error:', {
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

    const uniqueExpired = Array.from(new Set(expiredEndpoints));
    let removed = 0;

    if (uniqueExpired.length > 0) {
      const { error: deleteError, count } = await supabase
        .from('push_subscriptions')
        .delete({ count: 'exact' })
        .in('endpoint', uniqueExpired);

      if (deleteError) {
        console.error('[Karşılaş Push API] Cleanup delete error:', deleteError.message);
      } else {
        removed = typeof count === 'number' ? count : uniqueExpired.length;
      }
    }

    return res.status(200).json({
      ok: true,
      slot,
      sent,
      failed,
      removed,
    });
  } catch (err) {
    console.error('[Karşılaş Push API] Unhandled error:', err instanceof Error ? err.message : err);
    return res.status(500).json({ error: 'Internal Server Error' });
  }
}
