import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COOKIE_CONSENT_STORAGE_KEY,
  GTM_CONTAINER_ID,
  GTM_SCRIPT_SRC,
  applyCookieConsentChoice,
  loadGtmContainerOnce,
  readStoredCookieConsent,
  shouldShowCookieConsentBanner,
  type ConsentStorageLike,
  type GtmDocumentLike,
  type GtmScriptElementLike,
  type GtmWindowLike,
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

function createFakeDom(): {
  win: GtmWindowLike;
  doc: GtmDocumentLike;
  appendedScripts: Array<{ async: boolean; src: string; attrs: Record<string, string> }>;
} {
  const appendedScripts: Array<{ async: boolean; src: string; attrs: Record<string, string> }> = [];
  const win: GtmWindowLike = { dataLayer: [] };
  const doc: GtmDocumentLike = {
    querySelector(_selector: string) {
      return (
        appendedScripts.find(
          (s) =>
            s.attrs['data-karsilas-gtm'] === GTM_CONTAINER_ID ||
            s.src.includes(`gtm.js?id=${GTM_CONTAINER_ID}`)
        ) ?? null
      );
    },
    createElement(_tagName: string): GtmScriptElementLike {
      const attrs: Record<string, string> = {};
      const el = {
        async: false,
        src: '',
        attrs,
        setAttribute(name: string, value: string) {
          attrs[name] = value;
        },
      };
      return el;
    },
    head: {
      appendChild(node: GtmScriptElementLike) {
        appendedScripts.push(
          node as unknown as { async: boolean; src: string; attrs: Record<string, string> }
        );
        return node;
      },
    },
  };
  return { win, doc, appendedScripts };
}

test('shows cookie banner when karsilas_cookie_consent is unset or invalid and never injects GTM by default', () => {
  const empty = createMemoryStorage();
  const { appendedScripts } = createFakeDom();

  assert.equal(readStoredCookieConsent(empty), null);
  assert.equal(shouldShowCookieConsentBanner(empty), true);
  assert.equal(appendedScripts.length, 0);

  const invalid = createMemoryStorage({ [COOKIE_CONSENT_STORAGE_KEY]: 'unknown' });
  assert.equal(readStoredCookieConsent(invalid), null);
  assert.equal(shouldShowCookieConsentBanner(invalid), true);
});

test('accepting cookies saves accepted, grants analytics_storage, injects GTM once, and hides banner', () => {
  const storage = createMemoryStorage();
  const gtagCalls: unknown[][] = [];
  const { win, doc, appendedScripts } = createFakeDom();
  win.gtag = (...args: unknown[]) => gtagCalls.push(args);

  applyCookieConsentChoice('accepted', {
    storage,
    gtag: win.gtag,
    loadGtm: () => loadGtmContainerOnce({ win, doc }),
  });

  assert.equal(storage.getItem(COOKIE_CONSENT_STORAGE_KEY), 'accepted');
  assert.equal(shouldShowCookieConsentBanner(storage), false);
  assert.equal(appendedScripts.length, 1);
  assert.equal(appendedScripts[0].async, true);
  assert.equal(appendedScripts[0].src, GTM_SCRIPT_SRC);
  assert.equal(appendedScripts[0].attrs['data-karsilas-gtm'], GTM_CONTAINER_ID);
  assert.deepEqual(gtagCalls[0], ['consent', 'update', { analytics_storage: 'granted' }]);
  assert.equal(gtagCalls[1]?.[0], 'js');

  // Idempotency: accepting again or calling loadGtmContainerOnce again never injects a duplicate script
  applyCookieConsentChoice('accepted', {
    storage,
    gtag: win.gtag,
    loadGtm: () => loadGtmContainerOnce({ win, doc }),
  });
  assert.equal(loadGtmContainerOnce({ win, doc }), false);
  assert.equal(appendedScripts.length, 1);
});

test('rejecting cookies saves rejected, keeps all consent categories denied, never injects GTM, and hides banner', () => {
  const storage = createMemoryStorage();
  const gtagCalls: unknown[][] = [];
  const { win, doc, appendedScripts } = createFakeDom();
  let loadGtmInvocations = 0;

  applyCookieConsentChoice('rejected', {
    storage,
    gtag: (...args: unknown[]) => gtagCalls.push(args),
    loadGtm: () => {
      loadGtmInvocations += 1;
      return loadGtmContainerOnce({ win, doc });
    },
  });

  assert.equal(storage.getItem(COOKIE_CONSENT_STORAGE_KEY), 'rejected');
  assert.equal(shouldShowCookieConsentBanner(storage), false);
  assert.equal(loadGtmInvocations, 0);
  assert.equal(appendedScripts.length, 0);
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
