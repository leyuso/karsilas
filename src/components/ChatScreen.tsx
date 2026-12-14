import {
  memo,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AlertTriangle,
  Ban,
  Camera,
  ChevronDown,
  ChevronLeft,
  Clock,
  Flag,
  Image as ImageIcon,
  Loader2,
  Lock,
  LogOut,
  MapPin,
  MessageCircle,
  MoreVertical,
  Plus,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { ChatMessage, MatchThread, NearbyProfileRecord } from '../types/radar';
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
import {
  compressChatImageFile,
  formatChatListLastMessagePreview,
  uploadChatPhotoToSupabase,
  validateChatImageFile,
  type CompressedChatPhoto,
} from '../services/chatPhotoService';
import {
  isPartnerOnline,
  resolveMessageReceiptStatus,
  type MessageReceiptStatus,
} from '../services/chatRealtimeService';
import {
  evaluateChatTimerState,
  groupChatMessages,
  type ChatTimerPhase,
  type GroupedMessageMeta,
} from '../services/chatV2Service';
import {
  computeChatViewportState,
  resolveMatchPeerDisplayName,
  type ChatViewportLayoutState,
} from '../utils/chatViewport';
import { SafePortrait } from './SafePortrait';

const CHAT_WALLPAPER_DARK_SVG = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160' viewBox='0 0 160 160' fill='none'%3E%3Cg stroke='%2300E5FF' stroke-opacity='0.045' stroke-width='1.1' stroke-linecap='round' stroke-linejoin='round'%3E%3Ccircle cx='34' cy='34' r='11'/%3E%3Ccircle cx='34' cy='34' r='5'/%3E%3Cpath d='M118 24c-5.5 0-10 4.2-10 9.5 0 7.2 10 16.5 10 16.5s10-9.3 10-16.5c0-5.3-4.5-9.5-10-9.5z'/%3E%3Ccircle cx='118' cy='33.5' r='3'/%3E%3Cpath d='M26 112h16v9a6 6 0 0 1-6 6h-4a6 6 0 0 1-6-6v-9z'/%3E%3Cpath d='M42 114h3a3 3 0 0 1 0 6h-3'/%3E%3Cpath d='M104 114a10 10 0 0 1 10-10h10a10 10 0 0 1 0 20h-4l-6 5v-5a10 10 0 0 1-10-10z'/%3E%3C/g%3E%3C/svg%3E")`;

const CHAT_WALLPAPER_LIGHT_SVG = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160' viewBox='0 0 160 160' fill='none'%3E%3Cg stroke='%230F172A' stroke-opacity='0.04' stroke-width='1.1' stroke-linecap='round' stroke-linejoin='round'%3E%3Ccircle cx='34' cy='34' r='11'/%3E%3Ccircle cx='34' cy='34' r='5'/%3E%3Cpath d='M118 24c-5.5 0-10 4.2-10 9.5 0 7.2 10 16.5 10 16.5s10-9.3 10-16.5c0-5.3-4.5-9.5-10-9.5z'/%3E%3Ccircle cx='118' cy='33.5' r='3'/%3E%3Cpath d='M26 112h16v9a6 6 0 0 1-6 6h-4a6 6 0 0 1-6-6v-9z'/%3E%3Cpath d='M42 114h3a3 3 0 0 1 0 6h-3'/%3E%3Cpath d='M104 114a10 10 0 0 1 10-10h10a10 10 0 0 1 0 20h-4l-6 5v-5a10 10 0 0 1-10-10z'/%3E%3C/g%3E%3C/svg%3E")`;

const MessageReceiptTicks = memo(function MessageReceiptTicks({
  status,
}: {
  status: MessageReceiptStatus;
}) {
  if (status === 'pending') {
    return (
      <svg
        viewBox="0 0 16 12"
        fill="none"
        aria-label="Gönderildi"
        data-testid="chat-receipt-ticks"
        data-receipt-status="pending"
        className="w-3 h-[10px] inline-block shrink-0 text-white/60"
      >
        <path
          d="M2.5 6.3L6 9.6L13.2 2.4"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  const isRead = status === 'read';
  return (
    <svg
      viewBox="0 0 20 12"
      fill="none"
      aria-label={isRead ? 'Okundu' : 'İletildi'}
      data-testid="chat-receipt-ticks"
      data-receipt-status={status}
      className={`w-[14px] h-[10px] inline-block shrink-0 ${
        isRead ? 'text-[#00E5FF]' : 'text-white/70'
      }`}
    >
      <path
        d="M1.8 6.4L5.1 9.6L11.8 2.5"
        stroke="currentColor"
        strokeWidth={isRead ? '2.1' : '1.9'}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M7.2 6.4L10.5 9.6L17.4 2.5"
        stroke="currentColor"
        strokeWidth={isRead ? '2.1' : '1.9'}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
});

const ChatCountdownPill = memo(function ChatCountdownPill({
  phase,
  remainingMs,
}: {
  phase: ChatTimerPhase;
  remainingMs: number;
}) {
  if (phase === 'waiting_for_partner') {
    return (
      <span
        data-testid="chat-ttl-countdown"
        data-phase="waiting_for_partner"
        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-100/90 dark:bg-white/[0.06] border border-slate-200 dark:border-white/12 text-[11px] font-semibold text-slate-600 dark:text-[#CBD5E1] tabular-nums shrink-0"
      >
        <Clock className="w-3 h-3 text-cyan-600 dark:text-[#00E5FF] shrink-0" strokeWidth={2.2} />
        <span>30:00</span>
      </span>
    );
  }

  const urgentClass =
    phase === 'last_one_minute' || phase === 'expired'
      ? 'text-red-700 bg-red-50 border-red-300 dark:text-[#FCA5A5] dark:bg-[#EF4444]/20 dark:border-[#EF4444]/50 animate-pulse'
      : phase === 'last_five_minutes'
        ? 'text-amber-700 bg-amber-50 border-amber-300 dark:text-[#FBBF24] dark:bg-[#F59E0B]/18 dark:border-[#F59E0B]/45'
        : 'text-cyan-700 bg-cyan-50/90 border-cyan-200 dark:text-[#00E5FF] dark:bg-[#00E5FF]/10 dark:border-[#00E5FF]/30';

  return (
    <span
      data-testid="chat-ttl-countdown"
      data-phase={phase}
      data-urgent={phase === 'last_five_minutes' || phase === 'last_one_minute' ? 'true' : 'false'}
      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-[11px] font-bold tabular-nums leading-none transition-colors shrink-0 ${urgentClass}`}
    >
      <Clock className="w-3 h-3 shrink-0" strokeWidth={2.2} />
      <span>{formatChatCountdown(remainingMs)}</span>
    </span>
  );
});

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

function ChatPhotoBubbleImage({
  src,
  alt,
  isMine,
  onOpen,
}: {
  src: string;
  alt: string;
  isMine: boolean;
  onOpen: () => void;
}) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div
        className={`w-[220px] h-[140px] rounded-xl border flex flex-col items-center justify-center gap-1.5 text-xs ${
          isMine
            ? 'bg-black/20 border-white/20 text-white/85'
            : 'bg-slate-100 dark:bg-white/[0.04] border-slate-200 dark:border-white/10 text-slate-500 dark:text-[#94A3B8]'
        }`}
      >
        <ImageIcon className="w-5 h-5 opacity-75" strokeWidth={1.8} />
        <span>Fotoğraf yüklenemedi</span>
      </div>
    );
  }

  return (
    <button
      type="button"
      data-testid="chat-message-image-btn"
      onClick={onOpen}
      aria-label="Fotoğrafı tam ekran görüntüle"
      className="relative block overflow-hidden rounded-xl border border-black/10 dark:border-white/10 bg-slate-200/70 dark:bg-white/[0.06] cursor-pointer focus:outline-none focus:ring-2 focus:ring-cyan-500/70 shadow-none"
    >
      {!loaded && (
        <div
          aria-hidden="true"
          className="w-[220px] h-[180px] animate-pulse bg-slate-200 dark:bg-white/[0.08] flex items-center justify-center"
        >
          <ImageIcon className="w-6 h-6 text-slate-400 dark:text-white/25" strokeWidth={1.7} />
        </div>
      )}
      <img
        src={src}
        alt={alt}
        loading="lazy"
        decoding="async"
        onLoad={() => setLoaded(true)}
        onError={() => setFailed(true)}
        className={`max-w-[240px] max-h-[300px] w-full h-auto object-cover rounded-xl transition-opacity duration-200 ${
          loaded ? 'opacity-100' : 'opacity-0 absolute inset-0'
        }`}
      />
    </button>
  );
}

const ChatMessageBubble = memo(function ChatMessageBubble({
  item,
  isMine,
  onOpenImage,
  onOpenReport,
}: {
  item: GroupedMessageMeta;
  isMine: boolean;
  onOpenImage: (url: string) => void;
  onOpenReport: () => void;
}) {
  const { message: msg, isFirstInGroup, isLastInGroup, isEmojiOnly } = item;
  const hasImage = Boolean(msg.imageUrl);
  const hasText = Boolean(msg.text && msg.text.trim().length > 0);

  const spacingClass = isFirstInGroup ? 'mt-2' : 'mt-1';
  const tailClass = isLastInGroup
    ? isMine
      ? 'rounded-2xl rounded-br-sm'
      : 'rounded-2xl rounded-bl-sm'
    : 'rounded-2xl';

  const bubbleSurfaceClass = isMine
    ? 'bg-gradient-to-br from-[#0F3D4C] via-[#1A2B52] to-[#26235C] border border-cyan-400/25 text-white'
    : 'bg-white dark:bg-[#141B2D] border border-slate-200 dark:border-white/10 text-slate-900 dark:text-[#F1F5F9]';

  const timeString = new Date(msg.createdAt).toLocaleTimeString('tr-TR', {
    hour: '2-digit',
    minute: '2-digit',
  });

  const isCompactTextBubble = !hasImage && hasText && !isEmojiOnly;

  return (
    <div className={spacingClass}>
      <div className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}>
        <div
          data-testid={`chat-bubble-${msg.id}`}
          data-group-first={isFirstInGroup ? 'true' : 'false'}
          data-group-last={isLastInGroup ? 'true' : 'false'}
          className={`relative w-fit max-w-[78%] break-words [overflow-wrap:anywhere] shadow-none ${tailClass} ${bubbleSurfaceClass} ${
            hasImage ? 'p-1.5' : isEmojiOnly ? 'px-2.5 py-1' : 'px-2.5 py-1.5'
          }`}
        >
          {hasImage && msg.imageUrl && (
            <ChatPhotoBubbleImage
              src={msg.imageUrl}
              alt={hasText ? msg.text : 'Sohbet fotoğrafı'}
              isMine={isMine}
              onOpen={() => onOpenImage(msg.imageUrl!)}
            />
          )}

          {isCompactTextBubble ? (
            <>
              <p className="text-[13.5px] leading-snug whitespace-pre-wrap break-words">
                {msg.text}
                <span
                  aria-hidden="true"
                  className={`inline-block align-bottom ${isMine ? 'w-[50px]' : 'w-[34px]'}`}
                />
              </p>
              <span
                className={`absolute bottom-[5px] right-2 inline-flex items-center gap-0.5 text-[10px] leading-none opacity-75 tabular-nums select-none ${
                  isMine ? 'text-white' : 'text-slate-500 dark:text-[#94A3B8]'
                }`}
              >
                <span>{timeString}</span>
                {isMine && <MessageReceiptTicks status={resolveMessageReceiptStatus(msg)} />}
              </span>
            </>
          ) : (
            <>
              {hasText && (
                <p
                  className={
                    isEmojiOnly
                      ? 'text-2xl leading-snug tracking-wide'
                      : 'px-1.5 pt-1.5 text-[13.5px] leading-snug whitespace-pre-wrap break-words'
                  }
                >
                  {msg.text}
                </p>
              )}

              <div
                className={`flex items-center justify-end gap-0.5 text-[10px] leading-none opacity-75 tabular-nums select-none ${
                  hasImage ? 'px-1.5 pt-1 pb-0.5' : 'mt-0.5'
                } ${isMine ? 'text-white' : 'text-slate-500 dark:text-[#94A3B8]'}`}
              >
                <span>{timeString}</span>
                {isMine && <MessageReceiptTicks status={resolveMessageReceiptStatus(msg)} />}
              </div>
            </>
          )}
        </div>
      </div>

      {msg.scamWarningTriggered && (
        <div
          role="alert"
          data-testid="chat-scam-warning-card"
          className="mt-1.5 rounded-2xl bg-amber-50 dark:bg-[#F59E0B]/14 border border-amber-200 dark:border-[#F59E0B]/45 px-3 py-2.5 flex items-start gap-2.5 animate-toast-enter"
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
              onClick={onOpenReport}
              className="text-[11px] font-bold text-amber-700 dark:text-[#F59E0B] underline underline-offset-2 cursor-pointer"
            >
              Şikayet Et / Engelle
            </button>
          </div>
        </div>
      )}
    </div>
  );
});

interface ChatScreenProps {
  matches: MatchThread[];
  profiles: NearbyProfileRecord[];
  activeMatchId: string | null;
  expiredPurgedMatchName: string | null;
  currentUserId: string;
  now: number;
  onlineUserIds?: ReadonlySet<string>;
  isPartnerTyping?: boolean;
  onUserTyping?: (matchId: string) => void;
  onStopTyping?: (matchId: string) => void;
  onSelectMatch: (matchId: string | null) => void;
  onDismissExpiredNotice: () => void;
  onSendMessage: (
    matchId: string,
    text: string,
    imageUrl?: string | null
  ) => Promise<{ ok: boolean; error?: string } | void> | { ok: boolean; error?: string } | void;
  onRequestExtension: (matchId: string) => Promise<void> | void;
  onEndChat: (match: MatchThread) => Promise<void> | void;
  onReportUser: (
    match: MatchThread,
    reasonId: ChatReportReasonId,
    note: string
  ) => Promise<boolean | void> | boolean | void;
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
  onlineUserIds,
  isPartnerTyping = false,
  onUserTyping,
  onStopTyping,
  onSelectMatch,
  onDismissExpiredNotice,
  onSendMessage,
  onRequestExtension,
  onEndChat,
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

  // Active Chat Three-Dot Menu + End Chat / Report / Follow-Up Block / Block Modals
  const [menuOpen, setMenuOpen] = useState(false);
  const [endChatModalOpen, setEndChatModalOpen] = useState(false);
  const [submittingEndChat, setSubmittingEndChat] = useState(false);
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [selectedReportReason, setSelectedReportReason] =
    useState<ChatReportReasonId>('harassment');
  const [reportNote, setReportNote] = useState('');
  const [submittingReport, setSubmittingReport] = useState(false);
  const [postReportBlockPromptOpen, setPostReportBlockPromptOpen] = useState(false);
  const [blockModalOpen, setBlockModalOpen] = useState(false);
  const [submittingBlock, setSubmittingBlock] = useState(false);
  const [requestingExtension, setRequestingExtension] = useState(false);

  // Photo messaging state
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [pendingPhoto, setPendingPhoto] = useState<CompressedChatPhoto | null>(null);
  const [compressingPhoto, setCompressingPhoto] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [lightboxImageUrl, setLightboxImageUrl] = useState<string | null>(null);

  // Smart scroll & iOS visualViewport keyboard geometry (height + offsetTop)
  const [isNearBottom, setIsNearBottom] = useState(true);
  const [chatViewport, setChatViewport] = useState<ChatViewportLayoutState>({
    isMobileFixed: false,
    topPx: 0,
    heightPx: null,
    isKeyboardOpen: false,
  });

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);
  const attachMenuContainerRef = useRef<HTMLDivElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const pendingPhotoUrlRef = useRef<string | null>(null);
  const viewportBaselineHeightRef = useRef<number>(0);
  const prevKeyboardOpenRef = useRef<boolean>(false);

  const activeMatch = matches.find((m) => m.id === activeMatchId) ?? null;
  const activePeerProfile = activeMatch
    ? profiles.find((p) => p.id === activeMatch.profileId) ?? null
    : null;
  const isPeerSuspended = activePeerProfile?.status === 'suspended';

  const timerState = useMemo(
    () => (activeMatch ? evaluateChatTimerState(activeMatch, currentUserId, now) : null),
    [activeMatch, currentUserId, now]
  );

  const isChatExpired = Boolean(timerState?.phase === 'expired');
  const isChatLocked = isPeerSuspended || isChatExpired;

  const groupedMessages = useMemo(
    () => (activeMatch ? groupChatMessages(activeMatch.messages) : []),
    [activeMatch]
  );

  const syncVisualViewport = useCallback(() => {
    if (typeof window === 'undefined') return;
    const vv = window.visualViewport ?? null;
    const innerWidth = window.innerWidth;
    const innerHeight = window.innerHeight;
    const vvHeight = vv ? vv.height : null;
    const vvOffsetTop = vv ? vv.offsetTop : null;

    if (
      viewportBaselineHeightRef.current === 0 ||
      innerHeight > viewportBaselineHeightRef.current ||
      (vvHeight !== null && vvHeight > viewportBaselineHeightRef.current)
    ) {
      viewportBaselineHeightRef.current = Math.max(innerHeight, vvHeight ?? 0);
    }

    const nextState = computeChatViewportState({
      innerWidth,
      innerHeight,
      visualViewportHeight: vvHeight,
      visualViewportOffsetTop: vvOffsetTop,
      baselineHeight: viewportBaselineHeightRef.current,
    });

    setChatViewport((prev) =>
      prev.isMobileFixed === nextState.isMobileFixed &&
      prev.topPx === nextState.topPx &&
      prev.heightPx === nextState.heightPx &&
      prev.isKeyboardOpen === nextState.isKeyboardOpen
        ? prev
        : nextState
    );
  }, []);

  // iOS Safari & PWA virtual keyboard dynamic height + offsetTop lock & background scroll prevention
  useEffect(() => {
    if (!activeMatchId || typeof window === 'undefined') {
      viewportBaselineHeightRef.current = 0;
      prevKeyboardOpenRef.current = false;
      setChatViewport({
        isMobileFixed: false,
        topPx: 0,
        heightPx: null,
        isKeyboardOpen: false,
      });
      return;
    }

    const vv = window.visualViewport;
    viewportBaselineHeightRef.current = Math.max(window.innerHeight, vv?.height ?? 0);
    syncVisualViewport();

    // Prevent background document scrolling while the Chat Room is open
    const htmlEl = document.documentElement;
    const bodyEl = document.body;
    const prevHtmlOverflow = htmlEl.style.overflow;
    const prevBodyOverflow = bodyEl.style.overflow;
    const prevHtmlOverscroll = htmlEl.style.overscrollBehavior;
    const prevBodyOverscroll = bodyEl.style.overscrollBehavior;

    htmlEl.style.overflow = 'hidden';
    bodyEl.style.overflow = 'hidden';
    htmlEl.style.overscrollBehavior = 'none';
    bodyEl.style.overscrollBehavior = 'none';

    const handleViewportUpdate = () => {
      syncVisualViewport();
    };

    vv?.addEventListener('resize', handleViewportUpdate);
    vv?.addEventListener('scroll', handleViewportUpdate);
    window.addEventListener('resize', handleViewportUpdate);
    window.addEventListener('orientationchange', handleViewportUpdate);

    return () => {
      vv?.removeEventListener('resize', handleViewportUpdate);
      vv?.removeEventListener('scroll', handleViewportUpdate);
      window.removeEventListener('resize', handleViewportUpdate);
      window.removeEventListener('orientationchange', handleViewportUpdate);

      htmlEl.style.overflow = prevHtmlOverflow;
      bodyEl.style.overflow = prevBodyOverflow;
      htmlEl.style.overscrollBehavior = prevHtmlOverscroll;
      bodyEl.style.overscrollBehavior = prevBodyOverscroll;
    };
  }, [activeMatchId, syncVisualViewport]);

  // Auto-grow textarea cleanly up to 4 lines (~104px)
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(104, Math.max(40, el.scrollHeight))}px`;
  }, [draft, activeMatchId]);

  const clearPendingPhoto = useCallback(() => {
    if (pendingPhotoUrlRef.current) {
      URL.revokeObjectURL(pendingPhotoUrlRef.current);
      pendingPhotoUrlRef.current = null;
    }
    setPendingPhoto(null);
  }, []);

  useEffect(() => {
    return () => {
      if (pendingPhotoUrlRef.current) {
        URL.revokeObjectURL(pendingPhotoUrlRef.current);
        pendingPhotoUrlRef.current = null;
      }
    };
  }, []);

  const scrollToBottom = useCallback((smooth = true) => {
    const container = scrollRef.current;
    if (!container) return;
    try {
      container.scrollTo({
        top: container.scrollHeight,
        behavior: smooth ? 'smooth' : 'auto',
      });
    } catch {
      container.scrollTop = container.scrollHeight;
    }
    setIsNearBottom(true);
  }, []);

  // Scroll to bottom on thread switch (instant) and on new messages when near bottom (smooth)
  useEffect(() => {
    if (!activeMatchId) return;
    scrollToBottom(false);
  }, [activeMatchId, scrollToBottom]);

  useEffect(() => {
    if (!activeMatchId) return;
    if (isNearBottom) {
      scrollToBottom(true);
    }
  }, [activeMatch?.messages.length, isPartnerTyping, activeMatchId, isNearBottom, scrollToBottom]);

  // Auto-scroll to newest message whenever the virtual keyboard opens or resizes the viewport
  useEffect(() => {
    if (!activeMatchId) return;
    const openedNow = chatViewport.isKeyboardOpen && !prevKeyboardOpenRef.current;
    prevKeyboardOpenRef.current = chatViewport.isKeyboardOpen;
    if (openedNow || (chatViewport.isKeyboardOpen && isNearBottom)) {
      const rafId = window.requestAnimationFrame(() => {
        scrollToBottom(false);
      });
      return () => window.cancelAnimationFrame(rafId);
    }
  }, [activeMatchId, chatViewport.isKeyboardOpen, chatViewport.heightPx, isNearBottom, scrollToBottom]);

  const handleScrollCanvas = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setIsNearBottom(distanceFromBottom < 84);
  };

  useEffect(() => {
    setModerationError(null);
    setPhotoError(null);
    setMenuOpen(false);
    setEndChatModalOpen(false);
    setAttachMenuOpen(false);
    setReportModalOpen(false);
    setPostReportBlockPromptOpen(false);
    setBlockModalOpen(false);
    setLightboxImageUrl(null);
    setIsNearBottom(true);
    clearPendingPhoto();
  }, [activeMatchId, clearPendingPhoto]);

  useEffect(() => {
    if (!isChatLocked) return;
    setAttachMenuOpen(false);
    setLightboxImageUrl(null);
    clearPendingPhoto();
  }, [isChatLocked, clearPendingPhoto]);

  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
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

  useEffect(() => {
    if (!attachMenuOpen) return;
    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      if (
        attachMenuContainerRef.current &&
        !attachMenuContainerRef.current.contains(event.target as Node)
      ) {
        setAttachMenuOpen(false);
      }
    };
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setAttachMenuOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [attachMenuOpen]);

  useEffect(() => {
    if (!lightboxImageUrl) return;
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setLightboxImageUrl(null);
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [lightboxImageUrl]);

  const handleAcknowledgeSafety = () => {
    saveChatSafetyAcknowledged();
    setSafetyAcknowledged(true);
  };

  const handleOpenReportModal = useCallback(() => {
    setMenuOpen(false);
    setSelectedReportReason('harassment');
    setReportNote('');
    setReportModalOpen(true);
  }, []);

  const handleOpenBlockModal = () => {
    setMenuOpen(false);
    setBlockModalOpen(true);
  };

  const handleOpenEndChatModal = () => {
    setMenuOpen(false);
    setEndChatModalOpen(true);
  };

  const handleConfirmEndChat = async () => {
    if (!activeMatch || submittingEndChat) return;
    setSubmittingEndChat(true);
    try {
      await onEndChat(activeMatch);
      setEndChatModalOpen(false);
    } finally {
      setSubmittingEndChat(false);
    }
  };

  const handleSubmitReportForm = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeMatch || submittingReport) return;
    setSubmittingReport(true);
    try {
      const ok = await onReportUser(activeMatch, selectedReportReason, reportNote);
      setReportModalOpen(false);
      setReportNote('');
      if (ok !== false) {
        setPostReportBlockPromptOpen(true);
      }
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
      setPostReportBlockPromptOpen(false);
    } finally {
      setSubmittingBlock(false);
    }
  };

  const handleTriggerExtension = async () => {
    if (!activeMatch || requestingExtension) return;
    setRequestingExtension(true);
    try {
      await onRequestExtension(activeMatch.id);
    } finally {
      setRequestingExtension(false);
    }
  };

  const handleSelectPhotoFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    setAttachMenuOpen(false);

    if (!file || isChatLocked || uploadingPhoto) return;

    const validation = validateChatImageFile(file);
    if (!validation.valid) {
      setPhotoError(validation.error ?? 'Geçersiz fotoğraf dosyası.');
      return;
    }

    setPhotoError(null);
    setModerationError(null);
    setCompressingPhoto(true);
    try {
      const compressed = await compressChatImageFile(file);
      if (pendingPhotoUrlRef.current) {
        URL.revokeObjectURL(pendingPhotoUrlRef.current);
      }
      pendingPhotoUrlRef.current = compressed.previewUrl;
      setPendingPhoto(compressed);
    } catch (err) {
      console.error('[Karşılaş Chat] image compression error:', err);
      setPhotoError(
        err instanceof Error ? err.message : 'Fotoğraf hazırlanamadı. Lütfen tekrar dene.'
      );
    } finally {
      setCompressingPhoto(false);
    }
  };

  const submitCurrentMessage = async () => {
    if (!activeMatch || isChatLocked || uploadingPhoto || compressingPhoto) return;

    const trimmed = draft.trim();
    if (!trimmed && !pendingPhoto) return;

    if (trimmed) {
      const modCheck = checkProfanityOrAbuse(trimmed);
      if (modCheck.blocked) {
        setModerationError(modCheck.error ?? 'Uygunsuz ifade tespit edildi.');
        return;
      }
    }

    setModerationError(null);
    setPhotoError(null);

    if (pendingPhoto) {
      setUploadingPhoto(true);
      try {
        const uploadRes = await uploadChatPhotoToSupabase({
          chatId: activeMatch.id,
          currentUserId,
          blob: pendingPhoto.blob,
        });

        if (!uploadRes.ok || !uploadRes.publicUrl) {
          setPhotoError(uploadRes.error ?? 'Fotoğraf yüklenemedi. Lütfen tekrar dene.');
          return;
        }

        const sendRes = await onSendMessage(activeMatch.id, trimmed || '', uploadRes.publicUrl);
        if (sendRes && sendRes.ok === false) {
          setPhotoError(sendRes.error ?? 'Fotoğraf mesajı gönderilemedi. Lütfen tekrar dene.');
          return;
        }

        clearPendingPhoto();
        setDraft('');
        scrollToBottom(true);
      } finally {
        setUploadingPhoto(false);
      }
      return;
    }

    onStopTyping?.(activeMatch.id);
    await onSendMessage(activeMatch.id, trimmed, null);
    setDraft('');
    scrollToBottom(true);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await submitCurrentMessage();
  };

  const handleTextareaKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submitCurrentMessage();
    }
  };

  const handleOpenLightbox = useCallback((url: string) => {
    setLightboxImageUrl(url);
  }, []);

  // ============================================================================
  // ACTIVE CHAT CONVERSATION VIEW (V2 Redesign)
  // ============================================================================
  if (activeMatch && timerState) {
    const remainingMs = timerState.remainingMs;
    const isLastFiveMinutes =
      timerState.phase === 'last_five_minutes' || timerState.phase === 'last_one_minute';
    const showFiveMinBanner =
      isLastFiveMinutes && !dismissedFiveMinBanners[activeMatch.id];
    const safetyCardDismissed = Boolean(dismissedSafetyCards[activeMatch.id]);

    const activePartnerOnline = isPartnerOnline({
      partnerId: activeMatch.profileId,
      onlineUserIds,
      isOnlineFlag: activeMatch.partnerIsOnline,
      lastSeenAt: activeMatch.partnerLastSeenAt,
      nowMs: now,
    });

    const isDarkTheme =
      typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
    const canSend =
      !isChatLocked &&
      !uploadingPhoto &&
      !compressingPhoto &&
      (draft.trim().length > 0 || Boolean(pendingPhoto));

    const activeDisplayName = resolveMatchPeerDisplayName(
      activeMatch.displayName,
      activePeerProfile
    );
    const mobileFixedStyle = chatViewport.isMobileFixed
      ? chatViewport.heightPx !== null
        ? {
            top: `${chatViewport.topPx}px`,
            height: `${chatViewport.heightPx}px`,
            maxHeight: `${chatViewport.heightPx}px`,
          }
        : {
            top: '0px',
            height: '100dvh',
            maxHeight: '100dvh',
          }
      : undefined;

    return (
      <div
        data-testid="active-chat-container"
        data-keyboard-open={chatViewport.isKeyboardOpen ? 'true' : 'false'}
        style={mobileFixedStyle}
        className="fixed left-0 right-0 sm:relative sm:inset-auto sm:flex-1 sm:min-h-0 flex flex-col bg-[#F5F7FA] dark:bg-[#090D16] overflow-hidden z-50 sm:z-auto"
      >
        {/* Subtle Repeating Vector Wallpaper */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-0"
          style={{
            backgroundImage: isDarkTheme ? CHAT_WALLPAPER_DARK_SVG : CHAT_WALLPAPER_LIGHT_SVG,
            backgroundRepeat: 'repeat',
          }}
        />

        {/* Solid Opaque Chat Header (zero blur/translucency on iOS & Android) */}
        <header
          data-testid="active-chat-header"
          className="ios-safe-top-header relative z-40 px-3 pt-[calc(env(safe-area-inset-top)+10px)] pb-2.5 border-b border-slate-200 dark:border-white/10 bg-white dark:bg-[#0b0d17] flex items-center justify-between gap-2 shrink-0 shadow-none"
        >
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => {
                onStopTyping?.(activeMatch.id);
                onSelectMatch(null);
              }}
              aria-label="Sohbet listesine dön"
              className="w-9 h-9 rounded-full bg-slate-100/90 hover:bg-slate-200/90 dark:bg-white/[0.06] dark:hover:bg-white/[0.12] border border-slate-200 dark:border-white/10 flex items-center justify-center text-slate-700 dark:text-[#E2E8F0] transition-colors cursor-pointer shrink-0"
            >
              <ChevronLeft className="w-5 h-5 -ml-0.5" strokeWidth={2.3} />
            </button>

            <div className="relative shrink-0">
              <div className="w-9 h-9 rounded-full overflow-hidden bg-slate-100 dark:bg-[#101426] border border-slate-200 dark:border-white/15">
                <SafePortrait
                  src={activeMatch.avatarSrc}
                  alt={activeDisplayName}
                  initials={activeDisplayName.slice(0, 1)}
                />
              </div>
              {activePartnerOnline && (
                <span
                  aria-hidden="true"
                  className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-400 ring-2 ring-white dark:ring-[#0B1020]"
                />
              )}
            </div>

            <div className="min-w-0 flex-1">
              <h1
                data-testid="active-chat-peer-name"
                className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC] truncate leading-tight"
              >
                {activeDisplayName}
              </h1>

              {/* Single-line live status: ONLY Çevrimiçi or Yazıyor... (nothing when offline; zero last-seen) */}
              {isPartnerTyping ? (
                <p
                  data-testid="chat-partner-status"
                  data-status="typing"
                  className="text-[11px] font-semibold text-cyan-600 dark:text-[#00E5FF] leading-tight mt-0.5 truncate"
                >
                  Yazıyor...
                </p>
              ) : activePartnerOnline ? (
                <p
                  data-testid="chat-partner-status"
                  data-status="online"
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 leading-tight mt-0.5"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                  <span>Çevrimiçi</span>
                </p>
              ) : null}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <ChatCountdownPill phase={timerState.phase} remainingMs={remainingMs} />

            {/* Three-Dot Menu (Sohbeti Bitir, Şikayet Et, Engelle) */}
            <div ref={menuContainerRef} className="relative z-50 shrink-0">
              <button
                type="button"
                data-testid="active-chat-menu-btn"
                onClick={() => setMenuOpen((prev) => !prev)}
                aria-label="Sohbet seçenekleri"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                className="w-9 h-9 rounded-full bg-slate-100/90 hover:bg-slate-200/90 border border-slate-200 text-slate-600 hover:text-slate-900 dark:bg-white/[0.06] dark:border-white/10 dark:hover:border-[#00E5FF]/45 dark:text-[#CBD5E1] dark:hover:text-white flex items-center justify-center transition-colors cursor-pointer"
              >
                <MoreVertical className="w-4 h-4" strokeWidth={2.2} />
              </button>

              {menuOpen && (
                <div
                  role="menu"
                  data-testid="active-chat-menu-dropdown"
                  className="absolute right-0 top-11 w-52 rounded-2xl bg-white dark:bg-[#11162B] border border-slate-200 dark:border-white/15 shadow-none p-1.5 z-50 animate-toast-enter"
                >
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="chat-menu-end-btn"
                    onClick={handleOpenEndChatModal}
                    className="w-full min-h-[42px] px-3 rounded-xl flex items-center gap-2.5 text-left text-xs font-semibold text-slate-800 dark:text-[#E2E8F0] hover:bg-slate-100 dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
                  >
                    <LogOut className="w-4 h-4 text-slate-500 dark:text-[#94A3B8] shrink-0" strokeWidth={2} />
                    <span>Sohbeti Bitir</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="chat-menu-report-btn"
                    onClick={handleOpenReportModal}
                    className="w-full min-h-[42px] px-3 rounded-xl flex items-center gap-2.5 text-left text-xs font-semibold text-slate-900 dark:text-[#F8FAFC] hover:bg-slate-100 dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
                  >
                    <Flag className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF] shrink-0" strokeWidth={2} />
                    <span>Şikayet Et</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="chat-menu-block-btn"
                    onClick={handleOpenBlockModal}
                    className="w-full min-h-[42px] px-3 rounded-xl flex items-center gap-2.5 text-left text-xs font-semibold text-red-600 dark:text-[#F87171] hover:bg-red-50 dark:hover:bg-[#EF4444]/15 transition-colors cursor-pointer"
                  >
                    <Ban className="w-4 h-4 text-red-600 dark:text-[#EF4444] shrink-0" strokeWidth={2} />
                    <span>Engelle</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Server-Enforced Waiting / Extension / 5-Min Warning Banners */}
        <div className="relative z-20 px-3.5 space-y-2 shrink-0">
          {timerState.phase === 'waiting_for_partner' && (
            <div
              role="status"
              data-testid="chat-timer-waiting-banner"
              className="mt-2.5 mx-auto w-fit max-w-full rounded-full bg-white/90 dark:bg-[#121829]/90 backdrop-blur-md border border-cyan-200 dark:border-[#00E5FF]/30 px-3.5 py-1.5 flex items-center gap-2 text-[11.5px] font-semibold text-slate-700 dark:text-[#E2E8F0]"
            >
              <Clock className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF] shrink-0" strokeWidth={2.2} />
              <span>Karşı taraf katılınca 30 dk başlayacak</span>
            </div>
          )}

          {timerState.extensionState === 'partner_requested' && (
            <div
              role="status"
              data-testid="chat-extension-partner-banner"
              className="mt-2.5 rounded-2xl bg-cyan-50/95 dark:bg-[#0F2438]/90 backdrop-blur-md border border-cyan-300 dark:border-[#00E5FF]/45 px-3 py-2.5 flex items-center justify-between gap-2.5 animate-toast-enter"
            >
              <p className="text-[11.5px] font-semibold text-slate-900 dark:text-[#F8FAFC] leading-snug">
                Karşı taraf sohbeti +30 dk uzatmak istiyor
              </p>
              <button
                type="button"
                disabled={requestingExtension}
                data-testid="chat-extension-approve-btn"
                onClick={() => void handleTriggerExtension()}
                className="min-h-[34px] px-3 rounded-xl border-0 bg-neon-gradient bg-no-repeat bg-origin-border bg-clip-border overflow-hidden text-white text-[11.5px] font-bold whitespace-nowrap cursor-pointer shrink-0 disabled:opacity-60"
              >
                {requestingExtension ? 'Onaylanıyor...' : 'Onayla (+30 dk)'}
              </button>
            </div>
          )}

          {timerState.extensionState === 'waiting_for_partner' && (
            <div
              role="status"
              data-testid="chat-extension-waiting-pill"
              className="mt-2.5 mx-auto w-fit rounded-full bg-white/90 dark:bg-[#121829]/90 backdrop-blur-md border border-violet-200 dark:border-[#8B5CF6]/40 px-3.5 py-1.5 text-[11px] font-semibold text-violet-700 dark:text-[#C4B5FD]"
            >
              Karşı tarafın onayı bekleniyor...
            </div>
          )}

          {timerState.extensionState === 'can_request' && (
            <div className="mt-2 flex items-center justify-between gap-2 rounded-2xl bg-amber-50/95 dark:bg-[#1C1628]/90 backdrop-blur-md border border-amber-300 dark:border-[#F59E0B]/40 px-3 py-2">
              <span className="text-[11.5px] font-medium text-amber-900 dark:text-[#FEF3C7] leading-snug">
                Süre azalıyor, istersen uzatma isteği gönderebilirsin.
              </span>
              <button
                type="button"
                disabled={requestingExtension}
                data-testid="chat-extension-request-btn"
                onClick={() => void handleTriggerExtension()}
                className="min-h-[32px] px-3 rounded-xl border-0 bg-neon-gradient bg-no-repeat bg-origin-border bg-clip-border overflow-hidden text-white text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer shrink-0 disabled:opacity-60"
              >
                <Plus className="w-3.5 h-3.5" strokeWidth={2.5} />
                <span>{requestingExtension ? 'Gönderiliyor...' : '+30 dk Uzat'}</span>
              </button>
            </div>
          )}

          {showFiveMinBanner && timerState.extensionState === 'hidden' && (
            <div
              role="status"
              data-testid="chat-last-5min-banner"
              className="mt-2 rounded-2xl bg-amber-50/95 dark:bg-[#F59E0B]/14 backdrop-blur-md border border-amber-200 dark:border-[#F59E0B]/40 px-3 py-2 flex items-start gap-2.5 animate-toast-enter"
            >
              <Clock className="w-3.5 h-3.5 text-amber-600 dark:text-[#FBBF24] shrink-0 mt-0.5" strokeWidth={2.2} />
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
                className="w-6 h-6 rounded-lg hover:bg-amber-100 dark:hover:bg-white/10 text-amber-700 dark:text-[#FDE68A] flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" strokeWidth={2.2} />
              </button>
            </div>
          )}
        </div>

        {/* Scrollable Message Canvas */}
        <div className="relative z-10 flex-1 min-h-0 flex flex-col">
          <div
            ref={scrollRef}
            onScroll={handleScrollCanvas}
            className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3.5 py-3"
          >
            {/* Dismissible Top Legal Safety Reminder Card */}
            {!safetyCardDismissed && (
              <div
                data-testid="chat-top-safety-card"
                className="mb-3 rounded-2xl bg-white/90 dark:bg-[#121829]/85 backdrop-blur-md border border-cyan-200 dark:border-[#00E5FF]/25 p-3 flex items-start gap-2.5 text-left"
              >
                <div className="w-7 h-7 rounded-xl bg-cyan-50 dark:bg-[#00E5FF]/14 border border-cyan-200 dark:border-[#00E5FF]/30 flex items-center justify-center shrink-0 mt-0.5">
                  <ShieldCheck className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2.1} />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-bold text-slate-900 dark:text-[#F8FAFC]">Güvenlik Hatırlatması</p>
                  <p className="text-[11px] text-slate-600 dark:text-[#CBD5E1] mt-0.5 leading-relaxed">
                    Kişisel bilgilerini (T.C., açık adres, telefon, IBAN) paylaşma. Buluşmalar için
                    daima halka açık mekanları seç. Şüpheli durumda sağ üstteki menüden anında
                    şikayet edip engelleyebilirsin.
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
                className="mb-3 rounded-2xl bg-amber-50 dark:bg-[#F59E0B]/12 border border-amber-200 dark:border-[#F59E0B]/40 p-3 flex items-start gap-2.5"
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
                    Şikayet Et veya Engelle
                  </button>
                </div>
              </div>
            )}

            {/* Smart Grouped Messages */}
            <div className="pb-2">
              {groupedMessages.map((item) => (
                <ChatMessageBubble
                  key={item.message.id}
                  item={item}
                  isMine={item.message.senderId === currentUserId}
                  onOpenImage={handleOpenLightbox}
                  onOpenReport={handleOpenReportModal}
                />
              ))}
            </div>

            {isPartnerTyping && !isChatLocked && (
              <div className="flex justify-start mt-2" data-testid="chat-typing-bubble">
                <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-2xl rounded-bl-sm bg-white dark:bg-[#121829]/85 border border-slate-200 dark:border-white/10 shadow-none">
                  <span className="inline-flex items-center gap-1" aria-hidden="true">
                    <span className="w-1.5 h-1.5 rounded-full bg-cyan-500 dark:bg-[#00E5FF] animate-bounce [animation-delay:-0.2s]" />
                    <span className="w-1.5 h-1.5 rounded-full bg-violet-500 dark:bg-[#A78BFA] animate-bounce [animation-delay:-0.1s]" />
                    <span className="w-1.5 h-1.5 rounded-full bg-pink-500 dark:bg-[#EC4899] animate-bounce" />
                  </span>
                  <span className="text-xs font-medium text-slate-600 dark:text-[#CBD5E1]">
                    Yazıyor...
                  </span>
                </div>
              </div>
            )}

            {isPeerSuspended && (
              <div
                role="alert"
                className="mt-3 rounded-2xl bg-red-50 dark:bg-[#EF4444]/10 border border-red-200 dark:border-[#EF4444]/35 p-4 flex items-start gap-3"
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

          {/* Floating Scroll-Down Button when scrolled up */}
          {!isNearBottom && (
            <button
              type="button"
              data-testid="chat-scroll-bottom-btn"
              onClick={() => scrollToBottom(true)}
              aria-label="En son mesaja in"
              className="absolute right-3.5 bottom-3 z-30 w-9 h-9 rounded-full bg-white/95 dark:bg-[#121829]/95 border border-slate-200 dark:border-white/15 text-slate-700 dark:text-[#00E5FF] flex items-center justify-center cursor-pointer transition-transform active:scale-95"
            >
              <ChevronDown className="w-5 h-5" strokeWidth={2.3} />
            </button>
          )}
        </div>

        {/* One-Handed Floating Pill Composer OR Locked Expiry Banner */}
        <footer
          data-testid="active-chat-footer"
          className={`relative z-30 px-3 pt-2 bg-gradient-to-t from-[#F5F7FA] via-[#F5F7FA]/95 to-transparent dark:from-[#090D16] dark:via-[#090D16]/95 dark:to-transparent shrink-0 space-y-2 ${
            chatViewport.isKeyboardOpen
              ? 'pb-0'
              : 'pb-[max(10px,env(safe-area-inset-bottom))]'
          }`}
        >
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            data-testid="chat-camera-input"
            className="hidden"
            onChange={(e) => void handleSelectPhotoFile(e)}
          />
          <input
            ref={galleryInputRef}
            type="file"
            accept="image/*"
            data-testid="chat-gallery-input"
            className="hidden"
            onChange={(e) => void handleSelectPhotoFile(e)}
          />

          {isChatExpired ? (
            <div
              role="status"
              data-testid="chat-expired-locked-banner"
              className="rounded-2xl bg-white/95 dark:bg-[#121829]/95 border border-slate-200 dark:border-white/12 px-4 py-3 flex items-center justify-center gap-2 text-xs font-semibold text-slate-600 dark:text-[#CBD5E1]"
            >
              <Lock className="w-4 h-4 text-red-500 dark:text-[#FCA5A5] shrink-0" strokeWidth={2.1} />
              <span>30 dakikalık sohbet süresi doldu</span>
            </div>
          ) : (
            <>
              {moderationError && (
                <p
                  role="alert"
                  data-testid="chat-moderation-error"
                  className="text-[11px] font-medium text-red-700 dark:text-[#FCA5A5] bg-red-50 dark:bg-[#EF4444]/12 border border-red-200 dark:border-[#EF4444]/35 rounded-xl px-3 py-1.5"
                >
                  {moderationError}
                </p>
              )}

              {photoError && (
                <div
                  role="alert"
                  data-testid="chat-photo-error"
                  className="text-[11px] font-medium text-red-700 dark:text-[#FCA5A5] bg-red-50 dark:bg-[#EF4444]/12 border border-red-200 dark:border-[#EF4444]/35 rounded-xl px-3 py-1.5 flex items-center justify-between gap-2"
                >
                  <span>{photoError}</span>
                  <button
                    type="button"
                    onClick={() => setPhotoError(null)}
                    aria-label="Hata mesajını kapat"
                    className="text-red-500 hover:text-red-700 dark:text-[#FCA5A5] dark:hover:text-white cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" strokeWidth={2.2} />
                  </button>
                </div>
              )}

              {compressingPhoto && !pendingPhoto && (
                <div
                  data-testid="chat-photo-compressing"
                  className="rounded-2xl bg-white dark:bg-[#121829] border border-slate-200 dark:border-white/10 px-3 py-2 flex items-center gap-2.5 text-xs text-slate-600 dark:text-[#CBD5E1]"
                >
                  <Loader2 className="w-4 h-4 animate-spin text-cyan-600 dark:text-[#00E5FF] shrink-0" />
                  <span>Fotoğraf hazırlanıyor...</span>
                </div>
              )}

              {pendingPhoto && (
                <div
                  data-testid="chat-photo-preview"
                  className="rounded-2xl bg-white dark:bg-[#121829] border border-slate-200 dark:border-white/10 p-2 flex items-center gap-3 shadow-none animate-toast-enter"
                >
                  <div className="relative w-14 h-14 rounded-xl overflow-hidden border border-slate-200 dark:border-white/10 bg-slate-200 dark:bg-[#070913] shrink-0">
                    <img
                      src={pendingPhoto.previewUrl}
                      alt="Gönderilecek fotoğraf önizlemesi"
                      className="w-full h-full object-cover"
                    />
                    {uploadingPhoto && (
                      <div className="absolute inset-0 bg-black/55 flex items-center justify-center">
                        <Loader2 className="w-4 h-4 animate-spin text-white" />
                      </div>
                    )}
                  </div>

                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-semibold text-slate-900 dark:text-[#F8FAFC] truncate">
                      {uploadingPhoto ? 'Fotoğraf yükleniyor...' : 'Fotoğraf gönderilmeye hazır'}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-[#94A3B8] truncate tabular-nums">
                      {Math.max(1, Math.round(pendingPhoto.sizeBytes / 1024))} KB · İstersen açıklama
                      yazabilirsin
                    </p>
                  </div>

                  <button
                    type="button"
                    data-testid="chat-photo-preview-cancel"
                    disabled={uploadingPhoto}
                    onClick={() => {
                      clearPendingPhoto();
                      setPhotoError(null);
                    }}
                    aria-label="Fotoğrafı iptal et"
                    className="w-8 h-8 rounded-full bg-slate-200/80 hover:bg-slate-300/80 dark:bg-white/[0.08] dark:hover:bg-white/15 text-slate-600 dark:text-[#CBD5E1] flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40 shrink-0"
                  >
                    <X className="w-4 h-4" strokeWidth={2.2} />
                  </button>
                </div>
              )}

              {/* Floating Pill Composer */}
              <form
                onSubmit={(e) => void handleSubmit(e)}
                className={`flex items-end gap-1.5 rounded-[26px] bg-white dark:bg-[#121829]/95 border border-slate-200 dark:border-white/12 p-1.5 ${
                  chatViewport.isKeyboardOpen ? 'mb-1.5' : ''
                }`}
              >
                {/* Attachment Trigger + Camera / Gallery Popover */}
                <div ref={attachMenuContainerRef} className="relative shrink-0">
                  {attachMenuOpen && !isChatLocked && (
                    <div
                      role="menu"
                      data-testid="chat-attach-menu"
                      className="absolute left-0 bottom-[52px] w-48 rounded-2xl bg-white dark:bg-[#11162B] border border-slate-200 dark:border-white/12 p-1.5 z-50 shadow-none animate-toast-enter"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        data-testid="chat-attach-camera-btn"
                        onClick={() => {
                          setAttachMenuOpen(false);
                          cameraInputRef.current?.click();
                        }}
                        className="w-full min-h-[42px] px-3 rounded-xl flex items-center gap-2.5 text-left text-xs font-semibold text-slate-900 dark:text-[#F8FAFC] hover:bg-slate-100 dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
                      >
                        <Camera
                          className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF] shrink-0"
                          strokeWidth={2.1}
                        />
                        <span>Fotoğraf Çek</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        data-testid="chat-attach-gallery-btn"
                        onClick={() => {
                          setAttachMenuOpen(false);
                          galleryInputRef.current?.click();
                        }}
                        className="w-full min-h-[42px] px-3 rounded-xl flex items-center gap-2.5 text-left text-xs font-semibold text-slate-900 dark:text-[#F8FAFC] hover:bg-slate-100 dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
                      >
                        <ImageIcon
                          className="w-4 h-4 text-violet-600 dark:text-[#A78BFA] shrink-0"
                          strokeWidth={2.1}
                        />
                        <span>Galeriden Seç</span>
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    data-testid="chat-attach-btn"
                    disabled={isChatLocked || uploadingPhoto || compressingPhoto}
                    onClick={() => setAttachMenuOpen((prev) => !prev)}
                    aria-label="Fotoğraf ekle"
                    aria-haspopup="menu"
                    aria-expanded={attachMenuOpen}
                    className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors shrink-0 ${
                      isChatLocked || uploadingPhoto || compressingPhoto
                        ? 'text-slate-400 dark:text-[#94A3B8]/40 cursor-not-allowed'
                        : attachMenuOpen
                          ? 'bg-cyan-50 dark:bg-[#00E5FF]/15 text-cyan-700 dark:text-[#00E5FF] cursor-pointer'
                          : 'hover:bg-slate-100 dark:hover:bg-white/[0.08] text-slate-500 dark:text-[#94A3B8] hover:text-slate-900 dark:hover:text-white cursor-pointer'
                    }`}
                  >
                    <Camera className="w-[19px] h-[19px]" strokeWidth={2.1} />
                  </button>
                </div>

                {/* Auto-growing Textarea (1 to 4 lines, 16px prevents iOS Safari auto-zoom) */}
                <textarea
                  ref={textareaRef}
                  rows={1}
                  enterKeyHint="send"
                  data-testid="chat-message-input"
                  value={draft}
                  onKeyDown={handleTextareaKeyDown}
                  onFocus={() => {
                    syncVisualViewport();
                    window.requestAnimationFrame(() => scrollToBottom(false));
                  }}
                  onChange={(e) => {
                    const nextVal = e.target.value.slice(0, 500);
                    setDraft(nextVal);
                    if (moderationError) setModerationError(null);
                    if (nextVal.trim().length > 0) {
                      onUserTyping?.(activeMatch.id);
                    } else {
                      onStopTyping?.(activeMatch.id);
                    }
                  }}
                  onBlur={() => onStopTyping?.(activeMatch.id)}
                  disabled={isChatLocked || uploadingPhoto}
                  placeholder={
                    isPeerSuspended
                      ? 'Sohbet kilitlendi'
                      : pendingPhoto
                        ? 'Açıklama ekle (isteğe bağlı)...'
                        : 'Mesaj yaz...'
                  }
                  aria-label={pendingPhoto ? 'Fotoğraf açıklaması ekle' : 'Mesaj yaz'}
                  className="flex-1 min-w-0 max-h-[104px] bg-transparent py-2 px-1.5 text-[16px] leading-snug text-slate-900 dark:text-[#F8FAFC] placeholder:text-slate-400 dark:placeholder:text-[#94A3B8]/60 focus:outline-none resize-none disabled:opacity-50"
                />

                {/* Glowing Neon Send Button */}
                <button
                  type="submit"
                  data-testid="chat-send-btn"
                  disabled={!canSend}
                  aria-label={pendingPhoto ? 'Fotoğraf gönder' : 'Mesaj gönder'}
                  className={`w-10 h-10 rounded-full flex items-center justify-center transition-all shrink-0 ${
                    canSend
                      ? 'border-0 bg-neon-gradient bg-no-repeat bg-origin-border bg-clip-border overflow-hidden hover:brightness-110 text-white cursor-pointer'
                      : 'bg-slate-100 dark:bg-white/[0.06] text-slate-400 dark:text-[#64748B] cursor-not-allowed'
                  }`}
                >
                  {uploadingPhoto ? (
                    <Loader2 className="w-4 h-4 animate-spin" strokeWidth={2.2} />
                  ) : (
                    <Send className="w-4 h-4 -ml-0.5" strokeWidth={2.3} />
                  )}
                </button>
              </form>
            </>
          )}
        </footer>

        {/* Full-Screen Photo Lightbox Modal */}
        {lightboxImageUrl && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Tam ekran fotoğraf görünümü"
            data-testid="chat-photo-lightbox"
            onClick={() => setLightboxImageUrl(null)}
            className="fixed inset-0 z-[120] bg-black/92 backdrop-blur-sm flex items-center justify-center p-4 animate-toast-enter"
          >
            <button
              type="button"
              data-testid="chat-lightbox-close"
              onClick={(e) => {
                e.stopPropagation();
                setLightboxImageUrl(null);
              }}
              aria-label="Fotoğraf görünümünü kapat"
              className="fixed top-[calc(env(safe-area-inset-top)+14px)] right-4 z-[125] w-10 h-10 rounded-full bg-white/14 hover:bg-white/24 border border-white/20 text-white flex items-center justify-center transition-colors cursor-pointer shadow-none"
            >
              <X className="w-5 h-5" strokeWidth={2.3} />
            </button>
            <img
              src={lightboxImageUrl}
              alt="Tam ekran sohbet fotoğrafı"
              onClick={(e) => e.stopPropagation()}
              className="max-w-full max-h-[86dvh] w-auto h-auto object-contain rounded-2xl border border-white/10 shadow-none"
            />
          </div>
        )}

        {/* End Chat Confirmation Modal */}
        {endChatModalOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="chat-end-modal-title"
            data-testid="chat-end-modal"
            className="absolute inset-0 z-[95] bg-slate-900/45 dark:bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-3"
          >
            <div className="w-full max-w-[392px] rounded-3xl bg-white dark:bg-[#0D101D] border border-slate-200 dark:border-white/12 overflow-hidden animate-toast-enter">
              <div className="px-4 py-3.5 border-b border-slate-200/80 dark:border-white/[0.08] flex items-center justify-between gap-2">
                <h2
                  id="chat-end-modal-title"
                  className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC]"
                >
                  Sohbeti Bitir
                </h2>
                <button
                  type="button"
                  onClick={() => setEndChatModalOpen(false)}
                  aria-label="Kapat"
                  className="w-8 h-8 rounded-full bg-slate-100 dark:bg-white/[0.06] text-slate-500 dark:text-[#94A3B8] flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-4 space-y-4">
                <p className="text-xs text-slate-600 dark:text-[#CBD5E1] leading-relaxed">
                  <strong className="text-slate-900 dark:text-[#F8FAFC]">{activeDisplayName}</strong> ile olan
                  sohbetini şimdi sonlandırmak istediğine emin misin?
                </p>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setEndChatModalOpen(false)}
                    className="min-h-[44px] rounded-2xl bg-slate-100 dark:bg-white/[0.07] border border-slate-200 dark:border-white/10 text-xs font-semibold text-slate-700 dark:text-[#F8FAFC] cursor-pointer"
                  >
                    İptal
                  </button>
                  <button
                    type="button"
                    data-testid="chat-end-confirm-btn"
                    disabled={submittingEndChat}
                    onClick={() => void handleConfirmEndChat()}
                    className="min-h-[44px] rounded-2xl bg-[#EF4444] hover:bg-[#DC2626] text-xs font-bold text-white cursor-pointer disabled:opacity-60"
                  >
                    {submittingEndChat ? 'Bitiriliyor...' : 'Sohbeti Bitir'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Report User Modal (`create_user_report`) */}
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
              className="w-full max-w-[392px] rounded-3xl bg-white dark:bg-[#0D101D] border border-slate-200/90 dark:border-white/12 overflow-hidden flex flex-col animate-toast-enter"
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
                    Şikayet Et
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
                  <strong className="text-slate-900 dark:text-[#F8FAFC]">{activeDisplayName}</strong> için
                  şikayet nedenini seç. Ekibimiz inceleyecektir.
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
                    Detaylar (İsteğe Bağlı)
                  </label>
                  <textarea
                    id="chat-report-note"
                    data-testid="chat-report-note-input"
                    rows={2}
                    maxLength={1000}
                    value={reportNote}
                    onChange={(e) => setReportNote(e.target.value)}
                    placeholder="İsteğe bağlı açıklama..."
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
                    className="min-h-[44px] rounded-2xl border-0 bg-neon-gradient bg-no-repeat bg-origin-border bg-clip-border overflow-hidden hover:brightness-110 text-xs font-bold text-white transition-all disabled:opacity-60 cursor-pointer"
                  >
                    {submittingReport ? 'Gönderiliyor...' : 'Şikayet Gönder'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        )}

        {/* Post-Report Follow-Up Prompt: "Bu kişiyi ayrıca engellemek ister misin?" */}
        {postReportBlockPromptOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="chat-post-report-block-title"
            data-testid="chat-post-report-block-modal"
            className="absolute inset-0 z-[96] bg-slate-900/45 dark:bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-3"
          >
            <div className="w-full max-w-[392px] rounded-3xl bg-white dark:bg-[#0D101D] border border-slate-200 dark:border-white/12 p-5 space-y-4 animate-toast-enter">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-red-50 dark:bg-[#EF4444]/15 border border-red-200 dark:border-[#EF4444]/35 flex items-center justify-center shrink-0">
                  <Ban className="w-5 h-5 text-red-600 dark:text-[#F87171]" strokeWidth={2.1} />
                </div>
                <h2
                  id="chat-post-report-block-title"
                  className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC] leading-snug"
                >
                  Bu kişiyi ayrıca engellemek ister misin?
                </h2>
              </div>
              <p className="text-xs text-slate-600 dark:text-[#CBD5E1] leading-relaxed">
                Engellediğinde bu sohbet hemen kapanır ve{' '}
                <strong className="text-slate-900 dark:text-[#F8FAFC]">{activeDisplayName}</strong> ile
                bir daha karşılaşmazsın.
              </p>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  data-testid="chat-post-report-no-btn"
                  onClick={() => setPostReportBlockPromptOpen(false)}
                  className="min-h-[44px] rounded-2xl bg-slate-100 dark:bg-white/[0.07] border border-slate-200 dark:border-white/10 text-xs font-semibold text-slate-700 dark:text-[#F8FAFC] cursor-pointer"
                >
                  Hayır
                </button>
                <button
                  type="button"
                  data-testid="chat-post-report-block-btn"
                  disabled={submittingBlock}
                  onClick={() => void handleConfirmBlock()}
                  className="min-h-[44px] rounded-2xl bg-[#EF4444] hover:bg-[#DC2626] text-xs font-bold text-white cursor-pointer disabled:opacity-60"
                >
                  {submittingBlock ? 'Engelleniyor...' : 'Engelle'}
                </button>
              </div>
            </div>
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
            <div className="w-full max-w-[392px] rounded-3xl bg-white dark:bg-[#0D101D] border border-red-200 dark:border-[#EF4444]/30 overflow-hidden animate-toast-enter">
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
                  <strong className="text-slate-900 dark:text-[#F8FAFC]">{activeDisplayName}</strong> adlı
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
                    className="min-h-[44px] rounded-2xl bg-[#EF4444] hover:bg-[#DC2626] text-xs font-bold text-white transition-colors disabled:opacity-60 cursor-pointer"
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
            <div className="w-full max-w-[380px] rounded-3xl bg-white dark:bg-[#0D101D] border border-slate-200/90 dark:border-white/12 p-5 space-y-4 animate-toast-enter">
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
                  Şüpheli durumda sağ üstteki menüden anında şikayet edebilirsin.
                </p>
              </div>

              <div className="space-y-2.5">
                <button
                  type="button"
                  data-testid="chat-safety-ack-btn"
                  onClick={handleAcknowledgeSafety}
                  className="w-full min-h-[48px] rounded-2xl border-0 bg-neon-gradient bg-no-repeat bg-origin-border bg-clip-border overflow-hidden hover:brightness-110 shadow-none text-white font-bold text-sm cursor-pointer"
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

  // ============================================================================
  // CHATS LIST ("Sohbetler")
  // ============================================================================
  return (
    <div className="relative flex flex-col flex-1 min-h-0 bg-[#F5F7FA] dark:bg-[#0b0d17] overflow-hidden">
      <header
        data-testid="chats-list-header"
        className="ios-safe-top-header pt-[calc(env(safe-area-inset-top)+12px)] pb-3 px-4 border-b border-slate-200 dark:border-white/10 bg-white dark:bg-[#0b0d17] shadow-none flex items-center justify-between gap-3 shrink-0"
      >
        <h1 className="text-[20px] font-bold tracking-tight text-slate-900 dark:text-[#F8FAFC]">Sohbetler</h1>

        <button
          type="button"
          data-testid="chats-safety-shield-btn"
          onClick={() => setSafetyRemindersModalOpen(true)}
          aria-label="Güvenlik Hatırlatmaları"
          className="w-10 h-10 rounded-full bg-cyan-50 hover:bg-cyan-100 border border-cyan-200 text-cyan-600 dark:bg-[#101426] dark:border-[#00E5FF]/30 dark:hover:border-[#00E5FF]/55 dark:hover:bg-[#161C34] dark:text-[#00E5FF] shadow-none flex items-center justify-center transition-colors cursor-pointer shrink-0"
        >
          <ShieldCheck className="w-5 h-5" strokeWidth={2.1} />
        </button>
      </header>

      <main className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-3 space-y-2.5">
        {expiredPurgedMatchName && (
          <div
            role="status"
            className="rounded-2xl bg-white dark:bg-[#101426] border border-slate-200 dark:border-white/12 shadow-none p-3 flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-[#CBD5E1]"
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
            <div className="w-14 h-14 rounded-2xl bg-white dark:bg-[#101426] border border-slate-200 dark:border-white/12 shadow-none flex items-center justify-center mb-4">
              <MessageCircle className="w-6 h-6 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2} />
            </div>
            <h2 className="text-base font-bold text-slate-900 dark:text-[#F8FAFC]">Henüz aktif sohbet yok</h2>
            <p className="text-xs text-slate-500 dark:text-[#94A3B8] mt-1.5 max-w-[260px] leading-relaxed">
              Radar&apos;da karşılıklı onay verdiğin kişilerle 30 dakikalık anlık sohbetlerin burada
              görünür.
            </p>
            <button
              type="button"
              data-testid="chats-return-radar-btn"
              onClick={onGoToRadar}
              className="mt-5 min-h-[44px] px-5 rounded-2xl border-0 bg-neon-gradient bg-no-repeat bg-origin-border bg-clip-border overflow-hidden text-white text-xs font-bold shadow-none cursor-pointer"
            >
              Radara Dön
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            {matches.map((match) => {
              const isWaitingStart = match.timerStartedAt === null;
              const remainingMs = isWaitingStart
                ? 30 * 60 * 1000
                : Math.max(0, match.expiresAt - now);
              const urgentListTimer = !isWaitingStart && isWithinLastFiveMinutes(remainingMs);
              const lastMsg = match.messages[match.messages.length - 1];
              const peer = profiles.find((p) => p.id === match.profileId);
              const peerDisplayName = resolveMatchPeerDisplayName(match.displayName, peer);
              const suspended = peer?.status === 'suspended';
              const partnerOnline = isPartnerOnline({
                partnerId: match.profileId,
                onlineUserIds,
                isOnlineFlag: match.partnerIsOnline,
                lastSeenAt: match.partnerLastSeenAt,
                nowMs: now,
              });

              return (
                <button
                  key={match.id}
                  type="button"
                  data-testid={`chat-list-item-${match.id}`}
                  onClick={() => onSelectMatch(match.id)}
                  className="w-full rounded-2xl bg-white hover:bg-slate-50 dark:bg-[#101426] dark:hover:bg-[#151A30] border border-slate-200/80 dark:border-white/[0.08] p-3 flex items-center gap-3 text-left transition-colors cursor-pointer"
                >
                  <div className="relative shrink-0">
                    <div className="w-12 h-12 rounded-full overflow-hidden bg-slate-100 dark:bg-[#070913] border border-slate-200 dark:border-white/12">
                      <SafePortrait
                        src={match.avatarSrc}
                        alt={peerDisplayName}
                        initials={peerDisplayName.slice(0, 1)}
                        loading="lazy"
                      />
                    </div>
                    {partnerOnline && (
                      <span
                        data-testid={`chat-list-online-dot-${match.id}`}
                        aria-label="Çevrimiçi"
                        className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-[#101426]"
                      />
                    )}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        data-testid={`chat-list-peer-name-${match.id}`}
                        className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC] truncate"
                      >
                        {peerDisplayName}
                      </span>
                      <span
                        className={`text-[11px] font-semibold tabular-nums shrink-0 ${
                          isWaitingStart
                            ? 'text-slate-500 dark:text-[#94A3B8]'
                            : urgentListTimer
                              ? 'text-amber-600 dark:text-[#FBBF24]'
                              : 'text-cyan-600 dark:text-[#00E5FF]'
                        }`}
                      >
                        {isWaitingStart ? 'Hazır · 30:00' : formatChatCountdown(remainingMs)}
                      </span>
                    </div>
                    <p
                      data-testid={`chat-list-preview-${match.id}`}
                      className="text-xs text-slate-500 dark:text-[#94A3B8] truncate mt-0.5"
                    >
                      {suspended
                        ? 'Güvenlik incelemesi nedeniyle kilitli'
                        : lastMsg
                          ? formatChatListLastMessagePreview(lastMsg)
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
          <div className="w-full max-w-[398px] max-h-[86%] rounded-3xl bg-white dark:bg-[#0D101D] border border-slate-200/90 dark:border-white/12 flex flex-col overflow-hidden animate-toast-enter">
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

            <div className="px-4 pb-4 pt-2 border-t border-slate-200/75 dark:border-white/[0.06] shrink-0">
              <button
                type="button"
                data-testid="chats-safety-reminders-ok-btn"
                onClick={() => setSafetyRemindersModalOpen(false)}
                className="w-full min-h-[46px] rounded-2xl border-0 bg-neon-gradient bg-no-repeat bg-origin-border bg-clip-border overflow-hidden hover:brightness-110 shadow-none text-sm font-bold text-white transition-colors cursor-pointer"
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
