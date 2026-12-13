import { type FormEvent, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  ChevronLeft,
  Clock,
  Flag,
  Lock,
  MapPin,
  MessageCircle,
  MoreVertical,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { MatchThread, NearbyProfileRecord } from '../types/radar';
import { formatChatCountdown } from '../services/radarService';
import { SCAM_SAFETY_WARNING_TEXT } from '../services/trustSafetyService';
import { LEGAL_HUB_URLS, checkProfanityOrAbuse } from '../services/complianceService';
import {
  CHAT_LAST_5_MIN_WARNING_TEXT,
  CHAT_REPORT_REASONS,
  CHAT_SAFETY_REMINDERS,
  isWithinLastFiveMinutes,
  type ChatReportReasonId,
  type SafetyReminderIconKey,
} from '../services/chatSafetyService';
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

function ReminderIcon({ icon }: { icon: SafetyReminderIconKey }) {
  switch (icon) {
    case 'lock':
      return <Lock className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2.1} />;
    case 'mapPin':
      return <MapPin className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2.1} />;
    case 'clock':
      return <Clock className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2.1} />;
    case 'flag':
      return <Flag className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2.1} />;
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
  onReportUser: (
    match: MatchThread,
    reasonId: ChatReportReasonId,
    note: string
  ) => Promise<void> | void;
  onBlockUser: (match: MatchThread) => Promise<void> | void;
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
  onReportUser,
  onBlockUser,
  onGoToRadar,
}: ChatScreenProps) {
  const [draft, setDraft] = useState('');
  const [moderationError, setModerationError] = useState<string | null>(null);
  const [safetyAcknowledged, setSafetyAcknowledged] = useState<boolean>(() =>
    hasAcknowledgedChatSafety()
  );
  const [dismissedSafetyCards, setDismissedSafetyCards] = useState<Record<string, boolean>>({});
  const [dismissedFiveMinBanners, setDismissedFiveMinBanners] = useState<Record<string, boolean>>(
    {}
  );

  // Chats List ("Sohbetler") Safety Reminders Modal
  const [safetyRemindersModalOpen, setSafetyRemindersModalOpen] = useState(false);

  // Active Chat Three-Dot Menu + Report / Block Modals
  const [menuOpen, setMenuOpen] = useState(false);
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [selectedReportReason, setSelectedReportReason] =
    useState<ChatReportReasonId>('harassment');
  const [reportNote, setReportNote] = useState('');
  const [submittingReport, setSubmittingReport] = useState(false);
  const [blockModalOpen, setBlockModalOpen] = useState(false);
  const [submittingBlock, setSubmittingBlock] = useState(false);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);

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
    setMenuOpen(false);
    setReportModalOpen(false);
    setBlockModalOpen(false);
  }, [activeMatchId]);

  useEffect(() => {
    if (!menuOpen) return;

    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      if (
        menuContainerRef.current &&
        !menuContainerRef.current.contains(event.target as Node)
      ) {
        setMenuOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  const handleAcknowledgeSafety = () => {
    saveChatSafetyAcknowledged();
    setSafetyAcknowledged(true);
  };

  const handleOpenReportModal = () => {
    setMenuOpen(false);
    setSelectedReportReason('harassment');
    setReportNote('');
    setReportModalOpen(true);
  };

  const handleOpenBlockModal = () => {
    setMenuOpen(false);
    setBlockModalOpen(true);
  };

  const handleSubmitReportForm = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeMatch || submittingReport) return;
    setSubmittingReport(true);
    try {
      await onReportUser(activeMatch, selectedReportReason, reportNote);
      setReportModalOpen(false);
      setReportNote('');
    } finally {
      setSubmittingReport(false);
    }
  };

  const handleConfirmBlock = async () => {
    if (!activeMatch || submittingBlock) return;
    setSubmittingBlock(true);
    try {
      await onBlockUser(activeMatch);
      setBlockModalOpen(false);
    } finally {
      setSubmittingBlock(false);
    }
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
    const isLastFiveMinutes = isWithinLastFiveMinutes(remainingMs);
    const showFiveMinBanner =
      isLastFiveMinutes && !dismissedFiveMinBanners[activeMatch.id];
    const safetyCardDismissed = Boolean(dismissedSafetyCards[activeMatch.id]);

    return (
      <div className="relative flex flex-col flex-1 min-h-0 bg-[#F5F7FA] dark:bg-[#070913] overflow-hidden">
        {/* Clean Active Chat Header: < Geri | Avatar + Name + MM:SS | Three-Dot Menu */}
        <header className="relative z-40 px-3.5 pt-[calc(env(safe-area-inset-top)+10px)] pb-2.5 border-b border-slate-200/80 dark:border-white/[0.08] bg-white/95 dark:bg-[#070913]/95 backdrop-blur-md flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onSelectMatch(null)}
            aria-label="Sohbet listesine dön"
            className="inline-flex items-center gap-0.5 min-h-[40px] px-1.5 -ml-1.5 text-sm font-medium text-slate-600 dark:text-[#94A3B8] hover:text-slate-900 dark:hover:text-[#F8FAFC] cursor-pointer shrink-0"
          >
            <ChevronLeft className="w-5 h-5" strokeWidth={2.2} />
            <span>Geri</span>
          </button>

          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <div className="w-9 h-9 rounded-full overflow-hidden bg-slate-100 dark:bg-[#101426] border border-slate-200 dark:border-white/12 shrink-0">
              <SafePortrait
                src={activeMatch.avatarSrc}
                alt={activeMatch.displayName}
                initials={activeMatch.displayName.slice(0, 1)}
              />
            </div>
            <div className="min-w-0">
              <h1
                data-testid="active-chat-peer-name"
                className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC] truncate leading-tight"
              >
                {activeMatch.displayName}
              </h1>
              <span
                data-testid="chat-ttl-countdown"
                data-urgent={isLastFiveMinutes ? 'true' : 'false'}
                className={`inline-flex items-center gap-1 text-[11px] font-semibold tabular-nums mt-0.5 transition-colors ${
                  isLastFiveMinutes
                    ? 'text-amber-700 bg-amber-50 border border-amber-300 dark:text-[#FBBF24] dark:bg-[#EF4444]/18 dark:border-[#F59E0B]/45 px-2 py-0.5 rounded-full animate-pulse'
                    : 'text-cyan-600 dark:text-[#00E5FF]'
                }`}
              >
                <Clock className="w-3 h-3 shrink-0" strokeWidth={2.2} />
                <span>{formatChatCountdown(remainingMs)}</span>
              </span>
            </div>
          </div>

          {/* Three-Dot Action Menu */}
          <div ref={menuContainerRef} className="relative z-50 shrink-0">
            <button
              type="button"
              data-testid="active-chat-menu-btn"
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-label="Sohbet seçenekleri"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              className="w-10 h-10 rounded-full bg-slate-100 hover:bg-slate-200/80 border border-slate-200 text-slate-600 hover:text-slate-900 dark:bg-[#101426] dark:border-white/10 dark:hover:border-[#00E5FF]/45 dark:text-[#CBD5E1] dark:hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <MoreVertical className="w-5 h-5" strokeWidth={2.1} />
            </button>

            {menuOpen && (
              <div
                role="menu"
                data-testid="active-chat-menu-dropdown"
                className="absolute right-0 top-12 w-52 rounded-2xl bg-white dark:bg-[#11162B] border border-slate-200 dark:border-white/15 shadow-[0_14px_34px_rgba(15,23,42,0.16)] dark:shadow-[0_20px_50px_rgba(0,0,0,0.92)] p-1.5 z-50"
              >
                <button
                  type="button"
                  role="menuitem"
                  data-testid="chat-menu-report-btn"
                  onClick={handleOpenReportModal}
                  className="w-full min-h-[42px] px-3 rounded-xl flex items-center gap-2.5 text-left text-xs font-semibold text-slate-900 dark:text-[#F8FAFC] hover:bg-slate-100 dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
                >
                  <Flag className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF] shrink-0" strokeWidth={2} />
                  <span>Kullanıcıyı Bildir</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="chat-menu-block-btn"
                  onClick={handleOpenBlockModal}
                  className="w-full min-h-[42px] px-3 rounded-xl flex items-center gap-2.5 text-left text-xs font-semibold text-red-600 dark:text-[#F87171] hover:bg-red-50 dark:hover:bg-[#EF4444]/15 transition-colors cursor-pointer"
                >
                  <Ban className="w-4 h-4 text-red-600 dark:text-[#EF4444] shrink-0" strokeWidth={2} />
                  <span>Kullanıcıyı Engelle</span>
                </button>
              </div>
            )}
          </div>
        </header>

        {/* Pinned Last 5 Minutes Warning Banner (One-time per session, dismissible) */}
        {showFiveMinBanner && (
          <div
            role="status"
            data-testid="chat-last-5min-banner"
            className="mx-3.5 mt-2.5 rounded-2xl bg-amber-50 dark:bg-[#F59E0B]/14 border border-amber-200 dark:border-[#F59E0B]/40 px-3 py-2.5 flex items-start gap-2.5 shrink-0 animate-toast-enter"
          >
            <div className="w-7 h-7 rounded-xl bg-amber-100 dark:bg-[#F59E0B]/18 border border-amber-200 dark:border-[#F59E0B]/35 flex items-center justify-center shrink-0 mt-0.5">
              <Clock className="w-3.5 h-3.5 text-amber-600 dark:text-[#FBBF24]" strokeWidth={2.2} />
            </div>
            <p className="flex-1 min-w-0 text-[11.5px] font-medium text-amber-900 dark:text-[#FEF3C7] leading-snug">
              {CHAT_LAST_5_MIN_WARNING_TEXT}
            </p>
            <button
              type="button"
              data-testid="chat-last-5min-dismiss"
              onClick={() =>
                setDismissedFiveMinBanners((prev) => ({ ...prev, [activeMatch.id]: true }))
              }
              aria-label="Süre uyarısını kapat"
              className="w-7 h-7 rounded-lg hover:bg-amber-100 dark:hover:bg-white/10 text-amber-700 dark:text-[#FDE68A] dark:hover:text-white flex items-center justify-center shrink-0 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" strokeWidth={2.2} />
            </button>
          </div>
        )}

        {/* Scrollable Message Canvas */}
        <div
          ref={scrollRef}
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-4 space-y-3"
        >
          {/* Dismissible Top Legal Safety Reminder Card */}
          {!safetyCardDismissed && (
            <div
              data-testid="chat-top-safety-card"
              className="rounded-2xl glass-surface border-cyan-200 dark:border-[#00E5FF]/25 p-3 flex items-start gap-2.5 text-left"
            >
              <div className="w-7 h-7 rounded-xl bg-cyan-50 dark:bg-[#00E5FF]/14 border border-cyan-200 dark:border-[#00E5FF]/30 flex items-center justify-center shrink-0 mt-0.5">
                <ShieldCheck className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2.1} />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-xs font-bold text-slate-900 dark:text-[#F8FAFC]">Güvenlik Hatırlatması</p>
                <p className="text-[11px] text-slate-600 dark:text-[#CBD5E1] mt-0.5 leading-relaxed">
                  T.C. kimlik no, açık adres, telefon veya IBAN/kart bilgisi paylaşma. Yüz yüze
                  buluşmalar için daima halka açık mekanları seç. Bu sohbet 30 dk sonunda otomatik
                  silinir; paylaştığın bilgiler kendi sorumluluğundadır. Şüpheli bir durumda sağ
                  üstteki üç nokta menüsünden anında bildirip engelleyebilirsin.
                </p>
              </div>
              <button
                type="button"
                data-testid="chat-top-safety-dismiss"
                onClick={() =>
                  setDismissedSafetyCards((prev) => ({ ...prev, [activeMatch.id]: true }))
                }
                aria-label="Güvenlik hatırlatmasını kapat"
                className="w-7 h-7 rounded-lg hover:bg-slate-100 dark:hover:bg-white/10 text-slate-400 hover:text-slate-700 dark:text-[#94A3B8] dark:hover:text-white flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" strokeWidth={2.2} />
              </button>
            </div>
          )}

          {/* Early-Chat Venue Trap Anomaly Banner */}
          {activeMatch.anomalyWarningActive && (
            <div
              role="alert"
              className="rounded-2xl bg-amber-50 dark:bg-[#F59E0B]/12 border border-amber-200 dark:border-[#F59E0B]/40 p-3 flex items-start gap-2.5"
            >
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-[#F59E0B] shrink-0 mt-0.5" strokeWidth={2.2} />
              <div className="space-y-1.5 min-w-0">
                <p className="text-xs text-amber-900 dark:text-[#FDE68A] leading-relaxed font-medium">
                  {activeMatch.anomalyWarningText}
                </p>
                <button
                  type="button"
                  onClick={handleOpenReportModal}
                  className="text-xs font-semibold text-amber-700 dark:text-[#F59E0B] underline underline-offset-2 cursor-pointer"
                >
                  Bildir veya Engelle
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
                        ? 'bg-neon-gradient text-white font-medium rounded-br-sm shadow-none dark:shadow-neon-cyan'
                        : 'bg-white dark:bg-[#101426] border border-slate-200/85 dark:border-white/[0.08] text-slate-900 dark:text-[#F8FAFC] rounded-bl-sm'
                    }`}
                  >
                    <p>{msg.text}</p>
                    <span
                      className={`block text-[10px] mt-1 tabular-nums text-right ${
                        isMine ? 'text-white/80' : 'text-slate-400 dark:text-[#94A3B8]'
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
                    className="rounded-2xl bg-amber-50 dark:bg-[#F59E0B]/14 border border-amber-200 dark:border-[#F59E0B]/45 px-3 py-2.5 flex items-start gap-2.5 animate-toast-enter"
                  >
                    <AlertTriangle
                      className="w-4 h-4 text-amber-600 dark:text-[#F59E0B] shrink-0 mt-0.5"
                      strokeWidth={2.2}
                    />
                    <div className="flex-1 min-w-0 space-y-1">
                      <p className="text-[11.5px] font-semibold text-amber-900 dark:text-[#FDE68A] leading-snug">
                        {SCAM_SAFETY_WARNING_TEXT}
                      </p>
                      <button
                        type="button"
                        onClick={handleOpenReportModal}
                        className="text-[11px] font-bold text-amber-700 dark:text-[#F59E0B] underline underline-offset-2 cursor-pointer"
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
              className="rounded-2xl bg-red-50 dark:bg-[#EF4444]/10 border border-red-200 dark:border-[#EF4444]/35 p-4 flex items-start gap-3"
            >
              <Lock className="w-5 h-5 text-red-600 dark:text-[#EF4444] shrink-0 mt-0.5" strokeWidth={2} />
              <div>
                <p className="text-sm font-semibold text-red-800 dark:text-[#F8FAFC]">Sohbet Güvenlik Kilitli</p>
                <p className="text-xs text-red-700 dark:text-[#FCA5A5] mt-1 leading-relaxed">
                  Bu hesap topluluk güvenliği incelemesi nedeniyle geçici olarak askıya alındı.
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Clean Text-Only Message Composer (Compact bottom padding — bottom nav owns safe-area inset) */}
        <footer className="px-3.5 py-2.5 border-t border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#070913] shrink-0 space-y-2">
          {moderationError && (
            <p
              role="alert"
              data-testid="chat-moderation-error"
              className="text-[11px] font-medium text-red-700 dark:text-[#FCA5A5] bg-red-50 dark:bg-[#EF4444]/12 border border-red-200 dark:border-[#EF4444]/35 rounded-xl px-3 py-1.5"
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
              className="flex-1 min-w-0 min-h-[44px] rounded-2xl bg-slate-100 dark:bg-[#101426] border border-slate-200 dark:border-white/10 px-4 text-base text-slate-900 dark:text-[#F8FAFC] placeholder:text-slate-400 dark:placeholder:text-[#94A3B8]/55 focus:outline-none focus:border-cyan-500 dark:focus:border-[#00E5FF] disabled:opacity-50"
            />
            <button
              type="submit"
              data-testid="chat-send-btn"
              disabled={isPeerSuspended || !draft.trim()}
              aria-label="Mesaj gönder"
              className={`w-11 h-11 rounded-2xl flex items-center justify-center transition-all shrink-0 ${
                !isPeerSuspended && draft.trim()
                  ? 'bg-neon-gradient hover:brightness-110 shadow-none dark:shadow-neon-cyan text-white cursor-pointer'
                  : 'bg-slate-200 dark:bg-[#161B2E] border border-slate-300/70 dark:border-white/10 text-slate-400 dark:text-[#94A3B8] cursor-not-allowed'
              }`}
            >
              <Send className="w-4 h-4" strokeWidth={2.2} />
            </button>
          </form>
        </footer>

        {/* Report User Modal */}
        {reportModalOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="chat-report-modal-title"
            data-testid="chat-report-modal"
            className="absolute inset-0 z-[95] bg-slate-900/45 dark:bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-3"
          >
            <form
              onSubmit={(e) => void handleSubmitReportForm(e)}
              className="w-full max-w-[392px] rounded-3xl bg-white dark:bg-[#0D101D] border border-slate-200/90 dark:border-white/12 shadow-[0_20px_50px_rgba(15,23,42,0.18)] dark:shadow-[0_24px_64px_rgba(0,0,0,0.8)] overflow-hidden flex flex-col animate-toast-enter"
            >
              <div className="px-4 py-3.5 border-b border-slate-200/80 dark:border-white/[0.08] flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-cyan-50 dark:bg-[#00E5FF]/14 border border-cyan-200 dark:border-[#00E5FF]/30 flex items-center justify-center shrink-0">
                    <Flag className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2.1} />
                  </div>
                  <h2
                    id="chat-report-modal-title"
                    className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC] truncate"
                  >
                    Kullanıcıyı Bildir
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setReportModalOpen(false)}
                  aria-label="Kapat"
                  className="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.06] dark:hover:bg-white/12 text-slate-500 hover:text-slate-900 dark:text-[#94A3B8] dark:hover:text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" strokeWidth={2.2} />
                </button>
              </div>

              <div className="p-4 space-y-3.5">
                <p className="text-xs text-slate-600 dark:text-[#94A3B8] leading-relaxed">
                  <strong className="text-slate-900 dark:text-[#F8FAFC]">{activeMatch.displayName}</strong> için
                  bildirim nedenini seç. Ekibimiz inceleyecektir.
                </p>

                <div className="space-y-2">
                  {CHAT_REPORT_REASONS.map((item) => {
                    const active = selectedReportReason === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        data-testid={`chat-report-reason-${item.id}`}
                        onClick={() => setSelectedReportReason(item.id)}
                        className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl border text-left text-xs font-semibold flex items-center justify-between gap-2 transition-all cursor-pointer ${
                          active
                            ? 'bg-cyan-50 border-cyan-500 text-slate-900 dark:bg-[#00E5FF]/12 dark:border-[#00E5FF]/55 dark:text-[#F8FAFC]'
                            : 'bg-slate-50 border-slate-200/90 text-slate-700 hover:border-slate-300 dark:bg-[#101426] dark:border-white/[0.08] dark:text-[#CBD5E1] dark:hover:border-white/18'
                        }`}
                      >
                        <span>{item.label}</span>
                        <span
                          className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                            active
                              ? 'border-cyan-600 bg-cyan-50 dark:border-[#00E5FF] dark:bg-[#00E5FF]/20'
                              : 'border-slate-300 dark:border-white/25'
                          }`}
                        >
                          {active && <span className="w-2 h-2 rounded-full bg-cyan-600 dark:bg-[#00E5FF]" />}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div>
                  <label
                    htmlFor="chat-report-note"
                    className="block text-[11px] font-medium text-slate-600 dark:text-[#94A3B8] mb-1.5"
                  >
                    Kısa Not (İsteğe Bağlı)
                  </label>
                  <textarea
                    id="chat-report-note"
                    data-testid="chat-report-note-input"
                    rows={2}
                    maxLength={280}
                    value={reportNote}
                    onChange={(e) => setReportNote(e.target.value)}
                    placeholder="İsteğe bağlı kısa not..."
                    className="w-full rounded-2xl bg-slate-50 dark:bg-[#101426] border border-slate-200 dark:border-white/12 px-3.5 py-2.5 text-sm text-slate-900 dark:text-[#F8FAFC] placeholder:text-slate-400 dark:placeholder:text-[#94A3B8]/55 focus:outline-none focus:border-cyan-500 dark:focus:border-[#00E5FF] resize-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5 pt-1">
                  <button
                    type="button"
                    data-testid="chat-report-cancel-btn"
                    onClick={() => setReportModalOpen(false)}
                    className="min-h-[44px] rounded-2xl bg-slate-100 hover:bg-slate-200/80 border border-slate-200 text-slate-700 dark:bg-white/[0.07] dark:hover:bg-white/12 dark:border-white/10 text-xs font-semibold dark:text-[#F8FAFC] transition-colors cursor-pointer"
                  >
                    İptal
                  </button>
                  <button
                    type="submit"
                    data-testid="chat-report-submit-btn"
                    disabled={submittingReport}
                    className="min-h-[44px] rounded-2xl bg-neon-gradient hover:brightness-110 shadow-none dark:shadow-neon-cyan text-xs font-bold text-white transition-all disabled:opacity-60 cursor-pointer"
                  >
                    {submittingReport ? 'Gönderiliyor...' : 'Bildir'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        )}

        {/* Block User Confirmation Modal */}
        {blockModalOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="chat-block-modal-title"
            data-testid="chat-block-modal"
            className="absolute inset-0 z-[95] bg-slate-900/45 dark:bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-3"
          >
            <div className="w-full max-w-[392px] rounded-3xl bg-white dark:bg-[#0D101D] border border-red-200 dark:border-[#EF4444]/30 shadow-[0_20px_50px_rgba(15,23,42,0.18)] dark:shadow-[0_24px_64px_rgba(0,0,0,0.8)] overflow-hidden animate-toast-enter">
              <div className="px-4 py-3.5 border-b border-slate-200/80 dark:border-white/[0.08] flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-red-50 dark:bg-[#EF4444]/16 border border-red-200 dark:border-[#EF4444]/35 flex items-center justify-center shrink-0">
                    <Ban className="w-4 h-4 text-red-600 dark:text-[#F87171]" strokeWidth={2.1} />
                  </div>
                  <h2
                    id="chat-block-modal-title"
                    className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC] truncate"
                  >
                    Kullanıcıyı Engelle
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setBlockModalOpen(false)}
                  aria-label="Kapat"
                  className="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.06] dark:hover:bg-white/12 text-slate-500 hover:text-slate-900 dark:text-[#94A3B8] dark:hover:text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" strokeWidth={2.2} />
                </button>
              </div>

              <div className="p-4 space-y-4">
                <p className="text-xs text-slate-600 dark:text-[#CBD5E1] leading-relaxed">
                  <strong className="text-slate-900 dark:text-[#F8FAFC]">{activeMatch.displayName}</strong> adlı
                  kullanıcıyı engellediğinde bu sohbet hemen sonlandırılır ve gelecekte bu kişiyle
                  tekrar eşleşemez veya mesajlaşamazsın.
                </p>

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    data-testid="chat-block-cancel-btn"
                    onClick={() => setBlockModalOpen(false)}
                    className="min-h-[44px] rounded-2xl bg-slate-100 hover:bg-slate-200/80 border border-slate-200 text-slate-700 dark:bg-white/[0.07] dark:hover:bg-white/12 dark:border-white/10 text-xs font-semibold dark:text-[#F8FAFC] transition-colors cursor-pointer"
                  >
                    İptal
                  </button>
                  <button
                    type="button"
                    data-testid="chat-block-confirm-btn"
                    disabled={submittingBlock}
                    onClick={() => void handleConfirmBlock()}
                    className="min-h-[44px] rounded-2xl bg-[#EF4444] hover:bg-[#DC2626] text-xs font-bold text-white shadow-none dark:shadow-[0_8px_24px_rgba(239,68,68,0.35)] transition-colors disabled:opacity-60 cursor-pointer"
                  >
                    {submittingBlock ? 'Engelleniyor...' : 'Engelle'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* One-Time Pre-Chat Safety & Privacy Warning Modal */}
        {!safetyAcknowledged && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="chat-safety-modal-title"
            data-testid="chat-safety-warning-modal"
            className="absolute inset-0 z-[95] bg-slate-900/50 dark:bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-4"
          >
            <div className="w-full max-w-[380px] rounded-3xl bg-white dark:bg-[#0D101D] border border-slate-200/90 dark:border-white/12 p-5 shadow-[0_20px_50px_rgba(15,23,42,0.18)] dark:shadow-[0_24px_64px_rgba(0,0,0,0.85)] space-y-4 animate-toast-enter">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-cyan-50 dark:bg-[#00E5FF]/14 border border-cyan-200 dark:border-[#00E5FF]/35 flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-5 h-5 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2.1} />
                </div>
                <div>
                  <h2
                    id="chat-safety-modal-title"
                    className="text-base font-bold text-slate-900 dark:text-[#F8FAFC] leading-tight"
                  >
                    Güvenlik ve Gizlilik Uyarısı
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-[#94A3B8] mt-0.5">
                    30 dakikalık anlık sohbet kuralları
                  </p>
                </div>
              </div>

              <div className="rounded-2xl bg-slate-50 dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.08] p-3.5 space-y-2 text-xs text-slate-600 dark:text-[#CBD5E1] leading-relaxed">
                <p>
                  • Yeni tanıştığın kişilerle{' '}
                  <strong className="text-slate-900 dark:text-[#F8FAFC]">
                    T.C. kimlik no, açık adres, telefon veya IBAN/kart bilgisi
                  </strong>{' '}
                  paylaşma.
                </p>
                <p>
                  • Yüz yüze buluşmalar için daima{' '}
                  <strong className="text-slate-900 dark:text-[#F8FAFC]">halka açık mekanları</strong> seç.
                </p>
                <p>
                  • Bu sohbet{' '}
                  <strong className="text-cyan-700 dark:text-[#00E5FF]">30 dakika sonunda otomatik silinir</strong>.
                  Şüpheli durumda sağ üstteki üç nokta menüsünden anında bildirebilirsin.
                </p>
              </div>

              <div className="space-y-2.5">
                <button
                  type="button"
                  data-testid="chat-safety-ack-btn"
                  onClick={handleAcknowledgeSafety}
                  className="w-full min-h-[48px] rounded-2xl bg-neon-gradient hover:brightness-110 shadow-none dark:shadow-neon-dual text-white font-bold text-sm cursor-pointer"
                >
                  Anladım, Sohbete Başla
                </button>

                <div className="text-center">
                  <a
                    href={LEGAL_HUB_URLS.privacy5651}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="chat-safety-privacy-link"
                    className="inline-flex items-center justify-center text-[11px] font-semibold text-cyan-600 hover:text-cyan-800 dark:text-[#00E5FF] dark:hover:text-white underline underline-offset-2 transition-colors"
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

  // Chats List ("Sohbetler") — Clean Header with Right-Aligned Safety Shield Button
  return (
    <div className="relative flex flex-col flex-1 min-h-0 bg-[#F5F7FA] dark:bg-[#070913] overflow-hidden">
      <header
        data-testid="chats-list-header"
        className="min-h-[calc(3.5rem+env(safe-area-inset-top))] pt-[env(safe-area-inset-top)] px-4 border-b border-slate-200/80 dark:border-white/[0.08] bg-white/95 dark:bg-[#070913]/92 backdrop-blur-md flex items-center justify-between gap-3 shrink-0"
      >
        <h1 className="text-[20px] font-bold tracking-tight text-slate-900 dark:text-[#F8FAFC]">Sohbetler</h1>

        <button
          type="button"
          data-testid="chats-safety-shield-btn"
          onClick={() => setSafetyRemindersModalOpen(true)}
          aria-label="Güvenlik Hatırlatmaları"
          className="w-10 h-10 rounded-full bg-cyan-50 hover:bg-cyan-100 border border-cyan-200 text-cyan-600 dark:bg-[#101426]/90 dark:border-[#00E5FF]/25 dark:hover:border-[#00E5FF]/55 dark:hover:bg-[#00E5FF]/10 dark:text-[#00E5FF] flex items-center justify-center transition-all cursor-pointer shrink-0"
        >
          <ShieldCheck className="w-5 h-5" strokeWidth={2.1} />
        </button>
      </header>

      <main className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-3 space-y-2.5">
        {expiredPurgedMatchName && (
          <div
            role="status"
            className="rounded-2xl bg-white dark:bg-[#101426] border border-slate-200/80 dark:border-white/10 p-3 flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-[#CBD5E1]"
          >
            <span>
              <strong className="text-slate-900 dark:text-[#F8FAFC]">{expiredPurgedMatchName}</strong> ile 30 dakikalık
              sohbet süresi doldu ve temizlendi.
            </span>
            <button
              type="button"
              onClick={onDismissExpiredNotice}
              className="text-slate-500 hover:text-slate-900 dark:text-[#94A3B8] dark:hover:text-white px-2 py-1 cursor-pointer shrink-0"
            >
              Kapat
            </button>
          </div>
        )}

        {matches.length === 0 ? (
          <div className="py-16 flex flex-col items-center text-center px-5">
            <div className="w-14 h-14 rounded-2xl bg-white dark:bg-[#101426] border border-slate-200/90 dark:border-white/10 flex items-center justify-center mb-4">
              <MessageCircle className="w-6 h-6 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2} />
            </div>
            <h2 className="text-base font-bold text-slate-900 dark:text-[#F8FAFC]">Henüz aktif sohbet yok</h2>
            <p className="text-xs text-slate-500 dark:text-[#94A3B8] mt-1.5 max-w-[260px] leading-relaxed">
              Radar&apos;da karşılıklı onay verdiğin kişilerle 30 dakikalık anlık sohbetlerin burada
              görünür.
            </p>
            <button
              type="button"
              onClick={onGoToRadar}
              className="mt-5 min-h-[44px] px-5 rounded-2xl bg-neon-gradient text-white text-xs font-bold shadow-none dark:shadow-neon-cyan cursor-pointer"
            >
              Radara Dön
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            {matches.map((match) => {
              const remainingMs = Math.max(0, match.expiresAt - now);
              const urgentListTimer = isWithinLastFiveMinutes(remainingMs);
              const lastMsg = match.messages[match.messages.length - 1];
              const peer = profiles.find((p) => p.id === match.profileId);
              const suspended = peer?.status === 'suspended';

              return (
                <button
                  key={match.id}
                  type="button"
                  data-testid={`chat-list-item-${match.id}`}
                  onClick={() => onSelectMatch(match.id)}
                  className="w-full rounded-2xl bg-white hover:bg-slate-50 dark:bg-[#101426] dark:hover:bg-[#151A30] border border-slate-200/80 dark:border-white/[0.08] p-3 flex items-center gap-3 text-left transition-colors cursor-pointer"
                >
                  <div className="w-12 h-12 rounded-full overflow-hidden bg-slate-100 dark:bg-[#070913] border border-slate-200 dark:border-white/12 shrink-0">
                    <SafePortrait
                      src={match.avatarSrc}
                      alt={match.displayName}
                      initials={match.displayName.slice(0, 1)}
                    />
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC] truncate">
                        {match.displayName}
                      </span>
                      <span
                        className={`text-[11px] font-semibold tabular-nums shrink-0 ${
                          urgentListTimer ? 'text-amber-600 dark:text-[#FBBF24]' : 'text-cyan-600 dark:text-[#00E5FF]'
                        }`}
                      >
                        {formatChatCountdown(remainingMs)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-[#94A3B8] truncate mt-0.5">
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

      {/* Chats List Safety Reminders Modal */}
      {safetyRemindersModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="chats-safety-reminders-title"
          data-testid="chats-safety-reminders-modal"
          className="absolute inset-0 z-[90] bg-slate-900/45 dark:bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-3"
        >
          <div className="w-full max-w-[398px] max-h-[86%] rounded-3xl bg-white dark:bg-[#0D101D] border border-slate-200/90 dark:border-white/12 shadow-[0_20px_50px_rgba(15,23,42,0.18)] dark:shadow-[0_24px_64px_rgba(0,0,0,0.75)] flex flex-col overflow-hidden animate-toast-enter">
            {/* Modal Header */}
            <div className="px-4 py-3.5 border-b border-slate-200/80 dark:border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-cyan-50 dark:bg-[#00E5FF]/14 border border-cyan-200 dark:border-[#00E5FF]/30 flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2.1} />
                </div>
                <h2
                  id="chats-safety-reminders-title"
                  className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC] tracking-tight truncate"
                >
                  Güvenlik Hatırlatmaları
                </h2>
              </div>
              <button
                type="button"
                data-testid="chats-safety-reminders-close-btn"
                onClick={() => setSafetyRemindersModalOpen(false)}
                aria-label="Kapat"
                className="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.06] dark:hover:bg-white/12 text-slate-500 hover:text-slate-900 dark:text-[#94A3B8] dark:hover:text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" strokeWidth={2.2} />
              </button>
            </div>

            {/* Modal Body */}
            <div className="flex-1 overflow-y-auto px-4 py-4 space-y-2.5">
              {CHAT_SAFETY_REMINDERS.map((item) => (
                <div
                  key={item.id}
                  data-testid={`safety-reminder-item-${item.id}`}
                  className="rounded-2xl bg-slate-50 dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.08] p-3 flex items-start gap-3"
                >
                  <div className="w-8 h-8 rounded-xl bg-cyan-50 dark:bg-[#00E5FF]/12 border border-cyan-200 dark:border-[#00E5FF]/25 flex items-center justify-center shrink-0 mt-0.5">
                    <ReminderIcon icon={item.icon} />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-xs font-bold text-slate-900 dark:text-[#F8FAFC] leading-snug">
                      {item.title}
                    </h3>
                    <p className="text-[11.5px] text-slate-600 dark:text-[#94A3B8] mt-0.5 leading-relaxed">
                      {item.description}
                    </p>
                  </div>
                </div>
              ))}
            </div>

            {/* Modal Footer */}
            <div className="px-4 pb-4 pt-2 border-t border-slate-200/75 dark:border-white/[0.06] shrink-0">
              <button
                type="button"
                data-testid="chats-safety-reminders-ok-btn"
                onClick={() => setSafetyRemindersModalOpen(false)}
                className="w-full min-h-[46px] rounded-2xl bg-neon-gradient hover:brightness-110 shadow-none dark:shadow-neon-dual text-sm font-bold text-white transition-all cursor-pointer"
              >
                Anladım
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
