import { normalizeTurkishCityName } from '../constants/turkishCities';
import type { RadarScope } from '../types/radar';
import { sanitizeDisplayUnicode } from './contentSafety';

export type RadarGenderBadgeVariant = 'male' | 'female' | 'pride';

export interface RadarGenderBadgeMeta {
  variant: RadarGenderBadgeVariant;
  ariaLabel: string;
}

const INVALID_LOCATION_LABELS = new Set([
  'türkiye',
  'turkiye',
  'turkey',
  'yakın çevre',
  'yakin cevre',
  'konum aktif',
  'null',
  'undefined',
  '0 m',
]);

function sanitizeRawLocationSegment(val?: string | null): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = sanitizeDisplayUnicode(val).trim();
  if (!trimmed) return null;
  const lower = trimmed.toLocaleLowerCase('tr-TR');
  if (INVALID_LOCATION_LABELS.has(lower) || /\bnan\b/i.test(trimmed)) {
    return null;
  }
  return trimmed;
}

function cleanCardCity(raw?: string | null): string | null {
  const clean = sanitizeRawLocationSegment(raw);
  if (!clean) return null;
  return normalizeTurkishCityName(clean) ?? clean;
}

/**
 * Resolves the profile city pill label purely from RPC profile fields
 * (zero per-card geocoding calls). Shows ONLY normalized `city` — never district or neighborhood.
 */
export function resolveRadarCardCityLabel(profile: {
  city?: string | null;
  district?: string | null;
}): string | null {
  return cleanCardCity(profile.city);
}

function cleanCardDistrict(raw?: string | null): string | null {
  const clean = sanitizeRawLocationSegment(raw);
  if (!clean) return null;
  const stripped = clean
    .replace(/\s+(İlçesi|Ilcesi|District|Belediyesi|Municipality)$/iu, '')
    .trim();
  return stripped ? sanitizeRawLocationSegment(stripped) : null;
}

/**
 * Resolves the top-right Radar Profile Card location pill strictly by selected Radar scope:
 * - `turkey` ("Türkiye genelinde"): `card.city` ONLY (never district, neighborhood, or venue).
 * - `near_5km` ("Yakın çevrende"): `card.district || card.city`.
 * - `near_500m` ("Çok yakınında"): `card.neighborhood || card.district || card.city`
 *   (backend places sanitized public venue name or neighborhood into `card.neighborhood` ONLY for `near_500m`).
 * Returns `null` when empty so the pill is cleanly hidden.
 */
export function resolveRadarCardScopeLocationLabel(
  profile: {
    city?: string | null;
    district?: string | null;
    neighborhood?: string | null;
    distanceLabel?: string | null;
  },
  scope: RadarScope
): string | null {
  const city = cleanCardCity(profile.city);
  if (scope === 'turkey') {
    return city;
  }

  const district = cleanCardDistrict(profile.district);
  if (scope === 'near_5km') {
    return district || city;
  }

  const neighborhoodOrVenue = sanitizeRawLocationSegment(profile.neighborhood);
  return neighborhoodOrVenue || district || city;
}

/**
 * Normalizes a profile's raw gender string into the crisp Radar card icon badge variant.
 * Returns `null` when gender is empty/null so the badge can be omitted cleanly.
 */
export function resolveRadarGenderBadgeMeta(
  raw?: string | null
): RadarGenderBadgeMeta | null {
  if (typeof raw !== 'string') return null;
  const val = raw.trim().toLocaleLowerCase('tr-TR');
  if (!val || val === 'null' || val === 'undefined') return null;

  if (val === 'male' || val === 'erkek' || val === 'm') {
    return { variant: 'male', ariaLabel: 'Erkek' };
  }
  if (val === 'female' || val === 'kadın' || val === 'kadin' || val === 'f') {
    return { variant: 'female', ariaLabel: 'Kadın' };
  }
  return { variant: 'pride', ariaLabel: 'Belirtmek istemiyorum' };
}

/**
 * Pure cyclic gallery stepper for Discovery profile cards (supports 1st, 2nd, 3rd+ photos).
 * Wraps cleanly in both directions and returns 0 when fewer than 2 photos exist.
 */
