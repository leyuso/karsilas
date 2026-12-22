import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { Info, MoreVertical, PlusSquare, Share, X } from 'lucide-react';
import {
  detectCurrentEnvironmentForInstallBanner,
  getPWAInstallSnapshot,
  initPWAInstallCapture,
  saveInstallDismissedAt,
  shouldShowTopInstallBanner,
  subscribePWAInstall,
  trackInstallBannerEvent,
  triggerNativePWAInstall,
  type IOSBrowserKind,
} from '../utils/pwaInstall';

interface TopInstallBannerProps {
  /** Defers mount entrance until the brief launch splash clears so the 300ms slide-down is visible. */
  isSplashActive?: boolean;
}

function IOSShareArrowDown() {
  return (
    <div
      aria-hidden="true"
      data-testid="ios-guide-arrow-down"
      className="top-install-arrow-down mt-3 flex flex-col items-center justify-center pointer-events-none select-none"
    >
      <div className="relative flex items-center justify-center">
        <span className="absolute -inset-2 rounded-full bg-[radial-gradient(circle,rgba(0,229,255,0.38),rgba(236,72,153,0.28)_60%,transparent_80%)] blur-md" />
        <svg
          width="38"
          height="38"
          viewBox="0 0 38 38"
          fill="none"
          className="relative drop-shadow-[0_0_12px_rgba(0,229,255,0.65)]"
        >
          <defs>
            <linearGradient id="iosArrowDownGrad" x1="19" y1="4" x2="19" y2="34" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#00E5FF" />
              <stop offset="55%" stopColor="#8B5CF6" />
              <stop offset="100%" stopColor="#EC4899" />
            </linearGradient>
          </defs>
          <path
            d="M19 6V30M19 30L9.5 20.5M19 30L28.5 20.5"
            stroke="url(#iosArrowDownGrad)"
            strokeWidth="3.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </div>
    </div>
  );
}

function IOSShareArrowUpLeft() {
  return (
    <div
      aria-hidden="true"
      data-testid="ios-guide-arrow-upleft"
      className="top-install-arrow-upleft self-start ml-2 mb-2.5 flex items-center gap-2 pointer-events-none select-none"
    >
      <div className="relative flex items-center justify-center">
        <span className="absolute -inset-2 rounded-full bg-[radial-gradient(circle,rgba(0,229,255,0.42),rgba(236,72,153,0.3)_60%,transparent_80%)] blur-md" />
        <svg
          width="38"
          height="38"
          viewBox="0 0 38 38"
          fill="none"
          className="relative drop-shadow-[0_0_12px_rgba(0,229,255,0.65)]"
        >
          <defs>
            <linearGradient id="iosArrowUpLeftGrad" x1="8" y1="8" x2="30" y2="30" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#00E5FF" />
              <stop offset="55%" stopColor="#8B5CF6" />
              <stop offset="100%" stopColor="#EC4899" />
            </linearGradient>
          </defs>
          <path
            d="M28 28L10 10M10 10H23.5M10 10V23.5"
            stroke="url(#iosArrowUpLeftGrad)"
            strokeWidth="3.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </div>
      <span className="px-2.5 py-1 rounded-full bg-[#111426]/95 border border-[#00E5FF]/35 text-[11px] font-semibold text-[#E2E8F0] shadow-[0_6px_18px_rgba(0,0,0,0.45)]">
        Paylaş (↑) burada
      </span>
    </div>
  );
}

