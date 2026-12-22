/**
 * Pure countdown progress, duration, formatting, and color-threshold logic
 * for the compact `CircularCountdownRing` used in the "Sohbetler" chat list.
 */

export const LIST_DEFAULT_CHAT_DURATION_MS = 600_000; // 10 minutes
export const LIST_WARNING_THRESHOLD_SECONDS = 120; // <= 120s && > 60s -> amber
export const LIST_CRITICAL_THRESHOLD_SECONDS = 60; // <= 60s -> red/rose
export const LIST_CIRCULAR_RING_RADIUS = 17;

export type CircularCountdownRingTone = 'waiting' | 'normal' | 'warning' | 'critical';

export interface CircularCountdownRingState {
  isWaiting: boolean;
  totalMs: number;
  remainingMs: number;
  remainingSeconds: number;
  progress: number;
  circumference: number;
  /** Negative offset so the `-rotate-90` SVG arc drains clockwise from 12 o'clock. */
  strokeDashoffset: number;
  formattedTime: string;
  tone: CircularCountdownRingTone;
}

function parseTimestampMs(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? value : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    let parsed = Date.parse(trimmed);
    if (!Number.isFinite(parsed)) {
      const normalized = trimmed
        .replace(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2})/, '$1T$2')
        .replace(/([+-]\d{2})$/, '$1:00');
      parsed = Date.parse(normalized);
    }
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

export function formatRingMinutesSeconds(remainingSeconds: number): string {
  const safeSeconds = Number.isFinite(remainingSeconds)
    ? Math.max(0, Math.floor(remainingSeconds))
    : 0;
  const mins = Math.floor(safeSeconds / 60);
  const secs = safeSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function computeCircularCountdownRingState(params: {
  timerStartedAt?: number | string | null;
  expiresAt?: number | string | null;
  nowMs: number;
  status?: string | null;
  radius?: number;
}): CircularCountdownRingState {
  const radius = params.radius ?? LIST_CIRCULAR_RING_RADIUS;
  const circumference = 2 * Math.PI * radius;

  if (params.status === 'expired') {
    return {
      isWaiting: false,
      totalMs: LIST_DEFAULT_CHAT_DURATION_MS,
      remainingMs: 0,
      remainingSeconds: 0,
      progress: 0,
      circumference,
      strokeDashoffset: -circumference,
      formattedTime: '00:00',
      tone: 'critical',
    };
  }

  const startedMs = parseTimestampMs(params.timerStartedAt);
  const expiresMs = parseTimestampMs(params.expiresAt);

  // Waiting for both participants to join: full muted ring showing 10:00, no countdown
  if (startedMs === null || expiresMs === null) {
    return {
      isWaiting: true,
      totalMs: LIST_DEFAULT_CHAT_DURATION_MS,
      remainingMs: LIST_DEFAULT_CHAT_DURATION_MS,
      remainingSeconds: Math.floor(LIST_DEFAULT_CHAT_DURATION_MS / 1000),
      progress: 1,
      circumference,
      strokeDashoffset: 0,
      formattedTime: '10:00',
      tone: 'waiting',
    };
  }

  const totalMs = Math.max(expiresMs - startedMs, LIST_DEFAULT_CHAT_DURATION_MS);
  const remainingMs = Math.max(0, expiresMs - params.nowMs);
  const progress = Math.max(0, Math.min(1, remainingMs / totalMs));
  const remainingSeconds = remainingMs === 0 ? 0 : Math.ceil(remainingMs / 1000);
  const strokeDashoffset = -(circumference * (1 - progress));

  const tone: CircularCountdownRingTone =
    remainingSeconds <= LIST_CRITICAL_THRESHOLD_SECONDS
      ? 'critical'
      : remainingSeconds <= LIST_WARNING_THRESHOLD_SECONDS
        ? 'warning'
        : 'normal';

  return {
    isWaiting: false,
    totalMs,
    remainingMs,
    remainingSeconds,
    progress,
    circumference,
    strokeDashoffset,
    formattedTime: formatRingMinutesSeconds(remainingSeconds),
    tone,
  };
}
