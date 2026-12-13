import type { LiveGpsCoordinate } from '../types/radar';

export const DEFAULT_DEMO_COORDINATE = {
  lat: 40.9869,
  lng: 29.0258,
} as const;

export const DEFAULT_DEMO_AREA = 'Moda';

export const LOCATION_SYNC_MIN_DISTANCE_METERS = 25;
export const LOCATION_SYNC_MIN_INTERVAL_MS = 20_000;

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

/**
 * Extracts a concise neighborhood/district name from OpenStreetMap Nominatim.
 * Exact priority: suburb || town || city_district || county || city || 'Konum Aktif'
 */
export function parseDistrictFromNominatim(address?: NominatimAddressPayload): string {
  if (!address) return 'Konum Aktif';

  const clean = (val?: string) =>
    (val ?? '')
      .replace(/\s+(Mahallesi|Mah\.|İlçesi|District|Province)$/i, '')
      .trim();

  const candidate =
    clean(address.suburb) ||
    clean(address.town) ||
    clean(address.city_district) ||
    clean(address.county) ||
    clean(address.city) ||
    clean(address.neighbourhood) ||
    clean(address.quarter) ||
    clean(address.province);

  return candidate || 'Konum Aktif';
}

/**
 * Reverse geocodes coordinates using OpenStreetMap Nominatim (Turkish locale).
 */
export async function reverseGeocodeCoordinates(
  lat: number,
  lng: number,
  fetchFn: typeof fetch = fetch
): Promise<string> {
  try {
    const nominatimUrl = `https://nominatim.openstreetmap.org/reverse?format=json&lat=${encodeURIComponent(
      lat
    )}&lon=${encodeURIComponent(lng)}&accept-language=tr`;
    const res = await fetchFn(nominatimUrl, {
      headers: { Accept: 'application/json' },
    });
    if (res.ok) {
      const data = (await res.json()) as { address?: NominatimAddressPayload };
      return parseDistrictFromNominatim(data.address);
    }
  } catch {
    // fall through to safe fallback
  }

  return 'Konum Aktif';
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
