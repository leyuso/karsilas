import { MessageCircle, Sparkles, X } from 'lucide-react';
import type { MatchThread } from '../types/radar';
import { UserAvatar } from './UserAvatar';

interface MatchCelebrationModalProps {
  match: MatchThread;
  onStartChat: (matchId: string) => void;
  onContinueRadar: () => void;
}

export function MatchCelebrationModal({
  match,
  onStartChat,
  onContinueRadar,
}: MatchCelebrationModalProps) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="match-celebration-title"
      data-testid="match-celebration-modal"
      className="fixed inset-0 z-[100] bg-slate-900/50 dark:bg-black/80 backdrop-blur-md flex items-center justify-center p-4"
    >
      <div className="w-full max-w-[360px] rounded-3xl bg-white dark:bg-[#0D101D] border border-cyan-200 dark:border-[#00E5FF]/35 p-6 text-center shadow-[0_20px_50px_rgba(15,23,42,0.18)] dark:shadow-[0_24px_64px_rgba(0,0,0,0.85)] space-y-5 animate-toast-enter relative">
        <button
          type="button"
          onClick={onContinueRadar}
          aria-label="Kapat"
          className="absolute top-3.5 right-3.5 w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.06] dark:hover:bg-white/12 text-slate-500 hover:text-slate-900 dark:text-[#94A3B8] dark:hover:text-white flex items-center justify-center cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-neon-gradient-subtle border border-cyan-300 dark:border-[#00E5FF]/40 text-xs font-bold text-cyan-700 dark:text-[#00E5FF]">
          <Sparkles className="w-3.5 h-3.5" />
          <span>Karşılıklı Onay ✨</span>
        </div>

        <div className="mx-auto w-24 h-24 rounded-full p-[2px] bg-neon-gradient shadow-none dark:shadow-neon-dual">
          <div className="w-full h-full rounded-full overflow-hidden bg-slate-100 dark:bg-[#070913]">
            <UserAvatar
              src={match.avatarSrc}
              avatarId={match.peerAvatarId}
              gender={match.peerGender}
              alt={match.displayName}
            />
          </div>
        </div>

        <div>
          <h2 id="match-celebration-title" className="text-xl font-extrabold text-slate-900 dark:text-[#F8FAFC]">
            {match.displayName} ile eşleştin ✨
          </h2>
          <p className="text-xs text-slate-500 dark:text-[#94A3B8] mt-1.5 leading-relaxed">
            İkiniz de sohbete girdiğinizde 10 dakikalık süre başlar (karşılıklı onayla +10 dk
            uzatılabilir). İstersen hemen merhaba de!
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <button
            type="button"
            data-testid="match-start-chat-btn"
            onClick={() => onStartChat(match.id)}
            className="w-full min-h-[48px] rounded-2xl bg-neon-gradient hover:brightness-110 shadow-none dark:shadow-neon-dual text-white font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <MessageCircle className="w-4 h-4" />
            <span>Sohbete Başla</span>
          </button>
          <button
            type="button"
            onClick={onContinueRadar}
            className="w-full min-h-[42px] rounded-2xl bg-slate-100 hover:bg-slate-200/80 border border-slate-200 text-slate-700 dark:bg-white/[0.06] dark:hover:bg-white/10 dark:border-white/10 text-xs font-semibold dark:text-[#CBD5E1] cursor-pointer"
          >
            Radarda Kal
          </button>
        </div>
      </div>
    </div>
  );
}
