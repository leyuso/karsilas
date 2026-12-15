import type { LiveGpsCoordinate } from '../types/radar';
import { normalizeTurkishCityName } from '../constants/turkishCities';

export const DEFAULT_DEMO_COORDINATE = {
  lat: 40.9869,
  lng: 29.0258,
} as const;

export const DEFAULT_DEMO_AREA = 'Moda';

export const LOCATION_SYNC_MIN_DISTANCE_METERS = 25;
export const LOCATION_SYNC_MIN_INTERVAL_MS = 20_000;

export const OSM_GEOCODE_CACHE_STORAGE_KEY = 'karsilas_osm_geocode_cache_v1';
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
  suburb?: string;
  town?: string;
  city_district?: string;
  county?: string;
  city?: string;
  neighbourhood?: string;
  quarter?: string;
  district?: string;
  province?: string;
  state?: string;
}

export interface ReverseGeocodeResult {
  city: string | null;
  district: string | null;
  label: string;
}

export interface CachedOsmGeocodeEntry {
  lat: number;
  lng: number;
  city: string | null;
  district: string | null;
  timestamp: number;
}

function cleanDistrictSegment(val?: string): string | null {
  const cleaned = (val ?? '')
    .replace(/\s+(Mahallesi|Mah\.|İlçesi|Ilcesi|District|Province)$/iu, '')
    .trim();
  if (!cleaned) return null;
  const lower = cleaned.toLocaleLowerCase('tr-TR');
  if (lower === 'türkiye' || lower === 'turkiye' || lower === 'turkey' || lower === 'null') {
    return null;
  }
  return cleaned;
}

/**
 * Extracts clean Turkish city (il) and district/neighborhood (ilçe/mahalle)
 * from an OpenStreetMap Nominatim `address` object.
 * - City priority: province || state || city (strips trailing " İli")
 * - District priority: suburb || neighbourhood || town || county || city_district
 */
export function parseCityAndDistrictFromNominatim(address?: NominatimAddressPayload): {
  city: string | null;
  district: string | null;
} {
  if (!address) {
    return { city: null, district: null };
  }

  const city =
    normalizeTurkishCityName(address.province) ||
    normalizeTurkishCityName(address.state) ||
    normalizeTurkishCityName(address.city) ||
    null;

  const district =
    cleanDistrictSegment(address.suburb) ||
    cleanDistrictSegment(address.neighbourhood) ||
    cleanDistrictSegment(address.town) ||
    cleanDistrictSegment(address.county) ||
    cleanDistrictSegment(address.city_district) ||
    cleanDistrictSegment(address.quarter) ||
    cleanDistrictSegment(address.district) ||
    null;

  return { city, district };
}

/**
 * Extracts a concise neighborhood/district name from OpenStreetMap Nominatim.
 */
export function parseDistrictFromNominatim(address?: NominatimAddressPayload): string {
  const { city, district } = parseCityAndDistrictFromNominatim(address);
  return district || city || 'Konum Aktif';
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
 * Caches `(lat, lng, city, district, timestamp)` in localStorage and skips network calls
 * unless the user moved > 1 km OR > 30 minutes elapsed.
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
      label: cached.district || cached.city || 'Konum Aktif',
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
      const { city, district } = parseCityAndDistrictFromNominatim(data.address);
      if (city || district) {
        saveCachedOsmGeocode({
          lat,
          lng,
          city,
          district,
          timestamp: nowMs,
        });
      }
      return {
        city,
        district,
        label: district || city || 'Konum Aktif',
      };
    }
  } catch {
    // fall through to cached or safe fallback
  }

  if (cached) {
    return {
      city: cached.city,
      district: cached.district,
      label: cached.district || cached.city || 'Konum Aktif',
    };
  }

  return { city: null, district: null, label: 'Konum Aktif' };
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
