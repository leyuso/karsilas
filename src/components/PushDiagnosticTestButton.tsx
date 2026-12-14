import { useEffect, useRef, useState } from 'react';
import { BellRing, CheckCircle2, AlertCircle, Loader2 } from 'lucide-react';
import {
  ensurePushSubscriptionSyncedForTest,
  formatPushTestResultMessage,
  triggerServerPushNotification,
} from '../utils/pushNotifications';

interface PushDiagnosticTestButtonProps {
  userId: string;
  onNotify: (message: string) => void;
  onSubscriptionSynced?: () => void;
  testId?: string;
}

export function PushDiagnosticTestButton({
  userId,
  onNotify,
  onSubscriptionSynced,
  testId = 'push-test-send-btn',
}: PushDiagnosticTestButtonProps) {
  const [phase, setPhase] = useState<'idle' | 'syncing' | 'countdown' | 'sending'>('idle');
  const [secondsLeft, setSecondsLeft] = useState<number>(0);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const timeoutRef = useRef<number | null>(null);
  const intervalRef = useRef<number | null>(null);
  const mountedRef = useRef<boolean>(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timeoutRef.current) window.clearTimeout(timeoutRef.current);
      if (intervalRef.current) window.clearInterval(intervalRef.current);
    };
  }, []);

  const clearTimers = () => {
    if (timeoutRef.current) {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    if (intervalRef.current) {
      window.clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
  };

  const handleTriggerTestPush = async () => {
    if (phase !== 'idle') return;
    if (!userId) {
      const msg = 'Test bildirimi göndermek için oturumun açık olmalıdır.';
      setResult({ ok: false, text: msg });
      onNotify(msg);
      return;
    }

    setResult(null);
    setPhase('syncing');

    const syncRes = await ensurePushSubscriptionSyncedForTest(userId);
    if (!mountedRef.current) return;

    if (!syncRes.ok) {
      const errText = syncRes.error || 'Abonelik senkronize edilemedi.';
      setPhase('idle');
      setResult({ ok: false, text: errText });
      onNotify(errText);
      return;
    }

    onSubscriptionSynced?.();
    onNotify('Uygulamayı arka plana al, 5 sn sonra bildirim gelecek...');

    const targetTime = Date.now() + 5000;
    setPhase('countdown');
    setSecondsLeft(5);

    intervalRef.current = window.setInterval(() => {
      if (!mountedRef.current) return;
      const remaining = Math.max(1, Math.ceil((targetTime - Date.now()) / 1000));
      setSecondsLeft(remaining);
    }, 500);

    timeoutRef.current = window.setTimeout(async () => {
      clearTimers();
      if (!mountedRef.current) return;

      setPhase('sending');
      const apiRes = await triggerServerPushNotification({
        recipientId: userId,
        type: 'test',
        title: 'Test Bildirimi',
        body: 'Arka plan bildirimleri sorunsuz çalışıyor!',
        url: '/?tab=profile',
      });

      if (!mountedRef.current) return;

      const formatted = formatPushTestResultMessage(apiRes);
      const isSuccess = Boolean(apiRes.ok && (apiRes.sent ?? 0) > 0 && (apiRes.failed ?? 0) === 0);
      setResult({ ok: isSuccess, text: formatted });
      setPhase('idle');
      setSecondsLeft(0);
      onNotify(formatted);
    }, 5000);
  };

  const isBusy = phase !== 'idle';
  const buttonLabel =
    phase === 'syncing'
      ? 'Abonelik kontrol ediliyor...'
      : phase === 'countdown'
        ? `Bildirim gönderiliyor (${secondsLeft} sn)...`
        : phase === 'sending'
          ? 'Gönderiliyor...'
          : 'Test Bildirimi Gönder (5 sn sonra)';

  return (
    <div className="space-y-2">
      <button
        type="button"
        data-testid={testId}
        disabled={isBusy}
        onClick={() => void handleTriggerTestPush()}
        className="w-full min-h-[42px] px-3.5 rounded-xl bg-slate-100 hover:bg-slate-200/80 border border-slate-200 text-slate-800 dark:bg-white/[0.06] dark:hover:bg-white/[0.11] dark:border-white/12 dark:text-[#F8FAFC] text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-65 disabled:cursor-wait"
      >
        {isBusy ? (
          <Loader2 className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF] animate-spin shrink-0" />
        ) : (
          <BellRing className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF] shrink-0" strokeWidth={2.1} />
        )}
        <span>{buttonLabel}</span>
      </button>

      {result && (
        <div
          role="status"
          data-testid={`${testId}-result`}
          className={`rounded-xl px-3 py-2 border text-[11px] font-medium flex items-start gap-2 leading-snug ${
            result.ok
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-[#10B981]/12 dark:border-[#10B981]/35 dark:text-[#6EE7B7]'
              : 'bg-amber-50 border-amber-200 text-amber-900 dark:bg-[#F59E0B]/12 dark:border-[#F59E0B]/35 dark:text-[#FDE68A]'
          }`}
        >
          {result.ok ? (
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-emerald-600 dark:text-[#34D399]" />
          ) : (
            <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600 dark:text-[#FBBF24]" />
          )}
          <span className="break-words">{result.text}</span>
        </div>
      )}
    </div>
  );
}
