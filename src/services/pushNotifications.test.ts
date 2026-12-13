import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractPushSubscriptionKeys,
  getPushStatusMeta,
  urlBase64ToUint8Array,
} from '../utils/pushNotifications';
import sendNotificationsHandler from '../../api/send-notifications.js';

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
