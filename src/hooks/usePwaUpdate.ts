import { useCallback, useEffect, useRef, useState } from 'react';
import {
  UPDATE_CHECK_THROTTLE_MS,
  UPDATE_INITIAL_DELAY_MS,
  UPDATE_POLL_INTERVAL_MS,
  buildCacheBustedReloadUrl,
  isRemoteVersionNewer,
  parseVersionManifestPayload,
  shouldThrottleUpdateCheck,
  stripUpdateBustParamFromUrl,
} from '../utils/pwaUpdateLogic';

const CURRENT_APP_VERSION =
  typeof __APP_VERSION__ === 'string' ? __APP_VERSION__.trim() : '';

export function usePwaUpdate() {
  const [hasUpdate, setHasUpdate] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);

  const registrationRef = useRef<ServiceWorkerRegistration | null>(null);
  const waitingWorkerRef = useRef<ServiceWorker | null>(null);
  const remoteVersionRef = useRef<string | null>(null);
  const lastCheckedAtRef = useRef<number>(0);
  const inFlightRef = useRef<boolean>(false);
  const isUpdatingRef = useRef<boolean>(false);
  const userInitiatedUpdateRef = useRef<boolean>(false);
  const hadInitialControllerRef = useRef<boolean>(
    typeof navigator !== 'undefined' &&
      'serviceWorker' in navigator &&
      Boolean(navigator.serviceWorker.controller)
  );

  // Clean cache-busting query param (`?_u=...`) from URL immediately on load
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
    if (typeof window === 'undefined') return;

    let cancelled = false;
    const swSupported = 'serviceWorker' in navigator;

    const markUpdateAvailable = (worker?: ServiceWorker | null, version?: string | null) => {
      if (cancelled) return;
      if (worker) {
        waitingWorkerRef.current = worker;
      }
      if (version) {
        remoteVersionRef.current = version;
      }
      setHasUpdate(true);
    };

    const monitorInstallingWorker = (worker: ServiceWorker | null) => {
      if (!worker) return;
      worker.addEventListener('statechange', () => {
        if (cancelled) return;
        if (
          (worker.state === 'installed' || worker.state === 'activated') &&
          hadInitialControllerRef.current
        ) {
          markUpdateAvailable(worker.state === 'installed' ? worker : null);
        }
      });
    };

    const bindRegistration = (reg: ServiceWorkerRegistration) => {
      if (cancelled) return;
      registrationRef.current = reg;

      if (reg.waiting && navigator.serviceWorker.controller) {
        markUpdateAvailable(reg.waiting);
      }

      reg.addEventListener('updatefound', () => {
        monitorInstallingWorker(reg.installing);
      });
    };

    const handleControllerChange = () => {
      if (cancelled) return;
      if (userInitiatedUpdateRef.current) {
        // Reload is already orchestrated by applyUpdate() with cache-busting URL
        return;
      }
      // If a newer Service Worker took control via skipWaiting() while the app was open,
      // prompt the user cleanly instead of silently discarding their screen state.
      if (hadInitialControllerRef.current) {
        markUpdateAvailable(null);
      } else {
        hadInitialControllerRef.current = true;
      }
    };

    if (swSupported) {
      navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange);

      void navigator.serviceWorker
        .getRegistration('/')
        .then((reg) => {
          if (cancelled) return;
          if (reg) {
            bindRegistration(reg);
            return;
          }
          return navigator.serviceWorker
            .register('/sw.js', { scope: '/' })
            .then((newReg) => bindRegistration(newReg))
            .catch(() => {});
        })
        .catch(() => {});
    }

    const checkForUpdate = async (force = false) => {
      if (cancelled || isUpdatingRef.current || inFlightRef.current) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;

      const now = Date.now();
      if (!force && shouldThrottleUpdateCheck(lastCheckedAtRef.current, now, UPDATE_CHECK_THROTTLE_MS)) {
        return;
      }

      lastCheckedAtRef.current = now;
      inFlightRef.current = true;

      try {
        const swCheckPromise = (async () => {
          if (!swSupported) return;
          const reg =
            registrationRef.current ??
            (await navigator.serviceWorker.getRegistration('/').catch(() => null));
          if (!reg || cancelled) return;
          registrationRef.current = reg;
          await reg.update().catch(() => {});
          if (reg.waiting && navigator.serviceWorker.controller) {
            markUpdateAvailable(reg.waiting);
          }
        })();

        const versionCheckPromise = (async () => {
          if (!CURRENT_APP_VERSION) return;
          const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
          const timeoutId = controller ? window.setTimeout(() => controller.abort(), 10_000) : null;
          try {
            const response = await fetch(`/version.json?t=${Date.now()}`, {
              cache: 'no-store',
              headers: {
                'Cache-Control': 'no-cache',
                Pragma: 'no-cache',
              },
              signal: controller?.signal,
            });
            if (!response.ok) return;
            const data: unknown = await response.json();
            const parsed = parseVersionManifestPayload(data);
            if (parsed && isRemoteVersionNewer(CURRENT_APP_VERSION, parsed.version)) {
              markUpdateAvailable(null, parsed.version);
            }
          } finally {
            if (timeoutId !== null) {
              window.clearTimeout(timeoutId);
            }
          }
        })().catch(() => {
          // Network offline or transient fetch failure — ignore silently
        });

        await Promise.all([swCheckPromise, versionCheckPromise]);
      } finally {
        inFlightRef.current = false;
      }
    };

    const initialTimer = window.setTimeout(() => {
      void checkForUpdate(true);
    }, UPDATE_INITIAL_DELAY_MS);

    const interval = window.setInterval(() => {
      void checkForUpdate(false);
    }, UPDATE_POLL_INTERVAL_MS);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void checkForUpdate(false);
      }
    };

    const handlePageShow = () => {
      void checkForUpdate(false);
    };

    const handleFocus = () => {
      void checkForUpdate(false);
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pageshow', handlePageShow);
    window.addEventListener('focus', handleFocus);

    return () => {
      cancelled = true;
      window.clearTimeout(initialTimer);
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pageshow', handlePageShow);
      window.removeEventListener('focus', handleFocus);
      if (swSupported) {
        navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
      }
    };
  }, []);

  const reloadingRef = useRef<boolean>(false);

  const applyUpdate = useCallback(async () => {
    if (typeof window === 'undefined' || isUpdatingRef.current || reloadingRef.current) return;

    isUpdatingRef.current = true;
    userInitiatedUpdateRef.current = true;
    setIsUpdating(true);

    const triggerReloadOnce = () => {
      if (reloadingRef.current) return;
      reloadingRef.current = true;
      try {
        const nextUrl = buildCacheBustedReloadUrl(
          window.location.href,
          remoteVersionRef.current,
          Date.now()
        );
        window.location.replace(nextUrl);
      } catch {
        window.location.reload();
      }
    };

    try {
      // 1. Ask any waiting Service Worker to activate immediately and wait for controllerchange
      let waitingWorker = waitingWorkerRef.current ?? registrationRef.current?.waiting ?? null;
      if (waitingWorker && waitingWorker.state === 'redundant') {
        waitingWorker = null;
      }
      if (!waitingWorker && 'serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration('/').catch(() => null);
        if (reg) {
          registrationRef.current = reg;
          waitingWorker = reg.waiting ?? null;
        }
      }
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
          const onControllerChange = () => finish();
          const fallbackTimer = window.setTimeout(finish, 2_500);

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

      // 2. Delete old static caches WITHOUT unregistering the Service Worker
      // (Unregistering would destroy the user's iOS/Android Web Push subscription)
      if ('caches' in window) {
        const cacheKeys = await window.caches.keys();
        await Promise.all(cacheKeys.map((key) => window.caches.delete(key)));
      }
    } catch {
      // Proceed to fresh reload even if cache cleanup throws
    }

    // 3. Force a fresh reload bypassing iOS/Android PWA HTML cache
    triggerReloadOnce();
  }, []);

  const dismissUpdate = useCallback(() => {
    if (isUpdatingRef.current) return;
    setHasUpdate(false);
  }, []);

  return {
    hasUpdate,
    updateAvailable: hasUpdate,
    isUpdating,
    applyUpdate,
    dismissUpdate,
  };
}
