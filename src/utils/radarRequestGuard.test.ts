import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildRadarRequestKey, createRadarRequestTracker } from './radarRequestGuard';

describe('radarRequestGuard', () => {
  it('builds identical keys for identical scope/category/coords and distinct keys for different scopes or categories', () => {
    const k1 = buildRadarRequestKey({
      userId: 'user-1',
      scope: 'turkey',
      category: 'all',
      lat: 36.81211,
      lng: 34.64149,
    });
    const k2 = buildRadarRequestKey({
      userId: 'user-1',
      scope: 'turkey',
      category: 'all',
      lat: 36.81214,
      lng: 34.64146,
    });
    const kDifferentScope = buildRadarRequestKey({
      userId: 'user-1',
      scope: 'near_5km',
      category: 'all',
      lat: 36.81211,
      lng: 34.64149,
    });
    const kDifferentCategory = buildRadarRequestKey({
      userId: 'user-1',
      scope: 'turkey',
      category: 'coffee',
      lat: 36.81211,
      lng: 34.64149,
    });

    assert.equal(k1, k2);
    assert.notEqual(k1, kDifferentScope);
    assert.notEqual(k1, kDifferentCategory);
  });

  it('rejects stale out-of-order responses when user rapidly switches scopes', async () => {
    const tracker = createRadarRequestTracker();
    const appliedScopes: string[] = [];

    let resolveSlowTurkey!: () => void;
    let resolveFastNearby!: () => void;

    const slowKey = buildRadarRequestKey({
      userId: 'u1',
      scope: 'turkey',
      category: 'all',
      lat: null,
      lng: null,
    });
    const slowHandle = tracker.begin(slowKey);
    const slowPromise = slowHandle.attachPromise(
      new Promise<void>((resolve) => {
        resolveSlowTurkey = resolve;
      })
        .then(() => {
          if (tracker.isLatest(slowHandle.requestId)) {
            appliedScopes.push('turkey');
          }
        })
        .finally(() => slowHandle.finish())
    );

    const fastKey = buildRadarRequestKey({
      userId: 'u1',
      scope: 'near_5km',
      category: 'all',
      lat: 41.008,
      lng: 28.978,
    });
    const fastHandle = tracker.begin(fastKey);
    const fastPromise = fastHandle.attachPromise(
      new Promise<void>((resolve) => {
        resolveFastNearby = resolve;
      })
        .then(() => {
          if (tracker.isLatest(fastHandle.requestId)) {
            appliedScopes.push('near_5km');
          }
        })
        .finally(() => fastHandle.finish())
    );

    // Newer request finishes first, then older slow request finishes later
    resolveFastNearby();
    await fastPromise;
    resolveSlowTurkey();
    await slowPromise;

    assert.deepEqual(appliedScopes, ['near_5km']);
    assert.equal(tracker.hasAnyInFlight(), false);
    assert.equal(tracker.getLatestRequestId(), 2);
  });

  it('deduplicates identical concurrent in-flight requests and releases key after completion', async () => {
    const tracker = createRadarRequestTracker();
    const key = buildRadarRequestKey({
      userId: 'u1',
      scope: 'near_500m',
      category: 'social',
      lat: 38.419,
      lng: 27.128,
    });

    assert.equal(tracker.getInFlight(key), null);

    let finishFirst!: () => void;
    const handle = tracker.begin(key);
    const promise = handle.attachPromise(
      new Promise<void>((resolve) => {
        finishFirst = resolve;
      }).finally(() => handle.finish())
    );

    // Second identical tap sees the exact same in-flight promise
    assert.equal(tracker.getInFlight(key), promise);
    assert.equal(tracker.hasAnyInFlight(), true);

    finishFirst();
    await promise;

    // After completion, identical requests are allowed again
    assert.equal(tracker.getInFlight(key), null);
    assert.equal(tracker.hasAnyInFlight(), false);
  });
});
