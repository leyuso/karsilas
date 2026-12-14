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

  it('scrubs emails and GPS coordinate pairs from arbitrary strings', () => {
    const cleaned = scrubSensitiveText(
      'Failed for user ali.yilmaz@example.com at 38.43621, 27.14284 in chat'
    );
    assert.ok(!cleaned.includes('ali.yilmaz@example.com'));
    assert.ok(!cleaned.includes('38.43621'));
    assert.ok(!cleaned.includes('27.14284'));
    assert.ok(cleaned.includes('[REDACTED_EMAIL]'));
    assert.ok(cleaned.includes('[REDACTED_COORDS]'));
  });

  it('strips user email, GPS fields, and chat message bodies in beforeSend', () => {
    const rawEvent = {
      message: 'Send failed for demo@karsilas.app near 41.00821, 28.97843',
      user: {
        id: 'u-123',
        email: 'demo@karsilas.app',
        ip_address: '10.0.0.1',
        username: 'demo',
      },
      extra: {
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
      request: {
        url: 'https://karsilas.app/?email=test@example.com',
        headers: {
          Authorization: 'Bearer secret-token',
          'Content-Type': 'application/json',
        },
      },
    };

    const sanitized = sanitizeSentryEvent(rawEvent);
    assert.equal((sanitized.user as Record<string, unknown>).email, undefined);
    assert.equal((sanitized.user as Record<string, unknown>).ip_address, undefined);
    assert.equal((sanitized.user as Record<string, unknown>).id, 'u-123');

    const extra = sanitized.extra as Record<string, unknown>;
    assert.equal(extra.p_lat, '[REDACTED_LOCATION]');
    assert.equal(extra.p_lng, '[REDACTED_LOCATION]');
    assert.equal(extra.latitude, '[REDACTED_LOCATION]');
    assert.equal(extra.longitude, '[REDACTED_LOCATION]');
    assert.equal(extra.body, '[REDACTED_CONTENT]');
    assert.equal((extra.nested as Record<string, unknown>).message, '[REDACTED_CONTENT]');
    assert.equal((extra.nested as Record<string, unknown>).safeFlag, true);

    const headers = (sanitized.request as Record<string, unknown>).headers as Record<string, unknown>;
    assert.equal(headers.Authorization, undefined);
    assert.equal(headers['Content-Type'], 'application/json');
  });
});
