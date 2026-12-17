import {
  Suspense,
  lazy,
  type FormEvent,
  type TouchEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  ChevronRight,
  ChevronUp,
  Eye,
  Heart,
  ImageOff,
  Loader2,
  MapPin,
  MessageCircle,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import {
  MAX_INSTANT_REACTION_NOTE_LENGTH,
  getMyRadarInstantActivity,
} from '../services/radarInstantService';
import {
  fetchPublicProfileCardById,
  getCachedPublicProfile,
  type InitialUserProfilePreview,
} from '../services/publicProfileCardService';
import type {
  RadarInstant,
  RadarInstantActivityData,
  RadarInstantActivityProfile,
  ReactToRadarInstantResult,
} from '../types/radarInstant';
import {
  INSTANT_ICEBREAKER_CHIPS,
  formatInstantLocationMeta,
  formatInstantRemainingTime,
  type RadarInstantUserGroup,
} from '../utils/radarInstantUi';
import {
  RadarInstantActivitySheet,
  type InstantActivityTab,
  type SelectedActivityUser,
} from './RadarInstantActivitySheet';
import { UserAvatar } from './UserAvatar';
import type { ProfileCardMeetupResult } from './UserProfileCardModal';

const UserProfileCardModal = lazy(() =>
  import('./UserProfileCardModal').then((m) => ({ default: m.UserProfileCardModal }))
);

export interface RadarInstantViewerModalProps {
  open: boolean;
  groups: readonly RadarInstantUserGroup[];
  initialUserKey: string | null;
  initialSlideIndex?: number;
  sentMeetupUserIds?: readonly string[];
  onClose: () => void;
  onMarkViewed: (instantId: string) => Promise<void> | void;
  onReact: (
    instantId: string,
    note?: string | null
  ) => Promise<{ ok: boolean; data?: ReactToRadarInstantResult; error?: string }>;
  onSendMeetupRequest?: (userId: string) => Promise<ProfileCardMeetupResult>;
  onDelete: (instant: RadarInstant) => Promise<{ ok: boolean; error?: string }>;
  onOpenMatchChat: (matchId: string | null, partnerName: string) => void;
  onShowToast?: (message: string) => void;
}

const STORY_AUTO_ADVANCE_MS = 8000;
const SWIPE_DOWN_CLOSE_THRESHOLD_PX = 82;
const SWIPE_UP_ACTIVITY_THRESHOLD_PX = 56;

export function RadarInstantViewerModal({
  open,
  groups,
  initialUserKey,
  initialSlideIndex = 0,
  sentMeetupUserIds = [],
  onClose,
  onMarkViewed,
  onReact,
  onSendMeetupRequest,
  onDelete,
  onOpenMatchChat,
  onShowToast,
}: RadarInstantViewerModalProps) {
  const [activeUserKey, setActiveUserKey] = useState<string | null>(initialUserKey);
  const [slideIndex, setSlideIndex] = useState(initialSlideIndex);
  const [progress, setProgress] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [noteInput, setNoteInput] = useState('');
  const [isInputFocused, setIsInputFocused] = useState(false);
  const [reacting, setReacting] = useState(false);
  const [sendingChip, setSendingChip] = useState<string | null>(null);
  const [acceptingActivityUserId, setAcceptingActivityUserId] = useState<string | null>(null);
  const [reactError, setReactError] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);

  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [profileCardUserId, setProfileCardUserId] = useState<string | null>(null);
  const [activitySheetTab, setActivitySheetTab] = useState<InstantActivityTab | null>(null);
  const [selectedActivityUser, setSelectedActivityUser] = useState<SelectedActivityUser | null>(
    null
  );
  const [activityByInstantId, setActivityByInstantId] = useState<
    Record<string, RadarInstantActivityData>
  >({});
  const [activityLoadingId, setActivityLoadingId] = useState<string | null>(null);
  const [activityErrorByInstantId, setActivityErrorByInstantId] = useState<
    Record<string, string | null>
  >({});
  const [hydratedAuthorPhotos, setHydratedAuthorPhotos] = useState<Record<string, string | null>>(
    {}
  );
  const [matchSuccess, setMatchSuccess] = useState<{
    matchId: string | null;
    partnerName: string;
  } | null>(null);

  // Swipe-down to dismiss / Swipe-up to open own activity sheet state
  const [dragY, setDragY] = useState(0);
  const touchStartRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const swipeDirectionRef = useRef<'down' | 'up' | null>(null);
  const swipeUpDistanceRef = useRef(0);
  const reactLockRef = useRef(false);
  const acceptLockRef = useRef(false);
  const deleteLockRef = useRef(false);
  const markedInModalRef = useRef<Set<string>>(new Set());
  const activityFetchSeqRef = useRef(0);
  const imgRef = useRef<HTMLImageElement | null>(null);

  const groupsRef = useRef(groups);
  groupsRef.current = groups;
  const lastGroupIndexRef = useRef(0);

  // Initialize viewer state only when opening or when explicit target changes
  useEffect(() => {
    if (!open) return;
    const currentGroups = groupsRef.current;
    const targetIdx =
      initialUserKey != null
        ? currentGroups.findIndex((g) => g.userKey === initialUserKey)
        : 0;
    const resolvedIdx = targetIdx >= 0 ? targetIdx : 0;
    const targetGroup = currentGroups[resolvedIdx] ?? null;
    const maxSlide = targetGroup ? Math.max(0, targetGroup.instants.length - 1) : 0;
    const clampedSlide = Math.max(0, Math.min(initialSlideIndex, maxSlide));

    lastGroupIndexRef.current = resolvedIdx;
    setActiveUserKey(targetGroup?.userKey ?? null);
    setSlideIndex(clampedSlide);
    setProgress(0);
    setNoteInput('');
    setReactError(null);
    setConfirmDeleteOpen(false);
    setProfileCardUserId(null);
    setActivitySheetTab(null);
    setSelectedActivityUser(null);
    setMatchSuccess(null);
    setDragY(0);
    setImgFailed(false);
    setImgLoaded(false);
  }, [open, initialUserKey, initialSlideIndex]);

  const foundGroupIndex = useMemo(() => {
    if (!open || groups.length === 0) return -1;
    if (activeUserKey) {
      const idx = groups.findIndex((g) => g.userKey === activeUserKey);
      if (idx >= 0) return idx;
    }
    return Math.min(lastGroupIndexRef.current, groups.length - 1);
  }, [open, groups, activeUserKey]);

  const currentGroup = foundGroupIndex >= 0 ? groups[foundGroupIndex] ?? null : null;
  if (foundGroupIndex >= 0) {
    lastGroupIndexRef.current = foundGroupIndex;
  }

  const clampedSlideIndex = currentGroup
    ? Math.max(0, Math.min(slideIndex, Math.max(0, currentGroup.instants.length - 1)))
    : 0;
  const currentInstant =
    open && currentGroup && currentGroup.instants.length > 0
      ? (currentGroup.instants[clampedSlideIndex] ?? null)
      : null;
  const isActivitySheetOpen = Boolean(activitySheetTab);
  const activeProfileUserId = selectedActivityUser?.profile.user_id ?? profileCardUserId;
  const isProfileCardOpen = Boolean(activeProfileUserId);

  const loadOwnInstantActivity = useCallback(async (instantId: string) => {
    const seq = ++activityFetchSeqRef.current;
    setActivityLoadingId(instantId);
    setActivityErrorByInstantId((prev) => ({ ...prev, [instantId]: null }));

    const res = await getMyRadarInstantActivity(instantId);
    if (activityFetchSeqRef.current !== seq) return;

    setActivityLoadingId((prev) => (prev === instantId ? null : prev));
    if (res.ok && res.data) {
      setActivityByInstantId((prev) => ({
        ...prev,
        [instantId]: res.data!,
      }));
    } else if (!res.ok) {
      setActivityErrorByInstantId((prev) => ({
        ...prev,
        [instantId]: res.error ?? 'Anlık etkileşimleri şu an yüklenemedi.',
      }));
    }
  }, []);

  // Close safely if all groups disappear, or sync active user / slide index if current user's instant was deleted
  useEffect(() => {
    if (!open) return;
    if (groups.length === 0) {
      onClose();
      return;
    }
    if (currentGroup && activeUserKey !== currentGroup.userKey) {
      setActiveUserKey(currentGroup.userKey);
      setSlideIndex(currentGroup.firstUnviewedIndex);
      return;
    }
    if (currentGroup && slideIndex >= currentGroup.instants.length) {
      setSlideIndex(Math.max(0, currentGroup.instants.length - 1));
    }
  }, [open, groups.length, currentGroup, activeUserKey, slideIndex, onClose]);

  // Reset per-slide UI state, mark viewed, background-fetch own activity, and hydrate author photo if absent
  useEffect(() => {
    if (!open || !currentInstant) return;
    setProgress(0);
    setNoteInput('');
    setReactError(null);
    setConfirmDeleteOpen(false);
    setActivitySheetTab(null);
    setSelectedActivityUser(null);
    setImgFailed(false);
    const alreadyComplete = Boolean(
      imgRef.current &&
        imgRef.current.src === currentInstant.imageUrl &&
        imgRef.current.complete &&
        imgRef.current.naturalWidth > 0
    );
    setImgLoaded(alreadyComplete);

    if (!markedInModalRef.current.has(currentInstant.id)) {
      markedInModalRef.current.add(currentInstant.id);
      void onMarkViewed(currentInstant.id);
    }

    if (currentInstant.isMine) {
      void loadOwnInstantActivity(currentInstant.id);
      return;
    }

    if (
      !currentInstant.authorAvatarUrl &&
      hydratedAuthorPhotos[currentInstant.userId] === undefined
    ) {
      const cached = getCachedPublicProfile(currentInstant.userId);
      if (cached) {
        setHydratedAuthorPhotos((prev) => ({
          ...prev,
          [currentInstant.userId]: cached.photos[0] ?? null,
        }));
      } else {
        let cancelled = false;
        void fetchPublicProfileCardById(currentInstant.userId).then((res) => {
          if (cancelled) return;
          setHydratedAuthorPhotos((prev) => ({
            ...prev,
            [currentInstant.userId]: res.ok ? res.profile.photos[0] ?? null : null,
          }));
        });
        return () => {
          cancelled = true;
        };
      }
    }
  }, [
    open,
    currentInstant?.id,
    currentInstant?.isMine,
    currentInstant?.userId,
    currentInstant?.authorAvatarUrl,
    onMarkViewed,
    loadOwnInstantActivity,
    hydratedAuthorPhotos,
  ]);

  const goPrev = useCallback(() => {
    setProgress(0);
    if (!currentGroup) return;
    if (clampedSlideIndex > 0) {
      setSlideIndex(clampedSlideIndex - 1);
      return;
    }
    if (foundGroupIndex > 0) {
      const prevGroup = groups[foundGroupIndex - 1];
      if (prevGroup && prevGroup.instants.length > 0) {
        setActiveUserKey(prevGroup.userKey);
        setSlideIndex(prevGroup.instants.length - 1);
        return;
      }
    }
    setSlideIndex(0);
  }, [currentGroup, clampedSlideIndex, foundGroupIndex, groups]);

  const goNext = useCallback(() => {
    setProgress(0);
    if (!currentGroup) {
      onClose();
      return;
    }
    if (clampedSlideIndex + 1 < currentGroup.instants.length) {
      setSlideIndex(clampedSlideIndex + 1);
      return;
    }
    if (foundGroupIndex + 1 < groups.length) {
      const nextGroup = groups[foundGroupIndex + 1];
      if (nextGroup && nextGroup.instants.length > 0) {
        setActiveUserKey(nextGroup.userKey);
        setSlideIndex(nextGroup.firstUnviewedIndex);
        return;
      }
    }
    onClose();
  }, [currentGroup, clampedSlideIndex, foundGroupIndex, groups, onClose]);

  // Keyboard navigation (yield Escape to Profile Card and Activity Sheet while open)
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (isProfileCardOpen || isActivitySheetOpen) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        if (confirmDeleteOpen) {
          setConfirmDeleteOpen(false);
        } else {
          onClose();
        }
        return;
      }
      if (isInputFocused || confirmDeleteOpen || matchSuccess) return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goPrev();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goNext();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    open,
    isProfileCardOpen,
    isActivitySheetOpen,
    isInputFocused,
    confirmDeleteOpen,
    matchSuccess,
    goPrev,
    goNext,
    onClose,
  ]);

  // Calm progress timer (pauses cleanly when activity sheet or profile card is open, typing, holding, deleting, or celebrating match)
  useEffect(() => {
    if (!open || !currentInstant) return;
    if (
      isPaused ||
      isActivitySheetOpen ||
      isProfileCardOpen ||
      isInputFocused ||
      confirmDeleteOpen ||
      Boolean(matchSuccess) ||
      reacting ||
      deleting
    ) {
      return;
    }

    const tickMs = 50;
    const step = (tickMs / STORY_AUTO_ADVANCE_MS) * 100;
    const interval = window.setInterval(() => {
      setProgress((prev) => {
        if (prev + step >= 100) {
          window.clearInterval(interval);
          window.setTimeout(() => goNext(), 0);
          return 100;
        }
        return prev + step;
      });
    }, tickMs);

    return () => window.clearInterval(interval);
  }, [
    open,
    currentInstant?.id,
    isPaused,
    isActivitySheetOpen,
    isProfileCardOpen,
    isInputFocused,
    confirmDeleteOpen,
    matchSuccess,
    reacting,
    deleting,
    goNext,
  ]);

  const resolvedAuthorAvatarUrl = currentInstant
    ? currentInstant.authorAvatarUrl || hydratedAuthorPhotos[currentInstant.userId] || null
    : null;

  const activeProfilePreview = useMemo<InitialUserProfilePreview | undefined>(() => {
    if (selectedActivityUser) {
      const p = selectedActivityUser.profile;
      return {
        displayName: p.display_name,
        avatarUrl: p.avatar_url,
        avatarId: p.avatar_id,
        photos: p.photos,
        age: p.age,
        gender: p.gender,
        city: p.city,
        category: p.category,
        bio: p.bio,
        statusNote: p.status_note,
        isOnline: p.is_online,
      };
    }
    if (!currentInstant || currentInstant.isMine) return undefined;
    return {
      displayName: currentInstant.authorName,
      avatarUrl: resolvedAuthorAvatarUrl,
      avatarId: currentInstant.authorAvatarId,
      age: currentInstant.authorAge ?? null,
      gender: currentInstant.authorGender ?? null,
      profession: currentInstant.authorProfession ?? null,
      city: currentInstant.city,
      district: currentInstant.district,
    };
  }, [selectedActivityUser, currentInstant, resolvedAuthorAvatarUrl]);

  const alreadySentMeetup = useMemo(() => {
    if (!activeProfileUserId) return false;
    if (selectedActivityUser?.profile.has_pending_request) return true;
    const target = activeProfileUserId.trim().toLowerCase();
    return sentMeetupUserIds.some((id) => id.trim().toLowerCase() === target);
  }, [activeProfileUserId, selectedActivityUser, sentMeetupUserIds]);

  const handleProfileCardMeetupRequest = useCallback(
    async (targetUserId: string): Promise<ProfileCardMeetupResult> => {
      if (!onSendMeetupRequest) {
        return { ok: false, error: 'Tanışma isteği şu an gönderilemiyor.' };
      }
      const res = await onSendMeetupRequest(targetUserId);
      if (res.ok && currentInstant?.isMine) {
        const normalizedTarget = targetUserId.trim().toLowerCase();
        setActivityByInstantId((prev) => {
          const existing = prev[currentInstant.id];
          if (!existing) return prev;
          const patchRow = <
            T extends {
              user_id: string;
              active_match_id: string | null;
              has_pending_request: boolean;
            },
          >(
            row: T
          ): T => {
            if (row.user_id.trim().toLowerCase() !== normalizedTarget) return row;
            if (res.matched) {
              return {
                ...row,
                active_match_id: res.matchId ?? row.active_match_id,
                has_pending_request: false,
              };
            }
            return {
              ...row,
              has_pending_request: true,
            };
          };
          return {
            ...prev,
            [currentInstant.id]: {
              ...existing,
              viewers: existing.viewers.map(patchRow),
              reactions: existing.reactions.map(patchRow),
            },
          };
        });

        setSelectedActivityUser((prev) => {
          if (!prev || prev.profile.user_id.trim().toLowerCase() !== normalizedTarget) {
            return prev;
          }
          return {
            ...prev,
            profile: {
              ...prev.profile,
              active_match_id: res.matched
                ? (res.matchId ?? prev.profile.active_match_id)
                : prev.profile.active_match_id,
              has_pending_request: res.matched ? false : true,
            },
          };
        });
      }
      return res;
    },
    [onSendMeetupRequest, currentInstant?.id, currentInstant?.isMine]
  );

  const handleQuickAcceptIncomingRequest = useCallback(
    async (person: RadarInstantActivityProfile) => {
      if (!onSendMeetupRequest || acceptLockRef.current) return;
      acceptLockRef.current = true;
      setAcceptingActivityUserId(person.user_id);
      try {
        const res = await handleProfileCardMeetupRequest(person.user_id);
        if (!res.ok) {
          onShowToast?.(res.error ?? 'İstek kabul edilemedi. Lütfen tekrar dene.');
          return;
        }
        if (res.matched) {
          setSelectedActivityUser(null);
          setProfileCardUserId(null);
          setActivitySheetTab(null);
          onClose();
          onOpenMatchChat(res.matchId ?? null, person.display_name || 'Kullanıcı');
        } else {
          onShowToast?.('Tanışma isteğin gönderildi.');
        }
      } finally {
        acceptLockRef.current = false;
        setAcceptingActivityUserId(null);
      }
    },
    [onSendMeetupRequest, handleProfileCardMeetupRequest, onClose, onOpenMatchChat, onShowToast]
  );

  if (!open || !currentInstant || typeof document === 'undefined') {
    return null;
  }

  const ownActivity = currentInstant.isMine
    ? (activityByInstantId[currentInstant.id] ?? null)
    : null;
  const liveViewCount = ownActivity?.view_count ?? currentInstant.viewCount;
  const liveReactionCount = ownActivity?.reaction_count ?? currentInstant.reactionCount;

  const openActivitySheet = (tab: InstantActivityTab) => {
    setActivitySheetTab(tab);
    if (!ownActivity && activityLoadingId !== currentInstant.id) {
      void loadOwnInstantActivity(currentInstant.id);
    }
  };

  const locationMeta = formatInstantLocationMeta(currentInstant);
  const remainingLabel = formatInstantRemainingTime(currentInstant.expiresAt, Date.now(), 'verbose');

  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    if (
      e.touches.length !== 1 ||
      isActivitySheetOpen ||
      isProfileCardOpen ||
      isInputFocused ||
      confirmDeleteOpen ||
      matchSuccess
    ) {
      return;
    }
    const target = e.target as HTMLElement;
    if (target.closest('button, input, textarea, form')) return;

    const touch = e.touches[0];
    touchStartRef.current = { x: touch.clientX, y: touch.clientY, time: Date.now() };
    swipeDirectionRef.current = null;
    swipeUpDistanceRef.current = 0;
    setIsPaused(true);
  };

  const handleTouchMove = (e: TouchEvent<HTMLDivElement>) => {
    const start = touchStartRef.current;
    if (!start || e.touches.length !== 1) return;
    const touch = e.touches[0];
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;

    if (!swipeDirectionRef.current && Math.abs(dy) > 14 && Math.abs(dy) > Math.abs(dx) * 1.25) {
      if (dy > 0) {
        swipeDirectionRef.current = 'down';
      } else if (dy < 0 && currentInstant.isMine) {
        swipeDirectionRef.current = 'up';
      }
    }

    if (swipeDirectionRef.current === 'down' && dy > 0) {
      setDragY(Math.min(220, dy));
    } else if (swipeDirectionRef.current === 'up' && dy < 0) {
      swipeUpDistanceRef.current = Math.abs(dy);
    }
  };

  const handleTouchEnd = () => {
    setIsPaused(false);
    touchStartRef.current = null;
    const direction = swipeDirectionRef.current;
    const upDistance = swipeUpDistanceRef.current;
    swipeDirectionRef.current = null;
    swipeUpDistanceRef.current = 0;

    if (direction === 'down' && dragY >= SWIPE_DOWN_CLOSE_THRESHOLD_PX) {
      setDragY(0);
      onClose();
      return;
    }

    setDragY(0);

    if (direction === 'up' && upDistance >= SWIPE_UP_ACTIVITY_THRESHOLD_PX && currentInstant.isMine) {
      openActivitySheet(liveViewCount === 0 && liveReactionCount > 0 ? 'reactions' : 'viewers');
    }
  };

  const submitReaction = async (rawNote: string | null, chipLabel: string | null = null) => {
    if (reactLockRef.current || currentInstant.isMine || currentInstant.hasReacted) return;

    reactLockRef.current = true;
    setReacting(true);
    setSendingChip(chipLabel);
    setReactError(null);

    try {
      const trimmedNote = (rawNote ?? '').trim().slice(0, MAX_INSTANT_REACTION_NOTE_LENGTH);
      const res = await onReact(currentInstant.id, trimmedNote || null);

      if (!res.ok) {
        const errMsg = res.error ?? 'Tepki gönderilemedi. Lütfen tekrar dene.';
        setReactError(errMsg);
        onShowToast?.(errMsg);
        return;
      }

      setNoteInput('');
      if (res.data?.matched) {
        setMatchSuccess({
          matchId: res.data.matchId ?? null,
          partnerName: currentInstant.authorName,
        });
      } else {
        onShowToast?.(trimmedNote ? 'İsteğin ve notun iletildi!' : 'Anlığa yanıtın iletildi.');
      }
    } finally {
      reactLockRef.current = false;
      setReacting(false);
      setSendingChip(null);
    }
  };

  const handleReactSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await submitReaction(noteInput, null);
  };

  const handleConfirmDelete = async () => {
    if (deleteLockRef.current) return;
    deleteLockRef.current = true;
    setDeleting(true);
    try {
      const res = await onDelete(currentInstant);
      if (!res.ok) {
        setReactError(res.error ?? 'Anlık silinemedi.');
        setConfirmDeleteOpen(false);
        return;
      }
      setConfirmDeleteOpen(false);
      onShowToast?.('Anlığın silindi.');
    } finally {
      deleteLockRef.current = false;
      setDeleting(false);
    }
  };

  const modalOpacity = Math.max(0.45, 1 - dragY / 280);

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${currentInstant.authorName} anlığı`}
      data-testid="radar-instant-viewer"
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
      style={{
        transform: dragY > 0 ? `translate3d(0, ${dragY}px, 0)` : undefined,
        opacity: modalOpacity,
        transition:
          dragY > 0
            ? 'none'
            : 'transform 200ms cubic-bezier(0.16, 1, 0.3, 1), opacity 180ms ease',
      }}
      className="fixed inset-0 z-[95] bg-[#0F1115] text-white flex flex-col overflow-hidden select-none"
    >
      {/* Full-bleed Photo Canvas */}
      <div className="relative flex-1 min-h-0 w-full max-w-lg mx-auto flex flex-col bg-[#0F1115] sm:my-4 sm:rounded-3xl sm:overflow-hidden sm:border sm:border-white/10">
        {imgFailed ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#14171F] text-slate-300 px-6 text-center">
            <ImageOff className="w-10 h-10 text-slate-500" strokeWidth={1.8} aria-hidden="true" />
            <p className="text-sm font-medium text-slate-300">Görsel yüklenemedi</p>
          </div>
        ) : (
          <>
            {!imgLoaded && (
              <div
                data-testid="instant-viewer-image-loading"
                aria-hidden="true"
                className="absolute inset-0 bg-[#12151C] flex items-center justify-center overflow-hidden"
              >
                <div className="absolute inset-0 bg-gradient-to-br from-white/[0.03] via-white/[0.07] to-white/[0.02] animate-pulse" />
                <Loader2 className="relative w-7 h-7 text-slate-400/80 animate-spin" strokeWidth={2.2} />
              </div>
            )}
            <img
              ref={imgRef}
              key={currentInstant.id}
              src={currentInstant.imageUrl}
              alt={currentInstant.caption || `${currentInstant.authorName} anlığı`}
              referrerPolicy="no-referrer"
              draggable={false}
              onLoad={() => setImgLoaded(true)}
              onError={() => {
                setImgFailed(true);
                setImgLoaded(true);
              }}
              className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-200 ease-out ${
                imgLoaded ? 'opacity-100' : 'opacity-0'
              }`}
            />
          </>
        )}

        {/* Top Contrast Scrim */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-36 bg-gradient-to-b from-black/85 via-black/45 to-transparent z-10"
        />

        {/* Bottom Contrast Scrim */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-56 bg-gradient-to-t from-[#0F1115]/95 via-[#0F1115]/65 to-transparent z-10"
        />

        {/* Left / Right Tap Navigation Zones */}
        {!matchSuccess && !confirmDeleteOpen && !isProfileCardOpen && !isActivitySheetOpen && (
          <div className="absolute inset-0 z-10 flex">
            <button
              type="button"
              aria-label="Önceki anlık"
              data-testid="instant-viewer-prev-zone"
              onClick={goPrev}
              className="w-[32%] h-full cursor-pointer focus:outline-none"
            />
            <button
              type="button"
              aria-label="Sonraki anlık"
              data-testid="instant-viewer-next-zone"
              onClick={goNext}
              className="flex-1 h-full cursor-pointer focus:outline-none"
            />
          </div>
        )}

        {/* Top Progress Bars + Author Header */}
        <header className="relative z-20 pt-[calc(env(safe-area-inset-top)+12px)] px-3.5 pb-2">
          {/* Per-User Segmented Progress Bars (current user's active Instants in created_at ASC order) */}
          <div data-testid="instant-viewer-progress-bars" className="flex items-center gap-1 mb-3">
            {(currentGroup?.instants ?? [currentInstant]).map((item, idx) => {
              const fillPct =
                idx < clampedSlideIndex ? 100 : idx === clampedSlideIndex ? progress : 0;
              return (
                <div
                  key={item.id}
                  className="h-[2.5px] flex-1 rounded-full bg-white/25 overflow-hidden"
                >
                  <div
                    className="h-full bg-gradient-to-r from-[#06B6D4] via-[#A855F7] to-[#EC4899] rounded-full transition-[width] duration-75 linear"
                    style={{ width: `${fillPct}%` }}
                  />
                </div>
              );
            })}
          </div>

          {/* Author Row */}
          <div className="flex items-center justify-between gap-2">
            {currentInstant.isMine ? (
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-10 h-10 rounded-full p-[1.5px] bg-gradient-to-tr from-[#06B6D4] via-[#A855F7] to-[#EC4899] shrink-0">
                  <div className="w-full h-full rounded-full overflow-hidden bg-[#171A21]">
                    <UserAvatar
                      src={resolvedAuthorAvatarUrl}
                      avatarId={currentInstant.authorAvatarId}
                      gender={currentInstant.authorGender}
                      alt="Profilin"
                      className="w-full h-full object-cover"
                    />
                  </div>
                </div>

                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      data-testid="instant-viewer-author-name"
                      className="text-sm font-bold text-white truncate"
                    >
                      Sen
                    </span>
                  </div>

                  <div
                    data-testid="instant-viewer-meta"
                    className="flex items-center gap-1.5 text-[11.5px] text-slate-300 truncate mt-0.5"
                  >
                    {locationMeta && (
                      <>
                        <span className="inline-flex items-center gap-1 truncate">
                          <MapPin
                            className="w-3 h-3 text-[#06B6D4] shrink-0"
                            strokeWidth={2.2}
                            aria-hidden="true"
                          />
                          <span className="truncate">{locationMeta}</span>
                        </span>
                        <span aria-hidden="true">·</span>
                      </>
                    )}
                    <span className="tabular-nums shrink-0">{remainingLabel}</span>
                  </div>
                </div>
              </div>
            ) : (
              /* Clickable Author Profile Button — pauses story & opens full Profile Card */
              <button
                type="button"
                data-testid="instant-viewer-author-btn"
                onClick={() => setProfileCardUserId(currentInstant.userId)}
                aria-label={`${currentInstant.authorName} profil kartını aç`}
                className="group flex items-center gap-2.5 min-w-0 min-h-[44px] pr-2 py-0.5 rounded-full hover:bg-white/10 active:scale-[0.98] transition-all text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#06B6D4]"
              >
                <div className="w-10 h-10 rounded-full p-[1.5px] bg-gradient-to-tr from-[#06B6D4] via-[#A855F7] to-[#EC4899] shrink-0">
                  <div className="w-full h-full rounded-full overflow-hidden bg-[#171A21]">
                    <UserAvatar
                      src={resolvedAuthorAvatarUrl}
                      avatarId={currentInstant.authorAvatarId}
                      gender={currentInstant.authorGender}
                      alt={currentInstant.authorName}
                      className="w-full h-full object-cover"
                    />
                  </div>
                </div>

                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      data-testid="instant-viewer-author-name"
                      className="text-sm font-bold text-white truncate group-hover:text-cyan-200 transition-colors"
                    >
                      {currentInstant.authorName}
                      {typeof currentInstant.authorAge === 'number' && (
                        <span className="font-normal text-white/80">
                          , {currentInstant.authorAge}
                        </span>
                      )}
                    </span>

                    <ChevronRight
                      className="w-3.5 h-3.5 text-white/70 group-hover:translate-x-0.5 transition-transform shrink-0"
                      strokeWidth={2.4}
                      aria-hidden="true"
                    />
                  </div>

                  {/* Clean sleek metadata: omit raw/empty location clutter */}
                  <div
                    data-testid="instant-viewer-meta"
                    className="flex items-center gap-1.5 text-[11.5px] text-slate-300 truncate mt-0.5"
                  >
                    {locationMeta && (
                      <>
                        <span className="inline-flex items-center gap-1 truncate">
                          <MapPin
                            className="w-3 h-3 text-[#06B6D4] shrink-0"
                            strokeWidth={2.2}
                            aria-hidden="true"
                          />
                          <span className="truncate">{locationMeta}</span>
                        </span>
                        <span aria-hidden="true">·</span>
                      </>
                    )}
                    <span className="tabular-nums shrink-0">{remainingLabel}</span>
                  </div>
                </div>
              </button>
            )}

            {/* Right Controls: Delete (if own) + Close */}
            <div className="flex items-center gap-1 shrink-0">
              {currentInstant.isMine && (
                <button
                  type="button"
                  data-testid="instant-viewer-delete-btn"
                  aria-label="Anlığı sil"
                  onClick={() => setConfirmDeleteOpen(true)}
                  className="min-w-[44px] min-h-[44px] rounded-full bg-black/45 hover:bg-[#FF5A5F]/85 text-white flex items-center justify-center transition-colors cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" strokeWidth={2.2} />
                </button>
              )}

              <button
                type="button"
                data-testid="instant-viewer-close-btn"
                aria-label="Kapat"
                onClick={onClose}
                className="min-w-[44px] min-h-[44px] rounded-full bg-black/45 hover:bg-black/70 text-white flex items-center justify-center transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" strokeWidth={2.3} />
              </button>
            </div>
          </div>
        </header>

        <div className="flex-1" />

        {/* Bottom Caption & Reaction / Own Stats Footer */}
        <footer className="relative z-20 px-4 pb-[calc(env(safe-area-inset-bottom)+16px)] pt-3 space-y-3">
          {currentInstant.caption && (
            <p
              data-testid="instant-viewer-caption"
              className="text-[14px] leading-snug text-white/95 font-medium drop-shadow-sm"
            >
              {currentInstant.caption}
            </p>
          )}

          {reactError && (
            <p
              role="alert"
              data-testid="instant-viewer-error"
              className="text-xs font-medium text-[#FF5A5F] bg-[#FF5A5F]/15 border border-[#FF5A5F]/35 rounded-xl px-3 py-2"
            >
              {reactError}
            </p>
          )}

          {currentInstant.isMine ? (
            <div className="pt-1 flex items-center justify-start gap-2">
              <button
                type="button"
                data-testid="instant-viewer-open-viewers-btn"
                onClick={() => openActivitySheet('viewers')}
                aria-label={`${liveViewCount} görüntülenme listesini aç`}
                className="min-h-[40px] px-3 rounded-xl bg-white/10 hover:bg-white/16 active:scale-[0.98] border border-white/15 text-xs font-semibold text-white inline-flex items-center gap-1.5 tabular-nums transition-all cursor-pointer"
              >
                <Eye className="w-4 h-4 text-[#10B981] shrink-0" strokeWidth={2.2} aria-hidden="true" />
                <span className="whitespace-nowrap">{liveViewCount} görüntülenme</span>
                <ChevronUp className="w-3.5 h-3.5 text-slate-300 shrink-0" strokeWidth={2.2} aria-hidden="true" />
              </button>

              <span className="text-slate-400 text-xs select-none" aria-hidden="true">
                ·
              </span>

              <button
                type="button"
                data-testid="instant-viewer-open-reactions-btn"
                onClick={() => openActivitySheet('reactions')}
                aria-label={`${liveReactionCount} tepki listesini aç`}
                className="min-h-[40px] px-3 rounded-xl bg-white/10 hover:bg-white/16 active:scale-[0.98] border border-white/15 text-xs font-semibold text-white inline-flex items-center gap-1.5 tabular-nums transition-all cursor-pointer"
              >
                <Heart className="w-4 h-4 text-[#FF5A5F] shrink-0" strokeWidth={2.2} aria-hidden="true" />
                <span className="whitespace-nowrap">{liveReactionCount} tepki</span>
              </button>
            </div>
          ) : currentInstant.hasReacted ? (
            <div
              data-testid="instant-viewer-reacted-state"
              className="min-h-[46px] px-4 rounded-2xl bg-[#10B981]/18 border border-[#10B981]/45 text-emerald-200 text-xs font-semibold flex items-center justify-center gap-2"
            >
              <Check className="w-4 h-4 text-[#10B981]" strokeWidth={2.5} aria-hidden="true" />
              <span>Bu anlığa yanıt gönderdin</span>
            </div>
          ) : (
            <div className="space-y-2">
              {/* One-Tap Icebreaker Reaction Chips */}
              <div
                data-testid="instant-viewer-icebreakers"
                aria-label="Hızlı tepki mesajları"
                className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 -mx-1 px-1"
              >
                {INSTANT_ICEBREAKER_CHIPS.map((chip, idx) => {
                  const isThisChipSending = reacting && sendingChip === chip;
                  return (
                    <button
                      key={chip}
                      type="button"
                      disabled={reacting}
                      data-testid={`instant-icebreaker-chip-${idx}`}
                      onClick={() => void submitReaction(chip, chip)}
                      className="min-h-[34px] px-3 py-1 rounded-full bg-white/14 hover:bg-white/22 active:scale-[0.97] disabled:opacity-55 backdrop-blur-md border border-white/20 text-[12px] font-semibold text-white inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#06B6D4]"
                    >
                      {isThisChipSending && (
                        <Loader2 className="w-3 h-3 animate-spin shrink-0" strokeWidth={2.4} />
                      )}
                      <span>{chip}</span>
                    </button>
                  );
                })}
              </div>

              <form onSubmit={(e) => void handleReactSubmit(e)} className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <div className="relative flex-1 min-w-0">
                    <input
                      type="text"
                      value={noteInput}
                      maxLength={MAX_INSTANT_REACTION_NOTE_LENGTH}
                      onFocus={() => setIsInputFocused(true)}
                      onBlur={() => setIsInputFocused(false)}
                      onChange={(e) =>
                        setNoteInput(e.target.value.slice(0, MAX_INSTANT_REACTION_NOTE_LENGTH))
                      }
                      placeholder="Kısa bir not bırak veya tepki gönder..."
                      aria-label="Anlığa not bırak"
                      data-testid="instant-viewer-note-input"
                      className="w-full min-h-[46px] pl-3.5 pr-12 rounded-2xl bg-white/12 backdrop-blur-md border border-white/20 focus:border-[#06B6D4] text-sm text-white placeholder:text-slate-300/75 focus:outline-none"
                    />
                    <span
                      data-testid="instant-viewer-note-counter"
                      className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[10.5px] font-medium text-slate-300/80 tabular-nums"
                    >
                      {noteInput.length}/{MAX_INSTANT_REACTION_NOTE_LENGTH}
                    </span>
                  </div>

                  <button
                    type="submit"
                    disabled={reacting}
                    data-testid="instant-viewer-react-btn"
                    aria-label="Tepki gönder"
                    className="min-h-[46px] px-4 rounded-2xl bg-[#FF5A5F] hover:bg-[#ff6d72] active:scale-[0.98] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0 whitespace-nowrap transition-all cursor-pointer"
                  >
                    {reacting ? (
                      <Loader2 className="w-4 h-4 animate-spin" strokeWidth={2.4} />
                    ) : noteInput.trim().length > 0 ? (
                      <>
                        <Send className="w-3.5 h-3.5" strokeWidth={2.4} />
                        <span>Gönder</span>
                      </>
                    ) : (
                      <>
                        <Heart className="w-3.5 h-3.5 fill-current" strokeWidth={2.2} />
                        <span>İlgilen</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            </div>
          )}
        </footer>

        {/* Delete Confirmation Overlay */}
        {confirmDeleteOpen && (
          <div
            data-testid="instant-delete-confirm"
            className="absolute inset-0 z-30 bg-black/75 backdrop-blur-sm flex items-center justify-center p-5"
          >
            <div className="w-full max-w-xs rounded-3xl bg-[#0F1115] border border-white/12 p-5 text-center space-y-4">
              <div className="w-11 h-11 rounded-2xl bg-[#FF5A5F]/15 border border-[#FF5A5F]/35 text-[#FF5A5F] flex items-center justify-center mx-auto">
                <Trash2 className="w-5 h-5" strokeWidth={2.2} />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">Anlığı silmek istiyor musun?</h3>
                <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                  Bu anlık Radardan hemen kaldırılır ve geri alınamaz.
                </p>
              </div>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => setConfirmDeleteOpen(false)}
                  className="flex-1 min-h-[44px] rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white cursor-pointer transition-colors"
                >
                  Vazgeç
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  data-testid="instant-delete-confirm-btn"
                  onClick={() => void handleConfirmDelete()}
                  className="flex-1 min-h-[44px] rounded-xl bg-[#FF5A5F] hover:bg-[#ff6d72] text-xs font-bold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-60"
                >
                  {deleting ? <Loader2 className="w-4 h-4 animate-spin" /> : <span>Anlığı Sil</span>}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Instant Match Celebration Overlay (`matched: true`) */}
        {matchSuccess && (
          <div
            data-testid="instant-match-overlay"
            className="absolute inset-0 z-30 bg-black/80 backdrop-blur-md flex items-center justify-center p-5"
          >
            <div className="w-full max-w-xs rounded-3xl bg-[#0F1115] border border-[#10B981]/40 p-6 text-center space-y-4">
              <div className="w-14 h-14 rounded-2xl bg-[#10B981]/18 border border-[#10B981]/45 text-[#10B981] flex items-center justify-center mx-auto">
                <MessageCircle className="w-7 h-7" strokeWidth={2.1} />
              </div>

              <div>
                <h3 className="text-lg font-bold text-white">Karşılıklı Eşleşme!</h3>
                <p className="text-xs text-slate-300 mt-1.5 leading-relaxed">
                  <strong className="text-white">{matchSuccess.partnerName}</strong> ile anlık
                  üzerinden eşleştin. Hemen 10 dakikalık sohbete başlayabilirsin.
                </p>
              </div>

              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  data-testid="instant-match-open-chat-btn"
                  onClick={() => {
                    const targetMatchId = matchSuccess.matchId;
                    const partnerName = matchSuccess.partnerName;
                    setMatchSuccess(null);
                    onClose();
                    onOpenMatchChat(targetMatchId, partnerName);
                  }}
                  className="w-full min-h-[48px] rounded-2xl bg-[#10B981] hover:bg-emerald-400 text-[#052319] text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
                >
                  <MessageCircle className="w-4 h-4" strokeWidth={2.4} />
                  <span>Sohbeti Aç</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMatchSuccess(null)}
                  className="w-full min-h-[42px] rounded-xl bg-white/8 hover:bg-white/14 text-xs font-semibold text-slate-300 cursor-pointer transition-colors"
                >
                  Anlıklara Dön
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Own Instant Viewers & Reactions Bottom Sheet (pauses story timer while open) */}
      {currentInstant.isMine && (
        <RadarInstantActivitySheet
          open={isActivitySheetOpen}
          activeTab={activitySheetTab ?? 'viewers'}
          activity={ownActivity}
          fallbackViewCount={currentInstant.viewCount}
          fallbackReactionCount={currentInstant.reactionCount}
          loading={activityLoadingId === currentInstant.id}
          error={activityErrorByInstantId[currentInstant.id] ?? null}
          isProfileCardOpen={isProfileCardOpen}
          acceptingUserId={acceptingActivityUserId}
          onChangeTab={(nextTab) => setActivitySheetTab(nextTab)}
          onRetry={() => void loadOwnInstantActivity(currentInstant.id)}
          onSelectUser={(selection) => setSelectedActivityUser(selection)}
          onAcceptIncomingRequest={
            onSendMeetupRequest ? handleQuickAcceptIncomingRequest : undefined
          }
          onClose={() => {
            setSelectedActivityUser(null);
            setActivitySheetTab(null);
          }}
        />
      )}

      {/* Profile Card Modal (author profile OR viewer/reactor profile; pauses viewer timer while open) */}
      <Suspense fallback={null}>
        {activeProfileUserId && (
          <UserProfileCardModal
            userId={activeProfileUserId}
            initialProfile={activeProfilePreview}
            reactionNote={selectedActivityUser?.reactionNote ?? null}
            preferInitialOnError={Boolean(selectedActivityUser)}
            meetupAction={
              onSendMeetupRequest
                ? {
                    enabled: true,
                    activeMatchId: selectedActivityUser?.profile.active_match_id ?? null,
                    alreadySent: alreadySentMeetup,
                    hasIncomingRequest: Boolean(
                      selectedActivityUser?.profile.has_incoming_request &&
                        !selectedActivityUser?.profile.active_match_id
                    ),
                    onSendMeetupRequest: handleProfileCardMeetupRequest,
                    onOpenMatchChat: (matchId, partnerName) => {
                      setSelectedActivityUser(null);
                      setProfileCardUserId(null);
                      setActivitySheetTab(null);
                      onClose();
                      onOpenMatchChat(matchId, partnerName);
                    },
                  }
                : undefined
            }
            onClose={() => {
              setSelectedActivityUser(null);
              setProfileCardUserId(null);
            }}
          />
        )}
      </Suspense>
    </div>,
    document.body
  );
}
