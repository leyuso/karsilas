import { useState } from 'react';
import { AlertCircle, LogOut, RefreshCw, Snowflake } from 'lucide-react';

interface FrozenAccountScreenProps {
  displayName?: string;
  onUnfreeze: () => Promise<{ ok: boolean; error?: string }>;
  onSignOut: () => void;
}

export function FrozenAccountScreen({
  displayName,
  onUnfreeze,
  onSignOut,
}: FrozenAccountScreenProps) {
  const [reactivating, setReactivating] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const handleReactivate = async () => {
    if (reactivating) return;
    setReactivating(true);
    setErrorText(null);
    try {
      const res = await onUnfreeze();
      if (!res.ok) {
        setErrorText(
          res.error || 'Hesabın şu an aktifleştirilemedi. Lütfen tekrar dene.',
        );
      }
    } catch {
      setErrorText('Beklenmeyen bir hata oluştu. Lütfen tekrar dene.');
    } finally {
      setReactivating(false);
    }
  };

  const safeName = displayName && displayName.trim().length > 0 ? displayName.trim() : null;

  return (
    <div
      data-testid="frozen-account-screen"
      className="min-h-[100dvh] w-full flex flex-col items-center justify-center bg-[#F5F7FA] dark:bg-[#070913] text-slate-900 dark:text-[#F8FAFC] px-5 py-10"
    >
      <div className="w-full max-w-[390px] rounded-[28px] bg-white dark:bg-[#101426] border border-slate-200 dark:border-white/12 p-7 flex flex-col items-center text-center shadow-none">
        <div className="mb-4 w-[62px] h-[62px] rounded-[20px] p-[2px] bg-neon-gradient flex items-center justify-center shrink-0">
          <div className="w-full h-full rounded-[18px] overflow-hidden bg-[#0b0d17] flex items-center justify-center">
            <img
              src="/logo.png"
              alt="Karşılaş"
              width={62}
              height={62}
              className="w-full h-full object-cover block"
            />
          </div>
        </div>

        <div className="w-13 h-13 rounded-2xl bg-cyan-50 dark:bg-[#00E5FF]/12 border border-cyan-200 dark:border-[#00E5FF]/30 flex items-center justify-center mb-4">
          <Snowflake className="w-6 h-6 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2} />
        </div>

        <h1 className="text-[22px] font-bold tracking-tight text-slate-900 dark:text-[#F8FAFC]">
          Hesabın Donduruldu
        </h1>

        <p className="mt-2.5 text-sm leading-relaxed text-slate-600 dark:text-[#94A3B8]">
          {safeName ? `${safeName}, hesabın` : 'Hesabın'} şu anda dondurulmuş durumda. Profilin
          Radarda ve eşleşmelerde gizli tutuluyor.
        </p>

        {errorText && (
          <div
            role="alert"
            data-testid="frozen-account-error"
            className="mt-4 w-full rounded-xl bg-red-50 dark:bg-[#EF4444]/12 border border-red-200 dark:border-[#EF4444]/35 px-3.5 py-2.5 flex items-start gap-2 text-left text-xs font-medium text-red-700 dark:text-[#FCA5A5]"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorText}</span>
          </div>
        )}

        <button
          type="button"
          data-testid="unfreeze-account-btn"
          disabled={reactivating}
          onClick={() => void handleReactivate()}
          className="mt-6 w-full min-h-[48px] px-4 rounded-2xl border-0 bg-neon-gradient bg-no-repeat bg-origin-border bg-clip-border overflow-hidden hover:brightness-110 active:scale-[0.98] text-white font-bold text-sm inline-flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-60 disabled:cursor-wait"
        >
          <RefreshCw className={`w-4 h-4 ${reactivating ? 'animate-spin' : ''}`} strokeWidth={2.2} />
          <span>{reactivating ? 'Aktifleştiriliyor...' : 'Hesabımı Yeniden Aktifleştir'}</span>
        </button>

        <button
          type="button"
          data-testid="frozen-signout-btn"
          disabled={reactivating}
          onClick={onSignOut}
          className="mt-3 w-full min-h-[44px] px-4 rounded-2xl bg-slate-100 hover:bg-slate-200/80 dark:bg-white/[0.06] dark:hover:bg-white/[0.1] border border-slate-200 dark:border-white/12 text-slate-700 dark:text-[#CBD5E1] font-semibold text-xs inline-flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-50"
        >
          <LogOut className="w-4 h-4" strokeWidth={2.1} />
          <span>Çıkış Yap</span>
        </button>
      </div>
    </div>
  );
}
