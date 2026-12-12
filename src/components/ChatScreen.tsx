import { type FormEvent, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  Clock,
  Lock,
  MessageCircle,
  Send,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { MatchThread, NearbyProfileRecord } from '../types/radar';
import { formatChatCountdown } from '../services/radarService';
import { SCAM_SAFETY_WARNING_TEXT } from '../services/trustSafetyService';
import { LEGAL_HUB_URLS, checkProfanityOrAbuse } from '../services/complianceService';
import { SafePortrait } from './SafePortrait';

export const CHAT_SAFETY_ACK_STORAGE_KEY = 'karsilas_chat_safety_ack_v1';

function hasAcknowledgedChatSafety(): boolean {
  try {
    return typeof window !== 'undefined'
      ? window.localStorage.getItem(CHAT_SAFETY_ACK_STORAGE_KEY) === '1'
      : false;
  } catch {
    return false;
  }
}

function saveChatSafetyAcknowledged(): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(CHAT_SAFETY_ACK_STORAGE_KEY, '1');
    }
  } catch {
    // ignore
  }
}

interface ChatScreenProps {
  matches: MatchThread[];
  profiles: NearbyProfileRecord[];
  activeMatchId: string | null;
  expiredPurgedMatchName: string | null;
  currentUserId: string;
  now: number;
  onSelectMatch: (matchId: string | null) => void;
  onDismissExpiredNotice: () => void;
  onSendMessage: (matchId: string, text: string) => void;
  onReportMatch: (match: MatchThread) => void;
  onGoToRadar: () => void;
}

