import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COOKIE_CONSENT_STORAGE_KEY,
  applyCookieConsentChoice,
  readStoredCookieConsent,
  shouldShowCookieConsentBanner,
  type ConsentStorageLike,
} from './cookieConsent';

function createMemoryStorage(initial: Record<string, string> = {}): ConsentStorageLike {
  const store = new Map(Object.entries(initial));
  return {
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

test('shows cookie banner when karsilas_cookie_consent is unset or invalid', () => {
  const empty = createMemoryStorage();
  assert.equal(readStoredCookieConsent(empty), null);
  assert.equal(shouldShowCookieConsentBanner(empty), true);

  const invalid = createMemoryStorage({ [COOKIE_CONSENT_STORAGE_KEY]: 'unknown' });
  assert.equal(readStoredCookieConsent(invalid), null);
  assert.equal(shouldShowCookieConsentBanner(invalid), true);
});

test('accepting cookies saves accepted, grants analytics_storage, and hides banner', () => {
  const storage = createMemoryStorage();
  const gtagCalls: unknown[][] = [];

  applyCookieConsentChoice('accepted', {
    storage,
    gtag: (...args: unknown[]) => gtagCalls.push(args),
  });

  assert.equal(storage.getItem(COOKIE_CONSENT_STORAGE_KEY), 'accepted');
  assert.equal(shouldShowCookieConsentBanner(storage), false);
  assert.deepEqual(gtagCalls, [
    ['consent', 'update', { analytics_storage: 'granted' }],
  ]);
});

test('rejecting cookies saves rejected, keeps all consent categories denied, and hides banner', () => {
  const storage = createMemoryStorage();
  const gtagCalls: unknown[][] = [];

  applyCookieConsentChoice('rejected', {
    storage,
    gtag: (...args: unknown[]) => gtagCalls.push(args),
  });

  assert.equal(storage.getItem(COOKIE_CONSENT_STORAGE_KEY), 'rejected');
  assert.equal(shouldShowCookieConsentBanner(storage), false);
  assert.deepEqual(gtagCalls, [
    [
      'consent',
      'update',
      {
        analytics_storage: 'denied',
        ad_storage: 'denied',
        ad_user_data: 'denied',
        ad_personalization: 'denied',
      },
    ],
  ]);
});
