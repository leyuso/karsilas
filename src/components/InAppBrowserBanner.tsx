import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, ExternalLink, X } from 'lucide-react';
import {
  buildAndroidChromeIntentUrl,
  copyTextToClipboard,
  detectInAppBrowserPlatform,
  getInAppBrowserGuidance,
  isInAppBrowserUserAgent,
} from '../utils/inAppBrowser';

const DISMISSED_SESSION_KEY = 'karsilas_inapp_banner_dismissed_v1';

/**
 * Clean, dismissible dark glassmorphic Turkish banner shown when Karşılaş is
 * opened inside Instagram, TikTok, Facebook, Snapchat, or LinkedIn WebViews.
 */
export function InAppBrowserBanner() {
  const isInApp = useMemo(() => isInAppBrowserUserAgent(), []);
  const platform = useMemo(() => detectInAppBrowserPlatform(), []);
  const guidance = useMemo(() => getInAppBrowserGuidance(platform), [platform]);
  const androidChromeIntentUrl = useMemo(
    () => (platform === 'android' ? buildAndroidChromeIntentUrl() : null),
    [platform]
  );

  const [dismissed, setDismissed] = useState<boolean>(() => {
    try {
      return (
        typeof window !== 'undefined' &&
        window.sessionStorage.getItem(DISMISSED_SESSION_KEY) === '1'
      );
    } catch {
      return false;
    }
  });
  const [copied, setCopied] = useState(false);
  const copiedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  if (!isInApp || dismissed) {
    return null;
  }

  const handleDismiss = () => {
    setDismissed(true);
    try {
      if (typeof window !== 'undefined') {
        window.sessionStorage.setItem(DISMISSED_SESSION_KEY, '1');
      }
    } catch {
      // Ignore storage errors in restrictive WebViews
    }
  };

  const handleCopyUrl = async () => {
    if (typeof window === 'undefined') return;
    const ok = await copyTextToClipboard(window.location.href);
    if (!ok) return;
    setCopied(true);
    if (copiedTimerRef.current) {
      window.clearTimeout(copiedTimerRef.current);
    }
    copiedTimerRef.current = window.setTimeout(() => {
      setCopied(false);
    }, 2400);
  };

  return (
    <div
      role="region"
      aria-label="Tarayıcıda aç önerisi"
      data-testid="in-app-browser-banner"
      className="relative z-[120] shrink-0 px-3 pt-[calc(env(safe-area-inset-top)+8px)] pb-1.5 bg-[#070913]/90 backdrop-blur-md border-b border-white/10"
    >
      <div className="rounded-2xl bg-[#0F1426]/95 border border-[#00E5FF]/30 px-3 py-2.5 shadow-[0_10px_28px_rgba(0,0,0,0.45)] space-y-2">
        <div className="flex items-start gap-2.5">
          <span
            aria-hidden="true"
            className="w-7 h-7 rounded-xl bg-[#00E5FF]/14 border border-[#00E5FF]/30 text-[#00E5FF] flex items-center justify-center shrink-0 mt-0.5"
          >
            <ExternalLink className="w-3.5 h-3.5" strokeWidth={2.2} />
          </span>

          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="text-[12px] font-bold text-[#F8FAFC] leading-snug">
              Daha hızlı ve sorunsuz deneyim için tarayıcıda aç
            </p>
            <p className="text-[11px] text-[#CBD5E1] leading-snug">{guidance}</p>
          </div>

          <button
            type="button"
            data-testid="in-app-browser-banner-dismiss"
            onClick={handleDismiss}
            aria-label="Kapat"
            className="w-7 h-7 rounded-full bg-white/[0.07] hover:bg-white/[0.14] text-[#94A3B8] hover:text-white flex items-center justify-center shrink-0 transition-colors cursor-pointer select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00E5FF]"
          >
            <X className="w-3.5 h-3.5" strokeWidth={2.3} />
          </button>
        </div>

        <div className={androidChromeIntentUrl ? 'grid grid-cols-2 gap-2' : ''}>
          {androidChromeIntentUrl && (
            <a
              href={androidChromeIntentUrl}
              data-testid="in-app-browser-banner-open-chrome"
              className="w-full min-h-[36px] px-3 rounded-xl text-[11.5px] font-bold flex items-center justify-center gap-1.5 bg-neon-gradient text-white shadow-neon-cyan transition-all active:scale-[0.99]"
            >
              <ExternalLink className="w-3.5 h-3.5" strokeWidth={2.2} aria-hidden="true" />
              <span>Chrome&apos;da Aç</span>
            </a>
          )}

          <button
            type="button"
            data-testid="in-app-browser-banner-copy"
            onClick={() => void handleCopyUrl()}
            className={`w-full min-h-[36px] px-3 rounded-xl text-[11.5px] font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00E5FF] ${
              copied
                ? 'bg-emerald-500/20 border border-emerald-400/45 text-emerald-200'
                : 'bg-white/[0.08] hover:bg-white/[0.14] border border-white/15 text-[#F8FAFC]'
            }`}
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-300" strokeWidth={2.5} aria-hidden="true" />
                <span>Kopyalandı ✓</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5 text-[#00E5FF]" strokeWidth={2.2} aria-hidden="true" />
                <span>Bağlantıyı Kopyala</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
