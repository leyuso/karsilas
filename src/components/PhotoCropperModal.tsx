import {
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Loader2,
  Minus,
  Plus,
  RotateCcw,
  RotateCw,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  PHOTO_CROP_DEFAULT_MAX_OUTPUT_PX,
  PHOTO_CROP_MAX_ZOOM,
  PHOTO_CROP_MIN_ZOOM,
  clampCropOffset,
  clampZoom,
  computeCanvasExportPlan,
  computeCropBounds,
  computePinchZoom,
  computePointerDistance,
  rotateCropClockwise90,
  type PhotoCropRotation,
} from '../utils/photoCropMath';

export interface CroppedPhotoResult {
  file: File;
  blob: Blob;
  dataUrl: string;
}

export interface PhotoCropperModalProps {
  open: boolean;
  /** Source image to frame & crop (selected File/Blob or existing URL). */
  source: File | Blob | string | null;
  /** 'card' matches Discovery 4:5 portrait card (with inner avatar guide); 'avatar' matches 1:1 circular avatar. */
  frameVariant?: 'card' | 'avatar';
  title?: string;
  /** True when parent is currently uploading/saving after confirm. */
  submitting?: boolean;
  onCancel: () => void;
  onConfirm: (result: CroppedPhotoResult) => void | Promise<void>;
}

const FRAME_DIMENSIONS: Record<'card' | 'avatar', { width: number; height: number }> = {
  card: { width: 248, height: 310 },
  avatar: { width: 260, height: 260 },
};

const TOUCH_GUARD_CLASSES =
  'select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent]';

