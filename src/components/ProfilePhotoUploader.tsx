import { type ChangeEvent, useState } from 'react';
import { Camera, Loader2, Plus, Star, X } from 'lucide-react';
import {
  compressImageFileToJpeg,
  validateProfilePhotoFile,
} from '../services/betaSupabaseService';
import { resolveAvatarUrl } from '../services/avatarUrlService';
import {
  INVALID_PHOTO_ERROR,
  validatePhotoMagicBytesAndSafety,
} from '../utils/contentSafety';

export interface ManagedPhotoItem {
  id: string;
  src: string;
  blob?: Blob;
  alt?: string;
}

export const MAX_PROFILE_PHOTOS = 3;

interface ProfilePhotoUploaderProps {
  photos: ManagedPhotoItem[];
  onChange: (nextPhotos: ManagedPhotoItem[]) => void;
  /** Optional async uploader (e.g. Supabase Storage in Edit Profile). If omitted, keeps compressed dataUrl + blob locally until form submit. */
  onUploadFile?: (file: File) => Promise<{ ok: boolean; publicUrl?: string; error?: string }>;
  /** When true, user currently uses a preset avatar; slot 0 shows "Ana yap" so tapping switches back to the photo. */
  presetAvatarActive?: boolean;
  compact?: boolean;
  label?: string;
  helperText?: string;
}

export function ProfilePhotoUploader({
  photos,
  onChange,
  onUploadFile,
  presetAvatarActive = false,
  compact = false,
  label = 'Profil Fotoğrafları',
  helperText = 'En fazla 3 fotoğraf ekleyebilirsin. İlk fotoğraf profil kapağın olur.',
}: ProfilePhotoUploaderProps) {
  const [busySlot, setBusySlot] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleFileSelected = async (slotIndex: number, e: ChangeEvent<HTMLInputElement>) => {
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

      const safeFile = safety.sanitizedFile;
      if (onUploadFile) {
        const res = await onUploadFile(safeFile);
        if (!res.ok || !res.publicUrl) {
          setError(res.error ?? 'Fotoğraf yüklenemedi.');
          return;
        }
        const newItem: ManagedPhotoItem = {
          id: `photo_${Date.now()}_${slotIndex}`,
          src: res.publicUrl,
          alt: `Profil fotoğrafı ${slotIndex + 1}`,
        };
        const next = [...photos];
        if (slotIndex < next.length) {
          next[slotIndex] = newItem;
        } else if (next.length < MAX_PROFILE_PHOTOS) {
          next.push(newItem);
        }
        onChange(next.slice(0, MAX_PROFILE_PHOTOS));
      } else {
        const { blob, dataUrl } = await compressImageFileToJpeg(safeFile);
        const newItem: ManagedPhotoItem = {
          id: `photo_${Date.now()}_${slotIndex}`,
          src: dataUrl,
          blob,
          alt: `Profil fotoğrafı ${slotIndex + 1}`,
        };
        const next = [...photos];
        if (slotIndex < next.length) {
          next[slotIndex] = newItem;
        } else if (next.length < MAX_PROFILE_PHOTOS) {
          next.push(newItem);
        }
        onChange(next.slice(0, MAX_PROFILE_PHOTOS));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : INVALID_PHOTO_ERROR);
    } finally {
      setBusySlot(null);
    }
  };

  const handleRemove = (index: number) => {
    setError(null);
    onChange(photos.filter((_, i) => i !== index));
  };

  const handleMakePrimary = (index: number) => {
    if (index < 0 || index >= photos.length) return;
    if (index === 0 && !presetAvatarActive) return;
    const picked = photos[index];
    const rest = photos.filter((_, i) => i !== index);
    onChange([picked, ...rest]);
  };

  const slots = Array.from({ length: MAX_PROFILE_PHOTOS }, (_, idx) => photos[idx] ?? null);

  return (
    <div data-testid="profile-photo-uploader" className="space-y-2">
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

      <div className="grid grid-cols-3 gap-2.5">
        {slots.map((photo, idx) => {
          const isBusy = busySlot === idx;
          const isPrimary = idx === 0 && !presetAvatarActive;

          if (photo) {
            return (
              <div
                key={photo.id}
                data-testid={`photo-slot-${idx}`}
                className={`relative rounded-2xl overflow-hidden bg-slate-100 dark:bg-[#070913] border shadow-none ${
                  isPrimary
                    ? 'border-cyan-500 dark:border-[#00E5FF]/60'
                    : 'border-slate-200 dark:border-white/12'
                } ${compact ? 'aspect-square' : 'aspect-[4/5]'}`}
              >
                <img
                  src={photo.blob ? photo.src : (resolveAvatarUrl(photo.src) ?? photo.src)}
                  alt={photo.alt ?? `Profil fotoğrafı ${idx + 1}`}
                  decoding="async"
                  onError={(e) => {
                    e.currentTarget.style.opacity = '0';
                  }}
                  className="w-full h-full object-cover"
                />

                {isPrimary ? (
                  <span
                    data-testid={`photo-primary-badge-${idx}`}
                    className="absolute left-1.5 bottom-1.5 px-1.5 py-0.5 rounded-md bg-[#070913]/85 border border-[#00E5FF]/45 text-[9.5px] font-bold text-[#00E5FF] inline-flex items-center gap-0.5"
                  >
                    <Star className="w-2.5 h-2.5 fill-[#00E5FF]" />
                    <span>Ana</span>
                  </span>
                ) : (
                  <button
                    type="button"
                    data-testid={`photo-make-primary-${idx}`}
                    onClick={() => handleMakePrimary(idx)}
                    aria-label={`Fotoğraf ${idx + 1} ana fotoğraf yap`}
                    className="absolute left-1.5 bottom-1.5 px-1.5 py-0.5 rounded-md bg-[#070913]/80 hover:bg-[#101426] border border-white/15 text-[9.5px] font-semibold text-[#CBD5E1] hover:text-white transition-colors cursor-pointer"
                  >
                    Ana yap
                  </button>
                )}

                <button
                  type="button"
                  data-testid={`photo-remove-${idx}`}
                  onClick={() => handleRemove(idx)}
                  aria-label={`Fotoğraf ${idx + 1} kaldır`}
                  className="absolute right-1.5 top-1.5 w-6 h-6 rounded-full bg-[#070913]/85 hover:bg-[#EF4444] border border-white/20 text-white flex items-center justify-center transition-colors cursor-pointer"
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
              className={`relative rounded-2xl border border-dashed border-slate-300 hover:border-cyan-500 bg-slate-50 hover:bg-slate-100 text-slate-500 hover:text-slate-900 dark:border-white/18 dark:hover:border-[#00E5FF]/60 dark:bg-[#070913]/70 dark:hover:bg-[#0D1326] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC] flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                compact ? 'aspect-square' : 'aspect-[4/5]'
              }`}
            >
              {isBusy ? (
                <Loader2 className="w-5 h-5 animate-spin text-cyan-600 dark:text-[#00E5FF]" />
              ) : (
                <>
                  <div className="w-7 h-7 rounded-full bg-white dark:bg-white/[0.06] border border-slate-200 dark:border-white/12 flex items-center justify-center">
                    <Plus className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2.3} />
                  </div>
                  <span className="text-[10.5px] font-medium">
                    {isPrimary ? 'Ana Foto' : `Foto ${idx + 1}`}
                  </span>
                </>
              )}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                disabled={busySlot !== null}
                aria-label={`Profil fotoğrafı ${idx + 1} yükle`}
                data-testid={`photo-input-${idx}`}
                onChange={(e) => void handleFileSelected(idx, e)}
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
    </div>
  );
}