export function stepGalleryPhotoIndex(
  currentIndex: number,
  totalPhotos: number,
  direction: 'prev' | 'next'
): number {
  if (!Number.isFinite(totalPhotos) || totalPhotos <= 1) return 0;
  const count = Math.floor(totalPhotos);
  const normalized = Number.isFinite(currentIndex)
    ? ((Math.floor(currentIndex) % count) + count) % count
    : 0;
  return direction === 'next' ? (normalized + 1) % count : (normalized - 1 + count) % count;
}

export interface DiscoveryCardPhotoCandidate {
  id: string;
  src: string;
  alt: string;
  objectPosition?: string;
}

/**
 * Reads all valid, deduplicated images from a profile's `photos` array,
 * falling back cleanly to a single photo/avatar URL field if the array is empty.
 */
export function resolveDiscoveryCardPhotos(
  profile: {
    id?: string;
    displayName?: string;
    photos?: readonly DiscoveryCardPhotoCandidate[] | null;
    photoUrl?: string | null;
    avatarUrl?: string | null;
  } | null
): DiscoveryCardPhotoCandidate[] {
  if (!profile) return [];
  const label = profile.displayName?.trim() || 'Kullanıcı';
  const result: DiscoveryCardPhotoCandidate[] = [];
  const seen = new Set<string>();

  if (Array.isArray(profile.photos)) {
    for (let idx = 0; idx < profile.photos.length; idx += 1) {
      const item = profile.photos[idx];
      const src = typeof item?.src === 'string' ? item.src.trim() : '';
      if (!src || seen.has(src)) continue;
      seen.add(src);
      result.push({
        id: item.id || `${profile.id ?? 'card'}_photo_${idx}`,
        src,
        alt: item.alt || `${label} profil fotoğrafı ${result.length + 1}`,
        objectPosition: item.objectPosition ?? 'center 20%',
      });
    }
  }

  if (result.length === 0) {
    const fallbackSingle =
      (typeof profile.photoUrl === 'string' ? profile.photoUrl.trim() : '') ||
      (typeof profile.avatarUrl === 'string' ? profile.avatarUrl.trim() : '');
    if (fallbackSingle) {
      result.push({
        id: `${profile.id ?? 'card'}_photo_0`,
        src: fallbackSingle,
        alt: `${label} profil fotoğrafı 1`,
        objectPosition: 'center 20%',
      });
    }
  }

  return result;
}

export interface ProfileOccupationCandidate {
  occupation?: string | null;
  profession?: string | null;
  job_title?: string | null;
  jobTitle?: string | null;
  job?: string | null;
  title?: string | null;
}

/**
 * Resolves a user's visible profession/occupation from common profile keys
 * (`occupation`, `profession`, `job_title`, `jobTitle`, `job`, `title`), returning `null`
 * when empty, whitespace-only, or placeholder strings so UI can omit cleanly.
 */
export function resolveProfileOccupation(
  profile?: ProfileOccupationCandidate | null
): string | null {
  if (!profile || typeof profile !== 'object') return null;

  const candidates = [
    profile.occupation,
    profile.profession,
    profile.job_title,
    profile.jobTitle,
    profile.job,
    profile.title,
  ];

  for (const raw of candidates) {
    if (typeof raw !== 'string') continue;
    const trimmed = sanitizeDisplayUnicode(raw).trim();
    if (!trimmed) continue;
    const lower = trimmed.toLocaleLowerCase('tr-TR');
    if (lower === 'null' || lower === 'undefined') continue;
    return trimmed;
  }

  return null;
}

/**
 * Optional Turkish phrase rendered directly to the right of the profession on profile cards.
 * Kept empty while unset so it is omitted cleanly with zero empty wrapper or extra gap.
 */
export const PROFILE_CARD_PROFESSION_SUFFIX_PHRASE = '';

const LEGACY_BOILERPLATE_STATUS_NOTES = new Set([
  'şu an yakın çevrede sohbete açığım.',
  'şu an yakın çevrede sohbete açığım',
  'şu an yakın çevrede aktif.',
  'şu an yakın çevrede aktif',
]);

/**
 * Strips legacy default boilerplate status notes so new profiles or forms stay clean
 * unless the user wrote a real custom note.
 */
