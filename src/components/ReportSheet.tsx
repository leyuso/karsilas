import { useRef, useState } from 'react';
import { AlertTriangle, ShieldAlert, X } from 'lucide-react';
import { REPORT_CATEGORIES, type ReportCategoryId } from '../types/radar';

interface ReportSheetProps {
  targetName: string;
  onSubmit: (
    category: ReportCategoryId,
    alsoBlock: boolean,
    details?: string
  ) => Promise<{ ok: boolean; error?: string } | void> | void;
  onClose: () => void;
}

export function ReportSheet({ targetName, onSubmit, onClose }: ReportSheetProps) {
  const [selectedCategory, setSelectedCategory] = useState<ReportCategoryId>(
    'underage_or_urgent_safety'
  );
  const [details, setDetails] = useState('');
  const [alsoBlock, setAlsoBlock] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const submitLockRef = useRef(false);

  const handleConfirmSubmit = async () => {
    if (submitLockRef.current || submitting) return;
    submitLockRef.current = true;
    setSubmitting(true);
    setErrorMessage(null);
    try {
      const result = await onSubmit(selectedCategory, alsoBlock, details.trim());
      if (result && result.ok === false) {
        setErrorMessage(result.error?.trim() || 'Şikayet gönderilemedi. Lütfen tekrar dene.');
      }
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="report-sheet-title"
      data-testid="report-sheet-modal"
      className="fixed inset-0 z-[100] bg-slate-900/45 dark:bg-black/75 backdrop-blur-sm flex items-end sm:items-center lg:items-center lg:justify-center justify-center p-0 sm:p-4 lg:p-6"
    >
      <div className="w-full max-w-[430px] lg:max-w-lg rounded-t-3xl sm:rounded-3xl lg:rounded-2xl lg:my-auto bg-white dark:bg-[#101426] border border-slate-200/90 dark:border-white/12 p-5 pb-safe lg:pb-5 max-h-[88dvh] overflow-y-auto">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-red-50 dark:bg-[#EF4444]/15 border border-red-200 dark:border-[#EF4444]/35 flex items-center justify-center shrink-0">
              <ShieldAlert className="w-5 h-5 text-red-600 dark:text-[#EF4444]" strokeWidth={2} />
            </div>
            <div>
              <h2 id="report-sheet-title" className="text-base font-bold text-slate-900 dark:text-[#F8FAFC]">
                {alsoBlock ? 'Bildir ve Engelle' : 'Kullanıcıyı Bildir'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-[#94A3B8] mt-0.5">
                {alsoBlock
                  ? `${targetName} bildirilir ve anında engellenir.`
                  : `${targetName} hakkında bildirim gönder. Ekibimiz inceleyecektir.`}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Kapat"
            className="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-transparent dark:hover:bg-white/10 flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-[#94A3B8] dark:hover:text-[#F8FAFC] cursor-pointer disabled:opacity-50"
          >
            <X className="w-5 h-5" strokeWidth={2} />
          </button>
        </div>

        <fieldset className="mt-4 space-y-2" disabled={submitting}>
          <legend className="text-xs font-medium text-slate-600 dark:text-[#94A3B8] mb-2">Bildirim nedeni seç</legend>
          {REPORT_CATEGORIES.map((category) => {
            const active = selectedCategory === category.id;
            const isPriority = Boolean(category.highPriority);
            return (
              <label
                key={category.id}
                data-testid={`report-option-${category.id}`}
                className={`block rounded-2xl p-3 border transition-colors cursor-pointer ${
                  active
                    ? isPriority
                      ? 'bg-red-50 border-red-500 text-slate-900 dark:bg-[#EF4444]/18 dark:border-[#EF4444] dark:text-[#F8FAFC]'
                      : 'bg-red-50/70 border-red-400 text-slate-900 dark:bg-[#EF4444]/10 dark:border-[#EF4444]/65 dark:text-[#F8FAFC]'
                    : isPriority
                      ? 'bg-red-50/40 border-red-200 text-slate-900 hover:border-red-300 dark:bg-[#EF4444]/8 dark:border-[#EF4444]/35 dark:text-[#F8FAFC] dark:hover:border-[#EF4444]/60'
                      : 'bg-slate-50 border-slate-200 text-slate-700 hover:text-slate-900 dark:bg-[#070913]/80 dark:border-white/[0.08] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <input
                    type="radio"
                    name="report-category"
                    value={category.id}
                    checked={active}
                    onChange={() => {
                      setSelectedCategory(category.id);
                      if (errorMessage) setErrorMessage(null);
                    }}
                    className="mt-1 accent-[#EF4444]"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {isPriority && (
                        <AlertTriangle className="w-3.5 h-3.5 text-red-600 dark:text-[#EF4444] shrink-0" />
                      )}
                      <span className="block text-xs font-bold text-slate-900 dark:text-[#F8FAFC]">
                        {category.label}
                      </span>
                    </div>
                    <span className="block text-[11px] text-slate-500 dark:text-[#94A3B8] mt-0.5 leading-snug">
                      {category.description}
                    </span>
                  </div>
                </div>
              </label>
            );
          })}
        </fieldset>

        <textarea
          rows={2}
          maxLength={280}
          disabled={submitting}
          value={details}
          onChange={(e) => setDetails(e.target.value.slice(0, 280))}
          placeholder="İstersen kısa bir açıklama ekle (isteğe bağlı)..."
          className="mt-3 w-full rounded-xl bg-slate-50 dark:bg-[#070913]/80 border border-slate-200 dark:border-white/12 px-3 py-2 text-xs text-slate-900 dark:text-[#F8FAFC] placeholder:text-slate-400 dark:placeholder:text-[#94A3B8]/60 focus:outline-none focus:border-cyan-500 dark:focus:border-[#00E5FF] resize-none disabled:opacity-60"
        />

        <label
          data-testid="report-also-block-label"
          className="mt-3 flex items-center gap-2.5 rounded-xl bg-slate-50 dark:bg-white/[0.04] border border-slate-200 dark:border-white/10 px-3 py-2.5 cursor-pointer select-none"
        >
          <input
            type="checkbox"
            data-testid="report-also-block-checkbox"
            checked={alsoBlock}
            disabled={submitting}
            onChange={(e) => setAlsoBlock(e.target.checked)}
            className="w-4 h-4 rounded accent-[#EF4444] shrink-0 cursor-pointer"
          />
          <span className="text-xs font-semibold text-slate-700 dark:text-[#E2E8F0]">
            Bu kullanıcıyı aynı zamanda engelle
          </span>
        </label>

        {errorMessage && (
          <p
            role="alert"
            data-testid="report-sheet-error"
            className="mt-3 rounded-xl bg-rose-50 dark:bg-rose-500/12 border border-rose-200 dark:border-rose-500/35 px-3 py-2 text-xs text-rose-700 dark:text-rose-200 leading-snug"
          >
            {errorMessage}
          </p>
        )}

        <p className="mt-3 text-[11px] text-slate-500 dark:text-[#94A3B8] leading-relaxed">
          Acil güvenlik ve 18 yaş altı ihbarları en yüksek öncelikle ele alınır ve genellikle 24
          saat içinde (acil vakalarda en kısa sürede) incelenerek gerekli işlem uygulanır.
        </p>

        <div className="mt-4 flex gap-2.5">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="flex-1 min-h-[46px] rounded-xl bg-slate-100 hover:bg-slate-200/80 border border-slate-200 text-sm font-medium text-slate-700 dark:bg-white/[0.06] dark:border-white/10 dark:text-[#94A3B8] dark:hover:text-[#F8FAFC] cursor-pointer disabled:opacity-50"
          >
            Vazgeç
          </button>
          <button
            type="button"
            disabled={submitting}
            data-testid="report-submit-btn"
            onClick={() => void handleConfirmSubmit()}
            className="flex-1 min-h-[46px] rounded-xl bg-[#EF4444] hover:bg-[#DC2626] text-white font-semibold text-sm transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-wait"
          >
            {submitting ? 'Gönderiliyor...' : alsoBlock ? 'Bildir ve Engelle' : 'Bildir'}
          </button>
        </div>
      </div>
    </div>
  );
}
