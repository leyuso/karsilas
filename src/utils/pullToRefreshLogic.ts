export const PULL_REFRESH_DAMPING = 0.45;
export const PULL_REFRESH_MAX_PX = 96;
export const PULL_REFRESH_THRESHOLD_PX = 60;
export const PULL_REFRESH_COOLDOWN_MS = 2_000;
export const PULL_REFRESH_ACTIVATION_SLOP_PX = 6;

export type PullIndicatorPhase = 'idle' | 'pulling' | 'ready' | 'refreshing';

/**
 * Applies smooth rubber-band damping to a downward touch drag distance.
 */
export function computePullDistance(deltaY: number): number {
  if (!Number.isFinite(deltaY) || deltaY <= 0) return 0;
  return Math.min(deltaY * PULL_REFRESH_DAMPING, PULL_REFRESH_MAX_PX);
}

/**
 * Returns true when the gesture is predominantly horizontal (e.g. swipe-to-delete
 * on a list row) so vertical pull-to-refresh never hijacks horizontal swipes.
 */
export function isHorizontalSwipeDominant(dx: number, dy: number): boolean {
  return Math.abs(dx) > Math.abs(dy) * 0.85;
}

/**
 * Determines whether releasing a pull gesture should trigger an async refresh,
 * enforcing threshold, in-flight lock, and 2-second rate-limit cooldown.
 */
export function shouldTriggerPullRefresh(params: {
  pullDistance: number;
  isRefreshing: boolean;
  lastRefreshedAtMs: number;
  nowMs: number;
  thresholdPx?: number;
  cooldownMs?: number;
}): boolean {
  const {
    pullDistance,
    isRefreshing,
    lastRefreshedAtMs,
    nowMs,
    thresholdPx = PULL_REFRESH_THRESHOLD_PX,
    cooldownMs = PULL_REFRESH_COOLDOWN_MS,
  } = params;

  if (isRefreshing) return false;
  if (pullDistance < thresholdPx) return false;
  if (lastRefreshedAtMs > 0 && nowMs - lastRefreshedAtMs < cooldownMs) return false;
  return true;
}

/**
 * Resolves the pull indicator visual phase and exact Turkish label.
 */
export function getPullIndicatorState(params: {
  pullDistance: number;
  isRefreshing: boolean;
  thresholdPx?: number;
}): { phase: PullIndicatorPhase; label: string } {
  const { pullDistance, isRefreshing, thresholdPx = PULL_REFRESH_THRESHOLD_PX } = params;
  if (isRefreshing) {
    return { phase: 'refreshing', label: 'Yenileniyor...' };
  }
  if (pullDistance >= thresholdPx) {
    return { phase: 'ready', label: 'Bırak ve yenile' };
  }
  if (pullDistance > 0) {
    return { phase: 'pulling', label: 'Yenilemek için çek' };
  }
  return { phase: 'idle', label: '' };
}
