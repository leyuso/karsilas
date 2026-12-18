import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  PWA_DISMISS_COOLDOWN_MS,
  detectAndroidDevice,
  detectIOSDevice,
  detectMobileBrowser,
  isDismissCooldownActive,
  isStandaloneDisplayMode,
  resolveInstallBannerMode,
} from './pwaInstallService';

describe('pwaInstallService — platform detection, standalone lock & 3-day dismiss cooldown', () => {
  it('detects iPhone, iPad, iPod, and touch-enabled iPadOS devices accurately', () => {
    assert.equal(
      detectIOSDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15'),
      true
    );
    assert.equal(
      detectIOSDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5),
      true
    );
    assert.equal(
      detectIOSDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0),
      false
    );
    assert.equal(
      detectIOSDevice('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36'),
      false
    );
  });

  it('detects Android user agents accurately', () => {
    assert.equal(
      detectAndroidDevice('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36'),
      true
    );
    assert.equal(
      detectAndroidDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X)'),
      false
    );
    assert.equal(
      detectAndroidDevice('Mozilla/5.0 (Windows NT 10.0; Win64; x64)'),
      false
    );
  });

  it('detects mobile browsers via UA or mobile viewport width', () => {
    assert.equal(
      detectMobileBrowser('Mozilla/5.0 (Linux; Android 14; Pixel 8)', 5, 390),
      true
    );
    assert.equal(
      detectMobileBrowser('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 0, 1280),
      false
    );
    assert.equal(
      detectMobileBrowser('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 0, 390),
      true
    );
  });

  it('detects standalone installed mode across matchMedia and navigator.standalone', () => {
    assert.equal(isStandaloneDisplayMode({ matchMediaStandalone: true }), true);
    assert.equal(isStandaloneDisplayMode({ navigatorStandalone: true }), true);
    assert.equal(
      isStandaloneDisplayMode({ matchMediaStandalone: false, navigatorStandalone: false }),
      false
    );
  });

  it('enforces a strict 3-day dismissal cooldown', () => {
    const t0 = 1_700_000_000_000;
    assert.equal(isDismissCooldownActive(null, t0), false);
    assert.equal(isDismissCooldownActive(t0, t0 + 1000), true);
    assert.equal(isDismissCooldownActive(t0, t0 + PWA_DISMISS_COOLDOWN_MS - 1000), true);
    assert.equal(isDismissCooldownActive(t0, t0 + PWA_DISMISS_COOLDOWN_MS + 1000), false);
  });

  it('never shows banner when installed, dismissed, or on desktop; resolves Android native, Android fallback guide, and iOS cleanly', () => {
    assert.equal(
      resolveInstallBannerMode({
        isInstalled: true,
        isDismissed: false,
        canNativeInstall: true,
        isIOS: true,
        isMobile: true,
      }),
      'hidden'
    );
    assert.equal(
      resolveInstallBannerMode({
        isInstalled: false,
        isDismissed: true,
        canNativeInstall: true,
        isIOS: true,
        isMobile: true,
      }),
      'hidden'
    );
    // Desktop browser should stay hidden even if beforeinstallprompt fired
    assert.equal(
      resolveInstallBannerMode({
        isInstalled: false,
        isDismissed: false,
        canNativeInstall: true,
        isIOS: false,
        isAndroid: false,
        isMobile: false,
      }),
      'hidden'
    );
    // Android Chrome with deferredPrompt available
    assert.equal(
      resolveInstallBannerMode({
        isInstalled: false,
        isDismissed: false,
        canNativeInstall: true,
        isIOS: false,
        isAndroid: true,
        isMobile: true,
      }),
      'android'
    );
    // Android mobile browser when native prompt is unavailable -> fallback 2-step guide
    assert.equal(
      resolveInstallBannerMode({
        isInstalled: false,
        isDismissed: false,
        canNativeInstall: false,
        isIOS: false,
        isAndroid: true,
        isMobile: true,
      }),
      'android_guide'
    );
    // iOS Safari / iOS mobile browser -> 2-step animated iOS guide
    assert.equal(
      resolveInstallBannerMode({
        isInstalled: false,
        isDismissed: false,
        canNativeInstall: false,
        isIOS: true,
        isAndroid: false,
        isMobile: true,
      }),
      'ios'
    );
    assert.equal(
      resolveInstallBannerMode({
        isInstalled: false,
        isDismissed: false,
        canNativeInstall: false,
        isIOS: false,
        isAndroid: false,
        isMobile: false,
      }),
      'hidden'
    );
  });
});
