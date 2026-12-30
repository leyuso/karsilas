import { type ChangeEvent, useState } from 'react';
import { Camera, Crop, Loader2, Plus, Star, X } from 'lucide-react';
import { validateProfilePhotoFile } from '../services/betaSupabaseService';
import { resolveAvatarUrl } from '../services/avatarUrlService';
import type { AbstractAvatarOption } from '../services/complianceService';
import type { Gender } from '../types/radar';
import {
  INVALID_PHOTO_ERROR,
  validatePhotoMagicBytesAndSafety,
} from '../utils/contentSafety';
import { buildPhotoUploaderSlots } from '../utils/userAvatarLogic';
import { type CroppedPhotoResult, PhotoCropperModal } from './PhotoCropperModal';
import { UserAvatar } from './UserAvatar';

export interface ManagedPhotoItem {
  id: string;
  src: string;
  blob?: Blob;
  /** Preserves the uncropped original file in-memory so "Kırp / Ayarla" can re-frame cleanly before upload. */
  originalSource?: File | Blob;
  alt?: string;
}

export interface PhotoChangeOptions {
  /** True when the user uploads into Slot 1 or taps "Ana yap" to make a real photo primary. */
  activatePrimaryPhoto?: boolean;
}

export const MAX_PROFILE_PHOTOS = 3;

interface PendingPhotoCrop {
  slotIndex: number;
  mode: 'replace-avatar-slot1' | 'replace-photo' | 'empty-slot' | 're-crop';
  targetPhotoIndex?: number;
  source: File | Blob | string;
  originalSource?: File | Blob;
}

const TOUCH_GUARD_CLASS =
  'select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent]';

interface ProfilePhotoUploaderProps {
  photos: ManagedPhotoItem[];
  onChange: (nextPhotos: ManagedPhotoItem[], options?: PhotoChangeOptions) => void;
  /** Optional async uploader (e.g. Supabase Storage in Edit Profile). If omitted, keeps compressed dataUrl + blob locally until form submit. */
  onUploadFile?: (file: File) => Promise<{ ok: boolean; publicUrl?: string; error?: string }>;
  /** When true and `selectedAvatar` is provided, Slot 1 renders the active SVG avatar with an "Ana Görsel" badge. */
  presetAvatarActive?: boolean;
  /** Built-in SVG avatar currently active in Slot 1 when `presetAvatarActive` is true. */
  selectedAvatar?: AbstractAvatarOption | null;
  /** Fallback gender used if an uploaded photo fails to load (`onError`). */
  fallbackGender?: Gender | null;
  compact?: boolean;
  size?: 'default' | 'compact' | 'large';
  label?: string;
  helperText?: string;
}

