import test from 'node:test';
import assert from 'node:assert/strict';
import {
  UPDATE_DISMISS_DURATION_MS,
  UPDATE_FOREGROUND_THROTTLE_MS,
  UPDATE_INITIAL_DELAY_MS,
  UPDATE_POLL_INTERVAL_MS,
  extractModuleScriptSrc,
  hasBuildScriptChanged,
  isBannerDismissed,
  isProductionHashedModuleScript,
  shouldThrottleCheck,
} from './appUpdateDetector';

test('appUpdateDetector — detects production hashed asset scripts and ignores local dev scripts', () => {
  assert.equal(isProductionHashedModuleScript('/assets/index-jh4LhGAG.js'), true);
  assert.equal(isProductionHashedModuleScript('./assets/index-abc123.js'), true);
  assert.equal(
    isProductionHashedModuleScript('https://karsilas.vercel.app/assets/index-99a8b7.js'),
    true
  );

  assert.equal(isProductionHashedModuleScript('/src/main.tsx'), false);
  assert.equal(isProductionHashedModuleScript('/@vite/client'), false);
  assert.equal(isProductionHashedModuleScript(''), false);
  assert.equal(isProductionHashedModuleScript(null), false);
  assert.equal(isProductionHashedModuleScript(undefined), false);
});

test('appUpdateDetector — extracts module script src from fetched index.html accurately', () => {
  const prodHtml = `<!doctype html>
    <html>
      <head>
        <script async src="https://www.googletagmanager.com/gtm.js?id=GTM-TEST"></script>
        <script type="module" crossorigin src="/assets/index-NewHash99.js"></script>
      </head>
      <body><div id="root"></div></body>
    </html>`;

  assert.equal(extractModuleScriptSrc(prodHtml), '/assets/index-NewHash99.js');

  const reversedAttrHtml = `<script src='/assets/index-AltOrder.js' type='module'></script>`;
  assert.equal(extractModuleScriptSrc(reversedAttrHtml), '/assets/index-AltOrder.js');

  assert.equal(extractModuleScriptSrc('<html><body>No module script</body></html>'), null);
  assert.equal(extractModuleScriptSrc(''), null);
});

test('appUpdateDetector — compares current and fetched script URLs safely', () => {
  assert.equal(
    hasBuildScriptChanged('/assets/index-OldHash1.js', '/assets/index-NewHash2.js'),
    true
  );
  assert.equal(
    hasBuildScriptChanged('/assets/index-SameHash.js', '/assets/index-SameHash.js'),
    false
  );
  assert.equal(hasBuildScriptChanged('/assets/index-SameHash.js', null), false);
  assert.equal(hasBuildScriptChanged('/assets/index-SameHash.js', '   '), false);
  assert.equal(hasBuildScriptChanged(null, '/assets/index-NewHash2.js'), false);
});

test('appUpdateDetector — enforces exact timing constants, 30s throttle, and 10-minute dismiss window', () => {
  assert.equal(UPDATE_INITIAL_DELAY_MS, 5_000);
  assert.equal(UPDATE_FOREGROUND_THROTTLE_MS, 30_000);
  assert.equal(UPDATE_POLL_INTERVAL_MS, 180_000);
  assert.equal(UPDATE_DISMISS_DURATION_MS, 600_000);

  assert.equal(shouldThrottleCheck(0, 10_000), false);
  assert.equal(shouldThrottleCheck(10_000, 39_999), true);
  assert.equal(shouldThrottleCheck(10_000, 40_000), false);

  assert.equal(isBannerDismissed(null, 50_000), false);
  assert.equal(isBannerDismissed(650_000, 649_999), true);
  assert.equal(isBannerDismissed(650_000, 650_000), false);
});
