export const COOKIE_CONSENT_STORAGE_KEY = 'karsilas_cookie_consent';

export type CookieConsentValue = 'accepted' | 'rejected';

export interface ConsentStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export type GtagFn = (...args: unknown[]) => void;

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: GtagFn;
  }
}

function getBrowserStorage(): ConsentStorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Ignore storage access errors in restricted private browsing modes
  }
  return null;
}

function getBrowserGtag(): GtagFn | null {
  if (typeof window === 'undefined') return null;
  if (typeof window.gtag === 'function') {
    return window.gtag;
  }
  try {
    window.dataLayer = window.dataLayer || [];
    const fallbackGtag: GtagFn = function gtagFallback() {
      // Google Tag Manager reads Arguments objects pushed onto dataLayer
      // eslint-disable-next-line prefer-rest-params
      window.dataLayer?.push(arguments);
    };
    window.gtag = fallbackGtag;
    return fallbackGtag;
  } catch {
    return null;
  }
}

export function readStoredCookieConsent(
  storage: ConsentStorageLike | null = getBrowserStorage()
): CookieConsentValue | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(COOKIE_CONSENT_STORAGE_KEY);
    if (raw === 'accepted' || raw === 'rejected') {
      return raw;
    }
    return null;
  } catch {
    return null;
  }
}

export function shouldShowCookieConsentBanner(
  storage: ConsentStorageLike | null = getBrowserStorage()
): boolean {
  return readStoredCookieConsent(storage) === null;
}

export function applyCookieConsentChoice(
  choice: CookieConsentValue,
  deps?: {
    storage?: ConsentStorageLike | null;
    gtag?: GtagFn | null;
  }
): void {
  const storage = deps && 'storage' in deps ? deps.storage : getBrowserStorage();
  const gtag = deps && 'gtag' in deps ? deps.gtag : getBrowserGtag();

  if (storage) {
    try {
      storage.setItem(COOKIE_CONSENT_STORAGE_KEY, choice);
    } catch {
      // Ignore storage quota/private-mode errors
    }
  }

  if (gtag) {
    if (choice === 'accepted') {
      gtag('consent', 'update', {
        analytics_storage: 'granted',
      });
    } else {
      gtag('consent', 'update', {
        analytics_storage: 'denied',
        ad_storage: 'denied',
        ad_user_data: 'denied',
        ad_personalization: 'denied',
      });
    }
  }
}
