export const IN_APP_BROWSER_REGEX =
  /Instagram|FBAN|FBAV|FB_IAB|BytedanceWebview|TikTok|musical_ly|Snapchat|LinkedInApp|LinkedIn|Line\//i;

export type InAppBrowserPlatform = 'ios' | 'android' | 'other';

function resolveUserAgent(userAgent?: string): string {
  return typeof userAgent === 'string'
    ? userAgent
    : typeof navigator !== 'undefined' && typeof navigator.userAgent === 'string'
      ? navigator.userAgent
      : '';
}

export function isInAppBrowserUserAgent(userAgent?: string): boolean {
  return IN_APP_BROWSER_REGEX.test(resolveUserAgent(userAgent));
}

export function isIOSUserAgent(userAgent?: string): boolean {
  return /iPhone|iPad|iPod/i.test(resolveUserAgent(userAgent));
}

export function isAndroidUserAgent(userAgent?: string): boolean {
  return /Android/i.test(resolveUserAgent(userAgent));
}

export function detectInAppBrowserPlatform(userAgent?: string): InAppBrowserPlatform {
  const ua = resolveUserAgent(userAgent);
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  return 'other';
}

const ALLOWED_INTENT_QUERY_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_content',
  'utm_term',
  'ref',
  'tab',
  'matchId',
]);

function isAllowedIntentHost(rawHost: string): boolean {
  const host = rawHost.trim().toLowerCase();
  if (!host || /[#;@/\\\s]/.test(host)) return false;
  const hostname = host.replace(/:\d{1,5}$/, '');
  if (!/^[a-z0-9.-]+$/.test(hostname)) return false;
  if (hostname === 'karsilas.app' || hostname.endsWith('.karsilas.app')) return true;
  if (hostname.endsWith('.vercel.app') && hostname.length > '.vercel.app'.length) return true;
  if (hostname === 'localhost' || hostname === '127.0.0.1') return true;
  return false;
}

export function buildAndroidChromeIntentUrl(
  loc?: { host?: string; pathname?: string; search?: string } | null
): string {
  const source =
    loc ??
    (typeof window !== 'undefined' && window.location
      ? {
          host: window.location.host,
          pathname: window.location.pathname,
          search: window.location.search,
        }
      : null);
  const host = (source?.host ?? '').trim();
  const rawPathname = source?.pathname ?? '/';
  const rawSearch = source?.search ?? '';
  if (!isAllowedIntentHost(host)) return '';
  if (/[#;\r\n]/.test(rawPathname) || /[#;\r\n]/.test(rawSearch)) return '';

  const pathname = rawPathname.startsWith('/') ? rawPathname : `/${rawPathname}`;
  if (!/^\/[A-Za-z0-9/_-]*$/.test(pathname)) return '';

  let cleanSearch = '';
  if (rawSearch) {
    try {
      const incomingParams = new URLSearchParams(rawSearch.startsWith('?') ? rawSearch.slice(1) : rawSearch);
      const safeParams = new URLSearchParams();
      for (const [key, value] of incomingParams.entries()) {
        if (!ALLOWED_INTENT_QUERY_PARAMS.has(key)) continue;
        if (/[#;\r\n]/.test(value)) continue;
        safeParams.append(key, value.slice(0, 128));
      }
      const serialized = safeParams.toString();
      cleanSearch = serialized ? `?${serialized}` : '';
    } catch {
      return '';
    }
  }

  return `intent://${host}${pathname}${cleanSearch}#Intent;scheme=https;package=com.android.chrome;end`;
}

export function getInAppBrowserGuidance(platform: InAppBrowserPlatform): string {
  if (platform === 'ios') {
    return "Sağ üstteki ⋯ menüsünden 'Safari'de Aç' seçeneğine dokun";
  }
  if (platform === 'android') {
    return "Sağ üstteki ⋮ menüsünden 'Chrome'da Aç' seçeneğine dokun";
  }
  return "Sağ üstteki menüden 'Tarayıcıda Aç' seçeneğine dokun";
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below for restrictive WebViews (Instagram/TikTok) where clipboard API may throw
    }
  }

  if (typeof document !== 'undefined' && document.body) {
    try {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      textarea.style.pointerEvents = 'none';
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      const copied = document.execCommand('copy');
      document.body.removeChild(textarea);
      return copied;
    } catch {
      return false;
    }
  }

  return false;
}
