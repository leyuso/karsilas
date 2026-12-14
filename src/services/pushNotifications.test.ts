import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractPushSubscriptionKeys,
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

