import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanupUserStorageBuckets,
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
const AUTH_JSON_HEADERS = {
  'content-type': 'application/json',
  authorization: 'Bearer valid-jwt',
  'x-vercel-forwarded-for': '198.51.100.1',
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

  // KVKK or explicit consent already recorded -> forbidden (in-progress Katıl signup)
  assert.deepEqual(
    evaluateUnregisteredOnlyEligibility({
      user: baseGoogleUser,
      profile: {
        onboarding_completed: false,
        kvkk_accepted_at: new Date(now - 60_000).toISOString(),
        explicit_consent_at: null,
      },
      matchCount: 0,
      messageCount: 0,
      nowMs: now,
    }),
    { eligible: false, reason: 'consent_already_recorded' }
  );
  assert.deepEqual(
    evaluateUnregisteredOnlyEligibility({
      user: baseGoogleUser,
      profile: {
        onboarding_completed: false,
        kvkk_accepted_at: null,
        explicit_consent_at: new Date(now - 60_000).toISOString(),
      },
      matchCount: 0,
      messageCount: 0,
      nowMs: now,
    }),
    { eligible: false, reason: 'consent_already_recorded' }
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

test('POST /api/account/delete rejects non-POST, bad Content-Type (415), oversized body (413), missing auth, and invalid mode', async () => {
  const handler = createDeleteAccountHandler({
    env: TEST_ENV,
    createAdminClient: () =>
      ({
        rpc: async () => ({ data: true, error: null }),
      }) as never,
  });

  const getMock = createMockRes();
  await handler({ method: 'GET' }, getMock.res);
  assert.equal(getMock.getStatus(), 405);

  const badTypeMock = createMockRes();
  await handler(
    {
      method: 'POST',
      headers: { 'content-type': 'text/plain', authorization: 'Bearer jwt-1' },
      body: { mode: 'full' },
    },
    badTypeMock.res
  );
  assert.equal(badTypeMock.getStatus(), 415);

  const oversizedMock = createMockRes();
  await handler(
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer jwt-1' },
      body: JSON.stringify({ mode: 'full', pad: 'x'.repeat(20 * 1024) }),
    },
    oversizedMock.res
  );
  assert.equal(oversizedMock.getStatus(), 413);

  const noAuthMock = createMockRes();
  await handler({ method: 'POST', headers: { 'content-type': 'application/json' } }, noAuthMock.res);
  assert.equal(noAuthMock.getStatus(), 401);

  const badModeMock = createMockRes();
  await handler(
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer jwt-1',
        'x-vercel-forwarded-for': '198.51.100.1',
      },
      body: { mode: 'invalid' },
    },
    badModeMock.res
  );
  assert.equal(badModeMock.getStatus(), 400);
});