export function ChatScreen({
  matches,
  profiles,
  activeMatchId,
  expiredPurgedMatchName,
  currentUserId,
  now,
  onSelectMatch,
  onDismissExpiredNotice,
  onSendMessage,
  onReportMatch,
  onGoToRadar,
}: ChatScreenProps) {
  const [draft, setDraft] = useState('');
  const [moderationError, setModerationError] = useState<string | null>(null);
  const [safetyAcknowledged, setSafetyAcknowledged] = useState<boolean>(() =>
    hasAcknowledgedChatSafety()
  );
  const [dismissedSafetyCards, setDismissedSafetyCards] = useState<Record<string, boolean>>({});
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const activeMatch = matches.find((m) => m.id === activeMatchId) ?? null;
  const activePeerProfile = activeMatch
    ? profiles.find((p) => p.id === activeMatch.profileId) ?? null
    : null;
  const isPeerSuspended = activePeerProfile?.status === 'suspended';

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [activeMatch?.messages.length, activeMatchId]);

  useEffect(() => {
    setModerationError(null);
  }, [activeMatchId]);

  const handleAcknowledgeSafety = () => {
    saveChatSafetyAcknowledged();
    setSafetyAcknowledged(true);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!activeMatch || isPeerSuspended) return;
    const trimmed = draft.trim();
    if (!trimmed) return;

    const modCheck = checkProfanityOrAbuse(trimmed);
    if (modCheck.blocked) {
      setModerationError(modCheck.error ?? 'Uygunsuz ifade tespit edildi.');
      return;
    }

    setModerationError(null);
    onSendMessage(activeMatch.id, trimmed);
    setDraft('');
  };

  // Active Chat Conversation View (Text-Only Beta)
  if (activeMatch) {
    const remainingMs = Math.max(0, activeMatch.expiresAt - now);
    const isUrgent = remainingMs <= 5 * 60 * 1000;
    const safetyCardDismissed = Boolean(dismissedSafetyCards[activeMatch.id]);

    return (
      <div className="relative flex flex-col flex-1 min-h-0 bg-[#070913] overflow-hidden">
        {/* Ultra-Clean Header: < Geri | Avatar + Nickname + MM:SS kaldı | Safety Shield */}
        <header className="px-3.5 pt-[calc(env(safe-area-inset-top)+10px)] pb-2.5 border-b border-white/[0.08] bg-[#070913]/95 backdrop-blur-md flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onSelectMatch(null)}
            aria-label="Sohbet listesine dön"
            className="inline-flex items-center gap-0.5 min-h-[40px] px-1.5 -ml-1.5 text-sm font-medium text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer shrink-0"
          >
            <ChevronLeft className="w-5 h-5" strokeWidth={2.2} />
            <span>Geri</span>
          </button>

          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <div className="w-9 h-9 rounded-full overflow-hidden bg-[#101426] border border-white/12 shrink-0">
              <SafePortrait
                src={activeMatch.avatarSrc}
                alt={activeMatch.displayName}
                initials={activeMatch.displayName.slice(0, 1)}
              />
            </div>
            <div className="min-w-0">
              <h1
                data-testid="active-chat-peer-name"
                className="text-sm font-bold text-[#F8FAFC] truncate leading-tight"
              >
                {activeMatch.displayName}
              </h1>
              <span
                data-testid="chat-ttl-countdown"
                className={`inline-flex items-center gap-1 text-[11px] font-semibold tabular-nums mt-0.5 ${
                  isUrgent ? 'text-[#EC4899]' : 'text-[#00E5FF]'
                }`}
              >
                <Clock className="w-3 h-3 shrink-0" strokeWidth={2.2} />
                <span>{formatChatCountdown(remainingMs)}</span>
              </span>
            </div>
          </div>

          <button
            type="button"
            data-testid="chat-report-shield-btn"
            onClick={() => onReportMatch(activeMatch)}
            aria-label="Bildir veya engelle"
            className="w-9 h-9 rounded-full bg-[#101426] border border-white/10 hover:border-[#EF4444]/60 text-[#94A3B8] hover:text-[#EF4444] flex items-center justify-center transition-colors cursor-pointer shrink-0"
          >
            <ShieldAlert className="w-4 h-4" strokeWidth={2} />
          </button>
        </header>

        {/* Scrollable Message Canvas */}
        <div
          ref={scrollRef}
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-4 space-y-3"
        >
          {/* Dismissible Top Legal Safety Reminder Card */}
          {!safetyCardDismissed && (
            <div
              data-testid="chat-top-safety-card"
              className="rounded-2xl glass-surface border-[#00E5FF]/25 p-3 flex items-start gap-2.5 text-left"
            >
              <div className="w-7 h-7 rounded-xl bg-[#00E5FF]/14 border border-[#00E5FF]/30 flex items-center justify-center shrink-0 mt-0.5">
                <ShieldCheck className="w-4 h-4 text-[#00E5FF]" strokeWidth={2.1} />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-xs font-bold text-[#F8FAFC]">Güvenlik Hatırlatması</p>
                <p className="text-[11px] text-[#CBD5E1] mt-0.5 leading-relaxed">
                  T.C. kimlik no, açık adres, telefon veya IBAN/kart bilgisi paylaşma. Yüz yüze
                  buluşmalar için daima halka açık mekanları seç. Bu sohbet 30 dk sonunda otomatik
                  silinir; paylaştığın bilgiler kendi sorumluluğundadır. Şüpheli bir durumda sağ
                  üstteki kalkan ikonundan anında bildirip engelleyebilirsin.
                </p>
              </div>
              <button
                type="button"
                data-testid="chat-top-safety-dismiss"
                onClick={() =>
                  setDismissedSafetyCards((prev) => ({ ...prev, [activeMatch.id]: true }))
                }
                aria-label="Güvenlik hatırlatmasını kapat"
                className="w-7 h-7 rounded-lg hover:bg-white/10 text-[#94A3B8] hover:text-white flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" strokeWidth={2.2} />
              </button>
            </div>
          )}

          {/* Early-Chat Venue Trap Anomaly Banner */}
          {activeMatch.anomalyWarningActive && (
            <div
              role="alert"
              className="rounded-2xl bg-[#F59E0B]/12 border border-[#F59E0B]/40 p-3 flex items-start gap-2.5"
            >
              <AlertTriangle className="w-4 h-4 text-[#F59E0B] shrink-0 mt-0.5" strokeWidth={2.2} />
              <div className="space-y-1.5 min-w-0">
                <p className="text-xs text-[#FDE68A] leading-relaxed font-medium">
                  {activeMatch.anomalyWarningText}
                </p>
                <button
                  type="button"
                  onClick={() => onReportMatch(activeMatch)}
                  className="text-xs font-semibold text-[#F59E0B] underline underline-offset-2 cursor-pointer"
                >
                  Bildir ve Engelle
                </button>
              </div>
            </div>
          )}

          {/* Messages */}
          {activeMatch.messages.map((msg) => {
            const isMine = msg.senderId === currentUserId;
            return (
              <div key={msg.id} className="space-y-1.5">
                <div className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}>
                  <div
                    className={`max-w-[82%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed break-words ${
                      isMine
                        ? 'bg-neon-gradient text-white font-medium rounded-br-sm shadow-neon-cyan'
                        : 'bg-[#101426] border border-white/[0.08] text-[#F8FAFC] rounded-bl-sm'
                    }`}
                  >
                    <p>{msg.text}</p>
                    <span
                      className={`block text-[10px] mt-1 tabular-nums text-right ${
                        isMine ? 'text-white/80' : 'text-[#94A3B8]'
                      }`}
                    >
                      {new Date(msg.createdAt).toLocaleTimeString('tr-TR', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                </div>

                {/* Real-time Scam / IBAN / Phone / External Link Detector Warning */}
                {msg.scamWarningTriggered && (
                  <div
                    role="alert"
                    data-testid="chat-scam-warning-card"
                    className="rounded-2xl bg-[#F59E0B]/14 border border-[#F59E0B]/45 px-3 py-2.5 flex items-start gap-2.5 animate-toast-enter"
                  >
                    <AlertTriangle
                      className="w-4 h-4 text-[#F59E0B] shrink-0 mt-0.5"
                      strokeWidth={2.2}
                    />
                    <div className="flex-1 min-w-0 space-y-1">
                      <p className="text-[11.5px] font-semibold text-[#FDE68A] leading-snug">
                        {SCAM_SAFETY_WARNING_TEXT}
                      </p>
                      <button
                        type="button"
                        onClick={() => onReportMatch(activeMatch)}
                        className="text-[11px] font-bold text-[#F59E0B] underline underline-offset-2 cursor-pointer"
                      >
                        Bildir / Engelle
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}

          {isPeerSuspended && (
            <div
              role="alert"
              className="rounded-2xl bg-[#EF4444]/10 border border-[#EF4444]/35 p-4 flex items-start gap-3"
            >
              <Lock className="w-5 h-5 text-[#EF4444] shrink-0 mt-0.5" strokeWidth={2} />
              <div>
                <p className="text-sm font-semibold text-[#F8FAFC]">Sohbet Güvenlik Kilitli</p>
                <p className="text-xs text-[#FCA5A5] mt-1 leading-relaxed">
                  Bu hesap topluluk güvenliği incelemesi nedeniyle geçici olarak askıya alındı.
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Clean Text-Only Message Composer (NO camera/photo button) */}
        <footer className="px-3.5 pt-2.5 pb-[max(env(safe-area-inset-bottom),10px)] border-t border-white/[0.08] bg-[#070913] shrink-0 space-y-2">
          {moderationError && (
            <p
              role="alert"
              data-testid="chat-moderation-error"
              className="text-[11px] font-medium text-[#FCA5A5] bg-[#EF4444]/12 border border-[#EF4444]/35 rounded-xl px-3 py-1.5"
            >
              {moderationError}
            </p>
          )}

          <form onSubmit={handleSubmit} className="flex items-center gap-2">
            <input
              type="text"
              data-testid="chat-message-input"
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value.slice(0, 320));
                if (moderationError) setModerationError(null);
              }}
              disabled={isPeerSuspended}
              placeholder={isPeerSuspended ? 'Sohbet kilitlendi' : 'Mesaj yaz...'}
              aria-label="Mesaj yaz"
              className="flex-1 min-w-0 min-h-[44px] rounded-2xl bg-[#101426] border border-white/10 px-4 text-base text-[#F8FAFC] placeholder:text-[#94A3B8]/55 focus:outline-none focus:border-[#00E5FF] disabled:opacity-50"
            />
            <button
              type="submit"
              data-testid="chat-send-btn"
              disabled={isPeerSuspended || !draft.trim()}
              aria-label="Mesaj gönder"
              className={`w-11 h-11 rounded-2xl flex items-center justify-center transition-all shrink-0 ${
                !isPeerSuspended && draft.trim()
                  ? 'bg-neon-gradient hover:brightness-110 shadow-neon-cyan text-white cursor-pointer'
                  : 'bg-[#161B2E] border border-white/10 text-[#94A3B8] cursor-not-allowed'
              }`}
            >
              <Send className="w-4 h-4" strokeWidth={2.2} />
            </button>
          </form>
        </footer>

        {/* One-Time Pre-Chat Safety & Privacy Warning Modal */}
        {!safetyAcknowledged && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="chat-safety-modal-title"
            data-testid="chat-safety-warning-modal"
            className="absolute inset-0 z-[95] bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-4"
          >
            <div className="w-full max-w-[380px] rounded-3xl bg-[#0D101D] border border-white/12 p-5 shadow-[0_24px_64px_rgba(0,0,0,0.85)] space-y-4 animate-toast-enter">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-[#00E5FF]/14 border border-[#00E5FF]/35 flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-5 h-5 text-[#00E5FF]" strokeWidth={2.1} />
                </div>
                <div>
                  <h2
                    id="chat-safety-modal-title"
                    className="text-base font-bold text-[#F8FAFC] leading-tight"
                  >
                    Güvenlik ve Gizlilik Uyarısı
                  </h2>
                  <p className="text-[11px] text-[#94A3B8] mt-0.5">
                    30 dakikalık anlık sohbet kuralları
                  </p>
                </div>
              </div>

              <div className="rounded-2xl bg-[#101426] border border-white/[0.08] p-3.5 space-y-2 text-xs text-[#CBD5E1] leading-relaxed">
                <p>
                  • Yeni tanıştığın kişilerle <strong className="text-[#F8FAFC]">T.C. kimlik no, açık adres, telefon veya IBAN/kart bilgisi</strong> paylaşma.
                </p>
                <p>
                  • Yüz yüze buluşmalar için daima <strong className="text-[#F8FAFC]">halka açık mekanları</strong> seç.
                </p>
                <p>
                  • Bu sohbet <strong className="text-[#00E5FF]">30 dakika sonunda otomatik silinir</strong>. Şüpheli durumda sağ üstteki kalkan ikonundan anında bildirebilirsin.
                </p>
              </div>

              <div className="space-y-2.5">
                <button
                  type="button"
                  data-testid="chat-safety-ack-btn"
                  onClick={handleAcknowledgeSafety}
                  className="w-full min-h-[48px] rounded-2xl bg-neon-gradient hover:brightness-110 shadow-neon-dual text-white font-bold text-sm cursor-pointer"
                >
                  Anladım, Sohbete Başla
                </button>

                <div className="text-center">
                  <a
                    href={LEGAL_HUB_URLS.privacy5651}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="chat-safety-privacy-link"
                    className="inline-flex items-center justify-center text-[11px] font-semibold text-[#00E5FF] hover:text-white underline underline-offset-2 transition-colors"
                  >
                    Gizlilik ve Güvenlik Politikası ↗
                  </a>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // Chats List ("Sohbetler") — Clean Header with NO subtitle, Nicknames ONLY
  return (
    <div className="flex flex-col flex-1 min-h-0 bg-[#070913] overflow-hidden">
      <header
        data-testid="chats-list-header"
        className="min-h-[calc(3.5rem+env(safe-area-inset-top))] pt-[env(safe-area-inset-top)] px-4 border-b border-white/[0.08] bg-[#070913]/92 backdrop-blur-md flex items-center justify-between shrink-0"
      >
        <h1 className="text-[20px] font-bold tracking-tight text-[#F8FAFC]">Sohbetler</h1>
      </header>

      <main className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-3 space-y-2.5">
        {expiredPurgedMatchName && (
          <div
            role="status"
            className="rounded-2xl bg-[#101426] border border-white/10 p-3 flex items-center justify-between gap-2 text-xs text-[#CBD5E1]"
          >
            <span>
              <strong className="text-[#F8FAFC]">{expiredPurgedMatchName}</strong> ile 30 dakikalık
              sohbet süresi doldu ve temizlendi.
            </span>
            <button
              type="button"
              onClick={onDismissExpiredNotice}
              className="text-[#94A3B8] hover:text-white px-2 py-1 cursor-pointer shrink-0"
            >
              Kapat
            </button>
          </div>
        )}

        {matches.length === 0 ? (
          <div className="py-16 flex flex-col items-center text-center px-5">
            <div className="w-14 h-14 rounded-2xl bg-[#101426] border border-white/10 flex items-center justify-center mb-4">
              <MessageCircle className="w-6 h-6 text-[#00E5FF]" strokeWidth={2} />
            </div>
            <h2 className="text-base font-bold text-[#F8FAFC]">Henüz aktif sohbet yok</h2>
            <p className="text-xs text-[#94A3B8] mt-1.5 max-w-[260px] leading-relaxed">
              Radar&apos;da karşılıklı onay verdiğin kişilerle 30 dakikalık anlık sohbetlerin burada
              görünür.
            </p>
            <button
              type="button"
              onClick={onGoToRadar}
              className="mt-5 min-h-[44px] px-5 rounded-2xl bg-neon-gradient text-white text-xs font-bold shadow-neon-cyan cursor-pointer"
            >
              Radara Dön
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            {matches.map((match) => {
              const remainingMs = Math.max(0, match.expiresAt - now);
              const lastMsg = match.messages[match.messages.length - 1];
              const peer = profiles.find((p) => p.id === match.profileId);
              const suspended = peer?.status === 'suspended';

              return (
                <button
                  key={match.id}
                  type="button"
                  data-testid={`chat-list-item-${match.id}`}
                  onClick={() => onSelectMatch(match.id)}
                  className="w-full rounded-2xl bg-[#101426] hover:bg-[#151A30] border border-white/[0.08] p-3 flex items-center gap-3 text-left transition-colors cursor-pointer"
                >
                  <div className="w-12 h-12 rounded-full overflow-hidden bg-[#070913] border border-white/12 shrink-0">
                    <SafePortrait
                      src={match.avatarSrc}
                      alt={match.displayName}
                      initials={match.displayName.slice(0, 1)}
                    />
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-[#F8FAFC] truncate">
                        {match.displayName}
                      </span>
                      <span className="text-[11px] font-semibold text-[#00E5FF] tabular-nums shrink-0">
                        {formatChatCountdown(remainingMs)}
                      </span>
                    </div>
                    <p className="text-xs text-[#94A3B8] truncate mt-0.5">
                      {suspended
                        ? 'Güvenlik incelemesi nedeniyle kilitli'
                        : lastMsg
                          ? lastMsg.text
                          : 'Karşılıklı onay! İlk mesajı gönder.'}
                    </p>
                  </div>

                  {match.unreadCount > 0 && (
                    <span className="w-5 h-5 rounded-full bg-[#EC4899] text-white text-[10px] font-bold flex items-center justify-center shrink-0 tabular-nums">
                      {match.unreadCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
