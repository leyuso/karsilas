import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  arrayBufferToUrlBase64,
  doesPushSubscriptionMatchVapidKey,
  ensureFreshPushSubscription,
  extractPushSubscriptionKeys,
  formatPushTestResultMessage,
  getPushStatusMeta,
  isPushSubscriptionRlsConflictError,
  resubscribeAfterPushRlsConflict,
  unsubscribeCurrentDeviceSubscription,
  urlBase64ToUint8Array,
} from '../utils/pushNotifications';
import {
  resolveNotificationClickHref,
  resolvePushNotificationBody,
  resolvePushNotificationTag,
  resolvePushNotificationTitle,
} from '../utils/pushPayload';
import { isAllowedPushEndpoint } from '../../lib/pushEndpoint';
import pushSendApiHandler, {
  PUSH_DELIVERY_OPTIONS,
  buildNormalizedPushPayload,
  buildPushSubscriptionFromRow,
  createPushSendHandler,
  resolvePushEnvConfig,
} from '../../api/push/send';
import pushCronHandler, {
  ENGAGEMENT_PUSH_TAG,
  buildEngagementPushPayload,
  filterAndDeduplicateSubscriptions,
  getIstanbulHour,
  isAuthorizedCronRequest,
  isProfileOptedOutOfPush,
  isWithinAllowedCronWindow,
  resolveEngagementTimeSlot,
} from '../../api/push/cron';

function createMockRes() {
  const headers: Record<string, string> = {};
  let statusCode = 200;
  let body: unknown = null;
  return {
    setHeader(key: string, value: string) {
      headers[key] = value;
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
      return body;
    },
    get headers() {
      return headers;
    },
  };
}

test('urlBase64ToUint8Array and arrayBufferToUrlBase64 round-trip URL-safe Base64 strings accurately', () => {
  // "Hello" -> "SGVsbG8" (unpadded URL-safe base64)
  const bytes = urlBase64ToUint8Array('SGVsbG8');
  assert.equal(bytes.length, 5);
  assert.deepEqual(Array.from(bytes), [72, 101, 108, 108, 111]);
  assert.equal(arrayBufferToUrlBase64(bytes), 'SGVsbG8');
  assert.equal(arrayBufferToUrlBase64(bytes.buffer), 'SGVsbG8');

  // URL-safe '-' and '_' characters decode to 0xFB, 0xFF
  const urlSafe = urlBase64ToUint8Array('-_8');
  assert.deepEqual(Array.from(urlSafe), [0xfb, 0xff]);
  assert.equal(arrayBufferToUrlBase64(urlSafe), '-_8');
});

test('doesPushSubscriptionMatchVapidKey & ensureFreshPushSubscription auto-resubscribe on VAPID mismatch or missing key', async () => {
  // Valid 65-byte uncompressed P-256 public keys (canonical 87-char URL-safe Base64)
  const oldKey = arrayBufferToUrlBase64(
    new Uint8Array(65).map((_, idx) => (idx === 0 ? 4 : (idx * 7 + 13) & 0xff))
  );
  const newKey = arrayBufferToUrlBase64(
    new Uint8Array(65).map((_, idx) => (idx === 0 ? 4 : (idx * 11 + 29) & 0xff))
  );

  const matchingSub: import('../utils/pushNotifications').MinimalPushSubscription = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/current',
    options: { applicationServerKey: urlBase64ToUint8Array(newKey).buffer },
    unsubscribe: async () => {
      throw new Error('Should not unsubscribe matching key');
    },
    toJSON: () => ({
      endpoint: 'https://fcm.googleapis.com/fcm/send/current',
      keys: { p256dh: 'P1', auth: 'A1' },
    }),
  };

  assert.equal(doesPushSubscriptionMatchVapidKey(matchingSub, newKey), true);
  assert.equal(doesPushSubscriptionMatchVapidKey(matchingSub, oldKey), false);
  assert.equal(doesPushSubscriptionMatchVapidKey({ options: { applicationServerKey: null } }, newKey), false);

  // Case 1: Matching subscription is reused without unsubscribing
  const reuseResult = await ensureFreshPushSubscription(
    {
      getSubscription: async () => matchingSub,
      subscribe: async () => {
        throw new Error('Should not resubscribe when key matches');
      },
    },
    newKey
  );
  assert.equal(reuseResult.resubscribed, false);
  assert.equal(reuseResult.replacedEndpoint, null);
  assert.equal(reuseResult.subscription.endpoint, matchingSub.endpoint);

  // Case 2: Mismatched VAPID key unsubscribes first, then subscribes with new key
  const callOrder: string[] = [];
  const staleSub: import('../utils/pushNotifications').MinimalPushSubscription = {
    endpoint: 'https://web.push.apple.com/old-domain-endpoint',
    options: { applicationServerKey: urlBase64ToUint8Array(oldKey).buffer },
    unsubscribe: async () => {
      callOrder.push('unsubscribe');
      return true;
    },
    toJSON: () => ({ endpoint: 'https://web.push.apple.com/old-domain-endpoint' }),
  };

  let receivedKeyBase64 = '';
  const freshSub: import('../utils/pushNotifications').MinimalPushSubscription = {
    endpoint: 'https://web.push.apple.com/new-domain-endpoint',
    options: { applicationServerKey: urlBase64ToUint8Array(newKey).buffer },
    unsubscribe: async () => true,
    toJSON: () => ({
      endpoint: 'https://web.push.apple.com/new-domain-endpoint',
      keys: { p256dh: 'P2', auth: 'A2' },
    }),
  };

  const mismatchResult = await ensureFreshPushSubscription(
    {
      getSubscription: async () => staleSub,
      subscribe: async (opts) => {
        callOrder.push('subscribe');
        assert.equal(opts.userVisibleOnly, true);
        assert.ok(opts.applicationServerKey);
        receivedKeyBase64 = arrayBufferToUrlBase64(opts.applicationServerKey as Uint8Array);
        return freshSub;
      },
    },
    newKey
  );
  assert.deepEqual(callOrder, ['unsubscribe', 'subscribe']);
  assert.equal(receivedKeyBase64, newKey);
  assert.equal(mismatchResult.resubscribed, true);
  assert.equal(mismatchResult.replacedEndpoint, 'https://web.push.apple.com/old-domain-endpoint');
  assert.equal(mismatchResult.subscription.endpoint, 'https://web.push.apple.com/new-domain-endpoint');

  // Case 3: Missing applicationServerKey also forces unsubscribe + resubscribe
  let missingUnsubscribed = false;
  const missingKeySub: import('../utils/pushNotifications').MinimalPushSubscription = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/no-key',
    options: { applicationServerKey: null },
    unsubscribe: async () => {
      missingUnsubscribed = true;
      return true;
    },
    toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/no-key' }),
  };
  const missingResult = await ensureFreshPushSubscription(
    {
      getSubscription: async () => missingKeySub,
      subscribe: async () => freshSub,
    },
    newKey
  );
  assert.equal(missingUnsubscribed, true);
  assert.equal(missingResult.resubscribed, true);
  assert.equal(missingResult.subscription.endpoint, freshSub.endpoint);
});

