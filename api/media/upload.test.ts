import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  MAX_MEDIA_BASE64_CHARS,
  MAX_MEDIA_OBJECTS_PER_USER_BUCKET,
  MEDIA_RATE_LIMIT_ERROR,
  MEDIA_STORAGE_QUOTA_ERROR,
  MEDIA_USER_RATE_LIMIT_MAX,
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

const VALID_JPEG_BYTES = Buffer.from([
  0xff, 0xd8, // SOI
  0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01, 0x00, 0x48, 0x00, 0x48,
  0x00, 0x00, // APP0 JFIF
  0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x11, 0x22, // SOS + data
  0xff, 0xd9, // EOI
]);
const VALID_JPEG_BASE64 = VALID_JPEG_BYTES.toString('base64');

const JPEG_WITH_EXIF_BYTES = Buffer.concat([
  Buffer.from([0xff, 0xd8]),
  Buffer.from([
    0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01, 0x00, 0x48, 0x00, 0x48,
    0x00, 0x00,
  ]),
  Buffer.from([
    0xff, 0xe1, 0x00, 0x14, // APP1 length 20
    0x45, 0x78, 0x69, 0x66, 0x00, 0x00, // Exif\0\0
    0x47, 0x50, 0x53, 0x5f, 0x53, 0x45, 0x43, 0x52, 0x45, 0x54, 0x31, 0x32, // GPS_SECRET12
  ]),
  Buffer.from([
    0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x11, 0x22, 0xff, 0xd9,
  ]),
]);
const JPEG_WITH_EXIF_BASE64 = JPEG_WITH_EXIF_BYTES.toString('base64');

const JSON_HEADERS = {
  'content-type': 'application/json',
  'x-vercel-forwarded-for': '198.51.100.1',
};
const AUTH_JSON_HEADERS = {
  'content-type': 'application/json',
  authorization: 'Bearer valid-jwt',
  'x-vercel-forwarded-for': '198.51.100.1',
};

const TEST_ENV = {
  SUPABASE_URL: 'https://demo.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-secret',
};

