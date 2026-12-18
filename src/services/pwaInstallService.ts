/**
 * Pure PWA installation, platform detection, and dismissal cooldown helpers.
 * Decoupled from React so behavior is deterministic and unit-tested.
 */

export const PWA_DISMISS_STORAGE_KEY = 'karsilas_pwa_install_dismissed_at_v1';
export const PWA_DISMISS_COOLDOWN_MS = 3 * 24 * 60 * 60 * 1000; // 3 days
export const PWA_BANNER_DELAY_MS = 2000;

export type PWAInstallBannerMode = 'hidden' | 'android' | 'android_guide' | 'ios';

export function detectIOSDevice(userAgent: string, maxTouchPoints = 0): boolean {
  const ua = userAgent.toLowerCase();
  if (/iphone|ipad|ipod/.test(ua)) return true;
  // iPadOS 13+ reports Macintosh UA with multi-touch support
  if (ua.includes('macintosh') && maxTouchPoints > 1) return true;
  return false;
}

export function detectAndroidDevice(userAgent: string): boolean {
  return /\bandroid\b/i.test(userAgent);
}

export function detectMobileBrowser(
  userAgent: string,
  maxTouchPoints = 0,
  viewportWidth = 1024
): boolean {
  if (detectIOSDevice(userAgent, maxTouchPoints)) return true;
  if (detectAndroidDevice(userAgent)) return true;
  const ua = userAgent.toLowerCase();
  if (/mobile|webos|blackberry|iemobile|opera mini/.test(ua)) return true;
  return viewportWidth <= 768;
}

export function isStandaloneDisplayMode(params: {
  matchMediaStandalone?: boolean;
  navigatorStandalone?: boolean;
}): boolean {
  return Boolean(params.matchMediaStandalone || params.navigatorStandalone);
}

export function isDismissCooldownActive(
  dismissedAtMs: number | null,
  nowMs: number = Date.now(),
  cooldownMs: number = PWA_DISMISS_COOLDOWN_MS
): boolean {
  if (dismissedAtMs === null || !Number.isFinite(dismissedAtMs)) return false;
  const elapsed = nowMs - dismissedAtMs;
  return elapsed >= 0 && elapsed < cooldownMs;
}

export function loadDismissedTimestamp(): number | null {
  try {
    if (typeof window === 'undefined') return null;
    const raw = window.localStorage.getItem(PWA_DISMISS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function saveDismissedTimestamp(timestampMs: number = Date.now()): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(PWA_DISMISS_STORAGE_KEY, String(timestampMs));
    }
  } catch {
    // ignore storage quota errors
  }
}

export function resolveInstallBannerMode(params: {
  isInstalled: boolean;
  isDismissed: boolean;
  canNativeInstall: boolean;
  isIOS: boolean;
  isAndroid?: boolean;
  isMobile: boolean;
}): PWAInstallBannerMode {
  // Show strictly in mobile browsers when NOT already running in standalone/installed mode
  if (params.isInstalled || params.isDismissed || !params.isMobile) {
    return 'hidden';
  }
  if (params.isIOS) {
    return 'ios';
  }
  if (params.canNativeInstall) {
    return 'android';
  }
  if (params.isAndroid || params.isMobile) {
    return 'android_guide';
  }
  return 'hidden';
}
