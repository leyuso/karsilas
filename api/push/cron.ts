import crypto from 'node:crypto';
import * as webpushModule from 'web-push';
import { createClient } from '@supabase/supabase-js';
import { isAllowedPushEndpoint } from '../../lib/pushEndpoint.js';

const webpush =
  (webpushModule as unknown as { default?: typeof webpushModule }).default ?? webpushModule;

export interface PushCronRequest {
  method?: string;
  url?: string;
  headers?: Record<string, string | string[] | undefined>;
  query?: Record<string, string | string[] | undefined>;
}

export interface PushCronResponse {
  setHeader: (name: string, value: string) => void;
  status: (code: number) => PushCronResponse;
  json: (payload: unknown) => unknown;
}

export type EngagementTimeSlot = 'morning' | 'afternoon' | 'evening';

export interface PushCampaignTemplate {
  id: string | number | null;
  title: string;
  body: string;
  url: string;
}

export interface CronSubscriptionRow {
  user_id?: string | null;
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

export const ENGAGEMENT_PUSH_TAG = 'karsilas-engagement';
export const ENGAGEMENT_COOLDOWN_MINUTES = 110;
const SEND_BATCH_SIZE = 25;

export const DEFAULT_ENGAGEMENT_TEMPLATE: PushCampaignTemplate = {
  id: null,
  title: 'Yakınında Hareket Var ✨',
  body: 'Aynı ortamda yeni biriyle tanışmak için radarı aç!',
  url: '/',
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

export function sanitizeEngagementUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '/';
  const trimmed = raw.trim();
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed.slice(0, 240);
  }
  return '/';
}

function readQueryParam(req: PushCronRequest, key: string): string {
  const fromQueryObj = req.query?.[key];
  if (typeof fromQueryObj === 'string') return fromQueryObj.trim();
  if (Array.isArray(fromQueryObj) && typeof fromQueryObj[0] === 'string') {
    return fromQueryObj[0].trim();
  }
  if (typeof req.url === 'string' && req.url.includes('?')) {
    try {
      const parsed = new URL(req.url, 'https://karsilas.local');
      return (parsed.searchParams.get(key) ?? '').trim();
    } catch {
      return '';
    }
  }
  return '';
}

function safeEqualString(a: string, b: string): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Authorizes scheduled cron invocations strictly via `Authorization: Bearer <CRON_SECRET>`
 * header (never via URL query string). Uses constant-time comparison to prevent timing leaks.
 */
export function isAuthorizedCronRequest(
  req: PushCronRequest,
  cronSecret?: string | null
): boolean {
  const expected = typeof cronSecret === 'string' ? cronSecret.trim() : '';
  if (!expected) return false;

  const rawAuth = req.headers?.authorization ?? req.headers?.Authorization;
  const authHeader = Array.isArray(rawAuth) ? rawAuth[0] : rawAuth;
  if (typeof authHeader === 'string' && authHeader.trim()) {
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    if (match && safeEqualString(match[1].trim(), expected)) {
      return true;
    }
  }

  return false;
}

/**
 * Returns the current hour (0-23) in Europe/Istanbul (UTC+3).
 */
export function getIstanbulHour(now: Date = new Date()): number {
  const formatted = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Istanbul',
    hour: '2-digit',
    hour12: false,
  }).format(now);
  const parsed = Number.parseInt(formatted, 10);
  if (!Number.isFinite(parsed)) {
    return (now.getUTCHours() + 3) % 24;
  }
  return parsed === 24 ? 0 : parsed;
}

/**
 * Automatic engagement pushes run only between 10:00 and 22:00 Istanbul time (inclusive).
 */
export function isWithinAllowedCronWindow(istanbulHour: number): boolean {
  return istanbulHour >= 10 && istanbulHour <= 22;
}

/**
 * Maps an Istanbul hour to its campaign template time slot:
 * - 10–12: morning
 * - 13–17: afternoon
 * - 18–22: evening
 */
export function resolveEngagementTimeSlot(istanbulHour: number): EngagementTimeSlot {
  if (istanbulHour <= 12) return 'morning';
  if (istanbulHour <= 17) return 'afternoon';
  return 'evening';
}

