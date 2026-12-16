import {
  findPresetAvatar,
  getDefaultAvatarForGender,
  type AbstractAvatarOption,
} from '../services/complianceService';
import type { Gender } from '../types/radar';

export type AvatarPhotoInput =
  | string
  | { src?: string | null }
  | null
  | undefined;

export interface ResolveUserAvatarVisualParams {
  src?: string | null;
  photos?: readonly AvatarPhotoInput[] | null;
  avatarId?: string | null;
  gender?: Gender | string | null;
  fallbackSrc?: string | null;
  imgError?: boolean;
  /** Optional URL resolver (e.g. resolveAvatarUrl for Supabase Storage paths). */
  resolveUrl?: (raw: string | null | undefined) => string | null;
}

export interface ResolvedUserAvatarVisual {
  kind: 'photo' | 'preset';
  src: string;
  presetAvatar: AbstractAvatarOption | null;
  fallbackAvatar: AbstractAvatarOption;
  normalizedGender: Gender;
}

const SAFE_LOCAL_IMAGE_DATA_URI_RE = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i;

export function normalizeAvatarGender(gender?: Gender | string | null): Gender {
  if (typeof gender !== 'string') return 'prefer_not_to_say';
  const normalized = gender.trim().toLocaleLowerCase('tr-TR');
  if (normalized === 'male' || normalized === 'erkek' || normalized === 'm') {
    return 'male';
  }
  if (
    normalized === 'female' ||
    normalized === 'kadın' ||
    normalized === 'kadin' ||
    normalized === 'f'
  ) {
    return 'female';
  }
  return 'prefer_not_to_say';
}

export function resolveDefaultAvatarOption(params: {
  avatarId?: string | null;
  gender?: Gender | string | null;
  fallbackSrc?: string | null;
}): AbstractAvatarOption {
  const byId = findPresetAvatar(params.avatarId);
  if (byId) return byId;

  const byFallback = findPresetAvatar(params.fallbackSrc);
  if (byFallback) return byFallback;

  return getDefaultAvatarForGender(normalizeAvatarGender(params.gender));
}

export function extractFirstPhotoSrc(
  photos?: readonly AvatarPhotoInput[] | null
): string | null {
  if (!Array.isArray(photos)) return null;
  for (const item of photos) {
    const raw = typeof item === 'string' ? item : item?.src;
    if (typeof raw === 'string' && raw.trim().length > 0) {
      return raw.trim();
    }
  }
  return null;
}

function isDirectRenderablePhotoUrl(
  raw: string,
  resolveUrl?: (value: string | null | undefined) => string | null
): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (SAFE_LOCAL_IMAGE_DATA_URI_RE.test(trimmed)) {
    return trimmed;
  }

  if (resolveUrl) {
    const resolved = resolveUrl(trimmed);
    if (resolved && !findPresetAvatar(resolved)) {
      return resolved;
    }
    return null;
  }

  const lower = trimmed.toLowerCase();
  if (lower.startsWith('https://') || lower.startsWith('http://')) {
    return trimmed;
  }
  return null;
}

/**
 * Pure, bulletproof avatar visual resolver shared across all screens.
 * - Never returns an empty string, broken relative path, or invalid blob/data string.
 * - Automatically falls back to the user's selected preset `avatarId` or gender-matched
 *   built-in SVG silhouette whenever no valid photo exists or `imgError` is true.
 */
