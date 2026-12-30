import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAndroidChromeIntentUrl,
  detectInAppBrowserPlatform,
  getInAppBrowserGuidance,
  isAndroidUserAgent,
  isIOSUserAgent,
  isInAppBrowserUserAgent,
} from './inAppBrowser';

test('detects Instagram, TikTok, Facebook, Snapchat, LinkedIn, and Line in-app browsers', () => {
  const inAppAgents = [
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/21E219 Instagram 324.0.0.21.114',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/21E219 [FBAN/FBIOS;FBAV/455.0.0.48.107]',
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/122.0.6261.105 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/455.0.0.44.109;]',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/21D50 BytedanceWebview/d8a21c6 TikTok/33.8.0',
    'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/116.0.0.0 Mobile Safari/537.36 BytedanceWebview/d8a21c6',
    'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/116.0.0.0 Mobile Safari/537.36 musical_ly_2023104030',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Snapchat/12.75.0.42',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/21E219 [LinkedInApp]/9.29.1024',
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.6261.105 Mobile Safari/537.36 LinkedInApp',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/14.2.0',
  ];

  for (const ua of inAppAgents) {
    assert.equal(isInAppBrowserUserAgent(ua), true, `Expected in-app detection for: ${ua}`);
  }
});

test('does not flag regular Safari, Chrome, or desktop browsers as in-app browsers', () => {
  const regularAgents = [
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.6312.80 Mobile Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36',
    '',
  ];

  for (const ua of regularAgents) {
    assert.equal(isInAppBrowserUserAgent(ua), false, `Expected regular browser for: ${ua}`);
  }
});

test('detectInAppBrowserPlatform, OS helpers, and getInAppBrowserGuidance return accurate results for iOS and Android', () => {
  const iosUa = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) Instagram';
  assert.equal(isIOSUserAgent(iosUa), true);
  assert.equal(isAndroidUserAgent(iosUa), false);
  const iosPlatform = detectInAppBrowserPlatform(iosUa);
  assert.equal(iosPlatform, 'ios');
  assert.ok(getInAppBrowserGuidance(iosPlatform).includes("Safari'de Aç"));

  const androidUa = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Instagram';
  assert.equal(isAndroidUserAgent(androidUa), true);
  assert.equal(isIOSUserAgent(androidUa), false);
  const androidPlatform = detectInAppBrowserPlatform(androidUa);
  assert.equal(androidPlatform, 'android');
  assert.ok(getInAppBrowserGuidance(androidPlatform).includes("Chrome'da Aç"));
});

test('buildAndroidChromeIntentUrl constructs valid Android Chrome intent URLs and blocks injection/untrusted hosts', () => {
  assert.equal(
    buildAndroidChromeIntentUrl({
      host: 'karsilas.app',
      pathname: '/',
      search: '?utm_source=instagram&ref=abc123&evil=1&code=secret',
    }),
    'intent://karsilas.app/?utm_source=instagram&ref=abc123#Intent;scheme=https;package=com.android.chrome;end'
  );
  assert.equal(buildAndroidChromeIntentUrl({ host: '' }), '');
  // Untrusted host -> rejected
  assert.equal(buildAndroidChromeIntentUrl({ host: 'evil.example', pathname: '/' }), '');
  // Intent delimiter injection (# or ;) -> rejected
  assert.equal(
    buildAndroidChromeIntentUrl({
      host: 'karsilas.app',
      pathname: '/#Intent;scheme=javascript;end',
    }),
    ''
  );
  assert.equal(
    buildAndroidChromeIntentUrl({
      host: 'karsilas.app',
      pathname: '/;package=com.evil.app',
    }),
    ''
  );
});

