import { Bell, Clock, HeartHandshake, MessageCircle, Sparkles, X } from 'lucide-react';
import type { TopBannerNotification } from '../types/radar';
import { resolveAvatarUrl } from '../services/avatarUrlService';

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

  const accentBorder =
    banner.type === 'countdown_warning'
      ? 'border-[#F59E0B]/55 shadow-[0_12px_36px_rgba(245,158,11,0.28)]'
      : banner.type === 'match'
        ? 'border-[#EC4899]/55 shadow-[0_12px_36px_rgba(236,72,153,0.3)]'
        : 'border-[#00E5FF]/50 shadow-[0_12px_36px_rgba(0,229,255,0.26)]';

  const renderIcon = () => {
    if (resolvedAvatar) {
      return (
        <img
          src={resolvedAvatar}
          alt=""
          className="w-9 h-9 rounded-full object-cover border border-white/20 shrink-0"
        />
      );
    }

    if (banner.type === 'match') {
      return (
        <div className="w-9 h-9 rounded-xl bg-[#EC4899]/20 border border-[#EC4899]/40 flex items-center justify-center shrink-0">
          <Sparkles className="w-4 h-4 text-[#F472B6]" strokeWidth={2.2} />
        </div>
      );
    }

    if (banner.type === 'message') {
      return (
        <div className="w-9 h-9 rounded-xl bg-[#00E5FF]/18 border border-[#00E5FF]/40 flex items-center justify-center shrink-0">
          <MessageCircle className="w-4 h-4 text-[#00E5FF]" strokeWidth={2.2} />
        </div>
      );
    }

    if (banner.type === 'countdown_warning') {
      return (
        <div className="w-9 h-9 rounded-xl bg-[#F59E0B]/20 border border-[#F59E0B]/45 flex items-center justify-center shrink-0">
          <Clock className="w-4 h-4 text-[#FBBF24]" strokeWidth={2.2} />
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
      <div className="w-9 h-9 rounded-xl bg-[#00E5FF]/15 border border-[#00E5FF]/35 flex items-center justify-center shrink-0">
        <Bell className="w-4 h-4 text-[#00E5FF]" strokeWidth={2.2} />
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
        className={`w-full rounded-2xl bg-[#0C1020]/95 backdrop-blur-xl border ${accentBorder} px-3 py-2.5 flex items-center gap-2.5`}
      >
        <button
          type="button"
          data-testid="top-notification-banner-action"
          onClick={() => onClick(banner)}
          className="flex-1 min-w-0 flex items-center gap-2.5 text-left cursor-pointer"
        >
          {renderIcon()}
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-[#F8FAFC] truncate">{banner.title}</p>
            <p className="text-[11.5px] text-[#CBD5E1] leading-snug line-clamp-2 mt-0.5">
              {banner.body}
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={onDismiss}
          aria-label="Bildirimi kapat"
          data-testid="top-notification-banner-dismiss"
          className="w-7 h-7 rounded-full bg-white/[0.06] hover:bg-white/14 text-[#94A3B8] hover:text-white flex items-center justify-center transition-colors shrink-0 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" strokeWidth={2.2} />
        </button>
      </div>
    </div>
  );
}