export function resolveCronEnvConfig(env: NodeJS.ProcessEnv = process.env):
  | {
      ok: true;
      cronSecret: string;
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
  const cronSecret = (env.CRON_SECRET || '').trim();
  if (!cronSecret) {
    return { ok: false, missingVar: 'CRON_SECRET', error: 'Missing env var: CRON_SECRET' };
  }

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
    cronSecret,
    vapidPublicKey,
    vapidPrivateKey,
    vapidSubject,
    supabaseUrl,
    supabaseServiceRoleKey,
  };
}

export function buildCronPushSubscription(
  row: CronSubscriptionRow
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

export function isProfileOptedOutOfPush(profileRow: Record<string, unknown>): boolean {
  const boolFlags = [
    profileRow.notifications_enabled,
    profileRow.push_notifications_enabled,
    profileRow.push_enabled,
  ];
  for (const flag of boolFlags) {
    if (flag === false) return true;
  }
  const prefs = profileRow.notification_prefs;
  if (prefs && typeof prefs === 'object') {
    const rec = prefs as Record<string, unknown>;
    if (rec.push === false || rec.enabled === false || rec.notificationsEnabled === false) {
      return true;
    }
  }
  return false;
}

export function buildEngagementPushPayload(template: PushCampaignTemplate) {
  const safeUrl = sanitizeEngagementUrl(template.url);
  const title = sanitizeText(template.title, 70) || DEFAULT_ENGAGEMENT_TEMPLATE.title;
  const body = sanitizeText(template.body, 160) || DEFAULT_ENGAGEMENT_TEMPLATE.body;
  return {
    type: 'engagement' as const,
    title,
    body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    url: safeUrl,
    tag: ENGAGEMENT_PUSH_TAG,
    data: {
      url: safeUrl,
      type: 'engagement' as const,
    },
  };
}

export function filterAndDeduplicateSubscriptions(params: {
  rows: CronSubscriptionRow[];
  optedOutUserIds: ReadonlySet<string>;
  recentlySentUserIds: ReadonlySet<string>;
  force: boolean;
}) {
  const eligible: Array<{ userId: string | null; subscription: webpushModule.PushSubscription }> = [];
  const invalidEndpoints: string[] = [];
  const seenEndpoints = new Set<string>();
  const skippedUserIds = new Set<string>();

  for (const row of params.rows) {
    const userId = typeof row?.user_id === 'string' && row.user_id.trim() ? row.user_id.trim() : null;

    if (userId && params.optedOutUserIds.has(userId)) {
      skippedUserIds.add(userId);
      continue;
    }

    if (!params.force && userId && params.recentlySentUserIds.has(userId)) {
      skippedUserIds.add(userId);
      continue;
    }

    const pushSub = buildCronPushSubscription(row);
    if (!pushSub || !isAllowedPushEndpoint(pushSub.endpoint)) {
      if (typeof row?.endpoint === 'string' && row.endpoint.trim()) {
        invalidEndpoints.push(row.endpoint.trim());
      } else if (pushSub?.endpoint) {
        invalidEndpoints.push(pushSub.endpoint);
      }
      continue;
    }

    if (seenEndpoints.has(pushSub.endpoint)) {
      continue;
    }
    seenEndpoints.add(pushSub.endpoint);
    eligible.push({ userId, subscription: pushSub });
  }

  return {
    eligible,
    invalidEndpoints,
    skippedUsers: skippedUserIds.size,
  };
}

export default async function handler(req: PushCronRequest, res: PushCronResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  }

  const cronSecret = (process.env.CRON_SECRET || '').trim();
  if (!isAuthorizedCronRequest(req, cronSecret)) {
    return res.status(401).json({ ok: false, error: 'Unauthorized' });
  }

  const envConfig = resolveCronEnvConfig(process.env);
  if (!envConfig.ok) {
    console.error('[Karşılaş /api/push/cron]', envConfig.error);
    return res.status(500).json({ ok: false, error: 'Server push configuration incomplete' });
  }

  const force = readQueryParam(req, 'force').toLowerCase() === 'true';
  const now = new Date();
  const istanbulHour = getIstanbulHour(now);

  if (!force && !isWithinAllowedCronWindow(istanbulHour)) {
    return res.status(200).json({
      ok: true,
      skipped: true,
      reason: 'quiet_hours',
      istanbulHour,
    });
  }

  const currentSlot = resolveEngagementTimeSlot(istanbulHour);

  try {
    const supabaseAdmin = createClient(envConfig.supabaseUrl, envConfig.supabaseServiceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // 1. Pick least-recently-used active campaign template for the current Istanbul time slot
    let selectedTemplate: PushCampaignTemplate = { ...DEFAULT_ENGAGEMENT_TEMPLATE };
    try {
      const { data: templateRows, error: tplErr } = await supabaseAdmin
        .from('push_campaign_templates')
        .select('id, title, body, url, time_slot, last_used_at')
        .eq('is_active', true)
        .in('time_slot', [currentSlot, 'any'])
        .order('last_used_at', { ascending: true, nullsFirst: true })
        .order('id', { ascending: true })
        .limit(1);

      if (!tplErr && Array.isArray(templateRows) && templateRows.length > 0) {
        const chosen = templateRows[0] as Record<string, unknown>;
        selectedTemplate = {
          id:
            typeof chosen.id === 'string' || typeof chosen.id === 'number'
              ? chosen.id
              : null,
          title: sanitizeText(chosen.title, 70) || DEFAULT_ENGAGEMENT_TEMPLATE.title,
          body: sanitizeText(chosen.body, 160) || DEFAULT_ENGAGEMENT_TEMPLATE.body,
          url: sanitizeEngagementUrl(chosen.url),
        };
      }
    } catch {
      // Fallback cleanly to DEFAULT_ENGAGEMENT_TEMPLATE
    }

    // 2. Fetch all active push subscriptions
    const { data: subRows, error: subErr } = await supabaseAdmin
      .from('push_subscriptions')
      .select('*');

    if (subErr) {
      console.error('[Karşılaş /api/push/cron] Failed to query push_subscriptions:', subErr.message);
      return res.status(500).json({
        ok: false,
        error: 'Failed to load push subscriptions',
      });
    }

    const allSubRows = (Array.isArray(subRows) ? subRows : []) as CronSubscriptionRow[];
    const distinctUserIds = Array.from(
      new Set(
        allSubRows
          .map((row) => (typeof row.user_id === 'string' ? row.user_id.trim() : ''))
          .filter(Boolean)
      )
    );

    // 3. Respect opt-out flags on profiles if present
    const optedOutUserIds = new Set<string>();
    if (distinctUserIds.length > 0) {
      try {
        const { data: profileRows, error: profErr } = await supabaseAdmin
          .from('profiles')
          .select('*')
          .in('id', distinctUserIds);
        if (!profErr && Array.isArray(profileRows)) {
          for (const row of profileRows) {
            if (row && typeof row === 'object') {
              const rec = row as Record<string, unknown>;
              const uid = typeof rec.id === 'string' ? rec.id.trim() : '';
              if (uid && isProfileOptedOutOfPush(rec)) {
                optedOutUserIds.add(uid);
              }
            }
          }
        }
      } catch {
        // Ignore if optional preference columns do not exist
      }
    }

    // 4. Anti-spam cooldown: exclude users sent a campaign within the last 110 minutes (unless force=true)
    const recentlySentUserIds = new Set<string>();
    if (!force) {
      try {
        const cutoffIso = new Date(
          now.getTime() - ENGAGEMENT_COOLDOWN_MINUTES * 60 * 1000
        ).toISOString();
        const { data: recentLogs, error: logErr } = await supabaseAdmin
          .from('push_campaign_logs')
          .select('user_id')
          .gt('sent_at', cutoffIso);

        if (!logErr && Array.isArray(recentLogs)) {
          for (const row of recentLogs) {
            const uid =
              row && typeof (row as Record<string, unknown>).user_id === 'string'
                ? String((row as Record<string, unknown>).user_id).trim()
                : '';
            if (uid) recentlySentUserIds.add(uid);
          }
        }
      } catch {
        // Proceed gracefully if log table is not yet seeded
      }
    }

    const { eligible, invalidEndpoints, skippedUsers } = filterAndDeduplicateSubscriptions({
      rows: allSubRows,
      optedOutUserIds,
      recentlySentUserIds,
      force,
    });

    webpush.setVapidDetails(
      envConfig.vapidSubject,
      envConfig.vapidPublicKey,
      envConfig.vapidPrivateKey
    );

    const payloadObj = buildEngagementPushPayload(selectedTemplate);
    const payloadJson = JSON.stringify(payloadObj);

    let sent = 0;
    let failed = 0;
    const expiredEndpoints: string[] = [...invalidEndpoints];
    const deliveredUserIds = new Set<string>();

    // 5. Deliver in bounded concurrent batches
    for (let i = 0; i < eligible.length; i += SEND_BATCH_SIZE) {
      const batch = eligible.slice(i, i + SEND_BATCH_SIZE);
      const batchResults = await Promise.allSettled(
        batch.map(async (item) => {
          try {
            await webpush.sendNotification(item.subscription, payloadJson, {
              TTL: 86400,
              urgency: 'high',
              timeout: 8000,
            });
            return item.userId;
          } catch (err: unknown) {
            const webPushErr = err as { statusCode?: number; status?: number; message?: string };
            const statusCode = Number(webPushErr?.statusCode ?? webPushErr?.status ?? 0);
            if (statusCode === 404 || statusCode === 410) {
              expiredEndpoints.push(item.subscription.endpoint);
            } else {
              console.error('[Karşılaş /api/push/cron] Delivery error:', {
                statusCode,
                message: webPushErr?.message ?? 'Web Push delivery failed',
              });
            }
            throw err;
          }
        })
      );

      for (const result of batchResults) {
        if (result.status === 'fulfilled') {
          sent += 1;
          if (result.value) {
            deliveredUserIds.add(result.value);
          }
        } else {
          failed += 1;
        }
      }
    }

    // 6. Clean up permanently expired / revoked subscriptions (404 / 410)
    const uniqueExpired = Array.from(new Set(expiredEndpoints));
    let cleanedUp = 0;
    if (uniqueExpired.length > 0) {
      const { error: deleteErr, count } = await supabaseAdmin
        .from('push_subscriptions')
        .delete({ count: 'exact' })
        .in('endpoint', uniqueExpired);
      if (deleteErr) {
        console.error('[Karşılaş /api/push/cron] Cleanup error:', deleteErr.message);
      } else {
        cleanedUp = typeof count === 'number' ? count : uniqueExpired.length;
      }
    }

    // 7. Record push_campaign_logs for users with >= 1 successful delivery
    const sentAtIso = new Date().toISOString();
    if (deliveredUserIds.size > 0) {
      const logPayload = Array.from(deliveredUserIds).map((userId) => ({
        user_id: userId,
        template_id: selectedTemplate.id,
        sent_at: sentAtIso,
      }));
      try {
        const { error: insertErr } = await supabaseAdmin
          .from('push_campaign_logs')
          .insert(logPayload);
        if (insertErr) {
          console.error('[Karşılaş /api/push/cron] Failed to insert campaign logs:', insertErr.message);
        }
      } catch {
        // Ignore transient log insert error so delivery counts still return
      }
    }

    // 8. Mark chosen template as used now so the rotation advances
    if (selectedTemplate.id !== null) {
      try {
        const { error: updateErr } = await supabaseAdmin
          .from('push_campaign_templates')
          .update({ last_used_at: sentAtIso })
          .eq('id', selectedTemplate.id);
        if (updateErr) {
          console.error('[Karşılaş /api/push/cron] Failed to update template last_used_at:', updateErr.message);
        }
      } catch {
        // Ignore transient update error
      }
    }

    return res.status(200).json({
      ok: true,
      template: {
        id: selectedTemplate.id,
        title: selectedTemplate.title,
        body: selectedTemplate.body,
      },
      sent,
      failed,
      cleanedUp,
      skippedUsers,
      istanbulHour,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Internal Server Error';
    console.error('[Karşılaş /api/push/cron] Unhandled error:', message);
    return res.status(500).json({ ok: false, error: 'Internal Server Error' });
  }
}
