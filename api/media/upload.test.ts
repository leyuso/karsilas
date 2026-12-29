import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  MAX_MEDIA_BASE64_CHARS,
  MAX_MEDIA_OBJECTS_PER_USER_BUCKET,
  MEDIA_RATE_LIMIT_ERROR,
  MEDIA_STORAGE_QUOTA_ERROR,
  createMediaUploadHandler,
} from './upload';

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
  };
}

const VALID_JPEG_BASE64 = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01,
]).toString('base64');

const TEST_ENV = {
  SUPABASE_URL: 'https://demo.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-secret',
};

describe('api/media/upload — JWT auth, pre-decode size cap, fail-closed rate limit, and magic bytes', () => {
  it('rejects unauthenticated requests, oversized base64 before decoding, spoofed magic bytes, and rate-limited users', async () => {
    const handler = createMediaUploadHandler({ env: TEST_ENV });

    const noAuth = createMockRes();
    await handler(
      {
        method: 'POST',
        headers: {},
        body: { bucket: 'avatars', fileBase64: VALID_JPEG_BASE64, mimeType: 'image/jpeg' },
      },
      noAuth
    );
    assert.equal(noAuth.statusCode, 401);

    const oversized = createMockRes();
    await handler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer tok' },
        body: {
          bucket: 'avatars',
          fileBase64: 'A'.repeat(MAX_MEDIA_BASE64_CHARS + 1),
          mimeType: 'image/jpeg',
        },
      },
      oversized
    );
    assert.equal(oversized.statusCode, 413);

    // RL-03: IP rate limit & JWT auth run BEFORE base64 decode / magic-byte detection
    let getUserCallsOnIpLimit = 0;
    const ipLimitedHandler = createMediaUploadHandler({
      env: TEST_ENV,
      createAdminClient: () =>
        ({
          rpc: async (fn: string) =>
            fn === 'check_ip_rate_limit' ? { data: false, error: null } : { data: true, error: null },
          auth: {
            getUser: async () => {
              getUserCallsOnIpLimit += 1;
              return { data: { user: { id: 'u-never' } }, error: null };
            },
          },
        }) as unknown as SupabaseClient,
    });
    const ipLimitedRes = createMockRes();
    await ipLimitedHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer tok', 'x-forwarded-for': '203.0.113.10' },
        body: { bucket: 'avatars', fileBase64: '!!!not-valid-base64!!!', mimeType: 'image/jpeg' },
      },
      ipLimitedRes
    );
    assert.equal(ipLimitedRes.statusCode, 429);
    assert.equal(getUserCallsOnIpLimit, 0);

    const mockAdminAllowChecks = {
      auth: {
        getUser: async () => ({ data: { user: { id: 'u-verified-svg' } }, error: null }),
      },
      rpc: async () => ({ data: true, error: null }),
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: { is_frozen: false }, error: null }),
          }),
        }),
      }),
    } as unknown as SupabaseClient;

    const svgHandler = createMediaUploadHandler({
      env: TEST_ENV,
      createAdminClient: () => mockAdminAllowChecks,
    });

    const fakeSvg = createMockRes();
    await svgHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer tok' },
        body: {
          bucket: 'avatars',
          fileBase64: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>').toString(
            'base64'
          ),
          mimeType: 'image/jpeg',
        },
      },
      fakeSvg
    );
    assert.equal(fakeSvg.statusCode, 422);

    const mockAdminRateLimited = {
      auth: {
        getUser: async () => ({ data: { user: { id: 'u-verified-1' } }, error: null }),
      },
      rpc: async (fn: string) =>
        fn === 'check_ip_rate_limit' ? { data: true, error: null } : { data: false, error: null },
    } as unknown as SupabaseClient;

    const rateLimitedHandler = createMediaUploadHandler({
      env: TEST_ENV,
      createAdminClient: () => mockAdminRateLimited,
    });

    const rateRes = createMockRes();
    await rateLimitedHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer valid-jwt' },
        body: { bucket: 'avatars', fileBase64: VALID_JPEG_BASE64, mimeType: 'image/jpeg' },
      },
      rateRes
    );
    assert.equal(rateRes.statusCode, 429);
    assert.equal(rateRes.body.error, MEDIA_RATE_LIMIT_ERROR);

    const mockAdminRateError = {
      auth: {
        getUser: async () => ({ data: { user: { id: 'u-verified-2' } }, error: null }),
      },
      rpc: async (fn: string) =>
        fn === 'check_ip_rate_limit'
          ? { data: true, error: null }
          : { data: null, error: { message: 'rpc down' } },
    } as unknown as SupabaseClient;

    const rateErrHandler = createMediaUploadHandler({
      env: TEST_ENV,
      createAdminClient: () => mockAdminRateError,
    });

    const rateErrRes = createMockRes();
    await rateErrHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer valid-jwt' },
        body: { bucket: 'avatars', fileBase64: VALID_JPEG_BASE64, mimeType: 'image/jpeg' },
      },
      rateErrRes
    );
    assert.equal(rateErrRes.statusCode, 503);

    // IDOR-03/PE-03: Frozen caller is rejected with 403 before base64 decode
    const frozenHandler = createMediaUploadHandler({
      env: TEST_ENV,
      createAdminClient: () =>
        ({
          auth: {
            getUser: async () => ({ data: { user: { id: 'u-frozen' } }, error: null }),
          },
          rpc: async () => ({ data: true, error: null }),
          from: () => ({
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: { is_frozen: true }, error: null }),
              }),
            }),
          }),
        }) as unknown as SupabaseClient,
    });
    const frozenRes = createMockRes();
    await frozenHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer valid-jwt' },
        body: { bucket: 'avatars', fileBase64: VALID_JPEG_BASE64, mimeType: 'image/jpeg' },
      },
      frozenRes
    );
    assert.equal(frozenRes.statusCode, 403);
  });

  it('uploads safe photo under verified JWT user folder with collision-resistant suffix', async () => {
    let uploadedBucket = '';
    let uploadedPath = '';
    let uploadedContentType = '';

    const mockAdmin = {
      auth: {
        getUser: async () => ({ data: { user: { id: 'u-verified-99' } }, error: null }),
      },
      rpc: async () => ({ data: true, error: null }),
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: { is_frozen: false }, error: null }),
          }),
        }),
      }),
      storage: {
        from: (bucket: string) => ({
          list: async () => ({ data: [{ name: 'existing-1.jpg' }], error: null }),
          upload: async (path: string, _buf: Buffer, opts: { contentType: string }) => {
            uploadedBucket = bucket;
            uploadedPath = path;
            uploadedContentType = opts.contentType;
            return { error: null };
          },
          getPublicUrl: (path: string) => ({
            data: { publicUrl: `https://demo.supabase.co/storage/v1/object/public/${bucket}/${path}` },
          }),
        }),
      },
    } as unknown as SupabaseClient;

    const handler = createMediaUploadHandler({
      env: TEST_ENV,
      createAdminClient: () => mockAdmin,
      nowMs: () => 1700000000123,
      randomSuffix: () => 'abcd1234',
    });

    const res = createMockRes();
    await handler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer valid-jwt' },
        body: { bucket: 'avatars', fileBase64: VALID_JPEG_BASE64, mimeType: 'image/jpeg' },
      },
      res
    );

    assert.equal(res.statusCode, 200);
    assert.equal(uploadedBucket, 'avatars');
    assert.equal(uploadedPath, 'u-verified-99/1700000000123-abcd1234.jpg');
    assert.equal(uploadedContentType, 'image/jpeg');
    assert.deepEqual(res.body, {
      publicUrl:
        'https://demo.supabase.co/storage/v1/object/public/avatars/u-verified-99/1700000000123-abcd1234.jpg',
      path: 'u-verified-99/1700000000123-abcd1234.jpg',
    });
  });

  it('IDOR-07 enforces hard per-user 20-object bucket cap (HTTP 429) and fails closed on list error (HTTP 503)', async () => {
    let uploadCalls = 0;
    const quotaFullAdmin = {
      auth: {
        getUser: async () => ({ data: { user: { id: 'u-quota-full' } }, error: null }),
      },
      rpc: async () => ({ data: true, error: null }),
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: { is_frozen: false }, error: null }),
          }),
        }),
      }),
      storage: {
        from: () => ({
          list: async (prefix: string, opts?: { limit?: number }) => {
            assert.equal(prefix, 'u-quota-full');
            assert.equal(opts?.limit, 25);
            return {
              data: Array.from({ length: MAX_MEDIA_OBJECTS_PER_USER_BUCKET }, (_, i) => ({
                name: `photo-${i}.jpg`,
              })),
              error: null,
            };
          },
          upload: async () => {
            uploadCalls += 1;
            return { error: null };
          },
          getPublicUrl: () => ({ data: { publicUrl: '' } }),
        }),
      },
    } as unknown as SupabaseClient;

    const quotaRes = createMockRes();
    await createMediaUploadHandler({
      env: TEST_ENV,
      createAdminClient: () => quotaFullAdmin,
    })(
      {
        method: 'POST',
        headers: { authorization: 'Bearer valid-jwt' },
        body: { bucket: 'profile-photos', fileBase64: VALID_JPEG_BASE64, mimeType: 'image/jpeg' },
      },
      quotaRes
    );
    assert.equal(quotaRes.statusCode, 429);
    assert.equal(quotaRes.body.error, MEDIA_STORAGE_QUOTA_ERROR);
    assert.equal(uploadCalls, 0);

    const listErrAdmin = {
      auth: {
        getUser: async () => ({ data: { user: { id: 'u-list-err' } }, error: null }),
      },
      rpc: async () => ({ data: true, error: null }),
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: { is_frozen: false }, error: null }),
          }),
        }),
      }),
      storage: {
        from: () => ({
          list: async () => ({ data: null, error: { message: 'storage unavailable' } }),
          upload: async () => ({ error: null }),
          getPublicUrl: () => ({ data: { publicUrl: '' } }),
        }),
      },
    } as unknown as SupabaseClient;

    const listErrRes = createMockRes();
    await createMediaUploadHandler({
      env: TEST_ENV,
      createAdminClient: () => listErrAdmin,
    })(
      {
        method: 'POST',
        headers: { authorization: 'Bearer valid-jwt' },
        body: { bucket: 'avatars', fileBase64: VALID_JPEG_BASE64, mimeType: 'image/jpeg' },
      },
      listErrRes
    );
    assert.equal(listErrRes.statusCode, 503);
  });
});
