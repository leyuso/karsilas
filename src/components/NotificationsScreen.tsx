import { Suspense, lazy, memo, type PointerEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  BellOff,
  Briefcase,
  Check,
  CheckCheck,
  HeartHandshake,
  Loader2,
  MessageCircle,
  MoreVertical,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { AppNotification } from '../types/radar';
import {
  formatRelativeTurkishTime,
  isInAppNotificationVisible,
} from '../services/notificationService';
import { useSwipeBack } from '../hooks/useSwipeBack';
import { toSupabaseUuid } from '../utils/userId';
import type { InitialUserProfilePreview } from '../services/publicProfileCardService';
import { UserAvatar } from './UserAvatar';
import { PullToRefresh } from './PullToRefresh';

const UserProfileCardModal = lazy(() =>
  import('./UserProfileCardModal').then((m) => ({ default: m.UserProfileCardModal }))
);

interface NotificationsScreenProps {
  notifications: AppNotification[];
  now: number;
  loading?: boolean;
  onAcceptRequest: (notification: AppNotification) => Promise<void>;
  onRejectRequest: (notification: AppNotification) => Promise<void>;
  onMuteRequester?: (notification: AppNotification) => Promise<void>;
  onOpenNotification: (notification: AppNotification) => void;
  onDeleteNotification: (notificationId: string) => void;
  onMarkAllRead: () => void;
  onClearAllNotifications: () => void;
  onGoToRadar?: () => void;
  hasActiveOwnInstant?: boolean;
  onOpenCreateInstant?: () => void;
  onSwipeBack?: () => void;
  onRefreshNotifications?: () => Promise<void> | void;
}

const SWIPE_REVEAL_PX = -78;
const SWIPE_COMMIT_DELETE_PX = -132;

const SwipeableNotificationRow = memo(function SwipeableNotificationRow({
  item,
  now,
  isBusy,
  canInspectProfile,
  onAccept,
  onReject,
  onMuteRequester,
  onOpen,
  onInspectProfile,
  onDelete,
}: {
  item: AppNotification;
  now: number;
  isBusy: boolean;
  canInspectProfile: boolean;
  onAccept: (notification: AppNotification) => void;
  onReject: (notification: AppNotification) => void;
  onMuteRequester?: (notification: AppNotification) => void;
  onOpen: (notification: AppNotification) => void;
  onInspectProfile?: (notification: AppNotification) => void;
  onDelete: (notificationId: string) => void;
}) {
  const [offsetX, setOffsetX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const dragStartRef = useRef<{ x: number; y: number; baseOffset: number; lockedAxis: 'x' | 'y' | null } | null>(
    null
  );
  const draggedHorizontallyRef = useRef(false);

  const isPendingRequest = item.type === 'meetup_request' && item.status === 'pending';
  const relativeTime = formatRelativeTurkishTime(item.createdAt, now);
  const actorTitle = item.actorName
    ? typeof item.actorAge === 'number'
      ? `${item.actorName}, ${item.actorAge}`
      : item.actorName
    : item.title;

  const typeBadgeIcon =
    item.type === 'match' ? (
      <Sparkles className="w-3 h-3 text-pink-600 dark:text-[#EC4899]" strokeWidth={2.4} />
    ) : item.type === 'message' ? (
      <MessageCircle className="w-3 h-3 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2.4} />
    ) : (
      <HeartHandshake className="w-3 h-3 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2.4} />
    );

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      baseOffset: offsetX,
      lockedAxis: null,
    };
    draggedHorizontallyRef.current = false;
    setDragging(true);
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const start = dragStartRef.current;
    if (!start) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;

    if (!start.lockedAxis) {
      if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) {
        start.lockedAxis = 'x';
        draggedHorizontallyRef.current = true;
      } else if (Math.abs(dy) > 8) {
        start.lockedAxis = 'y';
        setDragging(false);
        dragStartRef.current = null;
        return;
      } else {
        return;
      }
    }

    if (start.lockedAxis === 'x') {
      const next = Math.min(0, Math.max(-165, start.baseOffset + dx));
      setOffsetX(next);
    }
  };

  const handlePointerEnd = () => {
    if (!dragStartRef.current) return;
    dragStartRef.current = null;
    setDragging(false);

    if (offsetX <= SWIPE_COMMIT_DELETE_PX) {
      onDelete(item.id);
      return;
    }
    if (offsetX <= SWIPE_REVEAL_PX / 2) {
      setOffsetX(SWIPE_REVEAL_PX);
    } else {
      setOffsetX(0);
    }
  };

  return (
    <div
      data-testid={`notification-swipe-row-${item.id}`}
      className="relative overflow-hidden rounded-2xl"
    >
      {/* Revealed Red Delete Backdrop */}
      <div className="absolute inset-y-0 right-0 w-24 bg-[#EF4444] flex items-center justify-end pr-3.5 rounded-2xl">
        <button
          type="button"
          data-testid={`notif-delete-btn-${item.id}`}
          onClick={() => onDelete(item.id)}
          aria-label="Bildirimi sil"
          className="flex flex-col items-center justify-center gap-0.5 text-white text-[11px] font-bold px-2 py-2 cursor-pointer"
        >
          <Trash2 className="w-4 h-4" strokeWidth={2.2} />
          <span>Sil</span>
        </button>
      </div>

      {/* Foreground Notification Card */}
      <article
        data-testid={`notification-item-${item.id}`}
        data-unread={item.isRead ? 'false' : 'true'}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        style={{
          transform: `translate3d(${offsetX}px, 0, 0)`,
          transition: dragging ? 'none' : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
        className={`relative z-10 rounded-2xl border p-3.5 shadow-none touch-pan-y select-none ${
          item.isRead
            ? 'bg-white border-slate-200 dark:bg-[#101426] dark:border-white/10'
            : 'bg-cyan-50/90 border-cyan-300 dark:bg-[#121933] dark:border-[#00E5FF]/40'
        }`}
      >
        <div
          role={isPendingRequest ? undefined : 'button'}
          tabIndex={isPendingRequest ? undefined : 0}
          onClick={() => {
            if (draggedHorizontallyRef.current) return;
            if (offsetX < 0) {
              setOffsetX(0);
              return;
            }
            if (!isPendingRequest) onOpen(item);
          }}
          onKeyDown={
            isPendingRequest
              ? undefined
              : (e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onOpen(item);
                  }
                }
          }
          className={`flex items-start gap-3 ${isPendingRequest ? '' : 'cursor-pointer'}`}
        >
          {/* Sender Avatar + Type Indicator */}
          {canInspectProfile && onInspectProfile ? (
            <button
              type="button"
              data-testid={`notif-actor-avatar-btn-${item.id}`}
              aria-label={`${item.actorName || actorTitle} profilini görüntüle`}
              onClick={(e) => {
                e.stopPropagation();
                if (draggedHorizontallyRef.current) return;
                if (offsetX < 0) {
                  setOffsetX(0);
                  return;
                }
                onInspectProfile(item);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.stopPropagation();
                }
              }}
              className="relative shrink-0 rounded-full cursor-pointer active:scale-95 transition-transform focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
            >
              <div className="w-12 h-12 rounded-full p-[1.5px] bg-neon-gradient overflow-hidden">
                <div className="w-full h-full rounded-full overflow-hidden bg-slate-100 dark:bg-[#070913]">
                  <UserAvatar
                    src={item.actorAvatarUrl}
                    avatarId={item.actorAvatarId}
                    gender={item.actorGender}
                    alt={actorTitle}
                    loading="lazy"
                    decoding="async"
                    className="w-full h-full object-cover"
                  />
                </div>
              </div>
              <span className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-white dark:bg-[#070913] border border-slate-200 dark:border-white/15 flex items-center justify-center">
                {typeBadgeIcon}
              </span>
            </button>
          ) : (
            <div className="relative shrink-0">
              <div className="w-12 h-12 rounded-full p-[1.5px] bg-neon-gradient overflow-hidden">
                <div className="w-full h-full rounded-full overflow-hidden bg-slate-100 dark:bg-[#070913]">
                  <UserAvatar
                    src={item.actorAvatarUrl}
                    avatarId={item.actorAvatarId}
                    gender={item.actorGender}
                    alt={actorTitle}
                    loading="lazy"
                    decoding="async"
                    className="w-full h-full object-cover"
                  />
                </div>
              </div>
              <span className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-white dark:bg-[#070913] border border-slate-200 dark:border-white/15 flex items-center justify-center">
                {typeBadgeIcon}
              </span>
            </div>
          )}

          {/* Body */}
          <div className="flex-1 min-w-0">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                {canInspectProfile && onInspectProfile ? (
                  <button
                    type="button"
                    data-testid={`notif-actor-name-btn-${item.id}`}
                    aria-label={`${item.actorName || actorTitle} profilini görüntüle`}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (draggedHorizontallyRef.current) return;
                      if (offsetX < 0) {
                        setOffsetX(0);
                        return;
                      }
                      onInspectProfile(item);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.stopPropagation();
                      }
                    }}
                    className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC] hover:text-cyan-600 dark:hover:text-[#00E5FF] transition-colors truncate block max-w-full text-left cursor-pointer focus:outline-none focus-visible:underline"
                  >
                    {item.type === 'meetup_request' ? actorTitle : item.title}
                  </button>
                ) : (
                  <p className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC] truncate">
                    {item.type === 'meetup_request' ? actorTitle : item.title}
                  </p>
                )}
                {item.type === 'meetup_request' && item.actorProfession && (
                  <p className="text-[11px] text-slate-500 dark:text-[#94A3B8] inline-flex items-center gap-1 truncate mt-0.5">
                    <Briefcase className="w-3 h-3 text-cyan-600/80 dark:text-[#00E5FF]/80 shrink-0" />
                    <span className="truncate">{item.actorProfession}</span>
                  </p>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {!item.isRead && (
                  <span
                    aria-label="Okunmadı"
                    className="w-2 h-2 rounded-full bg-[#EC4899] shadow-none"
                  />
                )}
                <span className="text-[10.5px] text-slate-500 dark:text-[#94A3B8] whitespace-nowrap tabular-nums">
                  {relativeTime}
                </span>
              </div>
            </div>

            <p className="text-xs text-slate-600 dark:text-[#CBD5E1] leading-relaxed mt-1">
              {item.type === 'meetup_request'
                ? item.body || 'seninle tanışmak istedi.'
                : item.body}
            </p>

            {item.type === 'meetup_request' && item.status === 'accepted' && (
              <span className="inline-flex items-center gap-1 mt-2 px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 dark:bg-[#10B981]/15 dark:border-[#10B981]/35 text-[11px] font-semibold dark:text-[#6EE7B7]">
                <Check className="w-3 h-3" strokeWidth={2.5} />
                Kabul edildi · Sohbet açıldı
              </span>
            )}

            {item.type === 'meetup_request' && item.status === 'rejected' && (
              <span className="inline-flex items-center gap-1 mt-2 px-2.5 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-slate-500 dark:bg-white/[0.06] dark:border-white/10 text-[11px] font-medium dark:text-[#94A3B8]">
                Reddedildi
              </span>
            )}
          </div>
        </div>

        {/* Inline Accept / Reject + Mute Requester buttons for incoming meetup requests */}
        {isPendingRequest && (
          <div className="mt-3 pt-2.5 border-t border-slate-200/75 dark:border-white/[0.06] space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={isBusy}
                data-testid={`notif-reject-${item.id}`}
                onClick={() => onReject(item)}
                className="min-h-[40px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200/80 border border-slate-200 text-slate-700 dark:bg-white/[0.06] dark:hover:bg-white/[0.11] dark:border-white/12 text-xs font-semibold dark:text-[#CBD5E1] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
              >
                <X className="w-3.5 h-3.5" strokeWidth={2.3} />
                <span>Reddet</span>
              </button>

              <button
                type="button"
                disabled={isBusy}
                data-testid={`notif-accept-${item.id}`}
                onClick={() => onAccept(item)}
                className="min-h-[40px] px-3 rounded-xl border-0 bg-neon-gradient bg-no-repeat bg-origin-border bg-clip-border overflow-hidden hover:brightness-110 shadow-none text-xs font-bold text-white inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-55"
              >
                {isBusy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Check className="w-3.5 h-3.5" strokeWidth={2.6} />
                )}
                <span>Kabul Et</span>
              </button>
            </div>

            {onMuteRequester && item.actorId && (
              <button
                type="button"
                disabled={isBusy}
                data-testid={`notif-mute-requester-${item.id}`}
                onClick={() => onMuteRequester(item)}
                className="w-full min-h-[34px] px-3 rounded-xl bg-rose-50/70 hover:bg-rose-100/80 border border-rose-200/80 text-rose-700 dark:bg-rose-500/10 dark:hover:bg-rose-500/18 dark:border-rose-400/25 dark:text-rose-300 text-[11px] font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
              >
                <BellOff className="w-3.5 h-3.5 shrink-0" strokeWidth={2.1} />
                <span>Bu kişiden istek alma</span>
              </button>
            )}
          </div>
        )}
      </article>
    </div>
  );
});

