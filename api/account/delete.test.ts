import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDeleteAccountHandler,
  evaluateUnregisteredOnlyEligibility,
  extractBearerToken,
  parseDeleteMode,
  type AccountDeleteResponse,
} from './delete';

function createMockRes() {
  const headers: Record<string, string> = {};
  let statusCode = 200;
  let body: unknown = null;
  const res: AccountDeleteResponse = {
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
  };
  return {
    res,
    getStatus: () => statusCode,
    getBody: () => body,
    getHeaders: () => headers,
  };
}

const TEST_ENV = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-test-key',
  SUPABASE_ANON_KEY: 'anon-test-key',
};

test('extractBearerToken and parseDeleteMode validate inputs strictly', () => {
  assert.equal(extractBearerToken({ authorization: 'Bearer abc.def.ghi' }), 'abc.def.ghi');
  assert.equal(extractBearerToken({ Authorization: 'Bearer token123' }), 'token123');
  assert.equal(extractBearerToken({ authorization: 'Basic xyz' }), null);
  assert.equal(extractBearerToken({}), null);

  assert.deepEqual(parseDeleteMode(undefined), { valid: true, mode: 'full' });
  assert.deepEqual(parseDeleteMode({}), { valid: true, mode: 'full' });
  assert.deepEqual(parseDeleteMode({ mode: 'full' }), { valid: true, mode: 'full' });
  assert.deepEqual(parseDeleteMode({ mode: 'unregistered_only' }), {
    valid: true,
    mode: 'unregistered_only',
  });
  assert.equal(parseDeleteMode({ mode: 'admin_wipe' }).valid, false);
  assert.equal(parseDeleteMode('not-json').valid, false);
});

test('evaluateUnregisteredOnlyEligibility enforces all 4 safety guards', () => {
  const now = Date.parse('2026-12-15T12:00:00.000Z');
  const freshCreatedAt = new Date(now - 3 * 60 * 1000).toISOString();
  const oldCreatedAt = new Date(now - 20 * 60 * 1000).toISOString();

  const baseGoogleUser = {
    id: 'user-1',
    created_at: freshCreatedAt,
    app_metadata: { provider: 'google', providers: ['google'] },
    identities: [{ provider: 'google' } as never],
  };

  assert.equal(
    evaluateUnregisteredOnlyEligibility({
      user: baseGoogleUser,
      profile: null,
      matchCount: 0,
      messageCount: 0,
      nowMs: now,
    }).eligible,
    true
  );

  // Completed onboarding -> forbidden
  assert.equal(
    evaluateUnregisteredOnlyEligibility({
      user: baseGoogleUser,
      profile: { onboarding_completed: true },
      matchCount: 0,
      messageCount: 0,
      nowMs: now,
    }).eligible,
    false
  );

  // Has email/password identity -> forbidden
  assert.equal(
    evaluateUnregisteredOnlyEligibility({
      user: {
        ...baseGoogleUser,
        app_metadata: { provider: 'google', providers: ['google', 'email'] },
      },
      profile: { onboarding_completed: false },
      matchCount: 0,
      messageCount: 0,
      nowMs: now,
    }).eligible,
    false
  );

  // Older than 15 minutes -> forbidden
  assert.equal(
    evaluateUnregisteredOnlyEligibility({
      user: { ...baseGoogleUser, created_at: oldCreatedAt },
      profile: { onboarding_completed: false },
      matchCount: 0,
      messageCount: 0,
      nowMs: now,
    }).eligible,
    false
  );

  // Existing match or message -> forbidden
  assert.equal(
    evaluateUnregisteredOnlyEligibility({
      user: baseGoogleUser,
      profile: { onboarding_completed: false },
      matchCount: 1,
      messageCount: 0,
      nowMs: now,
    }).eligible,
    false
  );
  assert.equal(
    evaluateUnregisteredOnlyEligibility({
      user: baseGoogleUser,
      profile: { onboarding_completed: false },
      matchCount: 0,
      messageCount: 2,
      nowMs: now,
    }).eligible,
    false
  );
});

