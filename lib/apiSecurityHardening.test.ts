import test from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createPushSendHandler, type PushApiResponse } from '../api/push/send';
import { createPushCronHandler, type PushCronResponse } from '../api/push/cron';
import { createDeleteAccountHandler, type AccountDeleteResponse } from '../api/account/delete';
import { extractClientIp, resetIpRateLimitParamCacheForTests } from './ipRateLimit';

function createMockRes() {
  const headers: Record<string, string> = {};
  let statusCode = 200;
  let body: unknown = null;
  const res = {
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
    },
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: unknown) {
      body = payload;
      return res;
    },
    get statusCode() {
      return statusCode;
    },
    get body() {
      return body as Record<string, unknown>;
    },
    get headers() {
      return headers;
    },
  };
  return res;
}

const SENDER_ID = '11111111-1111-4111-8111-111111111111';
const RECIPIENT_ID = '22222222-2222-4222-8222-222222222222';
const MESSAGE_ID = '33333333-3333-4333-8333-333333333333';
const PUSH_ENV = {
  VAPID_PUBLIC_KEY: 'pub',
  VAPID_PRIVATE_KEY: 'priv',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'srk',
};
const CRON_ENV = {
  ...PUSH_ENV,
  CRON_SECRET: 'cron-test-secret',
};

test('extractClientIp prefers Vercel edge header and falls back to 0.0.0.0', () => {
  assert.equal(
    extractClientIp({
      'x-vercel-forwarded-for': '198.51.100.7, 10.0.0.1',
      'x-forwarded-for': '203.0.113.99',
    }),
    '198.51.100.7'
  );
  assert.equal(extractClientIp({ 'x-forwarded-for': '203.0.113.42:54321' }), '203.0.113.42');
  assert.equal(extractClientIp({}), '0.0.0.0');
});

test('RL-01 /api/push/send enforces IP rate limit before auth.getUser and RPC rate limit on test pushes', async () => {
  resetIpRateLimitParamCacheForTests();
  const events: string[] = [];

  // 1. IP rate limit blocks before auth.getUser
  const ipBlockedHandler = createPushSendHandler({
    env: PUSH_ENV,
    createAdminClient: () =>
      ({
        rpc: async (fn: string, args: Record<string, unknown>) => {
          events.push(`${fn}:${String(args.p_action)}`);
          return { data: false, error: null };
        },
        auth: {
          getUser: async () => {
            events.push('auth.getUser');
            return { data: { user: { id: SENDER_ID } }, error: null };
          },
        },
      }) as unknown as SupabaseClient,
  });

  const ipRes = createMockRes();
  await ipBlockedHandler(
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer tok',
        'x-vercel-forwarded-for': '198.51.100.1',
      },
      body: { recipientId: SENDER_ID, type: 'test' },
    },
    ipRes as PushApiResponse
  );
  assert.equal(ipRes.statusCode, 429);
  assert.deepEqual(events, ['check_ip_rate_limit:push_send_ip']);

  // 2. pushType === 'test' enforces check_rpc_rate_limit ('push_test', 5 req / 10 min)
  const testRpcCalls: Array<Record<string, unknown>> = [];
  const testRateLimitedHandler = createPushSendHandler({
    env: PUSH_ENV,
    createAdminClient: () =>
      ({
        rpc: async (fn: string, args: Record<string, unknown>) => {
          testRpcCalls.push({ fn, ...args });
          if (fn === 'check_ip_rate_limit') return { data: true, error: null };
          return { data: false, error: null };
        },
        auth: {
          getUser: async () => ({ data: { user: { id: SENDER_ID } }, error: null }),
        },
      }) as unknown as SupabaseClient,
  });

  const testLimitRes = createMockRes();
  await testRateLimitedHandler(
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer tok' },
      body: { recipientId: SENDER_ID, type: 'test' },
    },
    testLimitRes as PushApiResponse
  );
  assert.equal(testLimitRes.statusCode, 429);
  assert.equal(testRpcCalls.length, 2);
  assert.equal(testRpcCalls[1]?.fn, 'check_rpc_rate_limit');
  assert.equal(testRpcCalls[1]?.p_action, 'push_test');
  assert.equal(testRpcCalls[1]?.p_max_requests, 5);
  assert.equal(testRpcCalls[1]?.p_window_seconds, 600);
});

