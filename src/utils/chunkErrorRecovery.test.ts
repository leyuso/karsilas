import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CHUNK_RELOAD_COOLDOWN_MS,
  CHUNK_RELOAD_GUARD_KEY,
  isDynamicImportChunkError,
  triggerOneShotChunkReload,
} from './chunkErrorRecovery';

describe('chunkErrorRecovery', () => {
  it('identifies Vite and browser dynamic-import chunk load failures', () => {
    assert.equal(
      isDynamicImportChunkError(new TypeError('Failed to fetch dynamically imported module: https://karsilas.app/assets/ChatScreen-abc.js')),
      true
    );
    assert.equal(isDynamicImportChunkError('Importing a module script failed.'), true);
    assert.equal(isDynamicImportChunkError({ name: 'ChunkLoadError', message: 'Loading chunk 4 failed.' }), true);
    assert.equal(isDynamicImportChunkError(new Error('Unable to preload CSS for /assets/foo.css')), true);

    assert.equal(isDynamicImportChunkError(new Error('Network timeout')), false);
    assert.equal(isDynamicImportChunkError(null), false);
    assert.equal(isDynamicImportChunkError(''), false);
  });

  it('reloads once and blocks infinite reload loops within the cooldown window', () => {
    const store = new Map<string, string>();
    const mockStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    };

    let reloads = 0;
    const t0 = 1_700_000_000_000;

    // First failure triggers reload and stamps sessionStorage
    assert.equal(triggerOneShotChunkReload(mockStorage, () => { reloads += 1; }, t0), true);
    assert.equal(reloads, 1);
    assert.equal(store.get(CHUNK_RELOAD_GUARD_KEY), String(t0));

    // Immediate second failure within cooldown is suppressed
    assert.equal(triggerOneShotChunkReload(mockStorage, () => { reloads += 1; }, t0 + 5_000), false);
    assert.equal(reloads, 1);

    // After cooldown expires (e.g. a later deploy), one reload is allowed again
    assert.equal(
      triggerOneShotChunkReload(mockStorage, () => { reloads += 1; }, t0 + CHUNK_RELOAD_COOLDOWN_MS + 1),
      true
    );
    assert.equal(reloads, 2);
  });

  it('does not loop when sessionStorage throws', () => {
    const brokenStorage = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('SecurityError');
      },
    };
    let reloads = 0;
    assert.equal(triggerOneShotChunkReload(brokenStorage, () => { reloads += 1; }), false);
    assert.equal(reloads, 0);
  });
});