export function stripLegacyBoilerplateNote(raw?: string | null): string {
  if (typeof raw !== 'string') return '';
  const trimmed = sanitizeDisplayUnicode(raw).trim();
  if (!trimmed) return '';
  if (LEGACY_BOILERPLATE_STATUS_NOTES.has(trimmed.toLocaleLowerCase('tr-TR'))) {
    return '';
  }
  return trimmed;
}

/**
 * Wraps a non-empty custom instant note in double quotes (avoiding duplicate outer quotes).
 * Returns `null` when empty, whitespace-only, nullish, or legacy boilerplate so UI omits cleanly.
 */
export function formatQuotedInstantNote(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = sanitizeDisplayUnicode(raw).trim();
  if (!trimmed) return null;

  const unwrapped =
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith('“') && trimmed.endsWith('”') && trimmed.length >= 2)
      ? trimmed.slice(1, -1).trim()
      : trimmed;

  if (!unwrapped) return null;
  if (LEGACY_BOILERPLATE_STATUS_NOTES.has(unwrapped.toLocaleLowerCase('tr-TR'))) {
    return null;
  }
  return `"${unwrapped}"`;
}

/**
 * Returns true only if a URL points to a real uploaded storage photo
 * (`/storage/v1/object/`) and does NOT start with `preset:`.
 */
export function isRealUploadedPhotoUrl(url?: string | null): boolean {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.toLowerCase().startsWith('preset:')) return false;
  return trimmed.includes('/storage/v1/object/');
}

/**
 * Returns true only if the profile has at least one real uploaded photo in
 * `photos` or `avatar_url` / `avatarUrl`.
 */
export function hasRealProfilePhoto(
  profile?: {
    photos?: ReadonlyArray<string | { src?: string | null }> | null;
    avatar_url?: string | null;
    avatarUrl?: string | null;
  } | null
): boolean {
  if (!profile || typeof profile !== 'object') return false;

  if (isRealUploadedPhotoUrl(profile.avatar_url) || isRealUploadedPhotoUrl(profile.avatarUrl)) {
    return true;
  }

  if (Array.isArray(profile.photos)) {
    for (const item of profile.photos) {
      const candidate = typeof item === 'string' ? item : item?.src;
      if (isRealUploadedPhotoUrl(candidate)) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Detects backend `send_meetup_request` photo-required validation errors so the UI
 * can open the friendly "Fotoğraf Ekle" prompt instead of a raw error toast.
 */
export function isPhotoRequiredMeetupError(message?: string | null): boolean {
  if (typeof message !== 'string') return false;
  const lower = message.trim().toLocaleLowerCase('tr-TR');
  if (!lower) return false;
  const mentionsPhoto = lower.includes('fotoğraf') || lower.includes('fotograf') || lower.includes('photo');
  const mentionsRequirement =
    lower.includes('gerçek') ||
    lower.includes('gercek') ||
    lower.includes('ekle') ||
    lower.includes('gerek') ||
    lower.includes('required') ||
    lower.includes('upload') ||
    lower.includes('en az 1');
  return mentionsPhoto && mentionsRequirement;
}

export interface ProfileCardSubtitleRow {
  quotedNote: string | null;
  occupation: string | null;
  suffix: string | null;
  hasAny: boolean;
}

/**
 * Builds the inline Row 2 subtitle segments directly beneath Name/Age/Gender:
 * (a) quoted instant note -> (b) profession/occupation -> (c) optional suffix phrase.
 * Omits each empty/unset segment cleanly; `hasAny` is false when all segments are absent.
 */
export function buildProfileCardSubtitleRow(params: {
  instantNote?: string | null;
  profile?: ProfileOccupationCandidate | null;
  professionSuffix?: string | null;
}): ProfileCardSubtitleRow {
  const quotedNote = formatQuotedInstantNote(params.instantNote);
  const occupation = resolveProfileOccupation(params.profile);
  const rawSuffix =
    params.professionSuffix !== undefined
      ? params.professionSuffix
      : PROFILE_CARD_PROFESSION_SUFFIX_PHRASE;
  const trimmedSuffix = typeof rawSuffix === 'string' ? rawSuffix.trim() : '';
  const suffix = occupation && trimmedSuffix ? trimmedSuffix : null;

  return {
    quotedNote,
    occupation,
    suffix,
    hasAny: Boolean(quotedNote || occupation || suffix),
  };
}


