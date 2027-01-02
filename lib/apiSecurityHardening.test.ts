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

const TRUSTED_IP_HEADER = { 'x-vercel-forwarded-for': '198.51.100.1' };

test('extractClientIp prefers Vercel edge header, takes rightmost x-forwarded-for, ignores cf-connecting-ip, and returns null when absent', () => {
  assert.equal(
    extractClientIp({
      'x-vercel-forwarded-for': '198.51.100.7, 10.0.0.1',
      'x-forwarded-for': '203.0.113.99',
    }),
    '198.51.100.7'
  );
  // Ignores spoofed leftmost x-forwarded-for and spoofable cf-connecting-ip; uses rightmost proxy hop
  assert.equal(
    extractClientIp({
      'cf-connecting-ip': '192.0.2.55',
      'x-forwarded-for': '192.0.2.1, 203.0.113.42:54321',
    }),
    '203.0.113.42'
  );
  assert.equal(extractClientIp({ 'cf-connecting-ip': '192.0.2.55' }), null);
  assert.equal(extractClientIp({}), null);
  assert.equal(extractClientIp({}, '::ffff:198.51.100.9'), '198.51.100.9');
});

test('enforceIpRateLimit fails closed with 503 when IP is missing (never 0.0.0.0) and calls check_ip_rate_limit once with p_ip', async () => {
  const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const handler = createPushSendHandler({
    env: PUSH_ENV,
    createAdminClient: () =>
      ({
        rpc: async (fn: string, args: Record<string, unknown>) => {
          rpcCalls.push({ fn, args });
          return { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } };
        },
        auth: {
          getUser: async () => ({ data: { user: { id: SENDER_ID } }, error: null }),
        },
      }) as unknown as SupabaseClient,
  });

  // 1. Missing IP header -> fails closed 503 without calling RPC at all
  const missingIpRes = createMockRes();
  await handler(
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer tok' },
      body: { recipientId: SENDER_ID, type: 'test' },
    },
    missingIpRes as PushApiResponse
  );
  assert.equal(missingIpRes.statusCode, 503);
  assert.equal(rpcCalls.length, 0);

  // 2. Valid IP with RPC error -> single deterministic p_ip call (no 3x fallback retries)
  const singleCallRes = createMockRes();
  await handler(
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer tok',
        ...TRUSTED_IP_HEADER,
      },
      body: { recipientId: SENDER_ID, type: 'test' },
    },
    singleCallRes as PushApiResponse
  );
  assert.equal(singleCallRes.statusCode, 503);
  assert.equal(rpcCalls.length, 1);
  assert.equal(rpcCalls[0]?.fn, 'check_ip_rate_limit');
  assert.equal(rpcCalls[0]?.args.p_ip, '198.51.100.1');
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
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer tok',
        ...TRUSTED_IP_HEADER,
      },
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
    senderOnboardingCompleted?: boolean;
    recipientFrozen?: boolean;
    recipientNotificationsEnabled?: boolean;
    blocked?: boolean;
    rejected?: boolean;
    activeChat?: boolean;
    matchDedupAllowed?: boolean;
    messageRow?: Record<string, unknown> | null;
    subscriptions?: Array<Record<string, unknown>>;
    capturedMessageFilters?: Record<string, unknown>;
    capturedRpcCalls?: Array<{ fn: string; args: Record<string, unknown> }>;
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
        order: () => builder,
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
      rpc: async (fn: string, args: Record<string, unknown>) => {
        opts.capturedRpcCalls?.push({ fn, args });
        if (
          fn === 'check_rpc_rate_limit' &&
          typeof args.p_action === 'string' &&
          args.p_action.startsWith('push_match_dedup:')
        ) {
          return { data: opts.matchDedupAllowed ?? true, error: null };
        }
        return { data: true, error: null };
      },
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
                    onboarding_completed: opts.senderOnboardingCompleted ?? true,
                    display_name: 'Deniz',
                    nickname: null,
                    full_name: null,
                  },
                  error: null,
                };
              }
              return {
                data: {
                  id: RECIPIENT_ID,
                  is_frozen: Boolean(opts.recipientFrozen),
                  onboarding_completed: true,
                  notifications_enabled: opts.recipientNotificationsEnabled ?? true,
                  active_chat_match_id: opts.activeChat ? 'match-77' : null,
                  last_seen_at: opts.activeChat ? new Date(NOW - 5_000).toISOString() : null,
                },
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

  // 1. Frozen or incomplete-onboarding caller rejected with 403
  const frozenRes = createMockRes();
  await createPushSendHandler({
    env: PUSH_ENV,
    nowMs: () => NOW,
    createAdminClient: () => makeAdminClient({ senderFrozen: true }),
  })(
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer tok',
        ...TRUSTED_IP_HEADER,
      },
      body: { recipientId: RECIPIENT_ID, type: 'request' },
    },
    frozenRes as PushApiResponse
  );
  assert.equal(frozenRes.statusCode, 403);

  const incompleteOnboardingRes = createMockRes();
  await createPushSendHandler({
    env: PUSH_ENV,
    nowMs: () => NOW,
    createAdminClient: () => makeAdminClient({ senderOnboardingCompleted: false }),
  })(
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer tok',
        ...TRUSTED_IP_HEADER,
      },
      body: { recipientId: RECIPIENT_ID, type: 'request' },
    },
    incompleteOnboardingRes as PushApiResponse
  );
  assert.equal(incompleteOnboardingRes.statusCode, 403);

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
      name: 'recipient_frozen',
      opts: {
        recipientFrozen: true,
        subscriptions: [{ endpoint: 'https://fcm.googleapis.com/fcm/send/frozen', p256dh: 'P1', auth: 'A1' }],
      },
      body: { recipientId: RECIPIENT_ID, type: 'request' },
    },
    {
      name: 'recipient_notifications_disabled',
      opts: {
        recipientNotificationsEnabled: false,
        subscriptions: [{ endpoint: 'https://fcm.googleapis.com/fcm/send/optout', p256dh: 'P1', auth: 'A1' }],
      },
      body: { recipientId: RECIPIENT_ID, type: 'request' },
    },
    {
      name: 'no_subscriptions_non_test',
      opts: { subscriptions: [] },
      body: { recipientId: RECIPIENT_ID, type: 'request' },
    },
  ]) {
    let deliveredUnexpectedly = 0;
    const res = createMockRes();
    await createPushSendHandler({
      env: PUSH_ENV,
      nowMs: () => NOW,
      createAdminClient: () => makeAdminClient(scenario.opts),
      sendNotification: async () => {
        deliveredUnexpectedly += 1;
      },
    })(
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer tok',
          ...TRUSTED_IP_HEADER,
        },
        body: scenario.body,
      },
      res as PushApiResponse
    );
    assert.equal(res.statusCode, 200, scenario.name);
    assert.deepEqual(res.body, { ok: true }, scenario.name);
    assert.equal(deliveredUnexpectedly, 0, scenario.name);
  }

  // 2b. 'match' push enforces per-(match_id, recipient_id) deduplication
  const matchRpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  let matchSentCount = 0;
  const dupMatchRes = createMockRes();
  await createPushSendHandler({
    env: PUSH_ENV,
    nowMs: () => NOW,
    createAdminClient: () =>
      makeAdminClient({
        matchDedupAllowed: false,
        capturedRpcCalls: matchRpcCalls,
        subscriptions: [
          { endpoint: 'https://fcm.googleapis.com/fcm/send/match-1', p256dh: 'P1', auth: 'A1' },
        ],
      }),
    sendNotification: async () => {
      matchSentCount += 1;
    },
  })(
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer tok',
        ...TRUSTED_IP_HEADER,
      },
      body: { recipientId: RECIPIENT_ID, type: 'match', matchId: 'match-77' },
    },
    dupMatchRes as PushApiResponse
  );
  assert.equal(dupMatchRes.statusCode, 200);
  assert.deepEqual(dupMatchRes.body, { ok: true });
  assert.equal(matchSentCount, 0);
  assert.ok(
    matchRpcCalls.some(
      (c) =>
        c.fn === 'check_rpc_rate_limit' &&
        c.args.p_user_id === RECIPIENT_ID &&
        c.args.p_action === 'push_match_dedup:match-77' &&
        c.args.p_max_requests === 1
    )
  );

  // 3. Test push preserves reason: 'no_subscriptions' for formatPushTestResultMessage compatibility
  const testNoSubRes = createMockRes();
  await createPushSendHandler({
    env: PUSH_ENV,
    nowMs: () => NOW,
    createAdminClient: () => makeAdminClient({ subscriptions: [] }),
  })(
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer tok',
        ...TRUSTED_IP_HEADER,
      },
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
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer tok',
        ...TRUSTED_IP_HEADER,
      },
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
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer tok',
        ...TRUSTED_IP_HEADER,
      },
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
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer tok',
        ...TRUSTED_IP_HEADER,
      },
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
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer tok',
        ...TRUSTED_IP_HEADER,
      },
      body: { mode: 'full' },
    },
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
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer tok',
        ...TRUSTED_IP_HEADER,
      },
      body: { mode: 'full' },
    },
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

