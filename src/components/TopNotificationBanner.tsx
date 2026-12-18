import { Bell, Clock, HeartHandshake, MessageCircle, Sparkles, X } from 'lucide-react';
import type { TopBannerNotification } from '../types/radar';
import { resolveAvatarUrl } from '../services/avatarUrlService';
import { formatSoftMatchNotificationCopy } from '../services/notificationService';
import { UserAvatar } from './UserAvatar';

interface TopNotificationBannerProps {
  banner: TopBannerNotification | null;
  onClick: (banner: TopBannerNotification) => void;
  onDismiss: () => void;
}

export function TopNotificationBanner({
  banner,
  onClick,
  onDismiss,
}: TopNotificationBannerProps) {
  if (!banner) return null;

  const resolvedAvatar = resolveAvatarUrl(banner.avatarUrl);
  const displayTitle =
    banner.type === 'match' ? formatSoftMatchNotificationCopy(banner.title) : banner.title;
  const displayBody =
    banner.type === 'match' ? formatSoftMatchNotificationCopy(banner.body) : banner.body;

  const accentBorder =
    banner.type === 'countdown_warning'
      ? 'border-amber-300 dark:border-[#F59E0B]/55'
      : banner.type === 'match'
        ? 'border-pink-300 dark:border-[#EC4899]/55'
        : 'border-cyan-300 dark:border-[#00E5FF]/50';

  const renderIcon = () => {
    if (resolvedAvatar) {
      return (
        <div className="w-9 h-9 rounded-full overflow-hidden border border-slate-200 dark:border-white/20 shrink-0 bg-slate-100 dark:bg-[#070913]">
          <UserAvatar
            src={resolvedAvatar}
            alt={banner.title}
            className="w-full h-full object-cover"
          />
        </div>
      );
    }

    if (banner.type === 'match') {
      return (
        <div className="w-9 h-9 rounded-xl bg-pink-50 border border-pink-200 dark:bg-[#EC4899]/20 dark:border-[#EC4899]/40 flex items-center justify-center shrink-0">
          <Sparkles className="w-4 h-4 text-pink-600 dark:text-[#F472B6]" strokeWidth={2.2} />
        </div>
      );
    }

    if (banner.type === 'message') {
      return (
        <div className="w-9 h-9 rounded-xl bg-cyan-50 border border-cyan-200 dark:bg-[#00E5FF]/18 dark:border-[#00E5FF]/40 flex items-center justify-center shrink-0">
          <MessageCircle className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2.2} />
        </div>
      );
    }

    if (banner.type === 'countdown_warning') {
      return (
        <div className="w-9 h-9 rounded-xl bg-amber-50 border border-amber-200 dark:bg-[#F59E0B]/20 dark:border-[#F59E0B]/45 flex items-center justify-center shrink-0">
          <Clock className="w-4 h-4 text-amber-600 dark:text-[#FBBF24]" strokeWidth={2.2} />
        </div>
      );
    }

    if (banner.type === 'meetup_request') {
      return (
        <div className="w-9 h-9 rounded-xl bg-neon-gradient flex items-center justify-center shrink-0">
          <HeartHandshake className="w-4 h-4 text-white" strokeWidth={2.2} />
        </div>
      );
    }

    return (
      <div className="w-9 h-9 rounded-xl bg-cyan-50 border border-cyan-200 dark:bg-[#00E5FF]/15 dark:border-[#00E5FF]/35 flex items-center justify-center shrink-0">
        <Bell className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2.2} />
      </div>
    );
  };

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="top-notification-banner"
      className="absolute top-[calc(env(safe-area-inset-top)+10px)] inset-x-3 z-[85] animate-toast-enter"
    >
      <div
        className={`w-full rounded-2xl bg-white dark:bg-[#0C1020] border ${accentBorder} px-3 py-2.5 flex items-center gap-2.5 shadow-none`}
      >
        <button
          type="button"
          data-testid="top-notification-banner-action"
          onClick={() => onClick(banner)}
          className="flex-1 min-w-0 flex items-center gap-2.5 text-left cursor-pointer"
        >
          {renderIcon()}
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-slate-900 dark:text-[#F8FAFC] truncate">{displayTitle}</p>
            <p className="text-[11.5px] text-slate-600 dark:text-[#CBD5E1] leading-snug line-clamp-2 mt-0.5">
              {displayBody}
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={onDismiss}
          aria-label="Bildirimi kapat"
          data-testid="top-notification-banner-dismiss"
          className="w-7 h-7 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.06] dark:hover:bg-white/14 text-slate-500 hover:text-slate-900 dark:text-[#94A3B8] dark:hover:text-white flex items-center justify-center transition-colors shrink-0 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" strokeWidth={2.2} />
        </button>
      </div>
    </div>
  );
}
