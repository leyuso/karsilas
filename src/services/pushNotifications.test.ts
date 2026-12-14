import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractPushSubscriptionKeys,
  formatPushTestResultMessage,
  getPushStatusMeta,
  urlBase64ToUint8Array,
} from '../utils/pushNotifications';
import {
  resolvePushNotificationTag,
  resolvePushNotificationTitle,
} from '../utils/pushPayload';
import sendNotificationsHandler from '../../api/send-notifications.js';
import sendPushHandler, {
  WEB_PUSH_DELIVERY_OPTIONS,
  buildServerPushPayload,
} from '../../api/send-push.js';
import pushSendApiHandler, {
  PUSH_DELIVERY_OPTIONS,
  buildNormalizedPushPayload,
  buildPushSubscriptionFromRow,
  resolvePushEnvConfig,
} from '../../api/push/send';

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

test('urlBase64ToUint8Array converts URL-safe Base64 strings accurately', () => {
  // "Hello" -> "SGVsbG8" (unpadded URL-safe base64)
  const bytes = urlBase64ToUint8Array('SGVsbG8');
  assert.equal(bytes.length, 5);
  assert.deepEqual(Array.from(bytes), [72, 101, 108, 108, 111]);

  // URL-safe '-' and '_' characters decode to 0xFB, 0xFF
  const urlSafe = urlBase64ToUint8Array('-_8');
  assert.deepEqual(Array.from(urlSafe), [0xfb, 0xff]);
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

test('send-notifications API rejects unauthorized requests and unsupported HTTP methods', async () => {
  const prevSecret = process.env.CRON_SECRET;

  try {
    // 405 on unsupported method
    const resMethod = createMockRes();
    await sendNotificationsHandler({ method: 'DELETE', headers: {}, query: {} }, resMethod);
    assert.equal(resMethod.statusCode, 405);

    // 401 when CRON_SECRET is unset
    delete process.env.CRON_SECRET;
    const resNoSecret = createMockRes();
    await sendNotificationsHandler(
      { method: 'GET', headers: { authorization: 'Bearer anything' }, query: {} },
      resNoSecret
    );
    assert.equal(resNoSecret.statusCode, 401);

    // 401 when header is missing or mismatched
    process.env.CRON_SECRET = 'test-cron-secret-value';
    const resMissingHeader = createMockRes();
    await sendNotificationsHandler({ method: 'GET', headers: {}, query: {} }, resMissingHeader);
    assert.equal(resMissingHeader.statusCode, 401);

    const resWrongHeader = createMockRes();
    await sendNotificationsHandler(
      { method: 'GET', headers: { authorization: 'Bearer wrong-secret' }, query: {} },
      resWrongHeader
    );
    assert.equal(resWrongHeader.statusCode, 401);
  } finally {
    if (prevSecret === undefined) {
      delete process.env.CRON_SECRET;
    } else {
      process.env.CRON_SECRET = prevSecret;
    }
  }
});

test('resolvePushNotificationTitle avoids duplicate Karşılaş title and uses Turkish action titles', () => {
  assert.equal(
    resolvePushNotificationTitle({ type: 'message', title: 'Karşılaş', body: 'Selam' }),
    'Yeni Mesaj'
  );
  assert.equal(
    resolvePushNotificationTitle({ type: 'match', title: 'Karşılaş', body: 'Eşleştiniz!' }),
    'Yeni Eşleşme'
  );
  assert.equal(
    resolvePushNotificationTitle({
      type: 'meetup_request',
      title: 'Karşılaş',
      body: 'Selin seninle tanışmak istedi.',
    }),
    'Yeni Tanışma İsteği'
  );
  assert.equal(
    resolvePushNotificationTitle({ title: 'Karşılaş', body: 'Radarı aç!' }),
    'Yeni Bildirim'
  );
  assert.equal(
    resolvePushNotificationTitle({ title: '', body: 'Selin mesaj gönderdi' }),
    'Yeni Mesaj'
  );
  assert.equal(
    resolvePushNotificationTitle({ title: 'Yeni Eşleşme', type: 'match' }),
    'Yeni Eşleşme'
  );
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

test('send-push API enforces POST, Bearer auth, and UUID/type input validation', async () => {
  const resMethod = createMockRes();
  await sendPushHandler({ method: 'GET', headers: {}, body: {} }, resMethod);
  assert.equal(resMethod.statusCode, 405);

  const resNoAuth = createMockRes();
  await sendPushHandler(
    {
      method: 'POST',
      headers: {},
      body: { recipientId: '11111111-1111-4111-8111-111111111111', type: 'message' },
    },
    resNoAuth
  );
  assert.equal(resNoAuth.statusCode, 401);

  const resInvalidUuid = createMockRes();
  await sendPushHandler(
    {
      method: 'POST',
      headers: { authorization: 'Bearer test-token' },
      body: { recipientId: 'not-a-uuid', type: 'message' },
    },
    resInvalidUuid
  );
  assert.equal(resInvalidUuid.statusCode, 400);

  const resInvalidType = createMockRes();
  await sendPushHandler(
    {
      method: 'POST',
      headers: { authorization: 'Bearer test-token' },
      body: { recipientId: '11111111-1111-4111-8111-111111111111', type: 'unknown' },
    },
    resInvalidType
  );
  assert.equal(resInvalidType.statusCode, 400);
});

test('WEB_PUSH_DELIVERY_OPTIONS specifies high urgency and 24-hour TTL wake-up headers', () => {
  assert.deepEqual(WEB_PUSH_DELIVERY_OPTIONS, {
    TTL: 86400,
    urgency: 'high',
    headers: {
      Urgency: 'high',
      TTL: '86400',
    },
  });
});

test('buildServerPushPayload creates exact Turkish titles, bodies, and unique per-message tags', () => {
  const reqPayload = buildServerPushPayload({
    type: 'request',
    senderName: 'Selin',
    nowMs: 1700000000000,
    nonce: 'a1b2c3',
  });
  assert.equal(reqPayload.title, 'Yeni Tanışma İsteği');
  assert.equal(reqPayload.body, 'Selin seninle tanışmak istedi.');
  assert.equal(reqPayload.url, '/?tab=notifications');

  const matchPayload = buildServerPushPayload({
    type: 'match',
    senderName: 'Mert',
    matchId: 'match-99',
    nowMs: 1700000000000,
    nonce: 'd4e5f6',
  });
  assert.equal(matchPayload.title, 'Yeni Eşleşme');
  assert.equal(matchPayload.body, 'Mert ile eşleştin! 30 dakikalık sohbet başladı.');
  assert.equal(matchPayload.url, '/?tab=chat&match=match-99');

  const msg1 = buildServerPushPayload({
    type: 'message',
    senderName: 'Selin',
    messagePreview: 'Selam, neredesin?',
    messageId: 'm1',
    matchId: 'match-99',
    nowMs: 1700000001000,
    nonce: '111111',
  });
  const msg2 = buildServerPushPayload({
    type: 'message',
    senderName: 'Selin',
    messagePreview: 'İkinci mesaj da geliyor!',
    messageId: 'm2',
    matchId: 'match-99',
    nowMs: 1700000002000,
    nonce: '222222',
  });
  const msgFallback = buildServerPushPayload({
    type: 'message',
    senderName: 'Selin',
    messagePreview: '   ',
    messageId: 'm3',
    nowMs: 1700000003000,
    nonce: '333333',
  });

  assert.equal(msg1.title, 'Yeni Mesaj');
  assert.equal(msg1.body, 'Selin: Selam, neredesin?');
  assert.equal(msg2.title, 'Yeni Mesaj');
  assert.equal(msg2.body, 'Selin: İkinci mesaj da geliyor!');
  assert.equal(msgFallback.title, 'Yeni Mesaj');
  assert.equal(msgFallback.body, '30 dakikalık sohbetinden yeni bir mesaj var.');
  assert.equal(new Set([msg1.tag, msg2.tag, msgFallback.tag]).size, 3);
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

    delete process.env.VAPID_PUBLIC_KEY;
    delete process.env.VITE_VAPID_PUBLIC_KEY;
    const resMissingEnv = createMockRes();
    await pushSendApiHandler({ method: 'POST', headers: {}, body: {} }, resMissingEnv);
    assert.equal(resMissingEnv.statusCode, 500);
    assert.deepEqual(resMissingEnv.body, { ok: false, error: 'Missing env var: VAPID_PUBLIC_KEY' });

    process.env.VAPID_PUBLIC_KEY = 'pub';
    process.env.VAPID_PRIVATE_KEY = 'priv';
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'srk';

    const resNoAuth = createMockRes();
    await pushSendApiHandler(
      {
        method: 'POST',
        headers: {},
        body: { recipientId: '11111111-1111-4111-8111-111111111111', type: 'test' },
      },
      resNoAuth
    );
    assert.equal(resNoAuth.statusCode, 401);

    const resBadUuid = createMockRes();
    await pushSendApiHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer tok' },
        body: { recipientId: 'invalid', type: 'test' },
      },
      resBadUuid
    );
    assert.equal(resBadUuid.statusCode, 400);

    const resBadType = createMockRes();
    await pushSendApiHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer tok' },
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
  assert.deepEqual(PUSH_DELIVERY_OPTIONS, { TTL: 86400, urgency: 'high' });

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


