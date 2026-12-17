import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  STANDARD_CHAT_DURATION_SECONDS,
  computeCircularTimerMetrics,
  computeRemainingChatSeconds,
  formatTimerMinutesSeconds,
  resolveCircularTimerTone,
  resolveTotalDurationSeconds,
} from './circularChatTimerLogic';

describe('circularChatTimerLogic', () => {
  it('computes wall-clock remaining seconds accurately and respects waiting-for-partner state', () => {
    const nowMs = Date.parse('2026-12-16T10:00:00.000Z');
    const expiresAt = nowMs + 488_000; // 08:08

    const active = computeRemainingChatSeconds({
      expiresAt,
      timerStartedAt: nowMs - 112_000,
      nowMs,
    });
    assert.equal(active.isWaiting, false);
    assert.equal(active.remainingSeconds, 488);
    assert.equal(formatTimerMinutesSeconds(active.remainingSeconds), '08:08');

    const waiting = computeRemainingChatSeconds({
      expiresAt: nowMs + 24 * 60 * 60 * 1000, // 24-hour waiting expiry from send_meetup_request
      timerStartedAt: null,
      nowMs,
    });
    assert.equal(waiting.isWaiting, true);
    assert.equal(waiting.remainingSeconds, STANDARD_CHAT_DURATION_SECONDS);
    assert.equal(formatTimerMinutesSeconds(waiting.remainingSeconds), '10:00');

    const waitingUndefined = computeRemainingChatSeconds({
      expiresAt: nowMs + 24 * 60 * 60 * 1000,
      timerStartedAt: undefined,
      nowMs,
    });
    assert.equal(waitingUndefined.isWaiting, true);
    assert.equal(waitingUndefined.remainingSeconds, STANDARD_CHAT_DURATION_SECONDS);
    assert.equal(formatTimerMinutesSeconds(waitingUndefined.remainingSeconds), '10:00');

    const startedFromWaiting = computeRemainingChatSeconds({
      expiresAt: nowMs + 599_000,
      timerStartedAt: nowMs - 1_000,
      nowMs,
    });
    assert.equal(startedFromWaiting.isWaiting, false);
    assert.equal(startedFromWaiting.remainingSeconds, 599);
    assert.equal(formatTimerMinutesSeconds(startedFromWaiting.remainingSeconds), '09:59');

    const expired = computeRemainingChatSeconds({
      expiresAt: nowMs - 5_000,
      timerStartedAt: nowMs - 605_000,
      nowMs,
    });
    assert.equal(expired.remainingSeconds, 0);
    assert.equal(formatTimerMinutesSeconds(expired.remainingSeconds), '00:00');
  });

  it('scales totalDurationSeconds dynamically when extended so progress stays within [0, 1]', () => {
    const nowMs = Date.parse('2026-12-16T10:00:00.000Z');

    const standardTotal = resolveTotalDurationSeconds({
      remainingSeconds: 488,
      expiresAt: nowMs + 488_000,
      timerStartedAt: nowMs - 112_000,
    });
    assert.equal(standardTotal, 600);

    const extendedTotal = resolveTotalDurationSeconds({
      remainingSeconds: 950,
      expiresAt: nowMs + 950_000,
      timerStartedAt: nowMs - 250_000,
    });
    assert.equal(extendedTotal, 1200);

    const metrics = computeCircularTimerMetrics({
      remainingSeconds: 950,
      totalDurationSeconds: extendedTotal,
    });
    assert.ok(metrics.progress > 0 && metrics.progress <= 1);
    assert.ok(metrics.strokeDashoffset <= 0);
    assert.ok(Math.abs(metrics.strokeDashoffset) <= metrics.circumference);
  });

  it('switches tone accurately at >120s (normal), <=120s..>30s (warning), and <=30s (critical)', () => {
    assert.equal(resolveCircularTimerTone(600, true), 'waiting');
    assert.equal(resolveCircularTimerTone(121, false), 'normal');
    assert.equal(resolveCircularTimerTone(120, false), 'warning');
    assert.equal(resolveCircularTimerTone(31, false), 'warning');
    assert.equal(resolveCircularTimerTone(30, false), 'critical');
    assert.equal(resolveCircularTimerTone(0, false), 'critical');
  });

  it('computes clockwise draining strokeDashoffset from 0 at full progress to -circumference at 0', () => {
    const full = computeCircularTimerMetrics({
      remainingSeconds: 600,
      totalDurationSeconds: 600,
    });
    assert.equal(full.progress, 1);
    assert.equal(Math.abs(full.strokeDashoffset), 0);

    const half = computeCircularTimerMetrics({
      remainingSeconds: 300,
      totalDurationSeconds: 600,
    });
    assert.equal(half.progress, 0.5);
    assert.ok(Math.abs(half.strokeDashoffset + half.circumference * 0.5) < 0.0001);

    const empty = computeCircularTimerMetrics({
      remainingSeconds: 0,
      totalDurationSeconds: 600,
    });
    assert.equal(empty.progress, 0);
    assert.ok(Math.abs(empty.strokeDashoffset + empty.circumference) < 0.0001);
  });
});