test('PE-01, OR-02, IDOR-03, IDOR-08 /api/push/send rejects frozen callers, verifies messages row, uses fixed non-message copy, and returns uniform { ok: true }', async () => {
  resetIpRateLimitParamCacheForTests();
  const NOW = Date.parse('2026-06-15T12:00:00Z');

  function makeAdminClient(opts: {
    senderFrozen?: boolean;
    blocked?: boolean;
    rejected?: boolean;
    activeChat?: boolean;
    messageRow?: Record<string, unknown> | null;
    subscriptions?: Array<Record<string, unknown>>;
    capturedMessageFilters?: Record<string, unknown>;
  }) {
    const chain = (res: { data: unknown; error: null }, onEq?: (col: string, val: unknown) => void) => {
      const builder: Record<string, unknown> = {
        select: () => builder,
        or: () => builder,
        eq: (col: string, val: unknown) => {
          onEq?.(col, val);
          return builder;
        },
        in: () => builder,
        gte: () => builder,
        limit: async () => res,
        maybeSingle: async () => res,
        then: (onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) =>
          Promise.resolve(res).then(onFulfilled, onRejected),
      };
      return builder;
    };

    return {
      auth: {
        getUser: async () => ({ data: { user: { id: SENDER_ID } }, error: null }),
      },
      rpc: async () => ({ data: true, error: null }),
      from: (table: string) => {
        if (table === 'profiles') {
          let queriedId = '';
          const builder: Record<string, unknown> = {
            select: () => builder,
            eq: (col: string, val: unknown) => {
              if (col === 'id') queriedId = String(val);
              return builder;
            },
            maybeSingle: async () => {
              if (queriedId === SENDER_ID) {
                return {
                  data: {
                    is_frozen: Boolean(opts.senderFrozen),
                    display_name: 'Deniz',
                    nickname: null,
                    full_name: null,
                  },
                  error: null,
                };
              }
              return {
                data: opts.activeChat
                  ? {
                      active_chat_match_id: 'match-77',
                      last_seen_at: new Date(NOW - 5_000).toISOString(),
                    }
                  : { active_chat_match_id: null, last_seen_at: null },
                error: null,
              };
            },
          };
          return builder;
        }
        if (table === 'user_blocks') {
          return chain({ data: opts.blocked ? [{ id: 'blk-1' }] : [], error: null });
        }
        if (table === 'meetup_requests') {
          return chain({ data: [{ id: 'req-1', status: 'pending' }], error: null });
        }
        if (table === 'interactions') {
          return chain({ data: [], error: null });
        }
        if (table === 'meetup_request_rejections') {
          return chain({ data: opts.rejected ? [{ id: 'rej-1' }] : [], error: null });
        }
        if (table === 'matches') {
          return chain({
            data: [
              {
                id: 'match-77',
                status: 'active',
                ended_at: null,
                expires_at: '2026-06-15T12:30:00Z',
              },
            ],
            error: null,
          });
        }
        if (table === 'messages') {
          return chain(
            { data: opts.messageRow ?? null, error: null },
            (col, val) => {
              if (opts.capturedMessageFilters) {
                opts.capturedMessageFilters[col] = val;
              }
            }
          );
        }
        if (table === 'push_subscriptions') {
          return chain({ data: opts.subscriptions ?? [], error: null });
        }
        throw new Error(`Unexpected table: ${table}`);
      },
    } as unknown as SupabaseClient;
  }

  // 1. Frozen caller rejected with 403
  const frozenRes = createMockRes();
  await createPushSendHandler({
    env: PUSH_ENV,
    nowMs: () => NOW,
    createAdminClient: () => makeAdminClient({ senderFrozen: true }),
  })(
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer tok' },
      body: { recipientId: RECIPIENT_ID, type: 'request' },
    },
    frozenRes as PushApiResponse
  );
  assert.equal(frozenRes.statusCode, 403);

  // 2. Non-test skip paths (blocked, rejected, active chat, no_subscriptions) return uniform { ok: true }
  for (const scenario of [
    { name: 'blocked', opts: { blocked: true }, body: { recipientId: RECIPIENT_ID, type: 'request' } },
    { name: 'rejected', opts: { rejected: true }, body: { recipientId: RECIPIENT_ID, type: 'request' } },
    {
      name: 'active_chat',
      opts: {
        activeChat: true,
        messageRow: { id: MESSAGE_ID, match_id: 'match-77', sender_id: SENDER_ID, body: 'Selam' },
      },
      body: { recipientId: RECIPIENT_ID, type: 'message', messageId: MESSAGE_ID, body: 'Spoofed' },
    },
    {
      name: 'no_subscriptions_non_test',
      opts: { subscriptions: [] },
      body: { recipientId: RECIPIENT_ID, type: 'request' },
    },
  ]) {
    const res = createMockRes();
    await createPushSendHandler({
      env: PUSH_ENV,
      nowMs: () => NOW,
      createAdminClient: () => makeAdminClient(scenario.opts),
    })(
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer tok' },
        body: scenario.body,
      },
      res as PushApiResponse
    );
    assert.equal(res.statusCode, 200, scenario.name);
    assert.deepEqual(res.body, { ok: true }, scenario.name);
  }

  // 3. Test push preserves reason: 'no_subscriptions' for formatPushTestResultMessage compatibility
  const testNoSubRes = createMockRes();
  await createPushSendHandler({
    env: PUSH_ENV,
    nowMs: () => NOW,
    createAdminClient: () => makeAdminClient({ subscriptions: [] }),
  })(
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer tok' },
      body: { recipientId: SENDER_ID, type: 'test', body: 'Phishing test body' },
    },
    testNoSubRes as PushApiResponse
  );
  assert.equal(testNoSubRes.statusCode, 200);
  assert.equal(testNoSubRes.body.reason, 'no_subscriptions');

  // 4. 'request' push ignores client body.body and uses fixed server-side copy
  const requestPayloads: Array<Record<string, unknown>> = [];
  const reqRes = createMockRes();
  await createPushSendHandler({
    env: PUSH_ENV,
    nowMs: () => NOW,
    createAdminClient: () =>
      makeAdminClient({
        subscriptions: [
          {
            endpoint: 'https://fcm.googleapis.com/fcm/send/ok-1',
            p256dh: 'P1',
            auth: 'A1',
          },
        ],
      }),
    sendNotification: async (_sub, json) => {
      requestPayloads.push(JSON.parse(json) as Record<string, unknown>);
    },
  })(
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer tok' },
      body: { recipientId: RECIPIENT_ID, type: 'request', body: 'Click evil.com now!' },
    },
    reqRes as PushApiResponse
  );
  assert.equal(reqRes.statusCode, 200);
  assert.deepEqual(reqRes.body, { ok: true });
  assert.equal(requestPayloads[0]?.body, 'Yeni bir tanışma isteğin var.');

  // 5. 'message' push rejects missing/unverified messageId and derives body strictly from DB row
  const missingMsgRes = createMockRes();
  await createPushSendHandler({
    env: PUSH_ENV,
    nowMs: () => NOW,
    createAdminClient: () => makeAdminClient({ messageRow: null }),
  })(
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer tok' },
      body: { recipientId: RECIPIENT_ID, type: 'message', messageId: MESSAGE_ID, body: 'Spoofed' },
    },
    missingMsgRes as PushApiResponse
  );
  assert.equal(missingMsgRes.statusCode, 403);

  const msgFilters: Record<string, unknown> = {};
  const msgPayloads: Array<Record<string, unknown>> = [];
  const okMsgRes = createMockRes();
  await createPushSendHandler({
    env: PUSH_ENV,
    nowMs: () => NOW,
    createAdminClient: () =>
      makeAdminClient({
        capturedMessageFilters: msgFilters,
        messageRow: {
          id: MESSAGE_ID,
          match_id: 'match-77',
          sender_id: SENDER_ID,
          body: 'Gerçek veritabanı mesajı',
          image_url: null,
          is_deleted: false,
        },
        subscriptions: [
          {
            endpoint: 'https://fcm.googleapis.com/fcm/send/ok-msg',
            p256dh: 'P1',
            auth: 'A1',
          },
        ],
      }),
    sendNotification: async (_sub, json) => {
      msgPayloads.push(JSON.parse(json) as Record<string, unknown>);
    },
  })(
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer tok' },
      body: {
        recipientId: RECIPIENT_ID,
        type: 'message',
        messageId: MESSAGE_ID,
        body: 'SAHTE PHISHING MESAJI',
      },
    },
    okMsgRes as PushApiResponse
  );
  assert.equal(okMsgRes.statusCode, 200);
  assert.deepEqual(okMsgRes.body, { ok: true });
  assert.deepEqual(msgFilters, {
    id: MESSAGE_ID,
    match_id: 'match-77',
    sender_id: SENDER_ID,
  });
  assert.equal(msgPayloads[0]?.title, 'Deniz');
  assert.equal(msgPayloads[0]?.body, 'Gerçek veritabanı mesajı');
});

