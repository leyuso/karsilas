import { trackEvent } from './attribution';
import { isInAppBrowserUserAgent } from './inAppBrowser';

export const INSTALL_DISMISSED_STORAGE_KEY = 'karsilas_install_dismissed_at';
export const INSTALL_DISMISS_COOLDOWN_MS = 24 * 60 * 60 * 1000; // 24 hours

export type InstallPlatform = 'android' | 'ios' | 'other';
export type IOSBrowserKind = 'safari' | 'other';
export type InstallAnalyticsEventName =
  | 'install_banner_shown'
  | 'install_cta_clicked'
  | 'install_accepted'
  | 'install_dismissed';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform?: string }>;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export interface PWAInstallSnapshot {
  deferredPrompt: BeforeInstallPromptEvent | null;
  canNativeInstall: boolean;
  isInstalled: boolean;
}

function resolveUserAgent(userAgent?: string): string {
  if (typeof userAgent === 'string') return userAgent;
  if (typeof navigator !== 'undefined' && typeof navigator.userAgent === 'string') {
    return navigator.userAgent;
  }
  return '';
}

function resolveMaxTouchPoints(maxTouchPoints?: number): number {
  if (typeof maxTouchPoints === 'number') return maxTouchPoints;
  if (typeof navigator !== 'undefined' && typeof navigator.maxTouchPoints === 'number') {
    return navigator.maxTouchPoints;
  }
  return 0;
}

function getBrowserStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Ignore restricted WebView / private browsing storage errors
  }
  return null;
}

/**
 * Detects whether the active browser is mobile Android, iOS (including iPadOS 13+),
 * or another platform (e.g. desktop).
 */
export function detectInstallPlatform(
  userAgent?: string,
  maxTouchPoints?: number
): InstallPlatform {
  const ua = resolveUserAgent(userAgent);
  const touchPoints = resolveMaxTouchPoints(maxTouchPoints);

  if (/iPhone|iPad|iPod/i.test(ua)) {
    return 'ios';
  }
  if (/Macintosh/i.test(ua) && touchPoints > 1) {
    return 'ios';
  }
  if (/\bAndroid\b/i.test(ua)) {
    return 'android';
  }
  return 'other';
}

/**
 * Distinguishes iOS Safari from iOS third-party browsers (Chrome, Firefox, Edge),
 * whose Share (↑) button lives in the top-left bar instead of Safari's bottom bar.
 */
export function detectIOSBrowser(
  userAgent?: string,
  maxTouchPoints?: number
): IOSBrowserKind | null {
  if (detectInstallPlatform(userAgent, maxTouchPoints) !== 'ios') {
    return null;
  }
  const ua = resolveUserAgent(userAgent);
  if (/CriOS|FxiOS|EdgiOS/i.test(ua)) {
    return 'other';
  }
  return 'safari';
}

/**
 * Returns true when already launched as an installed standalone PWA on Android or iOS.
 */
