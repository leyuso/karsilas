import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  UPDATE_DISMISS_DURATION_MS,
  UPDATE_EVENT_THROTTLE_MS,
  UPDATE_INITIAL_DELAY_MS,
  UPDATE_POLL_INTERVAL_MS,
  buildAssetFingerprint,
  extractProductionAssetUrlsFromDocument,
  hasAssetFingerprintChanged,
  isBannerDismissed,
  isProductionHashedAssetUrl,
  shouldThrottleCheck,
  type AssetDocumentLike,
} from './appUpdateDetector';

function createMockDocument(entries: {
  scripts?: string[];
  stylesheets?: string[];
}): AssetDocumentLike {
  return {
    querySelectorAll(selector: string) {
      if (selector.includes('script')) {
        return (entries.scripts ?? []).map((src) => ({
          getAttribute: (name: string) => (name === 'src' ? src : null),
        }));
      }
      if (selector.includes('link')) {
        return (entries.stylesheets ?? []).map((href) => ({
          getAttribute: (name: string) => (name === 'href' ? href : null),
        }));
      }
      return [];
    },
  };
}

test('appUpdateDetector — identifies production hashed JS/CSS assets and ignores local dev scripts', () => {
  assert.equal(isProductionHashedAssetUrl('/assets/index-jh4LhGAG.js'), true);
  assert.equal(isProductionHashedAssetUrl('/assets/index-C3oYfy30.css'), true);
  assert.equal(
    isProductionHashedAssetUrl('https://karsilas.vercel.app/assets/index-99a8b7.js'),
    true
  );

  assert.equal(isProductionHashedAssetUrl('/src/main.tsx'), false);
  assert.equal(isProductionHashedAssetUrl('/@vite/client'), false);
  assert.equal(
    isProductionHashedAssetUrl('https://fonts.googleapis.com/css2?family=Playfair+Display'),
    false
  );
  assert.equal(isProductionHashedAssetUrl(''), false);
  assert.equal(isProductionHashedAssetUrl(null), false);
});

test('appUpdateDetector — extracts and compares script + stylesheet fingerprints cleanly', () => {
  const runningDoc = createMockDocument({
    scripts: ['/assets/index-OldJs111.js'],
    stylesheets: [
      'https://fonts.googleapis.com/css2?family=Playfair+Display',
      '/assets/index-OldCss111.css',
    ],
  });
  const sameDoc = createMockDocument({
    scripts: ['https://karsilas.app/assets/index-OldJs111.js'],
    stylesheets: ['/assets/index-OldCss111.css'],
  });
  const updatedJsDoc = createMockDocument({
    scripts: ['/assets/index-NewJs222.js'],
    stylesheets: ['/assets/index-OldCss111.css'],
  });
  const updatedCssDoc = createMockDocument({
    scripts: ['/assets/index-OldJs111.js'],
    stylesheets: ['/assets/index-NewCss222.css'],
  });
  const devDoc = createMockDocument({
    scripts: ['/src/main.tsx'],
    stylesheets: [],
  });

  const runningAssets = extractProductionAssetUrlsFromDocument(runningDoc);
  const sameAssets = extractProductionAssetUrlsFromDocument(sameDoc);
  const updatedJsAssets = extractProductionAssetUrlsFromDocument(updatedJsDoc);
  const updatedCssAssets = extractProductionAssetUrlsFromDocument(updatedCssDoc);
  const devAssets = extractProductionAssetUrlsFromDocument(devDoc);

  assert.deepEqual(runningAssets, ['/assets/index-OldCss111.css', '/assets/index-OldJs111.js']);
  assert.equal(devAssets.length, 0);
  assert.equal(buildAssetFingerprint(runningAssets), buildAssetFingerprint(sameAssets));
  assert.equal(hasAssetFingerprintChanged(runningAssets, sameAssets), false);
  assert.equal(hasAssetFingerprintChanged(runningAssets, updatedJsAssets), true);
  assert.equal(hasAssetFingerprintChanged(runningAssets, updatedCssAssets), true);
  assert.equal(hasAssetFingerprintChanged(runningAssets, []), false);
  assert.equal(hasAssetFingerprintChanged([], updatedJsAssets), false);
});

test('appUpdateDetector — enforces 2s initial, 30s poll, 10s throttle, and 5-minute dismiss timings', () => {
  assert.equal(UPDATE_INITIAL_DELAY_MS, 2_000);
  assert.equal(UPDATE_POLL_INTERVAL_MS, 30_000);
  assert.equal(UPDATE_EVENT_THROTTLE_MS, 10_000);
  assert.equal(UPDATE_DISMISS_DURATION_MS, 300_000);

  assert.equal(shouldThrottleCheck(0, 5_000), false);
  assert.equal(shouldThrottleCheck(10_000, 19_999), true);
  assert.equal(shouldThrottleCheck(10_000, 20_000), false);

  assert.equal(isBannerDismissed(null, 50_000), false);
  assert.equal(isBannerDismissed(350_000, 349_999), true);
  assert.equal(isBannerDismissed(350_000, 350_000), false);
});

test('sw.js — bypasses cache for _upd requests, keeps navigate network-first, and preserves push/SKIP_WAITING', () => {
  const swPath = path.resolve(process.cwd(), 'public/sw.js');
  const swSource = fs.readFileSync(swPath, 'utf8');

  assert.ok(swSource.includes("url.searchParams.has('_upd')"), 'sw.js must bypass cache for _upd queries');
  assert.ok(swSource.includes("request.mode === 'navigate'"), 'sw.js must handle navigate requests network-first');
  assert.ok(swSource.includes("event.data.type === 'SKIP_WAITING'"), 'sw.js must handle SKIP_WAITING');
  assert.ok(swSource.includes("addEventListener('push'"), 'sw.js must preserve push handler');
  assert.ok(swSource.includes("addEventListener('notificationclick'"), 'sw.js must preserve notificationclick handler');
});