test('RL-02 /api/account/delete enforces IP rate limit before auth.getUser and RPC rate limit before DB/Storage', async () => {
  resetIpRateLimitParamCacheForTests();
  const env = {
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'srk',
    SUPABASE_ANON_KEY: 'anon',
  };

  let authCalled = false;
  const ipBlockedHandler = createDeleteAccountHandler({
    env,
    createAdminClient: () =>
      ({
        rpc: async () => ({ data: false, error: null }),
        auth: {
          getUser: async () => {
            authCalled = true;
            return { data: { user: { id: SENDER_ID } }, error: null };
          },
        },
      }) as unknown as SupabaseClient,
  });
  const ipRes = createMockRes();
  await ipBlockedHandler(
    { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer tok' }, body: { mode: 'full' } },
    ipRes as AccountDeleteResponse
  );
  assert.equal(ipRes.statusCode, 429);
  assert.equal(authCalled, false);

  let deleteRpcCalled = false;
  const rpcBlockedHandler = createDeleteAccountHandler({
    env,
    createAdminClient: () =>
      ({
        rpc: async (fn: string) =>
          fn === 'check_ip_rate_limit' ? { data: true, error: null } : { data: false, error: null },
        auth: {
          getUser: async () => ({ data: { user: { id: SENDER_ID } }, error: null }),
        },
      }) as unknown as SupabaseClient,
    createUserClient: () =>
      ({
        rpc: async () => {
          deleteRpcCalled = true;
          return { data: null, error: null };
        },
      }) as unknown as SupabaseClient,
  });
  const rpcRes = createMockRes();
  await rpcBlockedHandler(
    { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer tok' }, body: { mode: 'full' } },
    rpcRes as AccountDeleteResponse
  );
  assert.equal(rpcRes.statusCode, 429);
  assert.equal(deleteRpcCalled, false);
});

test('IDOR-02/PE-03 /api/push/cron avoids select(*), skips frozen/incomplete profiles, and scopes expired deletes by row id or (user_id, endpoint)', async () => {
  const selectedCols: Record<string, string[]> = {};
  const deleteCalls: Array<{ mode: string; ids?: unknown[]; userId?: string; endpoints?: string[] }> = [];
  const deliveredEndpoints: string[] = [];

  const mockAdmin = {
    from: (table: string) => {
      if (table === 'push_campaign_templates') {
        const b: Record<string, unknown> = {
          select: (cols: string) => {
            selectedCols[table] = [...(selectedCols[table] ?? []), cols];
            return b;
          },
          eq: () => b,
          in: () => b,
          order: () => b,
          limit: async () => ({ data: [], error: null }),
        };
        return b;
      }
      if (table === 'push_subscriptions') {
        return {
          select: async (cols: string) => {
            selectedCols[table] = [...(selectedCols[table] ?? []), cols];
            return {
              data: [
                {
                  id: 'sub-ok-1',
                  user_id: 'u-active',
                  endpoint: 'https://fcm.googleapis.com/fcm/send/active-ok',
                  p256dh: 'P1',
                  auth: 'A1',
                },
                {
                  id: 'sub-expired-by-id',
                  user_id: 'u-active',
                  endpoint: 'https://fcm.googleapis.com/fcm/send/gone-with-id',
                  p256dh: 'P2',
                  auth: 'A2',
                },
                {
                  user_id: 'u-active',
                  endpoint: 'https://fcm.googleapis.com/fcm/send/gone-no-id',
                  p256dh: 'P3',
                  auth: 'A3',
                },
                {
                  id: 'sub-frozen',
                  user_id: 'u-frozen',
                  endpoint: 'https://fcm.googleapis.com/fcm/send/frozen',
                  p256dh: 'P4',
                  auth: 'A4',
                },
                {
                  id: 'sub-incomplete',
                  user_id: 'u-incomplete',
                  endpoint: 'https://fcm.googleapis.com/fcm/send/incomplete',
                  p256dh: 'P5',
                  auth: 'A5',
                },
              ],
              error: null,
            };
          },
          delete: () => ({
            in: async (col: string, vals: unknown[]) => {
              assert.equal(col, 'id', 'Unscoped endpoint-only delete must never occur');
              deleteCalls.push({ mode: 'by_id', ids: vals });
              return { error: null, count: vals.length };
            },
            eq: (col: string, uid: string) => {
              assert.equal(col, 'user_id');
              return {
                in: async (epCol: string, endpoints: string[]) => {
                  assert.equal(epCol, 'endpoint');
                  deleteCalls.push({ mode: 'by_user_and_endpoint', userId: uid, endpoints });
                  return { error: null, count: endpoints.length };
                },
              };
            },
            is: (col: string, val: null) => ({
              in: async (_epCol: string, endpoints: string[]) => {
                deleteCalls.push({ mode: `orphan_${col}_${String(val)}`, endpoints });
                return { error: null, count: endpoints.length };
              },
            }),
          }),
        };
      }
      if (table === 'profiles') {
        return {
          select: (cols: string) => {
            selectedCols[table] = [...(selectedCols[table] ?? []), cols];
            return {
              in: async () => ({
                data: [
                  { id: 'u-active', notifications_enabled: true, is_frozen: false, onboarding_completed: true },
                  { id: 'u-frozen', notifications_enabled: true, is_frozen: true, onboarding_completed: true },
                  { id: 'u-incomplete', notifications_enabled: true, is_frozen: false, onboarding_completed: false },
                ],
                error: null,
              }),
            };
          },
        };
      }
      if (table === 'push_campaign_logs') {
        return {
          select: () => ({
            gt: async () => ({ data: [], error: null }),
          }),
          insert: async () => ({ error: null }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  } as unknown as SupabaseClient;

  const cronHandler = createPushCronHandler({
    env: CRON_ENV,
    now: () => new Date('2026-06-15T11:00:00Z'), // 14:00 Istanbul (allowed window)
    createAdminClient: () => mockAdmin,
    sendNotification: async (sub) => {
      deliveredEndpoints.push(sub.endpoint);
      if (sub.endpoint.includes('gone-')) {
        throw Object.assign(new Error('Gone'), { statusCode: 410 });
      }
    },
  });

  const res = createMockRes();
  await cronHandler(
    {
      method: 'GET',
      headers: { authorization: 'Bearer cron-test-secret' },
      url: '/api/push/cron?debug=1',
    },
    res as PushCronResponse
  );

  assert.equal(res.statusCode, 200);
  // Zero select('*') calls
  for (const [tbl, calls] of Object.entries(selectedCols)) {
    for (const cols of calls) {
      assert.equal(cols.includes('*'), false, `select('*') forbidden on ${tbl}`);
    }
  }
  // Frozen & incomplete profiles skipped
  assert.deepEqual(deliveredEndpoints, [
    'https://fcm.googleapis.com/fcm/send/active-ok',
    'https://fcm.googleapis.com/fcm/send/gone-with-id',
    'https://fcm.googleapis.com/fcm/send/gone-no-id',
  ]);
  assert.equal(res.body.sent, 1);
  assert.equal(res.body.failed, 2);
  assert.equal(res.body.skippedUsers, 2);
  assert.equal(res.body.cleanedUp, 2);
  // Expired deletes strictly scoped by row id or (user_id, endpoint)
  assert.deepEqual(deleteCalls, [
    { mode: 'by_id', ids: ['sub-expired-by-id'] },
    {
      mode: 'by_user_and_endpoint',
      userId: 'u-active',
      endpoints: ['https://fcm.googleapis.com/fcm/send/gone-no-id'],
    },
  ]);
});
