import { Clock, MapPinOff, ShieldAlert, ShieldCheck, X } from 'lucide-react';

interface MockGpsAlertModalProps {
  open: boolean;
  onClose: () => void;
  onDisableSimulation?: () => void;
}

export function MockGpsAlertModal({
  open,
  onClose,
  onDisableSimulation,
}: MockGpsAlertModalProps) {
  if (!open) return null;

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="mock-gps-title"
      data-testid="mock-gps-modal"
      className="fixed inset-0 z-[100] bg-slate-900/50 dark:bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-4"
    >
      <div className="w-full max-w-[380px] rounded-3xl bg-white dark:bg-[#0D101D] border border-red-200 dark:border-[#EF4444]/40 p-5 shadow-[0_20px_50px_rgba(15,23,42,0.18)] dark:shadow-[0_24px_64px_rgba(0,0,0,0.85)] space-y-4 animate-toast-enter">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-red-50 dark:bg-[#EF4444]/15 border border-red-200 dark:border-[#EF4444]/40 flex items-center justify-center shrink-0">
              <MapPinOff className="w-5 h-5 text-red-600 dark:text-[#EF4444]" strokeWidth={2.2} />
            </div>
            <div>
              <h2 id="mock-gps-title" className="text-base font-bold text-slate-900 dark:text-[#F8FAFC]">
                Sahte Konum Tespit Edildi
              </h2>
              <p className="text-[11px] text-red-600 dark:text-[#FCA5A5]">Görünürlük otomatik olarak duraklatıldı</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Kapat"
            className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-transparent dark:hover:bg-white/10 text-slate-500 hover:text-slate-900 dark:text-[#94A3B8] dark:hover:text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-slate-600 dark:text-[#CBD5E1] leading-relaxed">
          Karşılaş yalnızca gerçek fiziksel konumla çalışır. Sahte konum (Mock GPS) uygulamalarını
          kapatıp tekrar dene.
        </p>

        <div className="flex flex-col gap-2">
          {onDisableSimulation && (
            <button
              type="button"
              onClick={onDisableSimulation}
              className="w-full min-h-[46px] rounded-xl bg-neon-gradient hover:brightness-110 text-white font-bold text-xs cursor-pointer"
            >
              Simülasyonu Kapat ve Devam Et
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="w-full min-h-[44px] rounded-xl bg-slate-100 hover:bg-slate-200/80 border border-slate-200 text-slate-800 dark:bg-white/[0.07] dark:hover:bg-white/12 dark:border-white/12 text-xs font-semibold dark:text-[#F8FAFC] cursor-pointer"
          >
            Tamam
          </button>
        </div>
      </div>
    </div>
  );
}

export function SafetyPillarsCard() {
  return (
    <div className="rounded-2xl bg-slate-50 dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.08] p-3.5 space-y-2.5">
      <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-[#F8FAFC]">
        <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-[#10B981]" />
        <span>Karşılaş Güvenlik İlkeleri</span>
      </div>
      <div className="space-y-2 text-[11px] text-slate-600 dark:text-[#CBD5E1] leading-relaxed">
        <p className="flex items-start gap-2">
          <Clock className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF] shrink-0 mt-0.5" />
          <span>
            Sohbetler 10 dk sonunda (karşılıklı +10 dk uzatmada toplam 20 dk sonunda) yazışmaya
            kapanır; görünürlüğün kapandığında veya süresi dolduğunda konum yayının anında durur.
          </span>
        </p>
        <p className="flex items-start gap-2">
          <ShieldAlert className="w-3.5 h-3.5 text-pink-600 dark:text-[#EC4899] shrink-0 mt-0.5" />
          <span>
            Acil güvenlik ve 18 yaş altı ihbarları en yüksek öncelikle ele alınır ve genellikle 24
            saat içinde (acil vakalarda en kısa sürede) incelenerek gerekli işlem uygulanır.
          </span>
        </p>
      </div>
    </div>
  );
}
