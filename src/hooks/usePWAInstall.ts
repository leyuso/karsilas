import { useCallback, useEffect, useState } from 'react';
import {
  PWA_BANNER_DELAY_MS,
  detectIOSDevice,
  detectMobileBrowser,
  isDismissCooldownActive,
  isStandaloneDisplayMode,
  loadDismissedTimestamp,
  resolveInstallBannerMode,
  saveDismissedTimestamp,
  type PWAInstallBannerMode,
} from '../services/pwaInstallService';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState<boolean>(() => {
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
    const mediaQuery = window.matchMedia?.('(display-mode: standalone)');
    const syncEnvironment = () => {
      setIsInstalled(
        isStandaloneDisplayMode({
          matchMediaStandalone: mediaQuery?.matches,
          navigatorStandalone: (window.navigator as unknown as { standalone?: boolean }).standalone,
        })
      );
      setIsIOS(detectIOSDevice(window.navigator.userAgent, window.navigator.maxTouchPoints));
      setIsMobile(
        detectMobileBrowser(
          window.navigator.userAgent,
          window.navigator.maxTouchPoints,
          window.innerWidth
        )
      );
    };

    syncEnvironment();

    const handleBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setDeferredPrompt(event as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    const delayTimer = window.setTimeout(() => {
      setIsDelayElapsed(true);
    }, PWA_BANNER_DELAY_MS);

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    window.addEventListener('resize', syncEnvironment);
    mediaQuery?.addEventListener?.('change', syncEnvironment);

    return () => {
      window.clearTimeout(delayTimer);
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
      window.removeEventListener('resize', syncEnvironment);
      mediaQuery?.removeEventListener?.('change', syncEnvironment);
    };
  }, []);

  const dismissBanner = useCallback(() => {
    saveDismissedTimestamp(Date.now());
    setIsDismissed(true);
  }, []);

  const triggerInstall = useCallback(async (): Promise<boolean> => {
    if (!deferredPrompt) return false;
    try {
      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      setDeferredPrompt(null);
      if (outcome === 'accepted') {
        setIsInstalled(true);
        return true;
      }
      saveDismissedTimestamp(Date.now());
      setIsDismissed(true);
      return false;
    } catch {
      return false;
    }
  }, [deferredPrompt]);

  const bannerMode: PWAInstallBannerMode = resolveInstallBannerMode({
    isInstalled,
    isDismissed,
    canNativeInstall: Boolean(deferredPrompt),
    isIOS,
    isMobile,
  });

  return {
    canNativeInstall: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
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
