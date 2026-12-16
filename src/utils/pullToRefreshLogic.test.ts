import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PULL_REFRESH_COOLDOWN_MS,
  PULL_REFRESH_DAMPING,
  PULL_REFRESH_MAX_PX,
  PULL_REFRESH_THRESHOLD_PX,
  computePullDistance,
  getPullIndicatorState,
  isHorizontalSwipeDominant,
  shouldTriggerPullRefresh,
} from './pullToRefreshLogic';

test('pullToRefreshLogic — applies smooth 0.45 rubber-band damping capped at 96px', () => {
  assert.equal(PULL_REFRESH_DAMPING, 0.45);
  assert.equal(PULL_REFRESH_MAX_PX, 96);
  assert.equal(PULL_REFRESH_THRESHOLD_PX, 60);
  assert.equal(PULL_REFRESH_COOLDOWN_MS, 2_000);

  assert.equal(computePullDistance(-20), 0);
  assert.equal(computePullDistance(0), 0);
  assert.equal(computePullDistance(100), 45);
  assert.equal(computePullDistance(140), 63);
  assert.equal(computePullDistance(400), 96);
});

test('pullToRefreshLogic — distinguishes horizontal swipe-to-delete from vertical pull', () => {
  assert.equal(isHorizontalSwipeDominant(-40, 12), true);
  assert.equal(isHorizontalSwipeDominant(30, 20), true);
  assert.equal(isHorizontalSwipeDominant(8, 50), false);
  assert.equal(isHorizontalSwipeDominant(0, 80), false);
});

test('pullToRefreshLogic — enforces 60px release threshold, in-flight lock, and 2s cooldown', () => {
  // Below threshold -> does not trigger
  assert.equal(
    shouldTriggerPullRefresh({
      pullDistance: 59,
      isRefreshing: false,
      lastRefreshedAtMs: 0,
      nowMs: 10_000,
    }),
    false
  );

  // At or above threshold -> triggers
  assert.equal(
    shouldTriggerPullRefresh({
      pullDistance: 60,
      isRefreshing: false,
      lastRefreshedAtMs: 0,
      nowMs: 10_000,
    }),
    true
  );

  // In-flight -> blocked
  assert.equal(
    shouldTriggerPullRefresh({
      pullDistance: 80,
      isRefreshing: true,
      lastRefreshedAtMs: 0,
      nowMs: 10_000,
    }),
    false
  );

  // Within 2s cooldown -> blocked
  assert.equal(
    shouldTriggerPullRefresh({
      pullDistance: 80,
      isRefreshing: false,
      lastRefreshedAtMs: 10_000,
      nowMs: 11_999,
    }),
    false
  );

  // After 2s cooldown -> allowed
  assert.equal(
    shouldTriggerPullRefresh({
      pullDistance: 80,
      isRefreshing: false,
      lastRefreshedAtMs: 10_000,
      nowMs: 12_000,
    }),
    true
  );
});

test('pullToRefreshLogic — maps pull states to exact Turkish labels', () => {
  assert.deepEqual(getPullIndicatorState({ pullDistance: 0, isRefreshing: false }), {
    phase: 'idle',
    label: '',
  });
  assert.deepEqual(getPullIndicatorState({ pullDistance: 32, isRefreshing: false }), {
    phase: 'pulling',
    label: 'Yenilemek için çek',
  });
  assert.deepEqual(getPullIndicatorState({ pullDistance: 60, isRefreshing: false }), {
    phase: 'ready',
    label: 'Bırak ve yenile',
  });
  assert.deepEqual(getPullIndicatorState({ pullDistance: 0, isRefreshing: true }), {
    phase: 'refreshing',
    label: 'Yenileniyor...',
  });
});
