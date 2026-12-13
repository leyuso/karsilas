import { Download, Share, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="bg-amber-50 dark:bg-[#F59E0B]/15 border-b border-amber-200 dark:border-[#F59E0B]/35 px-4 pt-[max(env(safe-area-inset-top),8px)] pb-2 flex items-center justify-center gap-2 text-xs font-medium text-amber-800 dark:text-[#FDE68A] shrink-0 z-[70]"
    >
      <WifiOff className="w-3.5 h-3.5 text-amber-600 dark:text-[#F59E0B]" strokeWidth={2} />
      <span>Çevrimdışı mod — Önbellekteki veriler gösteriliyor</span>
    </div>
  );
}

interface PWAInstallBannerProps {
  hasBottomNav?: boolean;
}

export function PWAInstallBanner({ hasBottomNav = false }: PWAInstallBannerProps) {
  const { isDelayElapsed, bannerMode, triggerInstall, dismissBanner } = usePWAInstall();

  if (!isDelayElapsed || bannerMode === 'hidden') {
    return null;
  }

  return (
    <aside
      role="region"
      aria-label="Karşılaş uygulamasını ana ekrana ekle"
      data-testid="pwa-install-banner"
      data-platform={bannerMode}
      className={`absolute inset-x-3 z-[75] animate-toast-enter ${
        hasBottomNav
          ? 'bottom-[calc(max(10px,calc(env(safe-area-inset-bottom)-10px))+68px)]'
          : 'bottom-[calc(max(env(safe-area-inset-bottom),16px)+4px)]'
      }`}
    >
      <div className="relative overflow-hidden rounded-2xl bg-white/95 dark:bg-[#0D1120]/95 backdrop-blur-xl border border-slate-200/90 dark:border-white/15 shadow-[0_14px_34px_rgba(15,23,42,0.16)] dark:shadow-[0_14px_40px_rgba(0,0,0,0.72),0_0_24px_rgba(0,229,255,0.14)] p-3.5">
        {/* Subtle Pink-Cyan Neon Accent Hairline */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-neon-gradient opacity-85"
        />

        <div className="flex items-start gap-3">
          {/* App Icon Thumbnail */}
          <div className="w-11 h-11 rounded-[14px] p-[1.5px] bg-neon-gradient shadow-none dark:shadow-neon-cyan shrink-0 overflow-hidden mt-0.5">
            <img
              src="/logo.png"
              alt="Karşılaş"
              className="w-full h-full object-cover rounded-[12.5px] bg-white dark:bg-[#070913]"
            />
          </div>

          {/* Turkish Copy + Platform Action */}
          <div className="flex-1 min-w-0 pr-1">
            <div className="flex items-start justify-between gap-2">
              <h2
                data-testid="pwa-install-title"
                className="text-[13.5px] font-bold tracking-tight text-slate-900 dark:text-[#F8FAFC] leading-snug"
              >
                Karşılaş&apos;ı Ana Ekrana Ekle
              </h2>
              <button
                type="button"
                data-testid="pwa-install-dismiss"
                onClick={dismissBanner}
                aria-label="Kapat"
                className="-mt-1 -mr-1.5 w-7 h-7 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-900 hover:bg-slate-100 dark:text-[#94A3B8] dark:hover:text-white dark:hover:bg-white/10 transition-colors cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" strokeWidth={2.2} />
              </button>
            </div>

            {bannerMode === 'android' ? (
              <>
                <p className="mt-0.5 text-[11.5px] text-slate-600 dark:text-[#CBD5E1] leading-snug">
                  Uygulama gibi tam ekran ve hızlı kullan.
                </p>
                <button
                  type="button"
                  data-testid="pwa-install-cta"
                  onClick={() => void triggerInstall()}
                  className="mt-2.5 w-full min-h-[38px] px-3.5 rounded-xl bg-neon-gradient hover:brightness-110 active:scale-[0.99] shadow-none dark:shadow-neon-dual text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 shrink-0" strokeWidth={2.4} />
                  <span>Ana Ekrana Ekle</span>
                </button>
              </>
            ) : (
              <p
                data-testid="pwa-ios-instructions"
                className="mt-1 text-[11.5px] text-slate-600 dark:text-[#CBD5E1] leading-relaxed"
              >
                Alt menüdeki{' '}
                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-cyan-700 dark:bg-white/[0.08] dark:border-white/12 dark:text-[#00E5FF] font-semibold align-baseline">
                  <Share className="w-3 h-3 shrink-0" strokeWidth={2.3} />
                  <span>Paylaş</span>
                </span>{' '}
                simgesine dokunup &apos;Ana Ekrana Ekle&apos;yi seç.
              </p>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
}
