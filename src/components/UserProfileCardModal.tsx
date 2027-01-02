import { memo, type PointerEvent, useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  BellOff,
  Briefcase,
  Check,
  ChevronLeft,
  ChevronRight,
  Hand,
  Heart,
  Loader2,
  MapPin,
  MessageCircle,
  UserX,
  X,
} from 'lucide-react';
import { getIntentMeta } from '../types/radar';
import {
  PROFILE_UNAVAILABLE_MESSAGE,
  buildOptimisticProfileCard,
  fetchPublicProfileCardById,
  getCachedPublicProfile,
  shouldFallbackToOptimisticProfile,
  type InitialUserProfilePreview,
  type NormalizedPublicProfileCard,
} from '../services/publicProfileCardService';
import {
  buildProfileCardSubtitleRow,
  resolveRadarCardCityLabel,
  resolveRadarGenderBadgeMeta,
  type RadarGenderBadgeMeta,
} from '../utils/radarCardHelpers';
import { useSwipeBack } from '../hooks/useSwipeBack';
import { IntentIcon } from './IntentIcon';
import { PhotoAuthorBadge } from './PhotoAuthorBadge';
import { UserAvatar } from './UserAvatar';

export interface ProfileCardMeetupResult {
  ok: boolean;
  matched?: boolean;
  matchId?: string | null;
  alreadySent?: boolean;
  rejectedByTarget?: boolean;
  error?: string;
}

export interface UserProfileCardMeetupAction {
  enabled: boolean;
  activeMatchId?: string | null;
  alreadySent?: boolean;
  hasIncomingRequest?: boolean;
  onSendMeetupRequest: (userId: string) => Promise<ProfileCardMeetupResult>;
  onOpenMatchChat?: (matchId: string | null, partnerName: string) => void;
}

export interface UserProfileCardIncomingRequestAction {
  busy?: boolean;
  onAccept: () => Promise<void> | void;
  onReject: () => Promise<void> | void;
  onMuteRequester?: () => Promise<void> | void;
}

export interface UserProfileCardModalProps {
  userId: string | null;
  initialProfile?: InitialUserProfilePreview;
  reactionNote?: string | null;
  preferInitialOnError?: boolean;
  meetupAction?: UserProfileCardMeetupAction;
  incomingRequestAction?: UserProfileCardIncomingRequestAction;
  onClose: () => void;
}

const ModalGenderBadge = memo(function ModalGenderBadge({
  meta,
}: {
  meta: RadarGenderBadgeMeta;
}) {
  const gradientId = useId();

  if (meta.variant === 'male') {
    return (
      <span
        role="img"
        aria-label={meta.ariaLabel}
        title={meta.ariaLabel}
        data-testid="user-profile-modal-gender-badge"
        data-gender="male"
        className="w-6 h-6 rounded-full inline-flex items-center justify-center shrink-0 bg-sky-500/20 border border-sky-400/45 text-sky-300 shadow-[0_0_10px_rgba(56,189,248,0.28)]"
      >
        <svg
          className="w-3.5 h-3.5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2.3}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <circle cx="10" cy="14" r="5" />
          <path d="M13.8 10.2L19 5" />
          <path d="M14.5 5H19v4.5" />
        </svg>
      </span>
    );
  }

  if (meta.variant === 'female') {
    return (
      <span
        role="img"
        aria-label={meta.ariaLabel}
        title={meta.ariaLabel}
        data-testid="user-profile-modal-gender-badge"
        data-gender="female"
        className="w-6 h-6 rounded-full inline-flex items-center justify-center shrink-0 bg-pink-500/20 border border-pink-400/45 text-[#EC4899] dark:text-pink-400 shadow-[0_0_10px_rgba(236,72,153,0.3)]"
      >
        <svg
          className="w-3.5 h-3.5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2.3}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="9" r="5" />
          <path d="M12 14v7" />
          <path d="M9 18h6" />
        </svg>
      </span>
    );
  }

  return (
    <span
      role="img"
      aria-label={meta.ariaLabel}
      title={meta.ariaLabel}
      data-testid="user-profile-modal-gender-badge"
      data-gender="pride"
      className="w-6 h-6 rounded-full inline-flex items-center justify-center shrink-0 bg-[#0b0d17]/75 border border-white/25 shadow-[0_0_10px_rgba(168,85,247,0.3)]"
    >
      <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <defs>
          <linearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#FF3B30" />
            <stop offset="20%" stopColor="#FF9500" />
            <stop offset="40%" stopColor="#FFCC00" />
            <stop offset="60%" stopColor="#34C759" />
            <stop offset="80%" stopColor="#0A84FF" />
            <stop offset="100%" stopColor="#AF52DE" />
          </linearGradient>
        </defs>
        <circle cx="12" cy="12" r="8" stroke={`url(#${gradientId})`} strokeWidth="2.6" />
        <path
          d="M12 7.4L13.35 10.65L16.6 12L13.35 13.35L12 16.6L10.65 13.35L7.4 12L10.65 10.65L12 7.4Z"
          fill={`url(#${gradientId})`}
        />
      </svg>
    </span>
  );
});

