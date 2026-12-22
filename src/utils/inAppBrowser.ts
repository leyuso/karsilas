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
  const host = source?.host ?? '';
  const pathname = source?.pathname ?? '/';
  const search = source?.search ?? '';
  if (!host) return '';
  return `intent://${host}${pathname}${search}#Intent;scheme=https;package=com.android.chrome;end`;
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