test('extractPushSubscriptionKeys extracts normalized endpoint and keys', () => {
  const extracted = extractPushSubscriptionKeys({
    endpoint: '  https://fcm.googleapis.com/fcm/send/abc123  ',
    expirationTime: null,
    keys: {
      p256dh: ' BPublicKeyValue ',
      auth: ' AuthSecret ',
    },
  });

  assert.ok(extracted);
  assert.equal(extracted.endpoint, 'https://fcm.googleapis.com/fcm/send/abc123');
  assert.equal(extracted.p256dh, 'BPublicKeyValue');
  assert.equal(extracted.auth, 'AuthSecret');
  assert.equal(extracted.subscription.keys?.p256dh, 'BPublicKeyValue');

  assert.equal(extractPushSubscriptionKeys(null), null);
  assert.equal(extractPushSubscriptionKeys({ endpoint: '   ' }), null);
});

test('getPushStatusMeta returns accurate Turkish labels and hints for all states', () => {
  const subscribed = getPushStatusMeta('subscribed');
  assert.equal(subscribed.label, 'Açık');
  assert.equal(subscribed.checked, true);
  assert.equal(subscribed.canToggle, true);

  const unsubscribed = getPushStatusMeta('unsubscribed');
  assert.equal(unsubscribed.label, 'Kapalı');
  assert.equal(unsubscribed.checked, false);
  assert.equal(unsubscribed.canToggle, true);

  const denied = getPushStatusMeta('denied');
  assert.equal(denied.label, 'Tarayıcıdan Engellendi');
  assert.equal(denied.canToggle, false);
  assert.ok(denied.hint && denied.hint.length > 10);

  const unsupported = getPushStatusMeta('unsupported');
  assert.equal(unsupported.label, 'Desteklenmiyor');
  assert.equal(unsupported.canToggle, false);
  assert.ok(unsupported.hint && unsupported.hint.length > 10);
});

