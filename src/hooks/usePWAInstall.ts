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
import { trackEvent } from '../utils/attribution';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

/**
 * Module-level singleton capture so `beforeinstallprompt` is never missed even
 * when it fires on initial page load before the user opens the Profile tab.
 */
let capturedDeferredPrompt: BeforeInstallPromptEvent | null = null;
let capturedAppInstalled = false;
let globalListenersAttached = false;
const promptSubscribers = new Set<() => void>();

function notifyPromptSubscribers() {
  for (const listener of promptSubscribers) {
    listener();
  }
}

export function initPWAInstallPromptListener(): void {
  if (typeof window === 'undefined' || globalListenersAttached) return;
  globalListenersAttached = true;

  window.addEventListener('beforeinstallprompt', (event: Event) => {
    event.preventDefault();
    capturedDeferredPrompt = event as BeforeInstallPromptEvent;
    notifyPromptSubscribers();
  });

  window.addEventListener('appinstalled', () => {
    capturedAppInstalled = true;
    capturedDeferredPrompt = null;
    trackEvent('pwa_installed');
    notifyPromptSubscribers();
  });
}

// Attach early on client module evaluation so initial beforeinstallprompt is captured immediately.
initPWAInstallPromptListener();

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(
    () => capturedDeferredPrompt
  );
  const [isInstalled, setIsInstalled] = useState<boolean>(() => {
    if (capturedAppInstalled) return true;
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
    initPWAInstallPromptListener();

    const mediaQuery = window.matchMedia?.('(display-mode: standalone)');
    const syncEnvironment = () => {
      setIsInstalled(
        capturedAppInstalled ||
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
      setDeferredPrompt(capturedDeferredPrompt);
    };

    syncEnvironment();

    const handleGlobalUpdate = () => {
      setDeferredPrompt(capturedDeferredPrompt);
      if (capturedAppInstalled) {
        setIsInstalled(true);
      }
    };

    promptSubscribers.add(handleGlobalUpdate);

    const delayTimer = window.setTimeout(() => {
      setIsDelayElapsed(true);
    }, PWA_BANNER_DELAY_MS);

    window.addEventListener('resize', syncEnvironment);
    mediaQuery?.addEventListener?.('change', syncEnvironment);

    return () => {
      window.clearTimeout(delayTimer);
      promptSubscribers.delete(handleGlobalUpdate);
      window.removeEventListener('resize', syncEnvironment);
      mediaQuery?.removeEventListener?.('change', syncEnvironment);
    };
  }, []);

  const dismissBanner = useCallback(() => {
    saveDismissedTimestamp(Date.now());
    setIsDismissed(true);
  }, []);

  const triggerInstall = useCallback(async (): Promise<boolean> => {
    const promptEvent = deferredPrompt ?? capturedDeferredPrompt;
    if (!promptEvent) return false;
    try {
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      capturedDeferredPrompt = null;
      setDeferredPrompt(null);
      notifyPromptSubscribers();
      if (outcome === 'accepted') {
        capturedAppInstalled = true;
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
