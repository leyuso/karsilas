export const COOKIE_CONSENT_STORAGE_KEY = 'karsilas_cookie_consent';
export const GTM_CONTAINER_ID = 'GTM-WFTFW3VG';
export const GTM_SCRIPT_SRC = `https://www.googletagmanager.com/gtm.js?id=${GTM_CONTAINER_ID}`;

export type CookieConsentValue = 'accepted' | 'rejected';

export interface ConsentStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface GtmScriptElementLike {
  async: boolean;
  src: string;
  setAttribute(name: string, value: string): void;
}

export interface GtmParentNodeLike {
  appendChild(node: GtmScriptElementLike): unknown;
}

export interface GtmDocumentLike {
  querySelector(selector: string): unknown;
  createElement(tagName: string): GtmScriptElementLike;
  head?: GtmParentNodeLike | null;
  documentElement?: GtmParentNodeLike | null;
}

export interface GtmWindowLike {
  dataLayer?: unknown[];
  gtag?: GtagFn;
  __karsilasGtmLoaded?: boolean;
  __karsilasLoadGtmOnce?: () => boolean;
}

export type GtagFn = (...args: unknown[]) => void;

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: GtagFn;
    __karsilasGtmLoaded?: boolean;
    __karsilasLoadGtmOnce?: () => boolean;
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

/**
 * Dynamically injects the GTM container script at most once after explicit user opt-in.
 * Strictly CSP-safe (external script element, no inline script content) and idempotent.
 */
export function loadGtmContainerOnce(deps?: {
  win?: GtmWindowLike | null;
  doc?: GtmDocumentLike | null;
}): boolean {
  const hasCustomWin = Boolean(deps && 'win' in deps);
  const hasCustomDoc = Boolean(deps && 'doc' in deps);
  const win: GtmWindowLike | null = hasCustomWin
    ? (deps?.win ?? null)
    : typeof window !== 'undefined'
      ? window
      : null;
  const doc: GtmDocumentLike | null = hasCustomDoc
    ? (deps?.doc ?? null)
    : typeof document !== 'undefined'
      ? (document as unknown as GtmDocumentLike)
      : null;

  if (!win || !doc) return false;

  if (!hasCustomWin && !hasCustomDoc && typeof win.__karsilasLoadGtmOnce === 'function') {
    return win.__karsilasLoadGtmOnce();
  }

  if (win.__karsilasGtmLoaded) {
    return false;
  }

  const selector = `script[data-karsilas-gtm="${GTM_CONTAINER_ID}"], script[src*="gtm.js?id=${GTM_CONTAINER_ID}"]`;
  if (doc.querySelector(selector)) {
    win.__karsilasGtmLoaded = true;
    return false;
  }

  const target = doc.head ?? doc.documentElement;
  if (!target) {
    return false;
  }

  win.__karsilasGtmLoaded = true;
  win.dataLayer = win.dataLayer || [];
  win.dataLayer.push({ 'gtm.start': Date.now(), event: 'gtm.js' });
  if (typeof win.gtag === 'function') {
    win.gtag('js', new Date());
  }

  const script = doc.createElement('script');
  script.async = true;
  script.src = GTM_SCRIPT_SRC;
  script.setAttribute('data-karsilas-gtm', GTM_CONTAINER_ID);
  target.appendChild(script);
  return true;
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
    loadGtm?: (() => boolean) | null;
  }
): void {
  const storage = deps && 'storage' in deps ? deps.storage : getBrowserStorage();
  const gtag = deps && 'gtag' in deps ? deps.gtag : getBrowserGtag();
  const loadGtm = deps && 'loadGtm' in deps ? deps.loadGtm : loadGtmContainerOnce;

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

  if (choice === 'accepted' && loadGtm) {
    loadGtm();
  }
}