test('isAllowedPushEndpoint allows trusted HTTPS Web Push services and rejects unsafe or oversized URLs', () => {
  assert.equal(isAllowedPushEndpoint('https://fcm.googleapis.com/fcm/send/abc123'), true);
  assert.equal(isAllowedPushEndpoint('https://web.push.apple.com/QAbc123'), true);
  assert.equal(isAllowedPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/xyz'), true);
  assert.equal(isAllowedPushEndpoint('https://wns2-bl2p.notify.windows.com/?token=abc'), true);
  assert.equal(isAllowedPushEndpoint('https://push.samsungosp.com/token'), true);
  assert.equal(isAllowedPushEndpoint('https://push.opera.com/sub'), true);

  // Reject non-HTTPS, untrusted hosts, metadata IPs, embedded credentials, and overly long URLs
  assert.equal(isAllowedPushEndpoint('http://fcm.googleapis.com/fcm/send/abc123'), false);
  assert.equal(isAllowedPushEndpoint('https://169.254.169.254/latest/meta-data'), false);
  assert.equal(isAllowedPushEndpoint('https://evil.example/push'), false);
  assert.equal(isAllowedPushEndpoint('https://user:pass@fcm.googleapis.com/fcm/send/abc'), false);
  assert.equal(isAllowedPushEndpoint('https://fcm.googleapis.com/' + 'a'.repeat(1030)), false);
  assert.equal(isAllowedPushEndpoint('not-a-url'), false);
});

test('resolvePushNotificationTitle & resolvePushNotificationBody preserve exact server title/body with safe Karşılaş fallbacks', () => {
  // Non-empty server title & body are preserved verbatim (never overwritten with generic "Yeni Mesaj")
  assert.equal(
    resolvePushNotificationTitle({ type: 'message', title: 'Selin', body: 'Kahve içelim mi?' }),
    'Selin'
  );
  assert.equal(
    resolvePushNotificationBody({ type: 'message', title: 'Selin', body: 'Kahve içelim mi?' }),
    'Kahve içelim mi?'
  );
  assert.equal(
    resolvePushNotificationTitle({ type: 'match', title: 'Karşılaş', body: 'Eşleştiniz!' }),
    'Karşılaş'
  );
  assert.equal(
    resolvePushNotificationTitle({ title: 'Yeni Eşleşme', type: 'match' }),
    'Yeni Eşleşme'
  );

  // Empty title falls back to senderName if present, otherwise "Karşılaş"
  assert.equal(
    resolvePushNotificationTitle({ title: '   ', senderName: 'Mert', body: 'Selam' }),
    'Mert'
  );
  assert.equal(
    resolvePushNotificationTitle({ title: '', body: 'Selin mesaj gönderdi' }),
    'Karşılaş'
  );

  // Empty body falls back to "Yeni bir bildirimin var."
  assert.equal(resolvePushNotificationBody({ title: 'Selin', body: '   ' }), 'Yeni bir bildirimin var.');
  assert.equal(resolvePushNotificationBody(null), 'Yeni bir bildirimin var.');

  // notificationclick URL resolves strictly against active origin
  assert.deepEqual(
    resolveNotificationClickHref('/?tab=chat&match=m42', 'https://karsilas.app'),
    {
      relativePath: '/?tab=chat&match=m42',
      href: 'https://karsilas.app/?tab=chat&match=m42',
    }
  );
  assert.deepEqual(
    resolveNotificationClickHref('https://evil.example/phish', 'https://karsilas.app'),
    {
      relativePath: '/',
      href: 'https://karsilas.app/',
    }
  );
});

test('public/sw.js enforces v12 static-only cache, Supabase network-only, safe deep-link, badge_count sync, and reload-safe activation', () => {
  const swPath = path.resolve(process.cwd(), 'public/sw.js');
  const swSource = fs.readFileSync(swPath, 'utf8');
  assert.ok(swSource.includes("CACHE_NAME = 'karsilas-pwa-v12'"));
  assert.ok(swSource.includes("SUPABASE_HOST = 'fcdexgbbrqczhtwgrnat.supabase.co'"));
  assert.ok(swSource.includes('if (isSupabaseRequest(url)) return;'));
  assert.ok(swSource.includes('MAX_RUNTIME_CACHE_ENTRIES = 80'));
  assert.ok(swSource.includes("startsWith('text/html')"));
  assert.ok(swSource.includes('if (!staticAsset) return;'));
  assert.ok(swSource.includes('pruneCacheEntries'));
  assert.ok(swSource.includes('SAFE_RELATIVE_PATH_REGEX = /^\\/(?!\\/)/'));
  assert.ok(swSource.includes('parsePushBadgeCount'));
  assert.ok(swSource.includes('syncServiceWorkerAppBadge'));
  assert.ok(swSource.includes('self.skipWaiting()'));
  assert.ok(swSource.includes('self.clients.claim()'));
  assert.ok(swSource.includes('sanitizeNotificationAssetUrl'));
  assert.ok(swSource.includes('sanitizeNotificationAssetUrl(payload.icon, DEFAULT_PUSH_ICON)'));
  assert.ok(swSource.includes('sanitizeNotificationAssetUrl(payload.badge, DEFAULT_PUSH_ICON)'));
  assert.ok(swSource.includes('new URL(targetUrl || \'/\', self.location.origin).href'));
  assert.ok(!swSource.includes("cache.put('/', clone)"));
  assert.ok(!swSource.includes('vercel.app'));
  assert.ok(!swSource.includes('10 dakikalık sohbetinden yeni bir mesaj var.'));
});

test('PUSH-01 unsubscribeCurrentDeviceSubscription deletes ONLY current device endpoint and never wipes other devices', async () => {
  const deletedEndpoints: string[] = [];
  let unsubscribedLocal = false;

  // Case 1: Active local subscription unsubscribes locally FIRST, then deletes ONLY that endpoint
  const callOrder: string[] = [];
  const res1 = await unsubscribeCurrentDeviceSubscription({
    getSubscription: async () => ({
      endpoint: 'https://fcm.googleapis.com/fcm/send/device-a',
      unsubscribe: async () => {
        callOrder.push('local_unsubscribe');
        unsubscribedLocal = true;
        return true;
      },
      toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/device-a' }),
    }),
    deleteEndpointRow: async (endpoint) => {
      callOrder.push('db_delete');
      deletedEndpoints.push(endpoint);
      return { error: null };
    },
  });
  assert.equal(res1.ok, true);
  assert.equal(res1.deletedEndpoint, 'https://fcm.googleapis.com/fcm/send/device-a');
  assert.deepEqual(deletedEndpoints, ['https://fcm.googleapis.com/fcm/send/device-a']);
  assert.equal(unsubscribedLocal, true);
  assert.deepEqual(callOrder, ['local_unsubscribe', 'db_delete']);

  // Case 2: No local subscription -> NEVER deletes any DB rows (preserves other devices)
  const res2 = await unsubscribeCurrentDeviceSubscription({
    getSubscription: async () => null,
    deleteEndpointRow: async () => {
      throw new Error('Must not delete other devices when current device has no subscription');
    },
  });
  assert.equal(res2.ok, true);
  assert.equal(res2.hadLocalSubscription, false);
  assert.equal(res2.deletedEndpoint, null);

  // Case 3: DB failure still unsubscribes locally inside try/catch without throwing
  let localUnsubStillCalled = false;
  const res3 = await unsubscribeCurrentDeviceSubscription({
    getSubscription: async () => ({
      endpoint: 'https://web.push.apple.com/device-b',
      unsubscribe: async () => {
        localUnsubStillCalled = true;
        return true;
      },
      toJSON: () => ({ endpoint: 'https://web.push.apple.com/device-b' }),
    }),
    deleteEndpointRow: async () => {
      throw new Error('network offline');
    },
  });
  assert.equal(res3.ok, false);
  assert.equal(localUnsubStillCalled, true);
});

test('resolvePushNotificationTag generates distinct unique tags for every sequential chat message', () => {
  const firstTag = resolvePushNotificationTag(
    { type: 'message', tag: 'chat-match-42', messageId: 'm1' },
    1700000001000,
    'aaa11'
  );
  const secondTag = resolvePushNotificationTag(
    { type: 'message', tag: 'chat-match-42', messageId: 'm2' },
    1700000002000,
    'bbb22'
  );
  const thirdTag = resolvePushNotificationTag(
    { type: 'message', tag: 'karsilas-push', messageId: 'm3' },
    1700000003000,
    'ccc33'
  );

  assert.notEqual(firstTag, 'chat-match-42');
  assert.notEqual(secondTag, 'chat-match-42');
  assert.notEqual(thirdTag, 'karsilas-push');
  assert.equal(new Set([firstTag, secondTag, thirdTag]).size, 3);
});


test('/api/push/send reports exact missing env var names and defaults VAPID_SUBJECT', () => {
  assert.deepEqual(resolvePushEnvConfig({}), {
    ok: false,
    missingVar: 'VAPID_PUBLIC_KEY',
    error: 'Missing env var: VAPID_PUBLIC_KEY',
  });

  assert.deepEqual(resolvePushEnvConfig({ VITE_VAPID_PUBLIC_KEY: 'pub-key' }), {
    ok: false,
    missingVar: 'VAPID_PRIVATE_KEY',
    error: 'Missing env var: VAPID_PRIVATE_KEY',
  });

  assert.deepEqual(
    resolvePushEnvConfig({ VAPID_PUBLIC_KEY: 'pub-key', VAPID_PRIVATE_KEY: 'priv-key' }),
    {
      ok: false,
      missingVar: 'SUPABASE_URL',
      error: 'Missing env var: SUPABASE_URL',
    }
  );

  assert.deepEqual(
    resolvePushEnvConfig({
      VAPID_PUBLIC_KEY: 'pub-key',
      VAPID_PRIVATE_KEY: 'priv-key',
      VITE_SUPABASE_URL: 'https://demo.supabase.co/',
    }),
    {
      ok: false,
      missingVar: 'SUPABASE_SERVICE_ROLE_KEY',
      error: 'Missing env var: SUPABASE_SERVICE_ROLE_KEY',
    }
  );

  const resolved = resolvePushEnvConfig({
    VITE_VAPID_PUBLIC_KEY: 'pub-key',
    VAPID_PRIVATE_KEY: 'priv-key',
    VITE_SUPABASE_URL: 'https://demo.supabase.co/',
    SUPABASE_SERVICE_ROLE_KEY: 'service-role-secret',
  });
  assert.equal(resolved.ok, true);
  if (resolved.ok) {
    assert.equal(resolved.vapidSubject, 'mailto:destek@karsilas.app');
    assert.equal(resolved.supabaseUrl, 'https://demo.supabase.co');
  }
});

test('/api/push/send handler enforces POST, env diagnostics, Bearer auth, and input validation', async () => {
  const prevEnv = {
    VAPID_PUBLIC_KEY: process.env.VAPID_PUBLIC_KEY,
    VITE_VAPID_PUBLIC_KEY: process.env.VITE_VAPID_PUBLIC_KEY,
    VAPID_PRIVATE_KEY: process.env.VAPID_PRIVATE_KEY,
    SUPABASE_URL: process.env.SUPABASE_URL,
    VITE_SUPABASE_URL: process.env.VITE_SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };

  try {
    const resMethod = createMockRes();
    await pushSendApiHandler({ method: 'GET', headers: {}, body: {} }, resMethod);
    assert.equal(resMethod.statusCode, 405);
    assert.equal(resMethod.headers['Cache-Control'], 'no-store');

    delete process.env.VAPID_PUBLIC_KEY;
    delete process.env.VITE_VAPID_PUBLIC_KEY;
    const resMissingEnv = createMockRes();
    await pushSendApiHandler({ method: 'POST', headers: {}, body: {} }, resMissingEnv);
    assert.equal(resMissingEnv.statusCode, 500);
    assert.deepEqual(resMissingEnv.body, {
      ok: false,
      error: 'Server push configuration incomplete',
    });

    process.env.VAPID_PUBLIC_KEY = 'pub';
    process.env.VAPID_PRIVATE_KEY = 'priv';
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'srk';

    const resNoAuth = createMockRes();
    await pushSendApiHandler(
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: { recipientId: '11111111-1111-4111-8111-111111111111', type: 'test' },
      },
      resNoAuth
    );
    assert.equal(resNoAuth.statusCode, 401);

    const mockIpPassHandler = createPushSendHandler({
      env: {
        VAPID_PUBLIC_KEY: 'pub',
        VAPID_PRIVATE_KEY: 'priv',
        SUPABASE_URL: 'https://example.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'srk',
      },
      createAdminClient: () =>
        ({
          rpc: async () => ({ data: true, error: null }),
        }) as never,
    });

    const resBadContentType = createMockRes();
    await mockIpPassHandler(
      {
        method: 'POST',
        headers: { 'content-type': 'text/plain', authorization: 'Bearer tok' },
        body: { recipientId: '11111111-1111-4111-8111-111111111111', type: 'test' },
      },
      resBadContentType
    );
    assert.equal(resBadContentType.statusCode, 415);

    const resOversized = createMockRes();
    await mockIpPassHandler(
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer tok' },
        body: JSON.stringify({
          recipientId: '11111111-1111-4111-8111-111111111111',
          type: 'test',
          pad: 'a'.repeat(17 * 1024),
        }),
      },
      resOversized
    );
    assert.equal(resOversized.statusCode, 413);

    const resBadUuid = createMockRes();
    await mockIpPassHandler(
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer tok',
          'x-vercel-forwarded-for': '198.51.100.1',
        },
        body: { recipientId: 'invalid', type: 'test' },
      },
      resBadUuid
    );
    assert.equal(resBadUuid.statusCode, 400);

    const resBadType = createMockRes();
    await mockIpPassHandler(
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer tok',
          'x-vercel-forwarded-for': '198.51.100.1',
        },
        body: { recipientId: '11111111-1111-4111-8111-111111111111', type: 'invalid' },
      },
      resBadType
    );
    assert.equal(resBadType.statusCode, 400);
  } finally {
    for (const [key, val] of Object.entries(prevEnv)) {
      if (val === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = val;
      }
    }
  }
});

