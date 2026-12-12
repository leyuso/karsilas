import { useState } from 'react';
import { AlertTriangle, ShieldAlert, X } from 'lucide-react';
import { REPORT_CATEGORIES, type ReportCategoryId } from '../types/radar';

interface ReportSheetProps {
  targetName: string;
  onSubmit: (category: ReportCategoryId) => void;
  onClose: () => void;
}

export function ReportSheet({ targetName, onSubmit, onClose }: ReportSheetProps) {
  const [selectedCategory, setSelectedCategory] = useState<ReportCategoryId>(
    'underage_or_urgent_safety'
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="report-sheet-title"
      data-testid="report-sheet-modal"
      className="fixed inset-0 z-[100] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="w-full max-w-[430px] rounded-t-3xl sm:rounded-3xl bg-[#101426] border border-white/12 p-5 pb-safe max-h-[88dvh] overflow-y-auto">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-[#EF4444]/15 border border-[#EF4444]/35 flex items-center justify-center shrink-0">
              <ShieldAlert className="w-5 h-5 text-[#EF4444]" strokeWidth={2} />
            </div>
            <div>
              <h2 id="report-sheet-title" className="text-base font-bold text-[#F8FAFC]">
                Bildir ve Engelle
              </h2>
              <p className="text-xs text-[#94A3B8] mt-0.5">
                {targetName} anında engellenir ve sohbet kapatılır.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Kapat"
            className="w-9 h-9 rounded-full hover:bg-white/10 flex items-center justify-center text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
          >
            <X className="w-5 h-5" strokeWidth={2} />
          </button>
        </div>

        <fieldset className="mt-4 space-y-2">
          <legend className="text-xs font-medium text-[#94A3B8] mb-2">Bildirim nedeni seç</legend>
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
                      ? 'bg-[#EF4444]/18 border-[#EF4444] text-[#F8FAFC]'
                      : 'bg-[#EF4444]/10 border-[#EF4444]/65 text-[#F8FAFC]'
                    : isPriority
                      ? 'bg-[#EF4444]/8 border-[#EF4444]/35 text-[#F8FAFC] hover:border-[#EF4444]/60'
                      : 'bg-[#070913]/80 border-white/[0.08] text-[#94A3B8] hover:text-[#F8FAFC]'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <input
                    type="radio"
                    name="report-category"
                    value={category.id}
                    checked={active}
                    onChange={() => setSelectedCategory(category.id)}
                    className="mt-1 accent-[#EF4444]"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {isPriority && (
                        <AlertTriangle className="w-3.5 h-3.5 text-[#EF4444] shrink-0" />
                      )}
                      <span className="block text-xs font-bold text-[#F8FAFC]">
                        {category.label}
                      </span>
                    </div>
                    <span className="block text-[11px] text-[#94A3B8] mt-0.5 leading-snug">
                      {category.description}
                    </span>
                  </div>
                </div>
              </label>
            );
          })}
        </fieldset>

        <p className="mt-3 text-[11px] text-[#94A3B8] leading-relaxed">
          Acil güvenlik ve 18 yaş altı ihbarları öncelikli sıraya alınır ve en geç 2–4 saat içinde
          incelenerek gerekli işlem uygulanır.
        </p>

        <div className="mt-4 flex gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 min-h-[46px] rounded-xl bg-white/[0.06] border border-white/10 text-sm font-medium text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
          >
            Vazgeç
          </button>
          <button
            type="button"
            data-testid="report-submit-btn"
            onClick={() => onSubmit(selectedCategory)}
            className="flex-1 min-h-[46px] rounded-xl bg-[#EF4444] hover:bg-[#DC2626] text-white font-semibold text-sm transition-colors cursor-pointer"
          >
            Bildir ve Engelle
          </button>
        </div>
      </div>
    </div>
  );
}
