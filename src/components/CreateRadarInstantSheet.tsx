import {
  type ChangeEvent,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  Camera,
  Check,
  Clock,
  Image as ImageIcon,
  Loader2,
  MoveVertical,
  RefreshCw,
  Send,
  SwitchCamera,
  Trash2,
  Type,
  X,
} from 'lucide-react';
import {
  INSTANT_IMAGE_MAX_DIMENSION,
  INSTANT_OVERLAY_FONT_WIDTH_RATIO,
  MAX_INSTANT_CAPTION_LENGTH,
  clampInstantOverlayYPercent,
  computeInstantConstrainedDimensions,
  validateRadarInstantImageFile,
} from '../services/radarInstantService';
import type {
  InstantTextOverlayStyle,
  RadarInstantScope,
} from '../types/radarInstant';
import {
  INSTANT_DAILY_QUOTA_LIMIT,
  RADAR_INSTANT_SCOPE_OPTIONS,
} from '../utils/radarInstantUi';
import type {
  PublishRadarInstantInput,
  PublishRadarInstantOutcome,
} from '../hooks/useRadarInstants';

type ComposerStage = 'choose' | 'camera' | 'edit';
type CameraFacingMode = 'environment' | 'user';
type CameraErrorKind = 'permission' | 'unavailable' | 'generic' | null;

const TEXT_STYLE_OPTIONS: ReadonlyArray<{
  id: InstantTextOverlayStyle;
  label: string;
}> = [
  { id: 'clean', label: 'Temiz' },
  { id: 'dark_pill', label: 'Koyu' },
  { id: 'neon_emerald', label: 'Neon' },
];

export interface CreateRadarInstantSheetProps {
  open: boolean;
  defaultScope: RadarInstantScope;
  onClose: () => void;
  onPublish: (input: PublishRadarInstantInput) => Promise<PublishRadarInstantOutcome>;
  onSuccessToast?: (message: string) => void;
}

function classifyCameraError(err: unknown): {
  kind: Exclude<CameraErrorKind, null>;
  title: string;
  message: string;
} {
  const name =
    err && typeof err === 'object' && 'name' in err
      ? String((err as { name?: unknown }).name ?? '')
      : '';

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    return {
      kind: 'permission',
      title: 'Kamera İzni Gerekli',
      message:
        'Kamera izni gerekli. Devam etmek için kamera iznine izin ver veya tarayıcı ayarlarından (adres çubuğundaki kilit/ayar simgesi) Kamera iznini aç.',
    };
  }

  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return {
      kind: 'unavailable',
      title: 'Kamera Bulunamadı',
      message:
        'Bu cihazda canlı kamera bulunamadı. Telefon kamerasıyla çekebilir veya galeriden fotoğraf seçebilirsin.',
    };
  }

  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return {
      kind: 'generic',
      title: 'Kamera Meşgul',
      message:
        'Kamera başka bir uygulama tarafından kullanılıyor olabilir. Tekrar dene veya telefon kamerasıyla çek.',
    };
  }

  return {
    kind: 'generic',
    title: 'Canlı Kamera Açılamadı',
    message:
      'Canlı kamera başlatılamadı. Tekrar izin isteyebilir, telefon kamerasıyla çekebilir veya galeriden fotoğraf seçebilirsin.',
  };
}

