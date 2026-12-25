import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  RATE_LIMIT_UNAVAILABLE_ERROR,
  SIGNUPS_DISABLED_ERROR,
  SIGNUP_RATE_LIMIT_ERROR,
  UNDERAGE_SIGNUP_ERROR,
  USERNAME_TAKEN_ERROR,
  createUsernameSignupHandler,
  extractClientIp,
  hashRecoveryCode,
} from './username-signup';
import {
  GENERIC_LOGIN_ERROR,
  LOGIN_RATE_LIMIT_ERROR,
  MAX_LOGIN_IDENTIFIER_LENGTH,
  MAX_LOGIN_PASSWORD_LENGTH,
  createUsernameLoginHandler,
} from './username-login';
import {
  GENERIC_RECOVER_ERROR,
  RECOVER_RATE_LIMIT_ERROR,
  createRecoverHandler,
} from './recover';

function createMockRes() {
  const headers: Record<string, string> = {};
  let statusCode = 200;
  let body: unknown = null;
  return {
    setHeader(name: string, value: string) {
      headers[name] = value;
    },
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(payload: unknown) {
      body = payload;
      return this;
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
}

const TEST_ENV = {
  SUPABASE_URL: 'https://demo.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-test-key',
  SUPABASE_ANON_KEY: 'anon-test-key',
  IP_HASH_SALT: 'test-ip-salt',
};

describe('api/auth/username-signup', () => {
  it('enforces validation (username, password, 18+, KVKK, profanity) before touching Supabase', async () => {
    const handler = createUsernameSignupHandler({
      env: TEST_ENV,
      nowDate: () => new Date('2026-06-15T12:00:00Z'),
    });

    const badUsername = createMockRes();
    await handler(
      {
        method: 'POST',
        body: {
          username: 'ab',
          password: 'password123',
          birth_date: '1998-05-10',
          kvkk_accepted: true,
        },
      },
      badUsername
    );
    assert.equal(badUsername.statusCode, 400);

    const underage = createMockRes();
    await handler(
      {
        method: 'POST',
        body: {
          username: 'ece.k',
          password: 'password123',
          birth_date: '2010-05-10',
          kvkk_accepted: true,
        },
      },
      underage
    );
    assert.equal(underage.statusCode, 400);
    assert.equal(underage.body.error, UNDERAGE_SIGNUP_ERROR);

    const noKvkk = createMockRes();
    await handler(
      {
        method: 'POST',
        body: {
          username: 'ece.k',
          password: 'password123',
          birth_date: '1998-05-10',
          kvkk_accepted: false,
        },
      },
      noKvkk
    );
    assert.equal(noKvkk.statusCode, 400);

    const profane = createMockRes();
    await handler(
      {
        method: 'POST',
        body: {
          username: 'siktir_12',
          password: 'password123',
          birth_date: '1998-05-10',
          kvkk_accepted: true,
        },
      },
      profane
    );
    assert.equal(profane.statusCode, 400);
  });

  it('returns 429 when signup_daily or signup_burst IP rate limit is exceeded', async () => {
    const mockAdmin = {
      rpc: async (_fn: string, args: { p_action: string }) => ({
        data: args.p_action === 'signup_burst' ? false : true,
        error: null,
      }),
    } as unknown as SupabaseClient;

    const handler = createUsernameSignupHandler({
      env: TEST_ENV,
      createAdminClient: () => mockAdmin,
      nowDate: () => new Date('2026-06-15T12:00:00Z'),
    });

    const res = createMockRes();
    await handler(
      {
        method: 'POST',
        headers: { 'x-forwarded-for': '203.0.113.10' },
        body: {
          username: 'ece.k',
          password: 'password123',
          birth_date: '1998-05-10',
          kvkk_accepted: true,
        },
      },
      res
    );
    assert.equal(res.statusCode, 429);
    assert.equal(res.body.error, SIGNUP_RATE_LIMIT_ERROR);
  });

  it('returns 409 when username already exists', async () => {
    const mockAdmin = {
      rpc: async () => ({ data: true, error: null }),
      from: () => ({
        select: () => ({
          ilike: () => ({
            limit: () => ({
              maybeSingle: async () => ({ data: { id: 'existing-user-id' }, error: null }),
            }),
          }),
        }),
      }),
    } as unknown as SupabaseClient;

    const handler = createUsernameSignupHandler({
      env: TEST_ENV,
      createAdminClient: () => mockAdmin,
      nowDate: () => new Date('2026-06-15T12:00:00Z'),
    });

    const res = createMockRes();
    await handler(
      {
        method: 'POST',
        headers: { 'x-forwarded-for': '203.0.113.11' },
        body: {
          username: 'ece.k',
          password: 'password123',
          birth_date: '1998-05-10',
          kvkk_accepted: true,
        },
      },
      res
    );
    assert.equal(res.statusCode, 409);
    assert.equal(res.body.error, USERNAME_TAKEN_ERROR);
  });

  it('creates auth user, upserts profile without city/district, and returns session on valid signup', async () => {
    let upsertedPayload: Record<string, unknown> | null = null;
    let upsertedRecoveryPayload: Record<string, unknown> | null = null;
    let createdEmail = '';
    const rpcCalls: Array<{ action: string; max: number; window: number }> = [];

    const mockAdmin = {
      rpc: async (
        _fn: string,
        args: { p_action: string; p_max_requests: number; p_window_seconds: number }
      ) => {
        rpcCalls.push({
          action: args.p_action,
          max: args.p_max_requests,
          window: args.p_window_seconds,
        });
        return { data: true, error: null };
      },
      from: (table: string) => ({
        select: () => ({
          ilike: () => ({
            limit: () => ({
              maybeSingle: async () => ({ data: null, error: null }),
            }),
          }),
        }),
        upsert: async (payload: Record<string, unknown>) => {
          if (table === 'user_recovery_codes') {
            upsertedRecoveryPayload = payload;
          } else {
            upsertedPayload = payload;
          }
          return { error: null };
        },
      }),
      auth: {
        admin: {
          createUser: async (opts: { email: string }) => {
            createdEmail = opts.email;
            return { data: { user: { id: 'new-user-123' } }, error: null };
          },
        },
      },
    } as unknown as SupabaseClient;

    const mockAnon = {
      auth: {
        signInWithPassword: async () => ({
          data: {
            session: {
              access_token: 'acc-tok-1',
              refresh_token: 'ref-tok-1',
            },
          },
          error: null,
        }),
      },
    } as unknown as SupabaseClient;

    const handler = createUsernameSignupHandler({
      env: TEST_ENV,
      createAdminClient: () => mockAdmin,
      createAnonClient: () => mockAnon,
      nowDate: () => new Date('2026-06-15T12:00:00Z'),
    });

    const res = createMockRes();
    await handler(
      {
        method: 'POST',
        headers: { 'x-forwarded-for': '203.0.113.12' },
        body: {
          username: 'Ece.K',
          password: 'password123',
          birth_date: '1998-05-10',
          kvkk_accepted: true,
          display_name: 'Ece',
          gender: 'female',
          profession: 'Mimar',
        },
      },
      res
    );

    assert.equal(res.statusCode, 200);
    assert.equal(createdEmail, 'ece.k@users.karsilas.internal');
    assert.deepEqual(res.body.session, { access_token: 'acc-tok-1', refresh_token: 'ref-tok-1' });
    assert.deepEqual(res.body.user, { id: 'new-user-123', username: 'ece.k' });
    assert.match(String(res.body.recovery_code), /^KRS-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    assert.ok(upsertedRecoveryPayload);
    assert.equal(
      (upsertedRecoveryPayload as Record<string, unknown>).code_hash,
      hashRecoveryCode(String(res.body.recovery_code), TEST_ENV.IP_HASH_SALT)
    );
    assert.ok(upsertedPayload);
    assert.equal((upsertedPayload as Record<string, unknown>).username, 'ece.k');
    assert.equal('city' in (upsertedPayload as Record<string, unknown>), false);
    assert.equal('district' in (upsertedPayload as Record<string, unknown>), false);
    assert.equal(rpcCalls.length, 2);
  });

  it('resists leftmost X-Forwarded-For spoofing and prefers trusted edge headers', () => {
    assert.equal(
      extractClientIp({
        'x-forwarded-for': '1.1.1.1, 198.51.100.42',
        'x-vercel-forwarded-for': '203.0.113.77',
      }),
      '203.0.113.77'
    );
    assert.equal(
      extractClientIp({
        'x-forwarded-for': '1.2.3.4, 203.0.113.88, 10.0.0.5',
      }),
      '203.0.113.88'
    );
    assert.equal(
      extractClientIp({
        'cf-connecting-ip': '198.51.100.9',
        'x-forwarded-for': '9.9.9.9',
      }),
      '198.51.100.9'
    );
  });

  it('fails closed (503) when check_ip_rate_limit errors and enforces app_config.signups_enabled = false (403)', async () => {
    const errAdmin = {
      rpc: async () => ({ data: null, error: { message: 'rpc down' } }),
    } as unknown as SupabaseClient;

    const errRes = createMockRes();
    await createUsernameSignupHandler({
      env: TEST_ENV,
      createAdminClient: () => errAdmin,
      nowDate: () => new Date('2026-06-15T12:00:00Z'),
    })(
      {
        method: 'POST',
        headers: { 'x-vercel-forwarded-for': '203.0.113.55' },
        body: {
          username: 'ece.k',
          password: 'password123',
          birth_date: '1998-05-10',
          kvkk_accepted: true,
        },
      },
      errRes
    );
    assert.equal(errRes.statusCode, 503);
    assert.equal(errRes.body.error, RATE_LIMIT_UNAVAILABLE_ERROR);

    const disabledAdmin = {
      rpc: async () => ({ data: true, error: null }),
      from: (table: string) => {
        if (table === 'app_config') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { signups_enabled: false, maintenance_message: '' },
                  error: null,
                }),
              }),
            }),
          };
        }
        throw new Error(`Should not query ${table} when signups are disabled`);
      },
    } as unknown as SupabaseClient;

    const disabledRes = createMockRes();
    await createUsernameSignupHandler({
      env: TEST_ENV,
      createAdminClient: () => disabledAdmin,
      nowDate: () => new Date('2026-06-15T12:00:00Z'),
    })(
      {
        method: 'POST',
        headers: { 'x-vercel-forwarded-for': '203.0.113.56' },
        body: {
          username: 'ece.k',
          password: 'password123',
          birth_date: '1998-05-10',
          kvkk_accepted: true,
        },
      },
      disabledRes
    );
    assert.equal(disabledRes.statusCode, 403);
    assert.equal(disabledRes.body.error, SIGNUPS_DISABLED_ERROR);
  });
});