export function ProfilePhotoUploader({
  photos,
  onChange,
  onUploadFile,
  presetAvatarActive = false,
  selectedAvatar = null,
  fallbackGender = null,
  compact = false,
  size,
  label = 'Profil Fotoğrafları',
  helperText = 'En fazla 3 fotoğraf ekleyebilirsin. İlk fotoğraf profil kapağın olur.',
}: ProfilePhotoUploaderProps) {
  const [busySlot, setBusySlot] = useState<number | null>(null);
  const [cropSubmitting, setCropSubmitting] = useState(false);
  const [pendingCrop, setPendingCrop] = useState<PendingPhotoCrop | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [brokenPhotoKeys, setBrokenPhotoKeys] = useState<Record<string, boolean>>({});
  const [loadedPhotoKeys, setLoadedPhotoKeys] = useState<Record<string, boolean>>({});

  const showAvatarInSlot1 = Boolean(presetAvatarActive && selectedAvatar);
  const isLocked = busySlot !== null || cropSubmitting;

  const handleFileSelected = async (
    slotIndex: number,
    e: ChangeEvent<HTMLInputElement>,
    mode: 'replace-avatar-slot1' | 'replace-photo' | 'empty-slot',
    targetPhotoIndex?: number
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const validation = validateProfilePhotoFile(file);
    if (!validation.valid) {
      setError(validation.error ?? INVALID_PHOTO_ERROR);
      return;
    }

    setError(null);
    setBusySlot(slotIndex);

    try {
      const safety = await validatePhotoMagicBytesAndSafety(file);
      if (!safety.ok || !safety.sanitizedFile) {
        setError(safety.error ?? INVALID_PHOTO_ERROR);
        return;
      }

      setPendingCrop({
        slotIndex,
        mode,
        targetPhotoIndex,
        source: safety.sanitizedFile,
        originalSource: safety.sanitizedFile,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : INVALID_PHOTO_ERROR);
    } finally {
      setBusySlot(null);
    }
  };

  const handleOpenRecrop = (
    slotIndex: number,
    photoIndex: number,
    photo: ManagedPhotoItem,
    resolvedSrc: string
  ) => {
    if (isLocked) return;
    const cropSource = photo.originalSource ?? photo.blob ?? resolvedSrc;
    if (!cropSource) return;
    setError(null);
    setPendingCrop({
      slotIndex,
      mode: 're-crop',
      targetPhotoIndex: photoIndex,
      source: cropSource,
      originalSource: photo.originalSource ?? photo.blob,
    });
  };

  const handleConfirmCrop = async (cropped: CroppedPhotoResult) => {
    if (!pendingCrop || cropSubmitting) return;

    const { slotIndex, mode, targetPhotoIndex, originalSource } = pendingCrop;
    setError(null);
    setCropSubmitting(true);
    setBusySlot(slotIndex);

    try {
      let newItem: ManagedPhotoItem;

      if (onUploadFile) {
        const res = await onUploadFile(cropped.file);
        if (!res.ok || !res.publicUrl) {
          setError(res.error ?? 'Fotoğraf yüklenemedi.');
          setPendingCrop(null);
          return;
        }
        newItem = {
          id: `photo_${Date.now()}_${slotIndex}`,
          src: res.publicUrl,
          originalSource,
          alt: `Profil fotoğrafı ${slotIndex + 1}`,
        };
      } else {
        newItem = {
          id: `photo_${Date.now()}_${slotIndex}`,
          src: cropped.dataUrl,
          blob: cropped.blob,
          originalSource: originalSource ?? cropped.blob,
          alt: `Profil fotoğrafı ${slotIndex + 1}`,
        };
      }

      if (mode === 'replace-avatar-slot1') {
        const next = [newItem, ...photos].slice(0, MAX_PROFILE_PHOTOS);
        onChange(next, { activatePrimaryPhoto: true });
        setPendingCrop(null);
        return;
      }

      if ((mode === 'replace-photo' || mode === 're-crop') && typeof targetPhotoIndex === 'number') {
        const next = [...photos];
        if (targetPhotoIndex >= 0 && targetPhotoIndex < next.length) {
          next[targetPhotoIndex] = newItem;
        } else if (next.length < MAX_PROFILE_PHOTOS) {
          next.push(newItem);
        }
        onChange(next.slice(0, MAX_PROFILE_PHOTOS), {
          activatePrimaryPhoto: targetPhotoIndex === 0 && !showAvatarInSlot1,
        });
        setPendingCrop(null);
        return;
      }

      // mode === 'empty-slot'
      const next = [...photos];
      if (showAvatarInSlot1) {
        if (next.length < MAX_PROFILE_PHOTOS) {
          next.push(newItem);
        }
        onChange(next.slice(0, MAX_PROFILE_PHOTOS), { activatePrimaryPhoto: false });
      } else {
        if (slotIndex < next.length) {
          next[slotIndex] = newItem;
        } else if (next.length < MAX_PROFILE_PHOTOS) {
          next.push(newItem);
        }
        onChange(next.slice(0, MAX_PROFILE_PHOTOS), { activatePrimaryPhoto: true });
      }
      setPendingCrop(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : INVALID_PHOTO_ERROR);
      setPendingCrop(null);
    } finally {
      setCropSubmitting(false);
      setBusySlot(null);
    }
  };

  const handleRemove = (photoIndex: number) => {
    if (isLocked) return;
    setError(null);
    onChange(
      photos.filter((_, i) => i !== photoIndex),
      { activatePrimaryPhoto: false }
    );
  };

  const handleMakePrimary = (photoIndex: number) => {
    if (isLocked) return;
    if (photoIndex < 0 || photoIndex >= photos.length) return;
    if (photoIndex === 0 && !presetAvatarActive) return;
    const picked = photos[photoIndex];
    const rest = photos.filter((_, i) => i !== photoIndex);
    onChange([picked, ...rest], { activatePrimaryPhoto: true });
  };

  const slots = buildPhotoUploaderSlots({
    photos,
    presetAvatarActive,
    selectedAvatar,
    maxPhotos: MAX_PROFILE_PHOTOS,
  });

  const resolvedSize = size ?? (compact ? 'compact' : 'default');
  const aspectClass =
    resolvedSize === 'large'
      ? 'aspect-[3/4]'
      : resolvedSize === 'compact'
        ? 'aspect-square'
        : 'aspect-[4/5]';

  return (
    <div data-testid="profile-photo-uploader" className={resolvedSize === 'default' ? 'space-y-2' : 'space-y-1.5'}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-700 dark:text-[#CBD5E1] flex items-center gap-1.5">
          <Camera className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2} />
          <span>{label}</span>
        </span>
        <span
          data-testid="photo-upload-count"
          className="text-[11px] font-semibold text-slate-500 dark:text-[#94A3B8] tabular-nums"
        >
          {photos.length}/{MAX_PROFILE_PHOTOS}
        </span>
      </div>

      <div className={`grid grid-cols-3 ${resolvedSize === 'default' ? 'gap-2.5' : 'gap-2'}`}>
        {slots.map((slot) => {
          const idx = slot.slotIndex;
          const isBusy = busySlot === idx;

          if (slot.kind === 'avatar') {
            return (
              <div
                key={`avatar_slot_${slot.avatar.id}`}
                data-testid={`photo-slot-${idx}`}
                data-slot-kind="avatar"
                className={`relative rounded-2xl overflow-hidden bg-slate-100 dark:bg-[#0B1020] border border-cyan-500 dark:border-[#00E5FF]/60 shadow-none ${aspectClass}`}
              >
                <UserAvatar
                  avatarId={slot.avatar.id}
                  gender={fallbackGender}
                  alt={slot.avatar.label}
                  data-testid={`photo-slot-avatar-img-${idx}`}
                  className="w-full h-full object-cover"
                />

                {isBusy && (
                  <div className="absolute inset-0 bg-[#070913]/65 flex items-center justify-center">
                    <Loader2 className="w-5 h-5 animate-spin text-[#00E5FF]" />
                  </div>
                )}

                <span
                  data-testid={`photo-primary-badge-${idx}`}
                  className="absolute left-1.5 bottom-1.5 px-1.5 py-0.5 rounded-md bg-[#070913]/85 border border-[#00E5FF]/45 text-[9.5px] font-bold text-[#00E5FF] inline-flex items-center gap-0.5"
                >
                  <Star className="w-2.5 h-2.5 fill-[#00E5FF]" />
                  <span>{slot.badgeLabel}</span>
                </span>

                <label
                  data-testid={`photo-slot-avatar-upload-${idx}`}
                  aria-label="Ana fotoğraf yükle"
                  title="Fotoğraf yükle"
                  className={`absolute right-1.5 top-1.5 w-7 h-7 rounded-full bg-[#070913]/85 hover:bg-[#101426] border border-white/25 text-white flex items-center justify-center transition-colors cursor-pointer focus-within:ring-2 focus-within:ring-[#00E5FF] ${TOUCH_GUARD_CLASS}`}
                >
                  <Camera className="w-3.5 h-3.5 text-[#00E5FF]" strokeWidth={2.2} />
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    disabled={isLocked}
                    aria-label="Ana fotoğraf yükle"
                    data-testid={`photo-input-${idx}`}
                    onChange={(e) => void handleFileSelected(idx, e, 'replace-avatar-slot1')}
                    className="sr-only"
                  />
                </label>
              </div>
            );
          }

          if (slot.kind === 'photo') {
            const { photo, photoIndex, isPrimary, badgeLabel } = slot;
            const resolvedSrc = photo.blob
              ? photo.src
              : (resolveAvatarUrl(photo.src) ?? photo.src);
            const photoKey = `${photo.id}:${resolvedSrc}`;
            const isBroken = !resolvedSrc || Boolean(brokenPhotoKeys[photoKey]);

            return (
              <div
                key={photo.id}
                data-testid={`photo-slot-${idx}`}
                data-slot-kind="photo"
                className={`relative rounded-2xl overflow-hidden bg-slate-100 dark:bg-[#0B1020] border shadow-none ${
                  isPrimary
                    ? 'border-cyan-500 dark:border-[#00E5FF]/60'
                    : 'border-slate-200 dark:border-white/12'
                } ${aspectClass}`}
              >
                {isBroken ? (
                  <label
                    data-testid={`photo-slot-broken-${idx}`}
                    className={`relative w-full h-full flex flex-col items-center justify-center cursor-pointer ${TOUCH_GUARD_CLASS}`}
                  >
                    <UserAvatar
                      gender={fallbackGender}
                      alt={photo.alt ?? `Profil fotoğrafı ${idx + 1}`}
                      className="absolute inset-0 w-full h-full object-cover opacity-30"
                    />
                    <div className="relative z-10 flex flex-col items-center justify-center gap-1 px-2 text-center">
                      <div className="w-7 h-7 rounded-full bg-[#070913]/80 border border-white/20 flex items-center justify-center">
                        <Camera className="w-3.5 h-3.5 text-[#00E5FF]" strokeWidth={2.2} />
                      </div>
                      <span className="text-[9.5px] font-semibold text-white bg-[#070913]/75 px-1.5 py-0.5 rounded-md leading-tight">
                        Görsel yüklenemedi
                      </span>
                    </div>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      disabled={isLocked}
                      aria-label={`Profil fotoğrafı ${idx + 1} değiştir`}
                      data-testid={`photo-replace-input-${idx}`}
                      onChange={(e) =>
                        void handleFileSelected(idx, e, 'replace-photo', photoIndex)
                      }
                      className="sr-only"
                    />
                  </label>
                ) : (
                  <>
                    {!loadedPhotoKeys[photoKey] && (
                      <div
                        aria-hidden="true"
                        data-testid={`photo-slot-skeleton-${idx}`}
                        className="absolute inset-0 bg-slate-200/80 dark:bg-white/[0.07] animate-pulse"
                      />
                    )}
                    <img
                      src={resolvedSrc}
                      alt={photo.alt ?? `Profil fotoğrafı ${idx + 1}`}
                      width={320}
                      height={320}
                      loading="eager"
                      decoding="async"
                      onLoad={() => {
                        setLoadedPhotoKeys((prev) =>
                          prev[photoKey] ? prev : { ...prev, [photoKey]: true }
                        );
                      }}
                      onError={() => {
                        setBrokenPhotoKeys((prev) =>
                          prev[photoKey] ? prev : { ...prev, [photoKey]: true }
                        );
                      }}
                      className={`w-full h-full object-cover transition-opacity duration-200 ${
                        loadedPhotoKeys[photoKey] ? 'opacity-100' : 'opacity-0'
                      }`}
                    />
                  </>
                )}

                {isBusy && (
                  <div className="absolute inset-0 z-20 bg-[#070913]/65 flex items-center justify-center">
                    <Loader2 className="w-5 h-5 animate-spin text-[#00E5FF]" />
                  </div>
                )}

                {!isBroken && (
                  <button
                    type="button"
                    data-testid={`photo-adjust-${idx}`}
                    disabled={isLocked}
                    onClick={() => handleOpenRecrop(idx, photoIndex, photo, resolvedSrc)}
                    aria-label={`Fotoğraf ${idx + 1} kırp ve ayarla`}
                    title="Kırp / Ayarla"
                    className={`absolute left-1.5 top-1.5 z-10 w-6 h-6 rounded-full bg-[#070913]/85 hover:bg-[#101426] border border-white/20 text-[#00E5FF] flex items-center justify-center transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00E5FF] ${TOUCH_GUARD_CLASS}`}
                  >
                    <Crop className="w-3.5 h-3.5" strokeWidth={2.3} />
                  </button>
                )}

                {isPrimary && badgeLabel ? (
                  <span
                    data-testid={`photo-primary-badge-${idx}`}
                    className="absolute left-1.5 bottom-1.5 z-10 px-1.5 py-0.5 rounded-md bg-[#070913]/85 border border-[#00E5FF]/45 text-[9.5px] font-bold text-[#00E5FF] inline-flex items-center gap-0.5"
                  >
                    <Star className="w-2.5 h-2.5 fill-[#00E5FF]" />
                    <span>{badgeLabel}</span>
                  </span>
                ) : (
                  <button
                    type="button"
                    data-testid={`photo-make-primary-${idx}`}
                    disabled={isLocked}
                    onClick={() => handleMakePrimary(photoIndex)}
                    aria-label={`Fotoğraf ${idx + 1} ana fotoğraf yap`}
                    className={`absolute left-1.5 bottom-1.5 z-10 px-1.5 py-0.5 rounded-md bg-[#070913]/80 hover:bg-[#101426] border border-white/15 text-[9.5px] font-semibold text-[#CBD5E1] hover:text-white transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00E5FF] ${TOUCH_GUARD_CLASS}`}
                  >
                    Ana yap
                  </button>
                )}

                <button
                  type="button"
                  data-testid={`photo-remove-${idx}`}
                  disabled={isLocked}
                  onClick={() => handleRemove(photoIndex)}
                  aria-label={`Fotoğraf ${idx + 1} kaldır`}
                  className={`absolute right-1.5 top-1.5 z-10 w-6 h-6 rounded-full bg-[#070913]/85 hover:bg-[#EF4444] border border-white/20 text-white flex items-center justify-center transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00E5FF] ${TOUCH_GUARD_CLASS}`}
                >
                  <X className="w-3.5 h-3.5" strokeWidth={2.4} />
                </button>
              </div>
            );
          }

          return (
            <label
              key={`empty_${idx}`}
              data-testid={`photo-slot-empty-${idx}`}
              className={`relative rounded-2xl border border-dashed border-slate-300 hover:border-cyan-500 bg-slate-50 hover:bg-slate-100 text-slate-500 hover:text-slate-900 dark:border-white/18 dark:hover:border-[#00E5FF]/60 dark:bg-[#070913]/70 dark:hover:bg-[#0D1326] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC] flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer focus-within:ring-2 focus-within:ring-[#00E5FF] ${aspectClass} ${TOUCH_GUARD_CLASS}`}
            >
              {isBusy ? (
                <Loader2 className="w-5 h-5 animate-spin text-cyan-600 dark:text-[#00E5FF]" />
              ) : (
                <>
                  <div className="w-7 h-7 rounded-full bg-white dark:bg-white/[0.06] border border-slate-200 dark:border-white/12 flex items-center justify-center">
                    <Plus className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2.3} />
                  </div>
                  <span className="text-[10.5px] font-medium">{slot.emptyLabel}</span>
                </>
              )}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                disabled={isLocked}
                aria-label={`Profil fotoğrafı ${idx + 1} yükle`}
                data-testid={`photo-input-${idx}`}
                onChange={(e) => void handleFileSelected(idx, e, 'empty-slot')}
                className="sr-only"
              />
            </label>
          );
        })}
      </div>

      {helperText && (
        <p className="text-[11px] text-slate-500 dark:text-[#94A3B8] leading-snug">{helperText}</p>
      )}

      {error && (
        <p role="alert" className="text-[11px] font-medium text-red-600 dark:text-[#FCA5A5]">
          {error}
        </p>
      )}

      <PhotoCropperModal
        open={Boolean(pendingCrop)}
        source={pendingCrop?.source ?? null}
        frameVariant="card"
        title={
          pendingCrop?.mode === 're-crop'
            ? 'Fotoğrafı Yeniden Ayarla'
            : 'Fotoğrafı Kırp ve Ayarla'
        }
        submitting={cropSubmitting}
        onCancel={() => {
          if (!cropSubmitting) {
            setPendingCrop(null);
          }
        }}
        onConfirm={handleConfirmCrop}
      />
    </div>
  );
}
