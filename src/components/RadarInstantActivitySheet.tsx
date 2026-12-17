import { useEffect } from 'react';
import {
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
import { formatInstantRelativeTime } from '../utils/radarInstantUi';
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
  onChangeTab: (tab: InstantActivityTab) => void;
  onRetry: () => void;
  onSelectUser: (selection: SelectedActivityUser) => void;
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
  onChangeTab,
  onRetry,
  onSelectUser,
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

  if (!open) return null;

  const viewCount = activity?.view_count ?? fallbackViewCount;
  const reactionCount = activity?.reaction_count ?? fallbackReactionCount;
  const viewers: readonly RadarInstantViewerEntry[] = activity?.viewers ?? [];
  const reactions: readonly RadarInstantReactionEntry[] = activity?.reactions ?? [];
  const nowMs = Date.now();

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
            viewers.length === 0 ? (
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
              <ul className="space-y-1" role="list">
                {viewers.map((viewer) => {
                  const avatarSrc = resolvePrimaryAvatarUrl(viewer);
                  const relativeTime = formatInstantRelativeTime(viewer.viewed_at, nowMs);
                  return (
                    <li key={`viewer-${viewer.user_id}`}>
                      <button
                        type="button"
                        data-testid={`instant-activity-row-${viewer.user_id}`}
                        onClick={() =>
                          onSelectUser({
                            profile: viewer,
                            reactionNote: viewer.has_reacted ? viewer.reaction_note : null,
                          })
                        }
                        className="w-full min-h-[62px] px-2.5 py-2 rounded-2xl hover:bg-white/[0.07] active:bg-white/[0.11] flex items-center gap-3 text-left transition-colors cursor-pointer"
                      >
                        {/* Avatar + Online Dot */}
                        <div className="relative w-11 h-11 shrink-0">
                          <div className="w-11 h-11 rounded-full overflow-hidden bg-[#171A21] border border-white/12">
                            <UserAvatar
                              src={avatarSrc}
                              photos={viewer.photos}
                              avatarId={viewer.avatar_id}
                              gender={viewer.gender ?? undefined}
                              alt={viewer.display_name}
                              className="w-full h-full object-cover"
                            />
                          </div>
                          {viewer.is_online && (
                            <span
                              title="Çevrimiçi"
                              aria-label="Çevrimiçi"
                              className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-[#10B981] ring-2 ring-[#0F1115]"
                            />
                          )}
                        </div>

                        {/* Name, Age, Status & Time / Reaction Note */}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-[13.5px] font-semibold text-white truncate">
                              {viewer.display_name}
                              {viewer.age !== null && (
                                <span className="font-normal text-slate-300 tabular-nums">
                                  , {viewer.age}
                                </span>
                              )}
                            </span>

                            {viewer.active_match_id ? (
                              <span className="px-1.5 py-0.5 rounded-full bg-[#10B981]/18 border border-[#10B981]/40 text-[10px] font-semibold text-emerald-300 shrink-0">
                                Eşleşildi
                              </span>
                            ) : viewer.has_pending_request ? (
                              <span className="px-1.5 py-0.5 rounded-full bg-white/10 border border-white/15 text-[10px] font-semibold text-slate-300 shrink-0">
                                İstek Gönderildi
                              </span>
                            ) : viewer.has_incoming_request ? (
                              <span className="px-1.5 py-0.5 rounded-full bg-[#06B6D4]/18 border border-[#06B6D4]/40 text-[10px] font-semibold text-cyan-200 shrink-0">
                                Tanışmak İstiyor
                              </span>
                            ) : null}
                          </div>

                          <div className="flex items-center gap-1.5 mt-0.5 text-[11.5px] text-slate-400 min-w-0">
                            {relativeTime && <span className="shrink-0">{relativeTime}</span>}
                            {viewer.has_reacted && (
                              <>
                                {relativeTime && <span aria-hidden="true">·</span>}
                                <span className="inline-flex items-center gap-1 text-[#FF8589] font-medium min-w-0">
                                  <Heart
                                    className="w-3 h-3 fill-[#FF5A5F] text-[#FF5A5F] shrink-0"
                                    aria-hidden="true"
                                  />
                                  <span className="truncate">
                                    {viewer.reaction_note
                                      ? `“${viewer.reaction_note}”`
                                      : 'Tepki verdi'}
                                  </span>
                                </span>
                              </>
                            )}
                          </div>
                        </div>

                        <ChevronRight
                          className="w-4 h-4 text-slate-500 shrink-0"
                          strokeWidth={2.2}
                          aria-hidden="true"
                        />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )
          ) : reactions.length === 0 ? (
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
            <ul className="space-y-1" role="list">
              {reactions.map((reaction) => {
                const avatarSrc = resolvePrimaryAvatarUrl(reaction);
                const relativeTime = formatInstantRelativeTime(reaction.reacted_at, nowMs);
                return (
                  <li key={`reaction-${reaction.user_id}`}>
                    <button
                      type="button"
                      data-testid={`instant-activity-row-${reaction.user_id}`}
                      onClick={() =>
                        onSelectUser({
                          profile: reaction,
                          reactionNote: reaction.note,
                        })
                      }
                      className="w-full min-h-[64px] px-2.5 py-2 rounded-2xl hover:bg-white/[0.07] active:bg-white/[0.11] flex items-center gap-3 text-left transition-colors cursor-pointer"
                    >
                      {/* Avatar + Online Dot */}
                      <div className="relative w-11 h-11 shrink-0">
                        <div className="w-11 h-11 rounded-full overflow-hidden bg-[#171A21] border border-white/12">
                          <UserAvatar
                            src={avatarSrc}
                            photos={reaction.photos}
                            avatarId={reaction.avatar_id}
                            gender={reaction.gender ?? undefined}
                            alt={reaction.display_name}
                            className="w-full h-full object-cover"
                          />
                        </div>
                        {reaction.is_online && (
                          <span
                            title="Çevrimiçi"
                            aria-label="Çevrimiçi"
                            className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-[#10B981] ring-2 ring-[#0F1115]"
                          />
                        )}
                      </div>

                      {/* Name, Age, Status, Relative Time & Reaction Note */}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-[13.5px] font-semibold text-white truncate">
                            {reaction.display_name}
                            {reaction.age !== null && (
                              <span className="font-normal text-slate-300 tabular-nums">
                                , {reaction.age}
                              </span>
                            )}
                          </span>

                          {reaction.active_match_id ? (
                            <span className="px-1.5 py-0.5 rounded-full bg-[#10B981]/18 border border-[#10B981]/40 text-[10px] font-semibold text-emerald-300 shrink-0">
                              Eşleşildi
                            </span>
                          ) : reaction.has_pending_request ? (
                            <span className="px-1.5 py-0.5 rounded-full bg-white/10 border border-white/15 text-[10px] font-semibold text-slate-300 shrink-0">
                              İstek Gönderildi
                            </span>
                          ) : reaction.has_incoming_request ? (
                            <span className="px-1.5 py-0.5 rounded-full bg-[#06B6D4]/18 border border-[#06B6D4]/40 text-[10px] font-semibold text-cyan-200 shrink-0">
                              Tanışmak İstiyor
                            </span>
                          ) : null}
                        </div>

                        <div className="flex items-center gap-1.5 mt-0.5 text-[11.5px] text-slate-400 min-w-0">
                          <Heart
                            className="w-3 h-3 fill-[#FF5A5F] text-[#FF5A5F] shrink-0"
                            aria-hidden="true"
                          />
                          {relativeTime && <span className="shrink-0">{relativeTime}</span>}
                          {reaction.note && (
                            <>
                              {relativeTime && <span aria-hidden="true">·</span>}
                              <span className="text-slate-200 truncate">“{reaction.note}”</span>
                            </>
                          )}
                        </div>
                      </div>

                      <ChevronRight
                        className="w-4 h-4 text-slate-500 shrink-0"
                        strokeWidth={2.2}
                        aria-hidden="true"
                      />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