describe('api/media/upload — JWT auth, pre-decode size cap, fail-closed rate limit, EXIF stripping, and magic bytes', () => {
  it('rejects bad Content-Type (415), unauthenticated requests (401), oversized base64 (413), spoofed magic bytes (422), and rate-limited users (429)', async () => {
    const mockPassIpAdmin = {
      rpc: async () => ({ data: true, error: null }),
    } as unknown as SupabaseClient;
    const handler = createMediaUploadHandler({
      env: TEST_ENV,
      createAdminClient: () => mockPassIpAdmin,
    });

    const badContentType = createMockRes();
    await handler(
      {
        method: 'POST',
        headers: { 'content-type': 'text/plain', authorization: 'Bearer tok' },
        body: { bucket: 'avatars', fileBase64: VALID_JPEG_BASE64, mimeType: 'image/jpeg' },
      },
      badContentType
    );
    assert.equal(badContentType.statusCode, 415);

    const noAuth = createMockRes();
    await handler(
      {
        method: 'POST',
        headers: JSON_HEADERS,
        body: { bucket: 'avatars', fileBase64: VALID_JPEG_BASE64, mimeType: 'image/jpeg' },
      },
      noAuth
    );
    assert.equal(noAuth.statusCode, 401);

    const oversized = createMockRes();
    await handler(
      {
        method: 'POST',
        headers: AUTH_JSON_HEADERS,
        body: {
          bucket: 'avatars',
          fileBase64: 'A'.repeat(MAX_MEDIA_BASE64_CHARS + 1),
          mimeType: 'image/jpeg',
        },
      },
      oversized
    );
    assert.equal(oversized.statusCode, 413);

    // RL-03 + UPL-01: IP rate limit runs BEFORE JSON.parse / JWT auth / base64 decode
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
        headers: {
          ...AUTH_JSON_HEADERS,
          'x-forwarded-for': '203.0.113.10',
        },
        body: '{invalid-json-never-parsed',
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
        headers: AUTH_JSON_HEADERS,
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
        headers: AUTH_JSON_HEADERS,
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
        headers: AUTH_JSON_HEADERS,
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
        headers: AUTH_JSON_HEADERS,
        body: { bucket: 'avatars', fileBase64: VALID_JPEG_BASE64, mimeType: 'image/jpeg' },
      },
      frozenRes
    );
    assert.equal(frozenRes.statusCode, 403);
  });

  it('strips EXIF/GPS metadata server-side, uses upsert: false, enforces tightened user rate limit, and uploads under verified JWT user folder', async () => {
    let uploadedBucket = '';
    let uploadedPath = '';
    let uploadedContentType = '';
    let uploadedUpsert: boolean | undefined;
    let uploadedBuffer: Buffer | null = null;
    let capturedUserRateMax: number | undefined;

    const mockAdmin = {
      auth: {
        getUser: async () => ({ data: { user: { id: 'u-verified-99' } }, error: null }),
      },
      rpc: async (fn: string, args: Record<string, unknown>) => {
        if (fn === 'check_rpc_rate_limit' && args.p_action === 'media_upload') {
          capturedUserRateMax = Number(args.p_max_requests);
        }
        return { data: true, error: null };
      },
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
          upload: async (
            path: string,
            buf: Buffer,
            opts: { contentType: string; upsert?: boolean }
          ) => {
            uploadedBucket = bucket;
            uploadedPath = path;
            uploadedContentType = opts.contentType;
            uploadedUpsert = opts.upsert;
            uploadedBuffer = buf;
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
        headers: AUTH_JSON_HEADERS,
        body: { bucket: 'avatars', fileBase64: JPEG_WITH_EXIF_BASE64, mimeType: 'image/jpeg' },
      },
      res
    );

    assert.equal(res.statusCode, 200);
    assert.equal(uploadedBucket, 'avatars');
    assert.equal(uploadedPath, 'u-verified-99/1700000000123-abcd1234.jpg');
    assert.equal(uploadedContentType, 'image/jpeg');
    assert.equal(uploadedUpsert, false);
    assert.equal(capturedUserRateMax, MEDIA_USER_RATE_LIMIT_MAX);
    assert.equal(MEDIA_USER_RATE_LIMIT_MAX, 6);
    assert.ok(uploadedBuffer);
    assert.equal((uploadedBuffer as Buffer).includes(Buffer.from('GPS_SECRET12')), false);
    assert.deepEqual(res.body, {
      publicUrl:
        'https://demo.supabase.co/storage/v1/object/public/avatars/u-verified-99/1700000000123-abcd1234.jpg',
      path: 'u-verified-99/1700000000123-abcd1234.jpg',
    });
  });

  it('PRIV-03 allows missing profile ONLY for fresh unbanned onboarding users (<24h) and rejects older missing-profile accounts with 403', async () => {
    const NOW = Date.parse('2026-06-15T12:00:00Z');
    const makeMissingProfileAdmin = (createdAtIso: string) =>
      ({
        auth: {
          getUser: async () => ({
            data: { user: { id: 'u-onboarding', created_at: createdAtIso } },
            error: null,
          }),
        },
        rpc: async () => ({ data: true, error: null }),
        from: () => ({
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: null }),
            }),
          }),
        }),
        storage: {
          from: (bucket: string) => ({
            list: async () => ({ data: [], error: null }),
            upload: async () => ({ error: null }),
            getPublicUrl: (path: string) => ({
              data: { publicUrl: `https://demo.supabase.co/storage/v1/object/public/${bucket}/${path}` },
            }),
          }),
        },
      }) as unknown as SupabaseClient;

    // Fresh onboarding user (5 minutes old) -> allowed
    const freshRes = createMockRes();
    await createMediaUploadHandler({
      env: TEST_ENV,
      nowMs: () => NOW,
      createAdminClient: () => makeMissingProfileAdmin(new Date(NOW - 5 * 60_000).toISOString()),
    })(
      {
        method: 'POST',
        headers: AUTH_JSON_HEADERS,
        body: { bucket: 'avatars', fileBase64: VALID_JPEG_BASE64, mimeType: 'image/jpeg' },
      },
      freshRes
    );
    assert.equal(freshRes.statusCode, 200);

    // Stale/deleted account (48 hours old with no profile row) -> 403
    const staleRes = createMockRes();
    await createMediaUploadHandler({
      env: TEST_ENV,
      nowMs: () => NOW,
      createAdminClient: () => makeMissingProfileAdmin(new Date(NOW - 48 * 3600_000).toISOString()),
    })(
      {
        method: 'POST',
        headers: AUTH_JSON_HEADERS,
        body: { bucket: 'avatars', fileBase64: VALID_JPEG_BASE64, mimeType: 'image/jpeg' },
      },
      staleRes
    );
    assert.equal(staleRes.statusCode, 403);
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
        headers: AUTH_JSON_HEADERS,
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
        headers: AUTH_JSON_HEADERS,
        body: { bucket: 'avatars', fileBase64: VALID_JPEG_BASE64, mimeType: 'image/jpeg' },
      },
      listErrRes
    );
    assert.equal(listErrRes.statusCode, 503);
  });
});
