import { memo } from 'react';
import {
  LIST_CIRCULAR_RING_RADIUS,
  computeCircularCountdownRingState,
} from '../utils/circularCountdownRingLogic';

export interface CircularCountdownRingProps {
  timerStartedAt?: number | string | null;
  expiresAt?: number | string | null;
  nowMs: number;
  status?: string | null;
  testId?: string;
}

/**
 * Compact circular countdown ring matching the chat room header timer style.
 * Purely driven by a parent-provided shared `nowMs` timestamp (zero per-row intervals).
 */
export const CircularCountdownRing = memo(function CircularCountdownRing({
  timerStartedAt,
  expiresAt,
  nowMs,
  status,
  testId,
}: CircularCountdownRingProps) {
  const {
    isWaiting,
    remainingSeconds,
    progress,
    circumference,
    strokeDashoffset,
    formattedTime,
    tone,
  } = computeCircularCountdownRingState({
    timerStartedAt,
    expiresAt,
    nowMs,
    status,
    radius: LIST_CIRCULAR_RING_RADIUS,
  });

  const ringStrokeClass =
    tone === 'waiting'
      ? 'stroke-slate-400/55 dark:stroke-sky-300/35'
      : tone === 'critical'
        ? 'stroke-rose-500 dark:stroke-rose-400'
        : tone === 'warning'
          ? 'stroke-amber-500 dark:stroke-amber-400'
          : 'stroke-cyan-500 dark:stroke-[#38BDF8]';

  const textColorClass =
    tone === 'waiting'
      ? 'text-slate-500 dark:text-sky-200/80'
      : tone === 'critical'
        ? 'text-rose-600 dark:text-rose-400'
        : tone === 'warning'
          ? 'text-amber-600 dark:text-amber-400'
          : 'text-cyan-700 dark:text-sky-300';

  const ariaLabel = isWaiting
    ? 'Karşı tarafın sohbete katılması bekleniyor — 10:00'
    : remainingSeconds <= 0
      ? 'Sohbet süresi doldu — 00:00'
      : `Kalan sohbet süresi: ${formattedTime}`;

  const shouldPulse = tone === 'critical' && remainingSeconds > 0;

  return (
    <div
      role="timer"
      aria-live="off"
      aria-label={ariaLabel}
      title={ariaLabel}
      data-testid={testId}
      data-waiting={isWaiting ? 'true' : 'false'}
      data-tone={tone}
      className={`w-10 h-10 p-1 rounded-full flex items-center justify-center relative shrink-0 bg-slate-100/90 dark:bg-[#101629] select-none overflow-hidden ${
        shouldPulse ? 'animate-pulse' : ''
      }`}
    >
      <svg
        viewBox="0 0 40 40"
        aria-hidden="true"
        className="absolute inset-0 w-full h-full -rotate-90 pointer-events-none"
      >
        <circle
          cx="20"
          cy="20"
          r={LIST_CIRCULAR_RING_RADIUS}
          fill="none"
          strokeWidth="2.6"
          className="stroke-slate-900/10 dark:stroke-white/15"
        />
        <circle
          cx="20"
          cy="20"
          r={LIST_CIRCULAR_RING_RADIUS}
          fill="none"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeOpacity={progress > 0 ? 1 : 0}
          strokeDasharray={circumference}
          strokeDashoffset={strokeDashoffset}
          className={`${ringStrokeClass} transition-[stroke-dashoffset,stroke] duration-500`}
        />
      </svg>
      <span
        className={`relative z-10 px-0.5 text-[9.5px] font-bold tabular-nums tracking-[-0.03em] leading-none whitespace-nowrap ${textColorClass}`}
      >
        {formattedTime}
      </span>
    </div>
  );
});
