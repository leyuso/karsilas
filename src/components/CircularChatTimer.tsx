import { memo, useEffect, useRef, useState } from 'react';
import type { ChatTimerPhase } from '../services/chatV2Service';
import {
  CIRCULAR_TIMER_RADIUS,
  computeCircularTimerMetrics,
  computeRemainingChatSeconds,
  resolveTotalDurationSeconds,
} from '../utils/circularChatTimerLogic';
import { getServerNowMs } from '../utils/serverClock';

export interface CircularChatTimerProps {
  matchId: string;
  expiresAt: number | null;
  timerStartedAt?: number | null;
  phase: ChatTimerPhase;
  onClick?: () => void;
  title?: string;
}

/**
 * Circular Active Chat header countdown timer matching the exact circular size
 * of the adjacent Theme and Options buttons (`w-9 h-9` / `rounded-full`).
 * - Self-syncs every 1 second from wall-clock time (`expiresAt - Date.now()`)
 *   and re-syncs immediately on `visibilitychange` when returning to foreground.
 * - Renders an SVG progress ring draining smoothly clockwise from 12 o'clock.
 */
export const CircularChatTimer = memo(function CircularChatTimer({
  matchId,
  expiresAt,
  timerStartedAt,
  phase,
  onClick,
  title,
}: CircularChatTimerProps) {
  const [nowMs, setNowMs] = useState(() => getServerNowMs());
  const observedMaxRef = useRef<{ matchId: string; maxSeconds: number }>({
    matchId,
    maxSeconds: 600,
  });

  useEffect(() => {
    const syncNow = () => setNowMs(getServerNowMs());
    syncNow();

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        syncNow();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);

    if (!timerStartedAt || expiresAt == null || phase === 'expired') {
      return () => {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      };
    }

    const intervalId = window.setInterval(() => {
      if (document.hidden) return;
      syncNow();
    }, 1000);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [matchId, expiresAt, timerStartedAt, phase]);

  const { remainingSeconds, isWaiting } =
    phase === 'expired'
      ? { remainingSeconds: 0, isWaiting: false }
      : computeRemainingChatSeconds({
          expiresAt,
          timerStartedAt,
          nowMs,
        });

  if (observedMaxRef.current.matchId !== matchId) {
    observedMaxRef.current = { matchId, maxSeconds: 600 };
  }
  if (remainingSeconds > observedMaxRef.current.maxSeconds) {
    observedMaxRef.current.maxSeconds = remainingSeconds;
  }

  const totalDurationSeconds = resolveTotalDurationSeconds({
    remainingSeconds,
    expiresAt,
    timerStartedAt,
    observedMaxSeconds: observedMaxRef.current.maxSeconds,
  });

  const { formattedTime, progress, circumference, strokeDashoffset, tone } =
    computeCircularTimerMetrics({
      remainingSeconds,
      totalDurationSeconds,
      isWaiting,
      radius: CIRCULAR_TIMER_RADIUS,
    });

  const ringStrokeColor =
    tone === 'critical'
      ? '#EF4444'
      : tone === 'warning'
        ? '#F59E0B'
        : '#38BDF8';

  const textColorClass =
    tone === 'critical'
      ? 'text-red-600 dark:text-red-400'
      : tone === 'warning'
        ? 'text-amber-600 dark:text-amber-400'
        : tone === 'waiting'
          ? 'text-slate-600 dark:text-sky-300/90'
          : 'text-sky-600 dark:text-sky-300';

  const ariaLabel = isWaiting
    ? 'Karşı tarafın sohbete katılması bekleniyor — 10:00'
    : remainingSeconds <= 0
      ? 'Sohbet süresi doldu'
      : `Kalan sohbet süresi: ${formattedTime}`;

  const containerClass = `w-10 h-10 p-1 rounded-full flex items-center justify-center relative shrink-0 bg-slate-100/90 dark:bg-white/[0.06] select-none overflow-hidden ${
    tone === 'critical' ? 'animate-pulse' : ''
  } ${onClick ? 'cursor-pointer hover:brightness-110 transition-all' : ''}`;

  const content = (
    <>
      <svg
        viewBox="0 0 42 42"
        aria-hidden="true"
        className="absolute inset-0 w-full h-full -rotate-90 pointer-events-none"
      >
        <circle
          cx="21"
          cy="21"
          r={CIRCULAR_TIMER_RADIUS}
          fill="none"
          strokeWidth="2.4"
          className="stroke-slate-900/10 dark:stroke-white/15"
        />
        <circle
          cx="21"
          cy="21"
          r={CIRCULAR_TIMER_RADIUS}
          fill="none"
          strokeWidth="2.4"
          strokeLinecap="round"
          stroke={ringStrokeColor}
          strokeOpacity={progress > 0 ? 1 : 0}
          strokeDasharray={circumference}
          strokeDashoffset={strokeDashoffset}
          className="transition-[stroke-dashoffset] duration-1000 linear"
        />
      </svg>
      <span
        className={`relative z-10 px-0.5 text-[9.5px] font-bold tabular-nums tracking-[-0.03em] leading-none whitespace-nowrap ${textColorClass}`}
      >
        {formattedTime}
      </span>
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        title={title ?? ariaLabel}
        aria-label={ariaLabel}
        data-testid="chat-ttl-countdown"
        data-phase={phase}
        data-tone={tone}
        data-urgent={tone === 'warning' || tone === 'critical' ? 'true' : 'false'}
        className={containerClass}
      >
        {content}
      </button>
    );
  }

  return (
    <div
      role="timer"
      aria-live="off"
      title={title ?? ariaLabel}
      aria-label={ariaLabel}
      data-testid="chat-ttl-countdown"
      data-phase={phase}
      data-tone={tone}
      data-urgent={tone === 'warning' || tone === 'critical' ? 'true' : 'false'}
      className={containerClass}
    >
      {content}
    </div>
  );
});