export function NotificationsScreen({
  notifications,
  now,
  loading = false,
  onAcceptRequest,
  onRejectRequest,
  onMuteRequester,
  onOpenNotification,
  onDeleteNotification,
  onMarkAllRead,
  onClearAllNotifications,
  onSwipeBack,
  onRefreshNotifications,
  onGoToRadar,
  hasActiveOwnInstant = false,
  onOpenCreateInstant,
}: NotificationsScreenProps) {
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [profileModalTarget, setProfileModalTarget] = useState<{
    userId: string;
    preview: InitialUserProfilePreview;
  } | null>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  useSwipeBack({
    enabled: Boolean(onSwipeBack) && !profileModalTarget,
    historyKey: 'notifications',
    onSwipeBack: () => onSwipeBack?.(),
  });

  const processingIdRef = useRef<string | null>(null);
  processingIdRef.current = processingId;

  const visibleNotifications = useMemo(
    () => notifications.filter((item) => isInAppNotificationVisible(item)),
    [notifications]
  );
  const unreadCount = useMemo(
    () => visibleNotifications.reduce((acc, item) => (item.isRead ? acc : acc + 1), 0),
    [visibleNotifications]
  );

  useEffect(() => {
    if (!menuOpen) return;

    const handlePointerDown = (event: globalThis.PointerEvent) => {
      const target = event.target as Node | null;
      if (menuContainerRef.current && target && !menuContainerRef.current.contains(target)) {
        setMenuOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  const handleAction = useCallback(
    async (notification: AppNotification, action: 'accept' | 'reject' | 'mute') => {
      if (processingIdRef.current) return;
      processingIdRef.current = notification.id;
      setProcessingId(notification.id);
      try {
        if (action === 'accept') {
          await onAcceptRequest(notification);
        } else if (action === 'reject') {
          await onRejectRequest(notification);
        } else if (action === 'mute' && onMuteRequester) {
          await onMuteRequester(notification);
        }
      } finally {
        processingIdRef.current = null;
        setProcessingId(null);
      }
    },
    [onAcceptRequest, onRejectRequest, onMuteRequester]
  );

  const handleAcceptRow = useCallback(
    (notification: AppNotification) => {
      void handleAction(notification, 'accept');
    },
    [handleAction]
  );

  const handleRejectRow = useCallback(
    (notification: AppNotification) => {
      void handleAction(notification, 'reject');
    },
    [handleAction]
  );

  const handleMuteRow = useCallback(
    (notification: AppNotification) => {
      void handleAction(notification, 'mute');
    },
    [handleAction]
  );

  const handleInspectRow = useCallback((notification: AppNotification) => {
    const validActorUuid = toSupabaseUuid(notification.actorId ?? '');
    if (!validActorUuid) return;
    setProfileModalTarget({
      userId: validActorUuid,
      preview: {
        displayName: notification.actorName ?? notification.title,
        avatarUrl: notification.actorAvatarUrl ?? null,
        age: notification.actorAge ?? null,
        gender: notification.actorGender ?? null,
        profession: notification.actorProfession ?? null,
      },
    });
  }, []);

  const handleCloseProfileModal = useCallback(() => {
    setProfileModalTarget(null);
  }, []);

  return (
    <div
      data-testid="notifications-screen"
      className="relative flex flex-col flex-1 min-h-0 bg-[#F5F7FA] dark:bg-[#070913] overflow-hidden"
    >
      {/* Header */}
      <header
        data-testid="notifications-header"
        className="ios-safe-top-header pt-[calc(env(safe-area-inset-top)+12px)] pb-3 px-4 border-b border-slate-200 dark:border-white/10 bg-white dark:bg-[#0b0d17] shadow-none flex items-center justify-between gap-2 shrink-0 relative z-20"
      >
        <div className="flex items-center gap-2 min-w-0">
          <h1 className="text-[19px] font-bold tracking-tight text-slate-900 dark:text-[#F8FAFC] truncate">
            Bildirimler
          </h1>
          {unreadCount > 0 && (
            <span
              data-testid="notifications-header-unread"
              className="px-2 py-0.5 rounded-full bg-pink-50 border border-pink-200 text-pink-700 dark:bg-[#EC4899]/20 dark:border-[#EC4899]/45 text-[11px] font-bold dark:text-[#F472B6] tabular-nums"
            >
              {unreadCount}
            </span>
          )}
        </div>

        <div ref={menuContainerRef} className="relative shrink-0">
          <button
            type="button"
            data-testid="notifications-menu-btn"
            aria-label="Bildirim seçenekleri"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((prev) => !prev)}
            className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-600 hover:text-slate-900 hover:bg-slate-100 dark:text-[#94A3B8] dark:hover:text-[#F8FAFC] dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
          >
            <MoreVertical className="w-5 h-5" strokeWidth={2.1} />
          </button>

          {menuOpen && (
            <div
              role="menu"
              data-testid="notifications-menu-dropdown"
              aria-label="Bildirim seçenekleri"
              className="absolute right-0 top-full mt-1.5 z-40 min-w-[200px] rounded-2xl border border-slate-200 dark:border-white/12 bg-white dark:bg-[#101426] p-1.5 shadow-xl shadow-slate-900/10 dark:shadow-black/55"
            >
              <button
                type="button"
                role="menuitem"
                data-testid="mark-all-read-btn"
                onClick={() => {
                  setMenuOpen(false);
                  onMarkAllRead();
                }}
                className="w-full px-3 py-2.5 rounded-xl text-left text-[13px] font-semibold text-slate-800 dark:text-[#F8FAFC] hover:bg-slate-100 dark:hover:bg-white/[0.08] inline-flex items-center gap-2.5 transition-colors cursor-pointer"
              >
                <CheckCheck className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF] shrink-0" strokeWidth={2.2} />
                <span>Tümünü okundu yap</span>
              </button>

              <div
                role="separator"
                className="my-1 border-t border-slate-200/80 dark:border-white/10"
              />

              <button
                type="button"
                role="menuitem"
                data-testid="clear-all-notifications-btn"
                onClick={() => {
                  setMenuOpen(false);
                  onClearAllNotifications();
                }}
                className="w-full px-3 py-2.5 rounded-xl text-left text-[13px] font-semibold text-red-600 dark:text-[#F87171] hover:bg-red-50 dark:hover:bg-[#EF4444]/14 inline-flex items-center gap-2.5 transition-colors cursor-pointer"
              >
                <Trash2 className="w-4 h-4 text-red-600 dark:text-[#F87171] shrink-0" strokeWidth={2.2} />
                <span>Bildirimleri temizle</span>
              </button>
            </div>
          )}
        </div>
      </header>

      {/* Content */}
      <PullToRefresh
        testId="notifications-pull-to-refresh"
        onRefresh={() => onRefreshNotifications?.()}
        disabled={!onRefreshNotifications}
        className="flex-1 min-h-0 overflow-y-auto"
        contentClassName="px-3.5 py-3.5 pb-6 space-y-2.5"
      >
        {loading && visibleNotifications.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center gap-2.5 py-16">
            <Loader2 className="w-6 h-6 text-cyan-600 dark:text-[#00E5FF] animate-spin" />
            <p className="text-xs text-slate-500 dark:text-[#94A3B8]">Bildirimler yükleniyor...</p>
          </div>
        ) : visibleNotifications.length === 0 ? (
          <div
            data-testid="notifications-empty-state"
            className="h-full flex flex-col items-center justify-center text-center px-6 py-16"
          >
            <div className="w-14 h-14 rounded-2xl bg-white dark:bg-[#101426] border border-slate-200 dark:border-white/12 shadow-none flex items-center justify-center mb-4">
              <Bell className="w-6 h-6 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2} />
            </div>
            <h2 className="text-base font-bold text-slate-900 dark:text-[#F8FAFC]">Henüz bildirimin yok</h2>
            <p className="text-xs text-slate-500 dark:text-[#94A3B8] mt-1.5 max-w-[260px] leading-relaxed">
              Yeni tanışma istekleri ve karşılıklı eşleşmeler burada anlık olarak görünür.
            </p>

            {(onGoToRadar || (!hasActiveOwnInstant && onOpenCreateInstant)) && (
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                {onGoToRadar && (
                  <button
                    type="button"
                    data-testid="notifications-return-radar-btn"
                    onClick={onGoToRadar}
                    className="min-h-[44px] px-5 rounded-2xl border-0 bg-neon-gradient bg-no-repeat bg-origin-border bg-clip-border overflow-hidden hover:brightness-110 text-white text-xs font-bold shadow-none cursor-pointer transition-all"
                  >
                    Radara Dön
                  </button>
                )}

                {!hasActiveOwnInstant && onOpenCreateInstant && (
                  <button
                    type="button"
                    data-testid="notifications-empty-share-instant-btn"
                    onClick={onOpenCreateInstant}
                    className="min-h-[44px] px-4 rounded-2xl bg-white hover:bg-slate-50 dark:bg-[#101426] dark:hover:bg-[#151B33] border border-slate-200 dark:border-white/15 text-slate-800 dark:text-[#F8FAFC] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2.4} aria-hidden="true" />
                    <span>Anlık Paylaş</span>
                  </button>
                )}
              </div>
            )}

            {!hasActiveOwnInstant && onOpenCreateInstant && (
              <p
                data-testid="notifications-empty-instant-hint"
                className="mt-3 text-[11.5px] font-medium text-slate-500 dark:text-[#94A3B8]"
              >
                Anlık paylaşanlar daha hızlı eşleşiyor.
              </p>
            )}
          </div>
        ) : (
          visibleNotifications.map((item) => {
            const validActorUuid = toSupabaseUuid(item.actorId ?? '');
            return (
              <SwipeableNotificationRow
                key={item.id}
                item={item}
                now={now}
                isBusy={processingId === item.id}
                canInspectProfile={Boolean(validActorUuid)}
                onAccept={handleAcceptRow}
                onReject={handleRejectRow}
                onMuteRequester={onMuteRequester ? handleMuteRow : undefined}
                onOpen={onOpenNotification}
                onInspectProfile={handleInspectRow}
                onDelete={onDeleteNotification}
              />
            );
          })
        )}
      </PullToRefresh>

      {profileModalTarget && (
        <Suspense fallback={null}>
          <UserProfileCardModal
            userId={profileModalTarget.userId}
            initialProfile={profileModalTarget.preview}
            onClose={handleCloseProfileModal}
          />
        </Suspense>
      )}
    </div>
  );
}
