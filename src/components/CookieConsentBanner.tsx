import { useEffect, useState } from 'react';
import { Cookie, ExternalLink, ShieldCheck, X } from 'lucide-react';
import {
  applyCookieConsentChoice,
  shouldShowCookieConsentBanner,
  type CookieConsentValue,
} from '../utils/cookieConsent';

export interface CookieConsentBannerProps {
  /** Opens Karşılaş's full Privacy Policy modal if user wants deeper legal details */
  onOpenPrivacyPolicy?: () => void;
}

export function CookieConsentBanner({ onOpenPrivacyPolicy }: CookieConsentBannerProps) {
  const [visible, setVisible] = useState<boolean>(() => shouldShowCookieConsentBanner());
  const [policyModalOpen, setPolicyModalOpen] = useState(false);

  useEffect(() => {
    if (!policyModalOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPolicyModalOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [policyModalOpen]);

  const handleDecision = (choice: CookieConsentValue) => {
    applyCookieConsentChoice(choice);
    setPolicyModalOpen(false);
    setVisible(false);
  };

  if (!visible && !policyModalOpen) {
    return null;
  }

  return (
    <>
      {visible && (
        <aside
          role="region"
          aria-label="Çerez Tercihleri"
          data-testid="cookie-consent-banner"
          className="fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+76px)] z-[95] px-3 pointer-events-none flex justify-center"
        >
          <div className="pointer-events-auto w-full max-w-[412px] rounded-2xl bg-[#0f1629]/95 backdrop-blur-md border border-indigo-300/18 shadow-[0_12px_32px_rgba(0,0,0,0.48)] px-3.5 py-2.5 flex flex-col gap-2.5 animate-toast-enter">
            <p className="text-[11.5px] leading-snug text-slate-200/95">
              Trafiği ölçmek (Google Analytics) ve deneyimi iyileştirmek için çerezler kullanıyoruz.{' '}
              <button
                type="button"
                data-testid="cookie-policy-link"
                onClick={() => setPolicyModalOpen(true)}
                className="underline underline-offset-2 text-cyan-300 hover:text-cyan-200 font-medium cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 rounded-sm"
              >
                Çerez Politikası
              </button>
            </p>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                data-testid="cookie-consent-reject-btn"
                onClick={() => handleDecision('rejected')}
                className="min-h-[34px] px-3.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] border border-white/12 text-[11.5px] font-semibold text-slate-200 transition-colors cursor-pointer active:scale-[0.98]"
              >
                Reddet
              </button>
              <button
                type="button"
                data-testid="cookie-consent-accept-btn"
                onClick={() => handleDecision('accepted')}
                className="min-h-[34px] px-4 rounded-xl bg-gradient-to-r from-[#00E5FF] via-[#38BDF8] to-[#EC4899] hover:brightness-110 text-[11.5px] font-bold text-[#070B16] transition-all cursor-pointer active:scale-[0.98]"
              >
                Kabul Et
              </button>
            </div>
          </div>
        </aside>
      )}

      {policyModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="cookie-policy-modal-title"
          data-testid="cookie-policy-modal"
          onClick={() => setPolicyModalOpen(false)}
          className="fixed inset-0 z-[130] bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-3.5"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[400px] rounded-3xl bg-[#0f1629] border border-indigo-300/20 shadow-[0_20px_50px_rgba(0,0,0,0.6)] overflow-hidden animate-toast-enter"
          >
            <div className="px-4 py-3.5 border-b border-white/10 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-[#16203a] border border-indigo-300/20 flex items-center justify-center shrink-0">
                  <Cookie className="w-4 h-4 text-cyan-300" strokeWidth={2} aria-hidden="true" />
                </div>
                <h2
                  id="cookie-policy-modal-title"
                  className="text-sm font-bold text-slate-100 truncate"
                >
                  Çerez Politikası
                </h2>
              </div>
              <button
                type="button"
                data-testid="cookie-policy-close-btn"
                onClick={() => setPolicyModalOpen(false)}
                aria-label="Kapat"
                className="w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-slate-300 flex items-center justify-center cursor-pointer shrink-0 transition-colors"
              >
                <X className="w-4 h-4" strokeWidth={2.2} />
              </button>
            </div>

            <div className="p-4 space-y-3 text-xs text-slate-300 leading-relaxed">
              <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-3 space-y-1">
                <p className="font-semibold text-slate-100 flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" strokeWidth={2.2} />
                  <span>Zorunlu Çerezler (Her Zaman Aktif)</span>
                </p>
                <p className="text-[11.5px] text-slate-300/90">
                  Oturum güvenliği, tema tercihi ve temel uygulama işlevleri için gereklidir.
                </p>
              </div>

              <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-3 space-y-1">
                <p className="font-semibold text-slate-100">
                  Analitik Çerezler (Google Analytics)
                </p>
                <p className="text-[11.5px] text-slate-300/90">
                  Uygulama trafiğini ve kullanım performansını anonim olarak ölçmek için yalnızca
                  açık onayınla (<strong className="text-slate-100">Kabul Et</strong>) etkinleştirilir.
                  Reklam ve kişiselleştirme çerezleri varsayılan olarak kapalıdır.
                </p>
              </div>

              {onOpenPrivacyPolicy && (
                <button
                  type="button"
                  data-testid="cookie-policy-open-privacy-btn"
                  onClick={() => {
                    setPolicyModalOpen(false);
                    onOpenPrivacyPolicy();
                  }}
                  className="w-full min-h-[38px] px-3 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-indigo-300/20 text-[11.5px] font-semibold text-cyan-300 flex items-center justify-between gap-2 transition-colors cursor-pointer"
                >
                  <span>Gizlilik Politikası ve KVKK Detayları</span>
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" strokeWidth={2.2} />
                </button>
              )}

              <div className="grid grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => handleDecision('rejected')}
                  className="min-h-[38px] rounded-xl bg-white/[0.06] hover:bg-white/[0.11] border border-white/12 text-xs font-semibold text-slate-200 transition-colors cursor-pointer"
                >
                  Reddet
                </button>
                <button
                  type="button"
                  onClick={() => handleDecision('accepted')}
                  className="min-h-[38px] rounded-xl bg-gradient-to-r from-[#00E5FF] via-[#38BDF8] to-[#EC4899] hover:brightness-110 text-xs font-bold text-[#070B16] transition-all cursor-pointer"
                >
                  Kabul Et
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
