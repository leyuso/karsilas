import { type ReactNode, type TouchEvent, useCallback, useRef, useState } from 'react';
import { ArrowDown, Loader2 } from 'lucide-react';
import {
  PULL_REFRESH_ACTIVATION_SLOP_PX,
  PULL_REFRESH_THRESHOLD_PX,
  computePullDistance,
  getPullIndicatorState,
  isHorizontalSwipeDominant,
  shouldTriggerPullRefresh,
} from '../utils/pullToRefreshLogic';

interface PullToRefreshProps {
  onRefresh: () => Promise<void> | void;
  children: ReactNode;
  className?: string;
  contentClassName?: string;
  testId?: string;
  disabled?: boolean;
}

const MIN_SPINNER_DURATION_MS = 320;
const REFRESHING_INDICATOR_HEIGHT_PX = 48;

export function PullToRefresh({
  onRefresh,
  children,
  className = '',
  contentClassName = '',
  testId,
  disabled = false,
}: PullToRefreshProps) {
  const [pullDistance, setPullDistance] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  const containerRef = useRef<HTMLElement | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const gestureLockRef = useRef<'pull' | 'other' | null>(null);
  const pullDistanceRef = useRef<number>(0);
  const isRefreshingRef = useRef<boolean>(false);
  const lastRefreshedAtRef = useRef<number>(0);

  const resetGesture = useCallback(() => {
    touchStartRef.current = null;
    gestureLockRef.current = null;
    pullDistanceRef.current = 0;
    setIsDragging(false);
    setPullDistance(0);
  }, []);

  const handleTouchStart = useCallback(
    (e: TouchEvent<HTMLElement>) => {
      if (disabled || isRefreshingRef.current || e.touches.length !== 1) return;
      const container = containerRef.current;
      if (!container || container.scrollTop > 0) return;

      const touch = e.touches[0];
      touchStartRef.current = { x: touch.clientX, y: touch.clientY };
      gestureLockRef.current = null;
    },
    [disabled]
  );

  const handleTouchMove = useCallback(
    (e: TouchEvent<HTMLElement>) => {
      const start = touchStartRef.current;
      if (!start || disabled || isRefreshingRef.current || e.touches.length !== 1) return;

      const container = containerRef.current;
      if (!container || container.scrollTop > 0) {
        if (pullDistanceRef.current > 0 || gestureLockRef.current === 'pull') {
          resetGesture();
        } else {
          touchStartRef.current = null;
          gestureLockRef.current = null;
        }
        return;
      }

      const touch = e.touches[0];
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;

      if (gestureLockRef.current === null) {
        if (Math.hypot(dx, dy) < PULL_REFRESH_ACTIVATION_SLOP_PX) {
          return;
        }
        if (dy <= 0 || isHorizontalSwipeDominant(dx, dy)) {
          gestureLockRef.current = 'other';
          return;
        }
        gestureLockRef.current = 'pull';
        setIsDragging(true);
      }

      if (gestureLockRef.current !== 'pull') return;

      if (dy <= 0) {
        pullDistanceRef.current = 0;
        setPullDistance(0);
        return;
      }

      const damped = computePullDistance(dy);
      pullDistanceRef.current = damped;
      setPullDistance(damped);
    },
    [disabled, resetGesture]
  );

  const handleTouchEnd = useCallback(async () => {
    const releasedDistance = pullDistanceRef.current;
    touchStartRef.current = null;
    gestureLockRef.current = null;
    setIsDragging(false);

    if (
      !shouldTriggerPullRefresh({
        pullDistance: releasedDistance,
        isRefreshing: isRefreshingRef.current,
        lastRefreshedAtMs: lastRefreshedAtRef.current,
        nowMs: Date.now(),
      })
    ) {
      pullDistanceRef.current = 0;
      setPullDistance(0);
      return;
    }

    isRefreshingRef.current = true;
    setIsRefreshing(true);
    pullDistanceRef.current = REFRESHING_INDICATOR_HEIGHT_PX;
    setPullDistance(REFRESHING_INDICATOR_HEIGHT_PX);

    const startedAt = Date.now();
    try {
      await onRefresh();
    } catch {
      // Fail silently — never break the tab if a refresh call rejects
    } finally {
      const elapsed = Date.now() - startedAt;
      if (elapsed < MIN_SPINNER_DURATION_MS) {
        await new Promise((resolve) => window.setTimeout(resolve, MIN_SPINNER_DURATION_MS - elapsed));
      }
      lastRefreshedAtRef.current = Date.now();
      isRefreshingRef.current = false;
      setIsRefreshing(false);
      pullDistanceRef.current = 0;
      setPullDistance(0);
    }
  }, [onRefresh]);

  const indicator = getPullIndicatorState({
    pullDistance,
    isRefreshing,
    thresholdPx: PULL_REFRESH_THRESHOLD_PX,
  });

  const indicatorHeight = isRefreshing
    ? REFRESHING_INDICATOR_HEIGHT_PX
    : Math.min(72, Math.round(pullDistance));

  return (
    <main
      ref={containerRef}
      data-testid={testId}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={() => void handleTouchEnd()}
      onTouchCancel={resetGesture}
      className={`overscroll-y-contain ${className}`}
    >
      {indicator.phase !== 'idle' && (
        <div
          role="status"
          aria-live="polite"
          data-testid={testId ? `${testId}-indicator` : 'pull-to-refresh-indicator'}
          data-phase={indicator.phase}
          style={{ height: `${indicatorHeight}px` }}
          className={`flex items-center justify-center overflow-hidden shrink-0 ${
            isDragging ? '' : 'transition-[height] duration-200 ease-out'
          }`}
        >
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white dark:bg-[#101426] border border-slate-200 dark:border-[#00E5FF]/30 text-[11px] font-semibold text-cyan-700 dark:text-[#00E5FF] shadow-sm">
            {isRefreshing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" strokeWidth={2.3} aria-hidden="true" />
            ) : (
              <ArrowDown
                className={`w-3.5 h-3.5 shrink-0 transition-transform duration-150 ${
                  indicator.phase === 'ready' ? 'rotate-180' : 'rotate-0'
                }`}
                strokeWidth={2.3}
                aria-hidden="true"
              />
            )}
            <span>{indicator.label}</span>
          </span>
        </div>
      )}

      <div className={`min-h-full ${contentClassName}`}>{children}</div>
    </main>
  );
}
