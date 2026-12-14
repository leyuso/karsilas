import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  UPDATE_CHECK_THROTTLE_MS,
  buildCacheBustedReloadUrl,
  isRemoteVersionNewer,
  parseVersionManifestPayload,
  shouldThrottleUpdateCheck,
  stripUpdateBustParamFromUrl,
} from './pwaUpdateLogic';

test('parseVersionManifestPayload validates version.json payloads safely', () => {
  assert.deepEqual(parseVersionManifestPayload({ version: '1734182400000' }), {
    version: '1734182400000',
  });
  assert.deepEqual(parseVersionManifestPayload({ version: '  abc123-1734  ' }), {
    version: 'abc123-1734',
  });
  assert.equal(parseVersionManifestPayload({ version: '   ' }), null);
  assert.equal(parseVersionManifestPayload({}), null);
  assert.equal(parseVersionManifestPayload(null), null);
  assert.equal(parseVersionManifestPayload('1734182400000'), null);
});

test('isRemoteVersionNewer detects version changes while ignoring empty values', () => {
  assert.equal(isRemoteVersionNewer('1000', '1001'), true);
  assert.equal(isRemoteVersionNewer('sha1-1000', 'sha2-2000'), true);
  assert.equal(isRemoteVersionNewer('1000', '1000'), false);
  assert.equal(isRemoteVersionNewer(' 1000 ', '1000'), false);
  assert.equal(isRemoteVersionNewer('', '1001'), false);
  assert.equal(isRemoteVersionNewer('1000', ''), false);
  assert.equal(isRemoteVersionNewer(null, '1001'), false);
});

test('shouldThrottleUpdateCheck enforces minimum 15-second throttle window', () => {
  assert.equal(shouldThrottleUpdateCheck(0, 1000), false);
  assert.equal(shouldThrottleUpdateCheck(10000, 10000 + UPDATE_CHECK_THROTTLE_MS - 1), true);
  assert.equal(shouldThrottleUpdateCheck(10000, 10000 + UPDATE_CHECK_THROTTLE_MS), false);
  assert.equal(shouldThrottleUpdateCheck(10000, 30000), false);
});

test('buildCacheBustedReloadUrl appends _u param while preserving path, existing query, and hash', () => {
  const url1 = buildCacheBustedReloadUrl('https://karsilas.app/', '1734182400000', 999);
  assert.equal(url1, 'https://karsilas.app/?_u=1734182400000');

  const url2 = buildCacheBustedReloadUrl(
    'https://karsilas.app/?tab=chat&match=42#latest',
    'abc123-99',
    999
  );
  assert.equal(url2, 'https://karsilas.app/?tab=chat&match=42&_u=abc123-99#latest');

  const url3 = buildCacheBustedReloadUrl('https://karsilas.app/?_u=old&tab=radar', null, 1700000);
  assert.equal(url3, 'https://karsilas.app/?_u=1700000&tab=radar');
});

test('stripUpdateBustParamFromUrl removes only _u and returns null when absent', () => {
  assert.equal(stripUpdateBustParamFromUrl('https://karsilas.app/'), null);
  assert.equal(stripUpdateBustParamFromUrl('https://karsilas.app/?tab=radar'), null);
  assert.equal(stripUpdateBustParamFromUrl('https://karsilas.app/?_u=1734182400000'), '/');
  assert.equal(
    stripUpdateBustParamFromUrl('https://karsilas.app/?tab=chat&_u=1734#bottom'),
    '/?tab=chat#bottom'
  );
});

test('vercel.json sets strict no-cache headers for PWA entry files and sw.js never caches version.json', () => {
  const rootDir = path.resolve(process.cwd());
  const vercelJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'vercel.json'), 'utf8'));
  const headersBySource = new Map<string, Array<{ key: string; value: string }>>();

  for (const entry of vercelJson.headers ?? []) {
    headersBySource.set(entry.source, entry.headers ?? []);
  }

  for (const source of ['/', '/index.html', '/sw.js', '/version.json', '/manifest.json', '/manifest.webmanifest']) {
    const hdrs = headersBySource.get(source) ?? [];
    const cc = hdrs.find((h) => h.key.toLowerCase() === 'cache-control');
    assert.ok(cc, `Missing Cache-Control header for ${source}`);
    assert.equal(cc.value, 'no-cache, no-store, must-revalidate');
  }

  const swSource = fs.readFileSync(path.join(rootDir, 'public/sw.js'), 'utf8');
  assert.ok(swSource.includes("'/version.json'"), 'sw.js must explicitly handle /version.json');
  assert.ok(swSource.includes("cache: 'no-store'"), 'sw.js must bypass cache for network-only/HTML fetches');
  assert.ok(!swSource.includes('unregister('), 'sw.js must never unregister itself');

  const hookSource = fs.readFileSync(path.join(rootDir, 'src/hooks/usePwaUpdate.ts'), 'utf8');
  assert.ok(!hookSource.includes('unregister('), 'usePwaUpdate must NEVER call registration.unregister()');
});
