import {
  type ChangeEvent,
  type FormEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  Camera,
  Clock,
  Image as ImageIcon,
  Loader2,
  MapPin,
  RefreshCw,
  Send,
  X,
} from 'lucide-react';
import {
  MAX_INSTANT_CAPTION_LENGTH,
  MAX_INSTANT_LOCATION_LABEL_LENGTH,
  containsRawCoordinates,
  sanitizeInstantLocationLabel,
  validateRadarInstantImageFile,
} from '../services/radarInstantService';
import type { RadarInstantScope } from '../types/radarInstant';
import {
  INSTANT_DAILY_QUOTA_LIMIT,
  RADAR_INSTANT_SCOPE_OPTIONS,
} from '../utils/radarInstantUi';
import type {
  PublishRadarInstantInput,
  PublishRadarInstantOutcome,
} from '../hooks/useRadarInstants';

export interface CreateRadarInstantSheetProps {
  open: boolean;
  defaultScope: RadarInstantScope;
  suggestedLocationLabel?: string | null;
  onClose: () => void;
  onPublish: (input: PublishRadarInstantInput) => Promise<PublishRadarInstantOutcome>;
  onSuccessToast?: (message: string) => void;
}

export function CreateRadarInstantSheet({
  open,
  defaultScope,
  suggestedLocationLabel,
  onClose,
  onPublish,
  onSuccessToast,
}: CreateRadarInstantSheetProps) {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isLiveCapture, setIsLiveCapture] = useState<boolean>(false);
  const [caption, setCaption] = useState('');
  const [scope, setScope] = useState<RadarInstantScope>(defaultScope);
  const [locationLabel, setLocationLabel] = useState('');
  const [submittingStage, setSubmittingStage] = useState<'idle' | 'uploading' | 'saving'>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const submitLockRef = useRef<boolean>(false);

  const cleanSuggestedLocation = useMemo(
    () => sanitizeInstantLocationLabel(suggestedLocationLabel),
    [suggestedLocationLabel]
  );

  // Reset scope to active Radar scope whenever sheet opens fresh without a draft image
  useEffect(() => {
    if (open && !selectedFile) {
      setScope(defaultScope);
      setErrorMessage(null);
    }
  }, [open, defaultScope, selectedFile]);

  // Revoke object URL whenever preview changes or component unmounts
  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  // Escape key closes sheet when not submitting
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && submittingStage === 'idle') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, submittingStage, onClose]);

  if (!open || typeof document === 'undefined') {
    return null;
  }

  const isBusy = submittingStage !== 'idle';
  const hasRawCoordsWarning =
    locationLabel.trim().length > 0 && containsRawCoordinates(locationLabel);

  const clearDraft = () => {
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
    }
    setSelectedFile(null);
    setPreviewUrl(null);
    setIsLiveCapture(false);
    setCaption('');
    setLocationLabel('');
    setErrorMessage(null);
    setSubmittingStage('idle');
    if (cameraInputRef.current) cameraInputRef.current.value = '';
    if (galleryInputRef.current) galleryInputRef.current.value = '';
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>, live: boolean) => {
    const file = e.target.files?.[0] ?? null;
    e.target.value = '';
    if (!file) return;

    const validation = validateRadarInstantImageFile(file);
    if (!validation.valid) {
      setErrorMessage(validation.error ?? 'Geçersiz görsel dosyası.');
      return;
    }

    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
    }
    const nextUrl = URL.createObjectURL(file);
    setSelectedFile(file);
    setPreviewUrl(nextUrl);
    setIsLiveCapture(live);
    setErrorMessage(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current || isBusy) return;

    if (!selectedFile) {
      setErrorMessage('Paylaşmak için önce bir fotoğraf çek veya galeriden seç.');
      return;
    }

    if (hasRawCoordsWarning) {
      setErrorMessage('Konum etiketine açık koordinat yerine semt veya mekan adı yazmalısın.');
      return;
    }

    submitLockRef.current = true;
    setErrorMessage(null);
    setSubmittingStage('uploading');

    try {
      const outcome = await onPublish({
        file: selectedFile,
        caption: caption.trim() || undefined,
        scope,
        locationLabel: locationLabel.trim() || undefined,
        isLiveCapture,
        onStageChange: (stage) => setSubmittingStage(stage),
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

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Anlık Paylaş"
      data-testid="create-radar-instant-sheet"
      className="fixed inset-0 z-[95] bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4"
      onClick={() => {
        if (!isBusy) onClose();
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md max-h-[92dvh] rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#0F1115] border-t sm:border border-slate-200 dark:border-white/12 text-slate-900 dark:text-slate-100 flex flex-col overflow-hidden shadow-2xl"
      >
        {/* Mobile grab handle */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
          <span className="w-10 h-1 rounded-full bg-slate-300 dark:bg-white/20" aria-hidden="true" />
        </div>

        {/* Sheet Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-white/10 shrink-0">
          <div>
            <h2 className="text-base font-bold tracking-tight">Anlık Paylaş</h2>
            <p className="text-[11.5px] text-slate-500 dark:text-slate-400 mt-0.5">
              Bulunduğun andan kısa bir kare paylaş
            </p>
          </div>
          <button
            type="button"
            disabled={isBusy}
            aria-label="Kapat"
            data-testid="create-instant-close-btn"
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] rounded-full hover:bg-slate-100 dark:hover:bg-white/10 text-slate-600 dark:text-slate-300 flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50"
          >
            <X className="w-5 h-5" strokeWidth={2.2} />
          </button>
        </div>

        {/* Hidden Safe File Inputs (iOS Safari PWA & Android Chrome compatible) */}
        <input
          ref={cameraInputRef}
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

        {/* Scrollable Body */}
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="flex-1 min-h-0 overflow-y-auto px-4 py-4 space-y-4 pb-[calc(env(safe-area-inset-bottom)+18px)]"
        >
          {/* Media Picker / Live Preview */}
          {previewUrl ? (
            <div className="relative w-full aspect-[4/3] max-h-[260px] rounded-2xl overflow-hidden bg-slate-900 border border-slate-200 dark:border-white/10">
              <img
                src={previewUrl}
                alt="Seçilen anlık önizlemesi"
                data-testid="create-instant-preview"
                className="w-full h-full object-cover"
              />
              <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5">
                <span
                  data-testid="create-instant-capture-badge"
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                    isLiveCapture
                      ? 'bg-[#10B981] text-[#052319]'
                      : 'bg-black/70 text-white border border-white/15'
                  }`}
                >
                  {isLiveCapture ? (
                    <>
                      <Camera className="w-3 h-3" strokeWidth={2.4} />
                      <span>Canlı Çekim</span>
                    </>
                  ) : (
                    <>
                      <ImageIcon className="w-3 h-3" strokeWidth={2.2} />
                      <span>Galeri</span>
                    </>
                  )}
                </span>
              </div>

              <div className="absolute bottom-2.5 right-2.5 flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => cameraInputRef.current?.click()}
                  className="min-h-[36px] px-3 rounded-xl bg-black/75 hover:bg-black/90 border border-white/15 text-[11.5px] font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5 text-[#10B981]" />
                  <span>Yeniden Çek</span>
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => galleryInputRef.current?.click()}
                  className="min-h-[36px] px-3 rounded-xl bg-black/75 hover:bg-black/90 border border-white/15 text-[11.5px] font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Galeri</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={isBusy}
                data-testid="create-instant-live-btn"
                onClick={() => cameraInputRef.current?.click()}
                className="min-h-[112px] p-3.5 rounded-2xl bg-emerald-50/70 dark:bg-[#10B981]/10 border border-emerald-200 dark:border-[#10B981]/35 hover:border-[#10B981] flex flex-col items-center justify-center gap-2 text-center transition-colors cursor-pointer"
              >
                <span className="w-10 h-10 rounded-xl bg-[#10B981] text-[#052319] flex items-center justify-center">
                  <Camera className="w-5 h-5" strokeWidth={2.3} />
                </span>
                <div>
                  <p className="text-xs font-bold text-slate-900 dark:text-white">Canlı Çek</p>
                  <p className="text-[10.5px] text-slate-500 dark:text-slate-400 mt-0.5">
                    Canlı rozeti ile paylaş
                  </p>
                </div>
              </button>

              <button
                type="button"
                disabled={isBusy}
                data-testid="create-instant-gallery-btn"
                onClick={() => galleryInputRef.current?.click()}
                className="min-h-[112px] p-3.5 rounded-2xl bg-slate-50 dark:bg-[#161922] border border-slate-200 dark:border-white/10 hover:border-slate-400 dark:hover:border-white/25 flex flex-col items-center justify-center gap-2 text-center transition-colors cursor-pointer"
              >
                <span className="w-10 h-10 rounded-xl bg-slate-200 dark:bg-white/10 text-slate-700 dark:text-slate-100 flex items-center justify-center">
                  <ImageIcon className="w-5 h-5" strokeWidth={2.2} />
                </span>
                <div>
                  <p className="text-xs font-bold text-slate-900 dark:text-white">Galeriden Seç</p>
                  <p className="text-[10.5px] text-slate-500 dark:text-slate-400 mt-0.5">
                    Telefonundan yükle
                  </p>
                </div>
              </button>
            </div>
          )}

          {/* Caption Input (120-char counter) */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label
                htmlFor="instant-caption-input"
                className="text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                Açıklama
              </label>
              <span
                data-testid="create-instant-caption-counter"
                className="text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums"
              >
                {caption.length}/{MAX_INSTANT_CAPTION_LENGTH}
              </span>
            </div>
            <textarea
              id="instant-caption-input"
              rows={2}
              value={caption}
              maxLength={MAX_INSTANT_CAPTION_LENGTH}
              disabled={isBusy}
              onChange={(e) => setCaption(e.target.value.slice(0, MAX_INSTANT_CAPTION_LENGTH))}
              placeholder="Şu an ne yapıyorsun? (isteğe bağlı)"
              data-testid="create-instant-caption-input"
              className="w-full rounded-2xl px-3.5 py-2.5 bg-slate-50 dark:bg-[#161922] border border-slate-200 dark:border-white/12 focus:border-[#10B981] text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 resize-none focus:outline-none"
            />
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

          {/* Optional Safe Location Label (80-char max) */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label
                htmlFor="instant-location-input"
                className="text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                Konum Etiketi <span className="font-normal text-slate-400">(isteğe bağlı)</span>
              </label>
              <span
                data-testid="create-instant-location-counter"
                className="text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums"
              >
                {locationLabel.length}/{MAX_INSTANT_LOCATION_LABEL_LENGTH}
              </span>
            </div>
            <div className="relative">
              <MapPin
                className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                strokeWidth={2.1}
                aria-hidden="true"
              />
              <input
                id="instant-location-input"
                type="text"
                value={locationLabel}
                maxLength={MAX_INSTANT_LOCATION_LABEL_LENGTH}
                disabled={isBusy}
                onChange={(e) =>
                  setLocationLabel(e.target.value.slice(0, MAX_INSTANT_LOCATION_LABEL_LENGTH))
                }
                placeholder="Örn: Moda Sahil, Kadıköy"
                data-testid="create-instant-location-input"
                className="w-full min-h-[44px] pl-10 pr-3.5 rounded-2xl bg-slate-50 dark:bg-[#161922] border border-slate-200 dark:border-white/12 focus:border-[#10B981] text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none"
              />
            </div>

            {cleanSuggestedLocation && locationLabel.trim() !== cleanSuggestedLocation && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => setLocationLabel(cleanSuggestedLocation)}
                className="mt-1.5 text-[11px] font-semibold text-[#10B981] hover:underline inline-flex items-center gap-1 cursor-pointer"
              >
                <MapPin className="w-3 h-3" strokeWidth={2.2} aria-hidden="true" />
                <span>Mevcut semti kullan: {cleanSuggestedLocation}</span>
              </button>
            )}

            {hasRawCoordsWarning && (
              <p className="mt-1.5 text-[11.5px] font-medium text-[#FF5A5F]">
                Gizliliğin için açık koordinat yerine semt veya mekan adı yazmalısın.
              </p>
            )}
          </div>

          {/* 5/24h Quota Hint */}
          <div className="flex items-center gap-2 text-[11.5px] text-slate-500 dark:text-slate-400">
            <Clock className="w-3.5 h-3.5 text-[#10B981] shrink-0" strokeWidth={2.2} aria-hidden="true" />
            <span>
              24 saatte en fazla {INSTANT_DAILY_QUOTA_LIMIT} anlık paylaşabilirsin · Konum verisi
              görselden otomatik temizlenir.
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

          {/* Primary Submit CTA */}
          <button
            type="submit"
            disabled={isBusy || !selectedFile || hasRawCoordsWarning}
            data-testid="create-instant-submit-btn"
            className="w-full min-h-[48px] rounded-2xl bg-[#FF5A5F] hover:bg-[#ff6d72] active:scale-[0.99] disabled:opacity-55 disabled:cursor-not-allowed text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-all cursor-pointer"
          >
            {isBusy ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" strokeWidth={2.4} />
                <span>
                  {submittingStage === 'uploading' ? 'Fotoğraf hazırlanıyor...' : 'Paylaşılıyor...'}
                </span>
              </>
            ) : (
              <>
                <Send className="w-4 h-4" strokeWidth={2.3} />
                <span>Anlığı Paylaş</span>
              </>
            )}
          </button>
        </form>
      </div>
    </div>,
    document.body
  );
}