export function PhotoCropperModal({
  open,
  source,
  frameVariant = 'card',
  title = 'Fotoğrafı Ayarla',
  submitting = false,
  onCancel,
  onConfirm,
}: PhotoCropperModalProps) {
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(null);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [zoom, setZoom] = useState<number>(PHOTO_CROP_MIN_ZOOM);
  const [rotation, setRotation] = useState<PhotoCropRotation>(0);
  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [exporting, setExporting] = useState<boolean>(false);

  const imageRef = useRef<HTMLImageElement | null>(null);
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const dragAnchorRef = useRef<{
    pointerX: number;
    pointerY: number;
    startOffsetX: number;
    startOffsetY: number;
  } | null>(null);
  const pinchAnchorRef = useRef<{
    startDistance: number;
    startZoom: number;
    midX: number;
    midY: number;
    startOffsetX: number;
    startOffsetY: number;
  } | null>(null);

  const frameDims = FRAME_DIMENSIONS[frameVariant];
  const isBusy = exporting || submitting;

  // Create and reliably revoke temporary object URLs on source change, close, or unmount.
  useEffect(() => {
    if (!open || !source) {
      setResolvedUrl(null);
      setNaturalSize(null);
      setLoadError(null);
      return;
    }

    setZoom(PHOTO_CROP_MIN_ZOOM);
    setRotation(0);
    setOffset({ x: 0, y: 0 });
    setNaturalSize(null);
    setLoadError(null);
    pointersRef.current.clear();
    dragAnchorRef.current = null;
    pinchAnchorRef.current = null;

    if (typeof source === 'string') {
      setResolvedUrl(source);
      return;
    }

    const objectUrl = URL.createObjectURL(source);
    setResolvedUrl(objectUrl);

    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [open, source]);

  // Dismiss via ESC key when not actively exporting/uploading.
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape' && !isBusy) {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, isBusy, onCancel]);

  const cropBounds = useMemo(() => {
    if (!naturalSize) return null;
    return computeCropBounds({
      naturalWidth: naturalSize.width,
      naturalHeight: naturalSize.height,
      frameWidth: frameDims.width,
      frameHeight: frameDims.height,
      rotation,
      zoom,
    });
  }, [naturalSize, frameDims.width, frameDims.height, rotation, zoom]);

  const clampedOffset = useMemo(() => {
    if (!naturalSize) return { x: 0, y: 0 };
    return clampCropOffset(offset, {
      naturalWidth: naturalSize.width,
      naturalHeight: naturalSize.height,
      frameWidth: frameDims.width,
      frameHeight: frameDims.height,
      rotation,
      zoom,
    });
  }, [offset, naturalSize, frameDims.width, frameDims.height, rotation, zoom]);

  const applyZoom = useCallback(
    (nextZoomRaw: number) => {
      const nextZoom = clampZoom(nextZoomRaw);
      setZoom(nextZoom);
      if (naturalSize) {
        setOffset((prev) =>
          clampCropOffset(prev, {
            naturalWidth: naturalSize.width,
            naturalHeight: naturalSize.height,
            frameWidth: frameDims.width,
            frameHeight: frameDims.height,
            rotation,
            zoom: nextZoom,
          })
        );
      }
    },
    [naturalSize, frameDims.width, frameDims.height, rotation]
  );

  const handleRotate90 = useCallback(() => {
    if (isBusy) return;
    const nextRotation = rotateCropClockwise90(rotation);
    setRotation(nextRotation);
    if (naturalSize) {
      setOffset((prev) =>
        clampCropOffset(prev, {
          naturalWidth: naturalSize.width,
          naturalHeight: naturalSize.height,
          frameWidth: frameDims.width,
          frameHeight: frameDims.height,
          rotation: nextRotation,
          zoom,
        })
      );
    }
  }, [isBusy, rotation, naturalSize, frameDims.width, frameDims.height, zoom]);

  const handleReset = useCallback(() => {
    if (isBusy) return;
    setZoom(PHOTO_CROP_MIN_ZOOM);
    setRotation(0);
    setOffset({ x: 0, y: 0 });
  }, [isBusy]);

  const handleStagePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (isBusy || !naturalSize) return;

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic pointer events
    }

    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 1) {
      setIsDragging(true);
      pinchAnchorRef.current = null;
      dragAnchorRef.current = {
        pointerX: e.clientX,
        pointerY: e.clientY,
        startOffsetX: clampedOffset.x,
        startOffsetY: clampedOffset.y,
      };
    } else if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      setIsDragging(true);
      dragAnchorRef.current = null;
      pinchAnchorRef.current = {
        startDistance: computePointerDistance(pts[0], pts[1]),
        startZoom: zoom,
        midX: (pts[0].x + pts[1].x) / 2,
        midY: (pts[0].y + pts[1].y) / 2,
        startOffsetX: clampedOffset.x,
        startOffsetY: clampedOffset.y,
      };
    }
  };

  const handleStagePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (!pointersRef.current.has(e.pointerId) || !naturalSize || isBusy) return;

    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size >= 2 && pinchAnchorRef.current) {
      const pts = Array.from(pointersRef.current.values()).slice(0, 2);
      const currentDist = computePointerDistance(pts[0], pts[1]);
      const nextZoom = computePinchZoom(
        pinchAnchorRef.current.startZoom,
        pinchAnchorRef.current.startDistance,
        currentDist
      );
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      const dx = midX - pinchAnchorRef.current.midX;
      const dy = midY - pinchAnchorRef.current.midY;

      setZoom(nextZoom);
      setOffset(
        clampCropOffset(
          {
            x: pinchAnchorRef.current.startOffsetX + dx,
            y: pinchAnchorRef.current.startOffsetY + dy,
          },
          {
            naturalWidth: naturalSize.width,
            naturalHeight: naturalSize.height,
            frameWidth: frameDims.width,
            frameHeight: frameDims.height,
            rotation,
            zoom: nextZoom,
          }
        )
      );
      return;
    }

    if (pointersRef.current.size === 1 && dragAnchorRef.current) {
      const dx = e.clientX - dragAnchorRef.current.pointerX;
      const dy = e.clientY - dragAnchorRef.current.pointerY;
      setOffset(
        clampCropOffset(
          {
            x: dragAnchorRef.current.startOffsetX + dx,
            y: dragAnchorRef.current.startOffsetY + dy,
          },
          {
            naturalWidth: naturalSize.width,
            naturalHeight: naturalSize.height,
            frameWidth: frameDims.width,
            frameHeight: frameDims.height,
            rotation,
            zoom,
          }
        )
      );
    }
  };

  const handleStagePointerEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    pointersRef.current.delete(e.pointerId);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore synthetic pointer release errors
    }

    if (pointersRef.current.size === 1) {
      const remaining = Array.from(pointersRef.current.values())[0];
      pinchAnchorRef.current = null;
      dragAnchorRef.current = {
        pointerX: remaining.x,
        pointerY: remaining.y,
        startOffsetX: clampedOffset.x,
        startOffsetY: clampedOffset.y,
      };
    } else if (pointersRef.current.size === 0) {
      dragAnchorRef.current = null;
      pinchAnchorRef.current = null;
      setIsDragging(false);
    }
  };

  const handleStageWheel = (e: ReactWheelEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (isBusy || !naturalSize) return;
    const delta = -e.deltaY * 0.0022;
    applyZoom(zoom + delta);
  };

  const handleConfirmCrop = async () => {
    if (isBusy || !imageRef.current || !naturalSize) return;
    setExporting(true);
    setLoadError(null);

    try {
      const plan = computeCanvasExportPlan({
        naturalWidth: naturalSize.width,
        naturalHeight: naturalSize.height,
        frameWidth: frameDims.width,
        frameHeight: frameDims.height,
        rotation,
        zoom,
        offsetX: clampedOffset.x,
        offsetY: clampedOffset.y,
        maxOutputDimension: PHOTO_CROP_DEFAULT_MAX_OUTPUT_PX,
      });

      const canvas = document.createElement('canvas');
      canvas.width = plan.outputWidth;
      canvas.height = plan.outputHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Görsel düzenleyici başlatılamadı.');
      }

      ctx.fillStyle = '#070913';
      ctx.fillRect(0, 0, plan.outputWidth, plan.outputHeight);

      ctx.save();
      ctx.translate(plan.translateX, plan.translateY);
      ctx.scale(plan.zoom, plan.zoom);
      ctx.rotate(plan.rotationRad);
      ctx.drawImage(
        imageRef.current,
        -plan.drawWidth / 2,
        -plan.drawHeight / 2,
        plan.drawWidth,
        plan.drawHeight
      );
      ctx.restore();

      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (result) => {
            if (result) {
              resolve(result);
            } else {
              reject(new Error('Fotoğraf kırpılamadı. Lütfen tekrar dene.'));
            }
          },
          'image/jpeg',
          0.88
        );
      });

      const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
      const croppedFile = new File([blob], `profile-photo-${Date.now()}.jpg`, {
        type: 'image/jpeg',
      });

      await onConfirm({ file: croppedFile, blob, dataUrl });
    } catch (err) {
      setLoadError(
        err instanceof Error && err.message
          ? err.message
          : 'Fotoğraf işlenemedi. Lütfen tekrar dene.'
      );
    } finally {
      setExporting(false);
    }
  };

  if (!open || !source || typeof document === 'undefined') {
    return null;
  }

  const isRemoteHttp = typeof resolvedUrl === 'string' && /^https?:\/\//i.test(resolvedUrl);

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="photo-cropper-modal-title"
      data-testid="photo-cropper-modal"
      data-swipe-ignore="true"
      onPointerDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      className={`fixed inset-0 z-[110] bg-black/82 backdrop-blur-md flex items-end sm:items-center justify-center p-3 sm:p-4 ${TOUCH_GUARD_CLASSES}`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[400px] max-h-[94dvh] rounded-[28px] bg-[#0D101D] border border-white/14 shadow-[0_24px_64px_rgba(0,0,0,0.75)] flex flex-col overflow-hidden text-[#F8FAFC] animate-toast-enter"
      >
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h2
              id="photo-cropper-modal-title"
              className="text-[15px] font-bold text-[#F8FAFC] leading-tight truncate"
            >
              {title}
            </h2>
            <p className="text-[11px] text-[#94A3B8] mt-0.5 leading-snug">
              Sürükleyerek konumlandır, yakınlaştır veya döndür.
            </p>
          </div>
          <button
            type="button"
            disabled={isBusy}
            data-testid="photo-cropper-close-btn"
            aria-label="Kapat"
            onClick={onCancel}
            className={`w-9 h-9 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-[#CBD5E1] hover:text-white flex items-center justify-center transition-colors cursor-pointer shrink-0 disabled:opacity-45 disabled:cursor-not-allowed outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00E5FF] ${TOUCH_GUARD_CLASSES}`}
          >
            <X className="w-4 h-4 pointer-events-none" strokeWidth={2.3} aria-hidden="true" />
          </button>
        </div>

        {/* Interactive Framing Stage */}
        <div className="px-4 pt-4 pb-3 flex flex-col items-center gap-3 overflow-y-auto">
          <div
            data-testid="photo-cropper-stage"
            onPointerDown={handleStagePointerDown}
            onPointerMove={handleStagePointerMove}
            onPointerUp={handleStagePointerEnd}
            onPointerCancel={handleStagePointerEnd}
            onTouchStart={(e) => e.stopPropagation()}
            onTouchMove={(e) => e.stopPropagation()}
            onWheel={handleStageWheel}
            style={{
              width: `${frameDims.width}px`,
              height: `${frameDims.height}px`,
            }}
            className={`relative overflow-hidden bg-[#070913] border border-white/20 shadow-[0_12px_36px_rgba(0,0,0,0.55)] touch-none cursor-grab active:cursor-grabbing ${
              frameVariant === 'avatar' ? 'rounded-full' : 'rounded-[24px]'
            } ${TOUCH_GUARD_CLASSES}`}
          >
            {resolvedUrl && (
              <img
                ref={imageRef}
                src={resolvedUrl}
                alt="Kırpılacak fotoğraf önizlemesi"
                crossOrigin={isRemoteHttp ? 'anonymous' : undefined}
                draggable={false}
                data-testid="photo-cropper-image"
                onLoad={(e) => {
                  const img = e.currentTarget;
                  if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                    setNaturalSize({
                      width: img.naturalWidth,
                      height: img.naturalHeight,
                    });
                    setLoadError(null);
                  }
                }}
                onError={() => {
                  setLoadError('Fotoğraf yüklenemedi. Farklı bir görsel seçebilirsin.');
                }}
                style={
                  naturalSize && cropBounds
                    ? {
                        width: `${naturalSize.width * cropBounds.baseScale}px`,
                        height: `${naturalSize.height * cropBounds.baseScale}px`,
                        maxWidth: 'none',
                        maxHeight: 'none',
                        left: '50%',
                        top: '50%',
                        transform: `translate(-50%, -50%) translate3d(${clampedOffset.x}px, ${clampedOffset.y}px, 0) scale(${zoom}) rotate(${rotation}deg)`,
                        transformOrigin: 'center center',
                      }
                    : {
                        opacity: 0,
                      }
                }
                className="absolute pointer-events-none select-none will-change-transform"
              />
            )}

            {!naturalSize && !loadError && (
              <div className="absolute inset-0 flex items-center justify-center bg-[#070913]">
                <Loader2 className="w-6 h-6 animate-spin text-[#00E5FF]" />
              </div>
            )}

            {/* Rule-of-thirds grid overlay while dragging */}
            <div
              aria-hidden="true"
              className={`pointer-events-none absolute inset-0 transition-opacity duration-150 ${
                isDragging ? 'opacity-100' : 'opacity-35'
              }`}
            >
              <div className="absolute inset-x-0 top-1/3 h-px bg-white/30" />
              <div className="absolute inset-x-0 top-2/3 h-px bg-white/30" />
              <div className="absolute inset-y-0 left-1/3 w-px bg-white/30" />
              <div className="absolute inset-y-0 left-2/3 w-px bg-white/30" />
            </div>

            {/* Subtle circular avatar framing guide inside 4:5 card frame */}
            {frameVariant === 'card' && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-4 top-6 aspect-square rounded-full border border-dashed border-white/25"
              />
            )}

            {/* Crisp neon inner frame highlight */}
            <div
              aria-hidden="true"
              className={`pointer-events-none absolute inset-0 ring-1 ring-inset ring-white/30 ${
                frameVariant === 'avatar' ? 'rounded-full' : 'rounded-[24px]'
              }`}
            />
          </div>

          {/* Zoom Slider Control */}
          <div className="w-full space-y-2.5 pt-1">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                disabled={isBusy || !naturalSize || zoom <= PHOTO_CROP_MIN_ZOOM}
                data-testid="photo-cropper-zoom-out"
                aria-label="Uzaklaştır"
                onClick={() => applyZoom(zoom - 0.15)}
                className={`w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/12 text-[#CBD5E1] flex items-center justify-center transition-colors cursor-pointer shrink-0 disabled:opacity-40 disabled:cursor-not-allowed outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00E5FF] ${TOUCH_GUARD_CLASSES}`}
              >
                <Minus className="w-3.5 h-3.5 pointer-events-none" strokeWidth={2.4} />
              </button>

              <div className="flex-1 flex items-center gap-2">
                <ZoomIn className="w-3.5 h-3.5 text-[#00E5FF] shrink-0" aria-hidden="true" />
                <input
                  type="range"
                  min={PHOTO_CROP_MIN_ZOOM}
                  max={PHOTO_CROP_MAX_ZOOM}
                  step={0.01}
                  value={zoom}
                  disabled={isBusy || !naturalSize}
                  data-testid="photo-cropper-zoom-slider"
                  aria-label="Yakınlaştırma seviyesi"
                  onChange={(e) => applyZoom(Number(e.target.value))}
                  className="w-full accent-[#00E5FF] h-1.5 rounded-full bg-white/15 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[#00E5FF] disabled:opacity-45"
                />
                <span
                  data-testid="photo-cropper-zoom-value"
                  className="text-[11px] font-semibold text-[#CBD5E1] tabular-nums w-9 text-right shrink-0"
                >
                  {zoom.toFixed(1)}x
                </span>
              </div>

              <button
                type="button"
                disabled={isBusy || !naturalSize || zoom >= PHOTO_CROP_MAX_ZOOM}
                data-testid="photo-cropper-zoom-in"
                aria-label="Yakınlaştır"
                onClick={() => applyZoom(zoom + 0.15)}
                className={`w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/12 text-[#CBD5E1] flex items-center justify-center transition-colors cursor-pointer shrink-0 disabled:opacity-40 disabled:cursor-not-allowed outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00E5FF] ${TOUCH_GUARD_CLASSES}`}
              >
                <Plus className="w-3.5 h-3.5 pointer-events-none" strokeWidth={2.4} />
              </button>
            </div>

            {/* Rotate 90° & Reset Controls */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={isBusy || !naturalSize}
                data-testid="photo-cropper-rotate-btn"
                onClick={handleRotate90}
                className={`min-h-[38px] px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] active:scale-[0.98] border border-white/12 text-xs font-semibold text-[#E2E8F0] inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00E5FF] ${TOUCH_GUARD_CLASSES}`}
              >
                <RotateCw className="w-3.5 h-3.5 text-[#00E5FF] pointer-events-none" strokeWidth={2.2} />
                <span>90° Döndür</span>
              </button>

              <button
                type="button"
                disabled={
                  isBusy ||
                  !naturalSize ||
                  (zoom === PHOTO_CROP_MIN_ZOOM &&
                    rotation === 0 &&
                    clampedOffset.x === 0 &&
                    clampedOffset.y === 0)
                }
                data-testid="photo-cropper-reset-btn"
                onClick={handleReset}
                className={`min-h-[38px] px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] active:scale-[0.98] border border-white/12 text-xs font-semibold text-[#CBD5E1] inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00E5FF] ${TOUCH_GUARD_CLASSES}`}
              >
                <RotateCcw className="w-3.5 h-3.5 pointer-events-none" strokeWidth={2.2} />
                <span>Sıfırla</span>
              </button>
            </div>
          </div>

          {loadError && (
            <p
              role="alert"
              data-testid="photo-cropper-error"
              className="w-full text-[11.5px] font-medium text-[#FCA5A5] bg-[#EF4444]/12 border border-[#EF4444]/35 rounded-xl px-3 py-2 leading-snug"
            >
              {loadError}
            </p>
          )}
        </div>

        {/* Footer Primary / Secondary Actions */}
        <div className="px-4 py-3.5 border-t border-white/[0.08] bg-[#090C18] grid grid-cols-2 gap-2.5 shrink-0">
          <button
            type="button"
            disabled={isBusy}
            data-testid="photo-cropper-cancel-btn"
            onClick={onCancel}
            className={`min-h-[44px] px-3 rounded-2xl bg-white/[0.06] hover:bg-white/[0.11] active:scale-[0.98] border border-white/12 text-xs font-semibold text-[#CBD5E1] hover:text-white transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-white/80 ${TOUCH_GUARD_CLASSES}`}
          >
            İptal
          </button>

          <button
            type="button"
            disabled={isBusy || !naturalSize || Boolean(loadError)}
            data-testid="photo-cropper-apply-btn"
            onClick={() => void handleConfirmCrop()}
            className={`min-h-[44px] px-2 rounded-2xl bg-neon-gradient hover:brightness-110 active:scale-[0.98] text-[11.5px] font-bold text-white whitespace-nowrap inline-flex items-center justify-center gap-1 transition-all cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-white/90 ${TOUCH_GUARD_CLASSES}`}
          >
            {isBusy ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin pointer-events-none shrink-0" />
                <span>{submitting ? 'Yükleniyor...' : 'Hazırlanıyor...'}</span>
              </>
            ) : (
              <>
                <Check className="w-3.5 h-3.5 pointer-events-none shrink-0" strokeWidth={2.5} />
                <span>Uygula ve Kaydet</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
