import { Download, MoreVertical, PlusSquare, Share, Smartphone, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="offline-indicator"
      className="bg-amber-50/95 dark:bg-[#1E1608]/95 backdrop-blur-md border-b border-amber-200/90 dark:border-[#F59E0B]/35 px-3.5 pt-[max(env(safe-area-inset-top),6px)] pb-1.5 flex items-center justify-center gap-2 text-[11.5px] font-semibold text-amber-900 dark:text-[#FDE68A] shrink-0 z-[70]"
    >
      <WifiOff
        className="w-3.5 h-3.5 text-amber-600 dark:text-[#F59E0B] shrink-0"
        strokeWidth={2.2}
        aria-hidden="true"
      />
      <span>İnternet bağlantısı bekleniyor...</span>
    </div>
  );
}

function IOSAnimatedInstallGuideStage() {
  return (
    <div
      aria-hidden="true"
      data-testid="pwa-ios-animated-guide"
      className="relative h-[68px] rounded-xl bg-[#070A16]/90 border border-white/10 overflow-hidden px-3 py-2 flex items-center justify-center"
    >
      {/* Subtle radial cyan-to-magenta ambient glow */}
      <div className="pointer-events-none absolute -inset-4 bg-[radial-gradient(circle_at_30%_50%,rgba(0,229,255,0.14),transparent_55%),radial-gradient(circle_at_75%_50%,rgba(236,72,153,0.14),transparent_55%)]" />

      {/* Phase 1: Safari bottom bar Share icon (square + up arrow) with pulsing tap ring */}
      <div className="pwa-guide-phase-1 absolute inset-0 px-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-5 h-5 rounded-full bg-[#00E5FF]/20 border border-[#00E5FF]/50 text-[#00E5FF] text-[10px] font-bold flex items-center justify-center shrink-0">
            1
          </span>
          <span className="text-[11px] font-semibold text-slate-200 truncate">
            Alt menüden Paylaş&apos;a dokun
          </span>
        </div>

        <div className="relative flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white/[0.06] border border-white/12 shrink-0">
          <span className="w-2.5 h-0.5 rounded-full bg-white/25" />
          <div className="relative flex items-center justify-center">
            <span className="pwa-guide-tap-pulse absolute -inset-1.5 rounded-full border border-[#00E5FF]/70 bg-[#00E5FF]/20" />
            <span className="relative w-7 h-7 rounded-lg bg-neon-gradient flex items-center justify-center text-white shadow-[0_0_12px_rgba(0,229,255,0.45)]">
              <Share className="w-3.5 h-3.5" strokeWidth={2.4} />
            </span>
          </div>
          <span className="w-2.5 h-0.5 rounded-full bg-white/25" />
        </div>
      </div>

      {/* Phase 2: iOS Action Sheet "Ana Ekrana Ekle" + top-right "Ekle" confirm pill */}
      <div className="pwa-guide-phase-2 absolute inset-0 px-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <span className="w-5 h-5 rounded-full bg-[#EC4899]/20 border border-[#EC4899]/55 text-[#F472B6] text-[10px] font-bold flex items-center justify-center shrink-0">
            2
          </span>
          <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.08] border border-white/15 min-w-0">
            <PlusSquare className="w-3.5 h-3.5 text-[#00E5FF] shrink-0" strokeWidth={2.2} />
            <span className="text-[10.5px] font-semibold text-white truncate">
              Ana Ekrana Ekle
            </span>
          </div>
        </div>

        <span className="relative px-2.5 py-1 rounded-lg bg-neon-gradient text-[10.5px] font-bold text-white shadow-[0_0_12px_rgba(236,72,153,0.45)] shrink-0">
          Ekle
        </span>
      </div>
    </div>
  );
}

