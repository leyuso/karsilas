import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  MEDIA_RATE_LIMIT_ERROR,
  UNSAFE_PHOTO_ERROR,
  createMediaUploadHandler,
  parseGeminiModerationResponse,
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
  GEMINI_API_KEY: 'test-gemini-key',
};

describe('api/media/upload — JWT auth, rate limit, magic bytes, and fail-closed Gemini moderation', () => {
  it('parses Gemini moderation JSON safely and fails closed on safety blocks or invalid JSON', () => {
    assert.equal(
      parseGeminiModerationResponse({
        candidates: [{ content: { parts: [{ text: '{"safe": true, "reason": "portrait"}' }] } }],
      }).safe,
      true
    );
    assert.equal(
      parseGeminiModerationResponse({
        candidates: [{ content: { parts: [{ text: '{"safe": false, "reason": "nudity"}' }] } }],
      }).safe,
      false
    );
    assert.equal(
      parseGeminiModerationResponse({ promptFeedback: { blockReason: 'SAFETY' } }).safe,
      false
    );
    assert.equal(
      parseGeminiModerationResponse({
        candidates: [{ finishReason: 'SAFETY', content: { parts: [] } }],
      }).safe,
      false
    );
    assert.equal(
      parseGeminiModerationResponse({
        candidates: [{ content: { parts: [{ text: 'not json' }] } }],
      }).safe,
      false
    );
  });

  it('rejects unauthenticated requests, spoofed magic bytes, and rate-limited users', async () => {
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

    const fakeSvg = createMockRes();
    await handler(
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
    assert.equal(fakeSvg.body.error, UNSAFE_PHOTO_ERROR);

    const mockAdminRateLimited = {
      auth: {
        getUser: async () => ({ data: { user: { id: 'u-verified-1' } }, error: null }),
      },
      rpc: async () => ({ data: false, error: null }),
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
  });

  it('fails closed (422) when GEMINI_API_KEY is missing, API fails, or image is flagged unsafe', async () => {
    const mockAdmin = {
      auth: {
        getUser: async () => ({ data: { user: { id: 'u-verified-2' } }, error: null }),
      },
      rpc: async () => ({ data: true, error: null }),
    } as unknown as SupabaseClient;

    // Missing GEMINI_API_KEY
    const missingKeyHandler = createMediaUploadHandler({
      env: { SUPABASE_URL: TEST_ENV.SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: TEST_ENV.SUPABASE_SERVICE_ROLE_KEY },
      createAdminClient: () => mockAdmin,
    });
    const resMissingKey = createMockRes();
    await missingKeyHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer valid-jwt' },
        body: { bucket: 'avatars', fileBase64: VALID_JPEG_BASE64, mimeType: 'image/jpeg' },
      },
      resMissingKey
    );
    assert.equal(resMissingKey.statusCode, 422);
    assert.equal(resMissingKey.body.error, UNSAFE_PHOTO_ERROR);

    // Unsafe verdict from Gemini
    const unsafeHandler = createMediaUploadHandler({
      env: TEST_ENV,
      createAdminClient: () => mockAdmin,
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            candidates: [
              { content: { parts: [{ text: JSON.stringify({ safe: false, reason: 'explicit' }) }] } },
            ],
          }),
          { status: 200 }
        )) as typeof fetch,
    });
    const resUnsafe = createMockRes();
    await unsafeHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer valid-jwt' },
        body: { bucket: 'avatars', fileBase64: VALID_JPEG_BASE64, mimeType: 'image/jpeg' },
      },
      resUnsafe
    );
    assert.equal(resUnsafe.statusCode, 422);
    assert.equal(resUnsafe.body.error, UNSAFE_PHOTO_ERROR);
  });

  it('uploads safe photo under verified JWT user folder and returns publicUrl + path', async () => {
    let uploadedBucket = '';
    let uploadedPath = '';
    let uploadedContentType = '';

    const mockAdmin = {
      auth: {
        getUser: async () => ({ data: { user: { id: 'u-verified-99' } }, error: null }),
      },
      rpc: async () => ({ data: true, error: null }),
      storage: {
        from: (bucket: string) => ({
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
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            candidates: [
              { content: { parts: [{ text: JSON.stringify({ safe: true, reason: 'clean portrait' }) }] } },
            ],
          }),
          { status: 200 }
        )) as typeof fetch,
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
    assert.equal(uploadedPath, 'u-verified-99/1700000000123.jpg');
    assert.equal(uploadedContentType, 'image/jpeg');
    assert.deepEqual(res.body, {
      publicUrl:
        'https://demo.supabase.co/storage/v1/object/public/avatars/u-verified-99/1700000000123.jpg',
      path: 'u-verified-99/1700000000123.jpg',
    });
  });
});
