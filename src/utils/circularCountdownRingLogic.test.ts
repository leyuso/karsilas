import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LIST_CIRCULAR_RING_RADIUS,
  LIST_DEFAULT_CHAT_DURATION_MS,
  computeCircularCountdownRingState,
} from './circularCountdownRingLogic';

test('waiting state when timerStartedAt is null or undefined renders full muted ring at 10:00', () => {
  const now = Date.parse('2026-12-22T12:00:00.000Z');
  const stateNull = computeCircularCountdownRingState({
    timerStartedAt: null,
    expiresAt: null,
    nowMs: now,
  });
  assert.equal(stateNull.isWaiting, true);
  assert.equal(stateNull.formattedTime, '10:00');
  assert.equal(stateNull.progress, 1);
  assert.equal(stateNull.strokeDashoffset, 0);
  assert.equal(stateNull.tone, 'waiting');

  const stateUndef = computeCircularCountdownRingState({
    timerStartedAt: undefined,
    expiresAt: now + 300_000,
    nowMs: now,
  });
  assert.equal(stateUndef.isWaiting, true);
  assert.equal(stateUndef.formattedTime, '10:00');
  assert.equal(stateUndef.tone, 'waiting');
});

test('computes exact progress and thresholds for standard 10-minute chat', () => {
  const start = Date.parse('2026-12-22T12:00:00.000Z');
  const expires = start + 600_000; // 10 min

  // 05:00 remaining -> 50% progress, normal (cyan/teal)
  const mid = computeCircularCountdownRingState({
    timerStartedAt: start,
    expiresAt: expires,
    nowMs: start + 300_000,
  });
  assert.equal(mid.isWaiting, false);
  assert.equal(mid.totalMs, LIST_DEFAULT_CHAT_DURATION_MS);
  assert.equal(mid.formattedTime, '05:00');
  assert.equal(mid.progress, 0.5);
  assert.equal(mid.tone, 'normal');

  // 02:00 (120s) remaining -> warning (amber)
  const warnBoundary = computeCircularCountdownRingState({
    timerStartedAt: start,
    expiresAt: expires,
    nowMs: expires - 120_000,
  });
  assert.equal(warnBoundary.formattedTime, '02:00');
  assert.equal(warnBoundary.tone, 'warning');

  // 01:01 (61s) remaining -> still warning (amber)
  const warnLow = computeCircularCountdownRingState({
    timerStartedAt: start,
    expiresAt: expires,
    nowMs: expires - 61_000,
  });
  assert.equal(warnLow.formattedTime, '01:01');
  assert.equal(warnLow.tone, 'warning');

  // 01:00 (60s) remaining -> critical (red/rose)
  const critBoundary = computeCircularCountdownRingState({
    timerStartedAt: start,
    expiresAt: expires,
    nowMs: expires - 60_000,
  });
  assert.equal(critBoundary.formattedTime, '01:00');
  assert.equal(critBoundary.tone, 'critical');

  // 00:00 remaining -> progress 0, critical, full negative dashoffset
  const zero = computeCircularCountdownRingState({
    timerStartedAt: start,
    expiresAt: expires,
    nowMs: expires + 5_000,
  });
  assert.equal(zero.remainingMs, 0);
  assert.equal(zero.formattedTime, '00:00');
  assert.equal(zero.progress, 0);
  assert.equal(zero.tone, 'critical');
  const expectedCirc = 2 * Math.PI * LIST_CIRCULAR_RING_RADIUS;
  assert.ok(Math.abs(zero.strokeDashoffset - -expectedCirc) < 1e-6);
});

test('automatically scales totalMs for 20-minute extended chats', () => {
  const start = Date.parse('2026-12-22T12:00:00.000Z');
  const extendedExpires = start + 1_200_000; // 20 min

  // 15:00 remaining out of 20:00 -> 0.75 progress
  const state = computeCircularCountdownRingState({
    timerStartedAt: start,
    expiresAt: extendedExpires,
    nowMs: start + 300_000,
  });
  assert.equal(state.totalMs, 1_200_000);
  assert.equal(state.formattedTime, '15:00');
  assert.equal(state.progress, 0.75);
  assert.equal(state.tone, 'normal');
});