function AndroidAnimatedInstallGuideStage({ isNativePrompt }: { isNativePrompt: boolean }) {
  if (isNativePrompt) {
    return (
      <div
        aria-hidden="true"
        data-testid="pwa-android-animated-preview"
        className="relative h-[56px] rounded-xl bg-[#070A16]/90 border border-white/10 overflow-hidden px-3 py-2 flex items-center justify-between gap-3"
      >
        <div className="pointer-events-none absolute -inset-4 bg-[radial-gradient(circle_at_25%_50%,rgba(0,229,255,0.14),transparent_55%),radial-gradient(circle_at_80%_50%,rgba(236,72,153,0.14),transparent_55%)]" />
        <div className="relative flex items-center gap-2.5 min-w-0">
          <span className="w-8 h-8 rounded-xl bg-white/[0.08] border border-[#00E5FF]/35 flex items-center justify-center shrink-0">
            <Smartphone className="w-4 h-4 text-[#00E5FF]" strokeWidth={2.1} />
          </span>
          <span className="text-[11px] font-medium text-slate-200 truncate">
            Tek dokunuşla tam ekran uygulama deneyimi
          </span>
        </div>
        <span className="pwa-guide-download-bounce relative w-7 h-7 rounded-full bg-neon-gradient flex items-center justify-center text-white shrink-0 shadow-[0_0_12px_rgba(0,229,255,0.4)]">
          <Download className="w-3.5 h-3.5" strokeWidth={2.4} />
        </span>
      </div>
    );
  }

  return (
    <div
      aria-hidden="true"
      data-testid="pwa-android-animated-guide"
      className="relative h-[68px] rounded-xl bg-[#070A16]/90 border border-white/10 overflow-hidden px-3 py-2 flex items-center justify-center"
    >
      <div className="pointer-events-none absolute -inset-4 bg-[radial-gradient(circle_at_30%_50%,rgba(0,229,255,0.14),transparent_55%),radial-gradient(circle_at_75%_50%,rgba(236,72,153,0.14),transparent_55%)]" />

      {/* Phase 1: Chrome/Android top-right Menu (⋮) tap */}
      <div className="pwa-guide-phase-1 absolute inset-0 px-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-5 h-5 rounded-full bg-[#00E5FF]/20 border border-[#00E5FF]/50 text-[#00E5FF] text-[10px] font-bold flex items-center justify-center shrink-0">
            1
          </span>
          <span className="text-[11px] font-semibold text-slate-200 truncate">
            Sağ üst Menü simgesine dokun
          </span>
        </div>

        <div className="relative flex items-center justify-center px-2.5 py-1.5 rounded-xl bg-white/[0.06] border border-white/12 shrink-0">
          <span className="pwa-guide-tap-pulse absolute inset-0.5 rounded-lg border border-[#00E5FF]/70 bg-[#00E5FF]/20" />
          <span className="relative w-7 h-7 rounded-lg bg-neon-gradient flex items-center justify-center text-white shadow-[0_0_12px_rgba(0,229,255,0.45)]">
            <MoreVertical className="w-4 h-4" strokeWidth={2.4} />
          </span>
        </div>
      </div>

      {/* Phase 2: Menu option "Ana ekrana ekle / Uygulamayı yükle" */}
      <div className="pwa-guide-phase-2 absolute inset-0 px-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <span className="w-5 h-5 rounded-full bg-[#EC4899]/20 border border-[#EC4899]/55 text-[#F472B6] text-[10px] font-bold flex items-center justify-center shrink-0">
            2
          </span>
          <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.08] border border-white/15 min-w-0">
            <Download className="w-3.5 h-3.5 text-[#00E5FF] shrink-0" strokeWidth={2.2} />
            <span className="text-[10.5px] font-semibold text-white truncate">
              Ana ekrana ekle
            </span>
          </div>
        </div>

        <span className="relative px-2.5 py-1 rounded-lg bg-neon-gradient text-[10.5px] font-bold text-white shadow-[0_0_12px_rgba(236,72,153,0.45)] shrink-0">
          Yükle
        </span>
      </div>
    </div>
  );
}

interface PWAInstallBannerProps {
  /** Inline mode mounts cleanly directly underneath the Share ("Paylaş") action with zero overlap. */
  variant?: 'inline' | 'floating';
  hasBottomNav?: boolean;
}