test('POST /api/account/delete executes RPC -> Storage (incl. chat-photos matchIds) -> auth.admin.signOut -> auth.admin.deleteUser in exact order and ignores client userId', async () => {
  const callOrder: string[] = [];
  let deletedAuthUserId: string | null = null;
  let capturedMatchIds: readonly string[] | undefined;

  const mockAdminClient = {
    rpc: async (fnName: string, args: Record<string, unknown>) => {
      callOrder.push(`admin.rpc:${fnName}:${String(args.p_action ?? '')}`);
      return { data: true, error: null };
    },
    from: (table: string) => ({
      select: () => ({
        or: () => ({
          limit: async () =>
            table === 'matches'
              ? { data: [{ id: 'match-a' }, { id: 'match-b' }], error: null }
              : { data: [], error: null },
        }),
      }),
    }),
    auth: {
      getUser: async (token: string) => {
        callOrder.push('auth.getUser');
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
        signOut: async (jwt: string, scope?: string) => {
          callOrder.push(`auth.admin.signOut:${scope ?? ''}`);
          assert.equal(jwt, 'valid-jwt');
          return { error: null };
        },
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
    cleanupStorage: async (_client, uid, matchIds) => {
      capturedMatchIds = matchIds;
      callOrder.push(`storage:${uid}`);
    },
  });

  const mock = createMockRes();
  await handler(
    {
      method: 'POST',
      headers: AUTH_JSON_HEADERS,
      // Attacker-supplied userId MUST be ignored
      body: { mode: 'full', userId: 'victim-uid-999' },
    },
    mock.res
  );

  assert.equal(mock.getStatus(), 200);
  assert.deepEqual(mock.getBody(), { deleted: true });
  assert.equal(deletedAuthUserId, 'verified-uid-123');
  assert.deepEqual(capturedMatchIds, ['match-a', 'match-b']);
  assert.deepEqual(callOrder, [
    'admin.rpc:check_ip_rate_limit:account_delete_ip',
    'auth.getUser',
    'admin.rpc:check_rpc_rate_limit:account_delete',
    'rpc:delete_my_account',
    'storage:verified-uid-123',
    'auth.admin.signOut:global',
    'auth.admin.deleteUser:verified-uid-123',
  ]);
});

test('POST /api/account/delete returns 200 even if best-effort storage cleanup throws before auth deletion', async () => {
  const callOrder: string[] = [];

  const mockAdminClient = {
    rpc: async () => ({ data: true, error: null }),
    auth: {
      getUser: async () => ({
        data: {
          user: {
            id: 'uid-storage-fail',
            created_at: new Date().toISOString(),
            app_metadata: { provider: 'email', providers: ['email'] },
            identities: [],
          },
        },
        error: null,
      }),
      admin: {
        deleteUser: async (uid: string) => {
          callOrder.push(`auth.admin.deleteUser:${uid}`);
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
    cleanupStorage: async () => {
      callOrder.push('storage:throw');
      throw new Error('Bucket not found');
    },
  });

  const mock = createMockRes();
  await handler(
    {
      method: 'POST',
      headers: AUTH_JSON_HEADERS,
      body: { mode: 'full' },
    },
    mock.res
  );

  assert.equal(mock.getStatus(), 200);
  assert.deepEqual(mock.getBody(), { deleted: true });
  assert.deepEqual(callOrder, [
    'rpc:delete_my_account',
    'storage:throw',
    'auth.admin.deleteUser:uid-storage-fail',
  ]);
});

test('POST /api/account/delete checks DB profile existence on RPC error instead of substring-matching error text', async () => {
  // Case 1: Full-mode retry where profile is genuinely absent in DB
  const retryOrder: string[] = [];
  const retryHandler = createDeleteAccountHandler({
    env: TEST_ENV,
    createAdminClient: () =>
      ({
        rpc: async () => ({ data: true, error: null }),
        from: () => ({
          select: () => ({
            eq: () => ({
              maybeSingle: async () => {
                retryOrder.push('db:check-profile-absent');
                return { data: null, error: null };
              },
            }),
          }),
        }),
        auth: {
          getUser: async () => ({
            data: { user: { id: 'uid-retry', created_at: new Date().toISOString() } },
            error: null,
          }),
          admin: {
            deleteUser: async (uid: string) => {
              retryOrder.push(`auth:${uid}`);
              return { data: {}, error: null };
            },
          },
        },
      }) as never,
    createUserClient: () =>
      ({
        rpc: async () => {
          retryOrder.push('rpc:missing-profile');
          return { data: null, error: { message: 'Profile not found' } };
        },
      }) as never,
    cleanupStorage: async (_client, uid) => {
      retryOrder.push(`storage:${uid}`);
    },
  });

  const retryMock = createMockRes();
  await retryHandler(
    {
      method: 'POST',
      headers: AUTH_JSON_HEADERS,
      body: { mode: 'full' },
    },
    retryMock.res
  );
  assert.equal(retryMock.getStatus(), 200);
  assert.deepEqual(retryMock.getBody(), { deleted: true });
  assert.deepEqual(retryOrder, [
    'rpc:missing-profile',
    'db:check-profile-absent',
    'storage:uid-retry',
    'auth:uid-retry',
  ]);

  // Case 2: RPC fails with misleading "not found" text while profile STILL exists -> MUST abort with 500
  let storageCalledWhenProfileExists = false;
  let authDeleteCalledWhenProfileExists = false;
  const stillExistsHandler = createDeleteAccountHandler({
    env: TEST_ENV,
    createAdminClient: () =>
      ({
        rpc: async () => ({ data: true, error: null }),
        from: () => ({
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: { id: 'uid-still-exists' }, error: null }),
            }),
          }),
        }),
        auth: {
          getUser: async () => ({
            data: { user: { id: 'uid-still-exists', created_at: new Date().toISOString() } },
            error: null,
          }),
          admin: {
            deleteUser: async () => {
              authDeleteCalledWhenProfileExists = true;
              return { data: {}, error: null };
            },
          },
        },
      }) as never,
    createUserClient: () =>
      ({
        rpc: async () => ({ data: null, error: { message: 'related row not found' } }),
      }) as never,
    cleanupStorage: async () => {
      storageCalledWhenProfileExists = true;
    },
  });

  const stillExistsMock = createMockRes();
  await stillExistsHandler(
    {
      method: 'POST',
      headers: AUTH_JSON_HEADERS,
      body: { mode: 'full' },
    },
    stillExistsMock.res
  );
  assert.equal(stillExistsMock.getStatus(), 500);
  assert.equal(storageCalledWhenProfileExists, false);
  assert.equal(authDeleteCalledWhenProfileExists, false);

  // Case 3: auth.admin.deleteUser failure returns 500 cleanly
  const authFailHandler = createDeleteAccountHandler({
    env: TEST_ENV,
    createAdminClient: () =>
      ({
        rpc: async () => ({ data: true, error: null }),
        auth: {
          getUser: async () => ({
            data: { user: { id: 'uid-auth-fail', created_at: new Date().toISOString() } },
            error: null,
          }),
          admin: {
            deleteUser: async () => ({ data: {}, error: { message: 'Auth service unavailable' } }),
          },
        },
      }) as never,
    createUserClient: () =>
      ({
        rpc: async () => ({ data: null, error: null }),
      }) as never,
    cleanupStorage: async () => {},
  });

  const authFailMock = createMockRes();
  await authFailHandler(
    {
      method: 'POST',
      headers: AUTH_JSON_HEADERS,
      body: { mode: 'full' },
    },
    authFailMock.res
  );
  assert.equal(authFailMock.getStatus(), 500);
});