export function UserProfileCardModal({
  userId,
  initialProfile,
  reactionNote,
  preferInitialOnError = false,
  meetupAction,
  incomingRequestAction,
  onClose,
}: UserProfileCardModalProps) {
  const isOpen = Boolean(userId);
  const [profile, setProfile] = useState<NormalizedPublicProfileCard | null>(null);
  const [hydrating, setHydrating] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [activePhotoIndex, setActivePhotoIndex] = useState(0);
  const [meetupSending, setMeetupSending] = useState(false);
  const [meetupSentLocally, setMeetupSentLocally] = useState(false);
  const [meetupError, setMeetupError] = useState<string | null>(null);
  const [meetupMatch, setMeetupMatch] = useState<{
    matchId: string | null;
    partnerName: string;
  } | null>(null);

  const requestSeqRef = useRef(0);
  const meetupLockRef = useRef(false);
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);
  const initialPreviewRef = useRef<InitialUserProfilePreview | undefined>(initialProfile);
  initialPreviewRef.current = initialProfile;

  useSwipeBack({
    enabled: isOpen,
    historyKey: userId ? `user-profile-modal-${userId}` : undefined,
    onSwipeBack: onClose,
  });

  // Lock body scroll & listen for Escape while modal is open
  useEffect(() => {
    if (!isOpen || typeof document === 'undefined') return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  // Hydrate profile strictly via RLS-safe `get_public_profiles` RPC with 60s TTL cache
  useEffect(() => {
    setMeetupSending(false);
    setMeetupSentLocally(false);
    setMeetupError(null);
    setMeetupMatch(null);
    meetupLockRef.current = false;

    if (!userId) {
      requestSeqRef.current += 1;
      setProfile(null);
      setHydrating(false);
      setErrorMessage(null);
      setActivePhotoIndex(0);
      return;
    }

    const requestSeq = ++requestSeqRef.current;
    let cancelled = false;
    const preview = initialPreviewRef.current;

    setActivePhotoIndex(0);
    setErrorMessage(null);

    const cached = getCachedPublicProfile(userId);
    if (cached) {
      const mergedCached = {
        ...cached,
        isOnline:
          typeof preview?.isOnline === 'boolean' ? preview.isOnline : cached.isOnline,
        statusNote: cached.statusNote ?? (preview?.statusNote?.trim() || null),
        bio: cached.bio ?? (preview?.bio?.trim() || null),
      };
      setProfile(mergedCached);
      setHydrating(false);
      return;
    }

    // Open instantaneously with optimistic preview while RPC resolves
    const optimisticCard = preview ? buildOptimisticProfileCard(userId, preview) : null;
    setProfile(optimisticCard);
    setHydrating(true);

    void fetchPublicProfileCardById(userId, { preview }).then((res) => {
      if (cancelled || requestSeqRef.current !== requestSeq) return;
      setHydrating(false);

      if (res.ok) {
        setProfile({
          ...res.profile,
          isOnline:
            typeof preview?.isOnline === 'boolean' && res.profile.isOnline === null
              ? preview.isOnline
              : res.profile.isOnline,
        });
        setErrorMessage(null);
      } else if (
        shouldFallbackToOptimisticProfile(res.reason, preferInitialOnError) &&
        optimisticCard
      ) {
        setProfile(optimisticCard);
        setErrorMessage(null);
      } else {
        setProfile(null);
        setErrorMessage(res.message || PROFILE_UNAVAILABLE_MESSAGE);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [userId, preferInitialOnError]);

  const photos = profile?.photos ?? [];
  const photoCount = photos.length;
  const safePhotoIndex = photoCount > 0 ? Math.min(activePhotoIndex, photoCount - 1) : 0;

  const handlePrevPhoto = useCallback(() => {
    if (photoCount <= 1) return;
    setActivePhotoIndex((prev) => (prev <= 0 ? photoCount - 1 : prev - 1));
  }, [photoCount]);

  const handleNextPhoto = useCallback(() => {
    if (photoCount <= 1) return;
    setActivePhotoIndex((prev) => (prev >= photoCount - 1 ? 0 : prev + 1));
  }, [photoCount]);

  const handlePhotoPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (photoCount <= 1) return;
    if ((e.target as HTMLElement).closest('button')) return;
    swipeStartRef.current = { x: e.clientX, y: e.clientY };
  };

  const handlePhotoPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    if (!start || photoCount <= 1) return;

    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;

    // Horizontal swipe gesture
    if (Math.abs(dx) > 36 && Math.abs(dx) > Math.abs(dy)) {
      if (dx < 0) {
        handleNextPhoto();
      } else {
        handlePrevPhoto();
      }
      return;
    }

    // Tap left/right half of photo to cycle gallery
    if (Math.abs(dx) < 10 && Math.abs(dy) < 10) {
      const rect = e.currentTarget.getBoundingClientRect();
      const relX = e.clientX - rect.left;
      if (relX < rect.width * 0.42) {
        handlePrevPhoto();
      } else if (relX > rect.width * 0.58) {
        handleNextPhoto();
      }
    }
  };

  const handleSendMeetupClick = async () => {
    if (!userId || !meetupAction?.enabled || meetupLockRef.current) return;
    if (meetupAction.alreadySent || meetupSentLocally || meetupMatch) return;

    meetupLockRef.current = true;
    setMeetupSending(true);
    setMeetupError(null);

    try {
      const res = await meetupAction.onSendMeetupRequest(userId);
      if (!res.ok) {
        setMeetupError(res.error ?? 'Tanışma isteği gönderilemedi. Lütfen tekrar dene.');
        return;
      }

      setMeetupSentLocally(true);
      if (res.matched) {
        const partnerName = profile?.displayName ?? initialProfile?.displayName ?? 'Kullanıcı';
        if (meetupAction.hasIncomingRequest && meetupAction.onOpenMatchChat) {
          onClose();
          meetupAction.onOpenMatchChat(res.matchId ?? null, partnerName);
          return;
        }
        setMeetupMatch({
          matchId: res.matchId ?? null,
          partnerName,
        });
      }
    } finally {
      meetupLockRef.current = false;
      setMeetupSending(false);
    }
  };

  if (!isOpen) return null;

  const cityLabel = profile
    ? resolveRadarCardCityLabel({ city: profile.city })
    : null;
  const genderBadge = profile ? resolveRadarGenderBadgeMeta(profile.gender) : null;
  const modalSubtitleRow = buildProfileCardSubtitleRow({
    instantNote: profile?.statusNote,
    profile,
  });

  const trimmedReactionNote = reactionNote?.trim() || null;

  const hasDetailContent = Boolean(
    profile && (profile.bio || trimmedReactionNote)
  );

  const modalContent = (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="user-profile-modal-title"
      data-testid="user-profile-card-modal"
      data-swipe-ignore="true"
      onClick={onClose}
      className="fixed inset-0 z-[120] bg-slate-950/65 dark:bg-black/80 backdrop-blur-sm flex items-center justify-center px-3 pt-[calc(env(safe-area-inset-top)+12px)] pb-[calc(env(safe-area-inset-bottom)+12px)] lg:p-6 overflow-y-auto"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[392px] lg:max-w-lg max-h-[88dvh] rounded-[28px] lg:rounded-2xl lg:my-auto bg-white dark:bg-[#0D101D] border border-slate-200/90 dark:border-white/12 shadow-[0_24px_64px_rgba(15,23,42,0.32)] dark:shadow-[0_28px_72px_rgba(0,0,0,0.82)] flex flex-col overflow-hidden animate-toast-enter"
      >
        {errorMessage ? (
          /* Graceful Unavailable / Blocked / Rate-Limit Fallback */
          <div
            data-testid="user-profile-modal-error"
            className="p-6 flex flex-col items-center text-center space-y-4"
          >
            <div className="w-full flex justify-end -mb-2">
              <button
                type="button"
                data-testid="user-profile-modal-close-btn"
                onClick={onClose}
                aria-label="Kapat"
                className="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.07] dark:hover:bg-white/15 text-slate-600 dark:text-[#CBD5E1] flex items-center justify-center transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" strokeWidth={2.3} />
              </button>
            </div>

            <div className="w-14 h-14 rounded-2xl bg-slate-100 dark:bg-[#101426] border border-slate-200 dark:border-white/10 flex items-center justify-center">
              <UserX className="w-6 h-6 text-slate-500 dark:text-[#94A3B8]" strokeWidth={2} />
            </div>

            <div className="space-y-1.5">
              <h2
                id="user-profile-modal-title"
                className="text-base font-bold text-slate-900 dark:text-[#F8FAFC]"
              >
                Profil Görüntülenemiyor
              </h2>
              <p className="text-xs text-slate-600 dark:text-[#94A3B8] leading-relaxed max-w-[270px]">
                {errorMessage}
              </p>
            </div>

            <button
              type="button"
              data-testid="user-profile-modal-error-close-btn"
              onClick={onClose}
              className="w-full min-h-[44px] rounded-2xl bg-slate-100 hover:bg-slate-200/80 dark:bg-white/[0.08] dark:hover:bg-white/14 border border-slate-200 dark:border-white/12 text-xs font-semibold text-slate-800 dark:text-[#F8FAFC] transition-colors cursor-pointer"
            >
              Kapat
            </button>
          </div>
        ) : !profile ? (
          /* Initial Loading Skeleton (when no optimistic preview was supplied) */
          <div
            data-testid="user-profile-modal-loading"
            className="p-6 flex flex-col items-center justify-center text-center min-h-[280px] space-y-3 relative"
          >
            <button
              type="button"
              data-testid="user-profile-modal-close-btn"
              onClick={onClose}
              aria-label="Kapat"
              className="absolute top-3.5 left-3.5 w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.08] dark:hover:bg-white/15 text-slate-600 dark:text-[#CBD5E1] flex items-center justify-center transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" strokeWidth={2.3} />
            </button>
            <Loader2 className="w-6 h-6 text-cyan-600 dark:text-[#00E5FF] animate-spin" />
            <h2
              id="user-profile-modal-title"
              className="text-xs font-semibold text-slate-500 dark:text-[#94A3B8]"
            >
              Profil yükleniyor...
            </h2>
          </div>
        ) : (
          /* Full Read-Only Profile Card (Radar Card Visual Parity) */
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
            {/* Photo Gallery / Carousel Hero */}
            <div
              data-testid="user-profile-modal-photo-stage"
              onPointerDown={handlePhotoPointerDown}
              onPointerUp={handlePhotoPointerUp}
              onPointerCancel={() => {
                swipeStartRef.current = null;
              }}
              className="relative w-full aspect-[4/4.5] max-h-[420px] min-h-[300px] bg-slate-900 dark:bg-[#101426] overflow-hidden select-none"
            >
              <UserAvatar
                src={photos[safePhotoIndex] ?? undefined}
                photos={photos}
                gender={profile.gender}
                fallbackSrc={profile.fallbackAvatarSrc}
                alt={`${profile.displayName} profil fotoğrafı`}
                objectPosition="center 20%"
                decoding="async"
                className="w-full h-full object-cover"
              />

              {/* Small bottom-right author avatar badge on shared profile photo */}
              <PhotoAuthorBadge
                src={photos[0] ?? profile.fallbackAvatarSrc}
                photos={photos}
                gender={profile.gender}
                fallbackSrc={profile.fallbackAvatarSrc}
                authorName={profile.displayName}
                size="md"
                positionClass="bottom-3 right-3"
              />

              {/* Subtle top progress bars when multiple photos exist */}
              {photoCount > 1 && (
                <div
                  data-testid="user-profile-modal-photo-bars"
                  className="absolute top-2.5 inset-x-4 z-20 flex gap-1.5 pointer-events-none"
                >
                  {photos.map((photoUrl, idx) => (
                    <span
                      key={`${photoUrl}-${idx}`}
                      className={`h-1 flex-1 rounded-full transition-colors ${
                        idx === safePhotoIndex ? 'bg-white' : 'bg-white/30'
                      }`}
                    />
                  ))}
                </div>
              )}

              {/* Top-Left Close Button (cleanly separated from top-right City pill) */}
              <button
                type="button"
                data-testid="user-profile-modal-close-btn"
                onClick={onClose}
                aria-label="Kapat"
                className={`absolute ${
                  photoCount > 1 ? 'top-5' : 'top-3.5'
                } left-3.5 z-30 w-9 h-9 rounded-full bg-[#0b0d17]/80 hover:bg-[#101426] active:scale-95 border border-white/15 text-white flex items-center justify-center transition-colors cursor-pointer`}
              >
                <X className="w-4 h-4" strokeWidth={2.4} />
              </button>

              {/* Top-Right City Pill (fallback district; hidden if both empty) */}
              {cityLabel && (
                <div
                  data-testid="user-profile-modal-city"
                  aria-label={`Şehir: ${cityLabel}`}
                  className={`pointer-events-none absolute ${
                    photoCount > 1 ? 'top-5' : 'top-3.5'
                  } right-3.5 z-20 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#0b0d17]/85 border border-white/15 text-xs font-semibold text-[#F8FAFC] max-w-[60%]`}
                >
                  <MapPin
                    className="w-3.5 h-3.5 text-[#00E5FF] shrink-0"
                    strokeWidth={2.2}
                    aria-hidden="true"
                  />
                  <span className="truncate">{cityLabel}</span>
                </div>
              )}

              {/* Carousel Chevron Controls when multiple photos exist */}
              {photoCount > 1 && (() => {
                const canGoPrev = safePhotoIndex > 0;
                const canGoNext = safePhotoIndex < photoCount - 1;
                return (
                  <>
                    <button
                      type="button"
                      data-testid="user-profile-modal-prev-photo"
                      data-boundary={canGoPrev ? 'false' : 'true'}
                      aria-disabled={!canGoPrev}
                      onPointerDown={(e) => e.stopPropagation()}
                      onPointerUp={(e) => e.stopPropagation()}
                      onTouchStart={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (!canGoPrev) return;
                        setActivePhotoIndex((prev) => Math.max(0, prev - 1));
                      }}
                      aria-label="Önceki fotoğraf"
                      className={`absolute left-2 top-[44%] -translate-y-1/2 z-20 w-9 h-9 rounded-full backdrop-blur-[2px] border flex items-center justify-center transition-all select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent] outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-white/85 ${
                        canGoPrev
                          ? 'bg-black/22 hover:bg-black/45 focus-visible:bg-black/45 active:scale-95 border-white/15 text-white/75 hover:text-white focus-visible:text-white cursor-pointer'
                          : 'opacity-25 bg-black/15 border-white/10 text-white/55 cursor-default'
                      }`}
                    >
                      <ChevronLeft className="w-5 h-5 pointer-events-none" strokeWidth={2.3} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      data-testid="user-profile-modal-next-photo"
                      data-boundary={canGoNext ? 'false' : 'true'}
                      aria-disabled={!canGoNext}
                      onPointerDown={(e) => e.stopPropagation()}
                      onPointerUp={(e) => e.stopPropagation()}
                      onTouchStart={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (!canGoNext) return;
                        setActivePhotoIndex((prev) => Math.min(photoCount - 1, prev + 1));
                      }}
                      aria-label="Sonraki fotoğraf"
                      className={`absolute right-2 top-[44%] -translate-y-1/2 z-20 w-9 h-9 rounded-full backdrop-blur-[2px] border flex items-center justify-center transition-all select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent] outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-white/85 ${
                        canGoNext
                          ? 'bg-black/22 hover:bg-black/45 focus-visible:bg-black/45 active:scale-95 border-white/15 text-white/75 hover:text-white focus-visible:text-white cursor-pointer'
                          : 'opacity-25 bg-black/15 border-white/10 text-white/55 cursor-default'
                      }`}
                    >
                      <ChevronRight className="w-5 h-5 pointer-events-none" strokeWidth={2.3} aria-hidden="true" />
                    </button>
                  </>
                );
              })()}

              {/* Bottom Gradient Scrim */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 bottom-0 h-[48%] bg-gradient-to-t from-[#070913]/96 via-[#070913]/72 to-transparent"
              />

              {/* Identity, Profession & Category Overlay (Radar Card Parity) */}
              <div className="absolute inset-x-0 bottom-0 z-20 px-4 pb-4 pt-6 space-y-1.5 drop-shadow-[0_1px_4px_rgba(0,0,0,0.55)]">
                <div className="flex items-center gap-2 min-w-0">
                  <h2
                    id="user-profile-modal-title"
                    data-testid="user-profile-modal-name"
                    className="text-[22px] leading-tight tracking-tight text-white font-bold truncate"
                  >
                    {profile.displayName}
                    {profile.age !== null && (
                      <span className="font-normal text-white/85 tabular-nums">
                        , {profile.age}
                      </span>
                    )}
                  </h2>
                  {genderBadge && <ModalGenderBadge meta={genderBadge} />}
                  {hydrating && (
                    <Loader2
                      aria-label="Profil bilgileri güncelleniyor"
                      className="w-3.5 h-3.5 text-cyan-300/90 animate-spin shrink-0 ml-auto"
                    />
                  )}
                </div>

                {modalSubtitleRow.hasAny && (
                  <div
                    data-testid="user-profile-modal-subtitle-row"
                    className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0 max-w-full"
                  >
                    {modalSubtitleRow.quotedNote && (
                      <span
                        data-testid="user-profile-modal-status-note"
                        className="text-[12.5px] sm:text-[13px] text-white/95 leading-snug min-w-0 max-w-full break-words"
                      >
                        {modalSubtitleRow.quotedNote}
                      </span>
                    )}

                    {modalSubtitleRow.occupation && (
                      <span
                        data-testid="user-profile-modal-profession"
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#0D1326]/90 border border-[#00E5FF]/35 text-[11px] font-semibold text-[#F8FAFC] leading-tight min-w-0 max-w-full"
                      >
                        <Briefcase
                          className="w-3 h-3 text-[#00E5FF] shrink-0"
                          strokeWidth={2.2}
                          aria-hidden="true"
                        />
                        <span className="truncate">{modalSubtitleRow.occupation}</span>
                      </span>
                    )}

                    {modalSubtitleRow.suffix && (
                      <span
                        data-testid="user-profile-modal-profession-suffix"
                        className="text-[12px] sm:text-[12.5px] font-normal text-white/75 leading-snug min-w-0 max-w-full truncate"
                      >
                        {modalSubtitleRow.suffix}
                      </span>
                    )}
                  </div>
                )}

                {profile.category !== null && (
                  <div
                    data-testid="user-profile-modal-meta"
                    className="flex flex-wrap items-center gap-2 pt-0.5"
                  >
                    <span
                      data-testid="user-profile-modal-category"
                      className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#0D1326]/90 border border-[#00E5FF]/35 text-[11px] font-semibold text-[#F8FAFC] shrink-0"
                    >
                      <IntentIcon
                        intent={profile.category}
                        className="w-3 h-3 text-[#00E5FF] shrink-0"
                      />
                      <span>{getIntentMeta(profile.category).label}</span>
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Details Section (Omit empty fields cleanly; show subtle shimmer while hydrating) */}
            {(hasDetailContent || hydrating) && (
              <div
                data-testid="user-profile-modal-details"
                className="px-4 py-4 space-y-3 bg-white dark:bg-[#0D101D]"
              >

                {trimmedReactionNote && (
                  <div
                    data-testid="user-profile-modal-reaction-note"
                    className="rounded-2xl bg-[#FF5A5F]/10 border border-[#FF5A5F]/30 px-3.5 py-3 flex items-start gap-2.5"
                  >
                    <Heart
                      className="w-3.5 h-3.5 text-[#FF5A5F] fill-[#FF5A5F] shrink-0 mt-0.5"
                      strokeWidth={2.2}
                      aria-hidden="true"
                    />
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-[10.5px] font-semibold uppercase tracking-wider text-[#FF8589]">
                        Anlığına Tepki Notu
                      </p>
                      <p className="text-[13px] text-slate-900 dark:text-white leading-relaxed break-words">
                        “{trimmedReactionNote}”
                      </p>
                    </div>
                  </div>
                )}

                {profile.bio && (
                  <div
                    data-testid="user-profile-modal-bio"
                    className="rounded-2xl bg-slate-50 dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.08] px-3.5 py-3"
                  >
                    <p className="text-[13px] text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-line break-words">
                      {profile.bio}
                    </p>
                  </div>
                )}

                {hydrating && !hasDetailContent && (
                  <div
                    data-testid="user-profile-modal-hydrating-skeleton"
                    className="space-y-2 animate-pulse"
                    aria-hidden="true"
                  >
                    <div className="h-3.5 w-32 rounded-full bg-slate-200 dark:bg-white/10" />
                    <div className="h-12 w-full rounded-2xl bg-slate-100 dark:bg-white/[0.06]" />
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Optional Bottom Meetup CTA Footer (used when opened from Instant Viewer) */}
        {meetupAction?.enabled && profile && !errorMessage && (
          <div
            data-testid="user-profile-modal-meetup-footer"
            className="shrink-0 px-4 py-3.5 bg-white dark:bg-[#0F1115] border-t border-slate-200 dark:border-white/10 space-y-2"
          >
            {meetupError && (
              <div
                role="alert"
                data-testid="user-profile-modal-meetup-error"
                className="flex items-start gap-2 text-xs font-semibold text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-500/15 border border-amber-300/90 dark:border-amber-400/35 rounded-xl px-3 py-2.5 text-left leading-snug"
              >
                <AlertTriangle
                  className="w-4 h-4 text-amber-600 dark:text-amber-300 shrink-0 mt-0.5"
                  strokeWidth={2.2}
                  aria-hidden="true"
                />
                <span>{meetupError}</span>
              </div>
            )}

            {meetupMatch ? (
              <div
                data-testid="user-profile-modal-match-banner"
                className="space-y-2.5 text-center"
              >
                <p className="text-xs font-bold text-[#10B981]">
                  Karşılıklı eşleşme ✨ {meetupMatch.partnerName} ile sohbete başlayabilirsin.
                </p>
                <button
                  type="button"
                  data-testid="user-profile-modal-open-chat-btn"
                  onClick={() => {
                    const targetMatchId = meetupMatch.matchId;
                    const partnerName = meetupMatch.partnerName;
                    onClose();
                    meetupAction.onOpenMatchChat?.(targetMatchId, partnerName);
                  }}
                  className="w-full min-h-[48px] rounded-2xl bg-[#10B981] hover:bg-emerald-400 active:scale-[0.99] text-[#052319] text-sm font-bold inline-flex items-center justify-center gap-2 transition-all cursor-pointer"
                >
                  <MessageCircle className="w-4 h-4" strokeWidth={2.4} aria-hidden="true" />
                  <span>Sohbete Başla</span>
                </button>
              </div>
            ) : meetupAction.activeMatchId ? (
              <button
                type="button"
                data-testid="user-profile-modal-go-chat-btn"
                onClick={() => {
                  const targetMatchId = meetupAction.activeMatchId ?? null;
                  const partnerName = profile.displayName || initialProfile?.displayName || 'Kullanıcı';
                  onClose();
                  meetupAction.onOpenMatchChat?.(targetMatchId, partnerName);
                }}
                className="w-full min-h-[48px] rounded-2xl bg-[#10B981] hover:bg-emerald-400 active:scale-[0.99] text-[#052319] text-sm font-bold inline-flex items-center justify-center gap-2 transition-all cursor-pointer"
              >
                <MessageCircle className="w-4 h-4" strokeWidth={2.4} aria-hidden="true" />
                <span>Sohbete Git</span>
              </button>
            ) : meetupAction.alreadySent || meetupSentLocally ? (
              <button
                type="button"
                disabled
                data-testid="user-profile-modal-meetup-sent-btn"
                className="w-full min-h-[48px] rounded-2xl bg-emerald-500/15 border border-emerald-500/35 text-emerald-700 dark:text-emerald-300 text-sm font-bold inline-flex items-center justify-center gap-2 cursor-not-allowed"
              >
                <Check className="w-4 h-4" strokeWidth={2.5} aria-hidden="true" />
                <span>İstek Gönderildi</span>
              </button>
            ) : meetupAction.hasIncomingRequest ? (
              <button
                type="button"
                disabled={meetupSending}
                data-testid="user-profile-modal-accept-incoming-btn"
                onClick={() => void handleSendMeetupClick()}
                className="w-full min-h-[48px] rounded-2xl border-0 bg-gradient-to-r from-[#10B981] via-[#06B6D4] to-[#EC4899] hover:brightness-110 active:scale-[0.99] disabled:opacity-65 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-all cursor-pointer shadow-[0_6px_18px_rgba(16,185,129,0.28)]"
              >
                {meetupSending ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" strokeWidth={2.4} aria-hidden="true" />
                    <span>Kabul Ediliyor...</span>
                  </>
                ) : (
                  <>
                    <Check className="w-4 h-4" strokeWidth={2.5} aria-hidden="true" />
                    <span>Tanışma İsteğini Kabul Et</span>
                  </>
                )}
              </button>
            ) : (
              <button
                type="button"
                disabled={meetupSending}
                data-testid="user-profile-modal-meetup-btn"
                onClick={() => void handleSendMeetupClick()}
                className="w-full min-h-[48px] rounded-2xl border-0 bg-neon-gradient bg-no-repeat bg-origin-border bg-clip-border overflow-hidden hover:brightness-110 active:scale-[0.99] disabled:opacity-65 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-all cursor-pointer"
              >
                {meetupSending ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" strokeWidth={2.4} aria-hidden="true" />
                    <span>Gönderiliyor...</span>
                  </>
                ) : (
                  <>
                    <Hand className="w-4 h-4" strokeWidth={2.3} aria-hidden="true" />
                    <span>Tanışmak İstiyorum</span>
                  </>
                )}
              </button>
            )}
          </div>
        )}

        {/* Optional Incoming Meetup Request Footer (Accept / Reject + secondary Mute Requester) */}
        {incomingRequestAction && profile && !errorMessage && (
          <div
            data-testid="user-profile-modal-request-footer"
            className="shrink-0 px-4 py-3.5 bg-white dark:bg-[#0D101D] border-t border-slate-200 dark:border-white/10 space-y-2"
          >
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={Boolean(incomingRequestAction.busy)}
                data-testid="user-profile-modal-reject-btn"
                onClick={() => void incomingRequestAction.onReject()}
                className="min-h-[42px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200/80 border border-slate-200 text-slate-700 dark:bg-white/[0.06] dark:hover:bg-white/[0.11] dark:border-white/12 text-xs font-semibold dark:text-[#CBD5E1] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
              >
                <X className="w-3.5 h-3.5" strokeWidth={2.3} aria-hidden="true" />
                <span>Reddet</span>
              </button>

              <button
                type="button"
                disabled={Boolean(incomingRequestAction.busy)}
                data-testid="user-profile-modal-accept-btn"
                onClick={() => void incomingRequestAction.onAccept()}
                className="min-h-[42px] px-3 rounded-xl border-0 bg-neon-gradient bg-no-repeat bg-origin-border bg-clip-border overflow-hidden hover:brightness-110 shadow-none text-xs font-bold text-white inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-55"
              >
                {incomingRequestAction.busy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Check className="w-3.5 h-3.5" strokeWidth={2.6} aria-hidden="true" />
                )}
                <span>Kabul Et</span>
              </button>
            </div>

            {incomingRequestAction.onMuteRequester && (
              <button
                type="button"
                disabled={Boolean(incomingRequestAction.busy)}
                data-testid="user-profile-modal-mute-requester-btn"
                onClick={() => void incomingRequestAction.onMuteRequester?.()}
                className="w-full min-h-[34px] px-3 rounded-xl bg-rose-50/70 hover:bg-rose-100/80 border border-rose-200/80 text-rose-700 dark:bg-rose-500/10 dark:hover:bg-rose-500/18 dark:border-rose-400/25 dark:text-rose-300 text-[11px] font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
              >
                <BellOff className="w-3.5 h-3.5 shrink-0" strokeWidth={2.1} aria-hidden="true" />
                <span>Bu kişiden istek alma</span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );

  if (typeof document === 'undefined') {
    return modalContent;
  }

  return createPortal(modalContent, document.body);
}