export function PWAInstallBanner({
  variant = 'inline',
  hasBottomNav = false,
}: PWAInstallBannerProps) {
  const { isDelayElapsed, bannerMode, triggerInstall, dismissBanner } = usePWAInstall();

  if (bannerMode === 'hidden') {
    return null;
  }

  // Only gate floating mode on the initial delay; inline mode renders immediately without layout jump.
  if (variant === 'floating' && !isDelayElapsed) {
    return null;
  }

  const wrapperClass =
    variant === 'floating'
      ? `absolute inset-x-3 z-[75] animate-toast-enter ${
          hasBottomNav
            ? 'bottom-[calc(max(10px,calc(env(safe-area-inset-bottom)-10px))+68px)]'
            : 'bottom-[calc(max(env(safe-area-inset-bottom),16px)+4px)]'
        }`
      : 'mt-3 w-full';

  return (
    <aside
      role="region"
      aria-label="Karşılaş uygulamasını ana ekrana ekle"
      data-testid="pwa-install-banner"
      data-platform={bannerMode}
      data-variant={variant}
      className={wrapperClass}
    >
      <div className="pwa-install-glass relative overflow-hidden rounded-2xl p-3.5 space-y-3">
        {/* Cyan-to-Magenta Neon Accent Hairline */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-neon-gradient opacity-90"
        />

        {/* Header Row: App Icon + Title + Close Button */}
        <div className="flex items-start gap-2.5">
          <div className="w-10 h-10 rounded-[11px] shrink-0 overflow-hidden ring-1 ring-white/20 shadow-[0_4px_14px_rgba(0,229,255,0.18)] flex items-center justify-center bg-[#0b0d17]">
            <img
              src="/logo.png"
              alt="Karşılaş"
              draggable={false}
              className="w-full h-full object-cover scale-[1.03] block"
            />
          </div>

          <div className="flex-1 min-w-0">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3
                  data-testid="pwa-install-title"
                  className="text-[13px] font-bold tracking-tight text-slate-900 dark:text-[#F8FAFC] leading-snug"
                >
                  Ana Ekrana Ekle
                </h3>
                <p className="text-[11px] text-slate-600 dark:text-[#94A3B8] leading-snug mt-0.5">
                  Karşılaş&apos;ı uygulama gibi tek dokunuşla aç.
                </p>
              </div>

              <button
                type="button"
                data-testid="pwa-install-dismiss"
                onClick={dismissBanner}
                aria-label="Kapat"
                className="-mt-1 -mr-1 w-7 h-7 rounded-full flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 dark:text-[#94A3B8] dark:hover:text-white dark:hover:bg-white/10 transition-colors cursor-pointer shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
              >
                <X className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>

        {/* Platform-Specific Animated Visual Guide & Turkish Instructions */}
        {bannerMode === 'ios' && (
          <>
            <IOSAnimatedInstallGuideStage />

            <ol
              data-testid="pwa-ios-instructions"
              className="space-y-1.5 text-[11.5px] text-slate-700 dark:text-[#CBD5E1] leading-relaxed"
            >
              <li className="flex items-start gap-2">
                <span className="mt-0.5 w-4 h-4 rounded-full bg-cyan-500/15 border border-cyan-500/35 text-cyan-700 dark:text-[#00E5FF] text-[10px] font-bold flex items-center justify-center shrink-0 tabular-nums">
                  1
                </span>
                <span>
                  Alt menüdeki{' '}
                  <strong className="font-semibold text-slate-900 dark:text-white">
                    Paylaş
                  </strong>{' '}
                  (kare ve yukarı ok) simgesine dokun.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="mt-0.5 w-4 h-4 rounded-full bg-pink-500/15 border border-pink-500/35 text-pink-700 dark:text-[#F472B6] text-[10px] font-bold flex items-center justify-center shrink-0 tabular-nums">
                  2
                </span>
                <span>
                  Açılan menüden{' '}
                  <strong className="font-semibold text-slate-900 dark:text-white">
                    Ana Ekrana Ekle
                  </strong>{' '}
                  seçeneğine bas ve sağ üstten{' '}
                  <strong className="font-semibold text-slate-900 dark:text-white">Ekle</strong> de.
                </span>
              </li>
            </ol>

            <div className="flex justify-end">
              <button
                type="button"
                data-testid="pwa-install-later-btn"
                onClick={dismissBanner}
                className="min-h-[34px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200/80 dark:bg-white/[0.07] dark:hover:bg-white/[0.12] border border-slate-200/80 dark:border-white/10 text-[11.5px] font-semibold text-slate-700 dark:text-[#CBD5E1] transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
              >
                Daha Sonra
              </button>
            </div>
          </>
        )}

        {bannerMode === 'android' && (
          <>
            <AndroidAnimatedInstallGuideStage isNativePrompt={true} />

            <div className="flex items-center gap-2">
              <button
                type="button"
                data-testid="pwa-install-cta"
                onClick={() => void triggerInstall()}
                className="flex-1 min-h-[40px] px-3.5 rounded-xl border-0 bg-neon-gradient bg-no-repeat bg-origin-border bg-clip-border overflow-hidden hover:brightness-110 active:scale-[0.99] shadow-none dark:shadow-neon-dual text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
              >
                <Download className="w-3.5 h-3.5 shrink-0" strokeWidth={2.4} aria-hidden="true" />
                <span>Uygulamayı Yükle</span>
              </button>

              <button
                type="button"
                data-testid="pwa-install-later-btn"
                onClick={dismissBanner}
                className="min-h-[40px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200/80 dark:bg-white/[0.07] dark:hover:bg-white/[0.12] border border-slate-200/80 dark:border-white/10 text-[11.5px] font-semibold text-slate-700 dark:text-[#CBD5E1] transition-colors cursor-pointer shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
              >
                Daha Sonra
              </button>
            </div>
          </>
        )}

        {bannerMode === 'android_guide' && (
          <>
            <AndroidAnimatedInstallGuideStage isNativePrompt={false} />

            <ol
              data-testid="pwa-android-instructions"
              className="space-y-1.5 text-[11.5px] text-slate-700 dark:text-[#CBD5E1] leading-relaxed"
            >
              <li className="flex items-start gap-2">
                <span className="mt-0.5 w-4 h-4 rounded-full bg-cyan-500/15 border border-cyan-500/35 text-cyan-700 dark:text-[#00E5FF] text-[10px] font-bold flex items-center justify-center shrink-0 tabular-nums">
                  1
                </span>
                <span>
                  Tarayıcının sağ üstündeki{' '}
                  <strong className="font-semibold text-slate-900 dark:text-white">
                    Menü (⋮)
                  </strong>{' '}
                  simgesine dokun.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="mt-0.5 w-4 h-4 rounded-full bg-pink-500/15 border border-pink-500/35 text-pink-700 dark:text-[#F472B6] text-[10px] font-bold flex items-center justify-center shrink-0 tabular-nums">
                  2
                </span>
                <span>
                  Açılan menüden{' '}
                  <strong className="font-semibold text-slate-900 dark:text-white">
                    Ana ekrana ekle
                  </strong>{' '}
                  veya{' '}
                  <strong className="font-semibold text-slate-900 dark:text-white">
                    Uygulamayı yükle
                  </strong>{' '}
                  seçeneğine bas.
                </span>
              </li>
            </ol>

            <div className="flex justify-end">
              <button
                type="button"
                data-testid="pwa-install-later-btn"
                onClick={dismissBanner}
                className="min-h-[34px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200/80 dark:bg-white/[0.07] dark:hover:bg-white/[0.12] border border-slate-200/80 dark:border-white/10 text-[11.5px] font-semibold text-slate-700 dark:text-[#CBD5E1] transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
              >
                Daha Sonra
              </button>
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
