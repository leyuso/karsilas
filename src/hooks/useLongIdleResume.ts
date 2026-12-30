import { useEffect, useRef } from 'react';
import {
  evaluateLongIdleResume,
  LONG_IDLE_THRESHOLD_MS,
} from '../utils/startupPerformance';

export interface UseLongIdleResumeOptions {
  enabled: boolean;
  thresholdMs?: number;
  debounceMs?: number;
  onLongIdleResume: (info: { hiddenDurationMs: number; source: 'visibility' | 'online' | 'pageshow' }) => Promise<void> | void;
}

/**
 * Tracks `lastHiddenAt` across `document.visibilitychange`, `window.pagehide`,
 * `window.pageshow`, and `window.online`. When the app returns to foreground after
 * being hidden for longer than `thresholdMs` (default 120000ms / 2 minutes), invokes
 * `onLongIdleResume` once (debounced & single-flight) so session refresh, stale
 * Realtime channel teardown/re-subscribe, and active-view refresh run cleanly without
 * duplicate listeners or leaks.
 */
export function useLongIdleResume({
  enabled,
  thresholdMs = LONG_IDLE_THRESHOLD_MS,
  debounceMs = 350,
  onLongIdleResume,
}: UseLongIdleResumeOptions): void {
  const onLongIdleResumeRef = useRef(onLongIdleResume);
  onLongIdleResumeRef.current = onLongIdleResume;

  const lastHiddenAtRef = useRef<number | null>(null);
  const recoveryInFlightRef = useRef<boolean>(false);
  const debounceTimerRef = useRef<number | null>(null);
  const lastRecoveredAtRef = useRef<number>(0);

  useEffect(() => {
    if (!enabled) {
      lastHiddenAtRef.current = null;
      return;
    }
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    const markHidden = () => {
      if (lastHiddenAtRef.current === null) {
        lastHiddenAtRef.current = Date.now();
      }
    };

    const scheduleRecoveryCheck = (
      source: 'visibility' | 'online' | 'pageshow',
      persistedPageShow = false
    ) => {
      const nowMs = Date.now();
      const decision = evaluateLongIdleResume({
        lastHiddenAt: lastHiddenAtRef.current,
        nowMs,
        isHidden: document.visibilityState === 'hidden',
        isOnline: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
        persistedPageShow,
        thresholdMs,
      });

      if (!decision.shouldRun) return;

      // Clear hidden timestamp once foregrounded so short subsequent focus/online events do not re-trigger
      lastHiddenAtRef.current = null;

      if (!decision.isLongIdle) return;
      if (recoveryInFlightRef.current) return;
      if (nowMs - lastRecoveredAtRef.current < 3_000) return;

      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }

      debounceTimerRef.current = window.setTimeout(() => {
        debounceTimerRef.current = null;
        if (document.visibilityState === 'hidden') return;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
        if (recoveryInFlightRef.current) return;

        recoveryInFlightRef.current = true;
        lastRecoveredAtRef.current = Date.now();
        void Promise.resolve(
          onLongIdleResumeRef.current({
            hiddenDurationMs: decision.hiddenDurationMs,
            source,
          })
        )
          .catch(() => undefined)
          .finally(() => {
            recoveryInFlightRef.current = false;
          });
      }, debounceMs);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        markHidden();
      } else {
        scheduleRecoveryCheck('visibility');
      }
    };

    const handlePageHide = () => {
      markHidden();
    };

    const handlePageShow = (event: PageTransitionEvent) => {
      scheduleRecoveryCheck('pageshow', Boolean(event.persisted));
    };

    const handleOnline = () => {
      scheduleRecoveryCheck('online');
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('pageshow', handlePageShow);
    window.addEventListener('online', handleOnline);

    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('pageshow', handlePageShow);
      window.removeEventListener('online', handleOnline);
    };
  }, [enabled, thresholdMs, debounceMs]);
}