export function resolveUserAvatarVisual(
  params: ResolveUserAvatarVisualParams
): ResolvedUserAvatarVisual {
  const normalizedGender = normalizeAvatarGender(params.gender);
  const explicitPreset = findPresetAvatar(params.avatarId);
  const srcPreset = findPresetAvatar(params.src);
  const firstPhotoRaw = extractFirstPhotoSrc(params.photos);
  const photoPreset = findPresetAvatar(firstPhotoRaw);

  const fallbackAvatar =
    explicitPreset ??
    srcPreset ??
    photoPreset ??
    findPresetAvatar(params.fallbackSrc) ??
    getDefaultAvatarForGender(normalizedGender);

  // Explicit preset avatarId takes priority when no override photo src is supplied,
  // or when src itself is a preset token/URI.
  if (srcPreset) {
    return {
      kind: 'preset',
      src: srcPreset.src,
      presetAvatar: srcPreset,
      fallbackAvatar,
      normalizedGender,
    };
  }

  if (!params.imgError) {
    const candidates = [params.src, firstPhotoRaw].filter(
      (v): v is string => typeof v === 'string' && v.trim().length > 0
    );

    for (const candidate of candidates) {
      if (findPresetAvatar(candidate)) continue;
      const validPhotoUrl = isDirectRenderablePhotoUrl(candidate, params.resolveUrl);
      if (validPhotoUrl) {
        return {
          kind: 'photo',
          src: validPhotoUrl,
          presetAvatar: null,
          fallbackAvatar,
          normalizedGender,
        };
      }
    }
  }

  return {
    kind: 'preset',
    src: fallbackAvatar.src,
    presetAvatar: fallbackAvatar,
    fallbackAvatar,
    normalizedGender,
  };
}

export type PhotoUploaderSlot<TPhoto> =
  | {
      slotIndex: number;
      kind: 'avatar';
      avatar: AbstractAvatarOption;
      isPrimary: true;
      badgeLabel: 'Ana Görsel';
    }
  | {
      slotIndex: number;
      kind: 'photo';
      photo: TPhoto;
      photoIndex: number;
      isPrimary: boolean;
      badgeLabel: 'Ana Görsel' | null;
    }
  | {
      slotIndex: number;
      kind: 'empty';
      isPrimary: boolean;
      emptyLabel: string;
    };

/**
 * Pure slot layout mapper for Edit Profile's 3-slot photo grid.
 * - When a preset/default avatar is active (`presetAvatarActive && selectedAvatar`),
 *   Slot 1 (index 0) displays that selected avatar with the "Ana Görsel" badge,
 *   while real uploaded photos occupy Slots 2 & 3 with "Ana yap" controls.
 * - When a real photo is active (`!presetAvatarActive`), Slot 1 displays `photos[0]`
 *   with the "Ana Görsel" badge and Slots 2 & 3 display `photos[1]` and `photos[2]`.
 */
export function buildPhotoUploaderSlots<TPhoto>(params: {
  photos: readonly TPhoto[];
  presetAvatarActive: boolean;
  selectedAvatar?: AbstractAvatarOption | null;
  maxPhotos?: number;
}): PhotoUploaderSlot<TPhoto>[] {
  const maxPhotos = params.maxPhotos ?? 3;
  const showAvatarInSlot1 = Boolean(params.presetAvatarActive && params.selectedAvatar);

  if (showAvatarInSlot1 && params.selectedAvatar) {
    const slots: PhotoUploaderSlot<TPhoto>[] = [
      {
        slotIndex: 0,
        kind: 'avatar',
        avatar: params.selectedAvatar,
        isPrimary: true,
        badgeLabel: 'Ana Görsel',
      },
    ];

    for (let slotIndex = 1; slotIndex < maxPhotos; slotIndex++) {
      const photoIndex = slotIndex - 1;
      const photo = params.photos[photoIndex];
      if (photo !== undefined) {
        slots.push({
          slotIndex,
          kind: 'photo',
          photo,
          photoIndex,
          isPrimary: false,
          badgeLabel: null,
        });
      } else {
        slots.push({
          slotIndex,
          kind: 'empty',
          isPrimary: false,
          emptyLabel: `Foto ${slotIndex + 1}`,
        });
      }
    }

    return slots;
  }

  return Array.from({ length: maxPhotos }, (_, slotIndex): PhotoUploaderSlot<TPhoto> => {
    const photo = params.photos[slotIndex];
    const isPrimary = slotIndex === 0;
    if (photo !== undefined) {
      return {
        slotIndex,
        kind: 'photo',
        photo,
        photoIndex: slotIndex,
        isPrimary,
        badgeLabel: isPrimary ? 'Ana Görsel' : null,
      };
    }
    return {
      slotIndex,
      kind: 'empty',
      isPrimary,
      emptyLabel: isPrimary ? 'Ana Foto' : `Foto ${slotIndex + 1}`,
    };
  });
}
