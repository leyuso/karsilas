import { RefreshCw, X } from 'lucide-react';

interface PwaUpdateBannerProps {
  visible: boolean;
  isUpdating: boolean;
  hasBottomNav: boolean;
  onUpdate: () => void;
  onDismiss: () => void;
}

export function PwaUpdateBanner({
  visible,
  isUpdating,
  hasBottomNav,
  onUpdate,
  onDismiss,
}: PwaUpdateBannerProps) {
  if (!visible) return null;

  const bottomPositionClass = hasBottomNav
    ? 'bottom-[calc(env(safe-area-inset-bottom)+74px)] sm:bottom-[76px]'
    : 'bottom-[calc(env(safe-area-inset-bottom)+16px)] sm:bottom-4';

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="pwa-update-banner"
      className={`fixed sm:absolute inset-x-3 ${bottomPositionClass} z-[92] pointer-events-none flex justify-center animate-toast-enter`}
    >
      <div className="pointer-events-auto w-full max-w-[406px] rounded-2xl bg-white dark:bg-[#101426] border border-slate-200 dark:border-[#00E5FF]/35 px-3.5 py-2.5 flex items-center justify-between gap-2.5 shadow-lg shadow-slate-900/12 dark:shadow-black/65">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-xl bg-cyan-50 dark:bg-[#00E5FF]/12 border border-cyan-200/80 dark:border-[#00E5FF]/25 flex items-center justify-center shrink-0">
            <RefreshCw
              className={`w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF] ${
                isUpdating ? 'animate-spin' : ''
              }`}
              strokeWidth={2.3}
            />
          </div>
          <span className="text-[13px] font-semibold text-slate-900 dark:text-[#F8FAFC] truncate">
            Yeni sürüm hazır
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            data-testid="pwa-update-apply-btn"
            disabled={isUpdating}
            onClick={onUpdate}
            className="min-h-[34px] px-3.5 rounded-xl bg-neon-gradient text-white text-[12px] font-bold tracking-tight transition-opacity disabled:opacity-75 cursor-pointer disabled:cursor-wait inline-flex items-center gap-1.5"
          >
            {isUpdating ? 'Güncelleniyor...' : 'Güncelle'}
          </button>

          <button
            type="button"
            data-testid="pwa-update-dismiss-btn"
            disabled={isUpdating}
            onClick={onDismiss}
            aria-label="Kapat"
            className="w-7 h-7 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:text-[#94A3B8] dark:hover:text-white dark:hover:bg-white/[0.08] flex items-center justify-center transition-colors disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
          >
            <X className="w-3.5 h-3.5" strokeWidth={2.2} />
          </button>
        </div>
      </div>
    </div>
  );
}
