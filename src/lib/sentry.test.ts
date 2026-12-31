import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  SENTRY_PRIVACY_CONFIG,
  isSentryEnabledForHost,
  sanitizeSentryBreadcrumb,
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
        center: '41.0,28.9',
        center_lat: 41.00821,
        center_lng: 28.97843,
        blind_zone: { radius: 500 },
        blind_zones: [{ id: 'bz-1' }],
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
    assert.equal(extra.center, '[REDACTED_LOCATION]');
    assert.equal(extra.center_lat, '[REDACTED_LOCATION]');
    assert.equal(extra.center_lng, '[REDACTED_LOCATION]');
    assert.equal(extra.blind_zone, '[REDACTED_LOCATION]');
    assert.equal(extra.blind_zones, '[REDACTED_LOCATION]');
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

  it('scrubs JWTs, Bearer tokens, URL token/code/apikey params, apikey header, profile PII keys, and grid coords', () => {
    const fakeJwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature_part_123';
    const text = `Auth Bearer my_secret_tok_99 jwt=${fakeJwt} https://karsilas.app/auth?code=oauth_code_1&apikey=sb_key_123&signature=sig_xyz#access_token=acc_123&refresh_token=ref_456&token=tok_789`;
    const scrubbed = scrubSensitiveText(text);

    assert.ok(!scrubbed.includes(fakeJwt));
    assert.ok(!scrubbed.includes('my_secret_tok_99'));
    assert.ok(!scrubbed.includes('oauth_code_1'));
    assert.ok(!scrubbed.includes('sb_key_123'));
    assert.ok(!scrubbed.includes('sig_xyz'));
    assert.ok(!scrubbed.includes('acc_123'));
    assert.ok(!scrubbed.includes('ref_456'));
    assert.ok(!scrubbed.includes('tok_789'));
    assert.ok(scrubbed.includes('[REDACTED_JWT]'));
    assert.ok(scrubbed.includes('Bearer [REDACTED_TOKEN]'));

    const sanitized = sanitizeSentryEvent({
      request: {
        headers: {
          apikey: 'sb_anon_secret',
          Authorization: `Bearer ${fakeJwt}`,
          Accept: 'application/json',
        },
      },
      extra: {
        display_name: 'Ayşe Yılmaz',
        nickname: 'ayse',
        full_name: 'Ayşe Yılmaz',
        bio: 'Kadıköyde kahve',
        status_note: 'Moda sahildeyim',
        token: 'tok_secret',
        access_token: 'acc_secret',
        refresh_token: 'ref_secret',
        password: 'MyPassword1!',
        grid_lat: 40.987,
        grid_lng: 29.026,
      },
    });

    const reqHeaders = (sanitized.request as Record<string, unknown>).headers as Record<string, unknown>;
    assert.equal(reqHeaders.apikey, undefined);
    assert.equal(reqHeaders.Authorization, undefined);
    assert.equal(reqHeaders.Accept, 'application/json');

    const extra = sanitized.extra as Record<string, unknown>;
    for (const key of [
      'display_name',
      'nickname',
      'full_name',
      'bio',
      'status_note',
      'token',
      'access_token',
      'refresh_token',
      'password',
    ]) {
      assert.equal(extra[key], '[REDACTED_CONTENT]', `Expected ${key} to be redacted`);
    }
    assert.equal(extra.grid_lat, '[REDACTED_LOCATION]');
    assert.equal(extra.grid_lng, '[REDACTED_LOCATION]');
  });

  it('LOG-01 redacts push keys, neighborhood/district/venue_name, birth_date, query/sql, and drops console breadcrumbs', () => {
    assert.equal(sanitizeSentryBreadcrumb({ category: 'console', message: 'secret log' }), null);

    const sanitized = sanitizeSentryEvent({
      extra: {
        endpoint: 'https://fcm.googleapis.com/fcm/send/secret',
        p256dh: 'P256_SECRET',
        auth: 'AUTH_SECRET',
        neighborhood: 'Moda',
        district: 'Kadıköy',
        venue_name: 'Moda Kahvecisi',
        birth_date: '1998-05-12',
        query: 'SELECT * FROM profiles',
        sql: 'UPDATE profiles SET ...',
      },
      breadcrumbs: [
        { category: 'console', message: 'sensitive console error' },
        { category: 'navigation', message: 'route changed' },
      ],
    });

    const extra = sanitized.extra as Record<string, unknown>;
    assert.equal(extra.endpoint, '[REDACTED_CONTENT]');
    assert.equal(extra.p256dh, '[REDACTED_CONTENT]');
    assert.equal(extra.auth, '[REDACTED_CONTENT]');
    assert.equal(extra.birth_date, '[REDACTED_CONTENT]');
    assert.equal(extra.query, '[REDACTED_CONTENT]');
    assert.equal(extra.sql, '[REDACTED_CONTENT]');
    assert.equal(extra.neighborhood, '[REDACTED_LOCATION]');
    assert.equal(extra.district, '[REDACTED_LOCATION]');
    assert.equal(extra.venue_name, '[REDACTED_LOCATION]');

    const crumbs = sanitized.breadcrumbs as Array<Record<string, unknown>>;
    assert.equal(crumbs.length, 1);
    assert.equal(crumbs[0]?.category, 'navigation');
  });

  it('disables Sentry reporting on localhost, 127.0.0.1, and *.run.app preview hosts while allowing production domains', () => {
    assert.equal(isSentryEnabledForHost('localhost'), false);
    assert.equal(isSentryEnabledForHost('127.0.0.1'), false);
    assert.equal(isSentryEnabledForHost('0.0.0.0'), false);
    assert.equal(isSentryEnabledForHost('::1'), false);
    assert.equal(isSentryEnabledForHost('dev.localhost'), false);
    assert.equal(isSentryEnabledForHost('ais-dev-abc123.europe-west2.run.app'), false);
    assert.equal(isSentryEnabledForHost('ais-pre-xyz789.us-central1.run.app'), false);
    assert.equal(isSentryEnabledForHost(''), false);
    assert.equal(isSentryEnabledForHost(null), false);
    assert.equal(isSentryEnabledForHost(undefined), false);

    assert.equal(isSentryEnabledForHost('karsilas.app'), true);
    assert.equal(isSentryEnabledForHost('www.karsilas.com'), true);
    assert.equal(isSentryEnabledForHost('app.karsilas.com.tr'), true);
  });
});

