import { useCallback, useEffect, useState } from 'react';
import {
  PWA_BANNER_DELAY_MS,
  detectAndroidDevice,
  detectIOSDevice,
  detectMobileBrowser,
  isDismissCooldownActive,
  isStandaloneDisplayMode,
  loadDismissedTimestamp,
  resolveInstallBannerMode,
  saveDismissedTimestamp,
  type PWAInstallBannerMode,
} from '../services/pwaInstallService';
import {
  getDeferredInstallPrompt,
  hasPWAInstalledEventFired,
  initPWAInstallCapture,
  subscribePWAInstall,
  triggerNativePWAInstall,
  type BeforeInstallPromptEvent,
} from '../utils/pwaInstall';

export type { BeforeInstallPromptEvent };

export function initPWAInstallPromptListener(): void {
  initPWAInstallCapture();
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(() =>
    getDeferredInstallPrompt()
  );
  const [isInstalled, setIsInstalled] = useState<boolean>(() => {
    if (hasPWAInstalledEventFired()) return true;
    if (typeof window === 'undefined') return false;
    return isStandaloneDisplayMode({
      matchMediaStandalone: window.matchMedia?.('(display-mode: standalone)').matches,
      navigatorStandalone: (window.navigator as unknown as { standalone?: boolean }).standalone,
    });
  });
  const [isIOS, setIsIOS] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return detectIOSDevice(window.navigator.userAgent, window.navigator.maxTouchPoints);
  });
  const [isAndroid, setIsAndroid] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return detectAndroidDevice(window.navigator.userAgent);
  });
  const [isMobile, setIsMobile] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return detectMobileBrowser(
      window.navigator.userAgent,
      window.navigator.maxTouchPoints,
      window.innerWidth
    );
  });
  const [isDismissed, setIsDismissed] = useState<boolean>(() =>
    isDismissCooldownActive(loadDismissedTimestamp())
  );
  const [isDelayElapsed, setIsDelayElapsed] = useState(false);

  useEffect(() => {
    initPWAInstallCapture();

    const mediaQuery = window.matchMedia?.('(display-mode: standalone)');
    const syncEnvironment = () => {
      setIsInstalled(
        hasPWAInstalledEventFired() ||
          isStandaloneDisplayMode({
            matchMediaStandalone: mediaQuery?.matches,
            navigatorStandalone: (window.navigator as unknown as { standalone?: boolean })
              .standalone,
          })
      );
      setIsIOS(detectIOSDevice(window.navigator.userAgent, window.navigator.maxTouchPoints));
      setIsAndroid(detectAndroidDevice(window.navigator.userAgent));
      setIsMobile(
        detectMobileBrowser(
          window.navigator.userAgent,
          window.navigator.maxTouchPoints,
          window.innerWidth
        )
      );
      setDeferredPrompt(getDeferredInstallPrompt());
    };

    syncEnvironment();

    const unsubscribe = subscribePWAInstall(() => {
      setDeferredPrompt(getDeferredInstallPrompt());
      if (hasPWAInstalledEventFired()) {
        setIsInstalled(true);
      }
    });

    const delayTimer = window.setTimeout(() => {
      setIsDelayElapsed(true);
    }, PWA_BANNER_DELAY_MS);

    window.addEventListener('resize', syncEnvironment);
    mediaQuery?.addEventListener?.('change', syncEnvironment);

    return () => {
      window.clearTimeout(delayTimer);
      unsubscribe();
      window.removeEventListener('resize', syncEnvironment);
      mediaQuery?.removeEventListener?.('change', syncEnvironment);
    };
  }, []);

  const dismissBanner = useCallback(() => {
    saveDismissedTimestamp(Date.now());
    setIsDismissed(true);
  }, []);

  const triggerInstall = useCallback(async (): Promise<boolean> => {
    const outcome = await triggerNativePWAInstall();
    setDeferredPrompt(getDeferredInstallPrompt());
    if (outcome === 'accepted') {
      setIsInstalled(true);
      return true;
    }
    if (outcome === 'dismissed') {
      saveDismissedTimestamp(Date.now());
      setIsDismissed(true);
    }
    return false;
  }, []);

  const bannerMode: PWAInstallBannerMode = resolveInstallBannerMode({
    isInstalled,
    isDismissed,
    canNativeInstall: Boolean(deferredPrompt),
    isIOS,
    isAndroid,
    isMobile,
  });

  return {
    canNativeInstall: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    isAndroid,
    isMobile,
    isDismissed,
    isDelayElapsed,
    bannerMode,
    triggerInstall,
    dismissBanner,
  };
}

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const syncOnline = () => {
      if (typeof navigator !== 'undefined') {
        setIsOnline(navigator.onLine);
      }
    };
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    const onVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        syncOnline();
      }
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  return isOnline;
}
