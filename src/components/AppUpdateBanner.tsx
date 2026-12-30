import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { RefreshCw, X } from 'lucide-react';
import {
  UPDATE_DISMISS_DURATION_MS,
  UPDATE_EVENT_THROTTLE_MS,
  UPDATE_INITIAL_DELAY_MS,
  UPDATE_POLL_INTERVAL_MS,
  extractProductionAssetUrlsFromDocument,
  hasAssetFingerprintChanged,
  isBannerDismissed,
  shouldThrottleCheck,
} from '../utils/appUpdateDetector';
import {
  buildCacheBustedReloadUrl,
  stripUpdateBustParamFromUrl,
} from '../utils/pwaUpdateLogic';

const CONTROLLER_CHANGE_FALLBACK_MS = 2_500;

export function AppUpdateBanner() {
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [dismissedUntil, setDismissedUntil] = useState<number | null>(null);

  const lastCheckedAtRef = useRef<number>(0);
  const inFlightRef = useRef<boolean>(false);
  const isUpdatingRef = useRef<boolean>(false);
  const reloadingRef = useRef<boolean>(false);
  const waitingWorkerRef = useRef<ServiceWorker | null>(null);
  const boundRegistrationsRef = useRef<WeakSet<ServiceWorkerRegistration>>(new WeakSet());
  const dismissTimerRef = useRef<number | null>(null);

  // Clean cache-busting query param (`?_u=...`) from URL immediately after update reload
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const cleaned = stripUpdateBustParamFromUrl(window.location.href);
    if (cleaned) {
      try {
        window.history.replaceState(window.history.state, '', cleaned);
      } catch {
        // ignore history API errors in restricted contexts
      }
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    const runningAssetUrls = extractProductionAssetUrlsFromDocument(document);
    // Activate only in production when hashed `/assets/` URLs exist in the running document
    if (runningAssetUrls.length === 0) {
      return;
    }

    let cancelled = false;

    const flagUpdateAvailable = (worker?: ServiceWorker | null) => {
      if (cancelled || reloadingRef.current) return;
      if (worker) {
        waitingWorkerRef.current = worker;
      }
      setUpdateAvailable(true);
    };

    const monitorRegistration = (reg: ServiceWorkerRegistration) => {
      if (cancelled) return;

      if (reg.waiting && navigator.serviceWorker.controller) {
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

    const getSwRegistration = async (): Promise<ServiceWorkerRegistration | null> => {
      if (!('serviceWorker' in navigator)) return null;
      return (
        (await navigator.serviceWorker.getRegistration('/').catch(() => null)) ??
        (await navigator.serviceWorker.getRegistration().catch(() => null)) ??
        null
      );
    };

    const checkForUpdate = async (bypassThrottle = false) => {
      if (cancelled || isUpdatingRef.current || reloadingRef.current || inFlightRef.current) return;

      const now = Date.now();
      if (
        !bypassThrottle &&
        shouldThrottleCheck(lastCheckedAtRef.current, now, UPDATE_EVENT_THROTTLE_MS)
      ) {
        return;
      }

      lastCheckedAtRef.current = now;
      inFlightRef.current = true;

      try {
        // Primary layer: Fetch fresh /index.html?_upd=... with cache: 'no-store' and parse with DOMParser
        const htmlCheckPromise = (async () => {
          const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
          const timeoutId = controller ? window.setTimeout(() => controller.abort(), 10_000) : null;
          try {
            const response = await fetch(`${window.location.origin}/index.html?_upd=${Date.now()}`, {
              cache: 'no-store',
              headers: {
                'Cache-Control': 'no-cache, no-store, must-revalidate',
                Pragma: 'no-cache',
              },
              signal: controller?.signal,
            });
            if (!response.ok || cancelled) return;
            const html = await response.text();
            if (!html || cancelled) return;

            const parsedDoc = new DOMParser().parseFromString(html, 'text/html');
            const liveAssetUrls = extractProductionAssetUrlsFromDocument(parsedDoc);

            if (hasAssetFingerprintChanged(runningAssetUrls, liveAssetUrls)) {
              flagUpdateAvailable(null);
            }
          } catch {
            // Offline or transient network hiccup — fail silently
          } finally {
            if (timeoutId !== null) {
              window.clearTimeout(timeoutId);
            }
          }
        })();

        // Secondary layer: Service Worker registration update check
        const swCheckPromise = (async () => {
          if (!('serviceWorker' in navigator)) return;
          try {
            const reg = await getSwRegistration();
            if (!reg || cancelled) return;
            monitorRegistration(reg);
            await reg.update().catch(() => {});
            if (reg.waiting && navigator.serviceWorker.controller) {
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

    // 1. Check 2 seconds after mount
    const initialTimer = window.setTimeout(() => {
      void checkForUpdate(true);
    }, UPDATE_INITIAL_DELAY_MS);

    // 2. Check every 30 seconds while visible (pauses automatically when backgrounded)
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void checkForUpdate(false);
      }
    }, UPDATE_POLL_INTERVAL_MS);

    // 3. Check on resume / visibility / focus / bfcache pageshow / online (10s throttle)
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void checkForUpdate(false);
      }
    };

    const handleFocus = () => {
      void checkForUpdate(false);
    };

    const handlePageShow = () => {
      void checkForUpdate(false);
    };

    const handleOnline = () => {
      void checkForUpdate(false);
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('pageshow', handlePageShow);
    window.addEventListener('online', handleOnline);

    return () => {
      cancelled = true;
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('pageshow', handlePageShow);
      window.removeEventListener('online', handleOnline);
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

  const triggerReloadOnce = useCallback(() => {
    if (typeof window === 'undefined' || reloadingRef.current) return;
    reloadingRef.current = true;
    try {
      const nextUrl = buildCacheBustedReloadUrl(window.location.href, null, Date.now());
      window.location.replace(nextUrl);
    } catch {
      window.location.reload();
    }
  }, []);

  const handleApplyUpdate = useCallback(async () => {
    if (typeof window === 'undefined' || isUpdatingRef.current || reloadingRef.current) return;

    isUpdatingRef.current = true;
    setIsUpdating(true);

    try {
      // 1. Resolve waiting Service Worker (checking root scope '/' first)
      let waitingWorker = waitingWorkerRef.current;
      if (waitingWorker && waitingWorker.state === 'redundant') {
        waitingWorker = null;
      }
      if (!waitingWorker && 'serviceWorker' in navigator) {
        try {
          const reg =
            (await navigator.serviceWorker.getRegistration('/').catch(() => null)) ??
            (await navigator.serviceWorker.getRegistration().catch(() => null));
          waitingWorker = reg?.waiting ?? null;
        } catch {
          // ignore
        }
      }

      // 2. If a waiting worker exists, post SKIP_WAITING and reload ONLY ONCE after controllerchange
      // (with a safe fallback timeout so the button never hangs if the worker already activated).
      if (waitingWorker && 'serviceWorker' in navigator) {
        await new Promise<void>((resolve) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            window.clearTimeout(fallbackTimer);
            navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
            resolve();
          };
          const onControllerChange = () => {
            finish();
          };
          const fallbackTimer = window.setTimeout(finish, CONTROLLER_CHANGE_FALLBACK_MS);

          navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);
          try {
            waitingWorker.postMessage({ type: 'SKIP_WAITING' });
          } catch {
            finish();
          }
        });

        triggerReloadOnce();
        return;
      }

      // 3. HTML/version mismatch without a waiting SW: clear Cache Storage ONLY (never localStorage/cookies)
      if ('caches' in window) {
        try {
          const keys = await caches.keys();
          await Promise.all(keys.map((key) => caches.delete(key)));
        } catch {
          // proceed cleanly even if Cache Storage fails
        }
      }
    } catch {
      // fall through to reload
    }

    triggerReloadOnce();
  }, [triggerReloadOnce]);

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

  if (
    typeof document === 'undefined' ||
    !document.body ||
    !updateAvailable ||
    isBannerDismissed(dismissedUntil, Date.now())
  ) {
    return null;
  }

  return createPortal(
    <div
      role="status"
      aria-live="polite"
      data-testid="app-update-banner"
      className="fixed top-0 left-0 right-0 z-[99999] pt-[max(env(safe-area-inset-top),0.5rem)] px-3 pointer-events-none flex justify-center animate-toast-enter"
    >
      <div className="pointer-events-auto w-full max-w-[410px] rounded-2xl bg-white dark:bg-[#101426] border border-slate-200 dark:border-[#00E5FF]/40 px-3 py-2.5 flex items-center justify-between gap-2 shadow-xl shadow-slate-900/15 dark:shadow-black/80">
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
              Güncel sürüm için tek dokunuşla yenile.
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
    </div>,
    document.body
  );
}
