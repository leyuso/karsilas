import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectInAppBrowserPlatform,
  getInAppBrowserGuidance,
  isInAppBrowserUserAgent,
} from './inAppBrowser';

test('detects Instagram, TikTok, Facebook, Snapchat, LinkedIn, and Line in-app browsers', () => {
  const inAppAgents = [
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/21E219 Instagram 324.0.0.21.114',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/21E219 [FBAN/FBIOS;FBAV/455.0.0.48.107]',
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/122.0.6261.105 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/455.0.0.44.109;]',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/21D50 BytedanceWebview/d8a21c6 TikTok/33.8.0',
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

test('detectInAppBrowserPlatform and getInAppBrowserGuidance return accurate Turkish copy for iOS and Android', () => {
  const iosPlatform = detectInAppBrowserPlatform(
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) Instagram'
  );
  assert.equal(iosPlatform, 'ios');
  assert.ok(getInAppBrowserGuidance(iosPlatform).includes("Safari'de Aç"));

  const androidPlatform = detectInAppBrowserPlatform(
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) Instagram'
  );
  assert.equal(androidPlatform, 'android');
  assert.ok(getInAppBrowserGuidance(androidPlatform).includes("Chrome'da Aç"));
});
