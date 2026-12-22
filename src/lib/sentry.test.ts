import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  SENTRY_PRIVACY_CONFIG,
  sanitizeSentryEvent,
  scrubSensitiveText,
} from './sentry';

describe('sentry privacy hardening', () => {
  it('enforces sendDefaultPii: false and 0 replay sample rates', () => {
    assert.equal(SENTRY_PRIVACY_CONFIG.sendDefaultPii, false);
    assert.equal(SENTRY_PRIVACY_CONFIG.replaysSessionSampleRate, 0);
    assert.equal(SENTRY_PRIVACY_CONFIG.replaysOnErrorSampleRate, 0);
  });

  it('scrubs emails, phone numbers, 11-digit T.C. IDs, and GPS coords without breaking timestamps or UUIDs', () => {
    const cleaned = scrubSensitiveText(
      'Failed for user ali.yilmaz@example.com phone +90 532 123 45 67 / 05321234567 / +1 (555) 234-5678 tc 12345678901 tc2 51234567890 at 38.43621, 27.14284 ts 1700000000000 id 550e8400-e29b-41d4-a716-446655440000'
    );
    assert.ok(!cleaned.includes('ali.yilmaz@example.com'));
    assert.ok(!cleaned.includes('+90 532 123 45 67'));
    assert.ok(!cleaned.includes('05321234567'));
    assert.ok(!cleaned.includes('(555) 234-5678'));
    assert.ok(!cleaned.includes('12345678901'));
    assert.ok(!cleaned.includes('51234567890'));
    assert.ok(!cleaned.includes('38.43621'));
    assert.ok(!cleaned.includes('27.14284'));
    assert.ok(cleaned.includes('[REDACTED_EMAIL]'));
    assert.ok(cleaned.includes('[REDACTED_PHONE]'));
    assert.ok(cleaned.includes('[REDACTED_TC_ID]'));
    assert.ok(cleaned.includes('[REDACTED_COORDS]'));
    // Preserves 13-digit epoch timestamp and UUID
    assert.ok(cleaned.includes('1700000000000'));
    assert.ok(cleaned.includes('550e8400-e29b-41d4-a716-446655440000'));
  });

  it('strips cookies, Authorization headers, user PII, and body/message/lat/lng from extra and breadcrumbs in beforeSend', () => {
    const rawEvent = {
      message: 'Send failed for demo@karsilas.app tc 12345678901 near 41.00821, 28.97843',
      user: {
        id: 'u-123',
        email: 'demo@karsilas.app',
        ip_address: '10.0.0.1',
        username: 'demo',
      },
      extra: {
        lat: 41.00821,
        lng: 28.97843,
        p_lat: 41.00821,
        p_lng: 28.97843,
        latitude: 41.00821,
        longitude: 28.97843,
        body: 'Merhaba saat 8de buluşalım mı?',
        nested: {
          message: 'Gizli mesaj içeriği',
          safeFlag: true,
        },
      },
      breadcrumbs: [
        {
          category: 'fetch',
          message: 'POST /messages with secret chat text',
          data: {
            body: 'Selam numaram 0532 111 22 33',
            message: 'Özel sohbet mesajı',
            lat: 36.8121,
            lng: 34.6415,
            Authorization: 'Bearer secret-breadcrumb-token',
            status_code: 200,
          },
        },
      ],
      request: {
        url: 'https://karsilas.app/?email=test@example.com',
        cookies: { sb_session: 'secret-cookie-value' },
        headers: {
          Authorization: 'Bearer secret-token',
          authorization: 'Bearer lower-secret-token',
          Cookie: 'session=abc',
          'Content-Type': 'application/json',
        },
      },
    };

    const sanitized = sanitizeSentryEvent(rawEvent);
    assert.ok(
      typeof sanitized.message === 'string' &&
        !sanitized.message.includes('demo@karsilas.app') &&
        !sanitized.message.includes('12345678901') &&
        !sanitized.message.includes('41.00821')
    );

    assert.equal((sanitized.user as Record<string, unknown>).email, undefined);
    assert.equal((sanitized.user as Record<string, unknown>).ip_address, undefined);
    assert.equal((sanitized.user as Record<string, unknown>).username, undefined);
    assert.equal((sanitized.user as Record<string, unknown>).id, 'u-123');

    const extra = sanitized.extra as Record<string, unknown>;
    assert.equal(extra.lat, '[REDACTED_LOCATION]');
    assert.equal(extra.lng, '[REDACTED_LOCATION]');
    assert.equal(extra.p_lat, '[REDACTED_LOCATION]');
    assert.equal(extra.p_lng, '[REDACTED_LOCATION]');
    assert.equal(extra.latitude, '[REDACTED_LOCATION]');
    assert.equal(extra.longitude, '[REDACTED_LOCATION]');
    assert.equal(extra.body, '[REDACTED_CONTENT]');
    assert.equal((extra.nested as Record<string, unknown>).message, '[REDACTED_CONTENT]');
    assert.equal((extra.nested as Record<string, unknown>).safeFlag, true);

    const crumb = (sanitized.breadcrumbs as Array<Record<string, unknown>>)[0];
    assert.equal(crumb.message, '[REDACTED_CONTENT]');
    const crumbData = crumb.data as Record<string, unknown>;
    assert.equal(crumbData.body, '[REDACTED_CONTENT]');
    assert.equal(crumbData.message, '[REDACTED_CONTENT]');
    assert.equal(crumbData.lat, '[REDACTED_LOCATION]');
    assert.equal(crumbData.lng, '[REDACTED_LOCATION]');
    assert.equal(crumbData.Authorization, undefined);
    assert.equal(crumbData.status_code, 200);

    const request = sanitized.request as Record<string, unknown>;
    assert.equal(request.cookies, undefined);
    const headers = request.headers as Record<string, unknown>;
    assert.equal(headers.Authorization, undefined);
    assert.equal(headers.authorization, undefined);
    assert.equal(headers.Cookie, undefined);
    assert.equal(headers['Content-Type'], 'application/json');
  });
});