test('POST /api/account/delete rejects non-POST, missing auth, and invalid mode', async () => {
  const handler = createDeleteAccountHandler({ env: TEST_ENV });

  const getMock = createMockRes();
  await handler({ method: 'GET' }, getMock.res);
  assert.equal(getMock.getStatus(), 405);

  const noAuthMock = createMockRes();
  await handler({ method: 'POST', headers: {} }, noAuthMock.res);
  assert.equal(noAuthMock.getStatus(), 401);

  const badModeMock = createMockRes();
  await handler(
    { method: 'POST', headers: { authorization: 'Bearer jwt-1' }, body: { mode: 'invalid' } },
    badModeMock.res
  );
  assert.equal(badModeMock.getStatus(), 400);
});

test('POST /api/account/delete executes RPC -> Storage -> auth.admin.deleteUser in exact order and ignores client userId', async () => {
  const callOrder: string[] = [];
  let deletedAuthUserId: string | null = null;

  const mockAdminClient = {
    auth: {
      getUser: async (token: string) => {
        assert.equal(token, 'valid-jwt');
        return {
          data: {
            user: {
              id: 'verified-uid-123',
              created_at: new Date().toISOString(),
              app_metadata: { provider: 'email', providers: ['email'] },
              identities: [],
            },
          },
          error: null,
        };
      },
      admin: {
        deleteUser: async (uid: string) => {
          callOrder.push(`auth.admin.deleteUser:${uid}`);
          deletedAuthUserId = uid;
          return { data: {}, error: null };
        },
      },
    },
  };

  const mockUserClient = {
    rpc: async (fnName: string) => {
      callOrder.push(`rpc:${fnName}`);
      return { data: null, error: null };
    },
  };

  const handler = createDeleteAccountHandler({
    env: TEST_ENV,
    createAdminClient: () => mockAdminClient as never,
    createUserClient: () => mockUserClient as never,
    cleanupStorage: async (_client, uid) => {
      callOrder.push(`storage:${uid}`);
    },
  });

  const mock = createMockRes();
  await handler(
    {
      method: 'POST',
      headers: { authorization: 'Bearer valid-jwt' },
      // Attacker-supplied userId MUST be ignored
      body: { mode: 'full', userId: 'victim-uid-999' },
    },
    mock.res
  );

  assert.equal(mock.getStatus(), 200);
  assert.deepEqual(mock.getBody(), { deleted: true });
  assert.equal(deletedAuthUserId, 'verified-uid-123');
  assert.deepEqual(callOrder, [
    'rpc:delete_my_account',
    'storage:verified-uid-123',
    'auth.admin.deleteUser:verified-uid-123',
  ]);
});

test('POST /api/account/delete returns 403 in unregistered_only mode for registered users', async () => {
  const now = Date.parse('2026-12-15T12:00:00.000Z');
  let adminDeleteCalled = false;

  const mockAdminClient = {
    auth: {
      getUser: async () => ({
        data: {
          user: {
            id: 'registered-uid',
            created_at: new Date(now - 60_000).toISOString(),
            app_metadata: { provider: 'google', providers: ['google'] },
            identities: [{ provider: 'google' }],
          },
        },
        error: null,
      }),
      admin: {
        deleteUser: async () => {
          adminDeleteCalled = true;
          return { data: {}, error: null };
        },
      },
    },
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: table === 'profiles' ? { id: 'registered-uid', onboarding_completed: true } : null,
            error: null,
          }),
          then: (resolve: (v: unknown) => void) => resolve({ count: 0, error: null }),
        }),
        or: async () => ({ count: 0, error: null }),
      }),
    }),
  };

  const handler = createDeleteAccountHandler({
    env: TEST_ENV,
    createAdminClient: () => mockAdminClient as never,
    nowMs: () => now,
  });

  const mock = createMockRes();
  await handler(
    {
      method: 'POST',
      headers: { authorization: 'Bearer valid-jwt' },
      body: { mode: 'unregistered_only' },
    },
    mock.res
  );

  assert.equal(mock.getStatus(), 403);
  assert.equal(adminDeleteCalled, false);
});
