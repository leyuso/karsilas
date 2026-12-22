import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ATTRIBUTION_STORAGE_KEY,
  captureFirstTouchAttribution,
  parseAttributionFromSearch,
  readStoredAttribution,
  type StorageLike,
} from './attribution';

function createMemoryStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem(key: string) {
      return data.has(key) ? (data.get(key) ?? null) : null;
    },
    setItem(key: string, value: string) {
      data.set(key, value);
    },
  };
}

test('parseAttributionFromSearch extracts trimmed UTM and ref params and ignores empty searches', () => {
  assert.equal(parseAttributionFromSearch(''), null);
  assert.equal(parseAttributionFromSearch('?tab=chat&match=123'), null);

  const parsed = parseAttributionFromSearch(
    '?utm_source=instagram&utm_medium=story&utm_campaign=kadikoy_launch&ref=ALI42',
    '2026-12-22T10:00:00.000Z'
  );
  assert.deepEqual(parsed, {
    utm_source: 'instagram',
    utm_medium: 'story',
    utm_campaign: 'kadikoy_launch',
    ref: 'ALI42',
    captured_at: '2026-12-22T10:00:00.000Z',
  });
});

test('captureFirstTouchAttribution saves first-touch params and never overwrites them on later visits', () => {
  const storage = createMemoryStorage();

  // Direct visit with no params does not lock storage with an empty object
  assert.equal(captureFirstTouchAttribution('', storage), null);
  assert.equal(storage.data.has(ATTRIBUTION_STORAGE_KEY), false);

  // First UTM visit is saved
  const first = captureFirstTouchAttribution(
    '?utm_source=tiktok&utm_medium=bio&ref=REF1',
    storage
  );
  assert.equal(first?.utm_source, 'tiktok');
  assert.equal(first?.utm_medium, 'bio');
  assert.equal(first?.utm_campaign, null);
  assert.equal(first?.ref, 'REF1');

  // Subsequent visit with different UTM params MUST preserve first-touch attribution
  const second = captureFirstTouchAttribution(
    '?utm_source=instagram&utm_campaign=retarget&ref=REF2',
    storage
  );
  assert.equal(second?.utm_source, 'tiktok');
  assert.equal(second?.utm_campaign, null);
  assert.equal(second?.ref, 'REF1');

  const stored = readStoredAttribution(storage);
  assert.equal(stored?.utm_source, 'tiktok');
  assert.equal(stored?.ref, 'REF1');
  assert.equal(ATTRIBUTION_STORAGE_KEY, 'karsilas_attr_v1');
  assert.equal(storage.data.has('karsilas_attr_v1'), true);
});

test('readStoredAttribution falls back to legacy karsilas_attribution_v1 key', () => {
  const storage = createMemoryStorage();
  storage.setItem(
    'karsilas_attribution_v1',
    JSON.stringify({
      utm_source: 'legacy_ig',
      utm_medium: 'story',
      utm_campaign: null,
      ref: 'OLDREF',
      captured_at: '2026-12-20T00:00:00.000Z',
    })
  );

  const stored = readStoredAttribution(storage);
  assert.equal(stored?.utm_source, 'legacy_ig');
  assert.equal(stored?.ref, 'OLDREF');
});