export function CreateRadarInstantSheet({
  open,
  defaultScope,
  onClose,
  onPublish,
  onSuccessToast,
}: CreateRadarInstantSheetProps) {
  const [stage, setStage] = useState<ComposerStage>('choose');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isLiveCapture, setIsLiveCapture] = useState<boolean>(false);
  const [scope, setScope] = useState<RadarInstantScope>(defaultScope);
  const [submittingStage, setSubmittingStage] = useState<'idle' | 'uploading' | 'saving'>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Live Camera state
  const [facingMode, setFacingMode] = useState<CameraFacingMode>('environment');
  const [cameraStarting, setCameraStarting] = useState<boolean>(false);
  const [cameraReady, setCameraReady] = useState<boolean>(false);
  const [activeStream, setActiveStream] = useState<MediaStream | null>(null);
  const [cameraErrorKind, setCameraErrorKind] = useState<CameraErrorKind>(null);
  const [cameraErrorTitle, setCameraErrorTitle] = useState<string>('');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [capturingFrame, setCapturingFrame] = useState<boolean>(false);

  // Instagram-style On-Photo Text Overlay state
  const [overlayText, setOverlayText] = useState<string>('');
  const [overlayStyle, setOverlayStyle] = useState<InstantTextOverlayStyle>('dark_pill');
  const [overlayYPercent, setOverlayYPercent] = useState<number>(0.5);
  const [isEditingText, setIsEditingText] = useState<boolean>(false);
  const [isDraggingText, setIsDraggingText] = useState<boolean>(false);
  const [previewSurfaceWidth, setPreviewSurfaceWidth] = useState<number>(300);
  const [previewAspectRatio, setPreviewAspectRatio] = useState<number>(9 / 16);

  const cameraFallbackInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const streamRequestSeqRef = useRef<number>(0);
  const mountedRef = useRef<boolean>(true);
  const previewSurfaceRef = useRef<HTMLDivElement | null>(null);
  const overlayTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const dragStateRef = useRef<{
    pointerId: number;
    startClientY: number;
    startYPercent: number;
    moved: boolean;
  } | null>(null);
  const submitLockRef = useRef<boolean>(false);

  const isBusy = submittingStage !== 'idle';

  const stopCameraStream = useCallback(() => {
    streamRequestSeqRef.current += 1;
    const currentStream = streamRef.current;
    if (currentStream) {
      currentStream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // ignore track stop edge cases
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      try {
        videoRef.current.pause();
      } catch {
        // ignore
      }
      videoRef.current.srcObject = null;
    }
    setActiveStream(null);
    setCameraReady(false);
    setCameraStarting(false);
  }, []);

  /**
   * Requests camera permission directly inside the user's click gesture so Android Chrome,
   * Android PWA, and iOS Safari preserve user activation and immediately display the prompt.
   * Uses `{ facingMode: { ideal } }` (never `exact`) and automatically retries with `{ video: true }`.
   */
  const requestCameraStreamInGesture = useCallback(
    (targetFacing: CameraFacingMode) => {
      const canUseGetUserMedia =
        typeof navigator !== 'undefined' &&
        Boolean(navigator.mediaDevices) &&
        typeof navigator.mediaDevices.getUserMedia === 'function';

      if (!canUseGetUserMedia) {
        stopCameraStream();
        cameraFallbackInputRef.current?.click();
        return;
      }

      // Stop any previously active tracks before requesting the next stream
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => {
          try {
            track.stop();
          } catch {
            // ignore
          }
        });
        streamRef.current = null;
      }

      const reqId = ++streamRequestSeqRef.current;
      setFacingMode(targetFacing);
      setStage('camera');
      setActiveStream(null);
      setCameraReady(false);
      setCameraStarting(true);
      setCameraError(null);
      setCameraErrorKind(null);
      setCameraErrorTitle('');

      // Invoke getUserMedia synchronously inside the click gesture (no async delay before prompt)
      const primaryPromise = navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: targetFacing } },
        audio: false,
      });

      void (async () => {
        let acquiredStream: MediaStream | null = null;
        let lastError: unknown = null;

        try {
          acquiredStream = await primaryPromise;
        } catch (err) {
          lastError = err;
          const errName =
            err && typeof err === 'object' && 'name' in err
              ? String((err as { name?: unknown }).name ?? '')
              : '';

          // Automatically retry with generic `{ video: true, audio: false }` on constraint/device errors
          if (
            errName === 'OverconstrainedError' ||
            errName === 'NotFoundError' ||
            errName === 'ConstraintNotSatisfiedError'
          ) {
            try {
              acquiredStream = await navigator.mediaDevices.getUserMedia({
                video: true,
                audio: false,
              });
              lastError = null;
            } catch (fallbackErr) {
              lastError = fallbackErr;
            }
          }
        }

        // Discard stream cleanly if user closed sheet, switched stages, or flipped camera mid-flight
        if (!mountedRef.current || reqId !== streamRequestSeqRef.current) {
          if (acquiredStream) {
            acquiredStream.getTracks().forEach((t) => {
              try {
                t.stop();
              } catch {
                // ignore
              }
            });
          }
          return;
        }

        if (!acquiredStream) {
          const classified = classifyCameraError(lastError);
          setCameraStarting(false);
          setCameraReady(false);
          setActiveStream(null);
          setCameraErrorKind(classified.kind);
          setCameraErrorTitle(classified.title);
          setCameraError(classified.message);
          return;
        }

        streamRef.current = acquiredStream;
        setActiveStream(acquiredStream);
        setCameraStarting(false);
        setCameraReady(true);

        // Attach immediately if `<video>` is already mounted in the DOM
        const videoEl = videoRef.current;
        if (videoEl) {
          videoEl.srcObject = acquiredStream;
          try {
            await videoEl.play();
          } catch {
            // Video playback will also retry in the srcObject effect when metadata loads
          }
        }
      })();
    },
    [stopCameraStream]
  );

  // Attach acquired MediaStream to `<video>` as soon as the viewfinder mounts and call `video.play()`
  useEffect(() => {
    if (!open || stage !== 'camera' || !activeStream) return;
    const videoEl = videoRef.current;
    if (!videoEl) return;

    if (videoEl.srcObject !== activeStream) {
      videoEl.srcObject = activeStream;
    }

    const playSafe = () => {
      void videoEl.play().catch(() => {
        // Autoplay retry on loadedmetadata handles WebKit / Android Chrome edge cases
      });
    };

    playSafe();
    videoEl.addEventListener('loadedmetadata', playSafe);
    return () => {
      videoEl.removeEventListener('loadedmetadata', playSafe);
    };
  }, [open, stage, activeStream]);

  const clearDraft = useCallback(() => {
    stopCameraStream();
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setSelectedFile(null);
    setIsLiveCapture(false);
    setOverlayText('');
    setOverlayStyle('dark_pill');
    setOverlayYPercent(0.5);
    setIsEditingText(false);
    setIsDraggingText(false);
    setCameraError(null);
    setCameraErrorKind(null);
    setCameraErrorTitle('');
    setErrorMessage(null);
    setSubmittingStage('idle');
    setStage('choose');
    if (cameraFallbackInputRef.current) cameraFallbackInputRef.current.value = '';
    if (galleryInputRef.current) galleryInputRef.current.value = '';
  }, [stopCameraStream]);

  // Track mount lifecycle and guarantee all camera tracks stop on unmount
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopCameraStream();
    };
  }, [stopCameraStream]);

  // Reset scope when opening fresh without a draft image, and stop camera whenever sheet closes
  useEffect(() => {
    if (!open) {
      stopCameraStream();
      setStage((prev) => (prev === 'camera' ? (selectedFile ? 'edit' : 'choose') : prev));
      setIsEditingText(false);
      return;
    }
    if (!selectedFile) {
      setScope(defaultScope);
      setErrorMessage(null);
    }
  }, [open, defaultScope, selectedFile, stopCameraStream]);

  // Revoke object URL on preview change or unmount
  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  // Measure the exact rendered preview image box width so preview text matches canvas font scaling 1:1
  useEffect(() => {
    if (!open || stage !== 'edit') return;
    const el = previewSurfaceRef.current;
    if (!el) return;

    const updateWidth = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0) {
        setPreviewSurfaceWidth(rect.width);
      }
    };
    updateWidth();

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(updateWidth);
      observer.observe(el);
      return () => observer.disconnect();
    }
    window.addEventListener('resize', updateWidth);
    return () => window.removeEventListener('resize', updateWidth);
  }, [open, stage, previewUrl, previewAspectRatio]);

  // Focus overlay textarea smoothly when text editing opens
  useEffect(() => {
    if (!isEditingText) return;
    const raf = window.requestAnimationFrame(() => {
      const el = overlayTextareaRef.current;
      if (el) {
        el.focus();
        const len = el.value.length;
        el.setSelectionRange(len, len);
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [isEditingText]);

  // Escape key closes editor / camera / sheet cleanly
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || isBusy) return;
      if (isEditingText) {
        setIsEditingText(false);
        return;
      }
      if (stage === 'camera') {
        stopCameraStream();
        setStage(selectedFile ? 'edit' : 'choose');
        return;
      }
      onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, isBusy, isEditingText, stage, selectedFile, stopCameraStream, onClose]);

  if (!open || typeof document === 'undefined') {
    return null;
  }

  const handleOpenLiveCamera = () => {
    if (isBusy) return;
    setErrorMessage(null);
    requestCameraStreamInGesture('environment');
  };

  const handleFlipCamera = () => {
    if (cameraStarting || Boolean(cameraError)) return;
    const nextFacing: CameraFacingMode = facingMode === 'environment' ? 'user' : 'environment';
    requestCameraStreamInGesture(nextFacing);
  };

  const handleRetryCameraPermission = () => {
    requestCameraStreamInGesture(facingMode);
  };

  const handleOpenGallery = () => {
    if (isBusy) return;
    stopCameraStream();
    setErrorMessage(null);
    galleryInputRef.current?.click();
  };

  const handleOpenNativeCameraFallback = () => {
    if (isBusy) return;
    stopCameraStream();
    setErrorMessage(null);
    cameraFallbackInputRef.current?.click();
  };

  const acceptPickedFile = (file: File, live: boolean) => {
    const validation = validateRadarInstantImageFile(file);
    if (!validation.valid) {
      setErrorMessage(validation.error ?? 'Geçersiz görsel dosyası.');
      return;
    }

    stopCameraStream();
    const nextUrl = URL.createObjectURL(file);
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return nextUrl;
    });
    setSelectedFile(file);
    setIsLiveCapture(live);
    setErrorMessage(null);
    setIsEditingText(false);
    setStage('edit');
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>, live: boolean) => {
    const file = e.target.files?.[0] ?? null;
    e.target.value = '';
    if (!file) return;
    acceptPickedFile(file, live);
  };

  const handleCaptureLiveFrame = async () => {
    if (capturingFrame || !cameraReady) return;
    const videoEl = videoRef.current;
    if (!videoEl || videoEl.videoWidth <= 0 || videoEl.videoHeight <= 0) {
      setCameraErrorKind('generic');
      setCameraErrorTitle('Kamera Hazırlanıyor');
      setCameraError('Kamera görüntüsü henüz hazır değil. Bir saniye bekleyip tekrar dene.');
      return;
    }

    setCapturingFrame(true);
    try {
      const srcW = videoEl.videoWidth;
      const srcH = videoEl.videoHeight;

      // Crop the live video frame to match the exact visible object-cover viewfinder frame (no black bars or aspect jump)
      const viewW = videoEl.clientWidth || 9;
      const viewH = videoEl.clientHeight || 16;
      const targetAspect = viewW / viewH;
      const srcAspect = srcW / srcH;

      let cropX = 0;
      let cropY = 0;
      let cropW = srcW;
      let cropH = srcH;

      if (srcAspect > targetAspect) {
        cropW = Math.round(srcH * targetAspect);
        cropX = Math.round((srcW - cropW) / 2);
      } else if (srcAspect < targetAspect) {
        cropH = Math.round(srcW / targetAspect);
        cropY = Math.round((srcH - cropH) / 2);
      }

      const { width, height } = computeInstantConstrainedDimensions(
        cropW,
        cropH,
        INSTANT_IMAGE_MAX_DIMENSION
      );

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Canvas oluşturulamadı');
      }

      // Mirror front camera frame so captured photo matches the live preview
      if (facingMode === 'user') {
        ctx.translate(width, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(videoEl, cropX, cropY, cropW, cropH, 0, 0, width, height);

      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob((out) => resolve(out), 'image/jpeg', 0.9);
      });

      if (!blob || blob.size <= 0) {
        throw new Error('Kare yakalanamadı');
      }

      const capturedFile = new File([blob], `live_${Date.now()}.jpg`, {
        type: 'image/jpeg',
        lastModified: Date.now(),
      });

      acceptPickedFile(capturedFile, true);
    } catch {
      setCameraErrorKind('generic');
      setCameraErrorTitle('Fotoğraf Çekilemedi');
      setCameraError('Fotoğraf çekilemedi. Telefon kamerasıyla çekebilir veya tekrar deneyebilirsin.');
    } finally {
      setCapturingFrame(false);
    }
  };

  // Pointer drag handlers for vertical repositioning of on-photo text (touch + mouse)
  const handleOverlayPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (isBusy || isEditingText) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      pointerId: e.pointerId,
      startClientY: e.clientY,
      startYPercent: overlayYPercent,
      moved: false,
    };
    setIsDraggingText(true);
  };

  const handleOverlayPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    const surface = previewSurfaceRef.current;
    if (!drag || drag.pointerId !== e.pointerId || !surface) return;

    const deltaY = e.clientY - drag.startClientY;
    if (Math.abs(deltaY) > 6) {
      drag.moved = true;
    }

    const rect = surface.getBoundingClientRect();
    if (rect.height <= 0) return;

    const nextPercent = clampInstantOverlayYPercent(drag.startYPercent + deltaY / rect.height);
    setOverlayYPercent(nextPercent);
  };

  const handleOverlayPointerUpOrCancel = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const wasTap = !drag.moved;
    dragStateRef.current = null;
    setIsDraggingText(false);
    if (wasTap) {
      setIsEditingText(true);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current || isBusy) return;

    if (!selectedFile) {
      setErrorMessage('Paylaşmak için önce bir fotoğraf çek veya galeriden seç.');
      return;
    }

    setIsEditingText(false);
    submitLockRef.current = true;
    setErrorMessage(null);
    setSubmittingStage('uploading');

    const trimmedOverlay = overlayText.trim();

    try {
      const outcome = await onPublish({
        file: selectedFile,
        scope,
        isLiveCapture,
        textOverlay: trimmedOverlay
          ? {
              text: trimmedOverlay,
              yPercent: clampInstantOverlayYPercent(overlayYPercent),
              style: overlayStyle,
            }
          : null,
        onStageChange: (nextStage) => setSubmittingStage(nextStage),
      });

      if (!outcome.ok) {
        setErrorMessage(outcome.error ?? 'Anlık paylaşılamadı. Lütfen tekrar dene.');
        setSubmittingStage('idle');
        return;
      }

      clearDraft();
      onClose();
      onSuccessToast?.('Anlığın paylaşıldı!');
    } finally {
      submitLockRef.current = false;
      setSubmittingStage('idle');
    }
  };

  const handleCloseRequest = () => {
    if (isBusy) return;
    stopCameraStream();
    onClose();
  };

  const trimmedOverlay = overlayText.trim();
  const previewFontSizePx = Math.max(
    12,
    Math.round(previewSurfaceWidth * INSTANT_OVERLAY_FONT_WIDTH_RATIO)
  );
  const previewPadXPx = Math.round(previewFontSizePx * 0.72);
  const previewPadYPx = Math.round(previewFontSizePx * 0.44);
  const previewRadiusPx = Math.round(previewFontSizePx * 0.62);

  const overlayPreviewClass =
    overlayStyle === 'neon_emerald'
      ? 'bg-[#10B981]/[0.92] text-[#0F1115] shadow-[0_0_20px_rgba(16,185,129,0.42)]'
      : overlayStyle === 'dark_pill'
        ? 'bg-[#0F1115]/[0.78] text-white border border-white/18 backdrop-blur-md shadow-lg'
        : 'text-white [text-shadow:0_2px_10px_rgba(0,0,0,0.92),0_1px_3px_rgba(0,0,0,0.95)]';

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Anlık Paylaş"
      data-testid="create-radar-instant-sheet"
      className="fixed inset-0 z-[95] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4"
      onClick={handleCloseRequest}
    >
      {/* Hidden Safe File Inputs (Android Chrome / PWA & iOS Safari compatible) */}
      <input
        ref={cameraFallbackInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        data-testid="create-instant-camera-input"
        onChange={(e) => handleFileChange(e, true)}
        className="hidden"
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        data-testid="create-instant-gallery-input"
        onChange={(e) => handleFileChange(e, false)}
        className="hidden"
      />

      {stage === 'camera' ? (
        /* STAGE 2: FULL-BLEED LIVE CAMERA VIEWFINDER (zero aspect jump / zero black bars) */
        <div
          onClick={(e) => e.stopPropagation()}
          data-testid="create-instant-live-camera"
          className="relative w-full h-[100dvh] sm:h-[min(86dvh,720px)] sm:max-w-[420px] sm:rounded-3xl bg-black text-white overflow-hidden flex items-center justify-center shadow-2xl border-0 sm:border sm:border-white/15"
        >
          {/* Full-Bleed Edge-to-Edge Live Video */}
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            data-testid="create-instant-camera-video"
            className={`absolute inset-0 w-full h-full object-cover ${
              facingMode === 'user' ? '-scale-x-100' : ''
            } ${cameraError ? 'hidden' : ''}`}
          />

          {/* Top Viewfinder Controls (Floating) */}
          <div className="absolute top-0 inset-x-0 pt-[max(env(safe-area-inset-top),14px)] px-4 pb-8 bg-gradient-to-b from-black/75 via-black/35 to-transparent flex items-center justify-between z-20">
            <button
              type="button"
              aria-label="Kameradan çık"
              data-testid="create-instant-camera-close"
              onClick={() => {
                stopCameraStream();
                setStage(selectedFile ? 'edit' : 'choose');
              }}
              className="min-w-[44px] min-h-[44px] rounded-full bg-black/50 hover:bg-black/75 border border-white/15 text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" strokeWidth={2.3} />
            </button>

            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-black/55 border border-white/15 text-[11.5px] font-bold tracking-wide text-white">
              <Camera className="w-3.5 h-3.5 text-[#10B981]" strokeWidth={2.3} aria-hidden="true" />
              <span>Kamera</span>
            </span>

            <button
              type="button"
              aria-label="Kamerayı çevir"
              data-testid="create-instant-camera-flip"
              disabled={cameraStarting || Boolean(cameraError)}
              onClick={handleFlipCamera}
              className="min-w-[44px] min-h-[44px] rounded-full bg-black/50 hover:bg-black/75 border border-white/15 text-white flex items-center justify-center transition-colors cursor-pointer disabled:opacity-45"
            >
              <SwitchCamera className="w-5 h-5" strokeWidth={2.2} />
            </button>
          </div>

          {/* Loading State */}
          {cameraStarting && !cameraError && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/70 z-10 px-6 text-center">
              <Loader2 className="w-8 h-8 text-[#10B981] animate-spin" strokeWidth={2.3} />
              <p className="text-sm font-medium text-white/90">Kamera açılıyor...</p>
            </div>
          )}

          {/* Clear Permission / Android Native Camera Fallback Panel */}
          {cameraError && (
            <div
              data-testid="create-instant-camera-fallback"
              data-error-kind={cameraErrorKind ?? 'generic'}
              className="relative z-10 max-w-xs mx-auto px-5 py-6 rounded-3xl bg-[#12151C]/95 border border-white/15 text-center space-y-4"
            >
              <div className="w-12 h-12 mx-auto rounded-2xl bg-amber-500/15 border border-amber-400/35 text-amber-300 flex items-center justify-center">
                <Camera className="w-6 h-6" strokeWidth={2.1} />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-sm font-bold text-white">
                  {cameraErrorTitle || 'Kamera İzni Gerekli'}
                </h3>
                <p className="text-xs leading-relaxed text-slate-300">{cameraError}</p>
              </div>
              <div className="flex flex-col gap-2 pt-1">
                {cameraErrorKind !== 'unavailable' && (
                  <button
                    type="button"
                    data-testid="create-instant-retry-permission-btn"
                    onClick={handleRetryCameraPermission}
                    className="w-full min-h-[44px] rounded-2xl bg-[#10B981] hover:bg-[#14cc8f] text-[#0F1115] text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <RefreshCw className="w-4 h-4" strokeWidth={2.3} />
                    <span>Tekrar İzin İste</span>
                  </button>
                )}
                <button
                  type="button"
                  data-testid="create-instant-native-camera-btn"
                  onClick={handleOpenNativeCameraFallback}
                  className={`w-full min-h-[44px] rounded-2xl text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                    cameraErrorKind === 'unavailable'
                      ? 'bg-[#10B981] hover:bg-[#14cc8f] text-[#0F1115]'
                      : 'bg-white/12 hover:bg-white/18 border border-white/18 text-white'
                  }`}
                >
                  <Camera className="w-4 h-4" strokeWidth={2.3} />
                  <span>Telefon Kamerasıyla Çek</span>
                </button>
                <button
                  type="button"
                  onClick={handleOpenGallery}
                  className="w-full min-h-[42px] rounded-2xl bg-white/8 hover:bg-white/14 border border-white/12 text-white/90 text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <ImageIcon className="w-4 h-4" strokeWidth={2.2} />
                  <span>Galeriden Seç</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    stopCameraStream();
                    setStage(selectedFile ? 'edit' : 'choose');
                  }}
                  className="w-full min-h-[38px] rounded-xl text-xs font-semibold text-slate-400 hover:text-white transition-colors cursor-pointer"
                >
                  Geri Dön
                </button>
              </div>
            </div>
          )}

          {/* Floating Bottom Shutter Bar */}
          {!cameraError && (
            <div className="absolute bottom-0 inset-x-0 z-20 bg-gradient-to-t from-black/85 via-black/45 to-transparent pt-8 pb-[calc(env(safe-area-inset-bottom)+24px)] px-6 flex items-center justify-between">
              <button
                type="button"
                aria-label="Galeriden seç"
                onClick={handleOpenGallery}
                className="min-w-[48px] min-h-[48px] rounded-2xl bg-black/45 hover:bg-black/65 border border-white/20 backdrop-blur-md text-white flex items-center justify-center transition-colors cursor-pointer"
              >
                <ImageIcon className="w-5 h-5" strokeWidth={2.1} />
              </button>

              <button
                type="button"
                aria-label="Fotoğraf çek"
                data-testid="create-instant-shutter-btn"
                disabled={!cameraReady || capturingFrame}
                onClick={() => void handleCaptureLiveFrame()}
                className="w-[74px] h-[74px] rounded-full border-4 border-white p-1.5 flex items-center justify-center active:scale-95 transition-transform cursor-pointer disabled:opacity-45"
              >
                <span className="w-full h-full rounded-full bg-white flex items-center justify-center">
                  {capturingFrame && (
                    <Loader2 className="w-6 h-6 text-slate-900 animate-spin" strokeWidth={2.4} />
                  )}
                </span>
              </button>

              <div className="w-[48px] h-[48px]" aria-hidden="true" />
            </div>
          )}
        </div>
      ) : (
        /* STAGE 1 (CHOOSE) & STAGE 3 (INTERACTIVE 9:16 PREVIEW + ON-PHOTO TEXT EDITOR) */
        <div
          onClick={(e) => e.stopPropagation()}
          className="w-full max-w-md max-h-[94dvh] rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#0F1115] border-t sm:border border-slate-200 dark:border-white/12 text-slate-900 dark:text-slate-100 flex flex-col overflow-hidden shadow-2xl"
        >
          {/* Mobile grab handle */}
          <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
            <span className="w-10 h-1 rounded-full bg-slate-300 dark:bg-white/20" aria-hidden="true" />
          </div>

          {/* Sheet Header */}
          <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-200 dark:border-white/10 shrink-0">
            <div>
              <h2 className="text-base font-bold tracking-tight">Anlık Paylaş</h2>
              <p className="text-[11.5px] text-slate-500 dark:text-slate-400 mt-0.5">
                {stage === 'edit'
                  ? 'Fotoğrafa yazı ekle, kapsamını seç ve paylaş'
                  : 'Bulunduğun andan kısa bir kare paylaş'}
              </p>
            </div>
            <button
              type="button"
              disabled={isBusy}
              aria-label="Kapat"
              data-testid="create-instant-close-btn"
              onClick={handleCloseRequest}
              className="min-w-[44px] min-h-[44px] rounded-full hover:bg-slate-100 dark:hover:bg-white/10 text-slate-600 dark:text-slate-300 flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50"
            >
              <X className="w-5 h-5" strokeWidth={2.2} />
            </button>
          </div>

          {/* Body */}
          <form
            onSubmit={(e) => void handleSubmit(e)}
            className="flex-1 min-h-0 overflow-y-auto px-4 py-3.5 space-y-3.5 pb-[calc(env(safe-area-inset-bottom)+18px)]"
          >
            {stage === 'edit' && previewUrl ? (
              <>
                {/* Interactive Story Preview & On-Photo Text Editor (exact matched image box = 1:1 canvas mapping) */}
                <div
                  data-testid="create-instant-editor-stage"
                  className="relative w-full h-[52dvh] max-h-[460px] min-h-[280px] rounded-2xl overflow-hidden bg-[#090B10] border border-slate-200 dark:border-white/12 flex items-center justify-center select-none"
                >
                  {/* Exact aspect-matched image frame so yRatio (0.15-0.85) & width*0.048 font size map 1:1 to canvas */}
                  <div
                    ref={previewSurfaceRef}
                    onClick={() => {
                      if (!isBusy && !isEditingText) {
                        setIsEditingText(true);
                      }
                    }}
                    style={{ aspectRatio: String(previewAspectRatio) }}
                    className="relative h-full max-w-full max-h-full overflow-hidden flex items-center justify-center cursor-text"
                  >
                    <img
                      src={previewUrl}
                      alt="Seçilen anlık önizlemesi"
                      data-testid="create-instant-preview"
                      draggable={false}
                      onLoad={(e) => {
                        const img = e.currentTarget;
                        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                          setPreviewAspectRatio(img.naturalWidth / img.naturalHeight);
                        }
                        const rect = previewSurfaceRef.current?.getBoundingClientRect();
                        if (rect && rect.width > 0) {
                          setPreviewSurfaceWidth(rect.width);
                        }
                      }}
                      className="w-full h-full object-cover block pointer-events-none"
                    />

                    {/* Draggable On-Photo Text Overlay (Preview Mode) */}
                    {trimmedOverlay && !isEditingText && (
                      <div
                        role="button"
                        tabIndex={0}
                        aria-label="Fotoğraf yazısını sürükle veya düzenle"
                        data-testid="create-instant-overlay-pill"
                        onPointerDown={handleOverlayPointerDown}
                        onPointerMove={handleOverlayPointerMove}
                        onPointerUp={handleOverlayPointerUpOrCancel}
                        onPointerCancel={handleOverlayPointerUpOrCancel}
                        onClick={(e) => e.stopPropagation()}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setIsEditingText(true);
                          }
                        }}
                        style={{ top: `${overlayYPercent * 100}%` }}
                        className={`absolute left-1/2 -translate-x-1/2 -translate-y-1/2 max-w-[90%] z-20 touch-none cursor-grab active:cursor-grabbing transition-transform ${
                          isDraggingText ? 'scale-[1.03]' : ''
                        }`}
                      >
                        <p
                          style={{
                            fontSize: `${previewFontSizePx}px`,
                            lineHeight: 1.3,
                            padding:
                              overlayStyle === 'clean'
                                ? `${Math.round(previewPadYPx * 0.4)}px ${Math.round(previewPadXPx * 0.4)}px`
                                : `${previewPadYPx}px ${previewPadXPx}px`,
                            borderRadius: overlayStyle === 'clean' ? undefined : `${previewRadiusPx}px`,
                          }}
                          className={`text-center font-bold break-words whitespace-pre-wrap ${overlayPreviewClass}`}
                        >
                          {trimmedOverlay}
                        </p>
                      </div>
                    )}
                  </div>

                  {/* Top Floating Text Action Button (no Canlı Çekim badge) */}
                  {!isEditingText && (
                    <div className="absolute top-2.5 inset-x-2.5 flex items-center justify-end gap-2 z-30 pointer-events-none">
                      <button
                        type="button"
                        disabled={isBusy}
                        data-testid="create-instant-add-text-btn"
                        onClick={() => setIsEditingText(true)}
                        className={`pointer-events-auto min-h-[38px] px-3 rounded-full text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer shadow-lg ${
                          trimmedOverlay
                            ? 'bg-[#10B981] text-[#0F1115]'
                            : 'bg-black/75 hover:bg-black/90 text-white border border-white/20 backdrop-blur-sm'
                        }`}
                      >
                        <Type className="w-3.5 h-3.5" strokeWidth={2.5} />
                        <span>{trimmedOverlay ? 'Yazıyı Düzenle' : 'Aa Yazı Ekle'}</span>
                      </button>
                    </div>
                  )}

                  {/* Bottom Retake / Drag Hint Controls inside Preview */}
                  {!isEditingText && (
                    <div className="absolute bottom-2.5 inset-x-2.5 flex items-center justify-between gap-2 z-30 pointer-events-none">
                      {trimmedOverlay ? (
                        <span className="pointer-events-none inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-black/65 border border-white/10 text-[10.5px] font-medium text-white/90 backdrop-blur-sm">
                          <MoveVertical className="w-3 h-3 text-[#10B981]" strokeWidth={2.3} />
                          <span>Sürükleyerek konumlandır</span>
                        </span>
                      ) : (
                        <span className="pointer-events-none inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-black/60 text-[10.5px] font-medium text-white/80 backdrop-blur-sm">
                          <span>Yazı için fotoğrafa dokun</span>
                        </span>
                      )}

                      <div className="pointer-events-auto flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={handleOpenLiveCamera}
                          className="min-h-[36px] px-2.5 rounded-xl bg-black/75 hover:bg-black/90 border border-white/15 text-[11px] font-semibold text-white inline-flex items-center gap-1 cursor-pointer backdrop-blur-sm"
                        >
                          <Camera className="w-3.5 h-3.5 text-[#10B981]" />
                          <span>Yeniden Çek</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={handleOpenGallery}
                          className="min-h-[36px] px-2.5 rounded-xl bg-black/75 hover:bg-black/90 border border-white/15 text-[11px] font-semibold text-white inline-flex items-center gap-1 cursor-pointer backdrop-blur-sm"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>Değiştir</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Inline On-Photo Text Editor Overlay (Story Mode) */}
                  {isEditingText && (
                    <div
                      data-testid="create-instant-text-editor-overlay"
                      onClick={(e) => e.stopPropagation()}
                      className="absolute inset-0 z-40 bg-black/55 backdrop-blur-[2px] flex flex-col justify-between p-3"
                    >
                      {/* Top Editor Bar: Clear + Counter + Done */}
                      <div className="flex items-center justify-between gap-2">
                        {overlayText.length > 0 ? (
                          <button
                            type="button"
                            onClick={() => {
                              setOverlayText('');
                              setIsEditingText(false);
                            }}
                            className="min-h-[36px] px-2.5 rounded-xl bg-black/65 hover:bg-black/85 border border-white/15 text-xs font-semibold text-white/90 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5 text-[#FF5A5F]" />
                            <span>Sil</span>
                          </button>
                        ) : (
                          <div />
                        )}

                        <div className="flex items-center gap-2">
                          <span
                            data-testid="create-instant-overlay-counter"
                            className="text-[11px] font-semibold text-white/85 tabular-nums bg-black/55 px-2 py-1 rounded-lg"
                          >
                            {overlayText.length}/{MAX_INSTANT_CAPTION_LENGTH}
                          </span>
                          <button
                            type="button"
                            data-testid="create-instant-text-done-btn"
                            onClick={() => setIsEditingText(false)}
                            className="min-h-[36px] px-3.5 rounded-full bg-[#10B981] hover:bg-[#14cc8f] text-[#052319] text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" strokeWidth={2.6} />
                            <span>Tamam</span>
                          </button>
                        </div>
                      </div>

                      {/* Centered Direct On-Photo Textarea */}
                      <div className="flex-1 flex items-center justify-center px-2">
                        <textarea
                          ref={overlayTextareaRef}
                          rows={3}
                          value={overlayText}
                          maxLength={MAX_INSTANT_CAPTION_LENGTH}
                          onChange={(e) =>
                            setOverlayText(e.target.value.slice(0, MAX_INSTANT_CAPTION_LENGTH))
                          }
                          placeholder="Fotoğrafın üstüne bir şey yaz..."
                          data-testid="create-instant-overlay-textarea"
                          className={`w-full max-w-[92%] text-center text-base font-bold leading-snug resize-none focus:outline-none ${
                            overlayStyle === 'neon_emerald'
                              ? 'bg-[#10B981]/[0.92] text-[#0F1115] placeholder:text-[#0F1115]/60 px-4 py-2.5 rounded-2xl shadow-[0_0_20px_rgba(16,185,129,0.42)]'
                              : overlayStyle === 'dark_pill'
                                ? 'bg-[#0F1115]/[0.78] text-white placeholder:text-white/60 border border-white/20 px-4 py-2.5 rounded-2xl'
                                : 'bg-transparent text-white placeholder:text-white/65 [text-shadow:0_2px_10px_rgba(0,0,0,0.95)] px-2 py-2'
                          }`}
                        />
                      </div>

                      {/* Compact 3-Style Switcher */}
                      <div className="flex items-center justify-center gap-1.5">
                        {TEXT_STYLE_OPTIONS.map((styleOpt) => {
                          const active = overlayStyle === styleOpt.id;
                          return (
                            <button
                              key={styleOpt.id}
                              type="button"
                              data-testid={`create-instant-text-style-${styleOpt.id}`}
                              onClick={() => setOverlayStyle(styleOpt.id)}
                              className={`min-h-[34px] px-3 rounded-full text-xs font-bold transition-colors cursor-pointer ${
                                active
                                  ? styleOpt.id === 'neon_emerald'
                                    ? 'bg-[#10B981] text-[#0F1115]'
                                    : 'bg-white text-slate-900'
                                  : 'bg-black/65 text-white/85 border border-white/20 hover:bg-black/80'
                              }`}
                            >
                              {styleOpt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {/* Scope Selector (500m / 5km / Türkiye) */}
                <div>
                  <span className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                    Görünürlük Kapsamı
                  </span>
                  <div
                    role="radiogroup"
                    aria-label="Anlık kapsamı"
                    data-testid="create-instant-scope-group"
                    className="grid grid-cols-3 gap-1.5 p-1 rounded-2xl bg-slate-100 dark:bg-[#161922] border border-slate-200 dark:border-white/10"
                  >
                    {RADAR_INSTANT_SCOPE_OPTIONS.map((opt) => {
                      const active = scope === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          disabled={isBusy}
                          data-testid={`create-instant-scope-${opt.id}`}
                          onClick={() => setScope(opt.id)}
                          className={`min-h-[40px] rounded-xl text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#10B981] text-[#052319] font-bold'
                              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          {opt.shortLabel}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            ) : (
              /* STAGE 1: INITIAL SOURCE PICKER (CANLI ÇEK vs GALERİDEN SEÇ) */
              <div className="space-y-3.5 pt-1">
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={isBusy}
                    data-testid="create-instant-live-btn"
                    onClick={handleOpenLiveCamera}
                    className="min-h-[132px] p-4 rounded-2xl bg-emerald-50/75 dark:bg-[#10B981]/10 border border-emerald-200 dark:border-[#10B981]/35 hover:border-[#10B981] flex flex-col items-center justify-center gap-2.5 text-center transition-colors cursor-pointer"
                  >
                    <span className="w-11 h-11 rounded-2xl bg-[#10B981] text-[#052319] flex items-center justify-center shadow-[0_6px_18px_rgba(16,185,129,0.28)]">
                      <Camera className="w-5 h-5" strokeWidth={2.3} />
                    </span>
                    <div>
                      <p className="text-sm font-bold text-slate-900 dark:text-white">Canlı Çek</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        Kameranla anında çek
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    disabled={isBusy}
                    data-testid="create-instant-gallery-btn"
                    onClick={handleOpenGallery}
                    className="min-h-[132px] p-4 rounded-2xl bg-slate-50 dark:bg-[#161922] border border-slate-200 dark:border-white/10 hover:border-slate-400 dark:hover:border-white/25 flex flex-col items-center justify-center gap-2.5 text-center transition-colors cursor-pointer"
                  >
                    <span className="w-11 h-11 rounded-2xl bg-slate-200 dark:bg-white/10 text-slate-700 dark:text-slate-100 flex items-center justify-center">
                      <ImageIcon className="w-5 h-5" strokeWidth={2.2} />
                    </span>
                    <div>
                      <p className="text-sm font-bold text-slate-900 dark:text-white">
                        Galeriden Seç
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        Telefonundan fotoğraf yükle
                      </p>
                    </div>
                  </button>
                </div>

                {/* Scope Selector also accessible before picking */}
                <div>
                  <span className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                    Görünürlük Kapsamı
                  </span>
                  <div
                    role="radiogroup"
                    aria-label="Anlık kapsamı"
                    data-testid="create-instant-scope-group"
                    className="grid grid-cols-3 gap-1.5 p-1 rounded-2xl bg-slate-100 dark:bg-[#161922] border border-slate-200 dark:border-white/10"
                  >
                    {RADAR_INSTANT_SCOPE_OPTIONS.map((opt) => {
                      const active = scope === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          disabled={isBusy}
                          data-testid={`create-instant-scope-${opt.id}`}
                          onClick={() => setScope(opt.id)}
                          className={`min-h-[40px] rounded-xl text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#10B981] text-[#052319] font-bold'
                              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          {opt.shortLabel}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {/* 5/24h Quota & Privacy Hint */}
            <div className="flex items-center gap-2 text-[11.5px] text-slate-500 dark:text-slate-400">
              <Clock className="w-3.5 h-3.5 text-[#10B981] shrink-0" strokeWidth={2.2} aria-hidden="true" />
              <span>
                24 saatte en fazla {INSTANT_DAILY_QUOTA_LIMIT} anlık paylaşabilirsin · Konum
                verisi görselden otomatik temizlenir.
              </span>
            </div>

            {/* Error Banner */}
            {errorMessage && (
              <div
                role="alert"
                data-testid="create-instant-error"
                className="rounded-2xl px-3.5 py-2.5 bg-[#FF5A5F]/12 border border-[#FF5A5F]/35 text-[#FF5A5F] text-xs font-medium flex items-start gap-2"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={2.2} aria-hidden="true" />
                <span>{errorMessage}</span>
              </div>
            )}

            {/* Primary Submit CTA (shown on edit stage) */}
            {stage === 'edit' && (
              <button
                type="submit"
                disabled={isBusy || !selectedFile}
                data-testid="create-instant-submit-btn"
                className="w-full min-h-[48px] rounded-2xl bg-[#FF5A5F] hover:bg-[#ff6d72] active:scale-[0.99] disabled:opacity-55 disabled:cursor-not-allowed text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-all cursor-pointer"
              >
                {isBusy ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" strokeWidth={2.4} />
                    <span>
                      {submittingStage === 'uploading'
                        ? 'Fotoğraf sıkıştırılıyor...'
                        : 'Paylaşılıyor...'}
                    </span>
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" strokeWidth={2.3} />
                    <span>Anlığı Paylaş</span>
                  </>
                )}
              </button>
            )}
          </form>
        </div>
      )}
    </div>,
    document.body
  );
}
