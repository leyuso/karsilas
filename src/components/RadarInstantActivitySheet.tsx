import { useEffect, useMemo } from 'react';
import {
  Check,
  ChevronRight,
  Eye,
  Heart,
  Loader2,
  RefreshCw,
  X,
} from 'lucide-react';
import type {
  RadarInstantActivityData,
  RadarInstantActivityProfile,
  RadarInstantReactionEntry,
  RadarInstantViewerEntry,
} from '../types/radarInstant';
import {
  formatInstantRelativeTime,
  sortInstantActivityByPriority,
} from '../utils/radarInstantUi';
import { UserAvatar } from './UserAvatar';

export type InstantActivityTab = 'viewers' | 'reactions';

export interface SelectedActivityUser {
  profile: RadarInstantActivityProfile;
  reactionNote: string | null;
}

export interface RadarInstantActivitySheetProps {
  open: boolean;
  activeTab: InstantActivityTab;
  activity: RadarInstantActivityData | null;
  fallbackViewCount: number;
  fallbackReactionCount: number;
  loading: boolean;
  error: string | null;
  isProfileCardOpen?: boolean;
  acceptingUserId?: string | null;
  onChangeTab: (tab: InstantActivityTab) => void;
  onRetry: () => void;
  onSelectUser: (selection: SelectedActivityUser) => void;
  onAcceptIncomingRequest?: (profile: RadarInstantActivityProfile) => Promise<void> | void;
  onClose: () => void;
}

function resolvePrimaryAvatarUrl(person: RadarInstantActivityProfile): string | null {
  if (person.avatar_url && person.avatar_url.trim()) {
    return person.avatar_url.trim();
  }
  if (person.photos.length > 0 && person.photos[0].trim()) {
    return person.photos[0].trim();
  }
  return null;
}

