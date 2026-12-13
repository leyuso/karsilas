import { useState } from 'react';
import {
  Bell,
  Briefcase,
  Check,
  CheckCheck,
  HeartHandshake,
  Loader2,
  MessageCircle,
  Sparkles,
  X,
} from 'lucide-react';
import type { AppNotification } from '../types/radar';
import { resolveAvatarUrl } from '../services/avatarUrlService';
import { getDefaultAvatarForGender } from '../services/complianceService';
import { formatRelativeTurkishTime } from '../services/notificationService';
import { SafePortrait } from './SafePortrait';

interface NotificationsScreenProps {
  notifications: AppNotification[];
  now: number;
  loading?: boolean;
  onAcceptRequest: (notification: AppNotification) => Promise<void>;
  onRejectRequest: (notification: AppNotification) => Promise<void>;
  onOpenNotification: (notification: AppNotification) => void;
  onMarkAllRead: () => void;
}

export function NotificationsScreen({
  notifications,
  now,
  loading = false,
  onAcceptRequest,
  onRejectRequest,
  onOpenNotification,
  onMarkAllRead,
}: NotificationsScreenProps) {
  const [processingId, setProcessingId] = useState<string | null>(null);
  const unreadCount = notifications.reduce((acc, item) => (item.isRead ? acc : acc + 1), 0);

  const handleAction = async (
    notification: AppNotification,
    action: 'accept' | 'reject'
  ) => {
    if (processingId) return;
    setProcessingId(notification.id);
    try {
      if (action === 'accept') {
        await onAcceptRequest(notification);
      } else {
        await onRejectRequest(notification);
      }
    } finally {
      setProcessingId(null);
    }
  };

  return (
    <div
      data-testid="notifications-screen"
      className="relative flex flex-col flex-1 min-h-0 bg-[#F5F7FA] dark:bg-[#070913] overflow-hidden"
    >
      {/* Header */}
      <header
        data-testid="notifications-header"
        className="min-h-[calc(3.25rem+env(safe-area-inset-top))] pt-[env(safe-area-inset-top)] px-4 border-b border-slate-200/80 dark:border-white/[0.08] bg-white/95 dark:bg-[#070913]/92 backdrop-blur-md flex items-center justify-between gap-2 shrink-0"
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

        {notifications.length > 0 && (
          <button
            type="button"
            data-testid="mark-all-read-btn"
            disabled={unreadCount === 0}
            onClick={onMarkAllRead}
            className="min-h-[34px] px-2.5 rounded-xl bg-slate-100 hover:bg-slate-200/80 border border-slate-200 text-cyan-700 dark:bg-white/[0.05] dark:hover:bg-white/[0.1] dark:border-white/10 text-[11.5px] font-semibold dark:text-[#00E5FF] inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
          >
            <CheckCheck className="w-3.5 h-3.5 shrink-0" strokeWidth={2.2} />
            <span>Tümünü okundu yap</span>
          </button>
        )}
      </header>

      {/* Content */}
      <main className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3.5 py-3.5 pb-6 space-y-2.5">
        {loading && notifications.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center gap-2.5 py-16">
            <Loader2 className="w-6 h-6 text-cyan-600 dark:text-[#00E5FF] animate-spin" />
            <p className="text-xs text-slate-500 dark:text-[#94A3B8]">Bildirimler yükleniyor...</p>
          </div>
        ) : notifications.length === 0 ? (
          <div
            data-testid="notifications-empty-state"
            className="h-full flex flex-col items-center justify-center text-center px-6 py-16"
          >
            <div className="w-14 h-14 rounded-2xl bg-white dark:bg-[#101426] border border-slate-200/90 dark:border-white/10 flex items-center justify-center mb-4">
              <Bell className="w-6 h-6 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2} />
            </div>
            <h2 className="text-base font-bold text-slate-900 dark:text-[#F8FAFC]">Henüz bildirimin yok</h2>
            <p className="text-xs text-slate-500 dark:text-[#94A3B8] mt-1.5 max-w-[260px] leading-relaxed">
              Yeni tanışma istekleri, karşılıklı eşleşmeler ve 30 dakikalık sohbet mesajları
              burada anlık olarak görünür.
            </p>
          </div>
        ) : (
          notifications.map((item) => {
            const isPendingRequest =
              item.type === 'meetup_request' && item.status === 'pending';
            const isBusy = processingId === item.id;
            const resolvedAvatar = resolveAvatarUrl(item.actorAvatarUrl);
            const fallbackAvatar = getDefaultAvatarForGender(item.actorGender).src;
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

            return (
              <article
                key={item.id}
                data-testid={`notification-item-${item.id}`}
                data-unread={item.isRead ? 'false' : 'true'}
                className={`rounded-2xl border p-3.5 transition-all ${
                  item.isRead
                    ? 'bg-white border-slate-200/80 dark:bg-[#101426]/85 dark:border-white/[0.08]'
                    : 'bg-cyan-50/50 border-cyan-300/80 dark:bg-[#121933]/95 dark:border-[#00E5FF]/35 dark:shadow-[0_8px_24px_rgba(0,229,255,0.12)]'
                }`}
              >
                <div
                  role={isPendingRequest ? undefined : 'button'}
                  tabIndex={isPendingRequest ? undefined : 0}
                  onClick={isPendingRequest ? undefined : () => onOpenNotification(item)}
                  onKeyDown={
                    isPendingRequest
                      ? undefined
                      : (e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onOpenNotification(item);
                          }
                        }
                  }
                  className={`flex items-start gap-3 ${
                    isPendingRequest ? '' : 'cursor-pointer'
                  }`}
                >
                  {/* Sender Avatar + Type Indicator */}
                  <div className="relative shrink-0">
                    <div className="w-12 h-12 rounded-full p-[1.5px] bg-neon-gradient overflow-hidden">
                      <div className="w-full h-full rounded-full overflow-hidden bg-slate-100 dark:bg-[#070913]">
                        <SafePortrait
                          src={resolvedAvatar ?? undefined}
                          fallbackSrc={fallbackAvatar}
                          alt={actorTitle}
                          initials={actorTitle.slice(0, 1)}
                          className="w-full h-full object-cover"
                        />
                      </div>
                    </div>
                    <span className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-white dark:bg-[#070913] border border-slate-200 dark:border-white/15 flex items-center justify-center">
                      {typeBadgeIcon}
                    </span>
                  </div>

                  {/* Body */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC] truncate">
                          {item.type === 'meetup_request' ? actorTitle : item.title}
                        </p>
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
                            className="w-2 h-2 rounded-full bg-[#EC4899] dark:shadow-[0_0_8px_#EC4899]"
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

                {/* Inline Accept / Reject buttons for pending meetup requests */}
                {isPendingRequest && (
                  <div className="mt-3 pt-2.5 border-t border-slate-200/75 dark:border-white/[0.06] grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={isBusy}
                      data-testid={`notif-reject-${item.id}`}
                      onClick={() => void handleAction(item, 'reject')}
                      className="min-h-[40px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200/80 border border-slate-200 text-slate-700 dark:bg-white/[0.06] dark:hover:bg-white/[0.11] dark:border-white/12 text-xs font-semibold dark:text-[#CBD5E1] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <X className="w-3.5 h-3.5" strokeWidth={2.3} />
                      <span>Reddet</span>
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      data-testid={`notif-accept-${item.id}`}
                      onClick={() => void handleAction(item, 'accept')}
                      className="min-h-[40px] px-3 rounded-xl bg-neon-gradient hover:brightness-110 shadow-none dark:shadow-neon-dual text-xs font-bold text-white inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer disabled:opacity-55"
                    >
                      {isBusy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Check className="w-3.5 h-3.5" strokeWidth={2.6} />
                      )}
                      <span>Kabul Et</span>
                    </button>
                  </div>
                )}
              </article>
            );
          })
        )}
      </main>
    </div>
  );
}