test('/api/push/cron paginates push_subscriptions and push_campaign_logs via .range(500) and chunks profiles .in() to <=100 UUIDs', async () => {
  const totalSubs = 620;
  const allSubs = Array.from({ length: totalSubs }, (_, idx) => ({
    id: `sub-${String(idx).padStart(4, '0')}`,
    user_id: `user-${String(idx).padStart(4, '0')}`,
    endpoint: `https://fcm.googleapis.com/fcm/send/ep-${idx}`,
    p256dh: 'P1',
    auth: 'A1',
  }));
  // 520 recent campaign logs (spans 2 pages of 500)
  const allLogs = Array.from({ length: 520 }, (_, idx) => ({
    user_id: `user-${String(idx).padStart(4, '0')}`,
  }));

  const subRanges: Array<[number, number]> = [];
  const logRanges: Array<[number, number]> = [];
  const profileInChunkSizes: number[] = [];
  const deliveredEndpoints: string[] = [];

  const mockAdmin = {
    from: (table: string) => {
      if (table === 'push_campaign_templates') {
        const b: Record<string, unknown> = {
          select: () => b,
          eq: () => b,
          in: () => b,
          order: () => b,
          limit: async () => ({ data: [], error: null }),
        };
        return b;
      }
      if (table === 'push_subscriptions') {
        return {
          select: () => ({
            order: () => ({
              range: async (from: number, to: number) => {
                subRanges.push([from, to]);
                return { data: allSubs.slice(from, to + 1), error: null };
              },
            }),
          }),
        };
      }
      if (table === 'profiles') {
        return {
          select: () => ({
            in: async (_col: string, ids: string[]) => {
              profileInChunkSizes.push(ids.length);
              return {
                data: ids.map((id) => ({
                  id,
                  notifications_enabled: true,
                  is_frozen: false,
                  onboarding_completed: true,
                })),
                error: null,
              };
            },
          }),
        };
      }
      if (table === 'push_campaign_logs') {
        return {
          select: () => ({
            gt: () => ({
              order: () => ({
                range: async (from: number, to: number) => {
                  logRanges.push([from, to]);
                  return { data: allLogs.slice(from, to + 1), error: null };
                },
              }),
            }),
          }),
          insert: async () => ({ error: null }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  } as unknown as SupabaseClient;

  const cronHandler = createPushCronHandler({
    env: CRON_ENV,
    now: () => new Date('2026-06-15T11:00:00Z'),
    createAdminClient: () => mockAdmin,
    sendNotification: async (sub) => {
      deliveredEndpoints.push(sub.endpoint);
    },
  });

  const res = createMockRes();
  await cronHandler(
    {
      method: 'GET',
      headers: { authorization: 'Bearer cron-test-secret' },
      url: '/api/push/cron',
    },
    res as PushCronResponse
  );

  assert.equal(res.statusCode, 200);
  assert.deepEqual(subRanges, [
    [0, 499],
    [500, 999],
  ]);
  assert.deepEqual(logRanges, [
    [0, 499],
    [500, 999],
  ]);
  assert.deepEqual(profileInChunkSizes, [100, 100, 100, 100, 100, 100, 20]);
  assert.ok(profileInChunkSizes.every((size) => size <= 100));
  // 620 total users - 520 recently sent = 100 delivered
  assert.equal(deliveredEndpoints.length, 100);
  assert.equal(res.body.sent, 100);
  assert.equal(res.body.skippedUsers, 520);
});

test('/api/push/cron fails closed (HTTP 500) on push_campaign_logs errors and exceptions without sending any push', async () => {
  const NOW_DATE = new Date('2026-06-15T11:00:00Z');

  for (const mode of ['error', 'throw'] as const) {
    let sentCount = 0;
    const mockAdmin = {
      from: (table: string) => {
        if (table === 'push_campaign_templates') {
          const b: Record<string, unknown> = {
            select: () => b,
            eq: () => b,
            in: () => b,
            order: () => b,
            limit: async () => ({ data: [], error: null }),
          };
          return b;
        }
        if (table === 'push_subscriptions') {
          return {
            select: async () => ({
              data: [
                {
                  id: 'sub-1',
                  user_id: 'u-1',
                  endpoint: 'https://fcm.googleapis.com/fcm/send/u1',
                  p256dh: 'P1',
                  auth: 'A1',
                },
              ],
              error: null,
            }),
          };
        }
        if (table === 'profiles') {
          return {
            select: () => ({
              in: async () => ({
                data: [
                  {
                    id: 'u-1',
                    notifications_enabled: true,
                    is_frozen: false,
                    onboarding_completed: true,
                    is_online: false,
                    last_seen_at: null,
                    active_chat_match_id: null,
                    active_chat_at: null,
                  },
                ],
                error: null,
              }),
            }),
          };
        }
        if (table === 'push_campaign_logs') {
          return {
            select: () => ({
              gt: async () => {
                if (mode === 'throw') {
                  throw new Error('connection reset');
                }
                return { data: null, error: { message: 'db timeout' } };
              },
            }),
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
    } as unknown as SupabaseClient;

    const handler = createPushCronHandler({
      env: CRON_ENV,
      now: () => NOW_DATE,
      createAdminClient: () => mockAdmin,
      sendNotification: async () => {
        sentCount += 1;
      },
    });

    const res = createMockRes();
    await handler(
      {
        method: 'GET',
        headers: { authorization: 'Bearer cron-test-secret' },
        url: '/api/push/cron',
      },
      res as PushCronResponse
    );
    assert.equal(res.statusCode, 500, `mode=${mode}`);
    assert.equal(res.body.ok, false, `mode=${mode}`);
    assert.equal(sentCount, 0, `mode=${mode} must not send push on cooldown read failure`);
  }
});

test('/api/push/cron excludes online/actively-chatting users and preserves notifications_enabled in schema fallback', async () => {
  const NOW_DATE = new Date('2026-06-15T11:00:00Z');
  const NOW_MS = NOW_DATE.getTime();

  // 1. Active user exclusion: online <= 5m OR active_chat <= 2m skipped; stale online (>5m) & stale chat (>2m) delivered
  const deliveredEndpoints: string[] = [];
  const activeFilterAdmin = {
    from: (table: string) => {
      if (table === 'push_campaign_templates') {
        const b: Record<string, unknown> = {
          select: () => b,
          eq: () => b,
          in: () => b,
          order: () => b,
          limit: async () => ({ data: [], error: null }),
        };
        return b;
      }
      if (table === 'push_subscriptions') {
        return {
          select: async () => ({
            data: [
              { id: 's1', user_id: 'u-online-now', endpoint: 'https://fcm.googleapis.com/fcm/send/online-now', p256dh: 'P', auth: 'A' },
              { id: 's2', user_id: 'u-chatting-now', endpoint: 'https://fcm.googleapis.com/fcm/send/chatting-now', p256dh: 'P', auth: 'A' },
              { id: 's3', user_id: 'u-stale-online', endpoint: 'https://fcm.googleapis.com/fcm/send/stale-online', p256dh: 'P', auth: 'A' },
              { id: 's4', user_id: 'u-stale-chat', endpoint: 'https://fcm.googleapis.com/fcm/send/stale-chat', p256dh: 'P', auth: 'A' },
            ],
            error: null,
          }),
        };
      }
      if (table === 'profiles') {
        return {
          select: () => ({
            in: async () => ({
              data: [
                {
                  id: 'u-online-now',
                  notifications_enabled: true,
                  is_frozen: false,
                  onboarding_completed: true,
                  is_online: true,
                  last_seen_at: new Date(NOW_MS - 2 * 60 * 1000).toISOString(),
                  active_chat_match_id: null,
                  active_chat_at: null,
                },
                {
                  id: 'u-chatting-now',
                  notifications_enabled: true,
                  is_frozen: false,
                  onboarding_completed: true,
                  is_online: false,
                  last_seen_at: new Date(NOW_MS - 10 * 60 * 1000).toISOString(),
                  active_chat_match_id: 'match-99',
                  active_chat_at: new Date(NOW_MS - 60 * 1000).toISOString(),
                },
                {
                  id: 'u-stale-online',
                  notifications_enabled: true,
                  is_frozen: false,
                  onboarding_completed: true,
                  is_online: true,
                  last_seen_at: new Date(NOW_MS - 8 * 60 * 1000).toISOString(),
                  active_chat_match_id: null,
                  active_chat_at: null,
                },
                {
                  id: 'u-stale-chat',
                  notifications_enabled: true,
                  is_frozen: false,
                  onboarding_completed: true,
                  is_online: false,
                  last_seen_at: new Date(NOW_MS - 15 * 60 * 1000).toISOString(),
                  active_chat_match_id: 'match-old',
                  active_chat_at: new Date(NOW_MS - 5 * 60 * 1000).toISOString(),
                },
              ],
              error: null,
            }),
          }),
        };
      }
      if (table === 'push_campaign_logs') {
        return {
          select: () => ({ gt: async () => ({ data: [], error: null }) }),
          insert: async () => ({ error: null }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  } as unknown as SupabaseClient;

  const activeRes = createMockRes();
  await createPushCronHandler({
    env: CRON_ENV,
    now: () => NOW_DATE,
    createAdminClient: () => activeFilterAdmin,
    sendNotification: async (sub) => {
      deliveredEndpoints.push(sub.endpoint);
    },
  })(
    { method: 'GET', headers: { authorization: 'Bearer cron-test-secret' }, url: '/api/push/cron' },
    activeRes as PushCronResponse
  );
  assert.equal(activeRes.statusCode, 200);
  assert.deepEqual(deliveredEndpoints, [
    'https://fcm.googleapis.com/fcm/send/stale-online',
    'https://fcm.googleapis.com/fcm/send/stale-chat',
  ]);
  assert.equal(activeRes.body.skippedUsers, 2);

  // 2. Schema fallback preserves `notifications_enabled` and never sends to opted-out users
  const fallbackSelects: string[] = [];
  const fallbackDelivered: string[] = [];
  const fallbackAdmin = {
    from: (table: string) => {
      if (table === 'push_campaign_templates') {
        const b: Record<string, unknown> = {
          select: () => b,
          eq: () => b,
          in: () => b,
          order: () => b,
          limit: async () => ({ data: [], error: null }),
        };
        return b;
      }
      if (table === 'push_subscriptions') {
        return {
          select: async () => ({
            data: [
              { id: 's-optout', user_id: 'u-optout', endpoint: 'https://fcm.googleapis.com/fcm/send/optout', p256dh: 'P', auth: 'A' },
              { id: 's-optin', user_id: 'u-optin', endpoint: 'https://fcm.googleapis.com/fcm/send/optin', p256dh: 'P', auth: 'A' },
            ],
            error: null,
          }),
        };
      }
      if (table === 'profiles') {
        return {
          select: (cols: string) => {
            fallbackSelects.push(cols);
            return {
              in: async () => {
                if (cols.includes('active_chat_at')) {
                  return { data: null, error: { code: '42703', message: 'column active_chat_at does not exist' } };
                }
                return {
                  data: [
                    { id: 'u-optout', notifications_enabled: false, is_frozen: false, onboarding_completed: true },
                    { id: 'u-optin', notifications_enabled: true, is_frozen: false, onboarding_completed: true },
                  ],
                  error: null,
                };
              },
            };
          },
        };
      }
      if (table === 'push_campaign_logs') {
        return {
          select: () => ({ gt: async () => ({ data: [], error: null }) }),
          insert: async () => ({ error: null }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  } as unknown as SupabaseClient;

  const fallbackRes = createMockRes();
  await createPushCronHandler({
    env: CRON_ENV,
    now: () => NOW_DATE,
    createAdminClient: () => fallbackAdmin,
    sendNotification: async (sub) => {
      fallbackDelivered.push(sub.endpoint);
    },
  })(
    { method: 'GET', headers: { authorization: 'Bearer cron-test-secret' }, url: '/api/push/cron' },
    fallbackRes as PushCronResponse
  );
  assert.equal(fallbackRes.statusCode, 200);
  assert.equal(fallbackSelects.length, 2);
  assert.ok(fallbackSelects[1]?.includes('notifications_enabled'));
  assert.deepEqual(fallbackDelivered, ['https://fcm.googleapis.com/fcm/send/optin']);
});

test('/api/push/send orders matches newest-first, enforces recipient onboarding_completed, and preserves notifications_enabled in fallback', async () => {
  resetIpRateLimitParamCacheForTests();
  const NOW = Date.parse('2026-06-15T12:00:00Z');

  function makeSendAdmin(opts: {
    recipientOnboardingCompleted?: boolean;
    recipientNotificationsEnabled?: boolean;
    missingActiveChatCol?: boolean;
    missingNotificationsCol?: boolean;
    capturedMatchOrder?: Array<{ col: string; ascending?: boolean }>;
    capturedRecipientSelects?: string[];
  }) {
    const baseChain = (res: { data: unknown; error: unknown }) => {
      const builder: Record<string, unknown> = {
        select: () => builder,
        or: () => builder,
        eq: () => builder,
        in: () => builder,
        gte: () => builder,
        order: () => builder,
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
          let selectedCols = '';
          const builder: Record<string, unknown> = {
            select: (cols: string) => {
              selectedCols = cols;
              return builder;
            },
            eq: (col: string, val: unknown) => {
              if (col === 'id') queriedId = String(val);
              return builder;
            },
            maybeSingle: async () => {
              if (queriedId === SENDER_ID) {
                return {
                  data: {
                    is_frozen: false,
                    onboarding_completed: true,
                    display_name: 'Deniz',
                    nickname: null,
                    full_name: null,
                  },
                  error: null,
                };
              }
              opts.capturedRecipientSelects?.push(selectedCols);
              if (opts.missingActiveChatCol && selectedCols.includes('active_chat_match_id')) {
                return {
                  data: null,
                  error: { code: '42703', message: 'column active_chat_match_id does not exist' },
                };
              }
              if (opts.missingNotificationsCol && selectedCols.includes('notifications_enabled')) {
                return {
                  data: null,
                  error: { code: '42703', message: 'column notifications_enabled does not exist' },
                };
              }
              return {
                data: {
                  id: RECIPIENT_ID,
                  is_frozen: false,
                  onboarding_completed: opts.recipientOnboardingCompleted ?? true,
                  notifications_enabled: opts.recipientNotificationsEnabled ?? true,
                  active_chat_match_id: null,
                  last_seen_at: null,
                },
                error: null,
              };
            },
          };
          return builder;
        }
        if (table === 'user_blocks') return baseChain({ data: [], error: null });
        if (table === 'meetup_request_rejections') return baseChain({ data: [], error: null });
        if (table === 'matches') {
          const builder: Record<string, unknown> = {
            select: () => builder,
            or: () => builder,
            order: (col: string, orderOpts?: { ascending?: boolean }) => {
              opts.capturedMatchOrder?.push({ col, ascending: orderOpts?.ascending });
              return builder;
            },
            limit: async () => ({
              data: [
                {
                  id: 'match-latest',
                  status: 'active',
                  ended_at: null,
                  expires_at: '2026-06-15T12:30:00Z',
                },
              ],
              error: null,
            }),
          };
          return builder;
        }
        if (table === 'messages') {
          return baseChain({
            data: {
              id: MESSAGE_ID,
              match_id: 'match-latest',
              sender_id: SENDER_ID,
              body: 'Merhaba',
              image_url: null,
              is_deleted: false,
            },
            error: null,
          });
        }
        if (table === 'push_subscriptions') {
          return baseChain({
            data: [
              {
                endpoint: 'https://fcm.googleapis.com/fcm/send/recipient-1',
                p256dh: 'P1',
                auth: 'A1',
              },
            ],
            error: null,
          });
        }
        throw new Error(`Unexpected table: ${table}`);
      },
    } as unknown as SupabaseClient;
  }

  // 1. Match lookup orders by created_at DESC before limit(5) and skips un-onboarded recipient
  const matchOrders: Array<{ col: string; ascending?: boolean }> = [];
  let sentToUnonboarded = 0;
  const unonboardedRes = createMockRes();
  await createPushSendHandler({
    env: PUSH_ENV,
    nowMs: () => NOW,
    createAdminClient: () =>
      makeSendAdmin({
        recipientOnboardingCompleted: false,
        capturedMatchOrder: matchOrders,
      }),
    sendNotification: async () => {
      sentToUnonboarded += 1;
    },
  })(
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer tok',
        ...TRUSTED_IP_HEADER,
      },
      body: { recipientId: RECIPIENT_ID, type: 'message', messageId: MESSAGE_ID },
    },
    unonboardedRes as PushApiResponse
  );
  assert.deepEqual(matchOrders, [{ col: 'created_at', ascending: false }]);
  assert.equal(unonboardedRes.statusCode, 200);
  assert.deepEqual(unonboardedRes.body, { ok: true });
  assert.equal(sentToUnonboarded, 0);

  // 2. Fallback recipient query preserves notifications_enabled (still suppresses opted-out recipient)
  const fallbackRecipientSelects: string[] = [];
  let sentToOptedOut = 0;
  const fallbackOptOutRes = createMockRes();
  await createPushSendHandler({
    env: PUSH_ENV,
    nowMs: () => NOW,
    createAdminClient: () =>
      makeSendAdmin({
        missingActiveChatCol: true,
        recipientNotificationsEnabled: false,
        capturedRecipientSelects: fallbackRecipientSelects,
      }),
    sendNotification: async () => {
      sentToOptedOut += 1;
    },
  })(
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer tok',
        ...TRUSTED_IP_HEADER,
      },
      body: { recipientId: RECIPIENT_ID, type: 'message', messageId: MESSAGE_ID },
    },
    fallbackOptOutRes as PushApiResponse
  );
  assert.equal(fallbackOptOutRes.statusCode, 200);
  assert.equal(sentToOptedOut, 0);
  assert.equal(fallbackRecipientSelects.length, 2);
  assert.ok(fallbackRecipientSelects[1]?.includes('notifications_enabled'));
  assert.ok(fallbackRecipientSelects[1]?.includes('onboarding_completed'));

  // 3. If notifications_enabled itself is unreadable, fail closed with 503 (never drop opt-out check)
  let sentOnMissingOptOutCol = 0;
  const failClosedRes = createMockRes();
  await createPushSendHandler({
    env: PUSH_ENV,
    nowMs: () => NOW,
    createAdminClient: () =>
      makeSendAdmin({
        missingNotificationsCol: true,
      }),
    sendNotification: async () => {
      sentOnMissingOptOutCol += 1;
    },
  })(
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer tok',
        ...TRUSTED_IP_HEADER,
      },
      body: { recipientId: RECIPIENT_ID, type: 'message', messageId: MESSAGE_ID },
    },
    failClosedRes as PushApiResponse
  );
  assert.equal(failClosedRes.statusCode, 503);
  assert.equal(sentOnMissingOptOutCol, 0);
});
