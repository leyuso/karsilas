import { useEffect, useRef, useState } from 'react';
import { BellRing, Loader2, X } from 'lucide-react';
import {
  subscribeToPushNotifications,
  type PushActionResult,
} from '../utils/pushNotifications';
import { trackEvent } from '../utils/attribution';
import { PUSH_OPT_IN_DISMISSED_SESSION_KEY } from '../constants/storageKeys';

export { PUSH_OPT_IN_DISMISSED_SESSION_KEY };

interface PushOptInModalProps {
  userId: string;
  onResult: (result: PushActionResult) => void;
  onDismiss: () => void;
}

export function PushOptInModal({
  userId,
  onResult,
  onDismiss,
}: PushOptInModalProps) {
  const [busy, setBusy] = useState(false);
  const promptedTrackedRef = useRef(false);

  useEffect(() => {
    if (!promptedTrackedRef.current) {
      promptedTrackedRef.current = true;
      trackEvent('notification_prompted');
    }
  }, []);

  const handleAllow = () => {
    if (busy) return;
    setBusy(true);
    // Call directly inside the click handler (before any await) for iOS Safari / PWA gesture compatibility
    void subscribeToPushNotifications(userId)
      .then((res) => {
        if (res.ok && res.status === 'subscribed') {
          trackEvent('notification_granted');
        }
        onResult(res);
      })
      .finally(() => {
        setBusy(false);
      });
  };

  const handleDismiss = () => {
    if (busy) return;
    try {
      if (typeof window !== 'undefined') {
        window.sessionStorage.setItem(PUSH_OPT_IN_DISMISSED_SESSION_KEY, '1');
      }
    } catch {
      // ignore storage errors
    }
    onDismiss();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="push-optin-title"
      data-testid="push-optin-modal"
      className="fixed inset-0 z-[100] bg-slate-950/70 flex items-center justify-center p-5"
    >
      <div className="relative w-full max-w-[340px] rounded-3xl bg-white dark:bg-[#101426] border border-slate-200 dark:border-white/12 p-5 text-center space-y-4 shadow-none">
        <button
          type="button"
          onClick={handleDismiss}
          disabled={busy}
          aria-label="Kapat"
          className="absolute right-3.5 top-3.5 w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.06] dark:hover:bg-white/[0.12] border border-slate-200 dark:border-white/10 text-slate-500 dark:text-[#94A3B8] flex items-center justify-center transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" strokeWidth={2.2} />
        </button>

        <div className="w-14 h-14 mx-auto rounded-2xl bg-cyan-50 dark:bg-[#00E5FF]/12 border border-cyan-200 dark:border-[#00E5FF]/35 flex items-center justify-center shadow-none">
          <BellRing className="w-7 h-7 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2.1} />
        </div>

        <div className="space-y-1.5">
          <h2
            id="push-optin-title"
            className="text-lg font-bold tracking-tight text-slate-900 dark:text-[#F8FAFC]"
          >
            Bildirimleri Aç
          </h2>
          <p className="text-[13px] text-slate-600 dark:text-[#CBD5E1] leading-relaxed">
            Yakınındaki anlık karşılaşmaları ve mesajları kaçırmamak için bildirimlere izin ver.
          </p>
        </div>

        <div className="space-y-2 pt-1">
          <button
            type="button"
            data-testid="push-optin-allow-btn"
            disabled={busy}
            onClick={handleAllow}
            className="w-full min-h-[46px] rounded-xl border-0 bg-neon-gradient bg-no-repeat bg-origin-border bg-clip-border overflow-hidden hover:brightness-110 shadow-none text-white font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-65"
          >
            {busy ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>İzin isteniyor...</span>
              </>
            ) : (
              <span>İzin Ver ve Başla</span>
            )}
          </button>

          <button
            type="button"
            data-testid="push-optin-dismiss-btn"
            disabled={busy}
            onClick={handleDismiss}
            className="w-full min-h-[40px] rounded-xl text-xs font-semibold text-slate-500 hover:text-slate-900 dark:text-[#94A3B8] dark:hover:text-[#F8FAFC] transition-colors cursor-pointer"
          >
            Şimdi Değil
          </button>
        </div>
      </div>
    </div>
  );
}
