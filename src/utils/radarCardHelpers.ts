import { normalizeTurkishCityName } from '../constants/turkishCities';
import type { RadarScope } from '../types/radar';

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
  const trimmed = val.trim();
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

function cleanCardDistrict(raw?: string | null): string | null {
  const clean = sanitizeRawLocationSegment(raw);
  if (!clean) return null;
  const stripped = clean
    .replace(/\s+(İlçesi|Ilcesi|District|Belediyesi|Municipality)$/iu, '')
    .trim();
  return sanitizeRawLocationSegment(stripped);
}

function cleanCardNeighborhood(raw?: string | null): string | null {
  const clean = sanitizeRawLocationSegment(raw);
  if (!clean) return null;
  const stripped = clean
    .replace(/\s+(Mahallesi|Mah\.|Mah)$/iu, '')
    .trim();
  return sanitizeRawLocationSegment(stripped);
}

/**
 * Resolves the top-right profile modal city pill label purely from RPC profile fields
 * (zero per-card geocoding calls). Prefers normalized `city`, falls back to `district`
 * only when `city` is empty, and returns `null` when both are empty or generic.
 */
export function resolveRadarCardCityLabel(profile: {
  city?: string | null;
  district?: string | null;
}): string | null {
  const city = cleanCardCity(profile.city);
  if (city) return city;

  const district = cleanCardDistrict(profile.district);
  if (district) return district;

  return null;
}

/**
 * Resolves the dynamic top-right Radar Profile Card badge based strictly on active scope:
 * - `turkey` (Türkiye Geneli): `city` ONLY (returns `null` if `city` is empty — no fallback).
 * - `near_5km` (Yakın Çevrede): `district`, falling back to `city` only if `district` is empty.
 * - `near_500m` (Çok Yakında): `neighborhood`, falling back to `district`, then `city`.
 */
export function resolveRadarCardScopeLocationLabel(
  profile: {
    city?: string | null;
    district?: string | null;
    neighborhood?: string | null;
  },
  scope: RadarScope
): string | null {
  const city = cleanCardCity(profile.city);
  if (scope === 'turkey') {
    return city;
  }

  const district = cleanCardDistrict(profile.district);
  if (scope === 'near_5km') {
    return district ?? city;
  }

  const neighborhood = cleanCardNeighborhood(profile.neighborhood);
  return neighborhood ?? district ?? city;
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