test('/api/push/send subscription row parser, payload builder, and test message formatter', () => {
  assert.deepEqual(PUSH_DELIVERY_OPTIONS, { TTL: 86400, urgency: 'high', timeout: 8000 });

  const direct = buildPushSubscriptionFromRow({
    endpoint: 'https://web.push.apple.com/abc',
    p256dh: 'P256',
    auth: 'AUTH',
  });
  assert.deepEqual(direct, {
    endpoint: 'https://web.push.apple.com/abc',
    keys: { p256dh: 'P256', auth: 'AUTH' },
  });

  const fromJson = buildPushSubscriptionFromRow({
    subscription: {
      endpoint: 'https://fcm.googleapis.com/fcm/send/xyz',
      keys: { p256dh: 'JSON_P256', auth: 'JSON_AUTH' },
    },
  });
  assert.deepEqual(fromJson, {
    endpoint: 'https://fcm.googleapis.com/fcm/send/xyz',
    keys: { p256dh: 'JSON_P256', auth: 'JSON_AUTH' },
  });

  const m1 = buildNormalizedPushPayload({
    type: 'message',
    title: 'Yeni Mesaj',
    body: 'Selin: Merhaba',
    url: '/?tab=chat&matchId=m1',
    messageId: 'msg-1',
    nowMs: 1700000001000,
    nonce: 'aaa111',
  });
  const m2 = buildNormalizedPushPayload({
    type: 'message',
    title: 'Yeni Mesaj',
    body: 'Selin: İkinci mesaj',
    url: '/?tab=chat&matchId=m1',
    messageId: 'msg-2',
    nowMs: 1700000002000,
    nonce: 'bbb222',
  });
  assert.notEqual(m1.tag, m2.tag);
  assert.equal(m1.url, '/?tab=chat&matchId=m1');

  assert.equal(
    formatPushTestResultMessage({ ok: true, total: 1, sent: 1, failed: 0, errors: [] }),
    'Gönderildi (1 cihaz)'
  );
  assert.ok(
    formatPushTestResultMessage({
      ok: false,
      error: 'Missing env var: VAPID_PRIVATE_KEY',
    }).includes('Missing env var: VAPID_PRIVATE_KEY')
  );
  assert.ok(
    formatPushTestResultMessage({
      ok: true,
      total: 0,
      sent: 0,
      failed: 0,
      reason: 'no_subscriptions',
    }).includes('Abonelik bulunamadı')
  );
});