test('cleanupUserStorageBuckets deletes files under userId in avatars/profile-photos and user-owned chat-photos under matchId prefixes', async () => {
  const removedByBucket: Record<string, string[]> = {};

  const mockAdminClient = {
    storage: {
      from: (bucket: string) => ({
        list: async (prefix: string) => {
          if (bucket === 'avatars' && prefix === 'user-42') {
            return {
              data: [{ name: 'avatar-1.webp', id: 'id-1', metadata: { size: 120 } }],
              error: null,
            };
          }
          if (bucket === 'profile-photos' && prefix === 'user-42') {
            return {
              data: [
                { name: 'photo-1.jpg', id: 'id-2', metadata: { size: 240 } },
                { name: 'photo-2.jpg', id: 'id-3', metadata: { size: 320 } },
              ],
              error: null,
            };
          }
          if (bucket === 'chat-photos' && prefix === 'match-99') {
            return {
              data: [
                { name: 'user-42-1700000.jpg', id: 'id-4', metadata: { size: 100 } },
                { name: 'other-user-1700001.jpg', id: 'id-5', metadata: { size: 100 } },
              ],
              error: null,
            };
          }
          // Missing / empty folder in other buckets
          return { data: [], error: { message: 'Not found' } };
        },
        remove: async (paths: string[]) => {
          removedByBucket[bucket] = [...(removedByBucket[bucket] ?? []), ...paths];
          return { data: [], error: null };
        },
      }),
    },
  };

  await cleanupUserStorageBuckets(mockAdminClient as never, 'user-42', ['match-99']);

  assert.deepEqual(removedByBucket, {
    'profile-photos': ['user-42/photo-1.jpg', 'user-42/photo-2.jpg'],
    avatars: ['user-42/avatar-1.webp'],
    'chat-photos': ['match-99/user-42-1700000.jpg'],
  });
});

test('POST /api/account/delete returns 403 in unregistered_only mode for registered users', async () => {
  const now = Date.parse('2026-12-15T12:00:00.000Z');
  let adminDeleteCalled = false;

  const mockAdminClient = {
    rpc: async () => ({ data: true, error: null }),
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
      headers: AUTH_JSON_HEADERS,
      body: { mode: 'unregistered_only' },
    },
    mock.res
  );

  assert.equal(mock.getStatus(), 403);
  assert.equal(adminDeleteCalled, false);
});

