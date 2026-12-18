import type { ChatMessage } from '../types/radar';

/**
 * Pure PWA Realtime wake/reconnect recovery helpers:
 * - 5-second throttle on wake-up (`visibilitychange` -> visible) and `online` resyncs.
 * - Exponential backoff (`2s -> 5s -> 15s`, max 3 retries) for Supabase Realtime
 *   channel recovery on `CHANNEL_ERROR`, `TIMED_OUT`, or unexpected `CLOSED`.
 * - Detection of unread incoming partner messages after resync.
 */

export const RESUME_RESYNC_THROTTLE_MS = 5_000;
export const PWA_RESUME_STALE_REFRESH_MS = 60_000;
export const REALTIME_BACKOFF_DELAYS_MS = [2_000, 5_000, 15_000] as const;
export const REALTIME_MAX_RETRIES = REALTIME_BACKOFF_DELAYS_MS.length;

/**
 * Returns true if the last data fetch is older than `staleThresholdMs` (default 60s),
 * preventing excessive network calls when switching tabs rapidly while ensuring fresh
 * state after returning from background.
 */
export function shouldRefreshOnResume(
  lastFetchedAtMs: number,
  nowMs: number = Date.now(),
  staleThresholdMs: number = PWA_RESUME_STALE_REFRESH_MS
): boolean {
  if (!Number.isFinite(lastFetchedAtMs) || lastFetchedAtMs <= 0) return true;
  return nowMs - lastFetchedAtMs > staleThresholdMs;
}

export function shouldRunWakeResync(params: {
  lastResyncAtMs: number | null | undefined;
  nowMs: number;
  isVisible: boolean;
  isOnline: boolean;
  throttleMs?: number;
}): boolean {
  if (!params.isVisible || !params.isOnline) return false;
  const throttle = Math.max(0, params.throttleMs ?? RESUME_RESYNC_THROTTLE_MS);
  if (params.lastResyncAtMs === null || params.lastResyncAtMs === undefined) {
    return true;
  }
  if (!Number.isFinite(params.lastResyncAtMs) || !Number.isFinite(params.nowMs)) {
    return true;
  }
  return params.nowMs - params.lastResyncAtMs >= throttle;
}

export function isRealtimeChannelFailureStatus(status: string): boolean {
  return status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED';
}

export function getNextRealtimeRetryDelayMs(attemptIndex: number): number | null {
  if (!Number.isInteger(attemptIndex) || attemptIndex < 0) return null;
  if (attemptIndex >= REALTIME_MAX_RETRIES) return null;
  return REALTIME_BACKOFF_DELAYS_MS[attemptIndex] ?? null;
}

export function shouldScheduleChannelRetry(params: {
  status: string;
  retryCount: number;
  isVisible: boolean;
  isOnline: boolean;
  isUnmounting: boolean;
}): { shouldRetry: boolean; delayMs: number | null } {
  if (params.isUnmounting || !params.isVisible || !params.isOnline) {
    return { shouldRetry: false, delayMs: null };
  }
  if (!isRealtimeChannelFailureStatus(params.status)) {
    return { shouldRetry: false, delayMs: null };
  }
  const delayMs = getNextRealtimeRetryDelayMs(params.retryCount);
  if (delayMs === null) {
    return { shouldRetry: false, delayMs: null };
  }
  return { shouldRetry: true, delayMs };
}

export function hasUnreadPartnerMessages(
  messages: readonly Pick<ChatMessage, 'senderId' | 'isRead' | 'isDeleted'>[],
  currentUserId: string
): boolean {
  if (!currentUserId) return false;
  return messages.some(
    (msg) => msg.senderId !== currentUserId && !msg.isRead && !msg.isDeleted
  );
}
