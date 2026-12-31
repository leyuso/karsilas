import {
  memo,
  type KeyboardEvent,
  type PointerEvent,
  type TouchEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  BellOff,
  Briefcase,
  ChevronLeft,
  ChevronRight,
  Flag,
  Hand,
  History,
  Loader2,
  MapPin,
  MapPinOff,
  MoreVertical,
  Radio,
  RefreshCw,
  RotateCcw,
  Share2,
  Sparkles,
  UserX,
  X,
} from 'lucide-react';
import {
  RADAR_SCOPE_OPTIONS,
  getIntentMeta,
  type DiscoveryCardProfile,
  type IntentFilter,
  type RadarScope,
} from '../types/radar';
import {
  SWIPE_DRAG_START_SLOP_PX,
  SWIPE_PASS_THRESHOLD_PX,
  computeSwipeCardTransform,
  shouldDismissOnSwipeRelease,
} from '../services/cardSwipePhysics';
import { resolveAvatarUrl } from '../services/avatarUrlService';
import { type NearbyCountPermissionState } from '../services/radarDiscoveryService';
import { fetchNationwideProfilesCountRpc } from '../services/appConfigService';
import { DEFAULT_NATIONWIDE_DISABLED_MESSAGE } from '../utils/appConfig';
import { trackEvent } from '../utils/attribution';
import { shareInviteLink } from '../utils/inviteShare';
import { normalizeTurkishCityName } from '../constants/turkishCities';
import {
  buildProfileCardSubtitleRow,
  resolveDiscoveryCardPhotos,
  resolveRadarCardScopeLocationLabel,
  resolveRadarGenderBadgeMeta,
  stepGalleryPhotoIndex,
  type RadarGenderBadgeMeta,
} from '../utils/radarCardHelpers';
import { IntentIcon } from './IntentIcon';
import { UserAvatar } from './UserAvatar';
import {
  extractFirstPhotoSrc,
  resolveUserAvatarVisual,
  type AvatarPhotoInput,
} from '../utils/userAvatarLogic';

interface RadarCardMediaProps {
  src?: string | null;
  photos?: readonly AvatarPhotoInput[] | null;
  avatarId?: string | null;
  gender?: DiscoveryCardProfile['gender'];
  alt: string;
  objectPosition?: string;
  loading?: 'eager' | 'lazy';
  decoding?: 'sync' | 'async';
  fetchPriority?: 'high' | 'low' | 'auto';
}

const RadarCardMedia = memo(function RadarCardMedia({
  src,
  photos,
  avatarId,
  gender,
  alt,
  objectPosition = 'center 20%',
  loading = 'eager',
  decoding = 'async',
  fetchPriority,
}: RadarCardMediaProps) {
  const firstPhotoSrc = extractFirstPhotoSrc(photos);
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [src, firstPhotoSrc, avatarId, gender]);

  const visual = resolveUserAvatarVisual({
    src,
    photos,
    avatarId,
    gender,
    imgError,
    resolveUrl: resolveAvatarUrl,
  });

  if (visual.kind === 'photo') {
    return (
      <img
        src={visual.src}
        alt=""
        aria-label={alt}
        data-testid="radar-card-photo"
        data-avatar-kind="photo"
        loading={loading}
        decoding={decoding}
        fetchPriority={fetchPriority}
        referrerPolicy="no-referrer"
        draggable={false}
        style={{ objectPosition }}
        onError={() => setImgError(true)}
        className="w-full h-full object-cover select-none pointer-events-none"
      />
    );
  }

  return (
    <div
      data-testid="radar-card-avatar-fallback"
      data-avatar-kind="preset"
      className="relative w-full h-full flex items-center justify-center pb-32 bg-gradient-to-br from-slate-200 via-cyan-50/90 to-indigo-100/90 dark:from-[#0C1226] dark:via-[#121B38] dark:to-[#1B1130] overflow-hidden select-none"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-[30%] left-1/2 -translate-x-1/2 -translate-y-1/2 w-64 h-64 rounded-full blur-3xl opacity-45 dark:opacity-35 bg-[radial-gradient(circle,_rgba(0,229,255,0.42)_0%,_rgba(139,92,246,0.28)_55%,_transparent_75%)]"
      />
      <div className="relative w-36 h-36 sm:w-44 sm:h-44 rounded-[34px] p-1.5 bg-white/75 dark:bg-white/[0.08] border border-slate-300/80 dark:border-white/15 shadow-lg shadow-slate-900/10 dark:shadow-black/45">
        <div className="w-full h-full rounded-[28px] overflow-hidden bg-[#0A1320]">
          <UserAvatar
            src={visual.src}
            avatarId={avatarId}
            gender={gender}
            alt={alt}
            loading={loading}
            decoding={decoding}
            fetchPriority={fetchPriority}
            className="w-full h-full object-cover"
          />
        </div>
      </div>
    </div>
  );
});

const RadarGenderBadge = memo(function RadarGenderBadge({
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
        data-testid="radar-card-gender-badge"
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
        data-testid="radar-card-gender-badge"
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
      data-testid="radar-card-gender-badge"
      data-gender="pride"
      className="w-6 h-6 rounded-full inline-flex items-center justify-center shrink-0 bg-[#0b0d17]/75 border border-white/25 shadow-[0_0_10px_rgba(168,85,247,0.3)]"
    >
      <svg
        className="w-4 h-4"
        viewBox="0 0 24 24"
        fill="none"
        strokeLinecap="round"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={gradientId} x1="0%" y1="50%" x2="100%" y2="50%">
            <stop offset="0%" stopColor="#EF4444" />
            <stop offset="25%" stopColor="#F59E0B" />
            <stop offset="50%" stopColor="#10B981" />
            <stop offset="75%" stopColor="#3B82F6" />
            <stop offset="100%" stopColor="#A855F7" />
          </linearGradient>
        </defs>
        <path
          d="M3.5 16.5a8.5 8.5 0 0 1 17 0"
          stroke={`url(#${gradientId})`}
          strokeWidth={2.4}
        />
        <path
          d="M6.8 16.5a5.2 5.2 0 0 1 10.4 0"
          stroke={`url(#${gradientId})`}
          strokeWidth={2.2}
          strokeOpacity={0.9}
        />
        <path
          d="M10 16.5a2 2 0 0 1 4 0"
          stroke={`url(#${gradientId})`}
          strokeWidth={2}
          strokeOpacity={0.85}
        />
      </svg>
    </span>
  );
});

interface RadarScreenProps {
  isVisible: boolean;
  liveLocationLabel: string;
  isLocating: boolean;
  isLoadingRadar?: boolean;
  isVisibilityToggling?: boolean;
  isRefreshingLocation: boolean;
  isRefreshingRadar: boolean;
  locationPermissionDenied: boolean;
  locationUnavailable?: boolean;
  nearbyActiveCount: number | null;
  nearbyCountPermission: NearbyCountPermissionState;
  radarScope: RadarScope;
  intentFilter: IntentFilter;
  queue: DiscoveryCardProfile[];
  showMixedGenderFallbackHint?: boolean;
  canRewind: boolean;
  proximityToast: { id: string; profileName: string } | null;
  onActivateVisibility: () => Promise<void> | void;
  onDeactivateVisibility: () => Promise<void> | void;
  onRefreshLocation: () => void;
  onRetryLocationPermission: () => void;
  onRequestCountLocationPermission: () => void;
  onSelectRadarScope: (scope: RadarScope) => void;
  onSelectIntentFilter: (filter: IntentFilter) => void;
  onPass: (profileId: string) => Promise<void> | void;
  onWave: (profileId: string) => Promise<void> | void;
  onRewind: () => Promise<void> | void;
  onRefreshQueue: () => Promise<void> | void;
  onBlockMeetupRequests?: (
    profile: DiscoveryCardProfile
  ) => Promise<{ ok: boolean; error?: string } | void>;
  onReportProfile?: (profile: DiscoveryCardProfile) => Promise<void> | void;
  onBlockProfile?: (
    profile: DiscoveryCardProfile
  ) => Promise<{ ok: boolean; error?: string } | void> | void;
  onReportInappropriatePhoto?: (
    profile: DiscoveryCardProfile
  ) => Promise<{ ok: boolean; error?: string } | void> | void;
  hasCurrentUserRealPhoto?: boolean;
  onRequireRealPhoto?: () => void;
  currentUserId?: string | null;
  nationwideFeedEnabled?: boolean;
  maintenanceMessage?: string | null;
  onNotify?: (message: string) => void;
  onDismissProximityToast: () => void;
  onClickProximityToast: () => void;
}

const COMMIT_EXIT_DURATION_MS = 270;
const PULL_REFRESH_THRESHOLD_PX = 65;

