/**
 * Pure countdown calculation, dynamic duration scaling, color-state thresholds,
 * and SVG progress ring geometry for the circular Active Chat header timer.
 */

export const STANDARD_CHAT_DURATION_SECONDS = 600;
export const WARNING_THRESHOLD_SECONDS = 120;
export const CRITICAL_THRESHOLD_SECONDS = 30;
export const CIRCULAR_TIMER_RADIUS = 18;

export type CircularTimerTone = 'waiting' | 'normal' | 'warning' | 'critical';

/**
 * Formats integer remaining seconds into `MM:SS` (e.g., `08:08`, `01:45`, `00:00`).
 */
export function formatTimerMinutesSeconds(remainingSeconds: number): string {
  const safeSeconds = Number.isFinite(remainingSeconds)
    ? Math.max(0, Math.floor(remainingSeconds))
    : 0;
  const mins = Math.floor(safeSeconds / 60);
  const secs = safeSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Computes remaining seconds directly from wall-clock time (`expiresAt - nowMs`),
 * respecting falsy `timerStartedAt` (`null` / `undefined` — waiting for partner to join).
 */
export function computeRemainingChatSeconds(params: {
  expiresAt: number | string | null | undefined;
  timerStartedAt?: number | null;
  nowMs?: number;
}): { remainingSeconds: number; isWaiting: boolean } {
  if (
    !params.timerStartedAt ||
    !Number.isFinite(params.timerStartedAt) ||
    params.expiresAt === null ||
    params.expiresAt === undefined
  ) {
    return {
      remainingSeconds: STANDARD_CHAT_DURATION_SECONDS,
      isWaiting: true,
    };
  }

  const nowMs = params.nowMs ?? Date.now();
  const expiresMs =
    typeof params.expiresAt === 'number'
      ? params.expiresAt
      : typeof params.expiresAt === 'string'
        ? Date.parse(params.expiresAt)
        : Number.NaN;

  if (!Number.isFinite(expiresMs)) {
    return {
      remainingSeconds: 0,
      isWaiting: false,
    };
  }

  const remainingSeconds = Math.max(0, Math.ceil((expiresMs - nowMs) / 1000));
  return {
    remainingSeconds,
    isWaiting: false,
  };
}

/**
 * Resolves the total duration denominator in seconds for the circular progress ring:
 * - Uses 600s for a standard 10-minute chat.
 * - Dynamically scales upward when a chat has been extended so progress never exceeds 100%.
 */
export function resolveTotalDurationSeconds(params: {
  remainingSeconds: number;
  expiresAt: number | string | null | undefined;
  timerStartedAt?: number | null;
  observedMaxSeconds?: number;
}): number {
  const expiresMs =
    typeof params.expiresAt === 'number'
      ? params.expiresAt
      : typeof params.expiresAt === 'string'
        ? Date.parse(params.expiresAt)
        : Number.NaN;

  const spanSeconds =
    typeof params.timerStartedAt === 'number' &&
    Number.isFinite(params.timerStartedAt) &&
    Number.isFinite(expiresMs) &&
    expiresMs > params.timerStartedAt
      ? Math.ceil((expiresMs - params.timerStartedAt) / 1000)
      : 0;

  return Math.max(
    STANDARD_CHAT_DURATION_SECONDS,
    spanSeconds,
    Number.isFinite(params.remainingSeconds) ? Math.max(0, params.remainingSeconds) : 0,
    Number.isFinite(params.observedMaxSeconds ?? 0)
      ? Math.max(0, params.observedMaxSeconds ?? 0)
      : 0
  );
}

/**
 * Resolves dynamic color state:
 * - Waiting: subtle normal state before timer starts
 * - Normal (> 120s): cyan/sky
 * - Warning (<= 120s and > 30s): amber
 * - Critical (<= 30s): red with subtle pulse
 */
export function resolveCircularTimerTone(
  remainingSeconds: number,
  isWaiting: boolean
): CircularTimerTone {
  if (isWaiting) return 'waiting';
  if (remainingSeconds <= CRITICAL_THRESHOLD_SECONDS) return 'critical';
  if (remainingSeconds <= WARNING_THRESHOLD_SECONDS) return 'warning';
  return 'normal';
}

export interface CircularTimerMetrics {
  formattedTime: string;
  progress: number;
  circumference: number;
  /** Negative dash offset so the SVG arc (rotated -90deg) drains clockwise from 12 o'clock. */
  strokeDashoffset: number;
  tone: CircularTimerTone;
}

export function computeCircularTimerMetrics(params: {
  remainingSeconds: number;
  totalDurationSeconds: number;
  isWaiting?: boolean;
  radius?: number;
}): CircularTimerMetrics {
  const radius = params.radius ?? CIRCULAR_TIMER_RADIUS;
  const circumference = 2 * Math.PI * radius;
  const isWaiting = Boolean(params.isWaiting);
  const safeRemaining = Math.max(0, params.remainingSeconds);
  const safeTotal = Math.max(1, params.totalDurationSeconds);
  const progress = isWaiting ? 1 : Math.min(1, Math.max(0, safeRemaining / safeTotal));
  const strokeDashoffset = -(circumference * (1 - progress));
  const tone = resolveCircularTimerTone(safeRemaining, isWaiting);

  return {
    formattedTime: formatTimerMinutesSeconds(safeRemaining),
    progress,
    circumference,
    strokeDashoffset,
    tone,
  };
}
