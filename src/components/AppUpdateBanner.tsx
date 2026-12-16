import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import {
  UPDATE_DISMISS_DURATION_MS,
  UPDATE_FOREGROUND_THROTTLE_MS,
  UPDATE_INITIAL_DELAY_MS,
  UPDATE_POLL_INTERVAL_MS,
  extractModuleScriptSrc,
  hasBuildScriptChanged,
  isBannerDismissed,
  isProductionHashedModuleScript,
  shouldThrottleCheck,
} from '../utils/appUpdateDetector';

function getCurrentModuleScriptSrc(): string | null {
  if (typeof document === 'undefined') return null;
  const scriptEl = document.querySelector('script[type="module"][src]');
  return scriptEl?.getAttribute('src')?.trim() || null;
}

export function AppUpdateBanner() {
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [dismissedUntil, setDismissedUntil] = useState<number | null>(null);

  const lastCheckedAtRef = useRef<number>(0);
  const inFlightRef = useRef<boolean>(false);
  const isUpdatingRef = useRef<boolean>(false);
  const waitingWorkerRef = useRef<ServiceWorker | null>(null);
  const boundRegistrationsRef = useRef<WeakSet<ServiceWorkerRegistration>>(new WeakSet());
  const dismissTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    const currentScriptSrc = getCurrentModuleScriptSrc();
    if (!isProductionHashedModuleScript(currentScriptSrc)) {
      return;
    }

    let cancelled = false;

    const flagUpdateAvailable = (worker?: ServiceWorker | null) => {
      if (cancelled) return;
      if (worker) {
        waitingWorkerRef.current = worker;
      }
      setUpdateAvailable(true);
    };

    const monitorRegistration = (reg: ServiceWorkerRegistration) => {
      if (cancelled) return;

      if (reg.waiting) {
        flagUpdateAvailable(reg.waiting);
      }

      if (boundRegistrationsRef.current.has(reg)) return;
      boundRegistrationsRef.current.add(reg);

      reg.addEventListener('updatefound', () => {
        const installing = reg.installing;
        if (!installing) return;
        installing.addEventListener('statechange', () => {
          if (cancelled) return;
          if (installing.state === 'installed' && navigator.serviceWorker.controller) {
            flagUpdateAvailable(installing);
          }
        });
      });
    };

    const checkForUpdate = async (bypassThrottle = false) => {
      if (cancelled || isUpdatingRef.current || inFlightRef.current) return;

      const now = Date.now();
      if (
        !bypassThrottle &&
        shouldThrottleCheck(lastCheckedAtRef.current, now, UPDATE_FOREGROUND_THROTTLE_MS)
      ) {
        return;
      }

      lastCheckedAtRef.current = now;
      inFlightRef.current = true;

      try {
        // Layer 1: Fresh build hash detection via cache-busted /index.html
        const htmlCheckPromise = (async () => {
          try {
            const response = await fetch(`${window.location.origin}/index.html?v=${Date.now()}`, {
              cache: 'no-store',
              headers: {
                'Cache-Control': 'no-cache',
              },
            });
            if (!response.ok || cancelled) return;
            const html = await response.text();
            const fetchedScriptSrc = extractModuleScriptSrc(html);
            if (hasBuildScriptChanged(currentScriptSrc, fetchedScriptSrc)) {
              flagUpdateAvailable(null);
            }
          } catch {
            // Offline or transient network error — fail silently
          }
        })();

        // Layer 2: Service Worker update check (if registered)
        const swCheckPromise = (async () => {
          if (!('serviceWorker' in navigator)) return;
          try {
            const reg = await navigator.serviceWorker.getRegistration();
            if (!reg || cancelled) return;
            monitorRegistration(reg);
            await reg.update().catch(() => {});
            if (reg.waiting) {
              flagUpdateAvailable(reg.waiting);
            }
          } catch {
            // Ignore restricted or offline SW errors
          }
        })();

        await Promise.all([htmlCheckPromise, swCheckPromise]);
      } finally {
        inFlightRef.current = false;
      }
    };

    // Initial check 5 seconds after mount
    const initialTimer = window.setTimeout(() => {
      void checkForUpdate(true);
    }, UPDATE_INITIAL_DELAY_MS);

    // Background interval every 3 minutes
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void checkForUpdate(false);
      }
    }, UPDATE_POLL_INTERVAL_MS);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void checkForUpdate(false);
      }
    };

    const handleFocus = () => {
      void checkForUpdate(false);
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleFocus);

    return () => {
      cancelled = true;
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleFocus);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (dismissTimerRef.current !== null) {
        window.clearTimeout(dismissTimerRef.current);
        dismissTimerRef.current = null;
      }
    };
  }, []);

  const handleApplyUpdate = useCallback(async () => {
    if (typeof window === 'undefined' || isUpdatingRef.current) return;

    isUpdatingRef.current = true;
    setIsUpdating(true);

    try {
      // 1. Activate any waiting Service Worker without unregistering it
      let waitingWorker = waitingWorkerRef.current;
      if (!waitingWorker && 'serviceWorker' in navigator) {
        try {
          const reg = await navigator.serviceWorker.getRegistration();
          waitingWorker = reg?.waiting ?? null;
        } catch {
          // ignore
        }
      }
      if (waitingWorker) {
        waitingWorker.postMessage({ type: 'SKIP_WAITING' });
        await new Promise((resolve) => window.setTimeout(resolve, 150));
      }

      // 2. Clear static Cache Storage ONLY (never touch localStorage, sessionStorage, or cookies)
      if ('caches' in window) {
        try {
          const keys = await caches.keys();
          await Promise.all(keys.map((key) => caches.delete(key)));
        } catch {
          // proceed cleanly even if Cache Storage is unavailable
        }
      }
    } catch {
      // always fall through to reload
    }

    window.location.reload();
  }, []);

  const handleDismiss = useCallback(() => {
    if (isUpdatingRef.current) return;
    const until = Date.now() + UPDATE_DISMISS_DURATION_MS;
    setDismissedUntil(until);

    if (dismissTimerRef.current !== null) {
      window.clearTimeout(dismissTimerRef.current);
    }
    dismissTimerRef.current = window.setTimeout(() => {
      setDismissedUntil(null);
      dismissTimerRef.current = null;
    }, UPDATE_DISMISS_DURATION_MS);
  }, []);

  if (!updateAvailable || isBannerDismissed(dismissedUntil, Date.now())) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="app-update-banner"
      className="fixed top-0 inset-x-0 z-50 pt-[env(safe-area-inset-top)] px-3 pointer-events-none flex justify-center animate-toast-enter"
    >
      <div className="pointer-events-auto mt-2.5 w-full max-w-[410px] rounded-2xl bg-white dark:bg-[#101426] border border-slate-200 dark:border-[#00E5FF]/35 px-3 py-2.5 flex items-center justify-between gap-2 shadow-xl shadow-slate-900/15 dark:shadow-black/75">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-cyan-50 dark:bg-[#00E5FF]/12 border border-cyan-200/80 dark:border-[#00E5FF]/25 flex items-center justify-center shrink-0">
            <RefreshCw
              className={`w-4 h-4 text-cyan-600 dark:text-[#00E5FF] ${
                isUpdating ? 'animate-spin' : ''
              }`}
              strokeWidth={2.3}
              aria-hidden="true"
            />
          </div>
          <div className="min-w-0">
            <p className="text-[13px] font-bold text-slate-900 dark:text-[#F8FAFC] leading-tight">
              Yeni sürüm hazır
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-300 leading-tight mt-0.5">
              Yenilikler için tek dokunuşla güncelle.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            data-testid="app-update-apply-btn"
            disabled={isUpdating}
            onClick={() => void handleApplyUpdate()}
            className="min-h-[34px] px-3 rounded-xl bg-neon-gradient hover:brightness-110 active:scale-[0.98] text-white text-[12px] font-bold tracking-tight transition-all disabled:opacity-75 cursor-pointer disabled:cursor-wait inline-flex items-center justify-center whitespace-nowrap"
          >
            {isUpdating ? 'Güncelleniyor...' : 'Güncelle'}
          </button>

          <button
            type="button"
            data-testid="app-update-dismiss-btn"
            disabled={isUpdating}
            onClick={handleDismiss}
            aria-label="Kapat"
            className="w-7 h-7 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:text-[#94A3B8] dark:hover:text-white dark:hover:bg-white/[0.08] flex items-center justify-center transition-colors disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
          >
            <X className="w-3.5 h-3.5" strokeWidth={2.2} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
