import { normalizeTurkishCityName } from '../constants/turkishCities';
import type { NearbyProfileRecord } from '../types/radar';
import { hasRealProfilePhoto } from './radarCardHelpers';

function fisherYatesShuffle<T>(items: T[], rng: () => number): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

function normalizeComparableCity(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const normalized = normalizeTurkishCityName(trimmed) ?? trimmed;
  return normalized.toLocaleLowerCase('tr-TR');
}

/**
 * Client-side freshness shuffle for the "Türkiye genelinde" tab ONLY.
 * Strictly preserves the server's real-photo priority and same-province-first tiers:
 *   1. sameCityWithPhoto
 *   2. otherCityWithPhoto
 *   3. sameCityNoPhoto
 *   4. otherCityNoPhoto
 * and shuffles ONLY inside each sub-group per fetch.
 */
export function shuffleNationwideBySubgroup(
  profiles: readonly NearbyProfileRecord[],
  viewerCity?: string | null,
  rng: () => number = Math.random
): NearbyProfileRecord[] {
  if (profiles.length <= 1) return [...profiles];

  const targetCity = normalizeComparableCity(viewerCity);
  const sameCityWithPhoto: NearbyProfileRecord[] = [];
  const otherCityWithPhoto: NearbyProfileRecord[] = [];
  const sameCityNoPhoto: NearbyProfileRecord[] = [];
  const otherCityNoPhoto: NearbyProfileRecord[] = [];

  for (const profile of profiles) {
    const hasPhoto = hasRealProfilePhoto({ photos: profile.photos });
    const profileCity = normalizeComparableCity(profile.city);
    const isSameCity = Boolean(targetCity && profileCity && profileCity === targetCity);

    if (hasPhoto && isSameCity) {
      sameCityWithPhoto.push(profile);
    } else if (hasPhoto) {
      otherCityWithPhoto.push(profile);
    } else if (isSameCity) {
      sameCityNoPhoto.push(profile);
    } else {
      otherCityNoPhoto.push(profile);
    }
  }

  return [
    ...fisherYatesShuffle(sameCityWithPhoto, rng),
    ...fisherYatesShuffle(otherCityWithPhoto, rng),
    ...fisherYatesShuffle(sameCityNoPhoto, rng),
    ...fisherYatesShuffle(otherCityNoPhoto, rng),
  ];
}