describe('api/auth/username-login', () => {
  it('returns 429 when IP login rate limit is exceeded', async () => {
    const mockAdmin = {
      rpc: async () => ({ data: false, error: null }),
    } as unknown as SupabaseClient;

    const handler = createUsernameLoginHandler({
      env: TEST_ENV,
      createAdminClient: () => mockAdmin,
    });

    const res = createMockRes();
    await handler(
      {
        method: 'POST',
        headers: { 'x-forwarded-for': '203.0.113.20' },
        body: { identifier: 'ece.k', password: 'secret' },
      },
      res
    );
    assert.equal(res.statusCode, 429);
    assert.equal(res.body.error, LOGIN_RATE_LIMIT_ERROR);
  });

  it('returns identical generic 401 for missing username and wrong password without leaking email', async () => {
    const mockAdminMissing = {
      rpc: async () => ({ data: true, error: null }),
      from: () => ({
        select: () => ({
          ilike: () => ({
            limit: () => ({
              maybeSingle: async () => ({ data: null, error: null }),
            }),
          }),
        }),
      }),
    } as unknown as SupabaseClient;

    const handlerMissing = createUsernameLoginHandler({
      env: TEST_ENV,
      createAdminClient: () => mockAdminMissing,
    });

    const resMissing = createMockRes();
    await handlerMissing(
      { method: 'POST', body: { identifier: 'ghost_user', password: 'secret' } },
      resMissing
    );
    assert.equal(resMissing.statusCode, 401);
    assert.equal(resMissing.body.error, GENERIC_LOGIN_ERROR);

    const mockAdminFound = {
      rpc: async () => ({ data: true, error: null }),
      from: () => ({
        select: () => ({
          ilike: () => ({
            limit: () => ({
              maybeSingle: async () => ({ data: { id: 'u-1' }, error: null }),
            }),
          }),
        }),
      }),
      auth: {
        admin: {
          getUserById: async () => ({
            data: { user: { id: 'u-1', email: 'secret@real.com' } },
            error: null,
          }),
        },
      },
    } as unknown as SupabaseClient;

    const mockAnonBadPw = {
      auth: {
        signInWithPassword: async () => ({
          data: { session: null },
          error: { message: 'Invalid login credentials' },
        }),
      },
    } as unknown as SupabaseClient;

    const handlerBadPw = createUsernameLoginHandler({
      env: TEST_ENV,
      createAdminClient: () => mockAdminFound,
      createAnonClient: () => mockAnonBadPw,
    });

    const resBadPw = createMockRes();
    await handlerBadPw(
      { method: 'POST', body: { identifier: 'ece.k', password: 'wrong' } },
      resBadPw
    );
    assert.equal(resBadPw.statusCode, 401);
    assert.equal(resBadPw.body.error, GENERIC_LOGIN_ERROR);
    assert.equal(JSON.stringify(resBadPw.body).includes('secret@real.com'), false);
  });

  it('logs in by username or email and NEVER exposes resolved email in response', async () => {
    let signedInEmail = '';

    const mockAdmin = {
      rpc: async () => ({ data: true, error: null }),
      from: () => ({
        select: () => ({
          ilike: () => ({
            limit: () => ({
              maybeSingle: async () => ({ data: { id: 'u-1' }, error: null }),
            }),
          }),
        }),
      }),
      auth: {
        admin: {
          getUserById: async () => ({
            data: { user: { id: 'u-1', email: 'ece.k@users.karsilas.internal' } },
            error: null,
          }),
        },
      },
    } as unknown as SupabaseClient;

    const mockAnon = {
      auth: {
        signInWithPassword: async (creds: { email: string }) => {
          signedInEmail = creds.email;
          return {
            data: {
              session: { access_token: 'acc-2', refresh_token: 'ref-2' },
            },
            error: null,
          };
        },
      },
    } as unknown as SupabaseClient;

    const handler = createUsernameLoginHandler({
      env: TEST_ENV,
      createAdminClient: () => mockAdmin,
      createAnonClient: () => mockAnon,
    });

    const resUsername = createMockRes();
    await handler(
      { method: 'POST', body: { identifier: 'Ece.K', password: 'password123' } },
      resUsername
    );
    assert.equal(resUsername.statusCode, 200);
    assert.equal(signedInEmail, 'ece.k@users.karsilas.internal');
    assert.deepEqual(resUsername.body, {
      session: { access_token: 'acc-2', refresh_token: 'ref-2' },
    });
    assert.equal(JSON.stringify(resUsername.body).includes('@'), false);

    // Backward-compatible email login
    const resEmail = createMockRes();
    await handler(
      { method: 'POST', body: { identifier: 'legacy@example.com', password: 'password123' } },
      resEmail
    );
    assert.equal(resEmail.statusCode, 200);
    assert.equal(signedInEmail, 'legacy@example.com');
  });

  it('rejects oversized login inputs (400) and fails closed (503) on rate-limit RPC error', async () => {
    const handler = createUsernameLoginHandler({ env: TEST_ENV });

    const longIdRes = createMockRes();
    await handler(
      {
        method: 'POST',
        body: { identifier: 'a'.repeat(MAX_LOGIN_IDENTIFIER_LENGTH + 1), password: 'secret' },
      },
      longIdRes
    );
    assert.equal(longIdRes.statusCode, 400);

    const longPwRes = createMockRes();
    await handler(
      {
        method: 'POST',
        body: { identifier: 'ece.k', password: 'p'.repeat(MAX_LOGIN_PASSWORD_LENGTH + 1) },
      },
      longPwRes
    );
    assert.equal(longPwRes.statusCode, 400);

    const errAdmin = {
      rpc: async () => ({ data: null, error: { message: 'rate limit unavailable' } }),
    } as unknown as SupabaseClient;
    const errRes = createMockRes();
    await createUsernameLoginHandler({ env: TEST_ENV, createAdminClient: () => errAdmin })(
      { method: 'POST', body: { identifier: 'ece.k', password: 'secret' } },
      errRes
    );
    assert.equal(errRes.statusCode, 503);
  });
});