export function RadarInstantActivitySheet({
  open,
  activeTab,
  activity,
  fallbackViewCount,
  fallbackReactionCount,
  loading,
  error,
  isProfileCardOpen = false,
  acceptingUserId = null,
  onChangeTab,
  onRetry,
  onSelectUser,
  onAcceptIncomingRequest,
  onClose,
}: RadarInstantActivitySheetProps) {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isProfileCardOpen) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, isProfileCardOpen, onClose]);

  const sortedViewers = useMemo<readonly RadarInstantViewerEntry[]>(
    () => sortInstantActivityByPriority(activity?.viewers ?? []),
    [activity?.viewers]
  );

  const sortedReactions = useMemo<readonly RadarInstantReactionEntry[]>(
    () => sortInstantActivityByPriority(activity?.reactions ?? []),
    [activity?.reactions]
  );

  if (!open) return null;

  const viewCount = activity?.view_count ?? fallbackViewCount;
  const reactionCount = activity?.reaction_count ?? fallbackReactionCount;
  const nowMs = Date.now();

  const renderPriorityRow = (
    person: RadarInstantActivityProfile,
    keyPrefix: 'viewer' | 'reaction',
    relativeTime: string,
    reactionNote: string | null,
    showHeartLine: boolean
  ) => {
    const avatarSrc = resolvePrimaryAvatarUrl(person);
    const isIncomingPriority = Boolean(person.has_incoming_request && !person.active_match_id);
    const isAccepting =
      Boolean(acceptingUserId) &&
      acceptingUserId?.trim().toLowerCase() === person.user_id.trim().toLowerCase();

    return (
      <li key={`${keyPrefix}-${person.user_id}`}>
        <div
          data-testid={`instant-activity-row-${person.user_id}`}
          data-incoming-priority={isIncomingPriority ? 'true' : 'false'}
          className={`w-full min-h-[64px] px-2.5 py-2 rounded-2xl flex items-center gap-2.5 transition-colors ${
            isIncomingPriority
              ? 'bg-gradient-to-r from-[#10B981]/[0.12] via-[#10B981]/[0.07] to-[#EC4899]/[0.10] border border-[#10B981]/30 hover:border-[#10B981]/45'
              : 'hover:bg-white/[0.07] active:bg-white/[0.11] border border-transparent'
          }`}
        >
          <button
            type="button"
            onClick={() =>
              onSelectUser({
                profile: person,
                reactionNote,
              })
            }
            className="flex-1 min-w-0 flex items-center gap-3 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#06B6D4] rounded-xl"
          >
            {/* Avatar + Online Dot */}
            <div className="relative w-11 h-11 shrink-0">
              <div
                className={`w-11 h-11 rounded-full overflow-hidden bg-[#171A21] ${
                  isIncomingPriority
                    ? 'p-[1.5px] bg-gradient-to-tr from-[#10B981] to-[#EC4899]'
                    : 'border border-white/12'
                }`}
              >
                <div className="w-full h-full rounded-full overflow-hidden bg-[#171A21]">
                  <UserAvatar
                    src={avatarSrc}
                    photos={person.photos}
                    avatarId={person.avatar_id}
                    gender={person.gender ?? undefined}
                    alt={person.display_name}
                    className="w-full h-full object-cover"
                  />
                </div>
              </div>
              {person.is_online && (
                <span
                  title="Çevrimiçi"
                  aria-label="Çevrimiçi"
                  className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-[#10B981] ring-2 ring-[#0F1115]"
                />
              )}
            </div>

            {/* Name, Age, Status & Time / Reaction Note */}
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                <span className="text-[13.5px] font-semibold text-white truncate max-w-full">
                  {person.display_name}
                  {person.age !== null && (
                    <span className="font-normal text-slate-300 tabular-nums">, {person.age}</span>
                  )}
                </span>

                {person.active_match_id ? (
                  <span className="px-1.5 py-0.5 rounded-full bg-[#10B981]/18 border border-[#10B981]/40 text-[10px] font-semibold text-emerald-300 shrink-0">
                    Eşleşildi
                  </span>
                ) : isIncomingPriority ? (
                  <span
                    data-testid={`instant-activity-incoming-badge-${person.user_id}`}
                    className="px-1.5 py-0.5 rounded-full bg-gradient-to-r from-[#10B981]/25 to-[#EC4899]/25 border border-[#10B981]/45 text-[10px] font-semibold text-emerald-200 shrink-0 whitespace-nowrap"
                  >
                    Sana istek gönderdi
                  </span>
                ) : person.has_pending_request ? (
                  <span className="px-1.5 py-0.5 rounded-full bg-white/10 border border-white/15 text-[10px] font-semibold text-slate-300 shrink-0">
                    İstek Gönderildi
                  </span>
                ) : null}
              </div>

              <div className="flex items-center gap-1.5 mt-0.5 text-[11.5px] text-slate-400 min-w-0">
                {showHeartLine && (
                  <Heart
                    className="w-3 h-3 fill-[#FF5A5F] text-[#FF5A5F] shrink-0"
                    aria-hidden="true"
                  />
                )}
                {relativeTime && <span className="shrink-0">{relativeTime}</span>}
                {!showHeartLine && reactionNote !== null ? (
                  <>
                    {relativeTime && <span aria-hidden="true">·</span>}
                    <span className="inline-flex items-center gap-1 text-[#FF8589] font-medium min-w-0">
                      <Heart
                        className="w-3 h-3 fill-[#FF5A5F] text-[#FF5A5F] shrink-0"
                        aria-hidden="true"
                      />
                      <span className="truncate">
                        {reactionNote ? `“${reactionNote}”` : 'Tepki verdi'}
                      </span>
                    </span>
                  </>
                ) : showHeartLine && reactionNote ? (
                  <>
                    {relativeTime && <span aria-hidden="true">·</span>}
                    <span className="text-slate-200 truncate">“{reactionNote}”</span>
                  </>
                ) : null}
              </div>
            </div>
          </button>

          {isIncomingPriority && onAcceptIncomingRequest ? (
            <button
              type="button"
              disabled={Boolean(acceptingUserId)}
              data-testid={`instant-activity-accept-btn-${person.user_id}`}
              onClick={(e) => {
                e.stopPropagation();
                void onAcceptIncomingRequest(person);
              }}
              aria-label={`${person.display_name} tanışma isteğini kabul et`}
              className="min-h-[34px] px-3 rounded-full bg-gradient-to-r from-[#10B981] to-[#059669] hover:brightness-110 active:scale-[0.97] disabled:opacity-60 text-[#052319] text-[11.5px] font-bold inline-flex items-center justify-center gap-1 shrink-0 whitespace-nowrap transition-all cursor-pointer shadow-[0_2px_10px_rgba(16,185,129,0.35)]"
            >
              {isAccepting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={2.5} />
              ) : (
                <>
                  <Check className="w-3.5 h-3.5" strokeWidth={2.7} aria-hidden="true" />
                  <span>Kabul Et</span>
                </>
              )}
            </button>
          ) : (
            <ChevronRight
              className="w-4 h-4 text-slate-500 shrink-0 pointer-events-none"
              strokeWidth={2.2}
              aria-hidden="true"
            />
          )}
        </div>
      </li>
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Anlık etkileşimleri"
      data-testid="instant-activity-sheet"
      onClick={onClose}
      className="fixed inset-0 z-[105] bg-black/60 backdrop-blur-[2px] flex items-end justify-center sm:items-center sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg max-h-[78dvh] rounded-t-[28px] sm:rounded-[28px] bg-[#0F1115]/95 backdrop-blur-xl border-t sm:border border-white/12 text-white shadow-[0_-18px_54px_rgba(0,0,0,0.75)] flex flex-col overflow-hidden animate-toast-enter"
      >
        {/* Drag Handle + Header */}
        <div className="shrink-0 pt-2.5 px-4 pb-2">
          <div className="w-10 h-1 rounded-full bg-white/20 mx-auto mb-3 sm:hidden" aria-hidden="true" />
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-white tracking-tight">Anlık Etkileşimleri</h2>
            <button
              type="button"
              data-testid="instant-activity-close-btn"
              onClick={onClose}
              aria-label="Kapat"
              className="w-9 h-9 rounded-full bg-white/8 hover:bg-white/15 text-slate-300 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" strokeWidth={2.3} />
            </button>
          </div>
        </div>

        {/* Two Tabs: Görüntüleyenler (X) & Tepki Verenler (Y) */}
        <div
          role="tablist"
          aria-label="Anlık etkileşim sekmeleri"
          className="shrink-0 grid grid-cols-2 gap-1.5 px-4 pb-3 border-b border-white/10"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'viewers'}
            data-testid="instant-activity-tab-viewers"
            onClick={() => onChangeTab('viewers')}
            className={`min-h-[42px] px-3 rounded-2xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              activeTab === 'viewers'
                ? 'bg-white/14 text-white border border-white/20'
                : 'bg-white/[0.04] text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            <Eye
              className={`w-3.5 h-3.5 shrink-0 ${
                activeTab === 'viewers' ? 'text-[#10B981]' : 'text-slate-400'
              }`}
              strokeWidth={2.2}
              aria-hidden="true"
            />
            <span className="truncate tabular-nums">Görüntüleyenler ({viewCount})</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'reactions'}
            data-testid="instant-activity-tab-reactions"
            onClick={() => onChangeTab('reactions')}
            className={`min-h-[42px] px-3 rounded-2xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              activeTab === 'reactions'
                ? 'bg-white/14 text-white border border-white/20'
                : 'bg-white/[0.04] text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            <Heart
              className={`w-3.5 h-3.5 shrink-0 ${
                activeTab === 'reactions' ? 'text-[#FF5A5F] fill-[#FF5A5F]' : 'text-slate-400'
              }`}
              strokeWidth={2.2}
              aria-hidden="true"
            />
            <span className="truncate tabular-nums">Tepki Verenler ({reactionCount})</span>
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 py-2.5 pb-[calc(env(safe-area-inset-bottom)+18px)]">
          {loading && !activity ? (
            <div
              data-testid="instant-activity-loading"
              className="py-12 flex flex-col items-center justify-center gap-2.5 text-slate-400"
            >
              <Loader2 className="w-6 h-6 text-[#06B6D4] animate-spin" />
              <p className="text-xs font-medium">Yükleniyor...</p>
            </div>
          ) : error && !activity ? (
            <div
              data-testid="instant-activity-error"
              className="py-10 px-4 flex flex-col items-center justify-center text-center gap-3"
            >
              <p className="text-xs text-slate-300 leading-relaxed max-w-[260px]">{error}</p>
              <button
                type="button"
                data-testid="instant-activity-retry-btn"
                onClick={onRetry}
                className="min-h-[40px] px-4 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" strokeWidth={2.2} />
                <span>Tekrar Dene</span>
              </button>
            </div>
          ) : activeTab === 'viewers' ? (
            sortedViewers.length === 0 ? (
              <div
                data-testid="instant-activity-empty-viewers"
                className="py-12 px-4 flex flex-col items-center justify-center text-center gap-2.5"
              >
                <div className="w-12 h-12 rounded-2xl bg-white/[0.05] border border-white/10 flex items-center justify-center">
                  <Eye className="w-5 h-5 text-slate-400" strokeWidth={2} aria-hidden="true" />
                </div>
                <p className="text-xs font-medium text-slate-300">
                  Henüz kimse anlığını görüntülemedi.
                </p>
              </div>
            ) : (
              <ul className="space-y-1.5" role="list">
                {sortedViewers.map((viewer) =>
                  renderPriorityRow(
                    viewer,
                    'viewer',
                    formatInstantRelativeTime(viewer.viewed_at, nowMs),
                    viewer.has_reacted ? (viewer.reaction_note ?? '') : null,
                    false
                  )
                )}
              </ul>
            )
          ) : sortedReactions.length === 0 ? (
            <div
              data-testid="instant-activity-empty-reactions"
              className="py-12 px-4 flex flex-col items-center justify-center text-center gap-2.5"
            >
              <div className="w-12 h-12 rounded-2xl bg-white/[0.05] border border-white/10 flex items-center justify-center">
                <Heart className="w-5 h-5 text-slate-400" strokeWidth={2} aria-hidden="true" />
              </div>
              <p className="text-xs font-medium text-slate-300">Henüz kimse tepki vermedi.</p>
            </div>
          ) : (
            <ul className="space-y-1.5" role="list">
              {sortedReactions.map((reaction) =>
                renderPriorityRow(
                  reaction,
                  'reaction',
                  formatInstantRelativeTime(reaction.reacted_at, nowMs),
                  reaction.note,
                  true
                )
              )}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