export function isStandalonePWA(params?: {
  matchMediaStandalone?: boolean;
  navigatorStandalone?: boolean;
}): boolean {
  if (params) {
    return Boolean(params.matchMediaStandalone || params.navigatorStandalone);
  }
  if (typeof window === 'undefined') return false;
  const matchMediaStandalone = Boolean(
    typeof window.matchMedia === 'function' &&
      window.matchMedia('(display-mode: standalone)').matches
  );
  const navigatorStandalone = Boolean(
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
  return matchMediaStandalone || navigatorStandalone;
}

export function loadInstallDismissedAt(storage?: StorageLike | null): number | null {
  const store = storage === undefined ? getBrowserStorage() : storage;
  if (!store) return null;
  try {
    const raw = store.getItem(INSTALL_DISMISSED_STORAGE_KEY);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

export function saveInstallDismissedAt(
  nowMs: number = Date.now(),
  storage?: StorageLike | null
): void {
  const store = storage === undefined ? getBrowserStorage() : storage;
  if (!store) return;
  try {
    store.setItem(INSTALL_DISMISSED_STORAGE_KEY, String(nowMs));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function isInstallBannerDismissed(
  dismissedAtMs: number | null,
  nowMs: number = Date.now(),
  cooldownMs: number = INSTALL_DISMISS_COOLDOWN_MS
): boolean {
  if (dismissedAtMs === null || !Number.isFinite(dismissedAtMs)) return false;
  const elapsed = nowMs - dismissedAtMs;
  return elapsed >= 0 && elapsed < cooldownMs;
}

export function shouldShowTopInstallBanner(params: {
  platform: InstallPlatform;
  isStandalone: boolean;
  isInstalled: boolean;
  isInAppBrowser: boolean;
  isDismissed: boolean;
}): boolean {
  if (params.isStandalone || params.isInstalled || params.isInAppBrowser || params.isDismissed) {
    return false;
  }
  return params.platform === 'android' || params.platform === 'ios';
}

export function detectCurrentEnvironmentForInstallBanner(nowMs: number = Date.now()): {
  platform: InstallPlatform;
  iosBrowser: IOSBrowserKind | null;
  isStandalone: boolean;
  isInAppBrowser: boolean;
  isDismissed: boolean;
} {
  const platform = detectInstallPlatform();
  const iosBrowser = detectIOSBrowser();
  const isStandalone = isStandalonePWA();
  const isInAppBrowser = isInAppBrowserUserAgent();
  const isDismissed = isInstallBannerDismissed(loadInstallDismissedAt(), nowMs);
  return {
    platform,
    iosBrowser,
    isStandalone,
    isInAppBrowser,
    isDismissed,
  };
}

/**
 * Safe fire-and-forget wrapper around `trackEvent`. Never throws or blocks user actions.
 */
export function trackInstallBannerEvent(eventName: InstallAnalyticsEventName): void {
  try {
    if (typeof trackEvent === 'function') {
      trackEvent(eventName);
      if (eventName === 'install_accepted') {
        trackEvent('pwa_installed');
      }
    }
  } catch {
    // Non-blocking analytics
  }
}

// ---------------------------------------------------------------------------
// Global early-captured `beforeinstallprompt` & `appinstalled` singleton store
// ---------------------------------------------------------------------------

let capturedDeferredPrompt: BeforeInstallPromptEvent | null = null;
let capturedAppInstalled = false;
let listenersAttached = false;
const subscribers = new Set<() => void>();

let cachedSnapshot: PWAInstallSnapshot = {
  deferredPrompt: null,
  canNativeInstall: false,
  isInstalled: false,
};

function rebuildSnapshot(): void {
  cachedSnapshot = {
    deferredPrompt: capturedDeferredPrompt,
    canNativeInstall: Boolean(capturedDeferredPrompt),
    isInstalled: capturedAppInstalled,
  };
}

function notifySubscribers(): void {
  rebuildSnapshot();
  for (const listener of subscribers) {
    try {
      listener();
    } catch {
      // Never let a subscriber failure break others
    }
  }
}

function handleBeforeInstallPrompt(event: Event): void {
  event.preventDefault();
  capturedDeferredPrompt = event as BeforeInstallPromptEvent;
  notifySubscribers();
}

function handleAppInstalled(): void {
  capturedAppInstalled = true;
  capturedDeferredPrompt = null;
  try {
    trackEvent('pwa_installed');
  } catch {
    // Non-blocking
  }
  notifySubscribers();
}

/**
 * Must be invoked in `src/main.tsx` before React renders so Android Chrome's
 * `beforeinstallprompt` event is captured immediately and never missed.
 */
export function initPWAInstallCapture(): void {
  if (typeof window === 'undefined' || listenersAttached) return;
  listenersAttached = true;

  window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
  window.addEventListener('appinstalled', handleAppInstalled);
}

export function getPWAInstallSnapshot(): PWAInstallSnapshot {
  return cachedSnapshot;
}

export function getDeferredInstallPrompt(): BeforeInstallPromptEvent | null {
  return capturedDeferredPrompt;
}

export function hasPWAInstalledEventFired(): boolean {
  return capturedAppInstalled;
}

export function subscribePWAInstall(listener: () => void): () => void {
  subscribers.add(listener);
  return () => {
    subscribers.delete(listener);
  };
}

/**
 * Triggers Android Chrome's native install dialog when a deferred `beforeinstallprompt`
 * event is available. Returns `'accepted'`, `'dismissed'`, or `'unavailable'`.
 */
export async function triggerNativePWAInstall(): Promise<
  'accepted' | 'dismissed' | 'unavailable'
> {
  const promptEvent = capturedDeferredPrompt;
  if (!promptEvent) {
    return 'unavailable';
  }

  try {
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    capturedDeferredPrompt = null;
    if (choice?.outcome === 'accepted') {
      capturedAppInstalled = true;
      notifySubscribers();
      return 'accepted';
    }
    notifySubscribers();
    return 'dismissed';
  } catch {
    capturedDeferredPrompt = null;
    notifySubscribers();
    return 'unavailable';
  }
}

/**
 * Test-only reset helper so unit tests can run deterministically.
 */
export function __resetPWAInstallStoreForTests(): void {
  if (typeof window !== 'undefined' && listenersAttached) {
    window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.removeEventListener('appinstalled', handleAppInstalled);
  }
  listenersAttached = false;
  capturedDeferredPrompt = null;
  capturedAppInstalled = false;
  subscribers.clear();
  rebuildSnapshot();
}