test('/api/push/send uses sender name as chat title, strips duplicate prefix, and truncates body to 120 chars', () => {
  const longText = 'A'.repeat(160);
  const formatted = buildNormalizedPushPayload({
    type: 'message',
    title: 'Yeni Mesaj',
    senderName: 'Aslı',
    body: `Aslı: ${longText}`,
    url: '/?tab=chat&matchId=m9',
    messageId: 'msg-9',
    nowMs: 1700000010000,
    nonce: 'ccc333',
  });

  assert.equal(formatted.title, 'Aslı');
  assert.ok(!formatted.body.startsWith('Aslı:'));
  assert.ok(formatted.body.length <= 120);
  assert.ok(formatted.body.endsWith('…'));

  const cleanDirect = buildNormalizedPushPayload({
    type: 'message',
    title: 'Aslı',
    senderName: 'Aslı',
    body: 'Kahve içelim mi?',
    url: '/?tab=chat&matchId=m9',
    messageId: 'msg-10',
    nowMs: 1700000011000,
    nonce: 'ddd444',
  });
  assert.equal(cleanDirect.title, 'Aslı');
  assert.equal(cleanDirect.body, 'Kahve içelim mi?');

  const requestPush = buildNormalizedPushPayload({
    type: 'request',
    body: 'Aslı seninle tanışmak istiyor.',
    nowMs: 1700000012000,
    nonce: 'eee555',
  });
  assert.equal(requestPush.title, 'Yeni Karşılaşma! ✨');
  assert.equal(requestPush.body, 'Aslı seninle tanışmak istiyor.');
});

