import { memo, useMemo } from 'react';
import { Plus } from 'lucide-react';
import type { CurrentUserProfile } from '../types/radar';
import type { RadarInstantScope } from '../types/radarInstant';
import {
  resolveInstantStripEmptyState,
  type RadarInstantUserGroup,
} from '../utils/radarInstantUi';
import { UserAvatar } from './UserAvatar';

export interface RadarInstantsStripProps {
  currentUser?: CurrentUserProfile | null;
  groups: readonly RadarInstantUserGroup[];
  loading: boolean;
  radarScope: RadarInstantScope;
  onOpenCreate: () => void;
  onOpenUserGroup: (userKey: string, initialSlideIndex: number) => void;
  onSelectScope?: (scope: RadarInstantScope) => void;
}

export const RadarInstantsStrip = memo(function RadarInstantsStrip({
  currentUser,
  groups,
  loading,
  radarScope,
  onOpenCreate,
  onOpenUserGroup,
  onSelectScope,
}: RadarInstantsStripProps) {
  const { ownGroup, otherGroups } = useMemo(() => {
    let own: RadarInstantUserGroup | null = null;
    const others: RadarInstantUserGroup[] = [];
    for (const group of groups) {
      if (group.isMine) {
        own = group;
      } else {
        others.push(group);
      }
    }
    return { ownGroup: own, otherGroups: others };
  }, [groups]);

  const ownHasActive = Boolean(ownGroup && ownGroup.instants.length > 0);

  const emptyState = useMemo(
    () => resolveInstantStripEmptyState(ownHasActive, radarScope, Boolean(onSelectScope)),
    [ownHasActive, radarScope, onSelectScope]
  );
  const ownPhotoSrc = currentUser?.photos?.[0]?.src ?? null;

  return (
    <section
      aria-label="Anlıklar"
      data-testid="radar-instants-strip"
      className="shrink-0 mb-1.5"
    >
      <div className="flex items-start gap-3 overflow-x-auto no-scrollbar py-1 px-0.5">
        {/* 1. Own Story Item (Instagram-style "Your story" circular avatar + bottom-right "+" badge) */}
        <div
          data-testid="radar-instants-own-item"
          className="flex flex-col items-center shrink-0 w-[72px]"
        >
          <div className="relative">
            <button
              type="button"
              data-testid={ownHasActive ? 'radar-instants-own-view-btn' : 'radar-instants-add-btn'}
              onClick={() => {
                if (ownGroup && ownGroup.instants.length > 0) {
                  onOpenUserGroup(ownGroup.userKey, 0);
                } else {
                  onOpenCreate();
                }
              }}
              aria-label={ownHasActive ? 'Kendi anlığını görüntüle' : 'Anlık paylaş'}
              className={`relative w-[66px] h-[66px] rounded-full flex items-center justify-center transition-transform active:scale-[0.95] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#06B6D4] ${
                ownHasActive
                  ? 'p-[2.5px] bg-gradient-to-tr from-[#06B6D4] via-[#A855F7] to-[#EC4899] shadow-[0_0_12px_rgba(6,182,212,0.42)]'
                  : 'p-[1px] border-2 border-slate-300 dark:border-slate-600/70 bg-transparent'
              }`}
            >
              <div className="w-full h-full rounded-full p-[2px] bg-[#F5F7FA] dark:bg-[#0F1115]">
                <div className="w-full h-full rounded-full overflow-hidden bg-slate-200 dark:bg-[#171A21]">
                  <UserAvatar
                    src={ownPhotoSrc}
                    photos={currentUser?.photos}
                    avatarId={currentUser?.selectedAvatarId}
                    gender={currentUser?.gender}
                    alt={currentUser?.firstName ? `${currentUser.firstName} profil fotoğrafı` : 'Profilin'}
                    className="w-full h-full object-cover"
                  />
                </div>
              </div>
            </button>

            {/* Bottom-right circular "+" badge */}
            <button
              type="button"
              data-testid="radar-instants-own-plus-btn"
              onClick={(e) => {
                e.stopPropagation();
                onOpenCreate();
              }}
              aria-label="Yeni anlık ekle"
              title="Anlık Ekle"
              className="absolute -bottom-0.5 -right-0.5 w-[24px] h-[24px] rounded-full bg-gradient-to-tr from-[#06B6D4] via-[#8B5CF6] to-[#EC4899] text-white border-2 border-[#F5F7FA] dark:border-[#070913] flex items-center justify-center shadow-[0_2px_8px_rgba(6,182,212,0.45)] hover:brightness-110 active:scale-95 transition-transform cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#06B6D4]"
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={3} aria-hidden="true" />
            </button>
          </div>

          <span className="mt-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 leading-tight max-w-[72px] truncate text-center">
            {ownHasActive ? 'Anlığın' : 'Anlık Ekle'}
          </span>
        </div>

        {/* 2. Loading skeleton circles */}
        {loading && otherGroups.length === 0 ? (
          <>
            {[0, 1, 2, 3].map((idx) => (
              <div
                key={idx}
                aria-hidden="true"
                className="flex flex-col items-center shrink-0 w-[72px]"
              >
                <div className="w-[66px] h-[66px] rounded-full bg-slate-200/80 dark:bg-[#171A21] animate-pulse border border-slate-300/60 dark:border-white/10" />
                <div className="mt-1.5 h-2.5 w-11 rounded-full bg-slate-200/80 dark:bg-[#171A21] animate-pulse" />
              </div>
            ))}
          </>
        ) : otherGroups.length === 0 ? (
          emptyState.variant === 'own_only' ? (
            /* Subtle muted inline chip when current user already has an active Instant */
            <div
              data-testid="radar-instants-empty"
              data-empty-variant="own_only"
              className="mt-[14px] inline-flex items-center gap-2 min-h-[38px] pl-3.5 pr-2 py-1 rounded-full bg-white/85 dark:bg-[#101426]/90 border border-slate-200/90 dark:border-white/[0.09] shrink-0"
            >
              <span className="text-[11.5px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
                {emptyState.message}
              </span>
              <span
                aria-hidden="true"
                className="h-3 w-px bg-slate-200 dark:bg-white/12 shrink-0"
              />
              <button
                type="button"
                data-testid="radar-instants-empty-action"
                onClick={() => {
                  if (emptyState.actionKind === 'switch_scope' && emptyState.nextScope && onSelectScope) {
                    onSelectScope(emptyState.nextScope);
                  } else {
                    onOpenCreate();
                  }
                }}
                className="min-h-[28px] px-2 rounded-full text-[11px] font-semibold text-cyan-700 hover:text-cyan-800 hover:bg-cyan-50 dark:text-[#22D3EE] dark:hover:text-[#67E8F9] dark:hover:bg-white/[0.06] whitespace-nowrap transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#06B6D4]"
              >
                {emptyState.actionLabel}
              </button>
            </div>
          ) : (
            /* Compact inline prompt when nobody (including current user) has an active Instant */
            <button
              type="button"
              data-testid="radar-instants-empty"
              data-empty-variant="none"
              onClick={onOpenCreate}
              className="mt-[14px] inline-flex items-center gap-2 min-h-[38px] px-3.5 py-1 rounded-full bg-white/90 hover:bg-white dark:bg-[#101426]/90 dark:hover:bg-[#141A31] border border-slate-200/90 hover:border-cyan-400/60 dark:border-white/[0.09] dark:hover:border-[#06B6D4]/45 transition-colors cursor-pointer shrink-0 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#06B6D4]"
            >
              <span className="text-[12px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap">
                {emptyState.message}
              </span>
              <span className="text-[11px] font-semibold text-cyan-700 dark:text-[#22D3EE] whitespace-nowrap">
                {emptyState.actionLabel}
              </span>
            </button>
          )
        ) : (
          /* 3. Other Users' Circular Story Items (one circle per user_id) */
          otherGroups.map((entry, idx) => (
            <div
              key={entry.userKey}
              className="flex flex-col items-center shrink-0 w-[72px]"
            >
              <div className="relative">
                <button
                  type="button"
                  data-testid={`radar-instant-card-${idx}`}
                  data-instant-user-id={entry.userId}
                  data-instant-viewed={entry.hasUnviewed ? 'false' : 'true'}
                  data-instant-count={entry.instants.length}
                  data-instant-live={entry.isLiveCapture ? 'true' : 'false'}
                  onClick={() => onOpenUserGroup(entry.userKey, entry.firstUnviewedIndex)}
                  aria-label={`${entry.authorName} anlığını görüntüle`}
                  className={`relative w-[66px] h-[66px] rounded-full flex items-center justify-center transition-transform active:scale-[0.95] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#06B6D4] ${
                    entry.hasUnviewed
                      ? 'p-[2.5px] bg-gradient-to-tr from-[#06B6D4] via-[#A855F7] to-[#EC4899] shadow-[0_0_13px_rgba(168,85,247,0.45)]'
                      : 'p-[1px] border-2 border-slate-300 dark:border-slate-600/70 bg-transparent'
                  }`}
                >
                  {/* 2px theme-matched inner gap between ring and avatar */}
                  <div className="w-full h-full rounded-full p-[2px] bg-[#F5F7FA] dark:bg-[#0F1115]">
                    <div className="w-full h-full rounded-full overflow-hidden bg-slate-200 dark:bg-[#171A21]">
                      <UserAvatar
                        src={entry.authorAvatarUrl}
                        avatarId={entry.authorAvatarId}
                        gender={entry.authorGender}
                        alt={`${entry.authorName} profil fotoğrafı`}
                        loading="lazy"
                        decoding="async"
                        className="w-full h-full object-cover"
                      />
                    </div>
                  </div>
                </button>
              </div>

              <span
                className={`mt-1.5 text-[11px] leading-tight max-w-[72px] truncate text-center ${
                  entry.hasUnviewed
                    ? 'font-semibold text-slate-800 dark:text-slate-100'
                    : 'font-medium text-slate-500 dark:text-slate-400'
                }`}
              >
                {entry.shortName}
              </span>
            </div>
          ))
        )}
      </div>
    </section>
  );
});
