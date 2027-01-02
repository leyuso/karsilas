import crypto from 'node:crypto';
import * as webpushModule from 'web-push';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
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
export type CronSkipReason = 'opted_out' | 'cooldown' | 'ineligible';

export interface PushCampaignTemplate {
  id: string | number | null;
  title: string;
  body: string;
  url: string;
}

export interface CronSubscriptionRow {
  id?: string | number | null;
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

export interface ExpiredSubscriptionTarget {
  id: string | number | null;
  userId: string | null;
  endpoint: string;
}

export const ENGAGEMENT_PUSH_TAG = 'karsilas-engagement';
export const ENGAGEMENT_COOLDOWN_MINUTES = 110;
export const CRON_DB_PAGE_SIZE = 500;
export const CRON_PROFILE_IN_CHUNK_SIZE = 100;
export const CRON_MAX_PAGES = 100;
const SEND_BATCH_SIZE = 25;
const CLEANUP_DELETE_CHUNK_SIZE = 100;
const LOG_INSERT_CHUNK_SIZE = 500;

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

export function isWithinAllowedCronWindow(istanbulHour: number): boolean {
  return istanbulHour >= 10 && istanbulHour <= 22;
}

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

export function isProfileFrozenOrIncomplete(profileRow: Record<string, unknown>): boolean {
  return profileRow.is_frozen === true || profileRow.onboarding_completed !== true;
}

const CRON_ONLINE_RECENT_WINDOW_MS = 5 * 60 * 1000;
const CRON_ACTIVE_CHAT_RECENT_WINDOW_MS = 2 * 60 * 1000;

export function isProfileCurrentlyActive(
  profileRow: Record<string, unknown>,
  nowMs: number = Date.now()
): boolean {
  if (profileRow.is_online === true && typeof profileRow.last_seen_at === 'string') {
    const lastSeenMs = Date.parse(profileRow.last_seen_at);
    if (Number.isFinite(lastSeenMs) && nowMs - lastSeenMs <= CRON_ONLINE_RECENT_WINDOW_MS) {
      return true;
    }
  }

  const activeChatMatchId =
    typeof profileRow.active_chat_match_id === 'string'
      ? profileRow.active_chat_match_id.trim()
      : '';
  if (activeChatMatchId && typeof profileRow.active_chat_at === 'string') {
    const activeChatAtMs = Date.parse(profileRow.active_chat_at);
    if (
      Number.isFinite(activeChatAtMs) &&
      nowMs - activeChatAtMs <= CRON_ACTIVE_CHAT_RECENT_WINDOW_MS
    ) {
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

function normalizeRowId(raw: unknown): string | number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string' && raw.trim()) return raw.trim();
  return null;
}

export function filterAndDeduplicateSubscriptions(params: {
  rows: CronSubscriptionRow[];
  optedOutUserIds: ReadonlySet<string>;
  ineligibleUserIds?: ReadonlySet<string>;
  recentlySentUserIds: ReadonlySet<string>;
  force: boolean;
}) {
  const eligible: Array<{
    id: string | number | null;
    userId: string | null;
    subscription: webpushModule.PushSubscription;
  }> = [];
  const invalidEndpoints: string[] = [];
  const invalidTargets: ExpiredSubscriptionTarget[] = [];
  const seenEndpoints = new Set<string>();
  const skippedUserIds = new Set<string>();
  const skipReasons: Record<CronSkipReason, number> = {
    opted_out: 0,
    cooldown: 0,
    ineligible: 0,
  };

  for (const row of params.rows) {
    const rowId = normalizeRowId(row?.id);
    const userId = typeof row?.user_id === 'string' && row.user_id.trim() ? row.user_id.trim() : null;

    if (userId && params.optedOutUserIds.has(userId)) {
      if (!skippedUserIds.has(userId)) {
        skippedUserIds.add(userId);
        skipReasons.opted_out += 1;
      }
      continue;
    }

    if (userId && params.ineligibleUserIds?.has(userId)) {
      if (!skippedUserIds.has(userId)) {
        skippedUserIds.add(userId);
        skipReasons.ineligible += 1;
      }
      continue;
    }

    if (!userId && params.ineligibleUserIds !== undefined) {
      skipReasons.ineligible += 1;
      continue;
    }

    if (!params.force && userId && params.recentlySentUserIds.has(userId)) {
      if (!skippedUserIds.has(userId)) {
        skippedUserIds.add(userId);
        skipReasons.cooldown += 1;
      }
      continue;
    }

    const pushSub = buildCronPushSubscription(row);
    if (!pushSub || !isAllowedPushEndpoint(pushSub.endpoint)) {
      const badEndpoint =
        typeof row?.endpoint === 'string' && row.endpoint.trim()
          ? row.endpoint.trim()
          : pushSub?.endpoint || '';
      if (badEndpoint) {
        invalidEndpoints.push(badEndpoint);
        invalidTargets.push({ id: rowId, userId, endpoint: badEndpoint });
      }
      continue;
    }

    if (seenEndpoints.has(pushSub.endpoint)) {
      continue;
    }
    seenEndpoints.add(pushSub.endpoint);
    eligible.push({ id: rowId, userId, subscription: pushSub });
  }

  return {
    eligible,
    invalidEndpoints,
    invalidTargets,
    skippedUsers: skippedUserIds.size,
    skipReasons,
  };
}

function isMissingColumnError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  if (err.code === '42703' || err.code === 'PGRST204') return true;
  const msg = typeof err.message === 'string' ? err.message : '';
  return /does not exist|could not find the .* column/i.test(msg);
}

export interface PushCronHandlerDeps {
  env?: NodeJS.ProcessEnv;
  createAdminClient?: (url: string, serviceRoleKey: string) => SupabaseClient;
  sendNotification?: (
    subscription: webpushModule.PushSubscription,
    payload: string,
    options: { TTL: number; urgency: 'high'; timeout: number }
  ) => Promise<unknown>;
  now?: () => Date;
}

export function createPushCronHandler(deps: PushCronHandlerDeps = {}) {
  return async function handler(req: PushCronRequest, res: PushCronResponse) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'GET' && req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST');
      return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
    }

    const env = deps.env ?? process.env;
    const cronSecret = (env.CRON_SECRET || '').trim();
    if (!isAuthorizedCronRequest(req, cronSecret)) {
      return res.status(401).json({ ok: false, error: 'Unauthorized' });
    }

    const envConfig = resolveCronEnvConfig(env);
    if (!envConfig.ok) {
      console.error('[Karşılaş /api/push/cron]', envConfig.error);
      return res.status(500).json({ ok: false, error: 'Server push configuration incomplete' });
    }

    const force = readQueryParam(req, 'force').toLowerCase() === 'true';
    const debug = readQueryParam(req, 'debug') === '1';
    const now = deps.now ? deps.now() : new Date();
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
      const supabaseAdmin = deps.createAdminClient
        ? deps.createAdminClient(envConfig.supabaseUrl, envConfig.supabaseServiceRoleKey)
        : createClient(envConfig.supabaseUrl, envConfig.supabaseServiceRoleKey, {
            auth: { persistSession: false, autoRefreshToken: false },
          });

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

      // Paginate push_subscriptions in batches of 500 so PostgREST's 1,000-row cap never truncates recipients
      const allSubRows: CronSubscriptionRow[] = [];
      for (let page = 0; page < CRON_MAX_PAGES; page += 1) {
        const from = page * CRON_DB_PAGE_SIZE;
        const to = from + CRON_DB_PAGE_SIZE - 1;
        const subQuery = supabaseAdmin
          .from('push_subscriptions')
          .select('id, user_id, endpoint, p256dh, auth, subscription');

        const orderedSubQuery =
          typeof (subQuery as unknown as { order?: unknown }).order === 'function'
            ? subQuery.order('id', { ascending: true })
            : subQuery;
        const pagedSubRes =
          typeof (orderedSubQuery as unknown as { range?: unknown }).range === 'function'
            ? await orderedSubQuery.range(from, to)
            : await orderedSubQuery;

        if (pagedSubRes.error) {
          console.error(
            '[Karşılaş /api/push/cron] Failed to query push_subscriptions:',
            pagedSubRes.error.message
          );
          return res.status(500).json({
            ok: false,
            error: 'Failed to load push subscriptions',
          });
        }

        const pageRows = (Array.isArray(pagedSubRes.data)
          ? pagedSubRes.data
          : []) as CronSubscriptionRow[];
        allSubRows.push(...pageRows);
        if (
          pageRows.length < CRON_DB_PAGE_SIZE ||
          typeof (orderedSubQuery as unknown as { range?: unknown }).range !== 'function'
        ) {
          break;
        }
      }

      const distinctUserIds = Array.from(
        new Set(
          allSubRows
            .map((row) => (typeof row.user_id === 'string' ? row.user_id.trim() : ''))
            .filter(Boolean)
        )
      );

      const optedOutUserIds = new Set<string>();
      const ineligibleUserIds = new Set<string>();
      if (distinctUserIds.length > 0) {
        const foundProfileIds = new Set<string>();
        let useFallbackProfileColumns = false;

        // Chunk `.in('id', chunk)` into <= 100 UUIDs to avoid HTTP 414 URI Too Long
        for (let i = 0; i < distinctUserIds.length; i += CRON_PROFILE_IN_CHUNK_SIZE) {
          const userIdChunk = distinctUserIds.slice(i, i + CRON_PROFILE_IN_CHUNK_SIZE);
          let profileRows: unknown[] | null = null;
          let profErr: { code?: string; message?: string } | null = null;

          if (!useFallbackProfileColumns) {
            const primaryProfQuery = await supabaseAdmin
              .from('profiles')
              .select(
                'id, notifications_enabled, is_frozen, onboarding_completed, is_online, last_seen_at, active_chat_match_id, active_chat_at'
              )
              .in('id', userIdChunk);
            profileRows = primaryProfQuery.data;
            profErr = primaryProfQuery.error;

            if (profErr && isMissingColumnError(profErr)) {
              useFallbackProfileColumns = true;
            }
          }

          if (useFallbackProfileColumns) {
            // Never drop `notifications_enabled` in fallback selects; fail closed if unreadable.
            const fallbackProfQuery = await supabaseAdmin
              .from('profiles')
              .select('id, notifications_enabled, is_frozen, onboarding_completed')
              .in('id', userIdChunk);
            profileRows = fallbackProfQuery.data;
            profErr = fallbackProfQuery.error;
          }

          if (profErr) {
            console.error('[Karşılaş /api/push/cron] Failed to query profiles:', profErr.message);
            return res.status(503).json({
              ok: false,
              error: 'Failed to verify recipient profiles',
            });
          }

          if (Array.isArray(profileRows)) {
            for (const row of profileRows) {
              if (row && typeof row === 'object') {
                const rec = row as Record<string, unknown>;
                const uid = typeof rec.id === 'string' ? rec.id.trim() : '';
                if (!uid) continue;
                foundProfileIds.add(uid);
                if (isProfileOptedOutOfPush(rec)) {
                  optedOutUserIds.add(uid);
                } else if (
                  isProfileFrozenOrIncomplete(rec) ||
                  isProfileCurrentlyActive(rec, now.getTime())
                ) {
                  ineligibleUserIds.add(uid);
                }
              }
            }
          }
        }

        // Skip subscriptions belonging to users without a completed profile row
        for (const uid of distinctUserIds) {
          if (!foundProfileIds.has(uid)) {
            ineligibleUserIds.add(uid);
          }
        }
      }

      const recentlySentUserIds = new Set<string>();
      if (!force) {
        try {
          const cutoffIso = new Date(
            now.getTime() - ENGAGEMENT_COOLDOWN_MINUTES * 60 * 1000
          ).toISOString();

          for (let page = 0; page < CRON_MAX_PAGES; page += 1) {
            const from = page * CRON_DB_PAGE_SIZE;
            const to = from + CRON_DB_PAGE_SIZE - 1;
            const logBaseQuery = supabaseAdmin
              .from('push_campaign_logs')
              .select('user_id')
              .gt('sent_at', cutoffIso);
            const orderedLogQuery =
              typeof (logBaseQuery as unknown as { order?: unknown }).order === 'function'
                ? logBaseQuery.order('sent_at', { ascending: true })
                : logBaseQuery;
            const pagedLogRes =
              typeof (orderedLogQuery as unknown as { range?: unknown }).range === 'function'
                ? await orderedLogQuery.range(from, to)
                : await orderedLogQuery;

            if (pagedLogRes.error || !Array.isArray(pagedLogRes.data)) {
              console.error(
                '[Karşılaş /api/push/cron] Failed to query push_campaign_logs:',
                pagedLogRes.error?.message || 'Invalid response'
              );
              return res.status(500).json({
                ok: false,
                error: 'Failed to verify campaign cooldown logs',
              });
            }

            for (const row of pagedLogRes.data) {
              const uid =
                row && typeof (row as Record<string, unknown>).user_id === 'string'
                  ? String((row as Record<string, unknown>).user_id).trim()
                  : '';
              if (uid) recentlySentUserIds.add(uid);
            }

            if (
              pagedLogRes.data.length < CRON_DB_PAGE_SIZE ||
              typeof (orderedLogQuery as unknown as { range?: unknown }).range !== 'function'
            ) {
              break;
            }
          }
        } catch (logErr) {
          console.error(
            '[Karşılaş /api/push/cron] Exception reading push_campaign_logs:',
            logErr instanceof Error ? logErr.message : 'unknown'
          );
          return res.status(500).json({
            ok: false,
            error: 'Failed to verify campaign cooldown logs',
          });
        }
      }

      const { eligible, invalidTargets, skippedUsers, skipReasons } =
        filterAndDeduplicateSubscriptions({
          rows: allSubRows,
          optedOutUserIds,
          ineligibleUserIds,
          recentlySentUserIds,
          force,
        });

      if (!deps.sendNotification) {
        webpush.setVapidDetails(
          envConfig.vapidSubject,
          envConfig.vapidPublicKey,
          envConfig.vapidPrivateKey
        );
      }

      const deliverPush =
        deps.sendNotification ??
        ((sub, json, opts) => webpush.sendNotification(sub, json, opts));

      const payloadObj = buildEngagementPushPayload(selectedTemplate);
      const payloadJson = JSON.stringify(payloadObj);

      let sent = 0;
      let failed = 0;
      const expiredTargets: ExpiredSubscriptionTarget[] = [...invalidTargets];
      const deliveredUserIds = new Set<string>();

      for (let i = 0; i < eligible.length; i += SEND_BATCH_SIZE) {
        const batch = eligible.slice(i, i + SEND_BATCH_SIZE);
        const batchResults = await Promise.allSettled(
          batch.map(async (item) => {
            try {
              await deliverPush(item.subscription, payloadJson, {
                TTL: 86400,
                urgency: 'high',
                timeout: 8000,
              });
              return item.userId;
            } catch (err: unknown) {
              const webPushErr = err as { statusCode?: number; status?: number; message?: string };
              const statusCode = Number(webPushErr?.statusCode ?? webPushErr?.status ?? 0);
              if (statusCode === 404 || statusCode === 410) {
                expiredTargets.push({
                  id: item.id,
                  userId: item.userId,
                  endpoint: item.subscription.endpoint,
                });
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

      // Scope expired push_subscriptions deletes strictly by row id, or by both user_id + endpoint
      const expiredIds = new Set<string | number>();
      const endpointsByUserId = new Map<string, Set<string>>();
      const orphanEndpoints = new Set<string>();

      for (const target of expiredTargets) {
        if (target.id !== null) {
          expiredIds.add(target.id);
        } else if (target.userId) {
          const set = endpointsByUserId.get(target.userId) ?? new Set<string>();
          set.add(target.endpoint);
          endpointsByUserId.set(target.userId, set);
        } else if (target.endpoint) {
          orphanEndpoints.add(target.endpoint);
        }
      }

      let cleanedUp = 0;

      if (expiredIds.size > 0) {
        const idsList = Array.from(expiredIds);
        for (let i = 0; i < idsList.length; i += CLEANUP_DELETE_CHUNK_SIZE) {
          const chunk = idsList.slice(i, i + CLEANUP_DELETE_CHUNK_SIZE);
          const { error: deleteErr, count } = await supabaseAdmin
            .from('push_subscriptions')
            .delete({ count: 'exact' })
            .in('id', chunk);
          if (deleteErr) {
            console.error('[Karşılaş /api/push/cron] Cleanup error (by id):', deleteErr.message);
          } else {
            cleanedUp += typeof count === 'number' ? count : chunk.length;
          }
        }
      }

      for (const [uid, endpointSet] of endpointsByUserId.entries()) {
        const endpointsList = Array.from(endpointSet);
        for (let i = 0; i < endpointsList.length; i += CLEANUP_DELETE_CHUNK_SIZE) {
          const chunk = endpointsList.slice(i, i + CLEANUP_DELETE_CHUNK_SIZE);
          const { error: deleteErr, count } = await supabaseAdmin
            .from('push_subscriptions')
            .delete({ count: 'exact' })
            .eq('user_id', uid)
            .in('endpoint', chunk);
          if (deleteErr) {
            console.error('[Karşılaş /api/push/cron] Cleanup error (by user_id+endpoint):', deleteErr.message);
          } else {
            cleanedUp += typeof count === 'number' ? count : chunk.length;
          }
        }
      }

      if (orphanEndpoints.size > 0) {
        const orphanList = Array.from(orphanEndpoints);
        for (let i = 0; i < orphanList.length; i += CLEANUP_DELETE_CHUNK_SIZE) {
          const chunk = orphanList.slice(i, i + CLEANUP_DELETE_CHUNK_SIZE);
          const { error: deleteErr, count } = await supabaseAdmin
            .from('push_subscriptions')
            .delete({ count: 'exact' })
            .is('user_id', null)
            .in('endpoint', chunk);
          if (deleteErr) {
            console.error('[Karşılaş /api/push/cron] Cleanup error (orphan):', deleteErr.message);
          } else {
            cleanedUp += typeof count === 'number' ? count : chunk.length;
          }
        }
      }

      const sentAtIso = now.toISOString();
      if (deliveredUserIds.size > 0) {
        const logPayload = Array.from(deliveredUserIds).map((userId) => ({
          user_id: userId,
          template_id: selectedTemplate.id,
          sent_at: sentAtIso,
        }));
        try {
          for (let i = 0; i < logPayload.length; i += LOG_INSERT_CHUNK_SIZE) {
            const chunk = logPayload.slice(i, i + LOG_INSERT_CHUNK_SIZE);
            const { error: insertErr } = await supabaseAdmin
              .from('push_campaign_logs')
              .insert(chunk);
            if (insertErr) {
              console.error('[Karşılaş /api/push/cron] Failed to insert campaign logs:', insertErr.message);
            }
          }
        } catch {
          // Ignore transient log insert error so delivery counts still return
        }
      }

      if (selectedTemplate.id !== null && sent > 0) {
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
        ...(debug ? { skipReasons } : {}),
        istanbulHour,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Internal Server Error';
      console.error('[Karşılaş /api/push/cron] Unhandled error:', message);
      return res.status(500).json({ ok: false, error: 'Internal Server Error' });
    }
  };
}

export default createPushCronHandler();