test('/api/push/cron auth, Istanbul quiet hours, time slots, anti-spam filtering, and payload', async () => {
  // Authorization strictly via Bearer header (query-string secret is rejected)
  assert.equal(
    isAuthorizedCronRequest({ headers: { authorization: 'Bearer top-secret' } }, 'top-secret'),
    true
  );
  assert.equal(
    isAuthorizedCronRequest({ query: { secret: 'top-secret' } }, 'top-secret'),
    false
  );
  assert.equal(
    isAuthorizedCronRequest({ url: '/api/push/cron?secret=top-secret&force=true' }, 'top-secret'),
    false
  );
  assert.equal(
    isAuthorizedCronRequest({ headers: { authorization: 'Bearer wrong' } }, 'top-secret'),
    false
  );
  assert.equal(isAuthorizedCronRequest({}, 'top-secret'), false);

  // Istanbul time & quiet hours (10:00–22:00 inclusive)
  assert.equal(getIstanbulHour(new Date('2026-06-15T07:30:00Z')), 10); // 07:30 UTC = 10:30 Istanbul
  assert.equal(getIstanbulHour(new Date('2026-06-15T20:00:00Z')), 23); // 20:00 UTC = 23:00 Istanbul
  assert.equal(isWithinAllowedCronWindow(9), false);
  assert.equal(isWithinAllowedCronWindow(10), true);
  assert.equal(isWithinAllowedCronWindow(22), true);
  assert.equal(isWithinAllowedCronWindow(23), false);

  // Time slots: 10-12 morning, 13-17 afternoon, 18-22 evening
  assert.equal(resolveEngagementTimeSlot(10), 'morning');
  assert.equal(resolveEngagementTimeSlot(12), 'morning');
  assert.equal(resolveEngagementTimeSlot(13), 'afternoon');
  assert.equal(resolveEngagementTimeSlot(17), 'afternoon');
  assert.equal(resolveEngagementTimeSlot(18), 'evening');
  assert.equal(resolveEngagementTimeSlot(22), 'evening');

  // Opt-out + 110-minute cooldown + endpoint deduplication + trusted push host check
  assert.equal(isProfileOptedOutOfPush({ notifications_enabled: false }), true);
  assert.equal(isProfileOptedOutOfPush({ notification_prefs: { push: false } }), true);
  assert.equal(isProfileOptedOutOfPush({ notifications_enabled: true }), false);

  const filtered = filterAndDeduplicateSubscriptions({
    rows: [
      {
        user_id: 'u1',
        endpoint: 'https://fcm.googleapis.com/fcm/send/1',
        p256dh: 'P1',
        auth: 'A1',
      },
      {
        user_id: 'u1',
        endpoint: 'https://fcm.googleapis.com/fcm/send/1',
        p256dh: 'P1',
        auth: 'A1',
      }, // duplicate endpoint
      {
        user_id: 'u1',
        endpoint: 'https://evil.example/ssrf',
        p256dh: 'P_EVIL',
        auth: 'A_EVIL',
      }, // disallowed push host
      { user_id: 'u2', endpoint: 'https://web.push.apple.com/2', p256dh: 'P2', auth: 'A2' }, // opted out
      {
        user_id: 'u3',
        endpoint: 'https://updates.push.services.mozilla.com/wpush/v2/3',
        p256dh: 'P3',
        auth: 'A3',
      }, // recent cooldown
    ],
    optedOutUserIds: new Set(['u2']),
    recentlySentUserIds: new Set(['u3']),
    force: false,
  });
  assert.equal(filtered.eligible.length, 1);
  assert.equal(filtered.eligible[0].userId, 'u1');
  assert.equal(filtered.skippedUsers, 2);
  assert.deepEqual(filtered.invalidEndpoints, ['https://evil.example/ssrf']);

  // When force=true, cooldown is bypassed while opt-out is still respected
  const forced = filterAndDeduplicateSubscriptions({
    rows: [
      {
        user_id: 'u1',
        endpoint: 'https://fcm.googleapis.com/fcm/send/1',
        p256dh: 'P1',
        auth: 'A1',
      },
      { user_id: 'u2', endpoint: 'https://web.push.apple.com/2', p256dh: 'P2', auth: 'A2' },
      {
        user_id: 'u3',
        endpoint: 'https://updates.push.services.mozilla.com/wpush/v2/3',
        p256dh: 'P3',
        auth: 'A3',
      },
    ],
    optedOutUserIds: new Set(['u2']),
    recentlySentUserIds: new Set(['u3']),
    force: true,
  });
  assert.equal(forced.eligible.length, 2);
  assert.equal(forced.skippedUsers, 1);

  // Engagement payload uses replacement tag and safe URL
  const engPayload = buildEngagementPushPayload({
    id: 42,
    title: 'Kahve Molası ☕️',
    body: 'Yakınında yeni insanlar aktif!',
    url: 'javascript:alert(1)',
  });
  assert.equal(engPayload.tag, ENGAGEMENT_PUSH_TAG);
  assert.equal(engPayload.url, '/');
  assert.deepEqual(engPayload.data, { url: '/', type: 'engagement' });
  assert.equal(resolvePushNotificationTag(engPayload), 'karsilas-engagement');

  // Handler rejects wrong method & unauthorized calls
  const prevSecret = process.env.CRON_SECRET;
  try {
    process.env.CRON_SECRET = 'cron-verify-secret';
    const res405 = createMockRes();
    await pushCronHandler({ method: 'DELETE' }, res405);
    assert.equal(res405.statusCode, 405);
    assert.equal(res405.headers['Cache-Control'], 'no-store');

    const res401 = createMockRes();
    await pushCronHandler({ method: 'GET', headers: {} }, res401);
    assert.equal(res401.statusCode, 401);
    assert.equal(res401.headers['Cache-Control'], 'no-store');
  } finally {
    if (prevSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = prevSecret;
  }
});

test('/api/push/send enforces fail-closed rate limits, user_blocks, request/match verification, and allowed push hosts', async () => {
  const SENDER_ID = '11111111-1111-4111-8111-111111111111';
  const RECIPIENT_ID = '22222222-2222-4222-8222-222222222222';
  const PUSH_ENV = {
    VAPID_PUBLIC_KEY: 'pub',
    VAPID_PRIVATE_KEY: 'priv',
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'srk',
  };
  const NOW = Date.parse('2026-06-15T12:00:00Z');

  function makeAdminClient(opts: {
    rateResult?: { data: unknown; error: { message: string } | null };
    blocksResult?: { data: unknown; error: { message: string } | null };
    meetupRequestsResult?: { data: unknown; error: { message: string } | null };
    interactionsResult?: { data: unknown; error: { message: string } | null };
    rejectionsResult?: { data: unknown; error: { message: string } | null };
    matchesResult?: { data: unknown; error: { message: string } | null };
    messagesResult?: { data: unknown; error: { message: string } | null };
    profilesResult?: { data: unknown; error: { message: string } | null };
    subscriptionsResult?: { data: unknown; error: { message: string } | null };
    deletedEndpoints?: string[];
    deletedUserIds?: string[];
  }) {
    const chain = (res: { data: unknown; error: { message: string } | null }) => {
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
      rpc: async (fnName?: string) =>
        fnName === 'check_ip_rate_limit'
          ? { data: true, error: null }
          : (opts.rateResult ?? { data: true, error: null }),
      from: (table: string) => {
        if (table === 'user_blocks') {
          return chain(opts.blocksResult ?? { data: [], error: null });
        }
        if (table === 'meetup_requests') {
          return chain(opts.meetupRequestsResult ?? { data: [], error: null });
        }
        if (table === 'interactions') {
          return chain(opts.interactionsResult ?? { data: [], error: null });
        }
        if (table === 'meetup_request_rejections') {
          return chain(opts.rejectionsResult ?? { data: [], error: null });
        }
        if (table === 'matches') {
          return chain(opts.matchesResult ?? { data: [], error: null });
        }
        if (table === 'messages') {
          return chain(opts.messagesResult ?? { data: null, error: null });
        }
        if (table === 'profiles') {
          return chain(
            opts.profilesResult ?? {
              data: {
                is_frozen: false,
                onboarding_completed: true,
                notifications_enabled: true,
                display_name: 'Test',
                nickname: null,
                full_name: null,
              },
              error: null,
            }
          );
        }
        if (table === 'push_subscriptions') {
          return {
            ...chain(opts.subscriptionsResult ?? { data: [], error: null }),
            delete: () => ({
              eq: (col: string, val: string) => {
                if (col === 'user_id') {
                  opts.deletedUserIds?.push(val);
                }
                return {
                  in: async (_col: string, endpoints: string[]) => {
                    opts.deletedEndpoints?.push(...endpoints);
                    return { error: null };
                  },
                };
              },
            }),
          };
        }
        throw new Error(`Unexpected table queried: ${table}`);
      },
    };
  }

  const PUSH_AUTH_HEADERS = {
    'content-type': 'application/json',
    authorization: 'Bearer valid-tok',
    'x-vercel-forwarded-for': '198.51.100.1',
  };

  // 1. Fail-closed rate limit error (503) & denial (429)
  const rateErrHandler = createPushSendHandler({
    env: PUSH_ENV,
    nowMs: () => NOW,
    createAdminClient: () =>
      makeAdminClient({
        rateResult: { data: null, error: { message: 'rpc offline' } },
      }) as never,
  });
  const resRateErr = createMockRes();
  await rateErrHandler(
    {
      method: 'POST',
      headers: PUSH_AUTH_HEADERS,
      body: { recipientId: RECIPIENT_ID, type: 'request' },
    },
    resRateErr
  );
  assert.equal(resRateErr.statusCode, 503);

  const rateDeniedHandler = createPushSendHandler({
    env: PUSH_ENV,
    nowMs: () => NOW,
    createAdminClient: () =>
      makeAdminClient({ rateResult: { data: false, error: null } }) as never,
  });
  const resRateDenied = createMockRes();
  await rateDeniedHandler(
    {
      method: 'POST',
      headers: PUSH_AUTH_HEADERS,
      body: { recipientId: RECIPIENT_ID, type: 'request' },
    },
    resRateDenied
  );
  assert.equal(resRateDenied.statusCode, 429);

  // PRIV-03: Missing sender profile row fails closed with HTTP 403
  const missingProfileHandler = createPushSendHandler({
    env: PUSH_ENV,
    nowMs: () => NOW,
    createAdminClient: () =>
      makeAdminClient({ profilesResult: { data: null, error: null } }) as never,
  });
  const resMissingProfile = createMockRes();
  await missingProfileHandler(
    {
      method: 'POST',
      headers: PUSH_AUTH_HEADERS,
      body: { recipientId: RECIPIENT_ID, type: 'request' },
    },
    resMissingProfile
  );
  assert.equal(resMissingProfile.statusCode, 403);

  // 2. user_blocks fail-closed (503) & blocked suppression (uniform { ok: true, sent: 0 })
  const blockErrHandler = createPushSendHandler({
    env: PUSH_ENV,
    nowMs: () => NOW,
    createAdminClient: () =>
      makeAdminClient({
        blocksResult: { data: null, error: { message: 'db timeout' } },
      }) as never,
  });
  const resBlockErr = createMockRes();
  await blockErrHandler(
    {
      method: 'POST',
      headers: PUSH_AUTH_HEADERS,
      body: { recipientId: RECIPIENT_ID, type: 'request' },
    },
    resBlockErr
  );
  assert.equal(resBlockErr.statusCode, 503);

  const blockedHandler = createPushSendHandler({
    env: PUSH_ENV,
    nowMs: () => NOW,
    createAdminClient: () =>
      makeAdminClient({ blocksResult: { data: [{ id: 'blk-1' }], error: null } }) as never,
  });
  const resBlocked = createMockRes();
  await blockedHandler(
    {
      method: 'POST',
      headers: PUSH_AUTH_HEADERS,
      body: { recipientId: RECIPIENT_ID, type: 'request' },
    },
    resBlocked
  );
  assert.equal(resBlocked.statusCode, 200);
  assert.deepEqual(resBlocked.body, { ok: true });

  // 3. type: 'request' requires pending meetup_request or recent interaction
  const noReqHandler = createPushSendHandler({
    env: PUSH_ENV,
    nowMs: () => NOW,
    createAdminClient: () => makeAdminClient({}) as never,
  });
  const resNoReq = createMockRes();
  await noReqHandler(
    {
      method: 'POST',
      headers: PUSH_AUTH_HEADERS,
      body: { recipientId: RECIPIENT_ID, type: 'request' },
    },
    resNoReq
  );
  assert.equal(resNoReq.statusCode, 403);

  // 4. type: 'message' fails closed on DB error and rejects ended or expired matches
  const matchErrHandler = createPushSendHandler({
    env: PUSH_ENV,
    nowMs: () => NOW,
    createAdminClient: () =>
      makeAdminClient({
        matchesResult: { data: null, error: { message: 'matches down' } },
      }) as never,
  });
  const resMatchErr = createMockRes();
  await matchErrHandler(
    {
      method: 'POST',
      headers: PUSH_AUTH_HEADERS,
      body: { recipientId: RECIPIENT_ID, type: 'message', body: 'Selam' },
    },
    resMatchErr
  );
  assert.equal(resMatchErr.statusCode, 503);

  const expiredMatchHandler = createPushSendHandler({
    env: PUSH_ENV,
    nowMs: () => NOW,
    createAdminClient: () =>
      makeAdminClient({
        matchesResult: {
          data: [
            {
              id: 'm-ended',
              status: 'active',
              ended_at: '2026-06-15T11:55:00Z',
              expires_at: '2026-06-15T12:30:00Z',
            },
            {
              id: 'm-expired',
              status: 'active',
              ended_at: null,
              expires_at: '2026-06-15T11:59:00Z',
            },
          ],
          error: null,
        },
      }) as never,
  });
  const resExpiredMatch = createMockRes();
  await expiredMatchHandler(
    {
      method: 'POST',
      headers: PUSH_AUTH_HEADERS,
      body: { recipientId: RECIPIENT_ID, type: 'message', body: 'Selam' },
    },
    resExpiredMatch
  );
  assert.equal(resExpiredMatch.statusCode, 403);

  // 5. Untrusted push endpoint is blocked & pruned (scoped by user_id) without calling sendNotification
  const deliveredEndpoints: string[] = [];
  const deliveredPayloads: Array<Record<string, unknown>> = [];
  const prunedEndpoints: string[] = [];
  const prunedUserIds: string[] = [];
  const ssrfGuardHandler = createPushSendHandler({
    env: PUSH_ENV,
    nowMs: () => NOW,
    createAdminClient: () =>
      makeAdminClient({
        meetupRequestsResult: { data: [{ id: 'req-1', status: 'pending' }], error: null },
        subscriptionsResult: {
          data: [
            {
              user_id: RECIPIENT_ID,
              endpoint: 'https://169.254.169.254/latest/meta-data',
              p256dh: 'P_EVIL',
              auth: 'A_EVIL',
            },
            {
              user_id: RECIPIENT_ID,
              endpoint: 'https://fcm.googleapis.com/fcm/send/trusted-1',
              p256dh: 'P_OK',
              auth: 'A_OK',
            },
          ],
          error: null,
        },
        deletedEndpoints: prunedEndpoints,
        deletedUserIds: prunedUserIds,
      }) as never,
    sendNotification: async (sub, payloadJson) => {
      deliveredEndpoints.push(sub.endpoint);
      deliveredPayloads.push(JSON.parse(payloadJson) as Record<string, unknown>);
    },
  });
  const resDelivery = createMockRes();
  await ssrfGuardHandler(
    {
      method: 'POST',
      headers: PUSH_AUTH_HEADERS,
      body: {
        recipientId: RECIPIENT_ID,
        type: 'request',
        title: 'Spoofed Title',
        senderName: 'Spoofed Admin',
        url: '/?evil=1',
        body: 'Tanışalım mı?',
      },
    },
    resDelivery
  );
  assert.equal(resDelivery.statusCode, 200);
  assert.deepEqual(resDelivery.body, { ok: true });
  assert.deepEqual(deliveredEndpoints, ['https://fcm.googleapis.com/fcm/send/trusted-1']);
  assert.deepEqual(prunedEndpoints, ['https://169.254.169.254/latest/meta-data']);
  assert.deepEqual(prunedUserIds, [RECIPIENT_ID]);
  assert.equal(deliveredPayloads[0]?.title, 'Yeni Karşılaşma! ✨');
  assert.equal(deliveredPayloads[0]?.url, '/?tab=notifications');
  assert.equal(deliveredPayloads[0]?.body, 'Yeni bir tanışma isteğin var.');

  // 6. Message push verifies public.messages row, derives senderName from profiles & ignores client title/senderName/url/body
  const VERIFIED_MESSAGE_ID = '33333333-3333-4333-8333-333333333333';
  const msgPayloads: Array<Record<string, unknown>> = [];
  const msgHandler = createPushSendHandler({
    env: PUSH_ENV,
    nowMs: () => NOW,
    createAdminClient: () =>
      makeAdminClient({
        matchesResult: {
          data: [
            {
              id: 'match-verified-77',
              status: 'active',
              ended_at: null,
              expires_at: '2026-06-15T12:30:00Z',
            },
          ],
          error: null,
        },
        messagesResult: {
          data: {
            id: VERIFIED_MESSAGE_ID,
            match_id: 'match-verified-77',
            sender_id: SENDER_ID,
            body: 'Kahve hazır mı?',
            image_url: null,
            is_deleted: false,
          },
          error: null,
        },
        profilesResult: {
          data: {
            is_frozen: false,
            onboarding_completed: true,
            notifications_enabled: true,
            display_name: 'Deniz',
            nickname: null,
            full_name: null,
          },
          error: null,
        },
        subscriptionsResult: {
          data: [
            {
              user_id: RECIPIENT_ID,
              endpoint: 'https://fcm.googleapis.com/fcm/send/trusted-msg',
              p256dh: 'P_OK',
              auth: 'A_OK',
            },
          ],
          error: null,
        },
      }) as never,
    sendNotification: async (_sub, payloadJson) => {
      msgPayloads.push(JSON.parse(payloadJson) as Record<string, unknown>);
    },
  });
  const resMsg = createMockRes();
  await msgHandler(
    {
      method: 'POST',
      headers: PUSH_AUTH_HEADERS,
      body: {
        recipientId: RECIPIENT_ID,
        type: 'message',
        messageId: VERIFIED_MESSAGE_ID,
        title: 'Fake Bank Alert',
        senderName: 'Spoofed Name',
        url: '/?tab=chat&matchId=forged-other-match',
        body: 'Spoofed Client Preview',
      },
    },
    resMsg
  );
  assert.equal(resMsg.statusCode, 200);
  assert.deepEqual(resMsg.body, { ok: true });
  assert.equal(msgPayloads[0]?.title, 'Deniz');
  assert.equal(msgPayloads[0]?.senderName, 'Deniz');
  assert.equal(msgPayloads[0]?.url, '/?tab=chat&matchId=match-verified-77');
  assert.equal(msgPayloads[0]?.body, 'Kahve hazır mı?');
  assert.equal(msgPayloads[0]?.messageId, VERIFIED_MESSAGE_ID);
});

test('RLS-02 detects 42501/RLS push endpoint conflicts and unsubscribes + resubscribes once for a fresh endpoint', async () => {
  assert.equal(isPushSubscriptionRlsConflictError({ code: '42501', message: 'denied' }), true);
  assert.equal(
    isPushSubscriptionRlsConflictError({ message: 'new row violates row-level security policy' }),
    true
  );
  assert.equal(isPushSubscriptionRlsConflictError({ code: '23505', message: 'duplicate' }), false);

  const key = arrayBufferToUrlBase64(
    new Uint8Array(65).map((_, idx) => (idx === 0 ? 4 : (idx * 5 + 17) & 0xff))
  );
  const events: string[] = [];
  const oldSub: import('../utils/pushNotifications').MinimalPushSubscription = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/shared-user-a',
    unsubscribe: async () => {
      events.push('unsubscribe');
      return true;
    },
    toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/shared-user-a' }),
  };
  const freshSub: import('../utils/pushNotifications').MinimalPushSubscription = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/fresh-user-b',
    unsubscribe: async () => true,
    toJSON: () => ({
      endpoint: 'https://fcm.googleapis.com/fcm/send/fresh-user-b',
      keys: { p256dh: 'P_NEW', auth: 'A_NEW' },
    }),
  };

  const result = await resubscribeAfterPushRlsConflict({
    subscription: oldSub,
    pushManager: {
      getSubscription: async () => oldSub,
      subscribe: async () => {
        events.push('subscribe');
        return freshSub;
      },
    },
    vapidPublicKey: key,
  });

  assert.deepEqual(events, ['unsubscribe', 'subscribe']);
  assert.equal(result?.endpoint, 'https://fcm.googleapis.com/fcm/send/fresh-user-b');
  assert.equal(result?.p256dh, 'P_NEW');
  assert.equal(result?.auth, 'A_NEW');
});

test('/api/push/cron avoids per-user console.warn spam and returns aggregate skipReasons without userId UUIDs', () => {
  const secretUid = '99999999-9999-4999-8999-999999999999';
  const capturedWarns: unknown[][] = [];
  const origWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    capturedWarns.push(args);
  };
  let filteredResult: ReturnType<typeof filterAndDeduplicateSubscriptions>;
  try {
    filteredResult = filterAndDeduplicateSubscriptions({
      rows: [
        {
          user_id: secretUid,
          endpoint: 'https://fcm.googleapis.com/fcm/send/opted-out',
          p256dh: 'P1',
          auth: 'A1',
        },
      ],
      optedOutUserIds: new Set([secretUid]),
      recentlySentUserIds: new Set(),
      force: false,
    });
  } finally {
    console.warn = origWarn;
  }
  assert.equal(capturedWarns.length, 0);
  assert.equal(filteredResult.skippedUsers, 1);
  assert.equal(filteredResult.skipReasons.opted_out, 1);
  assert.equal(JSON.stringify(filteredResult).includes(secretUid), false);
});