function IOSInstallGuideModal({
  iosBrowser,
  onClose,
}: {
  iosBrowser: IOSBrowserKind;
  onClose: () => void;
}) {
  const isSafari = iosBrowser === 'safari';

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  if (typeof document === 'undefined' || !document.body) {
    return null;
  }

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Karşılaş uygulamasını ana ekrana ekle"
      data-testid="ios-install-guide-modal"
      data-ios-browser={iosBrowser}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      className={`fixed inset-0 z-[180] bg-[#04060E]/82 backdrop-blur-sm flex flex-col px-4 ${
        isSafari
          ? 'justify-end pb-[calc(env(safe-area-inset-bottom,0px)+14px)] pt-6'
          : 'justify-start pt-[calc(env(safe-area-inset-top,0px)+14px)] pb-6'
      }`}
    >
      <div className="w-full max-w-[366px] mx-auto flex flex-col">
        {!isSafari && <IOSShareArrowUpLeft />}

        <div className="top-install-guide-card relative overflow-hidden rounded-3xl bg-[#111426]/95 border border-[#00E5FF]/30 backdrop-blur-xl p-5 shadow-[0_24px_64px_rgba(0,0,0,0.72),0_0_0_1px_rgba(236,72,153,0.16)]">
          {/* Top Cyan-to-Pink Accent Hairline */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-[#00E5FF] via-[#8B5CF6] to-[#EC4899]"
          />

          {/* Header */}
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-[38px] h-[38px] rounded-xl overflow-hidden ring-1 ring-white/20 bg-[#0b0d17] shrink-0 shadow-[0_4px_14px_rgba(0,229,255,0.22)]">
                <img
                  src="/logo.png"
                  alt="Karşılaş"
                  draggable={false}
                  className="w-full h-full object-cover scale-[1.03] block"
                />
              </div>
              <div className="min-w-0">
                <h2 className="text-[15px] font-bold text-white leading-tight tracking-tight">
                  Karşılaş&apos;ı Ana Ekrana Ekle
                </h2>
                <p className="text-[11.5px] text-[#94A3B8] leading-snug mt-0.5">
                  2 kısa adımda uygulama gibi kullan
                </p>
              </div>
            </div>

            <button
              type="button"
              data-testid="ios-install-guide-close-icon"
              onClick={onClose}
              aria-label="Rehberi kapat"
              className="w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-[#94A3B8] hover:text-white flex items-center justify-center shrink-0 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00E5FF]"
            >
              <X className="w-4 h-4" strokeWidth={2.3} aria-hidden="true" />
            </button>
          </div>

          {/* Animated 2-Step Visual Guide */}
          <ol className="mt-4 space-y-2.5">
            {/* Step 1: Pulsing Share (↑) Icon */}
            <li className="relative rounded-2xl bg-[#090C1A]/90 border border-white/10 px-3.5 py-3 flex items-center gap-3">
              <div className="relative flex items-center justify-center shrink-0">
                <span
                  aria-hidden="true"
                  className="top-install-share-pulse absolute -inset-1.5 rounded-xl border border-[#00E5FF]/70 bg-[#00E5FF]/20"
                />
                <span className="relative w-10 h-10 rounded-xl bg-gradient-to-br from-[#00E5FF]/25 to-[#8B5CF6]/25 border border-[#00E5FF]/50 flex items-center justify-center text-[#00E5FF] shadow-[0_0_16px_rgba(0,229,255,0.28)]">
                  <Share className="w-[18px] h-[18px]" strokeWidth={2.3} aria-hidden="true" />
                </span>
              </div>

              <div className="min-w-0 flex-1">
                <span className="inline-block text-[10px] font-bold uppercase tracking-wider text-[#00E5FF]">
                  1. Adım
                </span>
                <p
                  data-testid="ios-guide-step-1"
                  className="text-[13px] font-semibold text-white leading-snug mt-0.5"
                >
                  {isSafari
                    ? 'Alttaki Paylaş (↑) simgesine dokun'
                    : 'Sol üstteki Paylaş (↑) simgesine dokun'}
                </p>
              </div>
            </li>

            {/* Step 2: Animated + Ana Ekrana Ekle Row with Tap Ripple */}
            <li className="relative rounded-2xl bg-[#090C1A]/90 border border-white/10 px-3.5 py-3 space-y-2.5">
              <div className="flex items-start gap-3">
                <span className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#EC4899]/25 to-[#8B5CF6]/25 border border-[#EC4899]/50 flex items-center justify-center text-[#F472B6] shrink-0">
                  <PlusSquare className="w-[18px] h-[18px]" strokeWidth={2.2} aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <span className="inline-block text-[10px] font-bold uppercase tracking-wider text-[#F472B6]">
                    2. Adım
                  </span>
                  <p
                    data-testid="ios-guide-step-2"
                    className="text-[13px] font-semibold text-white leading-snug mt-0.5"
                  >
                    &apos;Ana Ekrana Ekle&apos;yi seç ve &apos;Ekle&apos;ye bas
                  </p>
                </div>
              </div>

              {/* Animated mini iOS sheet row with tap-ripple */}
              <div
                aria-hidden="true"
                className="relative overflow-hidden rounded-xl bg-white/[0.06] border border-white/12 px-3 py-2 flex items-center justify-between gap-2"
              >
                <span className="top-install-row-ripple pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-24 h-24 rounded-full bg-[#00E5FF]/20" />
                <div className="relative flex items-center gap-2 min-w-0">
                  <PlusSquare className="w-4 h-4 text-[#00E5FF] shrink-0" strokeWidth={2.2} />
                  <span className="text-[12px] font-semibold text-[#F8FAFC] truncate">
                    Ana Ekrana Ekle
                  </span>
                </div>
                <span className="relative px-2.5 py-0.5 rounded-full bg-gradient-to-r from-[#0284C7] via-[#7C3AED] to-[#EC4899] text-[11px] font-bold text-white shadow-[0_0_10px_rgba(236,72,153,0.4)] shrink-0">
                  Ekle
                </span>
              </div>
            </li>
          </ol>

          {/* Subtle note strictly for iOS Chrome / Edge / Firefox */}
          {!isSafari && (
            <div
              data-testid="ios-guide-safari-note"
              className="mt-3 rounded-xl bg-cyan-500/[0.08] border border-cyan-400/25 px-3 py-2 flex items-start gap-2"
            >
              <Info
                className="w-3.5 h-3.5 text-[#00E5FF] shrink-0 mt-0.5"
                strokeWidth={2.2}
                aria-hidden="true"
              />
              <p className="text-[11.5px] text-[#CBD5E1] leading-snug">
                Anlık bildirimler için Safari&apos;den eklemen önerilir.
              </p>
            </div>
          )}

          {/* Close / Understood CTA */}
          <button
            type="button"
            data-testid="ios-install-guide-confirm-btn"
            onClick={onClose}
            className="mt-4 w-full min-h-[44px] rounded-2xl bg-white/[0.09] hover:bg-white/[0.15] active:scale-[0.99] border border-white/15 text-[13px] font-bold text-white transition-all cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00E5FF]"
          >
            Anladım / Kapat
          </button>
        </div>

        {isSafari && <IOSShareArrowDown />}
      </div>
    </div>,
    document.body
  );
}

/**
 * Sleek, native-style Top Smart Install Banner positioned in normal document flow
 * at the very top of the viewport on Android and iOS mobile browsers.
 * Never overlaps onboarding's "Atla" button or app headers, and suppresses itself
 * in standalone PWA mode and inside Instagram/TikTok/etc. in-app browsers.
 */
export function TopInstallBanner({ isSplashActive = false }: TopInstallBannerProps) {
  const storeSnapshot = useSyncExternalStore(
    subscribePWAInstall,
    getPWAInstallSnapshot,
    getPWAInstallSnapshot
  );

  const [envState, setEnvState] = useState(() => detectCurrentEnvironmentForInstallBanner());
  const [isDismissing, setIsDismissing] = useState(false);
  const [isPrompting, setIsPrompting] = useState(false);
  const [androidFallbackOpen, setAndroidFallbackOpen] = useState(false);
  const [iosGuideOpen, setIosGuideOpen] = useState(false);

  const hasLoggedShownRef = useRef(false);
  const dismissTimerRef = useRef<number | null>(null);

  useEffect(() => {
    initPWAInstallCapture();

    const syncEnv = () => {
      setEnvState(detectCurrentEnvironmentForInstallBanner());
    };

    const mediaQuery =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(display-mode: standalone)')
        : null;

    mediaQuery?.addEventListener?.('change', syncEnv);
    return () => {
      mediaQuery?.removeEventListener?.('change', syncEnv);
      if (dismissTimerRef.current !== null) {
        window.clearTimeout(dismissTimerRef.current);
      }
    };
  }, []);

  // Automatically close any open guide if the app becomes installed
  useEffect(() => {
    if (storeSnapshot.isInstalled || envState.isStandalone) {
      setAndroidFallbackOpen(false);
      setIosGuideOpen(false);
    }
  }, [storeSnapshot.isInstalled, envState.isStandalone]);

  const shouldRender =
    !isSplashActive &&
    shouldShowTopInstallBanner({
      platform: envState.platform,
      isStandalone: envState.isStandalone,
      isInstalled: storeSnapshot.isInstalled,
      isInAppBrowser: envState.isInAppBrowser,
      isDismissed: envState.isDismissed,
    });

  useEffect(() => {
    if (shouldRender && !hasLoggedShownRef.current) {
      hasLoggedShownRef.current = true;
      trackInstallBannerEvent('install_banner_shown');
    }
  }, [shouldRender]);

  const handleDismiss = useCallback(() => {
    if (isDismissing) return;
    trackInstallBannerEvent('install_dismissed');
    saveInstallDismissedAt(Date.now());
    setAndroidFallbackOpen(false);
    setIosGuideOpen(false);
    setIsDismissing(true);

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion) {
      setEnvState((prev) => ({ ...prev, isDismissed: true }));
      setIsDismissing(false);
      return;
    }

    dismissTimerRef.current = window.setTimeout(() => {
      setEnvState((prev) => ({ ...prev, isDismissed: true }));
      setIsDismissing(false);
      dismissTimerRef.current = null;
    }, 220);
  }, [isDismissing]);

  const handleInstallClick = useCallback(async () => {
    if (isPrompting) return;
    trackInstallBannerEvent('install_cta_clicked');

    if (envState.platform === 'ios') {
      setIosGuideOpen(true);
      return;
    }

    // Android flow: 1-tap native Chrome install if beforeinstallprompt fired
    if (storeSnapshot.canNativeInstall) {
      setIsPrompting(true);
      try {
        const outcome = await triggerNativePWAInstall();
        if (outcome === 'accepted') {
          trackInstallBannerEvent('install_accepted');
          setAndroidFallbackOpen(false);
        }
      } finally {
        setIsPrompting(false);
      }
      return;
    }

    // Android fallback (Firefox, Samsung Internet, or prompt not fired): toggle compact dropdown
    setAndroidFallbackOpen((prev) => !prev);
  }, [envState.platform, isPrompting, storeSnapshot.canNativeInstall]);

  if (!shouldRender) {
    return null;
  }

  return (
    <>
      <aside
        role="region"
        aria-label="Karşılaş uygulamasını yükle"
        data-testid="top-install-banner"
        data-platform={envState.platform}
        data-ios-browser={envState.iosBrowser ?? ''}
        data-native-ready={storeSnapshot.canNativeInstall ? 'true' : 'false'}
        className={`sticky top-0 z-40 shrink-0 w-full pt-[env(safe-area-inset-top,0px)] select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent] ${
          isDismissing ? 'top-install-banner-exit' : 'top-install-banner-enter'
        }`}
      >
        {/* Compact Single-Row Dark Glassmorphic Bar (~60px) */}
        <div className="relative mx-3 mt-2 mb-1 min-h-[60px] rounded-2xl bg-[#111426]/95 backdrop-blur-md border border-[#00E5FF]/25 px-3 py-2 flex items-center gap-2.5 overflow-hidden shadow-[0_10px_28px_rgba(0,0,0,0.45),0_0_0_1px_rgba(236,72,153,0.16),0_0_22px_rgba(0,229,255,0.12)]">
          {/* Subtle Cyan-to-Pink Hairline Top Glow */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[1.5px] bg-gradient-to-r from-[#00E5FF]/90 via-[#8B5CF6]/80 to-[#EC4899]/90"
          />

          {/* Left: 38x38 Karşılaş App Icon */}
          <div className="w-[38px] h-[38px] rounded-xl overflow-hidden shrink-0 ring-1 ring-white/15 bg-[#0b0d17] shadow-[0_4px_12px_rgba(0,229,255,0.2)]">
            <img
              src="/logo.png"
              alt="Karşılaş"
              draggable={false}
              className="w-full h-full object-cover scale-[1.03] block"
            />
          </div>

          {/* Middle: Crisp Title + Single-Line Subtitle */}
          <div className="min-w-0 flex-1">
            <p className="text-[13.5px] font-bold text-white leading-tight tracking-tight truncate">
              Karşılaş
            </p>
            <p className="text-[11px] font-medium text-[#94A3B8] leading-tight mt-0.5 truncate">
              Uygulamayı yükle • Anlık bildirim
            </p>
          </div>

          {/* Right: Gradient "Yükle" Pill CTA + Subtle Dismiss × */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              data-testid="top-install-cta"
              disabled={isPrompting}
              onClick={() => void handleInstallClick()}
              className="top-install-cta-shimmer relative overflow-hidden min-h-[34px] px-3.5 rounded-full bg-gradient-to-r from-[#00E5FF] via-[#6366F1] to-[#EC4899] text-white text-[12px] font-bold tracking-tight shadow-[0_4px_14px_rgba(0,229,255,0.3)] hover:brightness-110 active:scale-[0.97] transition-all cursor-pointer disabled:opacity-75 whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00E5FF]"
            >
              <span className="relative z-10">Yükle</span>
            </button>

            <button
              type="button"
              data-testid="top-install-dismiss"
              onClick={handleDismiss}
              aria-label="Kapat"
              className="w-7 h-7 rounded-full flex items-center justify-center text-[#94A3B8] hover:text-white hover:bg-white/[0.1] transition-colors cursor-pointer shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00E5FF]"
            >
              <X className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Android Fallback Compact Drop-Down Card (when beforeinstallprompt has not fired) */}
        {envState.platform === 'android' && androidFallbackOpen && (
          <div
            data-testid="android-install-fallback-card"
            className="top-install-dropdown-enter mx-3 mb-1.5 rounded-2xl bg-[#111426]/95 backdrop-blur-md border border-[#00E5FF]/25 px-3.5 py-3 shadow-[0_12px_30px_rgba(0,0,0,0.5)]"
          >
            <div className="flex items-start gap-2.5">
              <span className="w-7 h-7 rounded-xl bg-[#00E5FF]/14 border border-[#00E5FF]/35 text-[#00E5FF] flex items-center justify-center shrink-0 mt-0.5">
                <MoreVertical className="w-4 h-4" strokeWidth={2.3} aria-hidden="true" />
              </span>
              <p className="flex-1 min-w-0 text-[12px] text-[#E2E8F0] leading-relaxed">
                <strong className="font-semibold text-white">1.</strong> Tarayıcı menüsüne{' '}
                <strong className="font-semibold text-[#00E5FF]">(⋮)</strong> dokun →{' '}
                <strong className="font-semibold text-white">2.</strong> &apos;Uygulamayı
                yükle&apos; veya &apos;Ana ekrana ekle&apos;yi seç
              </p>
              <button
                type="button"
                data-testid="android-install-fallback-close"
                onClick={() => setAndroidFallbackOpen(false)}
                aria-label="Talimatı kapat"
                className="w-6 h-6 rounded-full text-[#94A3B8] hover:text-white hover:bg-white/10 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" strokeWidth={2.2} aria-hidden="true" />
              </button>
            </div>
          </div>
        )}
      </aside>

      {/* iOS GPU-Accelerated Animated 2-Step Visual Guide */}
      {envState.platform === 'ios' && iosGuideOpen && envState.iosBrowser && (
        <IOSInstallGuideModal
          iosBrowser={envState.iosBrowser}
          onClose={() => setIosGuideOpen(false)}
        />
      )}
    </>
  );
}