export function RadarScreen({
  isVisible,
  liveLocationLabel,
  isLocating,
  isLoadingRadar = false,
  isVisibilityToggling = false,
  isRefreshingLocation,
  isRefreshingRadar,
  locationPermissionDenied,
  locationUnavailable = false,
  radarScope,
  intentFilter,
  queue,
  showMixedGenderFallbackHint = false,
  canRewind,
  proximityToast,
  onActivateVisibility,
  onDeactivateVisibility,
  onRefreshLocation,
  onRetryLocationPermission,
  onSelectRadarScope,
  onSelectIntentFilter,
  onPass,
  onWave,
  onRewind,
  onRefreshQueue,
  onBlockMeetupRequests,
  onReportProfile,
  onBlockProfile,
  onReportInappropriatePhoto,
  hasCurrentUserRealPhoto = true,
  onRequireRealPhoto,
  currentUserId = null,
  nationwideFeedEnabled = true,
  maintenanceMessage = null,
  onNotify,
  onDismissProximityToast,
  onClickProximityToast,
}: RadarScreenProps) {
  const topCard = queue[0] ?? null;
  const secondCard = queue[1] ?? null;
  const topPhotos = resolveDiscoveryCardPhotos(topCard);
  const secondPhotos = resolveDiscoveryCardPhotos(secondCard);
  const topDisplayName = topCard?.displayName?.trim() || 'Kullanıcı';
  const topSubtitleRow = buildProfileCardSubtitleRow({
    instantNote: topCard?.liveNote,
    profile: topCard,
  });
  const secondDisplayName = secondCard?.displayName?.trim() || 'Kullanıcı';
  const [activePhotoIndex, setActivePhotoIndex] = useState(0);
  const [visibilityBusy, setVisibilityBusy] = useState(false);
  const [cardMenuMode, setCardMenuMode] = useState<'menu' | 'confirm_mute' | 'confirm_block' | null>(
    null
  );
  const [cardMenuSubmitting, setCardMenuSubmitting] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [nationwideProfilesCount, setNationwideProfilesCount] = useState<number | null>(null);

  // Fetch active nationwide user count when proximity empty state is shown
  useEffect(() => {
    if (
      !isVisible ||
      locationPermissionDenied ||
      radarScope === 'turkey' ||
      Boolean(topCard) ||
      !nationwideFeedEnabled
    ) {
      return;
    }
    let active = true;
    void fetchNationwideProfilesCountRpc().then((count) => {
      if (active && typeof count === 'number') {
        setNationwideProfilesCount(count);
      }
    });
    return () => {
      active = false;
    };
  }, [isVisible, locationPermissionDenied, radarScope, topCard, nationwideFeedEnabled]);

  const nationwideDisabledNotice =
    maintenanceMessage?.trim() || DEFAULT_NATIONWIDE_DISABLED_MESSAGE;

  const handleInviteFriend = async () => {
    const outcome = await shareInviteLink(currentUserId);
    if (outcome.method === 'copy') {
      onNotify?.('Davet bağlantısı kopyalandı.');
    }
  };

  // Immediately close open card safety menu when visibility toggles off
  useEffect(() => {
    setCardMenuMode(null);
  }, [isVisible]);

  // Pull-to-refresh state
  const [pullDistance, setPullDistance] = useState(0);
  const [isPullRefreshing, setIsPullRefreshing] = useState(false);
  const mainContainerRef = useRef<HTMLElement | null>(null);
  const pullTouchStartRef = useRef<{ x: number; y: number } | null>(null);

  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [exitDirection, setExitDirection] = useState<'left' | 'right' | null>(null);

  const dragStartRef = useRef<{ x: number; y: number; time: number; pointerId: number } | null>(
    null
  );
  const movedDuringPointerRef = useRef(false);
  const cardWidthRef = useRef(360);
  const exitTimerRef = useRef<number | null>(null);
  const actionLockRef = useRef(false);
  const hasTrackedFirstCardRef = useRef(false);

  useEffect(() => {
    if (
      !hasTrackedFirstCardRef.current &&
      isVisible &&
      (radarScope === 'turkey' || !locationPermissionDenied) &&
      Boolean(topCard?.id)
    ) {
      hasTrackedFirstCardRef.current = true;
      trackEvent('first_card_viewed');
    }
  }, [isVisible, radarScope, locationPermissionDenied, topCard?.id]);

  useEffect(() => {
    setActivePhotoIndex(0);
    setDragOffset({ x: 0, y: 0 });
    setIsDragging(false);
    setExitDirection(null);
    setCardMenuMode(null);
  }, [topCard?.id]);

  useEffect(() => {
    return () => {
      if (exitTimerRef.current) {
        window.clearTimeout(exitTimerRef.current);
      }
    };
  }, []);

  const safePhotoIndex =
    topPhotos.length > 0 ? Math.min(activePhotoIndex, topPhotos.length - 1) : 0;
  const nextCardCoverUrl = secondPhotos[0]?.src ? resolveAvatarUrl(secondPhotos[0].src) : null;
  const nextGalleryIdx =
    topPhotos.length > 1 ? stepGalleryPhotoIndex(safePhotoIndex, topPhotos.length, 'next') : 0;
  const nextTopGalleryUrl =
    topPhotos.length > 1 && topPhotos[nextGalleryIdx]?.src
      ? resolveAvatarUrl(topPhotos[nextGalleryIdx].src)
      : null;

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const preloaded: HTMLImageElement[] = [];
    const urls = [nextCardCoverUrl, nextTopGalleryUrl].filter(
      (url, index, arr): url is string => Boolean(url) && arr.indexOf(url) === index
    );

    for (const url of urls) {
      const img = new window.Image();
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer';
      img.src = url;
      preloaded.push(img);
    }

    return () => {
      for (const img of preloaded) {
        img.onload = null;
        img.onerror = null;
      }
    };
  }, [nextCardCoverUrl, nextTopGalleryUrl]);

  const isResolvingLocation = isLocating || isRefreshingLocation;
  const shortLocationLabel = isResolvingLocation
    ? 'Konum...'
    : (normalizeTurkishCityName(liveLocationLabel.split(',')[0]?.trim()) ?? 'Konum Aktif');

  const isVisibilityToggleLocked = visibilityBusy || isVisibilityToggling || isLocating;

  const handleToggleVisibility = async () => {
    if (isVisibilityToggleLocked) return;
    setVisibilityBusy(true);
    try {
      if (isVisible) {
        await onDeactivateVisibility();
      } else {
        await onActivateVisibility();
      }
    } finally {
      setVisibilityBusy(false);
    }
  };

  const triggerCardExit = (direction: 'left' | 'right') => {
    if (!topCard || exitDirection || actionLockRef.current) return;
    if (direction === 'right' && !hasCurrentUserRealPhoto) {
      setIsDragging(false);
      setDragOffset({ x: 0, y: 0 });
      onRequireRealPhoto?.();
      return;
    }
    const targetId = topCard.id;

    actionLockRef.current = true;
    setActionBusy(true);
    setExitDirection(direction);
    setIsDragging(false);
    setDragOffset({ x: direction === 'right' ? 460 : -460, y: 24 });

    if (exitTimerRef.current) {
      window.clearTimeout(exitTimerRef.current);
    }

    exitTimerRef.current = window.setTimeout(() => {
      exitTimerRef.current = null;
      setExitDirection(null);
      setDragOffset({ x: 0, y: 0 });
      void (async () => {
        try {
          if (direction === 'right') {
            await onWave(targetId);
          } else {
            await onPass(targetId);
          }
        } finally {
          actionLockRef.current = false;
          setActionBusy(false);
        }
      })();
    }, COMMIT_EXIT_DURATION_MS);
  };

  const handleRewindAction = async () => {
    if (!canRewind || exitDirection || actionLockRef.current) return;
    actionLockRef.current = true;
    setActionBusy(true);
    try {
      await onRewind();
    } finally {
      actionLockRef.current = false;
      setActionBusy(false);
    }
  };

  const handleCardPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!topCard || exitDirection) return;
    if ((e.target as HTMLElement).closest('button')) return;

    cardWidthRef.current = e.currentTarget.clientWidth || 360;
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      time: performance.now(),
      pointerId: e.pointerId,
    };
    movedDuringPointerRef.current = false;
    setIsDragging(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic pointer events
    }
  };

  const handleCardPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current || exitDirection) return;
    const dx = e.clientX - dragStartRef.current.x;
    const dy = e.clientY - dragStartRef.current.y;

    if (Math.abs(dx) > SWIPE_DRAG_START_SLOP_PX || Math.abs(dy) > SWIPE_DRAG_START_SLOP_PX) {
      movedDuringPointerRef.current = true;
    }

    setDragOffset({ x: dx, y: dy });
  };

  const handleCardPointerEnd = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current || !topCard || exitDirection) return;
    const start = dragStartRef.current;
    dragStartRef.current = null;

    const dx = e.clientX - start.x;
    const dt = Math.max(16, performance.now() - start.time);
    const velocityPxPerMs = dx / dt;

    try {
      e.currentTarget.releasePointerCapture(start.pointerId);
    } catch {
      // ignore
    }

    if (!movedDuringPointerRef.current) {
      setIsDragging(false);
      setDragOffset({ x: 0, y: 0 });
      if (topPhotos.length > 1) {
        const rect = e.currentTarget.getBoundingClientRect();
        const relativeX = e.clientX - rect.left;
        if (relativeX < rect.width * 0.35) {
          setActivePhotoIndex((prev) => stepGalleryPhotoIndex(prev, topPhotos.length, 'prev'));
        } else if (relativeX > rect.width * 0.65) {
          setActivePhotoIndex((prev) => stepGalleryPhotoIndex(prev, topPhotos.length, 'next'));
        }
      }
      return;
    }

    if (shouldDismissOnSwipeRelease(dx, velocityPxPerMs)) {
      triggerCardExit('left');
    } else if (dx >= SWIPE_PASS_THRESHOLD_PX) {
      triggerCardExit('right');
    } else {
      setIsDragging(false);
      setDragOffset({ x: 0, y: 0 });
    }
  };

  const handlePullTouchStart = (e: TouchEvent<HTMLElement>) => {
    if (!isVisible || isPullRefreshing || isRefreshingRadar || e.touches.length !== 1) {
      return;
    }
    const scrollTop = mainContainerRef.current?.scrollTop ?? 0;
    if (scrollTop > 0) return;
    const touch = e.touches[0];
    pullTouchStartRef.current = { x: touch.clientX, y: touch.clientY };
  };

  const handlePullTouchMove = (e: TouchEvent<HTMLElement>) => {
    const start = pullTouchStartRef.current;
    if (!start || isPullRefreshing || e.touches.length !== 1) return;
    const touch = e.touches[0];
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;

    if (dy <= 0 || Math.abs(dx) > Math.abs(dy) * 0.85) {
      if (pullDistance > 0) setPullDistance(0);
      return;
    }

    const damped = Math.min(96, Math.round(dy * 0.55));
    if (damped > 8) {
      setPullDistance(damped);
    }
  };

  const handlePullTouchEnd = async () => {
    pullTouchStartRef.current = null;
    if (pullDistance >= PULL_REFRESH_THRESHOLD_PX && !isPullRefreshing) {
      setIsPullRefreshing(true);
      setPullDistance(48);
      try {
        await onRefreshQueue();
      } finally {
        setIsPullRefreshing(false);
        setPullDistance(0);
      }
    } else {
      setPullDistance(0);
    }
  };

  const handleConfirmMuteMeetupRequests = async () => {
    if (!topCard || !onBlockMeetupRequests || cardMenuSubmitting || actionLockRef.current) return;
    actionLockRef.current = true;
    setActionBusy(true);
    setCardMenuSubmitting(true);
    try {
      const result = await onBlockMeetupRequests(topCard);
      if (!result || result.ok) {
        setCardMenuMode(null);
      }
    } finally {
      setCardMenuSubmitting(false);
      actionLockRef.current = false;
      setActionBusy(false);
    }
  };

  const handleOpenReportFromMenu = async () => {
    if (!topCard || cardMenuSubmitting) return;
    setCardMenuMode(null);
    if (onReportProfile) {
      await onReportProfile(topCard);
      return;
    }
    if (onReportInappropriatePhoto) {
      await onReportInappropriatePhoto(topCard);
    }
  };

  const handleConfirmBlockFromMenu = async () => {
    if (!topCard || cardMenuSubmitting || actionLockRef.current) return;
    actionLockRef.current = true;
    setActionBusy(true);
    setCardMenuSubmitting(true);
    try {
      const result = onBlockProfile
        ? await onBlockProfile(topCard)
        : onReportInappropriatePhoto
          ? await onReportInappropriatePhoto(topCard)
          : undefined;
      if (!result || result.ok) {
        setCardMenuMode(null);
      }
    } finally {
      setCardMenuSubmitting(false);
      actionLockRef.current = false;
      setActionBusy(false);
    }
  };

  const handleCardKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!topCard || exitDirection) return;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      triggerCardExit('left');
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      triggerCardExit('right');
    }
  };

  const cardPhysics = computeSwipeCardTransform(dragOffset.x, exitDirection === 'left');
  const effectiveTranslateX = exitDirection === 'right' ? 460 : cardPhysics.translateX;
  const effectiveRotateDeg = exitDirection === 'right' ? 16 : cardPhysics.rotationDeg;
  const waveStampOpacity =
    dragOffset.x > 24 ? Math.min(1, (dragOffset.x - 24) / 70) : exitDirection === 'right' ? 1 : 0;

  const dragProgress = Math.min(1, Math.abs(dragOffset.x) / SWIPE_PASS_THRESHOLD_PX);
  const secondCardScale = 0.96 + dragProgress * 0.04;
  const secondCardTranslateY = 8 - dragProgress * 8;

  const isTurkeyScope = radarScope === 'turkey';
  const topLocationLabel = topCard
    ? resolveRadarCardScopeLocationLabel(
        {
          city: topCard.city,
          district: topCard.district,
          neighborhood: topCard.neighborhood,
        },
        radarScope
      )
    : null;
  const topGenderBadge = topCard ? resolveRadarGenderBadgeMeta(topCard.gender) : null;

  return (
    <div className="relative flex flex-col flex-1 min-h-0 bg-[#F5F7FA] dark:bg-[#070913] overflow-hidden">
      {/* Top Bar: Crisp solid surface with 1px hairline border — zero shadows, glow, or backdrop-blur */}
      <header
        data-testid="radar-top-header"
        className="ios-safe-top-header lg:hidden relative z-[60] pt-[calc(env(safe-area-inset-top)+6px)] pb-1.5 px-3 bg-white dark:bg-[#0b0d17] border-b border-slate-200 dark:border-white/10 shadow-none shrink-0"
      >
        <div className="relative z-10 grid grid-cols-[1fr_auto_1fr] items-center gap-1.5 opacity-100">
          {/* Left: Manual GPS Refresh Pill */}
          <div className="flex items-center min-w-0 justify-self-start">
            <button
              type="button"
              data-testid="header-location-label"
              aria-label="Konumu yenile"
              aria-busy={isResolvingLocation}
              disabled={isResolvingLocation}
              onClick={onRefreshLocation}
              title={isResolvingLocation ? 'Konum alınıyor...' : liveLocationLabel}
              className={`inline-flex items-center gap-1 max-w-[114px] h-8 px-2.5 rounded-full bg-slate-100 hover:bg-slate-200/80 dark:bg-[#101426] dark:hover:bg-[#161C34] text-[11px] font-semibold text-slate-800 dark:text-[#F1F5F9] min-w-0 opacity-100 shadow-none transition-colors cursor-pointer disabled:cursor-wait border ${
                isResolvingLocation
                  ? 'border-cyan-500 dark:border-[#00E5FF]/60'
                  : 'border-slate-200 dark:border-white/12'
              }`}
            >
              {isResolvingLocation ? (
                <Loader2
                  data-testid="header-location-spinner"
                  className="w-3 h-3 text-cyan-600 dark:text-[#00E5FF] shrink-0 animate-spin"
                  strokeWidth={2.3}
                />
              ) : (
                <MapPin
                  className="w-3 h-3 text-cyan-600 dark:text-[#00E5FF] shrink-0"
                  strokeWidth={2.3}
                />
              )}
              <span className="truncate">{shortLocationLabel}</span>
            </button>
          </div>

          {/* Center: Prominent Centered Brand Logo */}
          <div className="justify-self-center flex items-center justify-center select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent]">
            <div className="h-[72px] sm:h-[76px] w-auto bg-transparent flex items-center justify-center shrink-0">
              <img
                src="/assets/aistudio/Designer_7002221c.png"
                alt="Karşılaş"
                width={76}
                height={76}
                loading="eager"
                decoding="async"
                draggable={false}
                data-testid="radar-center-logo"
                className="h-full w-auto object-contain bg-transparent shadow-none opacity-100 block pointer-events-none select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent]"
              />
            </div>
          </div>

          {/* Right: Direct One-Tap Radar On/Off Toggle Pill */}
          <div className="flex items-center justify-end justify-self-end">
            <button
              type="button"
              disabled={isVisibilityToggleLocked}
              aria-pressed={isVisible}
              aria-busy={isVisibilityToggleLocked}
              aria-label={isVisible ? 'Konum açık, kapatmak için dokun' : 'Konum kapalı, açmak için dokun'}
              data-testid="header-visibility-toggle"
              data-location-active={isVisible ? 'true' : 'false'}
              onClick={() => void handleToggleVisibility()}
              className={`h-8 px-2.5 rounded-full inline-flex items-center justify-center gap-1.5 text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer disabled:opacity-70 disabled:cursor-wait shrink-0 border shadow-none opacity-100 ${
                isVisible
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100/70 dark:bg-[#0D1E1B] dark:border-emerald-500/40 dark:text-emerald-400 dark:hover:bg-[#112723]'
                  : 'bg-rose-50 border-rose-200 text-rose-700 hover:bg-rose-100/70 dark:bg-[#1E1018] dark:border-rose-500/35 dark:text-rose-300 dark:hover:bg-[#2A1420]'
              }`}
            >
              {isVisibilityToggleLocked ? (
                <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" strokeWidth={2.3} />
              ) : isVisible ? (
                <MapPin className="w-3.5 h-3.5 shrink-0" strokeWidth={2.3} />
              ) : (
                <MapPinOff className="w-3.5 h-3.5 shrink-0" strokeWidth={2.3} />
              )}
              <span>{isVisible ? 'Konum Açık' : 'Konum Kapalı'}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Discovery Canvas (supports Pull-to-Refresh when at top) */}
      <main
        ref={mainContainerRef}
        onTouchStart={handlePullTouchStart}
        onTouchMove={handlePullTouchMove}
        onTouchEnd={() => void handlePullTouchEnd()}
        onTouchCancel={() => {
          pullTouchStartRef.current = null;
          setPullDistance(0);
        }}
        className="relative z-10 flex-1 min-h-0 flex flex-col px-3.5 pt-2 pb-2 overflow-hidden lg:overflow-y-auto lg:flex-1 lg:flex lg:flex-col lg:items-center lg:justify-center lg:px-8 lg:py-6"
      >
        {(pullDistance > 0 || isPullRefreshing) && (
          <div
            data-testid="radar-pull-refresh-indicator"
            style={{
              height: `${isPullRefreshing ? 40 : Math.min(48, pullDistance * 0.65)}px`,
            }}
            className="flex items-center justify-center overflow-hidden transition-[height] duration-150 shrink-0"
          >
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/95 dark:bg-[#101426]/95 border border-cyan-200 dark:border-[#00E5FF]/35 text-[11px] font-semibold text-cyan-700 dark:text-[#00E5FF]">
              <RefreshCw
                className={`w-3.5 h-3.5 ${
                  isPullRefreshing || pullDistance >= PULL_REFRESH_THRESHOLD_PX ? 'animate-spin' : ''
                }`}
                strokeWidth={2.2}
              />
              <span>
                {isPullRefreshing
                  ? 'Yenileniyor...'
                  : pullDistance >= PULL_REFRESH_THRESHOLD_PX
                    ? 'Yenilemek için bırak'
                    : 'Yenilemek için aşağı çek'}
              </span>
            </span>
          </div>
        )}

        {/* Proximity Micro-Toast */}
        {proximityToast && isVisible && (
          <div className="mb-2 lg:w-full lg:max-w-[430px] rounded-2xl bg-white dark:bg-[#101426] border border-cyan-200 dark:border-[#00E5FF]/35 px-3 py-2 flex items-center justify-between gap-2 shadow-none animate-toast-enter shrink-0">
            <button
              type="button"
              onClick={onClickProximityToast}
              className="flex items-center gap-2 text-left min-w-0 flex-1 cursor-pointer"
            >
              <span className="w-2 h-2 rounded-full bg-cyan-500 dark:bg-[#00E5FF] shadow-none shrink-0" />
              <p className="text-xs text-slate-800 dark:text-[#F8FAFC] leading-snug truncate">
                <strong className="text-cyan-700 dark:text-[#00E5FF]">{proximityToast.profileName}</strong> yakınlarda
                görünür oldu
              </p>
            </button>
            <button
              type="button"
              onClick={onDismissProximityToast}
              aria-label="Bildirimi kapat"
              className="text-xs text-slate-500 dark:text-[#94A3B8] hover:text-slate-900 dark:hover:text-[#F8FAFC] px-2 py-1 cursor-pointer"
            >
              Kapat
            </button>
          </div>
        )}

        {/* Compact Top Segmented Scope Tab Bar (Türkiye genelinde | Yakın çevrende | Çok yakınında) */}
        <div
          role="radiogroup"
          aria-label="Radar kapsamı"
          data-testid="radar-scope-selector"
          className="grid grid-cols-3 gap-0.5 p-0.5 rounded-xl bg-slate-200/75 dark:bg-white/[0.06] border border-slate-200/90 dark:border-white/[0.08] mb-1.5 shrink-0 select-none lg:w-full lg:max-w-[430px] lg:mb-3"
        >
          {RADAR_SCOPE_OPTIONS.map((opt) => {
            const selected = radarScope === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={selected}
                data-testid={`radar-scope-${opt.id}`}
                onClick={() => onSelectRadarScope(opt.id)}
                className={`min-h-[30px] px-1 sm:px-1.5 rounded-[10px] text-[10.5px] sm:text-[11px] font-semibold tracking-[-0.01em] whitespace-nowrap transition-all inline-flex items-center justify-center cursor-pointer select-none outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/75 dark:focus-visible:ring-[#00E5FF]/75 ${
                  selected
                    ? 'bg-white dark:bg-[#161C34] text-slate-900 dark:text-[#F8FAFC] shadow-[0_1px_3px_rgba(15,23,42,0.10)] dark:shadow-[0_1px_4px_rgba(0,0,0,0.35)]'
                    : 'text-slate-600 hover:text-slate-900 dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]'
                }`}
              >
                <span className="truncate">{opt.label}</span>
              </button>
            );
          })}
        </div>

        {/* State 1: Location Sharing OFF — hides profile cards across ALL scopes (including Türkiye Geneli) */}
        {!isVisible ? (
          <div
            data-testid="radar-location-off-state"
            className="flex-1 min-h-0 flex flex-col items-center justify-center text-center px-5"
          >
            <div className="w-full max-w-[340px] rounded-3xl bg-white dark:bg-[#101426] border border-slate-200/90 dark:border-white/12 px-5 py-6 flex flex-col items-center shadow-sm dark:shadow-none">
              <div className="w-14 h-14 rounded-2xl bg-cyan-50 dark:bg-[#00E5FF]/10 border border-cyan-200/80 dark:border-[#00E5FF]/25 flex items-center justify-center mb-4">
                <MapPinOff
                  className="w-6 h-6 text-cyan-600 dark:text-[#22D3EE]"
                  strokeWidth={2}
                  aria-hidden="true"
                />
              </div>

              <h2 className="text-lg font-bold tracking-tight text-slate-900 dark:text-[#F8FAFC]">
                Konum Paylaşımı Kapalı
              </h2>
              <p
                data-testid="radar-visibility-off-banner-copy"
                className="text-sm text-slate-600 dark:text-[#94A3B8] mt-2 max-w-[290px] leading-relaxed"
              >
                Profil kartlarını görmek için konum paylaşımını aç.
              </p>

              <button
                type="button"
                disabled={isVisibilityToggleLocked}
                data-testid="radar-go-visible-btn"
                onClick={() => void handleToggleVisibility()}
                className="mt-5 w-full min-h-[48px] px-6 rounded-2xl border-0 bg-neon-gradient bg-no-repeat bg-origin-border bg-clip-border overflow-hidden hover:brightness-110 active:scale-[0.99] shadow-none text-white font-bold text-sm inline-flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-60 disabled:cursor-wait"
              >
                {isVisibilityToggleLocked ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" strokeWidth={2.3} />
                    <span>Konum Açılıyor...</span>
                  </>
                ) : (
                  <>
                    <MapPin className="w-4 h-4" strokeWidth={2.2} />
                    <span>Konum Paylaşımını Aç</span>
                  </>
                )}
              </button>

              {locationPermissionDenied && (
                <p
                  role="alert"
                  data-testid="location-permission-fallback"
                  className="mt-3 text-xs text-rose-600 dark:text-rose-300 max-w-[280px] leading-relaxed"
                >
                  Tarayıcı konum izni kapalı görünüyor. İzin verdikten sonra tekrar dokunabilirsin.
                </p>
              )}
            </div>
          </div>
        ) : !isTurkeyScope && locationPermissionDenied ? (
          /* State 2: Location Permission Fallback (nearby scopes) */
          <div
            data-testid="location-permission-fallback"
            className="flex-1 min-h-0 flex flex-col items-center justify-center text-center px-5"
          >
            <div className="w-14 h-14 rounded-2xl bg-cyan-50 dark:bg-[#00E5FF]/12 border border-cyan-200 dark:border-[#00E5FF]/30 flex items-center justify-center mb-3.5">
              <MapPin className="w-7 h-7 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2} />
            </div>

            <h2 className="text-lg font-bold text-slate-900 dark:text-[#F8FAFC]">Konum İzni Gerekli</h2>
            <p className="text-sm text-slate-600 dark:text-[#94A3B8] mt-2 max-w-[300px] leading-relaxed">
              Yakındaki kişileri görmek için konum iznine ihtiyacımız var.
            </p>
            <button
              type="button"
              data-testid="retry-location-btn"
              onClick={onRetryLocationPermission}
              className="mt-5 min-h-[46px] px-5 rounded-2xl border-0 bg-neon-gradient bg-no-repeat bg-origin-border bg-clip-border overflow-hidden hover:brightness-110 shadow-none text-white font-semibold text-sm inline-flex items-center gap-2 cursor-pointer"
            >
              <MapPin className="w-4 h-4" />
              <span>Konum İznini Tekrar Dene</span>
            </button>
            {nationwideFeedEnabled && (
              <button
                type="button"
                data-testid="location-permission-switch-turkey-btn"
                onClick={() => onSelectRadarScope('turkey')}
                className="mt-2.5 min-h-[42px] px-4 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 dark:bg-[#101426] dark:border-white/12 dark:text-[#F8FAFC] dark:hover:bg-white/10 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <span>Türkiye Geneline Geç</span>
              </button>
            )}
          </div>
        ) : !isTurkeyScope && locationUnavailable ? (
          /* State 2b: Geolocation Timeout / Unavailable Fallback (nearby scopes, e.g. desktop Wi-Fi) */
          <div
            data-testid="location-unavailable-fallback"
            className="flex-1 min-h-0 flex flex-col items-center justify-center text-center px-5"
          >
            <div className="w-full max-w-[360px] rounded-3xl bg-white dark:bg-[#101426] border border-slate-200/90 dark:border-white/12 px-5 py-6 flex flex-col items-center shadow-sm dark:shadow-none">
              <div className="w-14 h-14 rounded-2xl bg-cyan-50 dark:bg-[#00E5FF]/12 border border-cyan-200 dark:border-[#00E5FF]/30 flex items-center justify-center mb-3.5">
                <MapPin className="w-7 h-7 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2} />
              </div>

              <h2 className="text-lg font-bold text-slate-900 dark:text-[#F8FAFC]">
                Konum Bilgisi Alınamadı
              </h2>
              <p className="text-sm text-slate-600 dark:text-[#94A3B8] mt-2 max-w-[300px] leading-relaxed">
                Tarayıcı konum servisi şu an yanıt vermedi. Tekrar deneyebilir ya da Türkiye genelindeki profilleri keşfedebilirsin.
              </p>

              <button
                type="button"
                data-testid="retry-unavailable-location-btn"
                onClick={onRetryLocationPermission}
                className="mt-5 w-full min-h-[46px] px-5 rounded-2xl border-0 bg-neon-gradient bg-no-repeat bg-origin-border bg-clip-border overflow-hidden hover:brightness-110 shadow-none text-white font-semibold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Konumu Tekrar Dene</span>
              </button>

              {nationwideFeedEnabled && (
                <button
                  type="button"
                  data-testid="location-unavailable-switch-turkey-btn"
                  onClick={() => onSelectRadarScope('turkey')}
                  className="mt-2.5 w-full min-h-[44px] px-4 rounded-2xl bg-slate-100 hover:bg-slate-200/80 border border-slate-200/90 text-slate-800 dark:bg-white/[0.06] dark:border-white/12 dark:text-[#F8FAFC] dark:hover:bg-white/10 text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
                >
                  <span>Türkiye Geneline Geç</span>
                </button>
              )}
            </div>
          </div>
        ) : isTurkeyScope && !nationwideFeedEnabled ? (
          /* State 3: Nationwide Feed Temporarily Disabled via app_config */
          <div
            data-testid="radar-nationwide-maintenance-state"
            className="flex-1 min-h-0 flex flex-col items-center justify-center text-center px-5"
          >
            <div className="w-full max-w-[340px] rounded-3xl bg-white dark:bg-[#101426] border border-amber-200/90 dark:border-amber-400/25 px-5 py-6 flex flex-col items-center shadow-sm dark:shadow-none">
              <div className="w-14 h-14 rounded-2xl bg-amber-50 dark:bg-amber-500/12 border border-amber-200/80 dark:border-amber-400/30 flex items-center justify-center mb-4">
                <AlertCircle
                  className="w-6 h-6 text-amber-600 dark:text-amber-300"
                  strokeWidth={2}
                  aria-hidden="true"
                />
              </div>
              <h2 className="text-lg font-bold tracking-tight text-slate-900 dark:text-[#F8FAFC]">
                Türkiye Geneli Geçici Olarak Bakımda
              </h2>
              <p className="text-sm text-slate-600 dark:text-[#94A3B8] mt-2 max-w-[290px] leading-relaxed">
                {nationwideDisabledNotice}
              </p>
              <button
                type="button"
                data-testid="radar-maintenance-switch-nearby-btn"
                onClick={() => onSelectRadarScope('near_5km')}
                className="mt-5 w-full min-h-[46px] px-5 rounded-2xl border-0 bg-neon-gradient bg-no-repeat bg-origin-border bg-clip-border overflow-hidden hover:brightness-110 active:scale-[0.99] text-white font-bold text-sm inline-flex items-center justify-center gap-2 transition-all cursor-pointer"
              >
                <span>Yakın Çevreye Geç</span>
              </button>
            </div>
          </div>
        ) : isLoadingRadar || (!isTurkeyScope && isLocating) ? (
          /* Loading skeleton while scope/category switch or get_nearby_radar_profiles settles */
          <div
            data-testid="radar-loading-state"
            aria-busy="true"
            aria-live="polite"
            className="flex-1 min-h-0 flex flex-col items-center justify-center px-1 pb-1 lg:w-full"
          >
            <div className="relative w-full max-w-[400px] lg:max-w-[430px] flex-1 min-h-0 max-h-[560px] lg:flex-none lg:h-[min(740px,calc(100vh-140px))] lg:min-h-[540px] lg:max-h-none rounded-[26px] lg:rounded-3xl bg-white dark:bg-[#101426] border border-slate-200/90 dark:border-white/10 overflow-hidden flex flex-col justify-end p-5">
              <div className="absolute inset-0 bg-gradient-to-b from-slate-100/80 via-slate-200/60 to-slate-200/90 dark:from-[#141930] dark:via-[#101426] dark:to-[#0B0F1E] animate-pulse" />
              <div className="relative z-10 flex flex-col gap-3">
                <div className="inline-flex items-center gap-2 self-start px-3 py-1.5 rounded-full bg-white/90 dark:bg-[#161C34]/90 border border-slate-200/80 dark:border-white/10">
                  <Loader2
                    className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF] animate-spin shrink-0"
                    strokeWidth={2.3}
                  />
                  <span className="text-xs font-semibold text-slate-700 dark:text-[#E2E8F0]">
                    {isTurkeyScope ? 'Profiller yükleniyor...' : 'Yakındaki kişiler yükleniyor...'}
                  </span>
                </div>
                <div className="h-6 w-44 rounded-lg bg-slate-300/75 dark:bg-white/10 animate-pulse" />
                <div className="h-4 w-32 rounded-md bg-slate-300/60 dark:bg-white/[0.08] animate-pulse" />
                <div className="flex items-center gap-2 pt-1">
                  <div className="h-7 w-24 rounded-full bg-slate-300/60 dark:bg-white/[0.08] animate-pulse" />
                  <div className="h-7 w-28 rounded-full bg-slate-300/60 dark:bg-white/[0.08] animate-pulse" />
                </div>
              </div>
            </div>
          </div>
        ) : !topCard ? (
          /* State 4: Zero Dead-End Empty Discovery Queue */
          <div
            data-testid="radar-empty-state"
            className="flex-1 min-h-0 flex flex-col items-center justify-center text-center px-5"
          >
            <div className="w-14 h-14 rounded-2xl bg-white dark:bg-[#101426] border border-slate-200 dark:border-white/12 shadow-none flex items-center justify-center mb-3.5">
              <Radio className="w-6 h-6 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2} />
            </div>

            <h2 className="text-lg font-bold text-slate-900 dark:text-[#F8FAFC]">
              {intentFilter !== 'all'
                ? 'Bu kategoride şu an kimse görünmüyor'
                : radarScope === 'turkey'
                  ? 'Şu an listelenecek kullanıcı bulunamadı'
                  : radarScope === 'near_5km'
                    ? 'Yakın çevrende şu an görünür kimse yok'
                    : 'Çok yakınında şu an görünür kimse yok'}
            </h2>

            {intentFilter !== 'all' && (
              <p
                data-testid="radar-empty-active-filter-notice"
                className="mt-1.5 text-xs font-semibold text-cyan-700 dark:text-[#22D3EE]"
              >
                Şu an &apos;{getIntentMeta(intentFilter).label}&apos; filtresi aktif
              </p>
            )}

            <p
              data-testid="radar-empty-state-subtitle"
              className="text-sm text-slate-600 dark:text-[#94A3B8] mt-1.5 max-w-[300px] leading-relaxed"
            >
              {radarScope === 'near_500m'
                ? 'Çok yakınımda'
                : radarScope === 'near_5km'
                  ? 'Yakın çevrende'
                  : 'Türkiye genelinde'}
            </p>

            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              {intentFilter !== 'all' && (
                <button
                  type="button"
                  data-testid="radar-reset-all-categories-btn"
                  onClick={() => onSelectIntentFilter('all')}
                  className="min-h-[44px] px-4 rounded-xl border-0 bg-neon-gradient bg-no-repeat bg-origin-border bg-clip-border overflow-hidden hover:brightness-110 shadow-none text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer select-none outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/75 dark:focus-visible:ring-[#00E5FF]/75 transition-colors"
                >
                  <Sparkles className="w-3.5 h-3.5" strokeWidth={2.2} />
                  <span>Tüm Kategorileri Göster</span>
                </button>
              )}

              {!isTurkeyScope &&
                nationwideFeedEnabled &&
                ((typeof nationwideProfilesCount === 'number' && nationwideProfilesCount > 0) ||
                  radarScope === 'near_5km') && (
                  <button
                    type="button"
                    data-testid="radar-expand-turkey-btn"
                    onClick={() => onSelectRadarScope('turkey')}
                    className={`min-h-[44px] px-4 rounded-xl shadow-none text-xs inline-flex items-center justify-center cursor-pointer select-none outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/75 dark:focus-visible:ring-[#00E5FF]/75 transition-colors ${
                      intentFilter === 'all'
                        ? 'border-0 bg-neon-gradient bg-no-repeat bg-origin-border bg-clip-border overflow-hidden hover:brightness-110 text-white font-bold'
                        : 'bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 dark:bg-[#101426] dark:border-white/12 dark:text-[#F8FAFC] dark:hover:bg-white/10 font-semibold'
                    }`}
                  >
                    <span>Türkiye Geneline Geç</span>
                  </button>
                )}

              {radarScope === 'near_500m' && (
                <button
                  type="button"
                  data-testid="radar-expand-5km-btn"
                  onClick={() => onSelectRadarScope('near_5km')}
                  className={`min-h-[44px] px-4 rounded-xl shadow-none text-xs inline-flex items-center justify-center cursor-pointer select-none outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/75 dark:focus-visible:ring-[#00E5FF]/75 transition-colors ${
                    intentFilter === 'all' &&
                    !(
                      nationwideFeedEnabled &&
                      typeof nationwideProfilesCount === 'number' &&
                      nationwideProfilesCount > 0
                    )
                      ? 'border-0 bg-neon-gradient bg-no-repeat bg-origin-border bg-clip-border overflow-hidden hover:brightness-110 text-white font-bold'
                      : 'bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 dark:bg-[#101426] dark:border-white/12 dark:text-[#F8FAFC] dark:hover:bg-white/10 font-semibold'
                  }`}
                >
                  <span>Yakın Çevreye Geç</span>
                </button>
              )}

              {canRewind && (
                <button
                  type="button"
                  data-testid="radar-empty-rewind-btn"
                  disabled={actionBusy}
                  onClick={() => void handleRewindAction()}
                  aria-label="Geri Al"
                  className="min-h-[44px] px-4 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 dark:bg-[#101426] dark:border-white/12 dark:text-[#F8FAFC] dark:hover:bg-white/10 shadow-none text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-60"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2.2} />
                  <span>Geri Al</span>
                </button>
              )}

              <button
                type="button"
                data-testid="radar-refresh-btn"
                aria-busy={isRefreshingRadar}
                disabled={isRefreshingRadar}
                onClick={onRefreshQueue}
                className="min-h-[44px] px-4 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 dark:bg-[#101426] dark:border-white/12 dark:text-[#F8FAFC] dark:hover:bg-white/10 disabled:opacity-80 shadow-none text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <RefreshCw
                  data-testid="radar-refresh-icon"
                  className={`w-3.5 h-3.5 ${isRefreshingRadar ? 'animate-spin text-cyan-600 dark:text-[#00E5FF]' : ''}`}
                  strokeWidth={2}
                />
                <span>Yenile</span>
              </button>

              <button
                type="button"
                data-testid="radar-empty-invite-btn"
                onClick={() => void handleInviteFriend()}
                className="min-h-[44px] px-4 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 dark:bg-[#101426] dark:border-white/12 dark:text-[#F8FAFC] dark:hover:bg-white/10 shadow-none text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <Share2 className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2.1} />
                <span>Arkadaşını Davet Et</span>
              </button>
            </div>
          </div>
        ) : (
          /* State 5: Full-Height Photo-First Swipeable Card Stack */
          <div className="ios-radar-stage relative flex-1 min-h-0 flex flex-col lg:flex-none lg:w-full lg:max-w-[430px] lg:h-[min(740px,calc(100vh-140px))] lg:min-h-[540px] lg:relative">
            <div className="relative flex-1 min-h-0 flex flex-col lg:w-full lg:h-full lg:relative">
              {secondCard && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 rounded-[28px] lg:rounded-3xl overflow-hidden bg-slate-200 dark:bg-[#101426] border border-slate-200/90 dark:border-white/[0.07]"
                  style={{
                    transform: `translate3d(0, ${secondCardTranslateY}px, 0) scale(${secondCardScale})`,
                    transition: isDragging
                      ? 'none'
                      : 'transform 300ms cubic-bezier(0.19, 1, 0.22, 1), opacity 260ms ease',
                    opacity: 0.72 + dragProgress * 0.28,
                    willChange: isDragging ? 'transform, opacity' : undefined,
                  }}
                >
                  <RadarCardMedia
                    src={secondPhotos[0]?.src}
                    photos={secondPhotos}
                    avatarId={secondCard.avatarId}
                    gender={secondCard.gender}
                    alt={secondDisplayName}
                    objectPosition={secondPhotos[0]?.objectPosition}
                    loading="lazy"
                    decoding="async"
                  />
                  <div className="absolute inset-x-0 bottom-0 h-[42%] bg-gradient-to-t from-[#070913]/85 via-[#070913]/40 to-transparent" />
                </div>
              )}

              <article
                key={topCard.id}
                tabIndex={0}
                aria-label={`${topDisplayName} profili. Sola kaydırarak geç, sağa kaydırarak tanışalım de.`}
                data-testid="radar-profile-card"
                onKeyDown={handleCardKeyDown}
                onPointerDown={handleCardPointerDown}
                onPointerMove={handleCardPointerMove}
                onPointerUp={handleCardPointerEnd}
                onPointerCancel={handleCardPointerEnd}
                className="ios-radar-card relative flex-1 min-h-0 w-full lg:h-full rounded-[28px] lg:rounded-3xl overflow-hidden bg-slate-900 dark:bg-[#101426] border border-slate-300/80 dark:border-white/15 shadow-[0_10px_30px_rgba(15,23,42,0.10)] dark:shadow-[0_14px_34px_rgba(0,0,0,0.45)] lg:shadow-xl select-none touch-none cursor-grab active:cursor-grabbing outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-white/40 animate-card-enter"
                style={{
                  transform: `translate3d(${effectiveTranslateX}px, 0, 0) rotate(${effectiveRotateDeg}deg)`,
                  opacity: exitDirection === 'right' ? 0 : cardPhysics.opacity,
                  transition: isDragging
                    ? 'none'
                    : 'transform 300ms cubic-bezier(0.19, 1, 0.22, 1), opacity 240ms ease',
                  willChange: isDragging ? 'transform, opacity' : undefined,
                }}
              >
                <RadarCardMedia
                  src={topPhotos[safePhotoIndex]?.src ?? topPhotos[0]?.src}
                  photos={topPhotos}
                  avatarId={topCard.avatarId}
                  gender={topCard.gender}
                  alt={topPhotos[safePhotoIndex]?.alt ?? topDisplayName}
                  objectPosition={
                    topPhotos[safePhotoIndex]?.objectPosition ?? 'center 20%'
                  }
                  loading="eager"
                  decoding="async"
                  fetchPriority="high"
                />

                {/* Subtle photo index dots + 1/N indicator & faint semi-transparent edge arrows when user has multiple photos */}
                {topPhotos.length > 1 && (() => {
                  const canGoPrev = safePhotoIndex > 0;
                  const canGoNext = safePhotoIndex < topPhotos.length - 1;
                  return (
                    <>
                      <div
                        data-testid="radar-photo-progress"
                        aria-label={`Fotoğraf ${safePhotoIndex + 1} / ${topPhotos.length}`}
                        className="absolute top-3.5 left-1/2 -translate-x-1/2 z-20 inline-flex items-center gap-1.5 px-2 py-1 rounded-full bg-black/45 backdrop-blur-sm border border-white/15 pointer-events-none select-none"
                      >
                        <div
                          data-testid="radar-photo-dots"
                          className="inline-flex items-center gap-1"
                          aria-hidden="true"
                        >
                          {topPhotos.map((photo, idx) => (
                            <span
                              key={photo.id}
                              data-active={idx === safePhotoIndex ? 'true' : 'false'}
                              className={`h-1.5 rounded-full transition-all ${
                                idx === safePhotoIndex
                                  ? 'w-3.5 bg-white'
                                  : 'w-1.5 bg-white/40'
                              }`}
                            />
                          ))}
                        </div>
                        <span
                          data-testid="radar-photo-counter"
                          className="text-[10px] font-semibold text-white/90 tabular-nums leading-none"
                        >
                          {safePhotoIndex + 1}/{topPhotos.length}
                        </span>
                      </div>

                      <button
                        type="button"
                        data-testid="radar-photo-prev-btn"
                        data-boundary={canGoPrev ? 'false' : 'true'}
                        aria-label="Önceki fotoğraf"
                        aria-disabled={!canGoPrev}
                        onPointerDown={(e) => e.stopPropagation()}
                        onPointerMove={(e) => e.stopPropagation()}
                        onPointerUp={(e) => e.stopPropagation()}
                        onTouchStart={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          if (!canGoPrev) return;
                          setActivePhotoIndex((prev) =>
                            Math.max(0, Math.min(prev, topPhotos.length - 1) - 1)
                          );
                        }}
                        className={`pointer-events-auto absolute left-2 top-[42%] -translate-y-1/2 z-30 w-9 h-9 rounded-full backdrop-blur-[2px] border flex items-center justify-center transition-all select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent] outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-white/85 ${
                          canGoPrev
                            ? 'bg-black/28 hover:bg-black/55 lg:hover:bg-black/70 lg:hover:scale-105 focus-visible:bg-black/55 active:scale-95 border-white/20 text-white/80 hover:text-white focus-visible:text-white cursor-pointer'
                            : 'opacity-30 bg-black/18 border-white/12 text-white/55 cursor-default'
                        }`}
                      >
                        <ChevronLeft
                          className="w-5 h-5 pointer-events-none"
                          strokeWidth={2.3}
                          aria-hidden="true"
                        />
                      </button>

                      <button
                        type="button"
                        data-testid="radar-photo-next-btn"
                        data-boundary={canGoNext ? 'false' : 'true'}
                        aria-label="Sonraki fotoğraf"
                        aria-disabled={!canGoNext}
                        onPointerDown={(e) => e.stopPropagation()}
                        onPointerMove={(e) => e.stopPropagation()}
                        onPointerUp={(e) => e.stopPropagation()}
                        onTouchStart={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          if (!canGoNext) return;
                          setActivePhotoIndex((prev) =>
                            Math.min(topPhotos.length - 1, Math.min(prev, topPhotos.length - 1) + 1)
                          );
                        }}
                        className={`pointer-events-auto absolute right-2 top-[42%] -translate-y-1/2 z-30 w-9 h-9 rounded-full backdrop-blur-[2px] border flex items-center justify-center transition-all select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent] outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-white/85 ${
                          canGoNext
                            ? 'bg-black/28 hover:bg-black/55 lg:hover:bg-black/70 lg:hover:scale-105 focus-visible:bg-black/55 active:scale-95 border-white/20 text-white/80 hover:text-white focus-visible:text-white cursor-pointer'
                            : 'opacity-30 bg-black/18 border-white/12 text-white/55 cursor-default'
                        }`}
                      >
                        <ChevronRight
                          className="w-5 h-5 pointer-events-none"
                          strokeWidth={2.3}
                          aria-hidden="true"
                        />
                      </button>
                    </>
                  );
                })()}

                {/* Top-Left Prominent 3-Dot Profile Safety Menu */}
                {(onBlockMeetupRequests || onReportProfile || onBlockProfile || onReportInappropriatePhoto) && (
                  <div className="absolute top-3.5 left-3.5 z-20 flex items-center">
                    <button
                      type="button"
                      data-testid="radar-card-more-trigger"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        setCardMenuMode('menu');
                      }}
                      aria-label={`${topDisplayName} için seçenekler`}
                      aria-haspopup="dialog"
                      title="Seçenekler"
                      className="w-10 h-10 rounded-full bg-black/55 hover:bg-black/75 active:scale-95 backdrop-blur-md border border-white/25 text-white shadow-[0_4px_14px_rgba(0,0,0,0.35)] flex items-center justify-center transition-all cursor-pointer"
                    >
                      <MoreVertical className="w-5 h-5" strokeWidth={2.4} aria-hidden="true" />
                    </button>
                  </div>
                )}

                {/* Top-Right Scope-Aware Location Badge */}
                {topLocationLabel && (
                  <div className="absolute top-3.5 right-3.5 z-20 flex flex-col items-end max-w-[68%]">
                    <div
                      data-testid="radar-card-city"
                      aria-label={
                        radarScope === 'turkey'
                          ? `Şehir: ${topLocationLabel}`
                          : `Konum: ${topLocationLabel}`
                      }
                      className="pointer-events-none inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#0b0d17]/80 border border-white/15 shadow-none text-xs font-semibold text-[#F8FAFC] max-w-full"
                    >
                      <MapPin
                        className="w-3.5 h-3.5 text-[#00E5FF] shrink-0"
                        strokeWidth={2.2}
                        aria-hidden="true"
                      />
                      <span className="truncate">{topLocationLabel}</span>
                    </div>
                  </div>
                )}

                {/* Swipe Feedback Stamps */}
                {waveStampOpacity > 0.04 && (
                  <div
                    aria-hidden="true"
                    style={{ opacity: waveStampOpacity }}
                    className="pointer-events-none absolute top-14 left-5 z-20 -rotate-12 px-3.5 py-1.5 rounded-xl border-2 border-[#00E5FF] bg-[#070913]/90 shadow-none"
                  >
                    <span className="text-base font-extrabold tracking-wide text-[#00E5FF]">
                      TANIŞALIM
                    </span>
                  </div>
                )}

                {cardPhysics.passBadgeOpacity > 0.04 && (
                  <div
                    aria-hidden="true"
                    style={{ opacity: cardPhysics.passBadgeOpacity }}
                    className="pointer-events-none absolute top-14 right-5 z-20 rotate-12 px-3.5 py-1.5 rounded-xl border-2 border-[#EC4899] bg-[#070913]/90 shadow-none"
                  >
                    <span className="text-base font-extrabold tracking-wide text-[#EC4899]">
                      GEÇ
                    </span>
                  </div>
                )}

                {/* Tight bottom gradient scrim keeping metadata & actions crisp without darkening the photo center */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 bottom-0 h-[40%] bg-gradient-to-t from-[#070913]/92 via-[#070913]/52 to-transparent"
                />

                {/* Bottom Card Hierarchy: (1) Full Name, Age & Gender -> (2) Single-Line Note/Profession -> (3) Single-Row Category & Past-Chat Badges -> Action Row */}
                <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 px-3 pb-3 pt-8 flex flex-col gap-2">
                  <div className="min-w-0 space-y-1.5 drop-shadow-[0_1px_4px_rgba(0,0,0,0.55)]">
                    {/* 1. Full Name, Age & Gender Icon */}
                    <div className="flex flex-nowrap items-center gap-x-2 min-w-0">
                      <h2
                        data-testid="radar-card-name"
                        className="text-[21px] sm:text-2xl leading-tight tracking-tight text-white font-bold truncate"
                      >
                        {topDisplayName}
                        {typeof topCard.age === 'number' && (
                          <span className="font-normal text-white/90 tabular-nums">, {topCard.age}</span>
                        )}
                      </h2>
                      {topGenderBadge && <RadarGenderBadge meta={topGenderBadge} />}
                    </div>

                    {/* 2. Compact Single-Line Status Note + Profession; omitted cleanly when empty */}
                    {topSubtitleRow.hasAny && (
                      <div
                        data-testid="radar-card-subtitle-row"
                        className="flex flex-nowrap items-center gap-1.5 min-w-0 max-w-full mt-0.5 mb-1.5 overflow-hidden"
                      >
                        {topSubtitleRow.quotedNote && (
                          <span
                            data-testid="radar-card-bio"
                            className="text-xs leading-tight text-white/95 min-w-0 truncate"
                          >
                            {topSubtitleRow.quotedNote}
                          </span>
                        )}

                        {topSubtitleRow.occupation && (
                          <span
                            data-testid="radar-card-occupation"
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#0D1326]/90 border border-[#00E5FF]/35 text-[10.5px] font-semibold text-[#F8FAFC] leading-none shrink-0 max-w-[48%] overflow-hidden"
                          >
                            <Briefcase
                              className="w-3 h-3 text-[#00E5FF] shrink-0"
                              strokeWidth={2.2}
                              aria-hidden="true"
                            />
                            <span className="truncate">{topSubtitleRow.occupation}</span>
                          </span>
                        )}

                        {topSubtitleRow.suffix && (
                          <span
                            data-testid="radar-card-profession-suffix"
                            className="text-xs font-normal text-white/75 leading-tight min-w-0 truncate"
                          >
                            {topSubtitleRow.suffix}
                          </span>
                        )}
                      </div>
                    )}

                    {/* 3. Single-Row Meta: Category pill + Prior-Interaction pill side-by-side (never wraps to 2 lines) */}
                    {(topCard.hasExplicitCategory !== false || topCard.hasChattedBefore) && (
                      <div
                        data-testid="radar-card-meta"
                        className="flex flex-nowrap items-center gap-1.5 min-w-0 w-full"
                      >
                        {topCard.hasExplicitCategory !== false && (
                          <span
                            data-testid="radar-card-category"
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-[#0D1326]/92 border border-[#00E5FF]/40 shadow-none text-[10px] font-semibold text-[#F8FAFC] leading-none whitespace-nowrap shrink-0"
                          >
                            <IntentIcon
                              intent={topCard.intent}
                              className="w-3 h-3 text-[#00E5FF] shrink-0"
                            />
                            <span>{getIntentMeta(topCard.intent).label}</span>
                          </span>
                        )}

                        {topCard.hasChattedBefore && (
                          <span
                            data-testid="radar-past-chat-badge"
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-amber-500/22 border border-amber-300/50 text-[10px] font-semibold text-amber-100 leading-none whitespace-nowrap min-w-0 overflow-hidden"
                          >
                            <History
                              className="w-3 h-3 text-amber-300 shrink-0"
                              strokeWidth={2.2}
                              aria-hidden="true"
                            />
                            <span className="truncate">
                              {topCard.previousChatNotice || 'Bu kişiyle daha önce eşleştin ve konuştun'}
                            </span>
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Balanced 3-Button Action Row: Geri Al (Left) — Tanışmak İstiyorum (Center) — Geç (Right) */}
                  <div
                    data-testid="radar-card-action-row"
                    className="pointer-events-auto flex items-center gap-2 pt-0.5"
                  >
                    <button
                      type="button"
                      data-testid="radar-rewind-btn"
                      disabled={!canRewind || actionBusy}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleRewindAction();
                      }}
                      aria-label="Geri Al"
                      title="Geri Al"
                      className={`w-[62px] sm:w-[68px] shrink-0 min-h-[46px] px-1.5 rounded-2xl border shadow-none whitespace-nowrap inline-flex flex-col items-center justify-center gap-0.5 transition-colors lg:transition-all select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent] outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-white/80 ${
                        canRewind && !actionBusy
                          ? 'bg-[#0b0d17]/85 hover:bg-[#161C34] lg:hover:-translate-y-0.5 active:scale-[0.97] border-white/20 text-[#F8FAFC] cursor-pointer'
                          : 'bg-[#0b0d17]/60 border-white/12 text-white/70 opacity-40 cursor-not-allowed'
                      }`}
                    >
                      <RotateCcw
                        className={`w-3.5 h-3.5 shrink-0 pointer-events-none ${
                          canRewind ? 'text-[#00E5FF]' : 'text-white/70'
                        }`}
                        strokeWidth={2.3}
                        aria-hidden="true"
                      />
                      <span className="text-[10px] font-bold leading-none">Geri Al</span>
                    </button>

                    <button
                      type="button"
                      data-testid="radar-wave-btn"
                      disabled={actionBusy}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        triggerCardExit('right');
                      }}
                      aria-label={`${topDisplayName} ile tanışmak istiyorum`}
                      className="flex-1 min-w-0 min-h-[46px] px-2.5 sm:px-3 rounded-2xl border border-white/25 bg-[linear-gradient(135deg,#0284C7_0%,#6D28D9_52%,#DB2777_100%)] bg-no-repeat bg-origin-border bg-clip-border overflow-hidden hover:brightness-110 lg:hover:-translate-y-0.5 active:scale-[0.98] shadow-[0_4px_16px_rgba(2,132,199,0.34)] text-white [text-shadow:0_1px_2px_rgba(0,0,0,0.4)] font-bold text-[12.5px] sm:text-sm whitespace-nowrap inline-flex items-center justify-center gap-1.5 transition-colors lg:transition-all cursor-pointer select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent] outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-white/85 disabled:opacity-75 disabled:cursor-wait"
                    >
                      <Hand className="w-4 h-4 shrink-0 pointer-events-none" strokeWidth={2.3} aria-hidden="true" />
                      <span className="truncate">Tanışmak İstiyorum</span>
                    </button>

                    <button
                      type="button"
                      data-testid="radar-pass-btn"
                      disabled={actionBusy}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        triggerCardExit('left');
                      }}
                      aria-label={`${topDisplayName} profilini geç`}
                      title="Geç"
                      className="w-[62px] sm:w-[68px] shrink-0 min-h-[46px] px-1.5 rounded-2xl bg-[#DC2626] hover:bg-[#B91C1C] lg:hover:-translate-y-0.5 active:scale-[0.97] border border-red-300/40 shadow-[0_2px_10px_rgba(220,38,38,0.42)] text-white whitespace-nowrap inline-flex flex-col items-center justify-center gap-0.5 transition-colors lg:transition-all cursor-pointer select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent] outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-white/95 disabled:opacity-60 disabled:cursor-wait"
                    >
                      <X className="w-3.5 h-3.5 shrink-0 pointer-events-none" strokeWidth={2.5} aria-hidden="true" />
                      <span className="text-[10px] font-bold leading-none">Geç</span>
                    </button>
                  </div>
                </div>
              </article>
            </div>
          </div>
        )}
      </main>

      {/* Radar Card 3-Dot Bottom Action Sheet (Mute Meetup Requests / Report / Block) */}
      {cardMenuMode &&
        topCard &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Profil seçenekleri"
            data-testid="radar-card-action-sheet"
            onClick={() => {
              if (!cardMenuSubmitting) setCardMenuMode(null);
            }}
            className="fixed inset-0 z-[105] bg-slate-950/60 dark:bg-black/75 backdrop-blur-sm flex items-end sm:items-center lg:items-center lg:justify-center justify-center sm:p-4 lg:p-6"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-[400px] lg:max-w-lg rounded-t-3xl sm:rounded-3xl lg:rounded-2xl lg:my-auto bg-white dark:bg-[#0D101D] border-t sm:border border-slate-200/90 dark:border-white/12 text-slate-900 dark:text-[#F8FAFC] shadow-[0_24px_64px_rgba(0,0,0,0.5)] overflow-hidden animate-toast-enter pb-[calc(env(safe-area-inset-bottom)+14px)] sm:pb-4 lg:pb-4"
            >
              {/* Mobile grab handle */}
              <div className="sm:hidden flex justify-center pt-2.5 pb-1">
                <span className="w-10 h-1 rounded-full bg-slate-300 dark:bg-white/20" aria-hidden="true" />
              </div>

              {cardMenuMode === 'menu' && (
                <div className="px-4 pt-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 pb-1">
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC] truncate">
                        {topDisplayName}
                      </h3>
                      <p className="text-[11.5px] text-slate-500 dark:text-[#94A3B8]">
                        Güvenlik ve gizlilik seçenekleri
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-label="Kapat"
                      onClick={() => setCardMenuMode(null)}
                      className="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.07] dark:hover:bg-white/14 text-slate-500 dark:text-[#94A3B8] flex items-center justify-center transition-colors cursor-pointer shrink-0"
                    >
                      <X className="w-4 h-4" strokeWidth={2.2} />
                    </button>
                  </div>

                  <div className="space-y-2">
                    {onBlockMeetupRequests && (
                      <button
                        type="button"
                        data-testid="radar-action-mute-meetup"
                        onClick={() => setCardMenuMode('confirm_mute')}
                        className="w-full min-h-[58px] px-3.5 py-3 rounded-2xl bg-amber-50/80 hover:bg-amber-100/80 dark:bg-amber-500/10 dark:hover:bg-amber-500/16 border border-amber-200/90 dark:border-amber-400/30 flex items-center gap-3 text-left transition-colors cursor-pointer"
                      >
                        <span className="w-10 h-10 rounded-xl bg-amber-500/15 dark:bg-amber-400/18 border border-amber-400/35 text-amber-600 dark:text-amber-300 flex items-center justify-center shrink-0">
                          <BellOff className="w-4.5 h-4.5" strokeWidth={2.2} />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-[13px] font-bold text-slate-900 dark:text-[#F8FAFC] leading-snug">
                            Bu kullanıcıdan tanışma isteğini engelle
                          </p>
                          <p className="text-[11px] text-slate-600 dark:text-amber-200/80 leading-snug mt-0.5">
                            Sana tanışma isteği gönderemez, istek denerse uyarı alır.
                          </p>
                        </div>
                      </button>
                    )}

                    {(onReportProfile || onReportInappropriatePhoto) && (
                      <button
                        type="button"
                        data-testid="radar-action-report-user"
                        onClick={() => void handleOpenReportFromMenu()}
                        className="w-full min-h-[54px] px-3.5 py-2.5 rounded-2xl bg-slate-50 hover:bg-slate-100 dark:bg-white/[0.04] dark:hover:bg-white/[0.08] border border-slate-200/85 dark:border-white/10 flex items-center gap-3 text-left transition-colors cursor-pointer"
                      >
                        <span className="w-10 h-10 rounded-xl bg-rose-500/12 border border-rose-400/30 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                          <Flag className="w-4 h-4" strokeWidth={2.2} />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-[13px] font-bold text-slate-900 dark:text-[#F8FAFC] leading-snug">
                            Şikayet Et
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-[#94A3B8] leading-snug mt-0.5">
                            Uygunsuz profil veya fotoğrafı bildir
                          </p>
                        </div>
                      </button>
                    )}

                    {(onBlockProfile || onReportInappropriatePhoto) && (
                      <button
                        type="button"
                        data-testid="radar-action-block-user"
                        onClick={() => setCardMenuMode('confirm_block')}
                        className="w-full min-h-[54px] px-3.5 py-2.5 rounded-2xl bg-red-50/70 hover:bg-red-100/75 dark:bg-red-500/10 dark:hover:bg-red-500/16 border border-red-200/80 dark:border-red-400/25 flex items-center gap-3 text-left transition-colors cursor-pointer"
                      >
                        <span className="w-10 h-10 rounded-xl bg-red-500/15 border border-red-400/30 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
                          <UserX className="w-4 h-4" strokeWidth={2.2} />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-[13px] font-bold text-red-700 dark:text-red-300 leading-snug">
                            Kullanıcıyı Engelle
                          </p>
                          <p className="text-[11px] text-red-600/80 dark:text-red-300/75 leading-snug mt-0.5">
                            Radarda gizle ve tüm iletişimi engelle
                          </p>
                        </div>
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => setCardMenuMode(null)}
                    className="w-full min-h-[44px] rounded-2xl bg-slate-100 hover:bg-slate-200/80 dark:bg-white/[0.06] dark:hover:bg-white/[0.1] text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
                  >
                    Vazgeç
                  </button>
                </div>
              )}

              {cardMenuMode === 'confirm_mute' && (
                <div data-testid="radar-confirm-mute-panel" className="px-4 pt-3.5 space-y-3.5">
                  <div className="flex items-start gap-3">
                    <span className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-400/35 text-amber-600 dark:text-amber-300 flex items-center justify-center shrink-0 mt-0.5">
                      <BellOff className="w-5 h-5" strokeWidth={2.2} />
                    </span>
                    <div className="min-w-0 space-y-1">
                      <h3 className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC]">
                        Tanışma İsteklerini Engelle
                      </h3>
                      <p className="text-xs text-slate-600 dark:text-[#94A3B8] leading-relaxed">
                        <span className="font-semibold text-slate-800 dark:text-slate-200">
                          {topDisplayName}
                        </span>{' '}
                        sana tanışma isteği gönderemez, istek denerse uyarı alır. İstediğin zaman
                        Ayarlar&apos;dan bu engeli kaldırabilirsin.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 pt-1">
                    <button
                      type="button"
                      disabled={cardMenuSubmitting}
                      onClick={() => setCardMenuMode('menu')}
                      className="min-h-[44px] rounded-2xl bg-slate-100 hover:bg-slate-200/80 dark:bg-white/[0.07] dark:hover:bg-white/12 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      Vazgeç
                    </button>
                    <button
                      type="button"
                      disabled={cardMenuSubmitting}
                      data-testid="radar-confirm-mute-btn"
                      onClick={() => void handleConfirmMuteMeetupRequests()}
                      className="min-h-[44px] rounded-2xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
                    >
                      {cardMenuSubmitting ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Engelleniyor...</span>
                        </>
                      ) : (
                        <span>İstekleri Engelle</span>
                      )}
                    </button>
                  </div>
                </div>
              )}

              {cardMenuMode === 'confirm_block' && (
                <div data-testid="radar-confirm-block-panel" className="px-4 pt-3.5 space-y-3.5">
                  <div className="flex items-start gap-3">
                    <span className="w-10 h-10 rounded-xl bg-red-500/15 border border-red-400/35 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0 mt-0.5">
                      <UserX className="w-5 h-5" strokeWidth={2.2} />
                    </span>
                    <div className="min-w-0 space-y-1">
                      <h3 className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC]">
                        Kullanıcıyı Engelle
                      </h3>
                      <p className="text-xs text-slate-600 dark:text-[#94A3B8] leading-relaxed">
                        <span className="font-semibold text-slate-800 dark:text-slate-200">
                          {topDisplayName}
                        </span>{' '}
                        engellendiğinde birbirinizi radarda görmez ve iletişim kuramazsınız.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 pt-1">
                    <button
                      type="button"
                      disabled={cardMenuSubmitting}
                      onClick={() => setCardMenuMode('menu')}
                      className="min-h-[44px] rounded-2xl bg-slate-100 hover:bg-slate-200/80 dark:bg-white/[0.07] dark:hover:bg-white/12 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      Vazgeç
                    </button>
                    <button
                      type="button"
                      disabled={cardMenuSubmitting}
                      data-testid="radar-confirm-block-btn"
                      onClick={() => void handleConfirmBlockFromMenu()}
                      className="min-h-[44px] rounded-2xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
                    >
                      {cardMenuSubmitting ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Engelleniyor...</span>
                        </>
                      ) : (
                        <span>Kullanıcıyı Engelle</span>
                      )}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
