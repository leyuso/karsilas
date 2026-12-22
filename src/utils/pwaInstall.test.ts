import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INSTALL_DISMISSED_STORAGE_KEY,
  INSTALL_DISMISS_COOLDOWN_MS,
  __resetPWAInstallStoreForTests,
  detectIOSBrowser,
  detectInstallPlatform,
  getDeferredInstallPrompt,
  hasPWAInstalledEventFired,
  initPWAInstallCapture,
  isInstallBannerDismissed,
  isStandalonePWA,
  loadInstallDismissedAt,
  saveInstallDismissedAt,
  shouldShowTopInstallBanner,
  subscribePWAInstall,
  triggerNativePWAInstall,
  type StorageLike,
} from './pwaInstall';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

test('detectInstallPlatform distinguishes Android, iOS, iPadOS, and Desktop', () => {
  const androidUa =
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
  const iphoneSafariUa =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
  const ipadDesktopUa =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';
  const desktopChromeUa =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

  assert.equal(detectInstallPlatform(androidUa, 5), 'android');
  assert.equal(detectInstallPlatform(iphoneSafariUa, 5), 'ios');
  assert.equal(detectInstallPlatform(ipadDesktopUa, 5), 'ios');
  assert.equal(detectInstallPlatform(ipadDesktopUa, 0), 'other');
  assert.equal(detectInstallPlatform(desktopChromeUa, 0), 'other');
});

test('detectIOSBrowser separates iOS Safari from iOS Chrome, Firefox, and Edge', () => {
  const iosSafari =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
  const iosChrome =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.108 Mobile/15E148 Safari/604.1';
  const iosFirefox =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/126.0 Mobile/15E148 Safari/605.1.15';
  const iosEdge =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 EdgiOS/126.0.2592.56 Mobile/15E148 Safari/605.1.15';
  const androidChrome =
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';

  assert.equal(detectIOSBrowser(iosSafari, 5), 'safari');
  assert.equal(detectIOSBrowser(iosChrome, 5), 'other');
  assert.equal(detectIOSBrowser(iosFirefox, 5), 'other');
  assert.equal(detectIOSBrowser(iosEdge, 5), 'other');
  assert.equal(detectIOSBrowser(androidChrome, 5), null);
});

test('24-hour dismiss cooldown uses karsilas_install_dismissed_at and expires after 24h', () => {
  const storage = createMemoryStorage();
  const baseMs = 1_700_000_000_000;

  assert.equal(loadInstallDismissedAt(storage), null);
  assert.equal(isInstallBannerDismissed(null, baseMs), false);

  saveInstallDismissedAt(baseMs, storage);
  assert.equal(storage.getItem(INSTALL_DISMISSED_STORAGE_KEY), String(baseMs));

  const loaded = loadInstallDismissedAt(storage);
  assert.equal(loaded, baseMs);
  assert.equal(isInstallBannerDismissed(loaded, baseMs + 60_000), true);
  assert.equal(isInstallBannerDismissed(loaded, baseMs + INSTALL_DISMISS_COOLDOWN_MS - 1), true);
  assert.equal(isInstallBannerDismissed(loaded, baseMs + INSTALL_DISMISS_COOLDOWN_MS), false);
});

test('shouldShowTopInstallBanner suppresses standalone, installed, in-app browser, dismissed, and desktop', () => {
  assert.equal(
    isStandalonePWA({ matchMediaStandalone: true, navigatorStandalone: false }),
    true
  );
  assert.equal(
    isStandalonePWA({ matchMediaStandalone: false, navigatorStandalone: true }),
    true
  );
  assert.equal(
    isStandalonePWA({ matchMediaStandalone: false, navigatorStandalone: false }),
    false
  );

  // Valid Android & iOS mobile web visits
  assert.equal(
    shouldShowTopInstallBanner({
      platform: 'android',
      isStandalone: false,
      isInstalled: false,
      isInAppBrowser: false,
      isDismissed: false,
    }),
    true
  );
  assert.equal(
    shouldShowTopInstallBanner({
      platform: 'ios',
      isStandalone: false,
      isInstalled: false,
      isInAppBrowser: false,
      isDismissed: false,
    }),
    true
  );

  // Suppressed cases
  assert.equal(
    shouldShowTopInstallBanner({
      platform: 'android',
      isStandalone: true,
      isInstalled: false,
      isInAppBrowser: false,
      isDismissed: false,
    }),
    false
  );
  assert.equal(
    shouldShowTopInstallBanner({
      platform: 'ios',
      isStandalone: false,
      isInstalled: false,
      isInAppBrowser: true,
      isDismissed: false,
    }),
    false
  );
  assert.equal(
    shouldShowTopInstallBanner({
      platform: 'android',
      isStandalone: false,
      isInstalled: true,
      isInAppBrowser: false,
      isDismissed: false,
    }),
    false
  );
  assert.equal(
    shouldShowTopInstallBanner({
      platform: 'ios',
      isStandalone: false,
      isInstalled: false,
      isInAppBrowser: false,
      isDismissed: true,
    }),
    false
  );
  assert.equal(
    shouldShowTopInstallBanner({
      platform: 'other',
      isStandalone: false,
      isInstalled: false,
      isInAppBrowser: false,
      isDismissed: false,
    }),
    false
  );
});

test('initPWAInstallCapture captures beforeinstallprompt, prompts natively, and handles appinstalled', async () => {
  const listeners = new Map<string, Set<(e: Event) => void>>();
  const fakeWindow = {
    addEventListener: (type: string, fn: (e: Event) => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener: (type: string, fn: (e: Event) => void) => {
      listeners.get(type)?.delete(fn);
    },
  };

  const originalWindow = (globalThis as unknown as { window?: unknown }).window;
  (globalThis as unknown as { window?: unknown }).window = fakeWindow;

  try {
    __resetPWAInstallStoreForTests();
    initPWAInstallCapture();

    let notifications = 0;
    const unsubscribe = subscribePWAInstall(() => {
      notifications += 1;
    });

    let prevented = false;
    let prompted = false;
    const mockPromptEvent = {
      preventDefault: () => {
        prevented = true;
      },
      prompt: async () => {
        prompted = true;
      },
      userChoice: Promise.resolve({ outcome: 'accepted' as const, platform: 'web' }),
    } as unknown as Event;

    for (const fn of listeners.get('beforeinstallprompt') ?? []) {
      fn(mockPromptEvent);
    }

    assert.equal(prevented, true);
    assert.equal(getDeferredInstallPrompt(), mockPromptEvent);
    assert.equal(notifications, 1);

    const outcome = await triggerNativePWAInstall();
    assert.equal(prompted, true);
    assert.equal(outcome, 'accepted');
    assert.equal(getDeferredInstallPrompt(), null);
    assert.equal(hasPWAInstalledEventFired(), true);
    assert.equal(notifications, 2);

    // Also test appinstalled event directly
    __resetPWAInstallStoreForTests();
    initPWAInstallCapture();
    assert.equal(hasPWAInstalledEventFired(), false);
    for (const fn of listeners.get('appinstalled') ?? []) {
      fn({} as Event);
    }
    assert.equal(hasPWAInstalledEventFired(), true);
    unsubscribe();
  } finally {
    __resetPWAInstallStoreForTests();
    if (originalWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window?: unknown }).window = originalWindow;
    }
  }
});
