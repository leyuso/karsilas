import type { LiveGpsCoordinate } from '../types/radar';
import { normalizeTurkishCityName } from '../constants/turkishCities';

export const DEFAULT_DEMO_COORDINATE = {
  lat: 40.9869,
  lng: 29.0258,
} as const;

export const DEFAULT_DEMO_AREA = 'Moda';

export const LOCATION_SYNC_MIN_DISTANCE_METERS = 25;
export const LOCATION_SYNC_MIN_INTERVAL_MS = 20_000;

export const OSM_GEOCODE_CACHE_STORAGE_KEY = 'karsilas_osm_geocode_cache_v2';
export const OSM_GEOCODE_MIN_DISTANCE_METERS = 1_000;
export const OSM_GEOCODE_MIN_INTERVAL_MS = 30 * 60 * 1000;

export function calculateHaversineDistanceMeters(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function shouldSyncRadarLocation(
  lastSync: { lat: number; lng: number; syncedAt: number } | null,
  next: { lat: number; lng: number; now: number }
): boolean {
  if (!lastSync) return true;
  if (next.now - lastSync.syncedAt >= LOCATION_SYNC_MIN_INTERVAL_MS) return true;
  const movedMeters = calculateHaversineDistanceMeters(lastSync, next);
  return movedMeters >= LOCATION_SYNC_MIN_DISTANCE_METERS;
}

export interface NominatimAddressPayload {
  province?: string;
  state?: string;
  city?: string;
  town?: string;
  county?: string;
  city_district?: string;
  municipality?: string;
  neighbourhood?: string;
  suburb?: string;
  quarter?: string;
  village?: string;
  hamlet?: string;
  district?: string;
  country_code?: string;
}

export interface ParsedTurkishOsmAddress {
  city: string | null;
  district: string | null;
  neighborhood: string | null;
  country_code: string | null;
}

export interface ReverseGeocodeResult extends ParsedTurkishOsmAddress {
  label: string;
}

export interface CachedOsmGeocodeEntry extends ParsedTurkishOsmAddress {
  lat: number;
  lng: number;
  timestamp: number;
}

function foldTurkishComparable(val: string): string {
  return val
    .replace(/İ/g, 'I')
    .replace(/ı/g, 'i')
    .replace(/Ğ/g, 'G')
    .replace(/ğ/g, 'g')
    .replace(/Ü/g, 'U')
    .replace(/ü/g, 'u')
    .replace(/Ş/g, 'S')
    .replace(/ş/g, 's')
    .replace(/Ö/g, 'O')
    .replace(/ö/g, 'o')
    .replace(/Ç/g, 'C')
    .replace(/ç/g, 'c')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function isSameTurkishSegment(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  return foldTurkishComparable(a) === foldTurkishComparable(b);
}

function isGenericOrInvalidSegment(cleaned: string): boolean {
  const folded = foldTurkishComparable(cleaned);
  return (
    !folded ||
    folded === 'turkiye' ||
    folded === 'turkey' ||
    folded === 'null' ||
    folded === 'undefined' ||
    folded === 'nan' ||
    folded === 'yakin cevre' ||
    folded === 'konum aktif'
  );
}

function cleanDistrictSegment(val?: string | null): string | null {
  if (typeof val !== 'string') return null;
  const cleaned = val
    .trim()
    .replace(/\s+(İlçesi|Ilcesi|District|Belediyesi|Municipality)$/iu, '')
    .trim();
  if (!cleaned || isGenericOrInvalidSegment(cleaned)) return null;
  return cleaned;
}

function cleanNeighborhoodSegment(val?: string | null): string | null {
  if (typeof val !== 'string') return null;
  const cleaned = val
    .trim()
    .replace(/\s+(Mahallesi|Mah\.|Mah)$/iu, '')
    .trim();
  if (!cleaned || isGenericOrInvalidSegment(cleaned)) return null;
  return cleaned;
}

function extractCountryCode(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toUpperCase().slice(0, 2);
  return /^[A-Z]{2}$/.test(cleaned) ? cleaned : null;
}

/**
 * Extracts Turkey's 3-level address hierarchy from OpenStreetMap Nominatim `address`:
 * - `city` (İl): province || state || city (strips trailing " İli" / " Province")
 * - `district` (İlçe): town || county || city_district || municipality || (city !== city ? city : '')
 *   (strips trailing " İlçesi" and never duplicates `city`)
 * - `neighborhood` (Mahalle): neighbourhood || suburb || quarter || village || hamlet
 *   (strips optional trailing " Mahallesi" and never duplicates `district` or `city`)
 * - `country_code`: 2-letter uppercase ISO code (e.g., "TR")
 */
export function parseCityAndDistrictFromNominatim(
  address?: NominatimAddressPayload
): ParsedTurkishOsmAddress {
  if (!address) {
    return { city: null, district: null, neighborhood: null, country_code: null };
  }

  const city =
    normalizeTurkishCityName(address.province) ||
    normalizeTurkishCityName(address.state) ||
    normalizeTurkishCityName(address.city) ||
    null;

  const districtCandidates: Array<string | undefined> = [
    address.town,
    address.county,
    address.city_district,
    address.municipality,
    address.city,
    address.district,
  ];

  let district: string | null = null;
  for (const rawCandidate of districtCandidates) {
    const cleaned = cleanDistrictSegment(rawCandidate);
    if (!cleaned) continue;
    if (isSameTurkishSegment(cleaned, city)) continue;
    district = cleaned;
    break;
  }

  const neighborhoodCandidates: Array<string | undefined> = [
    address.neighbourhood,
    address.suburb,
    address.quarter,
    address.village,
    address.hamlet,
  ];

  let neighborhood: string | null = null;
  for (const rawCandidate of neighborhoodCandidates) {
    const cleaned = cleanNeighborhoodSegment(rawCandidate);
    if (!cleaned) continue;
    if (isSameTurkishSegment(cleaned, district) || isSameTurkishSegment(cleaned, city)) continue;
    neighborhood = cleaned;
    break;
  }

  const country_code = extractCountryCode(address.country_code);

  return { city, district, neighborhood, country_code };
}

/**
 * Formats the concise current-user header location chip label:
 * `neighborhood || district || city || 'Konum Aktif'`.
 */
export function formatCurrentUserLocationLabel(loc: {
  neighborhood?: string | null;
  district?: string | null;
  city?: string | null;
}): string {
  const n = cleanNeighborhoodSegment(loc.neighborhood);
  if (n) return n;
  const d = cleanDistrictSegment(loc.district);
  if (d) return d;
  const c = normalizeTurkishCityName(loc.city);
  if (c) return c;
  return 'Konum Aktif';
}

/**
 * Extracts a concise neighborhood/district/city name from OpenStreetMap Nominatim.
 */
export function parseDistrictFromNominatim(address?: NominatimAddressPayload): string {
  return formatCurrentUserLocationLabel(parseCityAndDistrictFromNominatim(address));
}

export function shouldRefreshOsmGeocode(
  cached: CachedOsmGeocodeEntry | null,
  lat: number,
  lng: number,
  nowMs: number = Date.now()
): boolean {
  if (!cached) return true;
  if (!Number.isFinite(cached.lat) || !Number.isFinite(cached.lng)) return true;
  if (nowMs - cached.timestamp >= OSM_GEOCODE_MIN_INTERVAL_MS) return true;
  const movedMeters = calculateHaversineDistanceMeters(cached, { lat, lng });
  return movedMeters > OSM_GEOCODE_MIN_DISTANCE_METERS;
}

export function loadCachedOsmGeocode(): CachedOsmGeocodeEntry | null {
  try {
    if (typeof window === 'undefined') return null;
    const raw = window.localStorage.getItem(OSM_GEOCODE_CACHE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedOsmGeocodeEntry>;
    if (
      typeof parsed.lat === 'number' &&
      Number.isFinite(parsed.lat) &&
      typeof parsed.lng === 'number' &&
      Number.isFinite(parsed.lng) &&
      typeof parsed.timestamp === 'number' &&
      Number.isFinite(parsed.timestamp)
    ) {
      return {
        lat: parsed.lat,
        lng: parsed.lng,
        city: typeof parsed.city === 'string' && parsed.city.trim() ? parsed.city.trim() : null,
        district:
          typeof parsed.district === 'string' && parsed.district.trim()
            ? parsed.district.trim()
            : null,
        neighborhood:
          typeof parsed.neighborhood === 'string' && parsed.neighborhood.trim()
            ? parsed.neighborhood.trim()
            : null,
        country_code: extractCountryCode(parsed.country_code),
        timestamp: parsed.timestamp,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveCachedOsmGeocode(entry: CachedOsmGeocodeEntry): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(OSM_GEOCODE_CACHE_STORAGE_KEY, JSON.stringify(entry));
    }
  } catch {
    // ignore storage errors
  }
}

/**
 * Reverse geocodes the signed-in user's OWN GPS coordinates via OpenStreetMap Nominatim.
 * Caches `(lat, lng, city, district, neighborhood, country_code, timestamp)` in localStorage
 * and skips network calls unless the user moved > 1 km OR > 30 minutes elapsed.
 */
export async function reverseGeocodeCityAndDistrict(
  lat: number,
  lng: number,
  options: {
    force?: boolean;
    fetchFn?: typeof fetch;
    nowMs?: number;
  } = {}
): Promise<ReverseGeocodeResult> {
  const nowMs = options.nowMs ?? Date.now();
  const cached = loadCachedOsmGeocode();

  if (!options.force && cached && !shouldRefreshOsmGeocode(cached, lat, lng, nowMs)) {
    return {
      city: cached.city,
      district: cached.district,
      neighborhood: cached.neighborhood,
      country_code: cached.country_code,
      label: formatCurrentUserLocationLabel(cached),
    };
  }

  const fetchImpl = options.fetchFn ?? fetch;
  try {
    const nominatimUrl = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
      lat
    )}&lon=${encodeURIComponent(lng)}&accept-language=tr&addressdetails=1`;
    const res = await fetchImpl(nominatimUrl, {
      headers: { Accept: 'application/json' },
    });
    if (res.ok) {
      const data = (await res.json()) as { address?: NominatimAddressPayload };
      const parsed = parseCityAndDistrictFromNominatim(data.address);
      if (parsed.city || parsed.district || parsed.neighborhood) {
        saveCachedOsmGeocode({
          lat,
          lng,
          city: parsed.city,
          district: parsed.district,
          neighborhood: parsed.neighborhood,
          country_code: parsed.country_code,
          timestamp: nowMs,
        });
      }
      return {
        ...parsed,
        label: formatCurrentUserLocationLabel(parsed),
      };
    }
  } catch {
    // fall through to cached or safe fallback
  }

  if (cached) {
    return {
      city: cached.city,
      district: cached.district,
      neighborhood: cached.neighborhood,
      country_code: cached.country_code,
      label: formatCurrentUserLocationLabel(cached),
    };
  }

  return {
    city: null,
    district: null,
    neighborhood: null,
    country_code: null,
    label: 'Konum Aktif',
  };
}

/**
 * Reverse geocodes coordinates using OpenStreetMap Nominatim (Turkish locale), returning concise label.
 */
export async function reverseGeocodeCoordinates(
  lat: number,
  lng: number,
  fetchFn: typeof fetch = fetch
): Promise<string> {
  const res = await reverseGeocodeCityAndDistrict(lat, lng, { fetchFn });
  return res.label;
}

export function createFallbackCoordinate(now = Date.now()): LiveGpsCoordinate {
  return {
    lat: DEFAULT_DEMO_COORDINATE.lat,
    lng: DEFAULT_DEMO_COORDINATE.lng,
    accuracy: 45,
    timestamp: now,
    source: 'fallback',
  };
}

export interface CurrentPositionResult {
  ok: boolean;
  coord?: LiveGpsCoordinate;
  errorReason?: 'unsupported' | 'permission_denied' | 'timeout_or_unavailable';
}

export function requestCurrentGpsPosition(
  options: { forceFresh?: boolean } = {}
): Promise<CurrentPositionResult> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return Promise.resolve({ ok: false, errorReason: 'unsupported' });
  }

  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (position) => {
        resolve({
          ok: true,
          coord: {
            lat: position.coords.latitude,
            lng: position.coords.longitude,
            accuracy: Math.round(position.coords.accuracy || 25),
            timestamp: position.timestamp || Date.now(),
            source: 'gps',
          },
        });
      },
      (err) => {
        if (err && err.code === 1) {
          resolve({ ok: false, errorReason: 'permission_denied' });
          return;
        }
        resolve({ ok: false, errorReason: 'timeout_or_unavailable' });
      },
      {
        enableHighAccuracy: true,
        timeout: 10_000,
        maximumAge: options.forceFresh ? 0 : 10_000,
      }
    );
  });
}

export interface GpsWatchCallbacks {
  onPosition: (coord: LiveGpsCoordinate) => void;
  onPermissionDenied?: () => void;
  onFallback?: (reason: string) => void;
}

export function startHighAccuracyWatch(callbacks: GpsWatchCallbacks): () => void {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    callbacks.onFallback?.('Konum servisi desteklenmiyor');
    return () => {};
  }

  const watchId = navigator.geolocation.watchPosition(
    (position) => {
      callbacks.onPosition({
        lat: position.coords.latitude,
        lng: position.coords.longitude,
        accuracy: Math.round(position.coords.accuracy || 25),
        timestamp: position.timestamp || Date.now(),
        source: 'gps',
      });
    },
    (err) => {
      if (err && err.code === 1) {
        callbacks.onPermissionDenied?.();
      } else {
        callbacks.onFallback?.(err?.message || 'Konum alınamadı');
      }
    },
    {
      enableHighAccuracy: true,
      maximumAge: 10_000,
      timeout: 10_000,
    }
  );

  return () => {
    try {
      navigator.geolocation.clearWatch(watchId);
    } catch {
      // ignore cleanup errors
    }
  };
}
