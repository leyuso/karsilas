import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  PWA_RESUME_STALE_REFRESH_MS,
  REALTIME_BACKOFF_DELAYS_MS,
  REALTIME_MAX_RETRIES,
  RESUME_RESYNC_THROTTLE_MS,
  getNextRealtimeRetryDelayMs,
  hasUnreadPartnerMessages,
  isRealtimeChannelFailureStatus,
  shouldRefreshOnResume,
  shouldRunWakeResync,
  shouldScheduleChannelRetry,
} from './realtimeRecoveryLogic';

describe('realtimeRecoveryLogic', () => {
  it('throttles wake/reconnect resyncs to 5 seconds and skips when hidden or offline', () => {
    const t0 = 1_700_000_000_000;
    assert.equal(RESUME_RESYNC_THROTTLE_MS, 5_000);

    assert.equal(
      shouldRunWakeResync({ lastResyncAtMs: null, nowMs: t0, isVisible: true, isOnline: true }),
      true
    );
    assert.equal(
      shouldRunWakeResync({ lastResyncAtMs: t0, nowMs: t0 + 4_999, isVisible: true, isOnline: true }),
      false
    );
    assert.equal(
      shouldRunWakeResync({ lastResyncAtMs: t0, nowMs: t0 + 5_000, isVisible: true, isOnline: true }),
      true
    );
    assert.equal(
      shouldRunWakeResync({ lastResyncAtMs: null, nowMs: t0, isVisible: false, isOnline: true }),
      false
    );
    assert.equal(
      shouldRunWakeResync({ lastResyncAtMs: null, nowMs: t0, isVisible: true, isOnline: false }),
      false
    );
  });

  it('computes exponential backoff 2s -> 5s -> 15s up to max 3 retries and ignores teardown/background', () => {
    assert.deepEqual([...REALTIME_BACKOFF_DELAYS_MS], [2_000, 5_000, 15_000]);
    assert.equal(REALTIME_MAX_RETRIES, 3);

    assert.equal(isRealtimeChannelFailureStatus('CHANNEL_ERROR'), true);
    assert.equal(isRealtimeChannelFailureStatus('TIMED_OUT'), true);
    assert.equal(isRealtimeChannelFailureStatus('CLOSED'), true);
    assert.equal(isRealtimeChannelFailureStatus('SUBSCRIBED'), false);

    assert.equal(getNextRealtimeRetryDelayMs(0), 2_000);
    assert.equal(getNextRealtimeRetryDelayMs(1), 5_000);
    assert.equal(getNextRealtimeRetryDelayMs(2), 15_000);
    assert.equal(getNextRealtimeRetryDelayMs(3), null);

    assert.deepEqual(
      shouldScheduleChannelRetry({
        status: 'CHANNEL_ERROR',
        retryCount: 0,
        isVisible: true,
        isOnline: true,
        isUnmounting: false,
      }),
      { shouldRetry: true, delayMs: 2_000 }
    );

    assert.deepEqual(
      shouldScheduleChannelRetry({
        status: 'TIMED_OUT',
        retryCount: 2,
        isVisible: true,
        isOnline: true,
        isUnmounting: false,
      }),
      { shouldRetry: true, delayMs: 15_000 }
    );

    // Exhausted retries
    assert.deepEqual(
      shouldScheduleChannelRetry({
        status: 'CHANNEL_ERROR',
        retryCount: 3,
        isVisible: true,
        isOnline: true,
        isUnmounting: false,
      }),
      { shouldRetry: false, delayMs: null }
    );

    // Intentional cleanup CLOSED must NOT trigger retry
    assert.deepEqual(
      shouldScheduleChannelRetry({
        status: 'CLOSED',
        retryCount: 0,
        isVisible: true,
        isOnline: true,
        isUnmounting: true,
      }),
      { shouldRetry: false, delayMs: null }
    );

    // Hidden or offline must NOT schedule retries
    assert.deepEqual(
      shouldScheduleChannelRetry({
        status: 'CHANNEL_ERROR',
        retryCount: 0,
        isVisible: false,
        isOnline: true,
        isUnmounting: false,
      }),
      { shouldRetry: false, delayMs: null }
    );
    assert.deepEqual(
      shouldScheduleChannelRetry({
        status: 'CHANNEL_ERROR',
        retryCount: 0,
        isVisible: true,
        isOnline: false,
        isUnmounting: false,
      }),
      { shouldRetry: false, delayMs: null }
    );
  });

  it('detects unread incoming partner messages accurately after resync', () => {
    assert.equal(
      hasUnreadPartnerMessages(
        [
          { senderId: 'me', isRead: false, isDeleted: false },
          { senderId: 'peer', isRead: true, isDeleted: false },
          { senderId: 'peer', isRead: false, isDeleted: true },
        ],
        'me'
      ),
      false
    );

    assert.equal(
      hasUnreadPartnerMessages(
        [
          { senderId: 'me', isRead: true, isDeleted: false },
          { senderId: 'peer', isRead: false, isDeleted: false },
        ],
        'me'
      ),
      true
    );
  });

  it('refreshes stale match data on PWA resume only after 60s threshold', () => {
    const baseNow = 1_700_000_120_000;
    assert.equal(PWA_RESUME_STALE_REFRESH_MS, 60_000);
    assert.equal(shouldRefreshOnResume(baseNow - 30_000, baseNow), false);
    assert.equal(shouldRefreshOnResume(baseNow - 60_000, baseNow), false);
    assert.equal(shouldRefreshOnResume(baseNow - 60_001, baseNow), true);
    assert.equal(shouldRefreshOnResume(0, baseNow), true);
  });
});
