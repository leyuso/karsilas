import {
  Fragment,
  Suspense,
  lazy,
  memo,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type TouchEvent as ReactTouchEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { CHAT_SAFETY_ACK_STORAGE_KEY } from '../constants/storageKeys';
import {
  AlertTriangle,
  Ban,
  Check,
  ChevronDown,
  ChevronLeft,
  Clock,
  Copy,
  ExternalLink,
  Flag,
  Loader2,
  Lock,
  LogOut,
  MapPin,
  MessageCircle,
  MoreHorizontal,
  MoreVertical,
  Palette,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Reply,
  Send,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ChatMessage,
  ChatThemeKey,
  Gender,
  MatchThread,
  NearbyProfileRecord,
} from '../types/radar';
import { SCAM_SAFETY_WARNING_TEXT } from '../services/trustSafetyService';
import { checkProfanityOrAbuse } from '../services/complianceService';
import {
  CHAT_LAST_5_MIN_WARNING_TEXT,
  CHAT_REPORT_REASONS,
  CHAT_SAFETY_REMINDERS,
  type ChatReportReasonId,
  type SafetyReminderIconKey,
} from '../services/chatSafetyService';
import {
  formatChatListLastMessagePreview,
  sanitizeChatImageUrl,
} from '../services/chatPhotoService';
import {
  isPartnerOnline,
  resolveMessageReceiptStatus,
  type MessageReceiptStatus,
} from '../services/chatRealtimeService';
import {
  evaluateChatTimerState,
  formatChatUnreadBadgeCount,
  groupChatMessages,
  isChatScrollNearBottom,
  resolveChatListUnreadCount,
  resolveThreadAutoScrollAction,
  type GroupedMessageMeta,
} from '../services/chatV2Service';
import {
  computeChatViewportState,
  resolveMatchPeerDisplayName,
  type ChatViewportLayoutState,
} from '../utils/chatViewport';
import { UserAvatar } from './UserAvatar';
import { PhotoAuthorBadge } from './PhotoAuthorBadge';
import { SwipeableMessageRow } from './SwipeableMessageRow';
import { CircularChatTimer } from './CircularChatTimer';
import { CircularCountdownRing } from './CircularCountdownRing';
import {
  ChatMiniGamePinnedBanner,
  ChatMiniGamesHeaderButton,
  ChatMiniGamesSheet,
  useChatMiniGames,
} from './ChatMiniGames';
import { SectionErrorBoundary } from './SectionErrorBoundary';
import { copyTextToClipboard } from '../utils/inAppBrowser';
import { getCentralizedSession } from '../services/sessionGate';
import { supabase } from '../lib/supabase';
import {
  sendActiveChatScreenKeepalive,
  setActiveChatScreenRpc,
} from '../services/betaSupabaseService';
import { useSwipeBack } from '../hooks/useSwipeBack';
import { buildChatRouteUrl } from '../utils/acceptMeetupFlow';
import { computeJitteredIntervalMs } from '../utils/startupPerformance';
import {
  classifyLinkRisk,
  extractMessageLinkSegments,
  validateUserTextSafety,
  type LinkRiskAssessment,
} from '../utils/contentSafety';
import {
  CHAT_SAFETY_DETAIL_BULLETS,
  computeReceiverSafetyWarnings,
  evaluateOutgoingChatSafety,
  selectDeterministicSafetyTipForMatch,
  type ChatSafetyWarning,
} from '../utils/chatSafetyGuard';
import {
  filterVisibleMessagesForUser,
  getLatestVisibleMessage,
  isMatchChatBlocked,
  isMatchChatEnded,
  resolveChatInboxStatusMeta,
  resolveChatReadOnlyBanner,
  resolveMyClearedAtMs,
  type ChatInboxStatusMeta,
} from '../utils/matchChatLifecycle';
import type { InitialUserProfilePreview } from '../services/publicProfileCardService';
import { DEFAULT_CHAT_DISABLED_MESSAGE } from '../utils/appConfig';
import { sanitizeExternalHttpUrl } from '../utils/clientSecurityGuards';
import { getServerNowMs } from '../utils/serverClock';
import { PullToRefresh } from './PullToRefresh';

const UserProfileCardModal = lazy(() =>
  import('./UserProfileCardModal').then((m) => ({ default: m.UserProfileCardModal }))
);

const CHAT_WALLPAPER_DARK_SVG = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160' viewBox='0 0 160 160' fill='none'%3E%3Cg stroke='%2300E5FF' stroke-opacity='0.045' stroke-width='1.1' stroke-linecap='round' stroke-linejoin='round'%3E%3Ccircle cx='34' cy='34' r='11'/%3E%3Ccircle cx='34' cy='34' r='5'/%3E%3Cpath d='M118 24c-5.5 0-10 4.2-10 9.5 0 7.2 10 16.5 10 16.5s10-9.3 10-16.5c0-5.3-4.5-9.5-10-9.5z'/%3E%3Ccircle cx='118' cy='33.5' r='3'/%3E%3Cpath d='M26 112h16v9a6 6 0 0 1-6 6h-4a6 6 0 0 1-6-6v-9z'/%3E%3Cpath d='M42 114h3a3 3 0 0 1 0 6h-3'/%3E%3Cpath d='M104 114a10 10 0 0 1 10-10h10a10 10 0 0 1 0 20h-4l-6 5v-5a10 10 0 0 1-10-10z'/%3E%3C/g%3E%3C/svg%3E")`;

const CHAT_WALLPAPER_LIGHT_SVG = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160' viewBox='0 0 160 160' fill='none'%3E%3Cg stroke='%230F172A' stroke-opacity='0.04' stroke-width='1.1' stroke-linecap='round' stroke-linejoin='round'%3E%3Ccircle cx='34' cy='34' r='11'/%3E%3Ccircle cx='34' cy='34' r='5'/%3E%3Cpath d='M118 24c-5.5 0-10 4.2-10 9.5 0 7.2 10 16.5 10 16.5s10-9.3 10-16.5c0-5.3-4.5-9.5-10-9.5z'/%3E%3Ccircle cx='118' cy='33.5' r='3'/%3E%3Cpath d='M26 112h16v9a6 6 0 0 1-6 6h-4a6 6 0 0 1-6-6v-9z'/%3E%3Cpath d='M42 114h3a3 3 0 0 1 0 6h-3'/%3E%3Cpath d='M104 114a10 10 0 0 1 10-10h10a10 10 0 0 1 0 20h-4l-6 5v-5a10 10 0 0 1-10-10z'/%3E%3C/g%3E%3C/svg%3E")`;

interface ChatThemePreset {
  key: ChatThemeKey;
  label: string;
  swatchClass: string;
  canvasBgClass: string;
  footerFadeClass: string;
  mineBubbleClass: string;
  theirsBubbleClass: string;
  pinBannerAccentClass: string;
}

const CHAT_THEME_PRESETS: Record<ChatThemeKey, ChatThemePreset> = {
  default: {
    key: 'default',
    label: 'Varsayılan',
    swatchClass: 'from-[#0F3D4C] via-[#1A2B52] to-[#26235C]',
    canvasBgClass: 'bg-[#F5F7FA] dark:bg-[#090D16]',
    footerFadeClass:
      'from-[#F5F7FA] via-[#F5F7FA]/95 to-transparent dark:from-[#090D16] dark:via-[#090D16]/95 dark:to-transparent',
    mineBubbleClass:
      'bg-gradient-to-br from-[#0F3D4C] via-[#1A2B52] to-[#26235C] border border-cyan-400/25 text-white',
    theirsBubbleClass:
      'bg-white dark:bg-[#141B2D] border border-slate-200 dark:border-white/10 text-slate-900 dark:text-[#F1F5F9]',
    pinBannerAccentClass: 'text-cyan-600 dark:text-[#00E5FF]',
  },
  midnight: {
    key: 'midnight',
    label: 'Gece Yarısı',
    swatchClass: 'from-[#1E1B4B] via-[#312E81] to-[#4C1D95]',
    canvasBgClass: 'bg-[#EEF0FA] dark:bg-[#08091C]',
    footerFadeClass:
      'from-[#EEF0FA] via-[#EEF0FA]/95 to-transparent dark:from-[#08091C] dark:via-[#08091C]/95 dark:to-transparent',
    mineBubbleClass:
      'bg-gradient-to-br from-[#312E81] via-[#3B2F7E] to-[#5B21B6] border border-indigo-400/30 text-white',
    theirsBubbleClass:
      'bg-white/95 dark:bg-[#151733] border border-indigo-200/80 dark:border-indigo-400/18 text-slate-900 dark:text-[#EEF2FF]',
    pinBannerAccentClass: 'text-indigo-600 dark:text-indigo-300',
  },
  ocean: {
    key: 'ocean',
    label: 'Okyanus',
    swatchClass: 'from-[#0369A1] via-[#0284C7] to-[#0E7490]',
    canvasBgClass: 'bg-[#ECF7FB] dark:bg-[#06131D]',
    footerFadeClass:
      'from-[#ECF7FB] via-[#ECF7FB]/95 to-transparent dark:from-[#06131D] dark:via-[#06131D]/95 dark:to-transparent',
    mineBubbleClass:
      'bg-gradient-to-br from-[#0369A1] via-[#0284C7] to-[#0F766E] border border-sky-300/35 text-white',
    theirsBubbleClass:
      'bg-white/95 dark:bg-[#0D2130] border border-sky-200/80 dark:border-sky-400/20 text-slate-900 dark:text-[#E0F2FE]',
    pinBannerAccentClass: 'text-sky-600 dark:text-sky-300',
  },
  sunset: {
    key: 'sunset',
    label: 'Gün Batımı',
    swatchClass: 'from-[#EA580C] via-[#DB2777] to-[#9333EA]',
    canvasBgClass: 'bg-[#FDF4F0] dark:bg-[#170C14]',
    footerFadeClass:
      'from-[#FDF4F0] via-[#FDF4F0]/95 to-transparent dark:from-[#170C14] dark:via-[#170C14]/95 dark:to-transparent',
    mineBubbleClass:
      'bg-gradient-to-br from-[#C2410C] via-[#BE185D] to-[#7E22CE] border border-orange-300/30 text-white',
    theirsBubbleClass:
      'bg-white/95 dark:bg-[#261522] border border-orange-200/80 dark:border-pink-400/20 text-slate-900 dark:text-[#FFF1F2]',
    pinBannerAccentClass: 'text-orange-600 dark:text-amber-300',
  },
  forest: {
    key: 'forest',
    label: 'Orman',
    swatchClass: 'from-[#065F46] via-[#047857] to-[#0F766E]',
    canvasBgClass: 'bg-[#EDF7F2] dark:bg-[#071511]',
    footerFadeClass:
      'from-[#EDF7F2] via-[#EDF7F2]/95 to-transparent dark:from-[#071511] dark:via-[#071511]/95 dark:to-transparent',
    mineBubbleClass:
      'bg-gradient-to-br from-[#065F46] via-[#047857] to-[#115E59] border border-emerald-400/30 text-white',
    theirsBubbleClass:
      'bg-white/95 dark:bg-[#10241D] border border-emerald-200/80 dark:border-emerald-400/20 text-slate-900 dark:text-[#ECFDF5]',
    pinBannerAccentClass: 'text-emerald-600 dark:text-emerald-300',
  },
  rose: {
    key: 'rose',
    label: 'Gül',
    swatchClass: 'from-[#BE123C] via-[#DB2777] to-[#9D174D]',
    canvasBgClass: 'bg-[#FDF2F6] dark:bg-[#180B13]',
    footerFadeClass:
      'from-[#FDF2F6] via-[#FDF2F6]/95 to-transparent dark:from-[#180B13] dark:via-[#180B13]/95 dark:to-transparent',
    mineBubbleClass:
      'bg-gradient-to-br from-[#BE123C] via-[#E11D48] to-[#9D174D] border border-rose-300/30 text-white',
    theirsBubbleClass:
      'bg-white/95 dark:bg-[#281320] border border-rose-200/80 dark:border-rose-400/20 text-slate-900 dark:text-[#FFF1F2]',
    pinBannerAccentClass: 'text-rose-600 dark:text-rose-300',
  },
};

const CHAT_THEME_LIST: ChatThemePreset[] = [
  CHAT_THEME_PRESETS.default,
  CHAT_THEME_PRESETS.midnight,
  CHAT_THEME_PRESETS.ocean,
  CHAT_THEME_PRESETS.sunset,
  CHAT_THEME_PRESETS.forest,
  CHAT_THEME_PRESETS.rose,
];

const MAX_CHAT_MESSAGE_LENGTH = 2000;
const MAX_EDIT_MESSAGE_LENGTH = 2000;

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

export { CHAT_SAFETY_ACK_STORAGE_KEY };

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

function MessageTextWithSafeLinks({
  text,
  isMine,
  onOpenLinkWarning,
}: {
  text: string;
  isMine: boolean;
  onOpenLinkWarning: (href: string) => void;
}) {
  const segments = useMemo(() => extractMessageLinkSegments(text), [text]);
  return (
    <>
      {segments.map((segment, index) =>
        segment.type === 'link' && segment.href ? (
          <button
            key={`${index}-${segment.href}`}
            type="button"
            data-testid="chat-message-link-btn"
            onClick={(e) => {
              e.stopPropagation();
              if (segment.href) {
                onOpenLinkWarning(segment.href);
              }
            }}
            className={`inline underline underline-offset-2 break-all text-left font-medium cursor-pointer ${
              isMine
                ? 'text-cyan-200 hover:text-white'
                : 'text-cyan-700 hover:text-cyan-900 dark:text-[#00E5FF] dark:hover:text-cyan-200'
            }`}
          >
            {segment.text}
          </button>
        ) : (
          <span key={index}>{segment.text}</span>
        )
      )}
    </>
  );
}

const ChatMessageBubble = memo(function ChatMessageBubble({
  item,
  isMine,
  theme,
  canOpenActions,
  canSwipeReply,
  highlighted,
  quotedMessage,
  quotedAuthorLabel,
  authorAvatar,
  receiverSafetyWarning,
  onDismissSafetyWarning,
  onOpenActions,
  onReplyMessage,
  onJumpToMessage,
  onOpenLinkWarning,
}: {
  item: GroupedMessageMeta;
  isMine: boolean;
  theme: ChatThemePreset;
  canOpenActions: boolean;
  canSwipeReply: boolean;
  highlighted: boolean;
  quotedMessage?: ChatMessage | null;
  quotedAuthorLabel?: string;
  authorAvatar?: {
    src?: string | null;
    avatarId?: string | null;
    gender?: Gender | string | null;
    name?: string | null;
  };
  receiverSafetyWarning?: ChatSafetyWarning | null;
  onDismissSafetyWarning?: (messageId: string) => void;
  onOpenActions: (msg: ChatMessage) => void;
  onReplyMessage: (msg: ChatMessage) => void;
  onJumpToMessage: (messageId: string) => void;
  onOpenLinkWarning: (href: string) => void;
}) {
  const { message: msg, isFirstInGroup, isLastInGroup, isEmojiOnly } = item;
  const isDeleted = Boolean(msg.isDeleted);
  const isPending =
    isMine && !isDeleted && (msg.id.startsWith('temp_out_') || resolveMessageReceiptStatus(msg) === 'pending');
  const isPinned = Boolean(msg.isPinned) && !isDeleted;
  const isEdited = Boolean(msg.editedAt) && !isDeleted;
  const hasReplyQuote = Boolean(msg.replyToId) && !isDeleted;
  const safeImageUrl = !isDeleted ? sanitizeChatImageUrl(msg.imageUrl) : null;
  const hasImage = Boolean(safeImageUrl);
  const hasText = !isDeleted && Boolean(msg.text && msg.text.trim().length > 0);

  const spacingClass = isFirstInGroup ? 'mt-2' : 'mt-1';
  const tailClass = isLastInGroup
    ? isMine
      ? 'rounded-2xl rounded-br-sm'
      : 'rounded-2xl rounded-bl-sm'
    : 'rounded-2xl';

  const bubbleSurfaceClass = isDeleted
    ? isMine
      ? 'bg-slate-200/80 dark:bg-white/[0.06] border border-slate-300/70 dark:border-white/10 text-slate-500 dark:text-[#94A3B8]'
      : 'bg-white/75 dark:bg-[#141B2D]/70 border border-slate-200/80 dark:border-white/[0.08] text-slate-500 dark:text-[#94A3B8]'
    : isMine
      ? theme.mineBubbleClass
      : theme.theirsBubbleClass;

  const timeString = new Date(msg.createdAt).toLocaleTimeString('tr-TR', {
    hour: '2-digit',
    minute: '2-digit',
  });

  const isCompactTextBubble =
    hasText && !hasImage && !isEmojiOnly && !isEdited && !isPinned && !hasReplyQuote;

  const longPressTimerRef = useRef<number | null>(null);
  const cancelLongPress = useCallback(() => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  }, []);
  useEffect(() => cancelLongPress, [cancelLongPress]);
  const startLongPress = () => {
    if (!canOpenActions || isDeleted) return;
    cancelLongPress();
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = null;
      onOpenActions(msg);
    }, 450);
  };

  return (
    <div className={spacingClass}>
      <SwipeableMessageRow
        enabled={canSwipeReply && !isDeleted}
        messageId={msg.id}
        onTriggerReply={() => onReplyMessage(msg)}
        onSwipeLock={cancelLongPress}
      >
        {({ isSwiping, bubbleStyle }) => (
          <div
            className={`flex items-end gap-1 group ${isMine ? 'justify-end' : 'justify-start'}`}
          >
            {isMine && canOpenActions && !isDeleted && (
              <button
                type="button"
                data-testid={`chat-msg-actions-btn-${msg.id}`}
                onClick={() => onOpenActions(msg)}
                aria-label="Mesaj seçenekleri"
                className={`w-7 h-7 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 dark:text-[#94A3B8]/75 dark:hover:text-white dark:hover:bg-white/10 transition-all cursor-pointer shrink-0 mb-0.5 ${
                  isSwiping ? 'opacity-0 pointer-events-none' : ''
                }`}
              >
                <MoreHorizontal className="w-3.5 h-3.5" strokeWidth={2.2} />
              </button>
            )}

            <div
              data-testid={`chat-bubble-${msg.id}`}
              data-group-first={isFirstInGroup ? 'true' : 'false'}
              data-group-last={isLastInGroup ? 'true' : 'false'}
              data-deleted={isDeleted ? 'true' : 'false'}
              data-pending={isPending ? 'true' : 'false'}
              data-pinned={isPinned ? 'true' : 'false'}
              data-edited={isEdited ? 'true' : 'false'}
              style={bubbleStyle}
              onTouchStart={startLongPress}
              onTouchEnd={cancelLongPress}
              onTouchMove={cancelLongPress}
              onTouchCancel={cancelLongPress}
              onContextMenu={(e) => {
                if (!canOpenActions || isDeleted) return;
                e.preventDefault();
                onOpenActions(msg);
              }}
              className={`relative w-fit max-w-[78%] break-words [overflow-wrap:anywhere] shadow-none transition-[opacity,box-shadow] duration-150 ${tailClass} ${bubbleSurfaceClass} ${
                isEmojiOnly && !isDeleted ? 'px-2.5 py-1' : 'px-2.5 py-1.5'
              } ${isPending ? 'opacity-80' : 'opacity-100'} ${highlighted ? 'ring-2 ring-cyan-400 dark:ring-[#00E5FF]' : ''}`}
            >
          {isDeleted ? (
            <div className="flex items-end gap-2">
              <p
                data-testid={`chat-deleted-text-${msg.id}`}
                className="text-[12.5px] italic leading-snug select-none"
              >
                Bu mesaj silindi
              </p>
              <span className="inline-flex items-center gap-0.5 text-[10px] leading-none opacity-70 tabular-nums select-none shrink-0">
                <span>{timeString}</span>
              </span>
            </div>
          ) : isCompactTextBubble ? (
            <>
              <p className="text-[13.5px] leading-snug whitespace-pre-wrap break-words select-none">
                <MessageTextWithSafeLinks
                  text={msg.text ?? ''}
                  isMine={isMine}
                  onOpenLinkWarning={onOpenLinkWarning}
                />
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
              {isPinned && (
                <div
                  data-testid={`chat-pin-indicator-${msg.id}`}
                  className={`inline-flex items-center gap-1 text-[10px] font-semibold mb-0.5 ${
                    isMine ? 'text-white/85' : theme.pinBannerAccentClass
                  }`}
                >
                  <Pin className="w-2.5 h-2.5 shrink-0" strokeWidth={2.3} />
                  <span>Sabitlendi</span>
                </div>
              )}

              {hasReplyQuote && (
                <button
                  type="button"
                  data-testid={`chat-reply-quote-${msg.id}`}
                  onClick={() => {
                    if (quotedMessage) {
                      onJumpToMessage(quotedMessage.id);
                    }
                  }}
                  className={`w-full mb-1.5 rounded-xl px-2.5 py-1.5 text-left border-l-2 transition-colors ${
                    isMine
                      ? 'bg-white/12 hover:bg-white/18 border-cyan-300 text-white'
                      : 'bg-slate-100/90 hover:bg-slate-200/80 dark:bg-white/[0.06] dark:hover:bg-white/[0.1] border-cyan-500 dark:border-[#00E5FF] text-slate-800 dark:text-[#E2E8F0]'
                  } ${quotedMessage ? 'cursor-pointer' : 'cursor-default'}`}
                >
                  <p className="text-[10px] font-bold opacity-85 truncate">
                    {quotedAuthorLabel ?? 'Mesaj'}
                  </p>
                  <p
                    className={`text-[11px] truncate mt-0.5 ${
                      quotedMessage?.isDeleted ? 'italic opacity-75' : 'opacity-90'
                    }`}
                  >
                    {quotedMessage
                      ? quotedMessage.isDeleted
                        ? 'Bu mesaj silindi'
                        : quotedMessage.text || 'Mesaj'
                      : 'Alıntılanan mesaj'}
                  </p>
                </button>
              )}

              {hasImage && safeImageUrl && (
                <div
                  data-testid={`chat-shared-photo-${msg.id}`}
                  className="relative mb-1.5 rounded-xl overflow-hidden bg-slate-900/10 dark:bg-black/25 max-w-[240px]"
                >
                  <img
                    src={safeImageUrl}
                    alt="Paylaşılan fotoğraf"
                    loading="lazy"
                    decoding="async"
                    className="w-full max-h-[260px] object-cover block"
                  />
                  <PhotoAuthorBadge
                    src={authorAvatar?.src}
                    avatarId={authorAvatar?.avatarId}
                    gender={authorAvatar?.gender}
                    authorName={authorAvatar?.name}
                    size="sm"
                    positionClass="bottom-1.5 right-1.5"
                  />
                </div>
              )}

              {hasText && (
                <p
                  className={
                    isEmojiOnly
                      ? 'text-2xl leading-snug tracking-wide select-none'
                      : 'text-[13.5px] leading-snug whitespace-pre-wrap break-words select-none'
                  }
                >
                  <MessageTextWithSafeLinks
                    text={msg.text ?? ''}
                    isMine={isMine}
                    onOpenLinkWarning={onOpenLinkWarning}
                  />
                </p>
              )}

              <div
                className={`flex items-center justify-end gap-1 text-[10px] leading-none opacity-75 tabular-nums select-none mt-1 ${
                  isMine ? 'text-white' : 'text-slate-500 dark:text-[#94A3B8]'
                }`}
              >
                {isEdited && (
                  <span data-testid={`chat-edited-badge-${msg.id}`} className="italic opacity-90">
                    (düzenlendi)
                  </span>
                )}
                <span>{timeString}</span>
                {isMine && <MessageReceiptTicks status={resolveMessageReceiptStatus(msg)} />}
              </div>
            </>
          )}
        </div>

            {!isMine && canOpenActions && !isDeleted && (
              <button
                type="button"
                data-testid={`chat-msg-actions-btn-${msg.id}`}
                onClick={() => onOpenActions(msg)}
                aria-label="Mesaj seçenekleri"
                className={`w-7 h-7 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 dark:text-[#94A3B8]/75 dark:hover:text-white dark:hover:bg-white/10 transition-all cursor-pointer shrink-0 mb-0.5 ${
                  isSwiping ? 'opacity-0 pointer-events-none' : ''
                }`}
              >
                <MoreHorizontal className="w-3.5 h-3.5" strokeWidth={2.2} />
              </button>
            )}
          </div>
        )}
      </SwipeableMessageRow>

      {!isMine && !isDeleted && receiverSafetyWarning && (
        <div
          role="alert"
          data-testid={`chat-receiver-safety-warning-${msg.id}`}
          data-safety-category={receiverSafetyWarning.category}
          data-safety-severity={receiverSafetyWarning.severity}
          className={`mt-1.5 max-w-[92%] rounded-2xl border px-3 py-2.5 flex items-start gap-2.5 animate-toast-enter ${
            receiverSafetyWarning.severity === 'high'
              ? 'bg-red-50/95 dark:bg-[#EF4444]/14 border-red-200 dark:border-[#EF4444]/45'
              : 'bg-amber-50/95 dark:bg-[#F59E0B]/14 border-amber-200 dark:border-[#F59E0B]/45'
          }`}
        >
          {receiverSafetyWarning.severity === 'high' ? (
            <ShieldAlert
              className="w-4 h-4 text-red-600 dark:text-[#FCA5A5] shrink-0 mt-0.5"
              strokeWidth={2.2}
              aria-hidden="true"
            />
          ) : (
            <AlertTriangle
              className="w-4 h-4 text-amber-600 dark:text-[#F59E0B] shrink-0 mt-0.5"
              strokeWidth={2.2}
              aria-hidden="true"
            />
          )}
          <div className="flex-1 min-w-0">
            <p
              className={`text-[11.5px] font-semibold leading-snug ${
                receiverSafetyWarning.severity === 'high'
                  ? 'text-red-900 dark:text-[#FECACA]'
                  : 'text-amber-900 dark:text-[#FDE68A]'
              }`}
            >
              {receiverSafetyWarning.receiverMessage}
            </p>
          </div>
          <button
            type="button"
            data-testid={`chat-receiver-safety-dismiss-${msg.id}`}
            onClick={() => onDismissSafetyWarning?.(msg.id)}
            aria-label="Güvenlik uyarısını kapat"
            className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
              receiverSafetyWarning.severity === 'high'
                ? 'text-red-500 hover:bg-red-100 dark:text-[#FCA5A5]/80 dark:hover:bg-white/10'
                : 'text-amber-600 hover:bg-amber-100 dark:text-[#FDE68A]/80 dark:hover:bg-white/10'
            }`}
          >
            <X className="w-3.5 h-3.5" strokeWidth={2.2} />
          </button>
        </div>
      )}

      {!isDeleted && !receiverSafetyWarning && msg.scamWarningTriggered && (
        <div
          role="alert"
          data-testid="chat-scam-warning-card"
          className="mt-1.5 rounded-2xl bg-amber-50 dark:bg-[#F59E0B]/14 border border-amber-200 dark:border-[#F59E0B]/45 px-3 py-2.5 flex items-start gap-2.5 animate-toast-enter"
        >
          <AlertTriangle
            className="w-4 h-4 text-amber-600 dark:text-[#F59E0B] shrink-0 mt-0.5"
            strokeWidth={2.2}
          />
          <div className="flex-1 min-w-0">
            <p className="text-[11.5px] font-semibold text-amber-900 dark:text-[#FDE68A] leading-snug">
              {SCAM_SAFETY_WARNING_TEXT}
            </p>
          </div>
        </div>
      )}
    </div>
  );
});

interface ChatAuthorAvatarMeta {
  src?: string | null;
  avatarId?: string | null;
  gender?: Gender | string | null;
  name?: string | null;
}

interface ChatMessageListProps {
  groupedMessages: GroupedMessageMeta[];
  visibleMessages: ChatMessage[];
  currentUserId: string;
  activeDisplayName: string;
  activeThemePreset: ChatThemePreset;
  isChatLocked: boolean;
  hasBlockingModalOpen: boolean;
  highlightedMessageId: string | null;
  mineAuthorAvatar: ChatAuthorAvatarMeta;
  peerAuthorAvatar: ChatAuthorAvatarMeta;
  receiverSafetyWarnings: Record<string, ChatSafetyWarning>;
  dismissedReceiverWarnings: Record<string, boolean>;
  onDismissSafetyWarning: (messageId: string) => void;
  onOpenActions: (msg: ChatMessage) => void;
  onReplyMessage: (msg: ChatMessage) => void;
  onJumpToMessage: (messageId: string) => void;
  onOpenLinkWarning: (href: string) => void;
}

const ChatMessageList = memo(function ChatMessageList({
  groupedMessages,
  visibleMessages,
  currentUserId,
  activeDisplayName,
  activeThemePreset,
  isChatLocked,
  hasBlockingModalOpen,
  highlightedMessageId,
  mineAuthorAvatar,
  peerAuthorAvatar,
  receiverSafetyWarnings,
  dismissedReceiverWarnings,
  onDismissSafetyWarning,
  onOpenActions,
  onReplyMessage,
  onJumpToMessage,
  onOpenLinkWarning,
}: ChatMessageListProps) {
  const messagesById = useMemo(() => {
    const map = new Map<string, ChatMessage>();
    for (const m of visibleMessages) {
      map.set(m.id, m);
    }
    return map;
  }, [visibleMessages]);

  return (
    <div className="pb-2">
      {groupedMessages.map((item) => {
        const isMine = item.message.senderId === currentUserId;
        const canOpenActions =
          !isChatLocked &&
          !item.message.isDeleted &&
          !item.message.id.startsWith('temp_out_');
        const quotedMsg = item.message.replyToId
          ? (messagesById.get(item.message.replyToId) ?? null)
          : null;
        const quotedAuthorLabel = quotedMsg
          ? quotedMsg.senderId === currentUserId
            ? 'Sen'
            : activeDisplayName
          : undefined;
        const rawReceiverWarning = !isMine
          ? (receiverSafetyWarnings[item.message.id] ?? null)
          : null;
        const receiverSafetyWarning =
          rawReceiverWarning && !dismissedReceiverWarnings[item.message.id]
            ? rawReceiverWarning
            : null;
        return (
          <ChatMessageBubble
            key={item.message.id}
            item={item}
            isMine={isMine}
            theme={activeThemePreset}
            canOpenActions={canOpenActions}
            canSwipeReply={canOpenActions && !hasBlockingModalOpen}
            highlighted={highlightedMessageId === item.message.id}
            quotedMessage={quotedMsg}
            quotedAuthorLabel={quotedAuthorLabel}
            authorAvatar={isMine ? mineAuthorAvatar : peerAuthorAvatar}
            receiverSafetyWarning={receiverSafetyWarning}
            onDismissSafetyWarning={onDismissSafetyWarning}
            onOpenActions={onOpenActions}
            onReplyMessage={onReplyMessage}
            onJumpToMessage={onJumpToMessage}
            onOpenLinkWarning={onOpenLinkWarning}
          />
        );
      })}
    </div>
  );
});

interface SwipeableChatListItemProps {
  match: MatchThread;
  peerDisplayName: string;
  unreadCount: number;
  nowMs: number;
  suspended: boolean;
  statusMeta?: ChatInboxStatusMeta | null;
  clearedForMe?: boolean;
  partnerOnline: boolean;
  isSelected?: boolean;
  lastMsg?: ChatMessage;
  onSelectMatch: (matchId: string) => void;
  onInspectProfile?: (match: MatchThread, peerDisplayName: string, partnerOnline: boolean) => void;
  onRequestDelete: (match: MatchThread) => void;
}

const SWIPE_DELETE_REVEAL_PX = 88;

const SwipeableChatListItem = memo(function SwipeableChatListItem({
  match,
  peerDisplayName,
  unreadCount,
  nowMs,
  suspended,
  statusMeta,
  clearedForMe,
  partnerOnline,
  isSelected = false,
  lastMsg,
  onSelectMatch,
  onInspectProfile,
  onRequestDelete,
}: SwipeableChatListItemProps) {
  const [offsetX, setOffsetX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const touchStartRef = useRef<{ x: number; y: number; baseOffset: number } | null>(null);
  const swipedRef = useRef(false);

  const handleTouchStart = (e: ReactTouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    swipedRef.current = false;
    touchStartRef.current = { x: t.clientX, y: t.clientY, baseOffset: offsetX };
  };

  const handleTouchMove = (e: ReactTouchEvent<HTMLDivElement>) => {
    const start = touchStartRef.current;
    if (!start || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (!isDragging && Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 8) {
      touchStartRef.current = null;
      return;
    }
    if (Math.abs(dx) > 8) {
      swipedRef.current = true;
      setIsDragging(true);
      const next = Math.max(-SWIPE_DELETE_REVEAL_PX, Math.min(0, start.baseOffset + dx));
      setOffsetX(next);
    }
  };

  const handleTouchEnd = () => {
    if (!touchStartRef.current) return;
    touchStartRef.current = null;
    setIsDragging(false);
    setOffsetX((prev) => (prev < -SWIPE_DELETE_REVEAL_PX / 2 ? -SWIPE_DELETE_REVEAL_PX : 0));
  };

  const hasUnread = unreadCount > 0;
  const unreadBadgeText = formatChatUnreadBadgeCount(unreadCount);
  const swipeRevealVisible = isDragging || offsetX < 0;

  return (
    <div
      data-swipe-ignore="true"
      className={`relative overflow-hidden ${
        swipeRevealVisible ? 'bg-[#EF4444]' : 'bg-white dark:bg-[#0b0d17]'
      }`}
    >
      {/* Revealed Delete Action behind row */}
      <button
        type="button"
        data-testid={`chat-list-swipe-delete-${match.id}`}
        aria-hidden={!swipeRevealVisible}
        tabIndex={swipeRevealVisible ? 0 : -1}
        onClick={() => {
          setOffsetX(0);
          onRequestDelete(match);
        }}
        className={`absolute inset-y-0 right-0 w-[88px] bg-[#EF4444] hover:bg-[#DC2626] text-white flex flex-col items-center justify-center gap-1 text-[11px] font-bold cursor-pointer transition-opacity select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/80 ${
          swipeRevealVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        <Trash2 className="w-4 h-4 pointer-events-none" strokeWidth={2.2} aria-hidden="true" />
        <span>Sohbeti Sil</span>
      </button>

      {/* Foreground Flat Chat Row (~68-70px compact height) */}
      <div
        data-testid={`chat-list-row-${match.id}`}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        style={{
          transform: `translate3d(${offsetX}px, 0, 0)`,
          transition: isDragging ? 'none' : 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
        className={`relative z-10 w-full min-h-[68px] px-4 py-2.5 flex items-center gap-3 transition-colors select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent] ${
          hasUnread
            ? 'bg-[#FFF7FB] hover:bg-[#FCEFF6] active:bg-[#F9E4F0] dark:bg-[#101528] dark:hover:bg-[#161C34] dark:active:bg-[#1B2340]'
            : 'bg-white hover:bg-slate-50 active:bg-slate-100/90 dark:bg-[#0b0d17] dark:hover:bg-[#121629] dark:active:bg-[#171C33]'
        } ${isSelected ? 'lg:bg-slate-100/95 dark:lg:bg-white/[0.08]' : ''}`}
      >
        <button
          type="button"
          data-testid={`chat-list-avatar-btn-${match.id}`}
          aria-label={`${peerDisplayName} profilini görüntüle`}
          onClick={(e) => {
            e.stopPropagation();
            if (swipedRef.current) {
              swipedRef.current = false;
              return;
            }
            if (offsetX < 0) {
              setOffsetX(0);
              return;
            }
            onInspectProfile?.(match, peerDisplayName, partnerOnline);
          }}
          className="relative shrink-0 rounded-full cursor-pointer active:scale-95 transition-transform select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent] focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
        >
          <div className="w-12 h-12 rounded-full overflow-hidden shrink-0 bg-slate-100 dark:bg-[#101426] border border-slate-200/80 dark:border-white/12">
            <UserAvatar
              src={match.avatarSrc}
              avatarId={match.peerAvatarId}
              gender={match.peerGender}
              alt={peerDisplayName}
              loading="lazy"
              decoding="async"
              className="w-full h-full object-cover"
            />
          </div>
        </button>

        <button
          type="button"
          data-testid={`chat-list-item-${match.id}`}
          onClick={() => {
            if (swipedRef.current) {
              swipedRef.current = false;
              return;
            }
            if (offsetX < 0) {
              setOffsetX(0);
              return;
            }
            onSelectMatch(match.id);
          }}
          className="flex-1 min-w-0 flex items-center gap-2.5 text-left cursor-pointer rounded-lg select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent] focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/80"
        >
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <span
                data-testid={`chat-list-peer-name-${match.id}`}
                className="text-[14.5px] leading-tight font-semibold text-slate-900 dark:text-[#F8FAFC] truncate"
              >
                {peerDisplayName}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 mt-1 min-h-[20px]">
              <p
                data-testid={`chat-list-preview-${match.id}`}
                className={`text-[12.5px] leading-snug truncate flex-1 min-w-0 ${
                  hasUnread
                    ? 'font-semibold text-slate-900 dark:text-[#F1F5F9]'
                    : 'text-slate-500 dark:text-[#94A3B8]'
                }`}
              >
                {suspended
                  ? 'Güvenlik incelemesi nedeniyle kilitli'
                  : statusMeta
                    ? statusMeta.subtitle
                    : lastMsg
                      ? formatChatListLastMessagePreview(lastMsg)
                      : clearedForMe
                        ? 'Sohbet temizlendi'
                        : 'Karşılıklı onay ✨ İlk mesajı gönder.'}
              </p>
              {hasUnread && !statusMeta && (
                <span
                  data-testid={`chat-list-unread-badge-${match.id}`}
                  aria-label={`${unreadCount} okunmamış mesaj`}
                  className="min-w-[20px] h-5 px-1 rounded-full bg-[#EC4899] text-white text-[10.5px] font-bold leading-none inline-flex items-center justify-center shrink-0 tabular-nums select-none"
                >
                  {unreadBadgeText}
                </span>
              )}
            </div>
          </div>

          {statusMeta ? (
            <span
              data-testid={`chat-list-status-badge-${match.id}`}
              data-status-kind={statusMeta.kind}
              className="h-7 px-2.5 rounded-full bg-slate-100 dark:bg-white/[0.07] border border-slate-200 dark:border-white/12 text-[10.5px] font-semibold text-slate-500 dark:text-[#94A3B8] inline-flex items-center gap-1 shrink-0 whitespace-nowrap"
            >
              {statusMeta.kind === 'blocked' ? (
                <Ban className="w-3 h-3 shrink-0" strokeWidth={2.2} aria-hidden="true" />
              ) : statusMeta.kind === 'ended' ? (
                <Lock className="w-3 h-3 shrink-0" strokeWidth={2.2} aria-hidden="true" />
              ) : (
                <Clock className="w-3 h-3 shrink-0" strokeWidth={2.2} aria-hidden="true" />
              )}
              <span>{statusMeta.badge}</span>
            </span>
          ) : (
            <CircularCountdownRing
              timerStartedAt={match.timerStartedAt}
              expiresAt={match.expiresAt}
              nowMs={nowMs}
              status={match.status}
              testId={`chat-list-timer-${match.id}`}
            />
          )}
        </button>

        {/* Circular delete icon button with balanced hit target & preventDefault + stopPropagation */}
        <button
          type="button"
          data-testid={`chat-list-delete-btn-${match.id}`}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onRequestDelete(match);
          }}
          aria-label="Sohbeti sil"
          title="Sohbeti sil"
          className="w-9 h-9 rounded-full bg-slate-100/90 hover:bg-red-50 active:bg-red-100 text-slate-500 hover:text-red-600 dark:bg-white/[0.06] dark:hover:bg-[#EF4444]/18 dark:active:bg-[#EF4444]/28 dark:text-[#94A3B8] dark:hover:text-[#F87171] flex items-center justify-center transition-colors cursor-pointer shrink-0 select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent] focus:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
        >
          <Trash2 className="w-4 h-4 pointer-events-none" strokeWidth={2} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
});

interface ChatScreenProps {
  matches: MatchThread[];
  profiles: NearbyProfileRecord[];
  activeMatchId: string | null;
  expiredPurgedMatchName: string | null;
  currentUserId: string;
  currentUserAvatarSrc?: string | null;
  currentUserAvatarId?: string | null;
  currentUserGender?: Gender | string | null;
  currentUserDisplayName?: string | null;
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
    replyToId?: string | null
  ) => Promise<{ ok: boolean; error?: string } | void> | { ok: boolean; error?: string } | void;
  onEditMessage?: (
    matchId: string,
    messageId: string,
    newBody: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onDeleteMessage?: (
    matchId: string,
    messageId: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onTogglePinMessage?: (
    matchId: string,
    messageId: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onSelectChatTheme?: (
    matchId: string,
    theme: ChatThemeKey
  ) => Promise<{ ok: boolean; error?: string }>;
  onRequestExtension: (matchId: string) => Promise<void> | void;
  onEndChat: (
    match: MatchThread
  ) => Promise<{ ok: boolean; error?: string } | void> | void;
  onClearChat?: (
    match: MatchThread
  ) => Promise<{ ok: boolean; error?: string } | void> | void;
  onDeleteChat?: (
    match: MatchThread
  ) => Promise<{ ok: boolean; error?: string } | void> | void;
  onReportUser?: (
    match: MatchThread,
    reasonId: ChatReportReasonId,
    note: string,
    alsoBlock: boolean
  ) => Promise<{ ok: boolean; error?: string } | boolean | void> | boolean | void;
  onBlockUser: (
    match: MatchThread
  ) => Promise<{ ok: boolean; error?: string } | void> | void;
  onUnblockUser?: (
    profileId: string
  ) => Promise<{ ok: boolean; error?: string } | void> | void;
  onNotify?: (message: string) => void;
  onGoToRadar: () => void;
  onRefreshMatches?: () => Promise<void> | void;
  chatEnabled?: boolean;
  chatMaintenanceMessage?: string | null;
  realtimeReconnectKey?: number;
}

export function ChatScreen({
  matches,
  profiles,
  activeMatchId,
  expiredPurgedMatchName,
  currentUserId,
  currentUserAvatarSrc,
  currentUserAvatarId,
  currentUserGender,
  currentUserDisplayName,
  now,
  onlineUserIds,
  isPartnerTyping = false,
  onUserTyping,
  onStopTyping,
  onSelectMatch,
  onDismissExpiredNotice,
  onSendMessage,
  onEditMessage,
  onDeleteMessage,
  onTogglePinMessage,
  onSelectChatTheme,
  onRequestExtension,
  onEndChat,
  onClearChat,
  onDeleteChat,
  onReportUser,
  onBlockUser,
  onUnblockUser,
  onNotify,
  onGoToRadar: _onGoToRadar,
  onRefreshMatches,
  chatEnabled = true,
  chatMaintenanceMessage = null,
  realtimeReconnectKey = 0,
}: ChatScreenProps) {
  const chatDisabledNotice =
    chatMaintenanceMessage?.trim() || DEFAULT_CHAT_DISABLED_MESSAGE;
  const [draft, setDraft] = useState('');
  const [moderationError, setModerationError] = useState<string | null>(null);
  const [safetyAcknowledged, setSafetyAcknowledged] = useState<boolean>(() =>
    hasAcknowledgedChatSafety()
  );
  const [dismissedReceiverWarnings, setDismissedReceiverWarnings] = useState<
    Record<string, boolean>
  >({});
  const [sentSafetyReminder, setSentSafetyReminder] = useState<ChatSafetyWarning | null>(null);
  const [dismissedDraftWarningKey, setDismissedDraftWarningKey] = useState<string | null>(null);
  const sentSafetyTimerRef = useRef<number | null>(null);
  const [dismissedFiveMinBanners, setDismissedFiveMinBanners] = useState<Record<string, boolean>>(
    {}
  );

  // Chats List ("Sohbetler") Safety Reminders Modal + Delete / Clear Chat Targets + Read-Only Profile Modal
  const [safetyRemindersModalOpen, setSafetyRemindersModalOpen] = useState(false);
  const [listDeleteTarget, setListDeleteTarget] = useState<MatchThread | null>(null);
  const [submittingListDelete, setSubmittingListDelete] = useState(false);
  const [listDeleteError, setListDeleteError] = useState<string | null>(null);
  const [clearChatTarget, setClearChatTarget] = useState<MatchThread | null>(null);
  const [submittingClearChat, setSubmittingClearChat] = useState(false);
  const [clearChatError, setClearChatError] = useState<string | null>(null);
  const [safetyBannerExpanded, setSafetyBannerExpanded] = useState(false);
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [reportReason, setReportReason] = useState<ChatReportReasonId>('harassment');
  const [reportNote, setReportNote] = useState('');
  const [reportAlsoBlock, setReportAlsoBlock] = useState(false);
  const [submittingReport, setSubmittingReport] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const [blockError, setBlockError] = useState<string | null>(null);
  const [submittingUnblock, setSubmittingUnblock] = useState(false);
  const [profileModalTarget, setProfileModalTarget] = useState<{
    userId: string;
    preview: InitialUserProfilePreview;
  } | null>(null);

  // Single shared 1-second clock driving all circular timers in the "Sohbetler" chat list.
  // PF-07: Only run the 1s interval when at least one match has an active, unexpired countdown.
  const [listNow, setListNow] = useState<number>(() => Math.max(now, getServerNowMs()));
  const hasListMatches = matches.length > 0;
  const hasActiveListCountdown = useMemo(() => {
    const currentMs = Math.max(listNow, getServerNowMs());
    return matches.some(
      (m) =>
        m.status !== 'expired' &&
        !isMatchChatEnded(m) &&
        !isMatchChatBlocked(m) &&
        Boolean(m.timerStartedAt) &&
        typeof m.expiresAt === 'number' &&
        Number.isFinite(m.expiresAt) &&
        m.expiresAt > currentMs
    );
  }, [matches, listNow]);

  useEffect(() => {
    if (activeMatchId || !hasListMatches || typeof window === 'undefined') return;
    setListNow(getServerNowMs());
  }, [activeMatchId, hasListMatches]);

  useEffect(() => {
    if (activeMatchId || !hasActiveListCountdown || typeof window === 'undefined') return;
    const syncListNow = () => setListNow(getServerNowMs());
    syncListNow();

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncListNow();
      }
    };

    const intervalId = window.setInterval(() => {
      if (document.hidden) return;
      syncListNow();
    }, 1000);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [activeMatchId, hasActiveListCountdown]);

  const profileById = useMemo(
    () => new Map(profiles.map((profile) => [profile.id, profile])),
    [profiles]
  );

  const openPeerProfileModal = useCallback(
    (match: MatchThread, displayName: string, online: boolean) => {
      const peer = profileById.get(match.profileId);
      setProfileModalTarget({
        userId: match.profileId,
        preview: {
          displayName,
          avatarUrl: match.avatarSrc,
          isOnline: online,
          age: peer?.age ?? null,
          gender: peer?.gender ?? null,
          profession: peer?.occupation ?? null,
          category: peer?.intent ?? null,
          city: peer?.city ?? null,
          district: peer?.district ?? null,
          statusNote: peer?.liveNote ?? null,
          photos: peer?.photos?.map((photo) => photo.src) ?? null,
        },
      });
    },
    [profileById]
  );

  const handleRequestListDelete = useCallback((match: MatchThread) => {
    setListDeleteError(null);
    setListDeleteTarget(match);
  }, []);

  // Active Chat Three-Dot Menu + End Chat / Block Modals
  const [menuOpen, setMenuOpen] = useState(false);
  const [endChatModalOpen, setEndChatModalOpen] = useState(false);
  const [submittingEndChat, setSubmittingEndChat] = useState(false);
  const [endChatError, setEndChatError] = useState<string | null>(null);
  const [blockModalOpen, setBlockModalOpen] = useState(false);
  const [submittingBlock, setSubmittingBlock] = useState(false);
  const [requestingExtension, setRequestingExtension] = useState(false);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const activeMatchIdRef = useRef<string | null>(activeMatchId);
  activeMatchIdRef.current = activeMatchId;
  const sendingMatchIdsRef = useRef<Set<string>>(new Set());

  // Chat Theme Picker + Reply + Link Warning + Message Edit / Delete / Pin state
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const [updatingTheme, setUpdatingTheme] = useState(false);
  const [actionMessage, setActionMessage] = useState<ChatMessage | null>(null);
  const [replyingTo, setReplyingTo] = useState<ChatMessage | null>(null);
  const [pendingLinkWarning, setPendingLinkWarning] = useState<LinkRiskAssessment | null>(null);
  const [editingMessage, setEditingMessage] = useState<ChatMessage | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [deletingMessage, setDeletingMessage] = useState<ChatMessage | null>(null);
  const [submittingDelete, setSubmittingDelete] = useState(false);
  const [togglingPinId, setTogglingPinId] = useState<string | null>(null);
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);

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
  const editTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);
  const themeMenuContainerRef = useRef<HTMLDivElement | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const viewportBaselineHeightRef = useRef<number>(0);
  const prevKeyboardOpenRef = useRef<boolean>(false);

  const activeMatch = matches.find((m) => m.id === activeMatchId) ?? null;
  const activePeerProfile = activeMatch
    ? (profileById.get(activeMatch.profileId) ?? null)
    : null;
  const isPeerSuspended = activePeerProfile?.status === 'suspended';

  const timerState = useMemo(
    () => (activeMatch ? evaluateChatTimerState(activeMatch, currentUserId, now) : null),
    [activeMatch, currentUserId, now]
  );

  const readOnlyBanner = useMemo(
    () => resolveChatReadOnlyBanner(activeMatch, currentUserId, now),
    [activeMatch, currentUserId, now]
  );
  const isChatBlocked = isMatchChatBlocked(activeMatch);
  const isBlockedByOther = Boolean(activeMatch?.blockedByOther);
  const isChatEnded = isMatchChatEnded(activeMatch);
  const isChatExpired = Boolean(
    activeMatch?.status === 'expired' || timerState?.phase === 'expired'
  );
  const isChatLocked = isPeerSuspended || Boolean(readOnlyBanner) || !chatEnabled;

  const activeClearedAtMs = useMemo(
    () => resolveMyClearedAtMs(activeMatch, currentUserId),
    [activeMatch, currentUserId]
  );

  const visibleMessages = useMemo(
    () => (activeMatch ? filterVisibleMessagesForUser(activeMatch.messages, activeClearedAtMs) : []),
    [activeMatch, activeClearedAtMs]
  );

  const miniGames = useChatMiniGames({
    matchId: activeMatch?.id ?? null,
    currentUserId,
    isChatLocked,
    initialUserAId: activeMatch?.userAId ?? null,
    fallbackIsUserA: activeMatch?.isCurrentUserA ?? null,
    realtimeReconnectKey,
  });

  const latestPartnerMessageAt = useMemo(() => {
    if (!visibleMessages.length) return null;
    let latest: number | null = null;
    for (const msg of visibleMessages) {
      if (msg.senderId !== currentUserId && !msg.isDeleted && Number.isFinite(msg.createdAt)) {
        if (latest === null || msg.createdAt > latest) {
          latest = msg.createdAt;
        }
      }
    }
    return latest;
  }, [visibleMessages, currentUserId]);

  const handleSendMiniGameMessage = useCallback(
    async (text: string) => {
      if (!activeMatch || isChatLocked) return;
      await onSendMessage(activeMatch.id, text, null);
    },
    [activeMatch, isChatLocked, onSendMessage]
  );

  const focusTimerRef = useRef<number | null>(null);
  const handleWriteCustomMiniGameQuestion = useCallback(() => {
    if (focusTimerRef.current !== null) {
      window.clearTimeout(focusTimerRef.current);
    }
    focusTimerRef.current = window.setTimeout(() => {
      focusTimerRef.current = null;
      textareaRef.current?.focus();
    }, 60);
  }, []);

  const groupedMessages = useMemo(
    () => groupChatMessages(visibleMessages),
    [visibleMessages]
  );

  const activePeerDisplayName = useMemo(
    () =>
      activeMatch
        ? resolveMatchPeerDisplayName(activeMatch.displayName, activePeerProfile)
        : '',
    [activeMatch, activePeerProfile]
  );

  const mineAuthorAvatar = useMemo<ChatAuthorAvatarMeta>(
    () => ({
      src: currentUserAvatarSrc,
      avatarId: currentUserAvatarId,
      gender: currentUserGender,
      name: currentUserDisplayName ?? 'Sen',
    }),
    [currentUserAvatarSrc, currentUserAvatarId, currentUserGender, currentUserDisplayName]
  );

  const peerAuthorAvatar = useMemo<ChatAuthorAvatarMeta>(
    () => ({
      src: activeMatch?.avatarSrc ?? null,
      avatarId: activeMatch?.peerAvatarId ?? null,
      gender: activeMatch?.peerGender ?? null,
      name: activePeerDisplayName,
    }),
    [activeMatch?.avatarSrc, activeMatch?.peerAvatarId, activeMatch?.peerGender, activePeerDisplayName]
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

  // Auto-grow textarea cleanly up to 5 lines (~128px) with internal vertical scrolling beyond that
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(128, Math.max(40, el.scrollHeight))}px`;
  }, [draft, activeMatchId]);

  const initialScrolledMatchIdRef = useRef<string | null>(null);
  const userScrolledUpRef = useRef<boolean>(false);
  const programmaticScrollUntilRef = useRef<number>(0);
  const initialScrollRafRef = useRef<number | null>(null);
  const prevThreadScrollMetaRef = useRef<{
    matchId: string | null;
    messageCount: number;
    lastMessageId: string | null;
    isPartnerTyping: boolean;
  }>({
    matchId: null,
    messageCount: 0,
    lastMessageId: null,
    isPartnerTyping: false,
  });

  const cancelPendingInitialScrollRaf = useCallback(() => {
    if (initialScrollRafRef.current !== null) {
      window.cancelAnimationFrame(initialScrollRafRef.current);
      initialScrollRafRef.current = null;
    }
  }, []);

  const scrollToBottom = useCallback((smooth = true) => {
    const container = scrollRef.current;
    if (!container) return;
    userScrolledUpRef.current = false;
    programmaticScrollUntilRef.current = Date.now() + (smooth ? 320 : 120);
    if (!smooth) {
      container.scrollTop = container.scrollHeight;
    } else {
      try {
        container.scrollTo({
          top: container.scrollHeight,
          behavior: 'smooth',
        });
      } catch {
        container.scrollTop = container.scrollHeight;
      }
    }
    setIsNearBottom(true);
  }, []);

  const activeMessageCount = visibleMessages.length;
  const activeLastMessageId =
    activeMessageCount > 0 ? visibleMessages[activeMessageCount - 1].id : null;

  // Scroll to the latest message immediately on thread open (including async message hydration),
  // while strictly preserving manual scroll-up afterward.
  useLayoutEffect(() => {
    cancelPendingInitialScrollRaf();

    if (!activeMatchId) {
      initialScrolledMatchIdRef.current = null;
      userScrolledUpRef.current = false;
      prevThreadScrollMetaRef.current = {
        matchId: null,
        messageCount: 0,
        lastMessageId: null,
        isPartnerTyping: false,
      };
      return;
    }

    const prevMeta = prevThreadScrollMetaRef.current;
    const isThreadSwitch = prevMeta.matchId !== activeMatchId;
    if (isThreadSwitch) {
      initialScrolledMatchIdRef.current = null;
      userScrolledUpRef.current = false;
      setIsNearBottom(true);
    }

    const action = resolveThreadAutoScrollAction({
      activeMatchId,
      initialScrolledMatchId: initialScrolledMatchIdRef.current,
      messageCount: activeMessageCount,
      lastMessageId: activeLastMessageId,
      prevMessageCount: isThreadSwitch ? 0 : prevMeta.messageCount,
      prevLastMessageId: isThreadSwitch ? null : prevMeta.lastMessageId,
      isPartnerTyping,
      prevPartnerTyping: isThreadSwitch ? false : prevMeta.isPartnerTyping,
      userScrolledUp: userScrolledUpRef.current,
      isNearBottom,
    });

    prevThreadScrollMetaRef.current = {
      matchId: activeMatchId,
      messageCount: activeMessageCount,
      lastMessageId: activeLastMessageId,
      isPartnerTyping,
    };

    if (action === 'instant') {
      const container = scrollRef.current;
      if (container) {
        scrollToBottom(false);
        const viewportSettled =
          typeof window === 'undefined' || window.innerWidth >= 640 || chatViewport.isMobileFixed;
        if (activeMessageCount > 0 && viewportSettled) {
          initialScrolledMatchIdRef.current = activeMatchId;
        }
        // Double-RAF settle ensures late layout / font / banner height settles at the bottom
        // unless the user initiates a manual scroll gesture first.
        initialScrollRafRef.current = window.requestAnimationFrame(() => {
          if (userScrolledUpRef.current) return;
          scrollToBottom(false);
          initialScrollRafRef.current = window.requestAnimationFrame(() => {
            initialScrollRafRef.current = null;
            if (userScrolledUpRef.current) return;
            scrollToBottom(false);
          });
        });
      }
    } else if (action === 'smooth') {
      scrollToBottom(true);
    }

    return () => {
      cancelPendingInitialScrollRaf();
    };
  }, [
    activeMatchId,
    activeMessageCount,
    activeLastMessageId,
    isPartnerTyping,
    isNearBottom,
    safetyAcknowledged,
    chatViewport.isMobileFixed,
    chatViewport.heightPx,
    scrollToBottom,
    cancelPendingInitialScrollRaf,
  ]);

  // Auto-scroll to newest message whenever the virtual keyboard opens or resizes the viewport
  useEffect(() => {
    if (!activeMatchId) return;
    const openedNow = chatViewport.isKeyboardOpen && !prevKeyboardOpenRef.current;
    prevKeyboardOpenRef.current = chatViewport.isKeyboardOpen;
    if (openedNow || (chatViewport.isKeyboardOpen && isNearBottom && !userScrolledUpRef.current)) {
      const rafId = window.requestAnimationFrame(() => {
        scrollToBottom(false);
      });
      return () => window.cancelAnimationFrame(rafId);
    }
  }, [activeMatchId, chatViewport.isKeyboardOpen, chatViewport.heightPx, isNearBottom, scrollToBottom]);

  const handleUserScrollGesture = useCallback(() => {
    cancelPendingInitialScrollRaf();
    programmaticScrollUntilRef.current = 0;
  }, [cancelPendingInitialScrollRaf]);

  const handleScrollCanvas = () => {
    const el = scrollRef.current;
    if (!el) return;
    const nearBottom = isChatScrollNearBottom(el);
    if (Date.now() < programmaticScrollUntilRef.current && nearBottom) {
      userScrolledUpRef.current = false;
      setIsNearBottom(true);
      return;
    }
    userScrolledUpRef.current = !nearBottom;
    if (!nearBottom) {
      cancelPendingInitialScrollRaf();
    }
    setIsNearBottom(nearBottom);
  };

  useEffect(() => {
    setModerationError(null);
    setMenuOpen(false);
    setThemeMenuOpen(false);
    setActionMessage(null);
    setReplyingTo(null);
    setPendingLinkWarning(null);
    setEditingMessage(null);
    setEditDraft('');
    setEditError(null);
    setDeletingMessage(null);
    setHighlightedMessageId(null);
    setEndChatModalOpen(false);
    setBlockModalOpen(false);
    setIsNearBottom(true);
  }, [activeMatchId]);

  // Keep the latest Supabase access token cached synchronously for mobile keepalive beacons
  const latestAccessTokenRef = useRef<string | null>(null);
  useEffect(() => {
    let active = true;
    void getCentralizedSession().then(({ data }) => {
      if (active) {
        latestAccessTokenRef.current = data.session?.access_token ?? null;
      }
    });
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      latestAccessTokenRef.current = session?.access_token ?? null;
    });
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  // Clear all transient composer states, overlays, modals, and mini-games immediately whenever the chat locks
  // (expired, ended by either peer, blocked, or suspended)
  useEffect(() => {
    if (!isChatLocked) return;
    setReplyingTo(null);
    setEditingMessage(null);
    setEditDraft('');
    setEditError(null);
    setActionMessage(null);
    setPendingLinkWarning(null);
    setModerationError(null);
    setDeletingMessage(null);
    setMenuOpen(false);
    setThemeMenuOpen(false);
    setEndChatModalOpen(false);
    setBlockModalOpen(false);
    miniGames.closeSheet();
  }, [isChatLocked, miniGames.closeSheet]);

  // Reconcile replyingTo and editingMessage against live visibleMessages so a deleted target never lingers or sends an orphaned replyToId
  useEffect(() => {
    if (replyingTo) {
      const liveReplyTarget = visibleMessages.find((msg) => msg.id === replyingTo.id);
      if (!liveReplyTarget || liveReplyTarget.isDeleted) {
        setReplyingTo(null);
      }
    }
    if (editingMessage) {
      const liveEditTarget = visibleMessages.find((msg) => msg.id === editingMessage.id);
      if (!liveEditTarget || liveEditTarget.isDeleted) {
        setEditingMessage(null);
        setEditDraft('');
        setEditError(null);
      }
    }
  }, [visibleMessages, replyingTo, editingMessage]);

  // 45-second DB window active-chat push silence sync: refresh every 25s while visible,
  // and immediately clear via `keepalive: true` on visibilitychange(hidden), pagehide, and unmount.
  const openMatchId = activeMatch && !readOnlyBanner ? activeMatch.id : null;
  useEffect(() => {
    if (!openMatchId) return;

    const isVisibleNow = () =>
      typeof document === 'undefined' || document.visibilityState === 'visible';

    if (isVisibleNow()) {
      void setActiveChatScreenRpc(openMatchId);
    }

    const intervalId = window.setInterval(() => {
      if (!isVisibleNow()) return;
      void setActiveChatScreenRpc(openMatchId);
    }, computeJitteredIntervalMs(25_000));

    const clearWithKeepalive = () => {
      const token = latestAccessTokenRef.current;
      if (token) {
        sendActiveChatScreenKeepalive(null, token);
      } else {
        void setActiveChatScreenRpc(null);
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        clearWithKeepalive();
      } else if (document.visibilityState === 'visible') {
        void setActiveChatScreenRpc(openMatchId);
      }
    };

    const handlePageHide = () => {
      clearWithKeepalive();
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
      clearWithKeepalive();
    };
  }, [openMatchId]);

  useSwipeBack({
    enabled: Boolean(activeMatch),
    touchEnabled:
      !menuOpen &&
      !themeMenuOpen &&
      !actionMessage &&
      !deletingMessage &&
      !endChatModalOpen &&
      !blockModalOpen &&
      !reportModalOpen &&
      !listDeleteTarget &&
      !clearChatTarget &&
      !pendingLinkWarning &&
      !profileModalTarget &&
      safetyAcknowledged,
    historyKey: activeMatch ? `chat-room-${activeMatch.id}` : undefined,
    historyUrl:
      activeMatch && typeof window !== 'undefined'
        ? buildChatRouteUrl(window.location.href, activeMatch.id)
        : undefined,
    unwindWithHistoryBack: false,
    onSwipeBack: () => {
      if (!activeMatch) return;
      onStopTyping?.(activeMatch.id);
      onSelectMatch(null);
    },
  });

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
        highlightTimerRef.current = null;
      }
      if (focusTimerRef.current !== null) {
        window.clearTimeout(focusTimerRef.current);
        focusTimerRef.current = null;
      }
      if (sentSafetyTimerRef.current !== null) {
        window.clearTimeout(sentSafetyTimerRef.current);
        sentSafetyTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!menuOpen && !themeMenuOpen) return;
    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node;
      if (menuOpen && menuContainerRef.current && !menuContainerRef.current.contains(target)) {
        setMenuOpen(false);
      }
      if (
        themeMenuOpen &&
        themeMenuContainerRef.current &&
        !themeMenuContainerRef.current.contains(target)
      ) {
        setThemeMenuOpen(false);
      }
    };
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
        setThemeMenuOpen(false);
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
  }, [menuOpen, themeMenuOpen]);

  const handleAcknowledgeSafety = () => {
    saveChatSafetyAcknowledged();
    setSafetyAcknowledged(true);
  };

  const handleOpenBlockModal = () => {
    setMenuOpen(false);
    setBlockModalOpen(true);
  };

  const handleOpenEndChatModal = () => {
    setMenuOpen(false);
    setEndChatError(null);
    setEndChatModalOpen(true);
  };

  const handleOpenClearChatFromActiveMenu = () => {
    if (!activeMatch) return;
    setMenuOpen(false);
    setClearChatError(null);
    setClearChatTarget(activeMatch);
  };

  const handleOpenDeleteChatFromActiveMenu = () => {
    if (!activeMatch) return;
    setMenuOpen(false);
    setListDeleteError(null);
    setListDeleteTarget(activeMatch);
  };

  const handleOpenReportModal = () => {
    if (!activeMatch) return;
    setMenuOpen(false);
    setReportReason('harassment');
    setReportNote('');
    setReportAlsoBlock(false);
    setReportError(null);
    setReportModalOpen(true);
  };

  const handleConfirmReport = async () => {
    if (!activeMatch || !onReportUser || submittingReport) return;
    setSubmittingReport(true);
    setReportError(null);
    try {
      const result = await onReportUser(
        activeMatch,
        reportReason,
        reportNote.trim(),
        reportAlsoBlock
      );
      if (result === false) {
        setReportError('Şikayet gönderilemedi. Lütfen tekrar dene.');
        return;
      }
      if (result && typeof result === 'object' && result.ok === false) {
        setReportError(result.error?.trim() || 'Şikayet gönderilemedi. Lütfen tekrar dene.');
        return;
      }
      setReportModalOpen(false);
      setReportNote('');
      setReportAlsoBlock(false);
    } finally {
      setSubmittingReport(false);
    }
  };

  const handleConfirmClearChat = async () => {
    if (!clearChatTarget || submittingClearChat) return;
    setSubmittingClearChat(true);
    setClearChatError(null);
    try {
      if (onClearChat) {
        const res = await onClearChat(clearChatTarget);
        if (res && res.ok === false) {
          setClearChatError(res.error?.trim() || 'Sohbet temizlenemedi. Lütfen tekrar dene.');
          return;
        }
      }
      setClearChatTarget(null);
    } finally {
      setSubmittingClearChat(false);
    }
  };

  const handleConfirmEndChat = async () => {
    if (!activeMatch || submittingEndChat) return;
    setSubmittingEndChat(true);
    setEndChatError(null);
    try {
      const result = await onEndChat(activeMatch);
      if (result && result.ok === false) {
        setEndChatError(result.error?.trim() || 'Sohbet bitirilemedi. Lütfen tekrar dene.');
        return;
      }
      setEndChatModalOpen(false);
    } finally {
      setSubmittingEndChat(false);
    }
  };

  const handleConfirmBlock = async () => {
    if (!activeMatch || submittingBlock) return;
    setSubmittingBlock(true);
    setBlockError(null);
    try {
      const result = await onBlockUser(activeMatch);
      if (result && typeof result === 'object' && result.ok === false) {
        setBlockError(result.error?.trim() || 'Kullanıcı engellenemedi. Lütfen tekrar dene.');
        return;
      }
      setBlockModalOpen(false);
    } finally {
      setSubmittingBlock(false);
    }
  };

  const handleTriggerUnblock = async () => {
    if (!activeMatch || !onUnblockUser || submittingUnblock) return;
    setMenuOpen(false);
    setSubmittingUnblock(true);
    try {
      await onUnblockUser(activeMatch.profileId);
    } finally {
      setSubmittingUnblock(false);
    }
  };

  const handleTriggerExtension = async () => {
    if (
      !activeMatch ||
      !activeMatch.timerStartedAt ||
      activeMatch.extendedOnce ||
      isChatLocked ||
      requestingExtension
    ) {
      return;
    }
    setRequestingExtension(true);
    try {
      await onRequestExtension(activeMatch.id);
    } finally {
      setRequestingExtension(false);
    }
  };

  useEffect(() => {
    setSentSafetyReminder(null);
    setDismissedDraftWarningKey(null);
    setSafetyBannerExpanded(false);
    setReportModalOpen(false);
    setReportAlsoBlock(false);
    setReportError(null);
    setBlockError(null);
    setListDeleteError(null);
    setClearChatError(null);
    if (sentSafetyTimerRef.current !== null) {
      window.clearTimeout(sentSafetyTimerRef.current);
      sentSafetyTimerRef.current = null;
    }
  }, [activeMatchId]);

  useEffect(() => {
    return () => {
      if (sentSafetyTimerRef.current !== null) {
        window.clearTimeout(sentSafetyTimerRef.current);
        sentSafetyTimerRef.current = null;
      }
    };
  }, []);

  const handleDismissReceiverSafetyWarning = useCallback((messageId: string) => {
    setDismissedReceiverWarnings((prev) => ({ ...prev, [messageId]: true }));
  }, []);

  const liveDraftSafety = useMemo(() => {
    if (!activeMatch || !draft.trim()) return null;
    return evaluateOutgoingChatSafety({
      text: draft,
      history: visibleMessages,
      senderId: currentUserId,
    });
  }, [activeMatch, visibleMessages, draft, currentUserId]);

  const receiverSafetyWarnings = useMemo(() => {
    if (!activeMatch) return {};
    return computeReceiverSafetyWarnings(visibleMessages, currentUserId);
  }, [activeMatch, visibleMessages, currentUserId]);

  const submitCurrentMessage = async () => {
    if (!activeMatch || isChatLocked) return;

    const matchIdToSend = activeMatch.id;
    // EDGE-03: Prevent concurrent double-submit on the same match from racing or wiping a new draft
    if (sendingMatchIdsRef.current.has(matchIdToSend)) return;

    const trimmed = draft.trim();
    if (!trimmed) return;

    if (trimmed.length > MAX_CHAT_MESSAGE_LENGTH) {
      setModerationError(`Mesaj en fazla ${MAX_CHAT_MESSAGE_LENGTH} karakter olabilir.`);
      return;
    }

    // 1. Unified anti-obfuscation hard blocks (T.C. Kimlik, IBAN, card numbers, external links)
    const guardResult = evaluateOutgoingChatSafety({
      text: trimmed,
      history: visibleMessages,
      senderId: currentUserId,
      nowMs: Date.now(),
    });
    if (guardResult.blocked) {
      setModerationError(
        guardResult.blockMessage ??
          'Güvenlik nedeniyle sohbet içinde T.C. kimlik, IBAN, kart numarası ve harici link paylaşımı engellenmiştir.'
      );
      return;
    }

    // 2. Existing profanity / abuse protection
    const safetyCheck = validateUserTextSafety(trimmed);
    if (!safetyCheck.ok) {
      setModerationError(safetyCheck.error ?? 'Uygunsuz ifade tespit edildi.');
      return;
    }

    const modCheck = checkProfanityOrAbuse(trimmed);
    if (modCheck.blocked) {
      setModerationError(modCheck.error ?? 'Uygunsuz ifade tespit edildi.');
      return;
    }

    // Retain iOS WebKit virtual keyboard by focusing synchronously BEFORE clearing/sending
    textareaRef.current?.focus({ preventScroll: true });

    const replyTargetId = replyingTo?.id ?? null;
    sendingMatchIdsRef.current.add(matchIdToSend);

    // Optimistic UX: clear composer immediately so user can keep typing without waiting on network
    setDraft('');
    setReplyingTo(null);
    setDismissedDraftWarningKey(null);
    setModerationError(null);
    onStopTyping?.(matchIdToSend);

    if (sentSafetyTimerRef.current !== null) {
      window.clearTimeout(sentSafetyTimerRef.current);
      sentSafetyTimerRef.current = null;
    }
    if (guardResult.warning) {
      setSentSafetyReminder(guardResult.warning);
      sentSafetyTimerRef.current = window.setTimeout(() => {
        setSentSafetyReminder(null);
        sentSafetyTimerRef.current = null;
      }, 8500);
    } else {
      setSentSafetyReminder(null);
    }

    try {
      const sendPromise = onSendMessage(matchIdToSend, trimmed, replyTargetId);
      scrollToBottom(true);
      textareaRef.current?.focus({ preventScroll: true });

      const sendRes = await sendPromise;
      // EDGE-03: Only restore failed draft/error if user is still viewing the same match
      if (sendRes && sendRes.ok === false && activeMatchIdRef.current === matchIdToSend) {
        setModerationError(sendRes.error ?? 'Mesaj gönderilemedi. Lütfen tekrar dene.');
        if (!draftRef.current) {
          setDraft(trimmed);
        }
      }
    } finally {
      sendingMatchIdsRef.current.delete(matchIdToSend);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    textareaRef.current?.focus({ preventScroll: true });
    await submitCurrentMessage();
  };

  const handleTextareaKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submitCurrentMessage();
    }
  };

  const handleOpenMessageActions = useCallback(
    (msg: ChatMessage) => {
      if (isChatLocked || msg.isDeleted || msg.id.startsWith('temp_out_')) return;
      setMenuOpen(false);
      setThemeMenuOpen(false);
      setActionMessage(msg);
    },
    [isChatLocked]
  );

  const handleOpenLinkWarning = useCallback((href: string) => {
    setPendingLinkWarning(classifyLinkRisk(href));
  }, []);

  const handleStartReplyMessage = useCallback((msg: ChatMessage) => {
    setActionMessage(null);
    setEditingMessage(null);
    setReplyingTo(msg);
    window.requestAnimationFrame(() => {
      textareaRef.current?.focus({ preventScroll: true });
    });
  }, []);

  const handleCopyMessage = async (msg: ChatMessage) => {
    const textToCopy = msg.text?.trim();
    setActionMessage(null);
    if (!textToCopy) return;
    const copied = await copyTextToClipboard(textToCopy);
    if (copied) {
      onNotify?.('Mesaj kopyalandı.');
    }
  };

  const handleConfirmDeleteChatFromList = async () => {
    if (!listDeleteTarget || submittingListDelete) return;
    setSubmittingListDelete(true);
    setListDeleteError(null);
    try {
      if (onDeleteChat) {
        const res = await onDeleteChat(listDeleteTarget);
        if (res && res.ok === false) {
          setListDeleteError(res.error?.trim() || 'Sohbet silinemedi. Lütfen tekrar dene.');
          return;
        }
      }
      setListDeleteTarget(null);
    } finally {
      setSubmittingListDelete(false);
    }
  };

  const handleStartEditMessage = (msg: ChatMessage) => {
    setActionMessage(null);
    setReplyingTo(null);
    setEditingMessage(msg);
    setEditDraft(msg.text ?? '');
    setEditError(null);
    window.requestAnimationFrame(() => {
      editTextareaRef.current?.focus();
    });
  };

  const handleSaveEditMessage = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!activeMatch || !editingMessage || savingEdit) return;
    const trimmed = editDraft.trim();
    if (!trimmed) {
      setEditError('Mesaj metni boş olamaz.');
      return;
    }
    if (trimmed.length > MAX_EDIT_MESSAGE_LENGTH) {
      setEditError(`Mesaj en fazla ${MAX_EDIT_MESSAGE_LENGTH} karakter olabilir.`);
      return;
    }
    const guardResult = evaluateOutgoingChatSafety({
      text: trimmed,
      history: visibleMessages,
      senderId: currentUserId,
      nowMs: Date.now(),
      excludeMessageId: editingMessage.id,
    });
    if (guardResult.blocked) {
      setEditError(
        guardResult.blockMessage ??
          'Güvenlik nedeniyle sohbet içinde T.C. kimlik, IBAN, kart numarası ve harici link paylaşımı engellenmiştir.'
      );
      return;
    }
    const safetyCheck = validateUserTextSafety(trimmed);
    if (!safetyCheck.ok) {
      setEditError(safetyCheck.error ?? 'Uygunsuz ifade tespit edildi.');
      return;
    }
    const modCheck = checkProfanityOrAbuse(trimmed);
    if (modCheck.blocked) {
      setEditError(modCheck.error ?? 'Uygunsuz ifade tespit edildi.');
      return;
    }
    if (trimmed === (editingMessage.text ?? '').trim()) {
      setEditingMessage(null);
      setEditDraft('');
      setEditError(null);
      return;
    }
    if (!onEditMessage) return;

    setSavingEdit(true);
    setEditError(null);
    try {
      const res = await onEditMessage(activeMatch.id, editingMessage.id, trimmed);
      if (res && !res.ok) {
        setEditError(res.error ?? 'Mesaj düzenlenemedi.');
        return;
      }
      setEditingMessage(null);
      setEditDraft('');
      setEditError(null);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleConfirmDeleteMessage = async () => {
    if (!activeMatch || !deletingMessage || submittingDelete || !onDeleteMessage) return;
    setSubmittingDelete(true);
    try {
      const res = await onDeleteMessage(activeMatch.id, deletingMessage.id);
      if (res && res.ok) {
        if (editingMessage?.id === deletingMessage.id) {
          setEditingMessage(null);
          setEditDraft('');
          setEditError(null);
        }
        setDeletingMessage(null);
      }
    } finally {
      setSubmittingDelete(false);
    }
  };

  const handleTogglePin = async (msg: ChatMessage) => {
    if (!activeMatch || !onTogglePinMessage || togglingPinId || msg.isDeleted) return;
    setActionMessage(null);
    setTogglingPinId(msg.id);
    try {
      await onTogglePinMessage(activeMatch.id, msg.id);
    } finally {
      setTogglingPinId(null);
    }
  };

  const handleSelectTheme = async (themeKey: ChatThemeKey) => {
    if (!activeMatch || !onSelectChatTheme || updatingTheme) return;
    setThemeMenuOpen(false);
    if ((activeMatch.chatTheme ?? 'default') === themeKey) return;
    setUpdatingTheme(true);
    try {
      await onSelectChatTheme(activeMatch.id, themeKey);
    } finally {
      setUpdatingTheme(false);
    }
  };

  const handleScrollToMessage = (messageId: string) => {
    const container = scrollRef.current;
    if (!container) return;
    const escapedId =
      typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(messageId)
        : messageId.replace(/"/g, '\\"');
    const target = container.querySelector<HTMLElement>(`[data-testid="chat-bubble-${escapedId}"]`);
    if (!target) return;
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightedMessageId(messageId);
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedMessageId(null);
      highlightTimerRef.current = null;
    }, 1800);
  };

  // ============================================================================
  // ACTIVE CHAT CONVERSATION VIEW (V2 Redesign) — full-screen on <1024px, right pane on lg:
  // ============================================================================
  const hasActiveChat = Boolean(activeMatch && timerState);
  let activeChatPane: ReactNode = null;
  if (activeMatch && timerState) {
    const isLastFiveMinutes =
      !readOnlyBanner &&
      (timerState.phase === 'last_five_minutes' || timerState.phase === 'last_one_minute');
    const showFiveMinBanner =
      isLastFiveMinutes && !dismissedFiveMinBanners[activeMatch.id];
    const activeThemeKey: ChatThemeKey = activeMatch.chatTheme ?? 'default';
    const activeThemePreset = CHAT_THEME_PRESETS[activeThemeKey] ?? CHAT_THEME_PRESETS.default;

    const pinnedMessages = visibleMessages.filter((m) => m.isPinned && !m.isDeleted);
    const activePinnedMessage =
      pinnedMessages.length > 0 ? pinnedMessages[pinnedMessages.length - 1] : null;

    const activePartnerOnline = isPartnerOnline({
      partnerId: activeMatch.profileId,
      onlineUserIds,
      isOnlineFlag: activeMatch.partnerIsOnline,
      lastSeenAt: activeMatch.partnerLastSeenAt,
      nowMs: now,
    });

    const isDarkTheme =
      typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
    const canSend = !isChatLocked && draft.trim().length > 0;

    const activeDisplayName = resolveMatchPeerDisplayName(
      activeMatch.displayName,
      activePeerProfile
    );
    const rotatingSafetyTip = selectDeterministicSafetyTipForMatch(activeMatch.id);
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

    activeChatPane = (
      <div
        data-testid="active-chat-container"
        data-chat-theme={activeThemePreset.key}
        data-keyboard-open={chatViewport.isKeyboardOpen ? 'true' : 'false'}
        style={mobileFixedStyle}
        className={`fixed inset-0 sm:relative sm:inset-auto sm:flex-1 sm:min-h-0 lg:relative lg:inset-auto lg:flex-1 lg:min-w-0 lg:min-h-0 lg:z-auto flex flex-col ${activeThemePreset.canvasBgClass} overflow-hidden z-50 sm:z-auto transition-colors duration-200`}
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

        {/* Subtle iOS WhatsApp-inspired Glossy Translucent Chat Header */}
        <header
          data-testid="active-chat-header"
          className="chat-ios-glass-header ios-safe-top-header relative z-40 px-3 pt-[calc(env(safe-area-inset-top)+10px)] pb-2.5 flex items-center justify-between gap-2 shrink-0"
        >
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <button
              type="button"
              data-testid="active-chat-back-btn"
              onClick={(e) => {
                e.stopPropagation();
                onStopTyping?.(activeMatch.id);
                onSelectMatch(null);
              }}
              aria-label="Sohbet listesine dön"
              className="lg:hidden relative z-20 pointer-events-auto min-w-[40px] min-h-[40px] w-10 h-10 rounded-full bg-white/75 hover:bg-white/95 dark:bg-white/[0.08] dark:hover:bg-white/[0.14] border border-slate-200/80 dark:border-white/12 flex items-center justify-center text-slate-700 dark:text-[#E2E8F0] transition-colors cursor-pointer shrink-0 active:scale-95 select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent] focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
            >
              <ChevronLeft className="w-5 h-5 -ml-0.5 pointer-events-none" strokeWidth={2.3} aria-hidden="true" />
            </button>

            <button
              type="button"
              data-testid="active-chat-peer-profile-btn"
              aria-label={`${activeDisplayName} profilini görüntüle`}
              onClick={() =>
                openPeerProfileModal(activeMatch, activeDisplayName, activePartnerOnline)
              }
              className="relative z-10 flex items-center gap-2.5 min-w-0 flex-1 rounded-xl px-1.5 py-1 -my-1 hover:bg-slate-900/[0.04] dark:hover:bg-white/[0.06] active:scale-[0.99] transition-all cursor-pointer text-left select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent] focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
            >
              <div
                data-testid="active-chat-header-avatar"
                className="w-11 h-11 rounded-full overflow-hidden shrink-0 bg-slate-100 dark:bg-[#101426] border border-slate-200/90 dark:border-white/15 ring-1 ring-white/80 dark:ring-white/10"
              >
                <UserAvatar
                  src={activeMatch.avatarSrc}
                  avatarId={activeMatch.peerAvatarId}
                  gender={activeMatch.peerGender}
                  alt={activeDisplayName}
                  className="w-full h-full object-cover"
                />
              </div>

              <div className="min-w-0 flex-1 flex flex-col justify-center gap-[1px]">
                <h1
                  data-testid="active-chat-peer-name"
                  className="text-[14.5px] font-bold text-slate-900 dark:text-[#F8FAFC] truncate leading-[1.15]"
                >
                  {activeDisplayName}
                </h1>

                {/* Single-line live status: ONLY Çevrimiçi or Yazıyor... (nothing when offline; zero last-seen) */}
                {isPartnerTyping ? (
                  <p
                    data-testid="chat-partner-status"
                    data-status="typing"
                    className="text-[11px] font-semibold text-cyan-600 dark:text-[#00E5FF] leading-[1.15] truncate"
                  >
                    Yazıyor...
                  </p>
                ) : activePartnerOnline ? (
                  <p
                    data-testid="chat-partner-status"
                    data-status="online"
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 leading-[1.15]"
                  >
                    <span
                      data-testid="chat-partner-online-dot"
                      aria-hidden="true"
                      className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0"
                    />
                    <span>Çevrimiçi</span>
                  </p>
                ) : null}
              </div>
            </button>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {isChatBlocked ? (
              <div
                data-testid="chat-blocked-header-pill"
                className="h-9 px-3 rounded-full inline-flex items-center gap-1.5 shrink-0 bg-slate-100/90 dark:bg-white/[0.06] border border-slate-200 dark:border-white/12 text-[11px] leading-none font-bold text-slate-600 dark:text-[#CBD5E1] whitespace-nowrap select-none"
              >
                <Ban className="w-3.5 h-3.5 shrink-0" strokeWidth={2.2} aria-hidden="true" />
                <span>Engellendi</span>
              </div>
            ) : isChatEnded ? (
              <div
                data-testid="chat-ended-header-pill"
                className="h-9 px-3 rounded-full inline-flex items-center gap-1.5 shrink-0 bg-slate-100/90 dark:bg-white/[0.06] border border-slate-200 dark:border-white/12 text-[11px] leading-none font-bold text-slate-600 dark:text-[#CBD5E1] whitespace-nowrap select-none"
              >
                <Lock className="w-3.5 h-3.5 shrink-0" strokeWidth={2.2} aria-hidden="true" />
                <span>Sohbet sona erdi</span>
              </div>
            ) : isChatExpired ? (
              <div
                data-testid="chat-expired-header-pill"
                className="h-9 px-3 rounded-full inline-flex items-center gap-1.5 shrink-0 bg-slate-100/90 dark:bg-white/[0.06] border border-slate-200 dark:border-white/12 text-[11px] leading-none font-bold text-slate-600 dark:text-[#CBD5E1] whitespace-nowrap select-none"
              >
                <Clock className="w-3.5 h-3.5 shrink-0" strokeWidth={2.2} aria-hidden="true" />
                <span>Süre doldu</span>
              </div>
            ) : timerState.phase === 'waiting_for_partner' ? (
              <div
                role="timer"
                aria-live="off"
                aria-label="10:00 · Bekleniyor — Karşı taraf sohbete girince 10 dakikalık süre başlayacak."
                title="Karşı taraf sohbete girince 10 dakikalık süre başlayacak."
                data-testid="chat-ttl-countdown"
                data-phase={timerState.phase}
                data-tone="waiting"
                data-urgent="false"
                className="h-9 px-2.5 sm:px-3 rounded-full inline-flex items-center gap-1.5 shrink-0 bg-slate-100/90 dark:bg-white/[0.06] border border-cyan-200/80 dark:border-[#00E5FF]/30 text-[10.5px] sm:text-[11px] leading-none font-bold tabular-nums tracking-[-0.01em] text-slate-700 dark:text-sky-200 whitespace-nowrap select-none"
              >
                <Clock
                  className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF] shrink-0"
                  strokeWidth={2.2}
                  aria-hidden="true"
                />
                <span>10:00 · Bekleniyor</span>
              </div>
            ) : (
              <CircularChatTimer
                matchId={activeMatch.id}
                expiresAt={activeMatch.expiresAt}
                timerStartedAt={activeMatch.timerStartedAt}
                phase={timerState.phase}
              />
            )}

            {/* Icebreaker Mini-Games ("Buz Kırıcı Oyunlar") */}
            {!isChatLocked && (
              <ChatMiniGamesHeaderButton
                hasUnansweredWaitingGame={miniGames.hasUnansweredWaitingGame}
                hasActiveGame={Boolean(miniGames.activeWaitingGame)}
                onClick={() => {
                  setMenuOpen(false);
                  setThemeMenuOpen(false);
                  miniGames.openLauncherOrActiveGame();
                }}
              />
            )}

            {/* Chat Theme Picker */}
            {onSelectChatTheme && !isChatLocked && (
              <div ref={themeMenuContainerRef} className="relative z-50 shrink-0">
                <button
                  type="button"
                  data-testid="active-chat-theme-btn"
                  disabled={updatingTheme}
                  onClick={() => {
                    setMenuOpen(false);
                    setThemeMenuOpen((prev) => !prev);
                  }}
                  aria-label="Sohbet teması"
                  aria-haspopup="menu"
                  aria-expanded={themeMenuOpen}
                  className="w-9 h-9 rounded-full bg-slate-100/90 hover:bg-slate-200/90 border border-slate-200 text-slate-600 hover:text-slate-900 dark:bg-white/[0.06] dark:border-white/10 dark:hover:border-[#00E5FF]/45 dark:text-[#CBD5E1] dark:hover:text-white flex items-center justify-center transition-colors cursor-pointer disabled:opacity-60"
                >
                  <Palette className="w-4 h-4" strokeWidth={2.1} />
                </button>

                {themeMenuOpen && (
                  <div
                    role="menu"
                    data-testid="active-chat-theme-menu"
                    className="absolute right-0 top-11 w-52 rounded-2xl bg-white dark:bg-[#11162B] border border-slate-200 dark:border-white/15 shadow-none p-2 z-50 animate-toast-enter"
                  >
                    <p className="px-2 pb-1.5 text-[11px] font-bold text-slate-500 dark:text-[#94A3B8]">
                      Sohbet Teması
                    </p>
                    <div className="space-y-1">
                      {CHAT_THEME_LIST.map((preset) => {
                        const selected = preset.key === activeThemePreset.key;
                        return (
                          <button
                            key={preset.key}
                            type="button"
                            role="menuitemradio"
                            aria-checked={selected}
                            data-testid={`chat-theme-option-${preset.key}`}
                            onClick={() => void handleSelectTheme(preset.key)}
                            className={`w-full min-h-[38px] px-2.5 rounded-xl flex items-center justify-between gap-2 text-left text-xs font-semibold transition-colors cursor-pointer ${
                              selected
                                ? 'bg-cyan-50 text-slate-900 dark:bg-[#00E5FF]/14 dark:text-white'
                                : 'text-slate-700 hover:bg-slate-100 dark:text-[#CBD5E1] dark:hover:bg-white/[0.08]'
                            }`}
                          >
                            <span className="flex items-center gap-2.5 min-w-0">
                              <span
                                aria-hidden="true"
                                className={`w-4 h-4 rounded-full bg-gradient-to-br ${preset.swatchClass} ring-1 ring-black/10 dark:ring-white/20 shrink-0`}
                              />
                              <span className="truncate">{preset.label}</span>
                            </span>
                            {selected && (
                              <Check
                                className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF] shrink-0"
                                strokeWidth={2.5}
                              />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Three-Dot Menu (Sohbeti Bitir, Sohbeti Sil, Engelle) */}
            <div ref={menuContainerRef} className="relative z-50 shrink-0">
              <button
                type="button"
                data-testid="active-chat-menu-btn"
                onClick={() => {
                  setThemeMenuOpen(false);
                  setMenuOpen((prev) => !prev);
                }}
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
                  className="absolute right-0 top-11 w-56 rounded-2xl bg-white dark:bg-[#11162B] border border-slate-200 dark:border-white/15 shadow-none p-1.5 z-50 animate-toast-enter"
                >
                  {!isChatEnded && !isChatBlocked && !isChatExpired && (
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
                  )}
                  {onClearChat && (
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="chat-menu-clear-btn"
                      onClick={handleOpenClearChatFromActiveMenu}
                      className="w-full min-h-[42px] px-3 rounded-xl flex items-center gap-2.5 text-left text-xs font-semibold text-slate-800 dark:text-[#E2E8F0] hover:bg-slate-100 dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
                    >
                      <X className="w-4 h-4 text-slate-500 dark:text-[#94A3B8] shrink-0" strokeWidth={2} />
                      <span>Mesajları Temizle</span>
                    </button>
                  )}
                  {onDeleteChat && (
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="chat-menu-delete-btn"
                      onClick={handleOpenDeleteChatFromActiveMenu}
                      className="w-full min-h-[42px] px-3 rounded-xl flex items-center gap-2.5 text-left text-xs font-semibold text-slate-800 dark:text-[#E2E8F0] hover:bg-slate-100 dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4 text-slate-500 dark:text-[#94A3B8] shrink-0" strokeWidth={2} />
                      <span>Sohbeti Sil</span>
                    </button>
                  )}
                  {onReportUser && (
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="chat-menu-report-btn"
                      onClick={handleOpenReportModal}
                      className="w-full min-h-[42px] px-3 rounded-xl flex items-center gap-2.5 text-left text-xs font-semibold text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-500/12 transition-colors cursor-pointer"
                    >
                      <Flag className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" strokeWidth={2} />
                      <span>Bildir</span>
                    </button>
                  )}
                  {!activeMatch.blockedByMe ? (
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="chat-menu-block-btn"
                      onClick={() => {
                        setBlockError(null);
                        handleOpenBlockModal();
                      }}
                      className="w-full min-h-[42px] px-3 rounded-xl flex items-center gap-2.5 text-left text-xs font-semibold text-red-600 dark:text-[#F87171] hover:bg-red-50 dark:hover:bg-[#EF4444]/15 transition-colors cursor-pointer"
                    >
                      <Ban className="w-4 h-4 text-red-600 dark:text-[#EF4444] shrink-0" strokeWidth={2} />
                      <span>Engelle</span>
                    </button>
                  ) : (
                    onUnblockUser && (
                      <button
                        type="button"
                        role="menuitem"
                        data-testid="chat-menu-unblock-btn"
                        disabled={submittingUnblock}
                        onClick={() => void handleTriggerUnblock()}
                        className="w-full min-h-[42px] px-3 rounded-xl flex items-center gap-2.5 text-left text-xs font-semibold text-cyan-700 dark:text-[#00E5FF] hover:bg-cyan-50 dark:hover:bg-[#00E5FF]/12 transition-colors cursor-pointer disabled:opacity-60"
                      >
                        <ShieldCheck className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF] shrink-0" strokeWidth={2} />
                        <span>{submittingUnblock ? 'Kaldırılıyor...' : 'Engeli Kaldır'}</span>
                      </button>
                    )
                  )}
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Server-Enforced Waiting / Extension / 5-Min Warning Banners */}
        <div className="relative z-20 px-3.5 space-y-2 shrink-0">
          {!chatEnabled && (
            <div
              role="status"
              data-testid="chat-maintenance-banner"
              className="mt-2.5 rounded-2xl bg-amber-50/95 dark:bg-amber-500/14 backdrop-blur-md border border-amber-300/80 dark:border-amber-400/35 px-3.5 py-2.5 flex items-start gap-2 text-[11.5px] font-medium text-amber-900 dark:text-amber-100 leading-snug"
            >
              <AlertTriangle
                className="w-4 h-4 text-amber-600 dark:text-amber-300 shrink-0 mt-0.5"
                strokeWidth={2.2}
                aria-hidden="true"
              />
              <span>{chatDisabledNotice}</span>
            </div>
          )}

          {!readOnlyBanner && timerState.phase === 'waiting_for_partner' && (
            <div
              role="status"
              data-testid="chat-timer-waiting-banner"
              className="mt-2.5 mx-auto w-fit max-w-full rounded-2xl sm:rounded-full bg-white/90 dark:bg-[#121829]/90 backdrop-blur-md border border-cyan-200/80 dark:border-[#00E5FF]/30 px-3.5 py-1.5 flex items-center gap-2 text-[11.5px] font-medium text-slate-600 dark:text-[#CBD5E1] leading-snug"
            >
              <Clock
                className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF] shrink-0"
                strokeWidth={2.2}
                aria-hidden="true"
              />
              <span>Karşı taraf sohbete girince 10 dakikalık süre başlayacak.</span>
            </div>
          )}

          {!isChatLocked && miniGames.activeWaitingGame && (
            <ChatMiniGamePinnedBanner
              game={miniGames.activeWaitingGame}
              currentUserId={currentUserId}
              partnerId={activeMatch.profileId}
              matchUserAId={miniGames.userAId}
              isUserA={miniGames.isUserA}
              cancelling={miniGames.cancelling}
              onOpen={() => miniGames.openSpecificGame(miniGames.activeWaitingGame!.id)}
              onCancel={() => void miniGames.cancelGame(miniGames.activeWaitingGame!.id)}
            />
          )}

          {!isChatLocked &&
            Boolean(activeMatch.timerStartedAt) &&
            timerState.extensionState === 'partner_requested' && (
              <div
                role="status"
                data-testid="chat-extension-partner-banner"
                className="mt-2.5 rounded-2xl bg-cyan-50/95 dark:bg-[#0F2438]/90 backdrop-blur-md border border-cyan-300 dark:border-[#00E5FF]/45 px-3 py-2.5 flex items-center justify-between gap-2.5 animate-toast-enter"
              >
                <p className="text-[11.5px] font-semibold text-slate-900 dark:text-[#F8FAFC] leading-snug">
                  Karşı taraf +10 dk süre uzatmak istiyor
                </p>
                <button
                  type="button"
                  disabled={requestingExtension}
                  data-testid="chat-extension-approve-btn"
                  onClick={() => void handleTriggerExtension()}
                  className="min-h-[34px] px-3 rounded-xl border-0 bg-neon-gradient bg-no-repeat bg-origin-border bg-clip-border overflow-hidden text-white text-[11.5px] font-bold whitespace-nowrap cursor-pointer shrink-0 disabled:opacity-60"
                >
                  {requestingExtension ? 'Onaylanıyor...' : 'Onayla (+10 dk)'}
                </button>
              </div>
            )}

          {!isChatLocked &&
            Boolean(activeMatch.timerStartedAt) &&
            timerState.extensionState === 'waiting_for_partner' && (
              <div
                role="status"
                data-testid="chat-extension-waiting-pill"
                className="mt-2.5 mx-auto w-fit max-w-full rounded-2xl sm:rounded-full bg-white/90 dark:bg-[#121829]/90 backdrop-blur-md border border-violet-200 dark:border-[#8B5CF6]/40 px-3.5 py-1.5 text-[11px] font-semibold text-violet-700 dark:text-[#C4B5FD] text-center"
              >
                Uzatma isteği gönderildi · Onay bekleniyor
              </div>
            )}

          {!isChatLocked &&
            Boolean(activeMatch.timerStartedAt) &&
            timerState.extensionState === 'already_extended' && (
              <div
                role="status"
                data-testid="chat-extension-completed-pill"
                className="mt-2 mx-auto w-fit rounded-full bg-emerald-50/95 dark:bg-emerald-500/12 backdrop-blur-md border border-emerald-200 dark:border-emerald-400/35 px-3 py-1 inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300"
              >
                <Check className="w-3.5 h-3.5 shrink-0" strokeWidth={2.5} aria-hidden="true" />
                <span>Süre uzatıldı</span>
              </div>
            )}

          {!isChatLocked &&
            Boolean(activeMatch.timerStartedAt) &&
            !activeMatch.extendedOnce &&
            timerState.extensionState === 'can_request' && (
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
                  <span>{requestingExtension ? 'Gönderiliyor...' : '+10 dk Uzat'}</span>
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

          {/* Pinned Message Bar */}
          {activePinnedMessage && (
            <div
              data-testid="chat-pinned-bar"
              className="mt-2 rounded-2xl bg-white/95 dark:bg-[#121829]/95 backdrop-blur-md border border-slate-200 dark:border-white/12 px-3 py-2 flex items-center gap-2.5"
            >
              <button
                type="button"
                data-testid="chat-pinned-bar-jump"
                onClick={() => handleScrollToMessage(activePinnedMessage.id)}
                className="flex-1 min-w-0 flex items-center gap-2 text-left cursor-pointer"
              >
                <Pin
                  className={`w-3.5 h-3.5 shrink-0 ${activeThemePreset.pinBannerAccentClass}`}
                  strokeWidth={2.2}
                />
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500 dark:text-[#94A3B8] leading-none">
                    Sabitlenen Mesaj
                  </p>
                  <p className="text-xs font-medium text-slate-800 dark:text-[#F1F5F9] truncate mt-0.5">
                    {activePinnedMessage.text}
                  </p>
                </div>
              </button>
              {onTogglePinMessage && !isChatLocked && (
                <button
                  type="button"
                  data-testid="chat-pinned-bar-unpin"
                  disabled={togglingPinId === activePinnedMessage.id}
                  onClick={() => void handleTogglePin(activePinnedMessage)}
                  aria-label="Sabitlemeyi kaldır"
                  title="Sabitlemeyi kaldır"
                  className="w-7 h-7 rounded-lg hover:bg-slate-100 dark:hover:bg-white/10 text-slate-500 hover:text-slate-800 dark:text-[#94A3B8] dark:hover:text-white flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-50"
                >
                  <PinOff className="w-3.5 h-3.5" strokeWidth={2.1} />
                </button>
              )}
            </div>
          )}
        </div>

        {/* Scrollable Message Canvas */}
        <div className="relative z-10 flex-1 min-h-0 flex flex-col">
          <div
            ref={scrollRef}
            data-testid="chat-messages-scroll-container"
            onScroll={handleScrollCanvas}
            onWheel={handleUserScrollGesture}
            onTouchStart={handleUserScrollGesture}
            className="flex-1 min-h-0 overflow-x-hidden overflow-y-auto overscroll-contain px-3.5 py-3"
          >
            {/* Compact Shield-Icon Safety Banner (Rotating Tips + Expandable "Detay" + One-Tap "Bildir") */}
            <div
              data-testid="chat-safety-shield-banner"
              className="mb-3 rounded-2xl bg-white/90 dark:bg-[#121829]/85 backdrop-blur-md border border-slate-200/85 dark:border-white/[0.1] px-3 py-2 text-left transition-all"
            >
              <div className="flex items-center gap-2.5">
                <div className="w-7 h-7 rounded-xl bg-cyan-50 dark:bg-[#00E5FF]/12 border border-cyan-200/80 dark:border-[#00E5FF]/25 flex items-center justify-center shrink-0">
                  <ShieldCheck
                    className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF]"
                    strokeWidth={2.2}
                    aria-hidden="true"
                  />
                </div>
                <p
                  data-testid="chat-safety-banner-tip"
                  className="flex-1 min-w-0 text-[11px] font-medium text-slate-700 dark:text-[#E2E8F0] leading-snug"
                >
                  {rotatingSafetyTip}
                </p>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    data-testid="chat-safety-banner-detail-toggle"
                    aria-expanded={safetyBannerExpanded}
                    onClick={() => setSafetyBannerExpanded((prev) => !prev)}
                    className="h-7 px-2 rounded-lg text-[11px] font-semibold text-cyan-700 dark:text-[#00E5FF] hover:bg-cyan-50 dark:hover:bg-[#00E5FF]/12 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {safetyBannerExpanded ? 'Kapat' : 'Detay'}
                  </button>
                  {onReportUser && (
                    <button
                      type="button"
                      data-testid="chat-safety-banner-report-btn"
                      onClick={handleOpenReportModal}
                      className="h-7 px-2 rounded-lg text-[11px] font-semibold text-rose-600 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-500/12 transition-colors inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                    >
                      <Flag className="w-3 h-3 shrink-0" strokeWidth={2.2} aria-hidden="true" />
                      <span>Bildir</span>
                    </button>
                  )}
                </div>
              </div>

              {safetyBannerExpanded && (
                <div
                  data-testid="chat-safety-banner-details"
                  className="mt-2.5 pt-2.5 border-t border-slate-200/80 dark:border-white/[0.08] space-y-2 animate-toast-enter"
                >
                  <ul className="space-y-1.5 text-[11px] text-slate-600 dark:text-[#CBD5E1] leading-relaxed">
                    {CHAT_SAFETY_DETAIL_BULLETS.map((bullet) => {
                      const colonIdx = bullet.indexOf(':');
                      const prefix = colonIdx > 0 ? bullet.slice(0, colonIdx + 1) : '';
                      const rest = colonIdx > 0 ? bullet.slice(colonIdx + 1).trim() : bullet;
                      return (
                        <li key={bullet} className="flex items-start gap-1.5">
                          <span
                            aria-hidden="true"
                            className="text-cyan-600 dark:text-[#00E5FF] font-bold mt-[1px]"
                          >
                            •
                          </span>
                          <span>
                            {prefix ? (
                              <>
                                <strong className="font-semibold text-slate-800 dark:text-[#F1F5F9]">
                                  {prefix}
                                </strong>{' '}
                                {rest}
                              </>
                            ) : (
                              rest
                            )}
                          </span>
                        </li>
                      );
                    })}
                  </ul>

                  <div className="pt-1.5 border-t border-slate-200/70 dark:border-white/[0.06] flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-[11px] font-medium text-slate-500 dark:text-[#94A3B8]">
                      Şüpheli bir durum mu var?
                    </span>
                    <div className="flex items-center gap-1.5">
                      {onReportUser && (
                        <button
                          type="button"
                          data-testid="chat-safety-banner-expanded-report-btn"
                          onClick={handleOpenReportModal}
                          className="h-7 px-2.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer"
                        >
                          <Flag className="w-3 h-3 shrink-0" strokeWidth={2.3} aria-hidden="true" />
                          <span>Bildir</span>
                        </button>
                      )}
                      <button
                        type="button"
                        data-testid="chat-safety-banner-close-btn"
                        onClick={() => setSafetyBannerExpanded(false)}
                        className="h-7 px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200/80 dark:bg-white/[0.08] dark:hover:bg-white/12 text-[11px] font-semibold text-slate-700 dark:text-[#E2E8F0] transition-colors cursor-pointer"
                      >
                        Kapat
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>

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
                    onClick={handleOpenBlockModal}
                    className="text-xs font-semibold text-amber-700 dark:text-[#F59E0B] underline underline-offset-2 cursor-pointer"
                  >
                    Kullanıcıyı Engelle
                  </button>
                </div>
              </div>
            )}

            {/* Cleared-Chat Empty State Hint (keeps chat open for future messages) */}
            {visibleMessages.length === 0 && activeClearedAtMs !== null && !isChatEnded && (
              <div
                data-testid="chat-cleared-empty-hint"
                className="my-4 mx-auto max-w-[300px] rounded-2xl bg-white/80 dark:bg-[#121829]/75 border border-slate-200/80 dark:border-white/[0.08] px-4 py-3 text-center"
              >
                <p className="text-[11.5px] font-medium text-slate-600 dark:text-[#94A3B8] leading-relaxed">
                  Sohbet geçmişin temizlendi. Yeni mesajlar burada görünecek.
                </p>
              </div>
            )}

            {/* Smart Grouped Messages (Memoized so typing/presence/timer ticks never re-render bubbles) */}
            <ChatMessageList
              groupedMessages={groupedMessages}
              visibleMessages={visibleMessages}
              currentUserId={currentUserId}
              activeDisplayName={activeDisplayName}
              activeThemePreset={activeThemePreset}
              isChatLocked={isChatLocked}
              hasBlockingModalOpen={Boolean(
                actionMessage ||
                  editingMessage ||
                  deletingMessage ||
                  pendingLinkWarning ||
                  blockModalOpen ||
                  endChatModalOpen ||
                  listDeleteTarget ||
                  profileModalTarget ||
                  themeMenuOpen ||
                  menuOpen
              )}
              highlightedMessageId={highlightedMessageId}
              mineAuthorAvatar={mineAuthorAvatar}
              peerAuthorAvatar={peerAuthorAvatar}
              receiverSafetyWarnings={receiverSafetyWarnings}
              dismissedReceiverWarnings={dismissedReceiverWarnings}
              onDismissSafetyWarning={handleDismissReceiverSafetyWarning}
              onOpenActions={handleOpenMessageActions}
              onReplyMessage={handleStartReplyMessage}
              onJumpToMessage={handleScrollToMessage}
              onOpenLinkWarning={handleOpenLinkWarning}
            />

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

        {/* One-Handed iOS WhatsApp-inspired Glossy Composer Bar OR Locked Expiry Banner */}
        <footer
          data-testid="active-chat-footer"
          className={`chat-ios-glass-composer relative z-30 px-3 pt-2 shrink-0 space-y-2 ${
            chatViewport.isKeyboardOpen
              ? 'pb-0'
              : 'pb-[max(10px,env(safe-area-inset-bottom))]'
          }`}
        >
          {readOnlyBanner ? (
            <div
              role="status"
              data-testid="chat-readonly-status-banner"
              data-readonly-reason={readOnlyBanner.reason}
              className="rounded-2xl bg-white/95 dark:bg-[#121829]/95 border border-slate-200 dark:border-white/12 px-3.5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
            >
              <div className="flex items-start sm:items-center gap-2.5 min-w-0">
                {readOnlyBanner.reason === 'blocked_by_other' ||
                readOnlyBanner.reason === 'blocked_by_me' ? (
                  <Ban
                    className="w-4 h-4 text-slate-500 dark:text-[#94A3B8] shrink-0 mt-0.5 sm:mt-0"
                    strokeWidth={2.1}
                    aria-hidden="true"
                  />
                ) : readOnlyBanner.reason === 'expired' ? (
                  <Clock
                    className="w-4 h-4 text-slate-500 dark:text-[#94A3B8] shrink-0 mt-0.5 sm:mt-0"
                    strokeWidth={2.1}
                    aria-hidden="true"
                  />
                ) : (
                  <Lock
                    className="w-4 h-4 text-slate-500 dark:text-[#94A3B8] shrink-0 mt-0.5 sm:mt-0"
                    strokeWidth={2.1}
                    aria-hidden="true"
                  />
                )}
                <span className="text-xs font-semibold text-slate-700 dark:text-[#E2E8F0] leading-snug">
                  {readOnlyBanner.message}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {readOnlyBanner.reason === 'blocked_by_me' && onUnblockUser && (
                  <button
                    type="button"
                    data-testid="chat-readonly-unblock-btn"
                    disabled={submittingUnblock}
                    onClick={() => void handleTriggerUnblock()}
                    className="min-h-[36px] px-3.5 rounded-xl bg-cyan-50 hover:bg-cyan-100 text-cyan-800 dark:bg-[#00E5FF]/14 dark:hover:bg-[#00E5FF]/22 dark:text-[#67E8F9] border border-cyan-200 dark:border-[#00E5FF]/30 text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-60"
                  >
                    <span>{submittingUnblock ? 'Kaldırılıyor...' : 'Engeli Kaldır'}</span>
                  </button>
                )}
                {onDeleteChat && (
                  <button
                    type="button"
                    data-testid="chat-readonly-delete-btn"
                    onClick={handleOpenDeleteChatFromActiveMenu}
                    className="min-h-[36px] px-3.5 rounded-xl bg-slate-100 hover:bg-red-50 text-slate-700 hover:text-red-600 dark:bg-white/[0.08] dark:hover:bg-[#EF4444]/18 dark:text-[#E2E8F0] dark:hover:text-[#F87171] border border-slate-200 dark:border-white/10 text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5 shrink-0" strokeWidth={2.1} aria-hidden="true" />
                    <span>Sohbeti Sil</span>
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              {editingMessage && (
                <form
                  onSubmit={(e) => void handleSaveEditMessage(e)}
                  data-testid="chat-inline-edit-bar"
                  className="rounded-2xl bg-white dark:bg-[#11162B] border border-cyan-300 dark:border-[#00E5FF]/40 p-2.5 space-y-2 animate-toast-enter"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-cyan-700 dark:text-[#00E5FF]">
                      <Pencil className="w-3.5 h-3.5" strokeWidth={2.2} />
                      <span>Mesajı Düzenle</span>
                    </span>
                    <button
                      type="button"
                      data-testid="chat-edit-cancel-btn"
                      onClick={() => {
                        setEditingMessage(null);
                        setEditDraft('');
                        setEditError(null);
                      }}
                      aria-label="Düzenlemeyi iptal et"
                      className="w-6 h-6 rounded-lg hover:bg-slate-100 dark:hover:bg-white/10 text-slate-500 dark:text-[#94A3B8] flex items-center justify-center cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" strokeWidth={2.2} />
                    </button>
                  </div>

                  <textarea
                    ref={editTextareaRef}
                    rows={2}
                    maxLength={MAX_EDIT_MESSAGE_LENGTH}
                    data-testid="chat-edit-textarea"
                    value={editDraft}
                    onChange={(e) => {
                      setEditDraft(e.target.value.slice(0, MAX_EDIT_MESSAGE_LENGTH));
                      if (editError) setEditError(null);
                    }}
                    disabled={savingEdit}
                    placeholder="Mesajını düzenle..."
                    className="w-full max-h-[128px] overflow-y-auto rounded-xl bg-slate-50 dark:bg-[#0B0F1F] border border-slate-200 dark:border-white/12 px-3 py-2 text-sm text-slate-900 dark:text-[#F8FAFC] placeholder:text-slate-400 dark:placeholder:text-[#94A3B8]/55 focus:outline-none focus:border-cyan-500 dark:focus:border-[#00E5FF] resize-none"
                  />

                  {editError && (
                    <p
                      role="alert"
                      data-testid="chat-edit-error"
                      className="text-[11px] font-medium text-red-700 dark:text-[#FCA5A5]"
                    >
                      {editError}
                    </p>
                  )}

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10.5px] text-slate-400 dark:text-[#94A3B8] tabular-nums">
                      {editDraft.length}/{MAX_EDIT_MESSAGE_LENGTH}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingMessage(null);
                          setEditDraft('');
                          setEditError(null);
                        }}
                        className="min-h-[32px] px-3 rounded-xl bg-slate-100 dark:bg-white/[0.08] text-xs font-semibold text-slate-700 dark:text-[#CBD5E1] cursor-pointer"
                      >
                        İptal
                      </button>
                      <button
                        type="submit"
                        data-testid="chat-edit-save-btn"
                        disabled={savingEdit || !editDraft.trim()}
                        className="min-h-[32px] px-3.5 rounded-xl border-0 bg-neon-gradient bg-no-repeat bg-origin-border bg-clip-border overflow-hidden text-xs font-bold text-white cursor-pointer disabled:opacity-55"
                      >
                        {savingEdit ? 'Kaydediliyor...' : 'Kaydet'}
                      </button>
                    </div>
                  </div>
                </form>
              )}

              {replyingTo && !editingMessage && (
                <div
                  data-testid="chat-reply-preview-bar"
                  className="rounded-2xl bg-white/95 dark:bg-[#11162B]/95 border border-cyan-200 dark:border-[#00E5FF]/35 px-3 py-2 flex items-center justify-between gap-2 animate-toast-enter"
                >
                  <div className="min-w-0 flex-1 border-l-2 border-cyan-500 dark:border-[#00E5FF] pl-2.5">
                    <p className="text-[10.5px] font-bold text-cyan-700 dark:text-[#00E5FF] truncate">
                      {replyingTo.senderId === currentUserId ? 'Sen' : activeDisplayName} yanıtlanıyor
                    </p>
                    <p className="text-xs text-slate-600 dark:text-[#CBD5E1] truncate mt-0.5">
                      {replyingTo.isDeleted ? 'Bu mesaj silindi' : replyingTo.text}
                    </p>
                  </div>
                  <button
                    type="button"
                    data-testid="chat-reply-cancel-btn"
                    onClick={() => setReplyingTo(null)}
                    aria-label="Yanıtlamayı iptal et"
                    className="w-7 h-7 rounded-lg hover:bg-slate-100 dark:hover:bg-white/10 text-slate-500 dark:text-[#94A3B8] flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" strokeWidth={2.2} />
                  </button>
                </div>
              )}

              {(() => {
                const draftWarning =
                  liveDraftSafety && !liveDraftSafety.blocked ? liveDraftSafety.warning : null;
                const draftWarningKey = draftWarning
                  ? `${activeMatch.id}:${draftWarning.category}`
                  : null;
                const activeSenderWarning =
                  draftWarning && draftWarningKey !== dismissedDraftWarningKey
                    ? draftWarning
                    : sentSafetyReminder;

                if (moderationError || !activeSenderWarning) return null;

                const isBlackmailWarning = activeSenderWarning.category === 'blackmail';
                return (
                  <div
                    role="status"
                    data-testid="chat-sender-safety-warning"
                    data-safety-category={activeSenderWarning.category}
                    className={`rounded-xl border px-3 py-2 flex items-start gap-2 animate-toast-enter ${
                      isBlackmailWarning
                        ? 'bg-red-50/95 dark:bg-[#EF4444]/14 border-red-200 dark:border-[#EF4444]/40 text-red-800 dark:text-[#FECACA]'
                        : 'bg-amber-50/95 dark:bg-[#F59E0B]/14 border-amber-200 dark:border-[#F59E0B]/40 text-amber-900 dark:text-[#FDE68A]'
                    }`}
                  >
                    {isBlackmailWarning ? (
                      <ShieldAlert
                        className="w-3.5 h-3.5 text-red-600 dark:text-[#FCA5A5] shrink-0 mt-0.5"
                        strokeWidth={2.2}
                        aria-hidden="true"
                      />
                    ) : (
                      <AlertTriangle
                        className="w-3.5 h-3.5 text-amber-600 dark:text-[#F59E0B] shrink-0 mt-0.5"
                        strokeWidth={2.2}
                        aria-hidden="true"
                      />
                    )}
                    <p className="flex-1 min-w-0 text-[11px] font-medium leading-snug">
                      {activeSenderWarning.senderMessage}
                    </p>
                    <button
                      type="button"
                      data-testid="chat-sender-safety-dismiss"
                      onClick={() => {
                        if (draftWarning && draftWarningKey) {
                          setDismissedDraftWarningKey(draftWarningKey);
                        } else {
                          setSentSafetyReminder(null);
                        }
                      }}
                      aria-label="Güvenlik hatırlatmasını kapat"
                      className="w-5 h-5 rounded-md hover:bg-black/5 dark:hover:bg-white/10 flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <X className="w-3 h-3" strokeWidth={2.2} />
                    </button>
                  </div>
                );
              })()}

              {moderationError && (
                <p
                  role="alert"
                  data-testid="chat-moderation-error"
                  className="text-[11px] font-medium text-red-700 dark:text-[#FCA5A5] bg-red-50 dark:bg-[#EF4444]/12 border border-red-200 dark:border-[#EF4444]/35 rounded-xl px-3 py-1.5"
                >
                  {moderationError}
                </p>
              )}

              {/* Floating iOS Glossy Pill Composer */}
              <form
                onSubmit={(e) => void handleSubmit(e)}
                className={`chat-ios-glass-pill flex items-end gap-1.5 rounded-[26px] p-1.5 pl-3.5 ${
                  chatViewport.isKeyboardOpen ? 'mb-1.5' : ''
                }`}
              >
                {/* Auto-growing Textarea (up to 5 lines / 128px with scroll, 16px prevents iOS Safari auto-zoom, stays enabled during send so mobile keyboard stays open) */}
                <textarea
                  ref={textareaRef}
                  rows={1}
                  enterKeyHint="send"
                  maxLength={MAX_CHAT_MESSAGE_LENGTH}
                  data-testid="chat-message-input"
                  value={draft}
                  onKeyDown={handleTextareaKeyDown}
                  onFocus={() => {
                    syncVisualViewport();
                    window.requestAnimationFrame(() => scrollToBottom(false));
                  }}
                  onChange={(e) => {
                    const nextVal = e.target.value.slice(0, MAX_CHAT_MESSAGE_LENGTH);
                    setDraft(nextVal);
                    if (moderationError) setModerationError(null);
                    if (nextVal.trim().length > 0) {
                      onUserTyping?.(activeMatch.id);
                    } else {
                      onStopTyping?.(activeMatch.id);
                    }
                  }}
                  onBlur={() => onStopTyping?.(activeMatch.id)}
                  disabled={isChatLocked}
                  placeholder={
                    !chatEnabled
                      ? 'Sohbet geçici olarak bakımda'
                      : isPeerSuspended
                        ? 'Sohbet kilitlendi'
                        : 'Mesaj yaz...'
                  }
                  aria-label="Mesaj yaz"
                  className="flex-1 min-w-0 max-h-[128px] overflow-y-auto bg-transparent py-2 px-1 text-[16px] leading-snug text-slate-900 dark:text-[#F8FAFC] placeholder:text-slate-400 dark:placeholder:text-[#94A3B8]/60 focus:outline-none resize-none disabled:opacity-50"
                />

                {/* Glowing Neon Send Button (preventDefault on pointer/mouse down keeps mobile keyboard open) */}
                <button
                  type="submit"
                  data-testid="chat-send-btn"
                  disabled={!canSend}
                  onMouseDown={(e) => e.preventDefault()}
                  onPointerDown={(e) => e.preventDefault()}
                  aria-label="Mesaj gönder"
                  className={`w-10 h-10 rounded-full flex items-center justify-center transition-all shrink-0 ${
                    canSend
                      ? 'border-0 bg-neon-gradient bg-no-repeat bg-origin-border bg-clip-border overflow-hidden hover:brightness-110 text-white cursor-pointer'
                      : 'bg-slate-100 dark:bg-white/[0.06] text-slate-400 dark:text-[#64748B] cursor-not-allowed'
                  }`}
                >
                  <Send className="w-4 h-4 -ml-0.5" strokeWidth={2.3} />
                </button>
              </form>
            </>
          )}
        </footer>

        {/* Mobile-Friendly Message Action Sheet */}
        {actionMessage && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="chat-msg-action-title"
            data-testid="chat-msg-action-sheet"
            onClick={() => setActionMessage(null)}
            className="absolute inset-0 lg:fixed z-[94] bg-slate-900/45 dark:bg-black/75 backdrop-blur-sm flex items-end sm:items-center lg:items-center lg:justify-center justify-center p-3 lg:p-6"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-[392px] lg:max-w-lg rounded-3xl lg:rounded-2xl lg:my-auto bg-white dark:bg-[#0D101D] border border-slate-200 dark:border-white/12 overflow-hidden animate-toast-enter"
            >
              <div className="px-4 py-3 border-b border-slate-200/80 dark:border-white/[0.08] flex items-center justify-between gap-2">
                <h2
                  id="chat-msg-action-title"
                  className="text-xs font-bold text-slate-600 dark:text-[#CBD5E1] truncate"
                >
                  {actionMessage.text || 'Mesaj Seçenekleri'}
                </h2>
                <button
                  type="button"
                  onClick={() => setActionMessage(null)}
                  aria-label="Kapat"
                  className="w-8 h-8 rounded-full bg-slate-100 dark:bg-white/[0.06] text-slate-500 dark:text-[#94A3B8] flex items-center justify-center cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-2 space-y-1">
                <button
                  type="button"
                  data-testid="chat-msg-action-reply"
                  onClick={() => handleStartReplyMessage(actionMessage)}
                  className="w-full min-h-[44px] px-3.5 rounded-2xl flex items-center gap-3 text-left text-xs font-semibold text-slate-800 dark:text-[#F8FAFC] hover:bg-slate-100 dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
                >
                  <Reply className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF] shrink-0" strokeWidth={2.1} />
                  <span>Yanıtla</span>
                </button>

                {actionMessage.text && actionMessage.text.trim().length > 0 && (
                  <button
                    type="button"
                    data-testid="chat-msg-action-copy"
                    onClick={() => void handleCopyMessage(actionMessage)}
                    className="w-full min-h-[44px] px-3.5 rounded-2xl flex items-center gap-3 text-left text-xs font-semibold text-slate-800 dark:text-[#F8FAFC] hover:bg-slate-100 dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
                  >
                    <Copy className="w-4 h-4 text-slate-500 dark:text-[#94A3B8] shrink-0" strokeWidth={2.1} />
                    <span>Kopyala</span>
                  </button>
                )}

                {actionMessage.senderId === currentUserId && onEditMessage && (
                  <button
                    type="button"
                    data-testid="chat-msg-action-edit"
                    onClick={() => handleStartEditMessage(actionMessage)}
                    className="w-full min-h-[44px] px-3.5 rounded-2xl flex items-center gap-3 text-left text-xs font-semibold text-slate-800 dark:text-[#F8FAFC] hover:bg-slate-100 dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
                  >
                    <Pencil className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF] shrink-0" strokeWidth={2.1} />
                    <span>Düzenle</span>
                  </button>
                )}

                {onTogglePinMessage && (
                  <button
                    type="button"
                    data-testid="chat-msg-action-pin"
                    onClick={() => void handleTogglePin(actionMessage)}
                    className="w-full min-h-[44px] px-3.5 rounded-2xl flex items-center gap-3 text-left text-xs font-semibold text-slate-800 dark:text-[#F8FAFC] hover:bg-slate-100 dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
                  >
                    {actionMessage.isPinned ? (
                      <>
                        <PinOff className="w-4 h-4 text-amber-600 dark:text-amber-300 shrink-0" strokeWidth={2.1} />
                        <span>Sabitlemeyi Kaldır</span>
                      </>
                    ) : (
                      <>
                        <Pin className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF] shrink-0" strokeWidth={2.1} />
                        <span>Sabitle</span>
                      </>
                    )}
                  </button>
                )}

                {actionMessage.senderId === currentUserId && onDeleteMessage && (
                  <button
                    type="button"
                    data-testid="chat-msg-action-delete"
                    onClick={() => {
                      const target = actionMessage;
                      setActionMessage(null);
                      setDeletingMessage(target);
                    }}
                    className="w-full min-h-[44px] px-3.5 rounded-2xl flex items-center gap-3 text-left text-xs font-semibold text-red-600 dark:text-[#F87171] hover:bg-red-50 dark:hover:bg-[#EF4444]/15 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4 text-red-600 dark:text-[#EF4444] shrink-0" strokeWidth={2.1} />
                    <span>Sil</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* In-App Link Security Warning Modal */}
        {pendingLinkWarning && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="chat-link-warning-title"
            data-testid="chat-link-warning-modal"
            onClick={() => setPendingLinkWarning(null)}
            className="absolute inset-0 lg:fixed z-[97] bg-slate-900/55 dark:bg-black/80 backdrop-blur-sm flex items-end sm:items-center lg:items-center lg:justify-center justify-center p-3 lg:p-6"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-[392px] lg:max-w-lg rounded-3xl lg:rounded-2xl lg:my-auto bg-white dark:bg-[#0D101D] border border-amber-300 dark:border-amber-500/40 overflow-hidden animate-toast-enter"
            >
              <div className="px-4 py-3.5 border-b border-slate-200/80 dark:border-white/[0.08] flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                      pendingLinkWarning.isHighRisk
                        ? 'bg-red-50 dark:bg-[#EF4444]/18 border border-red-200 dark:border-[#EF4444]/40'
                        : 'bg-amber-50 dark:bg-amber-500/18 border border-amber-200 dark:border-amber-500/40'
                    }`}
                  >
                    <AlertTriangle
                      className={`w-4 h-4 ${
                        pendingLinkWarning.isHighRisk
                          ? 'text-red-600 dark:text-[#F87171]'
                          : 'text-amber-600 dark:text-[#FBBF24]'
                      }`}
                      strokeWidth={2.2}
                    />
                  </div>
                  <h2
                    id="chat-link-warning-title"
                    className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC] truncate"
                  >
                    Güvenlik Uyarısı
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setPendingLinkWarning(null)}
                  aria-label="Kapat"
                  className="w-8 h-8 rounded-full bg-slate-100 dark:bg-white/[0.06] text-slate-500 dark:text-[#94A3B8] flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 space-y-3.5">
                <p className="text-xs text-slate-700 dark:text-[#E2E8F0] leading-relaxed">
                  Güvenlik Uyarısı: Bu bağlantı dolandırıcılık, sahte giriş veya virüs/zararlı dosya
                  riski taşıyabilir. Güvenmediğin bağlantıları açma.
                </p>

                <div className="rounded-xl bg-slate-100 dark:bg-[#11162B] border border-slate-200 dark:border-white/10 px-3 py-2 text-[11.5px] font-mono text-slate-700 dark:text-[#CBD5E1] break-all">
                  {pendingLinkWarning.href}
                </div>

                {pendingLinkWarning.isHighRisk && pendingLinkWarning.reasons.length > 0 && (
                  <div
                    role="alert"
                    data-testid="chat-link-high-risk-banner"
                    className="rounded-xl bg-red-50 dark:bg-[#EF4444]/15 border border-red-200 dark:border-[#EF4444]/40 px-3 py-2.5 space-y-1"
                  >
                    <p className="text-[11px] font-bold text-red-700 dark:text-[#FCA5A5]">
                      Yüksek Riskli Bağlantı Tespit Edildi
                    </p>
                    {pendingLinkWarning.reasons.map((reason) => (
                      <p key={reason} className="text-[11px] text-red-700/90 dark:text-[#FECACA]">
                        • {reason}
                      </p>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2.5 pt-1">
                  <button
                    type="button"
                    data-testid="chat-link-warning-cancel"
                    onClick={() => setPendingLinkWarning(null)}
                    className="min-h-[44px] rounded-2xl bg-slate-100 hover:bg-slate-200/80 dark:bg-white/[0.08] dark:hover:bg-white/12 border border-slate-200 dark:border-white/10 text-xs font-bold text-slate-800 dark:text-[#F8FAFC] cursor-pointer"
                  >
                    Vazgeç
                  </button>
                  {(() => {
                    const safeHref = sanitizeExternalHttpUrl(pendingLinkWarning.href);
                    if (!safeHref) {
                      return (
                        <span
                          data-testid="chat-link-warning-invalid"
                          className="min-h-[44px] rounded-2xl px-3 flex items-center justify-center text-xs font-bold text-slate-500 dark:text-[#94A3B8] bg-slate-100 dark:bg-white/[0.06] border border-slate-200 dark:border-white/10 select-none"
                        >
                          Geçersiz Bağlantı
                        </span>
                      );
                    }
                    return (
                      <a
                        href={safeHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        data-testid="chat-link-warning-open"
                        onClick={() => setPendingLinkWarning(null)}
                        className={`min-h-[44px] rounded-2xl px-3 flex items-center justify-center gap-1.5 text-xs font-bold text-white transition-colors ${
                          pendingLinkWarning.isHighRisk
                            ? 'bg-[#EF4444] hover:bg-[#DC2626]'
                            : 'bg-amber-600 hover:bg-amber-700'
                        }`}
                      >
                        <span>Riski Anlıyorum, Aç</span>
                        <ExternalLink className="w-3.5 h-3.5 shrink-0" strokeWidth={2.2} />
                      </a>
                    );
                  })()}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Delete Message Confirmation Modal */}
        {deletingMessage && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="chat-delete-msg-modal-title"
            data-testid="chat-delete-msg-modal"
            className="absolute inset-0 lg:fixed z-[96] bg-slate-900/45 dark:bg-black/75 backdrop-blur-sm flex items-end sm:items-center lg:items-center lg:justify-center justify-center p-3 lg:p-6"
          >
            <div className="w-full max-w-[392px] lg:max-w-lg rounded-3xl lg:rounded-2xl lg:my-auto bg-white dark:bg-[#0D101D] border border-slate-200 dark:border-white/12 overflow-hidden animate-toast-enter">
              <div className="px-4 py-3.5 border-b border-slate-200/80 dark:border-white/[0.08] flex items-center justify-between gap-2">
                <h2
                  id="chat-delete-msg-modal-title"
                  className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC]"
                >
                  Mesajı Sil
                </h2>
                <button
                  type="button"
                  onClick={() => setDeletingMessage(null)}
                  aria-label="Kapat"
                  className="w-8 h-8 rounded-full bg-slate-100 dark:bg-white/[0.06] text-slate-500 dark:text-[#94A3B8] flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-4 space-y-4">
                <p className="text-xs text-slate-600 dark:text-[#CBD5E1] leading-relaxed">
                  Bu mesajı silmek istediğine emin misin? Silinen mesaj sohbette &ldquo;Bu mesaj
                  silindi&rdquo; olarak görünür.
                </p>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    data-testid="chat-delete-msg-cancel-btn"
                    onClick={() => setDeletingMessage(null)}
                    className="min-h-[44px] rounded-2xl bg-slate-100 dark:bg-white/[0.07] border border-slate-200 dark:border-white/10 text-xs font-semibold text-slate-700 dark:text-[#F8FAFC] cursor-pointer"
                  >
                    İptal
                  </button>
                  <button
                    type="button"
                    data-testid="chat-delete-msg-confirm-btn"
                    disabled={submittingDelete}
                    onClick={() => void handleConfirmDeleteMessage()}
                    className="min-h-[44px] rounded-2xl bg-[#EF4444] hover:bg-[#DC2626] text-xs font-bold text-white cursor-pointer disabled:opacity-60"
                  >
                    {submittingDelete ? 'Siliniyor...' : 'Sil'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Icebreaker Mini-Games Bottom Sheet */}
        {!isChatLocked && (
          <SectionErrorBoundary
            resetKey={activeMatch.id}
            sectionLabel="Mini oyunlar"
            compact
          >
            <ChatMiniGamesSheet
              controller={miniGames}
              currentUserId={currentUserId}
              partnerId={activeMatch.profileId}
              partnerDisplayName={activeDisplayName}
              latestPartnerMessageAt={latestPartnerMessageAt}
              onPartnerQuestionArrived={onNotify}
              onSendIcebreakerMessage={handleSendMiniGameMessage}
              onWriteCustomQuestion={handleWriteCustomMiniGameQuestion}
            />
          </SectionErrorBoundary>
        )}

        {/* End Chat Confirmation Modal */}
        {endChatModalOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="chat-end-modal-title"
            data-testid="chat-end-modal"
            className="absolute inset-0 lg:fixed z-[95] bg-slate-900/45 dark:bg-black/75 backdrop-blur-sm flex items-end sm:items-center lg:items-center lg:justify-center justify-center p-3 lg:p-6"
          >
            <div className="w-full max-w-[392px] lg:max-w-lg rounded-3xl lg:rounded-2xl lg:my-auto bg-white dark:bg-[#0D101D] border border-slate-200 dark:border-white/12 overflow-hidden animate-toast-enter">
              <div className="px-4 py-3.5 border-b border-slate-200/80 dark:border-white/[0.08] flex items-center justify-between gap-2">
                <h2
                  id="chat-end-modal-title"
                  className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC]"
                >
                  Sohbeti Bitir
                </h2>
                <button
                  type="button"
                  disabled={submittingEndChat}
                  onClick={() => {
                    if (submittingEndChat) return;
                    setEndChatError(null);
                    setEndChatModalOpen(false);
                  }}
                  aria-label="Kapat"
                  className="w-8 h-8 rounded-full bg-slate-100 dark:bg-white/[0.06] text-slate-500 dark:text-[#94A3B8] flex items-center justify-center cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-4 space-y-4">
                <p className="text-xs text-slate-600 dark:text-[#CBD5E1] leading-relaxed">
                  <strong className="text-slate-900 dark:text-[#F8FAFC]">{activeDisplayName}</strong> ile olan
                  sohbetini bitirmek istediğine emin misin? Sohbet her iki taraf için de kalıcı olarak
                  kilitlenir ve yeni mesaj gönderilemez.
                </p>
                {endChatError && (
                  <p
                    role="alert"
                    data-testid="chat-end-error-message"
                    className="rounded-xl bg-rose-50 dark:bg-rose-500/12 border border-rose-200 dark:border-rose-500/35 px-3 py-2 text-xs text-rose-700 dark:text-rose-200 leading-snug"
                  >
                    {endChatError}
                  </p>
                )}
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={submittingEndChat}
                    onClick={() => {
                      if (submittingEndChat) return;
                      setEndChatError(null);
                      setEndChatModalOpen(false);
                    }}
                    className="min-h-[44px] rounded-2xl bg-slate-100 dark:bg-white/[0.07] border border-slate-200 dark:border-white/10 text-xs font-semibold text-slate-700 dark:text-[#F8FAFC] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    İptal
                  </button>
                  <button
                    type="button"
                    data-testid="chat-end-confirm-btn"
                    disabled={submittingEndChat}
                    aria-busy={submittingEndChat}
                    onClick={() => void handleConfirmEndChat()}
                    className="min-h-[44px] rounded-2xl bg-[#EF4444] hover:bg-[#DC2626] text-xs font-bold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 disabled:cursor-wait"
                  >
                    {submittingEndChat && (
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" strokeWidth={2.3} />
                    )}
                    <span>{submittingEndChat ? 'Bitiriliyor...' : 'Sohbeti Bitir'}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Clear Messages Confirmation Modal (per-user clear via clear_match_for_user) */}
        {clearChatTarget && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="chat-active-clear-title"
            data-testid="chat-clear-messages-modal"
            className="absolute inset-0 lg:fixed z-[95] bg-slate-900/45 dark:bg-black/75 backdrop-blur-sm flex items-end sm:items-center lg:items-center lg:justify-center justify-center p-3 lg:p-6"
          >
            <div className="w-full max-w-[392px] lg:max-w-lg rounded-3xl lg:rounded-2xl lg:my-auto bg-white dark:bg-[#0D101D] border border-slate-200 dark:border-white/12 overflow-hidden animate-toast-enter">
              <div className="px-4 py-3.5 border-b border-slate-200/80 dark:border-white/[0.08] flex items-center justify-between gap-2">
                <h2
                  id="chat-active-clear-title"
                  className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC]"
                >
                  Mesajları Temizle
                </h2>
                <button
                  type="button"
                  disabled={submittingClearChat}
                  onClick={() => {
                    if (submittingClearChat) return;
                    setClearChatError(null);
                    setClearChatTarget(null);
                  }}
                  aria-label="Kapat"
                  className="w-8 h-8 rounded-full bg-slate-100 dark:bg-white/[0.06] text-slate-500 dark:text-[#94A3B8] flex items-center justify-center cursor-pointer disabled:opacity-50"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-4 space-y-4">
                <p className="text-xs text-slate-600 dark:text-[#CBD5E1] leading-relaxed">
                  <strong className="text-slate-900 dark:text-[#F8FAFC]">{activeDisplayName}</strong> ile olan
                  mesaj geçmişin yalnızca senin ekranından temizlenecek. Karşı tarafın mesajları silinmez
                  ve sohbet listende kalmaya devam eder.
                </p>
                {clearChatError && (
                  <p
                    role="alert"
                    data-testid="chat-clear-error-message"
                    className="rounded-xl bg-rose-50 dark:bg-rose-500/12 border border-rose-200 dark:border-rose-500/35 px-3 py-2 text-xs text-rose-700 dark:text-rose-200 leading-snug"
                  >
                    {clearChatError}
                  </p>
                )}
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={submittingClearChat}
                    onClick={() => {
                      if (submittingClearChat) return;
                      setClearChatError(null);
                      setClearChatTarget(null);
                    }}
                    className="min-h-[44px] rounded-2xl bg-slate-100 dark:bg-white/[0.07] border border-slate-200 dark:border-white/10 text-xs font-semibold text-slate-700 dark:text-[#F8FAFC] cursor-pointer disabled:opacity-50"
                  >
                    İptal
                  </button>
                  <button
                    type="button"
                    data-testid="chat-clear-messages-confirm-btn"
                    disabled={submittingClearChat}
                    onClick={() => void handleConfirmClearChat()}
                    className="min-h-[44px] rounded-2xl bg-slate-900 hover:bg-slate-800 dark:bg-white/15 dark:hover:bg-white/22 text-xs font-bold text-white cursor-pointer disabled:opacity-60"
                  >
                    {submittingClearChat ? 'Temizleniyor...' : 'Temizle'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Delete Chat Confirmation Modal (removes ONLY from caller's inbox via delete_match_for_user) */}
        {listDeleteTarget && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="chat-active-delete-title"
            data-testid="chat-list-delete-modal"
            className="absolute inset-0 lg:fixed z-[95] bg-slate-900/45 dark:bg-black/75 backdrop-blur-sm flex items-end sm:items-center lg:items-center lg:justify-center justify-center p-3 lg:p-6"
          >
            <div className="w-full max-w-[392px] lg:max-w-lg rounded-3xl lg:rounded-2xl lg:my-auto bg-white dark:bg-[#0D101D] border border-slate-200 dark:border-white/12 overflow-hidden animate-toast-enter">
              <div className="px-4 py-3.5 border-b border-slate-200/80 dark:border-white/[0.08] flex items-center justify-between gap-2">
                <h2
                  id="chat-active-delete-title"
                  className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC]"
                >
                  Sohbeti Sil
                </h2>
                <button
                  type="button"
                  disabled={submittingListDelete}
                  onClick={() => {
                    if (submittingListDelete) return;
                    setListDeleteError(null);
                    setListDeleteTarget(null);
                  }}
                  aria-label="Kapat"
                  className="w-8 h-8 rounded-full bg-slate-100 dark:bg-white/[0.06] text-slate-500 dark:text-[#94A3B8] flex items-center justify-center cursor-pointer disabled:opacity-50"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-4 space-y-4">
                <p className="text-xs text-slate-600 dark:text-[#CBD5E1] leading-relaxed">
                  <strong className="text-slate-900 dark:text-[#F8FAFC]">{activeDisplayName}</strong> ile olan
                  sohbet yalnızca senin sohbet listenden silinecek. Karşı tarafın sohbet listesi
                  etkilenmez.
                </p>
                {listDeleteError && (
                  <p
                    role="alert"
                    data-testid="chat-delete-error-message"
                    className="rounded-xl bg-rose-50 dark:bg-rose-500/12 border border-rose-200 dark:border-rose-500/35 px-3 py-2 text-xs text-rose-700 dark:text-rose-200 leading-snug"
                  >
                    {listDeleteError}
                  </p>
                )}
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    data-testid="chat-list-delete-cancel-btn"
                    disabled={submittingListDelete}
                    onClick={() => {
                      if (submittingListDelete) return;
                      setListDeleteError(null);
                      setListDeleteTarget(null);
                    }}
                    className="min-h-[44px] rounded-2xl bg-slate-100 dark:bg-white/[0.07] border border-slate-200 dark:border-white/10 text-xs font-semibold text-slate-700 dark:text-[#F8FAFC] cursor-pointer disabled:opacity-50"
                  >
                    İptal
                  </button>
                  <button
                    type="button"
                    data-testid="chat-list-delete-confirm-btn"
                    disabled={submittingListDelete}
                    onClick={() => void handleConfirmDeleteChatFromList()}
                    className="min-h-[44px] rounded-2xl bg-[#EF4444] hover:bg-[#DC2626] text-xs font-bold text-white cursor-pointer disabled:opacity-60"
                  >
                    {submittingListDelete ? 'Siliniyor...' : 'Sohbeti Sil'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Report User Modal (wired to Shield Banner "Bildir" and 3-Dot Menu) */}
        {reportModalOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="chat-report-modal-title"
            data-testid="chat-report-modal"
            className="absolute inset-0 lg:fixed z-[96] bg-slate-900/45 dark:bg-black/75 backdrop-blur-sm flex items-end sm:items-center lg:items-center lg:justify-center justify-center p-3 lg:p-6"
          >
            <div className="w-full max-w-[392px] lg:max-w-lg rounded-3xl lg:rounded-2xl lg:my-auto bg-white dark:bg-[#0D101D] border border-slate-200 dark:border-white/12 overflow-hidden animate-toast-enter">
              <div className="px-4 py-3.5 border-b border-slate-200/80 dark:border-white/[0.08] flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-rose-50 dark:bg-rose-500/16 border border-rose-200 dark:border-rose-500/35 flex items-center justify-center shrink-0">
                    <Flag className="w-4 h-4 text-rose-600 dark:text-rose-300" strokeWidth={2.1} />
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
                  disabled={submittingReport}
                  onClick={() => {
                    if (submittingReport) return;
                    setReportError(null);
                    setReportModalOpen(false);
                  }}
                  aria-label="Kapat"
                  className="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.06] dark:hover:bg-white/12 text-slate-500 hover:text-slate-900 dark:text-[#94A3B8] dark:hover:text-white flex items-center justify-center transition-colors cursor-pointer shrink-0 disabled:opacity-50"
                >
                  <X className="w-4 h-4" strokeWidth={2.2} />
                </button>
              </div>

              <div className="p-4 space-y-3.5">
                <p className="text-xs text-slate-600 dark:text-[#CBD5E1] leading-relaxed">
                  <strong className="text-slate-900 dark:text-[#F8FAFC]">{activeDisplayName}</strong> hakkında
                  bildirim sebebini seç. Ekibimiz inceleyecektir.
                </p>

                <div className="space-y-1.5">
                  {CHAT_REPORT_REASONS.map((option) => {
                    const selected = reportReason === option.id;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        data-testid={`chat-report-reason-${option.id}`}
                        onClick={() => setReportReason(option.id)}
                        className={`w-full min-h-[40px] px-3 rounded-xl border text-left text-xs font-semibold flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                          selected
                            ? 'bg-rose-50 border-rose-300 text-rose-800 dark:bg-rose-500/14 dark:border-rose-400/45 dark:text-rose-100'
                            : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100 dark:bg-white/[0.04] dark:border-white/10 dark:text-[#CBD5E1] dark:hover:bg-white/[0.08]'
                        }`}
                      >
                        <span>{option.label}</span>
                        {selected && (
                          <Check className="w-3.5 h-3.5 text-rose-600 dark:text-rose-300 shrink-0" strokeWidth={2.5} />
                        )}
                      </button>
                    );
                  })}
                </div>

                <textarea
                  rows={2}
                  maxLength={280}
                  value={reportNote}
                  onChange={(e) => setReportNote(e.target.value.slice(0, 280))}
                  placeholder="İstersen kısa bir açıklama ekle (isteğe bağlı)..."
                  className="w-full rounded-xl bg-slate-50 dark:bg-[#11162B] border border-slate-200 dark:border-white/12 px-3 py-2 text-xs text-slate-900 dark:text-[#F8FAFC] placeholder:text-slate-400 dark:placeholder:text-[#94A3B8]/60 focus:outline-none focus:border-cyan-500 dark:focus:border-[#00E5FF] resize-none"
                />

                <label
                  data-testid="chat-report-also-block-label"
                  className="flex items-center gap-2.5 rounded-xl bg-slate-50 dark:bg-white/[0.04] border border-slate-200 dark:border-white/10 px-3 py-2.5 cursor-pointer select-none"
                >
                  <input
                    type="checkbox"
                    data-testid="chat-report-also-block-checkbox"
                    checked={reportAlsoBlock}
                    disabled={submittingReport}
                    onChange={(e) => setReportAlsoBlock(e.target.checked)}
                    className="w-4 h-4 rounded accent-[#EF4444] shrink-0 cursor-pointer"
                  />
                  <span className="text-xs font-semibold text-slate-700 dark:text-[#E2E8F0]">
                    Bu kullanıcıyı aynı zamanda engelle
                  </span>
                </label>

                {reportError && (
                  <p
                    role="alert"
                    data-testid="chat-report-error"
                    className="rounded-xl bg-rose-50 dark:bg-rose-500/12 border border-rose-200 dark:border-rose-500/35 px-3 py-2 text-xs text-rose-700 dark:text-rose-200 leading-snug"
                  >
                    {reportError}
                  </p>
                )}

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={submittingReport}
                    onClick={() => {
                      if (submittingReport) return;
                      setReportError(null);
                      setReportAlsoBlock(false);
                      setReportModalOpen(false);
                    }}
                    className="min-h-[44px] rounded-2xl bg-slate-100 hover:bg-slate-200/80 border border-slate-200 text-slate-700 dark:bg-white/[0.07] dark:hover:bg-white/12 dark:border-white/10 text-xs font-semibold dark:text-[#F8FAFC] transition-colors cursor-pointer disabled:opacity-50"
                  >
                    İptal
                  </button>
                  <button
                    type="button"
                    data-testid="chat-report-confirm-btn"
                    disabled={submittingReport}
                    onClick={() => void handleConfirmReport()}
                    className="min-h-[44px] rounded-2xl bg-rose-600 hover:bg-rose-700 text-xs font-bold text-white transition-colors disabled:opacity-60 cursor-pointer"
                  >
                    {submittingReport
                      ? 'Gönderiliyor...'
                      : reportAlsoBlock
                        ? 'Bildir ve Engelle'
                        : 'Bildir'}
                  </button>
                </div>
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
            className="absolute inset-0 lg:fixed z-[95] bg-slate-900/45 dark:bg-black/75 backdrop-blur-sm flex items-end sm:items-center lg:items-center lg:justify-center justify-center p-3 lg:p-6"
          >
            <div className="w-full max-w-[392px] lg:max-w-lg rounded-3xl lg:rounded-2xl lg:my-auto bg-white dark:bg-[#0D101D] border border-red-200 dark:border-[#EF4444]/30 overflow-hidden animate-toast-enter">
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
                  kullanıcıyı engellediğinde artık mesaj gönderemez ve tekrar eşleşemezsin. Eski
                  mesajları okuyabilir veya sohbeti listenden silebilirsin.
                </p>

                {blockError && (
                  <p
                    role="alert"
                    data-testid="chat-block-error"
                    className="rounded-xl bg-rose-50 dark:bg-rose-500/12 border border-rose-200 dark:border-rose-500/35 px-3 py-2 text-xs text-rose-700 dark:text-rose-200 leading-snug"
                  >
                    {blockError}
                  </p>
                )}

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    data-testid="chat-block-cancel-btn"
                    onClick={() => {
                      setBlockError(null);
                      setBlockModalOpen(false);
                    }}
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
            className="absolute inset-0 lg:fixed z-[95] bg-slate-900/50 dark:bg-black/80 backdrop-blur-sm flex items-end sm:items-center lg:items-center lg:justify-center justify-center p-4 lg:p-6"
          >
            <div className="w-full max-w-[380px] lg:max-w-lg rounded-3xl lg:rounded-2xl lg:my-auto bg-white dark:bg-[#0D101D] border border-slate-200/90 dark:border-white/12 p-5 space-y-4 animate-toast-enter">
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
                    10 dakikalık anlık sohbet kuralları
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
                  • İkiniz de sohbete katıldığında{' '}
                  <strong className="text-cyan-700 dark:text-[#00E5FF]">10 dakikalık süre</strong>{' '}
                  başlar ve karşılıklı onayla tek seferlik +10 dakika uzatılabilir. Süre dolduğunda
                  sohbet yazışmaya kapanır (kayıtlar gizlilik politikamıza göre en geç 30 gün içinde
                  temizlenir). Şüpheli durumda sağ üstteki menüden anında bildirebilirsin.
                </p>
              </div>

              <div>
                <button
                  type="button"
                  data-testid="chat-safety-ack-btn"
                  onClick={handleAcknowledgeSafety}
                  className="w-full min-h-[48px] rounded-2xl border-0 bg-neon-gradient bg-no-repeat bg-origin-border bg-clip-border overflow-hidden hover:brightness-110 shadow-none text-white font-bold text-sm cursor-pointer"
                >
                  Anladım, Sohbete Başla
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ============================================================================
  // CHATS LIST ("Sohbetler") + DESKTOP 2-COLUMN MASTER-DETAIL SPLIT (lg:)
  // ============================================================================
  return (
    <div className="relative flex flex-col lg:flex-row flex-1 min-h-0 w-full bg-white dark:bg-[#0b0d17] overflow-hidden">
      <div
        data-testid="chats-list-pane"
        className={`${
          hasActiveChat ? 'hidden lg:flex' : 'flex'
        } relative flex-col flex-1 lg:flex-none lg:w-[340px] lg:shrink-0 min-h-0 lg:border-r lg:border-slate-200 dark:lg:border-white/10 bg-white dark:bg-[#0b0d17] overflow-hidden`}
      >
      <header
        data-testid="chats-list-header"
        className="ios-safe-top-header pt-[calc(env(safe-area-inset-top)+12px)] pb-3 px-4 border-b border-slate-900/[0.06] dark:border-white/[0.06] bg-white dark:bg-[#0b0d17] shadow-none flex items-center justify-between gap-3 shrink-0 select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent]"
      >
        <h1 className="text-[20px] font-bold tracking-tight text-slate-900 dark:text-[#F8FAFC]">Sohbetler</h1>

        <button
          type="button"
          data-testid="chats-safety-shield-btn"
          onClick={() => setSafetyRemindersModalOpen(true)}
          aria-label="Güvenlik Hatırlatmaları"
          className="w-10 h-10 rounded-full bg-cyan-50 hover:bg-cyan-100 border border-cyan-200 text-cyan-600 dark:bg-[#101426] dark:border-[#00E5FF]/30 dark:hover:border-[#00E5FF]/55 dark:hover:bg-[#161C34] dark:text-[#00E5FF] shadow-none flex items-center justify-center transition-colors cursor-pointer shrink-0 select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent] focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
        >
          <ShieldCheck className="w-5 h-5 pointer-events-none" strokeWidth={2.1} aria-hidden="true" />
        </button>
      </header>

      <PullToRefresh
        testId="chats-pull-to-refresh"
        onRefresh={() => onRefreshMatches?.()}
        disabled={!onRefreshMatches}
        className="flex-1 min-h-0 overflow-y-auto"
        contentClassName="pb-2"
      >
        {!chatEnabled && (
          <div
            role="status"
            data-testid="chat-list-maintenance-banner"
            className="mx-4 mt-2.5 mb-1 rounded-2xl bg-amber-50 dark:bg-amber-500/12 border border-amber-300/80 dark:border-amber-400/35 p-3 flex items-start gap-2.5 text-xs font-medium text-amber-900 dark:text-amber-100 leading-relaxed"
          >
            <AlertTriangle
              className="w-4 h-4 text-amber-600 dark:text-amber-300 shrink-0 mt-0.5"
              strokeWidth={2.2}
              aria-hidden="true"
            />
            <span>{chatDisabledNotice}</span>
          </div>
        )}

        {expiredPurgedMatchName && (
          <div
            role="status"
            className="mx-4 mt-2.5 mb-1 rounded-2xl bg-slate-50 dark:bg-[#101426] border border-slate-200 dark:border-white/12 shadow-none p-3 flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-[#CBD5E1]"
          >
            <span>
              <strong className="text-slate-900 dark:text-[#F8FAFC]">{expiredPurgedMatchName}</strong> ile sohbet
              süresi doldu ve sohbet yazışmaya kapandı.
            </span>
            <button
              type="button"
              onClick={onDismissExpiredNotice}
              className="text-slate-500 hover:text-slate-900 dark:text-[#94A3B8] dark:hover:text-white px-2 py-1 cursor-pointer shrink-0 select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent] focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 rounded-md"
            >
              Kapat
            </button>
          </div>
        )}

        {matches.length === 0 ? (
          <div
            data-testid="chats-empty-state"
            className="py-16 flex flex-col items-center text-center px-5"
          >
            <div className="w-14 h-14 rounded-2xl bg-slate-100/80 dark:bg-[#12162A]/80 border border-slate-200/90 dark:border-indigo-300/15 shadow-none flex items-center justify-center mb-4">
              <MessageCircle className="w-6 h-6 text-slate-500 dark:text-slate-400" strokeWidth={1.85} />
            </div>
            <h2 className="text-base font-bold text-slate-900 dark:text-[#F8FAFC]">Henüz mesajın yok</h2>
          </div>
        ) : (
          <div data-testid="chat-list-container" className="w-full">
            {matches.map((match, index) => {
              const myClearedAt = resolveMyClearedAtMs(match, currentUserId);
              const lastMsg = getLatestVisibleMessage(match, currentUserId);
              const unreadCount = resolveChatListUnreadCount(match, currentUserId);
              const peer = profileById.get(match.profileId);
              const peerDisplayName = resolveMatchPeerDisplayName(match.displayName, peer);
              const suspended = peer?.status === 'suspended';
              const statusMeta = resolveChatInboxStatusMeta(match, listNow);
              const partnerOnline = isPartnerOnline({
                partnerId: match.profileId,
                onlineUserIds,
                isOnlineFlag: match.partnerIsOnline,
                lastSeenAt: match.partnerLastSeenAt,
                nowMs: listNow,
              });

              return (
                <Fragment key={match.id}>
                  <SwipeableChatListItem
                    match={match}
                    peerDisplayName={peerDisplayName}
                    unreadCount={unreadCount}
                    nowMs={listNow}
                    suspended={suspended}
                    statusMeta={statusMeta}
                    clearedForMe={myClearedAt !== null}
                    partnerOnline={partnerOnline}
                    isSelected={activeMatch?.id === match.id}
                    lastMsg={lastMsg}
                    onSelectMatch={onSelectMatch}
                    onInspectProfile={openPeerProfileModal}
                    onRequestDelete={handleRequestListDelete}
                  />
                  {index < matches.length - 1 && (
                    <div
                      role="separator"
                      aria-orientation="horizontal"
                      data-testid={`chat-list-divider-${match.id}`}
                      className="bg-white dark:bg-[#0b0d17]"
                    >
                      <div className="ml-[76px] mr-4 h-px bg-slate-200/85 dark:bg-white/[0.08]" />
                    </div>
                  )}
                </Fragment>
              );
            })}
          </div>
        )}
      </PullToRefresh>
      </div>

      {/* Desktop Right Detail Pane (active chat OR theme-matched empty state) */}
      {activeChatPane ? (
        activeChatPane
      ) : (
        <div
          data-testid="desktop-chat-empty-state"
          className="hidden lg:flex lg:flex-1 lg:min-w-0 lg:flex-col lg:items-center lg:justify-center lg:bg-[#F5F7FA] dark:lg:bg-[#070913] lg:p-8 lg:text-center"
        >
          <div className="w-16 h-16 rounded-2xl bg-white dark:bg-[#101426] border border-slate-200/90 dark:border-white/10 flex items-center justify-center mb-4">
            <MessageCircle
              className="w-7 h-7 text-slate-500 dark:text-slate-400"
              strokeWidth={1.85}
              aria-hidden="true"
            />
          </div>
          <h2 className="text-base font-bold text-slate-900 dark:text-[#F8FAFC]">
            Mesajlaşmaya başlamak için soldan bir sohbet seç
          </h2>
        </div>
      )}

      {/* Delete Chat From List Confirmation Modal (removes ONLY from caller's inbox via delete_match_for_user) */}
      {listDeleteTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="chat-list-delete-title"
          data-testid="chat-list-delete-modal"
          className="absolute inset-0 lg:fixed z-[95] bg-slate-900/45 dark:bg-black/75 backdrop-blur-sm flex items-end sm:items-center lg:items-center lg:justify-center justify-center p-3 lg:p-6"
        >
          <div className="w-full max-w-[392px] lg:max-w-lg rounded-3xl lg:rounded-2xl lg:my-auto bg-white dark:bg-[#0D101D] border border-slate-200 dark:border-white/12 overflow-hidden animate-toast-enter">
            <div className="px-4 py-3.5 border-b border-slate-200/80 dark:border-white/[0.08] flex items-center justify-between gap-2">
              <h2
                id="chat-list-delete-title"
                className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC]"
              >
                Sohbeti Sil
              </h2>
              <button
                type="button"
                disabled={submittingListDelete}
                onClick={() => {
                  if (submittingListDelete) return;
                  setListDeleteError(null);
                  setListDeleteTarget(null);
                }}
                aria-label="Kapat"
                className="w-8 h-8 rounded-full bg-slate-100 dark:bg-white/[0.06] text-slate-500 dark:text-[#94A3B8] flex items-center justify-center cursor-pointer disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-4">
              <p className="text-xs text-slate-600 dark:text-[#CBD5E1] leading-relaxed">
                <strong className="text-slate-900 dark:text-[#F8FAFC]">
                  {resolveMatchPeerDisplayName(
                    listDeleteTarget.displayName,
                    profiles.find((p) => p.id === listDeleteTarget.profileId)
                  )}
                </strong>{' '}
                ile olan sohbet yalnızca senin sohbet listenden silinecek. Karşı tarafın sohbet
                listesi etkilenmez.
              </p>
              {listDeleteError && (
                <p
                  role="alert"
                  data-testid="chat-list-delete-error-message"
                  className="rounded-xl bg-rose-50 dark:bg-rose-500/12 border border-rose-200 dark:border-rose-500/35 px-3 py-2 text-xs text-rose-700 dark:text-rose-200 leading-snug"
                >
                  {listDeleteError}
                </p>
              )}
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  data-testid="chat-list-delete-cancel-btn"
                  disabled={submittingListDelete}
                  onClick={() => {
                    if (submittingListDelete) return;
                    setListDeleteError(null);
                    setListDeleteTarget(null);
                  }}
                  className="min-h-[44px] rounded-2xl bg-slate-100 dark:bg-white/[0.07] border border-slate-200 dark:border-white/10 text-xs font-semibold text-slate-700 dark:text-[#F8FAFC] cursor-pointer disabled:opacity-50"
                >
                  İptal
                </button>
                <button
                  type="button"
                  data-testid="chat-list-delete-confirm-btn"
                  disabled={submittingListDelete}
                  onClick={() => void handleConfirmDeleteChatFromList()}
                  className="min-h-[44px] rounded-2xl bg-[#EF4444] hover:bg-[#DC2626] text-xs font-bold text-white cursor-pointer disabled:opacity-60"
                >
                  {submittingListDelete ? 'Siliniyor...' : 'Sohbeti Sil'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Chats List Safety Reminders Modal */}
      {safetyRemindersModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="chats-safety-reminders-title"
          data-testid="chats-safety-reminders-modal"
          className="absolute inset-0 lg:fixed z-[90] bg-slate-900/45 dark:bg-black/75 backdrop-blur-sm flex items-end sm:items-center lg:items-center lg:justify-center justify-center p-3 lg:p-6"
        >
          <div className="w-full max-w-[398px] lg:max-w-lg max-h-[86%] rounded-3xl lg:rounded-2xl lg:my-auto bg-white dark:bg-[#0D101D] border border-slate-200/90 dark:border-white/12 flex flex-col overflow-hidden animate-toast-enter">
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
      {profileModalTarget && (
        <Suspense fallback={null}>
          <UserProfileCardModal
            userId={profileModalTarget.userId}
            initialProfile={profileModalTarget.preview}
            onClose={() => setProfileModalTarget(null)}
          />
        </Suspense>
      )}
    </div>
  );
}
