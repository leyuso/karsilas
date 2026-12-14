import {
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  Briefcase,
  Clock,
  Hand,
  Loader2,
  MapPin,
  MapPinOff,
  Power,
  Radio,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import {
  INTENT_OPTIONS,
  VISIBILITY_DURATION_OPTIONS,
  getIntentMeta,
  type DiscoveryCardProfile,
  type IntentFilter,
  type VisibilityDurationHours,
} from '../types/radar';
import {
  SWIPE_DRAG_START_SLOP_PX,
  SWIPE_PASS_THRESHOLD_PX,
  computeSwipeCardTransform,
  shouldDismissOnSwipeRelease,
} from '../services/cardSwipePhysics';
import { getDefaultAvatarForGender } from '../services/complianceService';
import { resolveAvatarUrl } from '../services/avatarUrlService';
import {
  formatNearbyActiveCountBadge,
  type NearbyCountPermissionState,
} from '../services/radarDiscoveryService';
import { formatRemainingVisibilityLabel } from '../services/radarService';
import { IntentIcon } from './IntentIcon';
import { SafePortrait } from './SafePortrait';

interface RadarScreenProps {
  isVisible: boolean;
  visibleUntil: number | null;
  now: number;
  liveLocationLabel: string;
  isLocating: boolean;
  isRefreshingLocation: boolean;
  isRefreshingRadar: boolean;
  activeBlindZoneLabel: string | null;
  locationPermissionDenied: boolean;
  nearbyActiveCount: number | null;
  nearbyCountPermission: NearbyCountPermissionState;
  intentFilter: IntentFilter;
  queue: DiscoveryCardProfile[];
  canRewind: boolean;
  proximityToast: { id: string; profileName: string } | null;
  onActivateVisibility: (durationHours: VisibilityDurationHours) => Promise<void> | void;
  onExtendVisibility: (durationHours: VisibilityDurationHours) => Promise<void> | void;
  onDeactivateVisibility: () => Promise<void> | void;
  onRefreshLocation: () => void;
  onRetryLocationPermission: () => void;
  onRequestCountLocationPermission: () => void;
  onSelectIntentFilter: (filter: IntentFilter) => void;
  onPass: (profileId: string) => void;
  onWave: (profileId: string) => void;
  onRewind: () => void;
  onRefreshQueue: () => void;
  onOpenBlindZones: () => void;
  onDismissProximityToast: () => void;
  onClickProximityToast: () => void;
}

const COMMIT_EXIT_DURATION_MS = 270;

export function RadarScreen({
  isVisible,
  visibleUntil,
  now,
  liveLocationLabel,
  isLocating,
  isRefreshingLocation,
  isRefreshingRadar,
  activeBlindZoneLabel,
  locationPermissionDenied,
  nearbyActiveCount,
  nearbyCountPermission,
  intentFilter,
  queue,
  canRewind,
  proximityToast,
  onActivateVisibility,
  onExtendVisibility,
  onDeactivateVisibility,
  onRefreshLocation,
  onRetryLocationPermission,
  onRequestCountLocationPermission,
  onSelectIntentFilter,
  onPass,
  onWave,
  onRewind,
  onRefreshQueue,
  onOpenBlindZones,
  onDismissProximityToast,
  onClickProximityToast,
}: RadarScreenProps) {
  const topCard = queue[0] ?? null;
  const secondCard = queue[1] ?? null;
  const [activePhotoIndex, setActivePhotoIndex] = useState(0);

  const [selectedDuration, setSelectedDuration] = useState<VisibilityDurationHours>(2);
  const [visibilityMenuOpen, setVisibilityMenuOpen] = useState(false);
  const [visibilityBusy, setVisibilityBusy] = useState(false);

  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [exitDirection, setExitDirection] = useState<'left' | 'right' | null>(null);

  const dragStartRef = useRef<{ x: number; y: number; time: number; pointerId: number } | null>(
    null
  );
  const movedDuringPointerRef = useRef(false);
  const cardWidthRef = useRef(360);
  const exitTimerRef = useRef<number | null>(null);
  const visibilityMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setActivePhotoIndex(0);
    setDragOffset({ x: 0, y: 0 });
    setIsDragging(false);
    setExitDirection(null);
  }, [topCard?.id]);

  useEffect(() => {
    return () => {
      if (exitTimerRef.current) {
        window.clearTimeout(exitTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!visibilityMenuOpen) return;
    const handleOutside = (event: MouseEvent | TouchEvent) => {
      if (
        visibilityMenuRef.current &&
        !visibilityMenuRef.current.contains(event.target as Node)
      ) {
        setVisibilityMenuOpen(false);
      }
    };
    const handleEsc = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setVisibilityMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [visibilityMenuOpen]);

  const shortLocationLabel = isLocating
    ? 'Konum...'
    : (liveLocationLabel.split(',')[0]?.trim() || 'Konum Aktif');

  const remainingVisibilityLabel = isVisible
    ? formatRemainingVisibilityLabel(visibleUntil, now)
    : null;

  const handleConfirmActivate = async (hours: VisibilityDurationHours) => {
    if (visibilityBusy) return;
    setVisibilityBusy(true);
    try {
      await onActivateVisibility(hours);
      setVisibilityMenuOpen(false);
    } finally {
      setVisibilityBusy(false);
    }
  };

  const handleConfirmExtend = async (hours: VisibilityDurationHours) => {
    if (visibilityBusy) return;
    setVisibilityBusy(true);
    try {
      await onExtendVisibility(hours);
      setVisibilityMenuOpen(false);
    } finally {
      setVisibilityBusy(false);
    }
  };

  const handleConfirmDeactivate = async () => {
    if (visibilityBusy) return;
    setVisibilityBusy(true);
    try {
      await onDeactivateVisibility();
      setVisibilityMenuOpen(false);
    } finally {
      setVisibilityBusy(false);
    }
  };

  const triggerCardExit = (direction: 'left' | 'right') => {
    if (!topCard || exitDirection) return;
    const targetId = topCard.id;

    setExitDirection(direction);
    setIsDragging(false);
    setDragOffset({ x: direction === 'right' ? 460 : -460, y: 24 });

    if (exitTimerRef.current) {
      window.clearTimeout(exitTimerRef.current);
    }

    exitTimerRef.current = window.setTimeout(() => {
      setExitDirection(null);
      setDragOffset({ x: 0, y: 0 });
      if (direction === 'right') {
        onWave(targetId);
      } else {
        onPass(targetId);
      }
    }, COMMIT_EXIT_DURATION_MS);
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
      if (topCard.photos.length > 1) {
        const rect = e.currentTarget.getBoundingClientRect();
        const relativeX = e.clientX - rect.left;
        if (relativeX < rect.width * 0.35) {
          setActivePhotoIndex((prev) => Math.max(0, prev - 1));
        } else if (relativeX > rect.width * 0.65) {
          setActivePhotoIndex((prev) => Math.min(topCard.photos.length - 1, prev + 1));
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

  const nearbyCountBadge = formatNearbyActiveCountBadge({
    count: nearbyActiveCount,
    permissionState: locationPermissionDenied ? 'denied' : nearbyCountPermission,
  });

  const renderNearbyActiveCounterPill = (extraClassName = '') => {
    if (!nearbyCountBadge.visible) return null;

    if (nearbyCountBadge.tone === 'prompt') {
      return (
        <button
          type="button"
          data-testid="radar-nearby-count-pill"
          data-count-state="prompt"
          onClick={onRequestCountLocationPermission}
          className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-full bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 dark:bg-[#101426] dark:hover:bg-[#161C34] dark:border-white/12 text-[11.5px] font-medium dark:text-[#CBD5E1] transition-colors cursor-pointer max-w-full shadow-none ${extraClassName}`}
        >
          <MapPin className="w-3.5 h-3.5 text-slate-500 dark:text-[#94A3B8] shrink-0" strokeWidth={2.1} />
          <span className="truncate">{nearbyCountBadge.label}</span>
        </button>
      );
    }

    const isActive = nearbyCountBadge.tone === 'active';
    return (
      <div
        role="status"
        aria-live="polite"
        data-testid="radar-nearby-count-pill"
        data-count-state={nearbyCountBadge.tone}
        className={`inline-flex items-center justify-center gap-2 px-3.5 py-1.5 rounded-full bg-white dark:bg-[#101426] border text-[11.5px] font-semibold max-w-full opacity-100 shadow-none ${
          isActive
            ? 'border-emerald-200 text-slate-900 dark:border-emerald-500/35 dark:text-[#F1F5F9]'
            : 'border-slate-200 text-slate-600 dark:border-white/12 dark:text-[#CBD5E1]'
        } ${extraClassName}`}
      >
        <span
          aria-hidden="true"
          data-testid="radar-nearby-count-dot"
          className={`w-2 h-2 rounded-full shrink-0 shadow-none ${
            isActive
              ? 'bg-emerald-500 dark:bg-emerald-400'
              : 'bg-slate-400 dark:bg-[#64748B]'
          }`}
        />
        <span className="truncate">{nearbyCountBadge.label}</span>
      </div>
    );
  };

  return (
    <div className="relative flex flex-col flex-1 min-h-0 bg-[#F5F7FA] dark:bg-[#070913] overflow-hidden">
      {/* Top Bar: Crisp solid surface with 1px hairline border — zero shadows, glow, or backdrop-blur */}
      <header
        data-testid="radar-top-header"
        className="relative z-[60] pt-[calc(env(safe-area-inset-top)+14px)] pb-3 px-3 bg-white dark:bg-[#0b0d17] border-b border-slate-200 dark:border-white/10 shadow-none shrink-0"
      >
        <div className="relative z-10 grid grid-cols-[1fr_auto_1fr] items-center gap-1.5 opacity-100">
          {/* Left: Manual GPS Refresh Pill */}
          <div className="flex items-center min-w-0 justify-self-start">
            <button
              type="button"
              data-testid="header-location-label"
              aria-label="Konumu yenile"
              aria-busy={isRefreshingLocation}
              disabled={isRefreshingLocation}
              onClick={onRefreshLocation}
              title={liveLocationLabel}
              className={`inline-flex items-center gap-1 max-w-[118px] h-8 px-2.5 rounded-full bg-slate-100 hover:bg-slate-200/80 dark:bg-[#101426] dark:hover:bg-[#161C34] text-[11px] font-semibold text-slate-800 dark:text-[#F1F5F9] min-w-0 opacity-100 shadow-none transition-colors cursor-pointer disabled:cursor-wait border ${
                isRefreshingLocation
                  ? 'border-cyan-500 dark:border-[#00E5FF]/60'
                  : 'border-slate-200 dark:border-white/12'
              }`}
            >
              {isRefreshingLocation ? (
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

          {/* Center: Crisp Logo */}
          <div className="justify-self-center flex items-center justify-center">
            <div className="w-11 h-11 rounded-2xl overflow-hidden bg-[#0b0d17] border border-slate-300/80 dark:border-white/15 shadow-none flex items-center justify-center shrink-0">
              <img
                src="/logo.png"
                alt="Karşılaş"
                width={44}
                height={44}
                loading="eager"
                decoding="sync"
                data-testid="radar-center-logo"
                className="w-full h-full object-cover shadow-none opacity-100 block"
              />
            </div>
          </div>

          {/* Right: Timed Visibility Pill + Popover Control */}
          <div ref={visibilityMenuRef} className="relative flex items-center justify-end justify-self-end">
            <button
              type="button"
              aria-haspopup="dialog"
              aria-expanded={visibilityMenuOpen}
              aria-label={isVisible ? 'Konum açık, görünürlük ayarları' : 'Konum kapalı, radarı aç'}
              data-testid="header-visibility-toggle"
              data-location-active={isVisible ? 'true' : 'false'}
              onClick={() => setVisibilityMenuOpen((prev) => !prev)}
              className={`h-8 px-2.5 rounded-full inline-flex items-center justify-center gap-1.5 text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer shrink-0 border shadow-none opacity-100 ${
                isVisible
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100/70 dark:bg-[#0D1E1B] dark:border-emerald-500/40 dark:text-emerald-400 dark:hover:bg-[#112723]'
                  : 'bg-slate-100 border-slate-200 text-slate-600 hover:text-slate-900 dark:bg-[#101426] dark:border-white/12 dark:text-[#E2E8F0] dark:hover:text-white'
              }`}
            >
              {isVisible ? (
                <>
                  <MapPin className="w-3.5 h-3.5 shrink-0" strokeWidth={2.3} />
                  <span className="tabular-nums">
                    {remainingVisibilityLabel ? `Açık · ${remainingVisibilityLabel}` : 'Konum Açık'}
                  </span>
                </>
              ) : (
                <>
                  <MapPinOff className="w-3.5 h-3.5 shrink-0" strokeWidth={2.3} />
                  <span>Konum Kapalı</span>
                </>
              )}
            </button>

            {visibilityMenuOpen && (
              <div
                role="dialog"
                aria-label="Görünürlük süresi yönetimi"
                data-testid="visibility-popover"
                className="absolute right-0 top-10 w-[264px] rounded-2xl bg-white dark:bg-[#101426] border border-slate-200 dark:border-white/15 p-3.5 z-[80] shadow-none space-y-3 animate-toast-enter"
              >
                {isVisible ? (
                  <>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 dark:text-[#F8FAFC] flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                          <span>Radar Açık</span>
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-[#94A3B8] mt-0.5 tabular-nums">
                          {remainingVisibilityLabel
                            ? `Kalan süre: ${remainingVisibilityLabel}`
                            : 'Aktif görünürlük açık'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setVisibilityMenuOpen(false)}
                        aria-label="Kapat"
                        className="w-7 h-7 rounded-lg hover:bg-slate-100 dark:hover:bg-white/10 text-slate-400 dark:text-[#94A3B8] flex items-center justify-center cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="space-y-1.5">
                      <span className="text-[11px] font-semibold text-slate-600 dark:text-[#CBD5E1] flex items-center gap-1">
                        <Clock className="w-3 h-3 text-cyan-600 dark:text-[#00E5FF]" />
                        <span>Süreyi Uzat</span>
                      </span>
                      <div className="grid grid-cols-3 gap-1.5">
                        {VISIBILITY_DURATION_OPTIONS.map((opt) => (
                          <button
                            key={opt.hours}
                            type="button"
                            disabled={visibilityBusy}
                            data-testid={`visibility-extend-${opt.hours}h`}
                            onClick={() => void handleConfirmExtend(opt.hours)}
                            className="min-h-[34px] rounded-xl bg-slate-100 hover:bg-cyan-50 border border-slate-200 hover:border-cyan-400 text-slate-800 dark:bg-[#070913] dark:hover:bg-[#161C34] dark:border-white/12 dark:hover:border-[#00E5FF]/50 dark:text-[#F8FAFC] text-[11.5px] font-semibold transition-colors cursor-pointer disabled:opacity-50"
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={visibilityBusy}
                      data-testid="visibility-deactivate-btn"
                      onClick={() => void handleConfirmDeactivate()}
                      className="w-full min-h-[38px] rounded-xl bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 dark:bg-[#EF4444]/14 dark:hover:bg-[#EF4444]/22 dark:border-[#EF4444]/35 dark:text-[#FCA5A5] text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <Power className="w-3.5 h-3.5" strokeWidth={2.2} />
                      <span>{visibilityBusy ? 'Kapatılıyor...' : 'Konumu Kapat'}</span>
                    </button>
                  </>
                ) : (
                  <>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 dark:text-[#F8FAFC]">
                          Görünürlük Süresi Seç
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-[#94A3B8] mt-0.5 leading-snug">
                          Süre dolduğunda konumun otomatik kapanır.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setVisibilityMenuOpen(false)}
                        aria-label="Kapat"
                        className="w-7 h-7 rounded-lg hover:bg-slate-100 dark:hover:bg-white/10 text-slate-400 dark:text-[#94A3B8] flex items-center justify-center cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="grid grid-cols-3 gap-1.5">
                      {VISIBILITY_DURATION_OPTIONS.map((opt) => {
                        const active = selectedDuration === opt.hours;
                        return (
                          <button
                            key={opt.hours}
                            type="button"
                            data-testid={`visibility-duration-${opt.hours}h`}
                            onClick={() => setSelectedDuration(opt.hours)}
                            className={`min-h-[36px] rounded-xl text-[11.5px] font-semibold border transition-colors cursor-pointer shadow-none ${
                              active
                                ? 'bg-neon-gradient border-transparent text-white'
                                : 'bg-slate-100 border-slate-200 text-slate-700 dark:bg-[#070913] dark:border-white/12 dark:text-[#CBD5E1]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>

                    <button
                      type="button"
                      disabled={visibilityBusy}
                      data-testid="visibility-activate-confirm-btn"
                      onClick={() => void handleConfirmActivate(selectedDuration)}
                      className="w-full min-h-[40px] rounded-xl bg-neon-gradient hover:brightness-110 border border-transparent dark:border-white/15 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
                    >
                      <Sparkles className="w-3.5 h-3.5" strokeWidth={2.2} />
                      <span>{visibilityBusy ? 'Açılıyor...' : 'Radarı Aç'}</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Main Discovery Canvas */}
      <main className="relative z-10 flex-1 min-h-0 flex flex-col px-3.5 pt-2.5 pb-2.5 overflow-hidden">
        {/* Proximity Micro-Toast */}
        {proximityToast && isVisible && (
          <div className="mb-2 rounded-2xl bg-white dark:bg-[#101426] border border-cyan-200 dark:border-[#00E5FF]/35 px-3 py-2 flex items-center justify-between gap-2 shadow-none animate-toast-enter shrink-0">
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

        {/* Slim Horizontal 4-Category Filter Chips */}
        {isVisible && !activeBlindZoneLabel && !locationPermissionDenied && (
          <div
            role="tablist"
            aria-label="Aktivite filtresi"
            data-testid="radar-category-bar"
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-2 shrink-0"
          >
            <button
              type="button"
              role="tab"
              aria-selected={intentFilter === 'all'}
              data-testid="radar-category-all"
              onClick={() => onSelectIntentFilter('all')}
              className={`min-h-[32px] px-3 rounded-full text-xs font-semibold whitespace-nowrap border shadow-none transition-colors cursor-pointer ${
                intentFilter === 'all'
                  ? 'bg-neon-gradient border-transparent dark:border-white/15 text-white'
                  : 'bg-white border-slate-200 text-slate-600 hover:text-slate-900 dark:bg-[#101426] dark:border-white/12 dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]'
              }`}
            >
              Tümü
            </button>
            {INTENT_OPTIONS.map((option) => {
              const selected = intentFilter === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  data-testid={`radar-category-${option.id}`}
                  onClick={() => onSelectIntentFilter(option.id)}
                  className={`min-h-[32px] px-3 rounded-full text-xs font-semibold whitespace-nowrap border shadow-none transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
                    selected
                      ? 'bg-neon-gradient-subtle border-cyan-500/60 dark:border-[#00E5FF]/60 text-slate-900 dark:text-[#F8FAFC]'
                      : 'bg-white border-slate-200 text-slate-600 hover:text-slate-900 dark:bg-[#101426] dark:border-white/12 dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]'
                  }`}
                >
                  <IntentIcon intent={option.id} className="w-3.5 h-3.5 shrink-0" />
                  <span>{option.label}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* State 1: Location Permission Fallback */}
        {locationPermissionDenied ? (
          <div
            data-testid="location-permission-fallback"
            className="flex-1 min-h-0 flex flex-col items-center justify-center text-center px-5"
          >
            <div className="w-14 h-14 rounded-2xl bg-cyan-50 dark:bg-[#00E5FF]/12 border border-cyan-200 dark:border-[#00E5FF]/30 flex items-center justify-center mb-3.5">
              <MapPin className="w-7 h-7 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2} />
            </div>

            {renderNearbyActiveCounterPill('mb-3.5')}

            <h2 className="text-lg font-bold text-slate-900 dark:text-[#F8FAFC]">Konum İzni Gerekli</h2>
            <p className="text-sm text-slate-600 dark:text-[#94A3B8] mt-2 max-w-[300px] leading-relaxed">
              Karşılaş yalnızca sen &apos;Görünürüm&apos; modunu açtığında aynı semtteki aktif
              kullanıcıları göstermek için konumunu kullanır. Arka planda sürekli izleme yapmaz.
            </p>
            <button
              type="button"
              data-testid="retry-location-btn"
              onClick={onRetryLocationPermission}
              className="mt-5 min-h-[46px] px-5 rounded-2xl bg-neon-gradient hover:brightness-110 border border-transparent dark:border-white/15 shadow-none text-white font-semibold text-sm inline-flex items-center gap-2 cursor-pointer"
            >
              <MapPin className="w-4 h-4" />
              <span>Konum İznini Tekrar Dene</span>
            </button>
          </div>
        ) : activeBlindZoneLabel ? (
          /* State 2: Active Blind Zone Pause */
          <div
            data-testid="blind-zone-pause-state"
            className="flex-1 min-h-0 flex flex-col items-center justify-center text-center px-5"
          >
            <div className="w-14 h-14 rounded-2xl bg-emerald-50 dark:bg-[#10B981]/12 border border-emerald-200 dark:border-[#10B981]/30 shadow-none flex items-center justify-center mb-3.5">
              <ShieldAlert className="w-7 h-7 text-emerald-600 dark:text-[#10B981]" strokeWidth={2} />
            </div>

            {renderNearbyActiveCounterPill('mb-3.5')}

            <h2 className="text-lg font-bold text-slate-900 dark:text-[#F8FAFC]">Kör Bölge Koruması Aktif</h2>
            <p className="text-sm text-slate-600 dark:text-[#94A3B8] mt-2 max-w-[300px] leading-relaxed">
              Şu an &apos;<strong className="text-slate-900 dark:text-[#F8FAFC]">{activeBlindZoneLabel}</strong>&apos;
              kör bölgesi içindesin, konumun gizli tutuluyor.
            </p>
            <button
              type="button"
              onClick={onOpenBlindZones}
              className="mt-5 min-h-[44px] px-4 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 dark:bg-[#101426] dark:border-white/12 text-xs font-semibold dark:text-[#F8FAFC] dark:hover:bg-white/10 shadow-none transition-colors cursor-pointer"
            >
              Kör Bölgeleri Yönet
            </button>
          </div>
        ) : !isVisible ? (
          /* State 3: Invisible Mode with Timed Visibility Selector */
          <div className="flex-1 min-h-0 flex flex-col items-center justify-center text-center px-4">
            <div className="relative w-24 h-24 flex items-center justify-center mb-4">
              <span className="absolute inset-0 rounded-full border border-cyan-500/30 dark:border-[#00E5FF]/25" />
              <span className="absolute inset-3 rounded-full border border-pink-500/30 dark:border-[#EC4899]/25" />
              <div className="w-12 h-12 rounded-2xl bg-white dark:bg-[#101426] border border-slate-200 dark:border-white/12 shadow-none flex items-center justify-center">
                <Radio className="w-6 h-6 text-slate-500 dark:text-[#94A3B8]" strokeWidth={2} />
              </div>
            </div>

            {renderNearbyActiveCounterPill('mb-4')}

            <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-[#F8FAFC]">
              Şu an görünmezsin
            </h2>
            <p className="text-sm text-slate-600 dark:text-[#94A3B8] mt-2 max-w-[290px] leading-relaxed">
              Görünürüm modunu açtığında yalnızca şu an aynı çevrede görünür olan kişileri
              görebilirsin.
            </p>

            {/* Timed Visibility Duration Pills */}
            <div
              role="radiogroup"
              aria-label="Görünürlük süresi"
              className="mt-4 inline-flex items-center gap-1.5 p-1 rounded-2xl bg-white dark:bg-[#101426] border border-slate-200 dark:border-white/12"
            >
              {VISIBILITY_DURATION_OPTIONS.map((opt) => {
                const active = selectedDuration === opt.hours;
                return (
                  <button
                    key={opt.hours}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    data-testid={`radar-idle-duration-${opt.hours}h`}
                    onClick={() => setSelectedDuration(opt.hours)}
                    className={`min-h-[34px] px-3.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer shadow-none ${
                      active
                        ? 'bg-neon-gradient text-white'
                        : 'text-slate-600 dark:text-[#94A3B8] hover:text-slate-900 dark:hover:text-[#F8FAFC]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              disabled={visibilityBusy}
              data-testid="radar-go-visible-btn"
              onClick={() => void handleConfirmActivate(selectedDuration)}
              className="mt-4 min-h-[50px] px-6 rounded-2xl bg-neon-gradient hover:brightness-110 border border-transparent dark:border-white/15 shadow-none text-white font-bold text-sm inline-flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
            >
              <Sparkles className="w-4 h-4" strokeWidth={2.2} />
              <span>
                {visibilityBusy ? 'Radar Açılıyor...' : `Görünürüm Modunu Aç (${selectedDuration} saat)`}
              </span>
            </button>
            <p className="mt-3 text-xs text-slate-500 dark:text-[#94A3B8] max-w-[280px] leading-relaxed">
              Seçtiğin süre dolduğunda otomatik gizlenirsin; istediğin an kapatabilirsin.
            </p>
          </div>
        ) : !topCard ? (
          /* State 4: Empty Nearby Queue */
          <div
            data-testid="radar-empty-state"
            className="flex-1 min-h-0 flex flex-col items-center justify-center text-center px-5"
          >
            <div className="w-14 h-14 rounded-2xl bg-white dark:bg-[#101426] border border-slate-200 dark:border-white/12 shadow-none flex items-center justify-center mb-3.5">
              <Radio className="w-6 h-6 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2} />
            </div>

            {renderNearbyActiveCounterPill('mb-3.5')}

            <h2 className="text-lg font-bold text-slate-900 dark:text-[#F8FAFC]">
              Yakında şu an görünür kimse yok
            </h2>
            <p className="text-sm text-slate-600 dark:text-[#94A3B8] mt-2 max-w-[290px] leading-relaxed">
              Biraz sonra tekrar kontrol edebilir, kategoriyi genişletebilir veya Profil&apos;den
              Mesafe Bandını genişletebilirsin.
            </p>
            <div className="mt-5 flex items-center gap-2.5">
              {intentFilter !== 'all' && (
                <button
                  type="button"
                  onClick={() => onSelectIntentFilter('all')}
                  className="min-h-[44px] px-4 rounded-xl bg-neon-gradient border border-transparent dark:border-white/15 shadow-none text-white font-semibold text-xs cursor-pointer"
                >
                  Tüm Kategoriler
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
            </div>
          </div>
        ) : (
          /* State 5: Full-Height Photo-First Swipeable Card Stack */
          <div className="relative flex-1 min-h-0 flex flex-col">
            <div className="flex justify-center pb-2 shrink-0">
              {renderNearbyActiveCounterPill()}
            </div>
            <div className="relative flex-1 min-h-0 flex flex-col">
              {secondCard && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 rounded-[28px] overflow-hidden bg-slate-200 dark:bg-[#101426] border border-slate-200/90 dark:border-white/[0.07]"
                  style={{
                    transform: `translate3d(0, ${secondCardTranslateY}px, 0) scale(${secondCardScale})`,
                    transition: isDragging ? 'none' : 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1)',
                    opacity: 0.72 + dragProgress * 0.28,
                  }}
                >
                  <SafePortrait
                    src={resolveAvatarUrl(secondCard.photos[0]?.src) ?? undefined}
                    fallbackSrc={getDefaultAvatarForGender(secondCard.gender).src}
                    alt={secondCard.displayName}
                    initials={secondCard.displayName.slice(0, 1)}
                    objectPosition={secondCard.photos[0]?.objectPosition}
                    loading="lazy"
                    decoding="async"
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute inset-x-0 bottom-0 h-[40%] bg-gradient-to-t from-[#070913]/95 via-[#070913]/55 to-transparent" />
                </div>
              )}

              <article
                key={topCard.id}
                tabIndex={0}
                aria-label={`${topCard.displayName} profili. Sola kaydırarak geç, sağa kaydırarak tanışalım de.`}
                data-testid="radar-profile-card"
                onKeyDown={handleCardKeyDown}
                onPointerDown={handleCardPointerDown}
                onPointerMove={handleCardPointerMove}
                onPointerUp={handleCardPointerEnd}
                onPointerCancel={handleCardPointerEnd}
                className="relative flex-1 min-h-0 w-full rounded-[28px] overflow-hidden bg-slate-900 dark:bg-[#101426] border border-slate-200 dark:border-white/12 shadow-none select-none touch-none cursor-grab active:cursor-grabbing focus:outline-none focus:ring-2 focus:ring-[#00E5FF]/50 animate-card-enter"
                style={{
                  transform: `translate3d(${effectiveTranslateX}px, 0, 0) rotate(${effectiveRotateDeg}deg)`,
                  opacity: exitDirection === 'right' ? 0 : cardPhysics.opacity,
                  transition: isDragging
                    ? 'none'
                    : 'transform 280ms cubic-bezier(0.22, 1, 0.36, 1), opacity 220ms ease',
                }}
              >
                <SafePortrait
                  src={
                    resolveAvatarUrl(
                      topCard.photos[activePhotoIndex]?.src ?? topCard.photos[0]?.src
                    ) ?? undefined
                  }
                  fallbackSrc={getDefaultAvatarForGender(topCard.gender).src}
                  alt={topCard.photos[activePhotoIndex]?.alt ?? topCard.displayName}
                  initials={topCard.displayName.slice(0, 1)}
                  objectPosition={
                    topCard.photos[activePhotoIndex]?.objectPosition ?? 'center 20%'
                  }
                  decoding="async"
                  className="w-full h-full object-cover"
                />

                {/* Photo progress bars if multiple photos */}
                {topCard.photos.length > 1 && (
                  <div className="absolute top-2.5 inset-x-4 z-10 flex gap-1.5 pointer-events-none">
                    {topCard.photos.map((photo, idx) => (
                      <span
                        key={photo.id}
                        className={`h-1 flex-1 rounded-full transition-colors ${
                          idx === activePhotoIndex ? 'bg-white' : 'bg-white/30'
                        }`}
                      />
                    ))}
                  </div>
                )}

                {/* Top-Left Subtle Rewind Pill */}
                {canRewind && (
                  <button
                    type="button"
                    data-testid="radar-rewind-btn"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      onRewind();
                    }}
                    aria-label="Son geçilen kartı geri al"
                    className={`absolute ${
                      topCard.photos.length > 1 ? 'top-5' : 'top-3.5'
                    } left-3.5 z-20 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#0b0d17]/85 hover:bg-[#101426] active:scale-95 border border-white/15 shadow-none text-[11px] font-semibold text-[#F8FAFC] transition-colors cursor-pointer`}
                  >
                    <RotateCcw className="w-3 h-3 text-[#00E5FF] shrink-0" strokeWidth={2.3} />
                    <span>Geri Al</span>
                  </button>
                )}

                {/* Top-Right Coarse Distance Band Badge (NEVER exact meters) */}
                {topCard.distanceBandLabel && (
                  <div
                    data-testid="radar-card-distance"
                    className={`pointer-events-none absolute ${
                      topCard.photos.length > 1 ? 'top-5' : 'top-3.5'
                    } right-3.5 z-10 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#0b0d17]/85 border border-white/15 shadow-none text-xs font-semibold text-[#F8FAFC]`}
                  >
                    <MapPin
                      data-testid="radar-card-distance-pin"
                      className="w-3.5 h-3.5 text-emerald-400 shrink-0"
                      strokeWidth={2.4}
                    />
                    <span>{topCard.distanceBandLabel}</span>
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

                {/* Bottom gradient scrim */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 bottom-0 h-[46%] bg-gradient-to-t from-[#070913]/96 via-[#070913]/72 to-transparent"
                />

                {/* Bottom Identity + Action Bar */}
                <div className="absolute inset-x-0 bottom-0 z-20 px-4 pb-3.5 pt-6 flex flex-col gap-2.5">
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex items-baseline gap-1.5 min-w-0">
                      <h2
                        data-testid="radar-card-name"
                        className="text-[22px] leading-tight tracking-tight text-white font-bold truncate"
                      >
                        {topCard.displayName}
                        {typeof topCard.age === 'number' && (
                          <span className="font-normal text-white/85">, {topCard.age}</span>
                        )}
                      </h2>
                    </div>

                    {topCard.occupation && (
                      <div
                        data-testid="radar-card-profession"
                        className="flex items-center gap-1.5 text-[13px] font-medium text-slate-200/95 min-w-0"
                      >
                        <Briefcase
                          className="w-3.5 h-3.5 text-[#00E5FF] shrink-0"
                          strokeWidth={2.2}
                        />
                        <span className="truncate">{topCard.occupation}</span>
                      </div>
                    )}

                    {topCard.hasExplicitCategory !== false && (
                      <div data-testid="radar-card-meta" className="flex items-center flex-wrap gap-2">
                        <span
                          data-testid="radar-card-category"
                          className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#0D1326]/90 border border-[#00E5FF]/35 shadow-none text-[11px] font-semibold text-[#F8FAFC] shrink-0"
                        >
                          <IntentIcon
                            intent={topCard.intent}
                            className="w-3 h-3 text-[#00E5FF] shrink-0"
                          />
                          <span>{getIntentMeta(topCard.intent).label}</span>
                        </span>
                      </div>
                    )}

                    {topCard.liveNote && (
                      <p
                        data-testid="radar-card-bio"
                        className="text-[13px] text-white/90 leading-snug line-clamp-2 pt-0.5"
                      >
                        {topCard.liveNote}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2.5 pt-0.5">
                    <button
                      type="button"
                      data-testid="radar-wave-btn"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        triggerCardExit('right');
                      }}
                      aria-label={`${topCard.displayName} ile tanışmak istiyorum`}
                      className="flex-[1.55] min-w-0 min-h-[46px] px-3 rounded-2xl bg-neon-gradient hover:brightness-110 active:scale-[0.98] border border-transparent dark:border-white/15 shadow-none text-white font-bold text-[13px] sm:text-sm whitespace-nowrap inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <Hand className="w-4 h-4 shrink-0" strokeWidth={2.3} />
                      <span>Tanışmak İstiyorum</span>
                    </button>

                    <button
                      type="button"
                      data-testid="radar-pass-btn"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        triggerCardExit('left');
                      }}
                      aria-label={`${topCard.displayName} profilini geç`}
                      className="flex-1 min-w-0 min-h-[46px] px-3 rounded-2xl bg-[#0b0d17]/90 hover:bg-[#161C34] active:scale-[0.98] border border-white/20 shadow-none text-[#F8FAFC] font-bold text-[13px] sm:text-sm whitespace-nowrap inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <X className="w-4 h-4 shrink-0" strokeWidth={2.4} />
                      <span>Geç</span>
                    </button>
                  </div>
                </div>
              </article>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