test('POST /api/account/delete in unregistered_only mode rejects consented profiles (403) and uses dedicated rate-limit buckets', async () => {
  const now = Date.parse('2026-12-15T12:00:00.000Z');
  let adminDeleteCalled = false;
  const rateLimitCalls: Array<{ fn: string; action: unknown; max: unknown; window: unknown }> = [];

  const mockAdminClient = {
    rpc: async (fnName: string, args: Record<string, unknown>) => {
      rateLimitCalls.push({
        fn: fnName,
        action: args.p_action,
        max: args.p_max_requests,
        window: args.p_window_seconds,
      });
      return { data: true, error: null };
    },
    auth: {
      getUser: async () => ({
        data: {
          user: {
            id: 'consented-in-progress-uid',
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
            data:
              table === 'profiles'
                ? {
                    id: 'consented-in-progress-uid',
                    onboarding_completed: false,
                    kvkk_accepted_at: new Date(now - 30_000).toISOString(),
                    explicit_consent_at: new Date(now - 30_000).toISOString(),
                  }
                : null,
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
      headers: AUTH_JSON_HEADERS,
      body: { mode: 'unregistered_only' },
    },
    mock.res
  );

  assert.equal(mock.getStatus(), 403);
  assert.equal(adminDeleteCalled, false);
  assert.deepEqual(rateLimitCalls, [
    {
      fn: 'check_ip_rate_limit',
      action: 'account_delete_unregistered_ip',
      max: 60,
      window: 600,
    },
    {
      fn: 'check_rpc_rate_limit',
      action: 'account_delete_unregistered',
      max: 6,
      window: 600,
    },
  ]);
});

test('POST /api/account/delete paginates >500 matches and cleanupUserStorageBuckets paginates >2000 storage objects', async () => {
  const allMatchRows = Array.from({ length: 650 }, (_, i) => ({
    id: `match-${String(i).padStart(4, '0')}`,
  }));
  const matchRanges: Array<[number, number]> = [];
  let capturedMatchIds: readonly string[] = [];

  const mockAdminClient = {
    rpc: async () => ({ data: true, error: null }),
    from: (table: string) => ({
      select: () => ({
        or: () => ({
          order: () => ({
            range: async (from: number, to: number) => {
              if (table === 'matches') {
                matchRanges.push([from, to]);
                return { data: allMatchRows.slice(from, to + 1), error: null };
              }
              return { data: [], error: null };
            },
          }),
        }),
      }),
    }),
    auth: {
      getUser: async () => ({
        data: { user: { id: 'heavy-user', created_at: new Date().toISOString() } },
        error: null,
      }),
      admin: {
        deleteUser: async () => ({ data: {}, error: null }),
      },
    },
  };

  const handler = createDeleteAccountHandler({
    env: TEST_ENV,
    createAdminClient: () => mockAdminClient as never,
    createUserClient: () => ({ rpc: async () => ({ data: null, error: null }) }) as never,
    cleanupStorage: async (_client, _uid, matchIds) => {
      capturedMatchIds = matchIds ?? [];
    },
  });

  const mock = createMockRes();
  await handler({ method: 'POST', headers: AUTH_JSON_HEADERS, body: { mode: 'full' } }, mock.res);
  assert.equal(mock.getStatus(), 200);
  assert.deepEqual(matchRanges, [
    [0, 499],
    [500, 999],
  ]);
  assert.equal(capturedMatchIds.length, 650);

  // Storage cleanup paginates past 20 pages (2,250 objects across 23 pages of 100)
  const totalFiles = 2250;
  const allAvatarEntries = Array.from({ length: totalFiles }, (_, i) => ({
    name: `img-${i}.jpg`,
    id: `obj-${i}`,
    metadata: { size: 10 },
  }));
  const removedAvatars: string[] = [];
  const storageClient = {
    storage: {
      from: (bucket: string) => ({
        list: async (_prefix: string, opts?: { limit?: number; offset?: number }) => {
          if (bucket !== 'avatars') return { data: [], error: null };
          const offset = opts?.offset ?? 0;
          const limit = opts?.limit ?? 100;
          return { data: allAvatarEntries.slice(offset, offset + limit), error: null };
        },
        remove: async (paths: string[]) => {
          if (bucket === 'avatars') removedAvatars.push(...paths);
          return { data: [], error: null };
        },
      }),
    },
  };

  await cleanupUserStorageBuckets(storageClient as never, 'heavy-user', []);
  assert.equal(removedAvatars.length, totalFiles);
});
