import { useCallback, useEffect, useRef, useState } from 'react';

const SW_UPDATE_POLL_INTERVAL_MS = 30 * 60 * 1000;

export function usePwaUpdate() {
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const waitingWorkerRef = useRef<ServiceWorker | null>(null);
  const reloadingRef = useRef(false);

  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;

    let cancelled = false;
    let activeRegistration: ServiceWorkerRegistration | null = null;

    const handleControllerChange = () => {
      if (reloadingRef.current) return;
      reloadingRef.current = true;
      window.location.reload();
    };

    const monitorInstallingWorker = (worker: ServiceWorker | null) => {
      if (!worker) return;
      worker.addEventListener('statechange', () => {
        if (cancelled) return;
        if (worker.state === 'installed' && navigator.serviceWorker.controller) {
          waitingWorkerRef.current = worker;
          setUpdateAvailable(true);
        }
      });
    };

    const bindRegistration = (reg: ServiceWorkerRegistration) => {
      if (cancelled) return;
      activeRegistration = reg;

      if (reg.waiting && navigator.serviceWorker.controller) {
        waitingWorkerRef.current = reg.waiting;
        setUpdateAvailable(true);
      }

      reg.addEventListener('updatefound', () => {
        monitorInstallingWorker(reg.installing);
      });
    };

    const checkUpdate = () => {
      if (cancelled || !activeRegistration) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void activeRegistration.update().catch(() => {});
    };

    navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange);

    void navigator.serviceWorker
      .getRegistration('/sw.js')
      .then((reg) => {
        if (cancelled) return;
        if (reg) {
          bindRegistration(reg);
          void reg.update().catch(() => {});
          return;
        }
        return navigator.serviceWorker
          .register('/sw.js')
          .then((newReg) => bindRegistration(newReg))
          .catch(() => {});
      })
      .catch(() => {});

    const interval = window.setInterval(checkUpdate, SW_UPDATE_POLL_INTERVAL_MS);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkUpdate();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibility);
      navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
    };
  }, []);

  const applyUpdate = useCallback(() => {
    const waiting = waitingWorkerRef.current;
    if (waiting) {
      waiting.postMessage({ type: 'SKIP_WAITING' });
      return;
    }
    window.location.reload();
  }, []);

  const dismissUpdate = useCallback(() => {
    setUpdateAvailable(false);
  }, []);

  return {
    updateAvailable,
    applyUpdate,
    dismissUpdate,
  };
}