describe('api/auth/recover', () => {
  it('returns 429 on IP rate limit and generic 401 on wrong username or wrong recovery code', async () => {
    const rateLimitedAdmin = {
      rpc: async () => ({ data: false, error: null }),
    } as unknown as SupabaseClient;

    const rateRes = createMockRes();
    await createRecoverHandler({ env: TEST_ENV, createAdminClient: () => rateLimitedAdmin })(
      {
        method: 'POST',
        body: {
          username: 'ece.k',
          recovery_code: 'KRS-AAAA-BBBB-CCCC',
          new_password: 'newpassword123',
        },
      },
      rateRes
    );
    assert.equal(rateRes.statusCode, 429);
    assert.equal(rateRes.body.error, RECOVER_RATE_LIMIT_ERROR);

    const wrongCodeAdmin = {
      rpc: async () => ({ data: true, error: null }),
      from: (table: string) =>
        table === 'profiles'
          ? {
              select: () => ({
                ilike: () => ({
                  limit: () => ({
                    maybeSingle: async () => ({ data: { id: 'u-1' }, error: null }),
                  }),
                }),
              }),
            }
          : {
              select: () => ({
                eq: () => ({
                  is: () => ({
                    limit: () => ({
                      maybeSingle: async () => ({
                        data: { code_hash: hashRecoveryCode('KRS-REAL-CODE-1234', TEST_ENV.IP_HASH_SALT) },
                        error: null,
                      }),
                    }),
                  }),
                }),
              }),
            },
    } as unknown as SupabaseClient;

    const wrongRes = createMockRes();
    await createRecoverHandler({ env: TEST_ENV, createAdminClient: () => wrongCodeAdmin })(
      {
        method: 'POST',
        body: {
          username: 'ece.k',
          recovery_code: 'KRS-FAKE-CODE-9999',
          new_password: 'newpassword123',
        },
      },
      wrongRes
    );
    assert.equal(wrongRes.statusCode, 401);
    assert.equal(wrongRes.body.error, GENERIC_RECOVER_ERROR);
  });

  it('updates password and rotates recovery code on valid match', async () => {
    let updatedPassword = '';
    let rotatedHash = '';
    const validCode = 'KRS-2345-6789-ABCD';

    const mockAdmin = {
      rpc: async () => ({ data: true, error: null }),
      from: (table: string) =>
        table === 'profiles'
          ? {
              select: () => ({
                ilike: () => ({
                  limit: () => ({
                    maybeSingle: async () => ({ data: { id: 'u-1' }, error: null }),
                  }),
                }),
              }),
            }
          : {
              select: () => ({
                eq: () => ({
                  is: () => ({
                    limit: () => ({
                      maybeSingle: async () => ({
                        data: { code_hash: hashRecoveryCode(validCode, TEST_ENV.IP_HASH_SALT) },
                        error: null,
                      }),
                    }),
                  }),
                }),
              }),
              upsert: async (payload: { code_hash: string }) => {
                rotatedHash = payload.code_hash;
                return { error: null };
              },
            },
      auth: {
        admin: {
          updateUserById: async (_id: string, attrs: { password: string }) => {
            updatedPassword = attrs.password;
            return { data: { user: { id: 'u-1' } }, error: null };
          },
        },
      },
    } as unknown as SupabaseClient;

    const res = createMockRes();
    await createRecoverHandler({
      env: TEST_ENV,
      createAdminClient: () => mockAdmin,
      generateCode: () => 'KRS-NEXT-CODE-9876',
    })(
      {
        method: 'POST',
        body: {
          username: 'Ece.K',
          recovery_code: ' krs-2345-6789-abcd ',
          new_password: 'freshPassword99',
        },
      },
      res
    );

    assert.equal(res.statusCode, 200);
    assert.equal(updatedPassword, 'freshPassword99');
    assert.deepEqual(res.body, { ok: true, new_recovery_code: 'KRS-NEXT-CODE-9876' });
    assert.equal(rotatedHash, hashRecoveryCode('KRS-NEXT-CODE-9876', TEST_ENV.IP_HASH_SALT));
  });

  it('fails closed (503) when check_ip_rate_limit RPC errors during account recovery', async () => {
    const errAdmin = {
      rpc: async () => ({ data: null, error: { message: 'rpc failed' } }),
    } as unknown as SupabaseClient;

    const errRes = createMockRes();
    await createRecoverHandler({ env: TEST_ENV, createAdminClient: () => errAdmin })(
      {
        method: 'POST',
        body: {
          username: 'ece.k',
          recovery_code: 'KRS-AAAA-BBBB-CCCC',
          new_password: 'newpassword123',
        },
      },
      errRes
    );
    assert.equal(errRes.statusCode, 503);
  });
});
