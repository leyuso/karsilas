import { memo, useEffect, useState } from 'react';
import { Camera, ImageOff, Plus } from 'lucide-react';
import type { RadarInstant, RadarInstantScope } from '../types/radarInstant';
import {
  formatInstantRemainingTime,
  getInstantCardShortName,
  getInstantScopeShortLabel,
  isInstantViewedByMe,
} from '../utils/radarInstantUi';
import { UserAvatar } from './UserAvatar';

export interface RadarInstantsStripProps {
  instants: readonly RadarInstant[];
  loading: boolean;
  radarScope: RadarInstantScope;
  locallyViewedIds: ReadonlySet<string>;
  onOpenCreate: () => void;
  onOpenInstant: (index: number) => void;
}

const InstantThumb = memo(function InstantThumb({
  src,
  alt,
  authorAvatarUrl,
  authorAvatarId,
  authorGender,
}: {
  src: string;
  alt: string;
  authorAvatarUrl: string | null;
  authorAvatarId: string | null;
  authorGender?: RadarInstant['authorGender'];
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (failed || !src) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-slate-800 dark:bg-[#171A21] text-slate-300">
        {authorAvatarUrl || authorAvatarId ? (
          <UserAvatar
            src={authorAvatarUrl}
            avatarId={authorAvatarId}
            gender={authorGender}
            alt={alt}
            className="w-full h-full object-cover opacity-80"
          />
        ) : (
          <ImageOff className="w-4 h-4 text-slate-400" strokeWidth={2} aria-hidden="true" />
        )}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      draggable={false}
      onError={() => setFailed(true)}
      className="w-full h-full object-cover"
    />
  );
});

export const RadarInstantsStrip = memo(function RadarInstantsStrip({
  instants,
  loading,
  radarScope,
  locallyViewedIds,
  onOpenCreate,
  onOpenInstant,
}: RadarInstantsStripProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const scopeLabel = getInstantScopeShortLabel(radarScope);

  return (
    <section
      aria-label="Anlıklar"
      data-testid="radar-instants-strip"
      className="shrink-0 mb-1.5"
    >
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-1 px-0.5">
        {/* "+" Share Card */}
        <button
          type="button"
          data-testid="radar-instants-add-btn"
          onClick={onOpenCreate}
          aria-label="Anlık paylaş"
          className="group relative w-[64px] h-[78px] rounded-2xl shrink-0 bg-white dark:bg-[#0F1115] border border-dashed border-emerald-500/60 dark:border-[#10B981]/55 hover:border-[#10B981] hover:bg-emerald-50/50 dark:hover:bg-[#151A22] active:scale-[0.97] flex flex-col items-center justify-center gap-1.5 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#10B981]"
        >
          <span className="w-7 h-7 rounded-full bg-[#10B981]/15 border border-[#10B981]/40 text-[#10B981] flex items-center justify-center transition-transform group-hover:scale-105">
            <Plus className="w-4 h-4" strokeWidth={2.6} aria-hidden="true" />
          </span>
          <span className="text-[10.5px] font-semibold text-slate-800 dark:text-slate-100 leading-none whitespace-nowrap">
            Anlık Ekle
          </span>
        </button>

        {/* Loading skeleton tiles */}
        {loading && instants.length === 0 ? (
          <>
            {[0, 1, 2].map((idx) => (
              <div
                key={idx}
                aria-hidden="true"
                className="w-[64px] h-[78px] rounded-2xl shrink-0 bg-slate-200/80 dark:bg-[#161922] animate-pulse border border-slate-200 dark:border-white/5"
              />
            ))}
          </>
        ) : instants.length === 0 ? (
          /* Clean inline empty state beside "+" button so vertical Radar space is preserved */
          <button
            type="button"
            data-testid="radar-instants-empty"
            onClick={onOpenCreate}
            className="flex-1 min-w-[210px] h-[78px] rounded-2xl px-3.5 bg-white dark:bg-[#0F1115] border border-slate-200 dark:border-white/10 hover:border-[#10B981]/45 flex items-center justify-between gap-2.5 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#10B981]"
          >
            <div className="min-w-0">
              <p className="text-[12px] font-semibold text-slate-900 dark:text-slate-100 truncate">
                {scopeLabel} kapsamında anlık yok
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                Şu anki ortamından ilk anlığı sen paylaş
              </p>
            </div>
            <span className="shrink-0 text-[11px] font-semibold text-[#10B981] whitespace-nowrap">
              Paylaş
            </span>
          </button>
        ) : (
          instants.map((instant, idx) => {
            const viewed = isInstantViewedByMe(instant, locallyViewedIds);
            const remaining = formatInstantRemainingTime(instant.expiresAt, nowMs, 'compact');
            const shortName = getInstantCardShortName(instant);

            return (
              <button
                key={instant.id}
                type="button"
                data-testid={`radar-instant-card-${idx}`}
                data-instant-viewed={viewed ? 'true' : 'false'}
                data-instant-live={instant.isLiveCapture ? 'true' : 'false'}
                onClick={() => onOpenInstant(idx)}
                aria-label={`${shortName} anlığı, ${remaining} kaldı`}
                className={`relative w-[64px] h-[78px] rounded-2xl shrink-0 p-[2px] transition-transform active:scale-[0.97] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#10B981] ${
                  viewed
                    ? 'bg-slate-300/80 dark:bg-white/15'
                    : 'bg-gradient-to-tr from-[#10B981] via-emerald-400 to-[#FF5A5F]'
                }`}
              >
                <div className="relative w-full h-full rounded-[14px] overflow-hidden bg-[#0F1115]">
                  <InstantThumb
                    src={instant.imageUrl}
                    alt={`${shortName} anlığı`}
                    authorAvatarUrl={instant.authorAvatarUrl}
                    authorAvatarId={instant.authorAvatarId}
                    authorGender={instant.authorGender}
                  />

                  {/* Top-left "Canlı" live camera badge */}
                  {instant.isLiveCapture && (
                    <span
                      data-testid="radar-instant-live-badge"
                      className="pointer-events-none absolute top-1 left-1 inline-flex items-center gap-0.5 px-1.5 py-[2px] rounded-md bg-[#10B981] text-[#06241B] text-[9px] font-bold tracking-tight leading-none shadow-sm"
                    >
                      <Camera className="w-2.5 h-2.5 shrink-0" strokeWidth={2.5} aria-hidden="true" />
                      <span>Canlı</span>
                    </span>
                  )}

                  {/* Measured dark bottom scrim for legibility */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 bottom-0 h-[56%] bg-gradient-to-t from-black/90 via-black/45 to-transparent"
                  />

                  {/* Author short name + remaining time */}
                  <div className="pointer-events-none absolute inset-x-1 bottom-1 flex flex-col items-start leading-none">
                    <span className="w-full text-[10.5px] font-semibold text-white truncate">
                      {shortName}
                    </span>
                    <span className="text-[9px] font-medium text-emerald-300/95 tabular-nums mt-0.5">
                      {remaining}
                    </span>
                  </div>
                </div>
              </button>
            );
          })
        )}
      </div>
    </section>
  );
});
