import type { LiveGpsCoordinate } from '../types/radar';
import { normalizeTurkishCityName } from '../constants/turkishCities';
import { sanitizeDisplayUnicode } from '../utils/contentSafety';

export const DEFAULT_DEMO_COORDINATE = {
  lat: 40.9869,
  lng: 29.0258,
} as const;

export const DEFAULT_DEMO_AREA = 'Moda';

export const LOCATION_SYNC_MIN_DISTANCE_METERS = 25;
export const LOCATION_SYNC_MIN_INTERVAL_MS = 20_000;

export const OSM_GEOCODE_LEGACY_CACHE_STORAGE_KEY = 'karsilas_osm_geocode_cache_v1';
export const OSM_GEOCODE_CACHE_STORAGE_KEY = 'karsilas_osm_geocode_cache_v2';
export const OSM_GEOCODE_CELL_CACHE_STORAGE_KEY = 'karsilas_osm_cell_cache_v1';
export const MAX_PERSISTED_GEOCODE_CELL_ENTRIES = 32;
export const OSM_GEOCODE_MIN_DISTANCE_METERS = 1_000;
export const OSM_GEOCODE_MIN_INTERVAL_MS = 30 * 60 * 1000;
export const RADAR_PLACE_GEOCODE_TTL_MS = 5 * 60 * 1000;
export const RADAR_PLACE_GEOCODE_TIMEOUT_MS = 6_000;

export function isValidLatLng(lat: unknown, lng: unknown): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

export function calculateHaversineDistanceMeters(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): number {
  if (!isValidLatLng(a?.lat, a?.lng) || !isValidLatLng(b?.lat, b?.lng)) {
    return 0;
  }
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const rawH = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  const h = Math.min(1, Math.max(0, rawH));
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
  amenity?: string;
  shop?: string;
  leisure?: string;
  tourism?: string;
  mall?: string;
  retail?: string;
  [key: string]: string | undefined;
}

export interface NominatimReverseResponse {
  category?: string;
  class?: string;
  type?: string;
  addresstype?: string;
  name?: string;
  address?: NominatimAddressPayload;
}

export interface ParsedTurkishOsmAddress {
  city: string | null;
  district: string | null;
  neighborhood: string | null;
  country_code: string | null;
}

export interface ParsedRadarPlaceAddress extends ParsedTurkishOsmAddress {
  venue_name: string | null;
}

export interface ReverseGeocodeResult extends ParsedRadarPlaceAddress {
  label: string;
}

export interface CachedOsmGeocodeEntry extends ParsedTurkishOsmAddress {
  venue_name?: string | null;
  /** Optional legacy/in-memory coordinates; NEVER written to localStorage (PRIV-04). */
  lat?: number;
  lng?: number;
  cellKey?: string;
  timestamp: number;
}

/**
 * Strict allowlist of PUBLIC venue categories permitted for `venue_name`.
 * Residential buildings, streets, houses, schools, hospitals, clinics, and police stations
 * are NEVER allowed and always resolve to `null`.
 */
export const ALLOWED_PUBLIC_VENUE_TYPES: ReadonlySet<string> = new Set([
  'mall',
  'shopping_centre',
  'department_store',
  'cafe',
  'restaurant',
  'bar',
  'pub',
  'food_court',
  'park',
  'marina',
  'university',
  'college',
  'cinema',
  'theatre',
  'stadium',
  'museum',
  'square',
  'plaza',
  'beach',
  'library',
  'fitness_centre',
]);

const BLOCKED_VENUE_CATEGORIES: ReadonlySet<string> = new Set([
  'building',
  'highway',
  'road',
  'residential',
  'house',
  'apartments',
  'office',
  'landuse',
  'boundary',
  'waterway',
  'railway',
  'healthcare',
  'emergency',
]);

const BLOCKED_VENUE_NAME_PATTERN =
  /\b(apartman(?:i)?|apartment(?:s)?|apt|sitesi|konut(?:lar|lari)?|rezidans|residence|blok|daire|lojman(?:i|lari)?|kat[:.\s]*\d+|no[:.\s]*\d+|sokak|sok|sk|cadde(?:si)?|cad|cd|bulvar(?:i)?|blv|mahalle(?:si)?|mah|street|avenue|road|boulevard|ilkokul(?:u)?|ortaokul(?:u)?|lise(?:si)?|anaokul(?:u)?|kres(?:i)?|school|kindergarten|hastane(?:si)?|hospital|klinik|klinigi|poliklinik|poliklinigi|clinic|saglik\s+ocag(?:i)?|aile\s+saglig(?:i)?|tip\s+merkezi|eczane(?:si)?|pharmacy|karakol(?:u)?|emniyet|polis|police|jandarma)\b/i;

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
 * Extracts a sanitized PUBLIC venue name ONLY when the Nominatim response explicitly
 * matches an allowed public venue category (`ALLOWED_PUBLIC_VENUE_TYPES`).
 * Returns `null` for residential buildings, apartments, houses, streets, roads, door numbers,
 * schools (primary/high school), hospitals, clinics, police stations, or unlabeled locations.
 */
export function extractSanitizedPublicVenueName(
  payload?: NominatimReverseResponse | null,
  geo?: Pick<ParsedTurkishOsmAddress, 'city' | 'district' | 'neighborhood'>
): string | null {
  if (!payload || typeof payload !== 'object') return null;

  const rawType = typeof payload.type === 'string' ? payload.type.trim().toLowerCase() : '';
  const rawAddressType =
    typeof payload.addresstype === 'string' ? payload.addresstype.trim().toLowerCase() : '';
  const rawCategory =
    typeof payload.category === 'string'
      ? payload.category.trim().toLowerCase()
      : typeof payload.class === 'string'
        ? payload.class.trim().toLowerCase()
        : '';

  if (rawCategory && BLOCKED_VENUE_CATEGORIES.has(rawCategory)) {
    return null;
  }
  if (rawAddressType && BLOCKED_VENUE_CATEGORIES.has(rawAddressType)) {
    return null;
  }

  const matchedType = ALLOWED_PUBLIC_VENUE_TYPES.has(rawType)
    ? rawType
    : ALLOWED_PUBLIC_VENUE_TYPES.has(rawAddressType)
      ? rawAddressType
      : null;

  if (!matchedType) {
    return null;
  }

  const address = payload.address;
  const candidatePool: Array<string | undefined> = [
    payload.name,
    address?.[matchedType],
    address?.amenity,
    address?.shop,
    address?.leisure,
    address?.tourism,
    address?.mall,
    address?.retail,
  ];

  for (const rawCandidate of candidatePool) {
    if (typeof rawCandidate !== 'string') continue;
    const cleaned = sanitizeDisplayUnicode(rawCandidate).replace(/\s+/g, ' ').trim();
    if (cleaned.length < 2 || cleaned.length > 80) continue;
    if (/^\d[\d\s/\-.,]*$/.test(cleaned)) continue;
    if (isGenericOrInvalidSegment(cleaned)) continue;
    if (BLOCKED_VENUE_NAME_PATTERN.test(foldTurkishComparable(cleaned))) continue;
    if (
      isSameTurkishSegment(cleaned, geo?.city) ||
      isSameTurkishSegment(cleaned, geo?.district) ||
      isSameTurkishSegment(cleaned, geo?.neighborhood)
    ) {
      continue;
    }
    return cleaned;
  }

  return null;
}

/**
 * Parses `{ city, district, neighborhood, venue_name, country_code }` from a Nominatim
 * `format=jsonv2` reverse-geocode response with strict public-venue privacy filtering.
 */
export function parseRadarPlaceFromNominatim(
  payload?: NominatimReverseResponse | null
): ParsedRadarPlaceAddress {
  const base = parseCityAndDistrictFromNominatim(payload?.address);
  const venue_name = extractSanitizedPublicVenueName(payload, base);
  return {
    ...base,
    venue_name,
  };
}

/**
 * Formats a rounded 3-decimal latitude/longitude cell key (~111m cell) for geocode caching.
 */
export function formatGeocodeCellKey(lat: number, lng: number): string {
  return `${lat.toFixed(3)},${lng.toFixed(3)}`;
}

/**
 * Formats the concise current-user header location chip label:
 * ONLY broad `city` (e.g. "Mersin") or generic `'Konum Aktif'` — never neighborhood or district.
 */
export function formatCurrentUserLocationLabel(loc: {
  neighborhood?: string | null;
  district?: string | null;
  city?: string | null;
}): string {
  const c = normalizeTurkishCityName(loc.city);
  if (c) return c;
  return 'Konum Aktif';
}

/**
 * Extracts a broad city name (or generic 'Konum Aktif') from OpenStreetMap Nominatim.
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
  if (!isValidLatLng(lat, lng)) return true;
  if (nowMs - cached.timestamp >= OSM_GEOCODE_MIN_INTERVAL_MS) return true;
  if (typeof cached.lat === 'number' && typeof cached.lng === 'number' && isValidLatLng(cached.lat, cached.lng)) {
    const movedMeters = calculateHaversineDistanceMeters(
      { lat: cached.lat, lng: cached.lng },
      { lat, lng }
    );
    return movedMeters > OSM_GEOCODE_MIN_DISTANCE_METERS;
  }
  if (cached.cellKey) {
    return cached.cellKey !== formatGeocodeCellKey(lat, lng);
  }
  return true;
}

const inMemoryGeocodeCellCache = new Map<string, CachedOsmGeocodeEntry>();

export function clearGeocodeCellCache(): void {
  inMemoryGeocodeCellCache.clear();
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem(OSM_GEOCODE_CELL_CACHE_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

/**
 * Clears all client-side GPS / reverse-geocode caches (in-memory + localStorage v1/v2/cell)
 * on sign-out and account deletion so exact coordinates never linger on shared devices.
 */
export function clearLocationCaches(): void {
  inMemoryGeocodeCellCache.clear();
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem(OSM_GEOCODE_CACHE_STORAGE_KEY);
      window.localStorage.removeItem(OSM_GEOCODE_CELL_CACHE_STORAGE_KEY);
      window.localStorage.removeItem(OSM_GEOCODE_LEGACY_CACHE_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

function loadCachedCellGeocode(cellKey: string, nowMs: number): CachedOsmGeocodeEntry | null {
  const mem = inMemoryGeocodeCellCache.get(cellKey);
  if (mem && nowMs - mem.timestamp < RADAR_PLACE_GEOCODE_TTL_MS) {
    return mem;
  }

  try {
    if (typeof window === 'undefined') return null;
    const raw = window.localStorage.getItem(OSM_GEOCODE_CELL_CACHE_STORAGE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, Partial<CachedOsmGeocodeEntry>>;
    const entry = map?.[cellKey];
    if (
      entry &&
      typeof entry.timestamp === 'number' &&
      Number.isFinite(entry.timestamp) &&
      nowMs - entry.timestamp < RADAR_PLACE_GEOCODE_TTL_MS
    ) {
      const normalized: CachedOsmGeocodeEntry = {
        cellKey,
        city: typeof entry.city === 'string' && entry.city.trim() ? entry.city.trim() : null,
        district:
          typeof entry.district === 'string' && entry.district.trim() ? entry.district.trim() : null,
        neighborhood:
          typeof entry.neighborhood === 'string' && entry.neighborhood.trim()
            ? entry.neighborhood.trim()
            : null,
        venue_name:
          typeof entry.venue_name === 'string' && sanitizeDisplayUnicode(entry.venue_name).trim()
            ? sanitizeDisplayUnicode(entry.venue_name).trim()
            : null,
        country_code: extractCountryCode(entry.country_code),
        timestamp: entry.timestamp,
      };
      inMemoryGeocodeCellCache.set(cellKey, normalized);
      return normalized;
    }
  } catch {
    // ignore storage errors
  }

  return null;
}

function stripCoordsFromGeocodeEntry(entry: CachedOsmGeocodeEntry): CachedOsmGeocodeEntry {
  return {
    ...(entry.cellKey ? { cellKey: entry.cellKey } : {}),
    city: entry.city,
    district: entry.district,
    neighborhood: entry.neighborhood,
    venue_name: entry.venue_name ?? null,
    country_code: entry.country_code,
    timestamp: entry.timestamp,
  };
}

function saveCachedCellGeocode(cellKey: string, entry: CachedOsmGeocodeEntry, nowMs: number): void {
  const sanitizedEntry = stripCoordsFromGeocodeEntry({ ...entry, cellKey });
  inMemoryGeocodeCellCache.set(cellKey, sanitizedEntry);
  // Keep in-memory map bounded
  if (inMemoryGeocodeCellCache.size > MAX_PERSISTED_GEOCODE_CELL_ENTRIES) {
    for (const [k, v] of inMemoryGeocodeCellCache.entries()) {
      if (nowMs - v.timestamp >= RADAR_PLACE_GEOCODE_TTL_MS || inMemoryGeocodeCellCache.size > 24) {
        inMemoryGeocodeCellCache.delete(k);
      }
    }
  }

  try {
    if (typeof window === 'undefined') return;
    const raw = window.localStorage.getItem(OSM_GEOCODE_CELL_CACHE_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, CachedOsmGeocodeEntry>) : {};
    const validEntries: Array<[string, CachedOsmGeocodeEntry]> = [];
    for (const [k, v] of Object.entries(parsed)) {
      if (
        k !== cellKey &&
        v &&
        typeof v.timestamp === 'number' &&
        Number.isFinite(v.timestamp) &&
        nowMs - v.timestamp < RADAR_PLACE_GEOCODE_TTL_MS
      ) {
        validEntries.push([k, stripCoordsFromGeocodeEntry({ ...v, cellKey: k })]);
      }
    }
    validEntries.push([cellKey, sanitizedEntry]);
    validEntries.sort((a, b) => b[1].timestamp - a[1].timestamp);
    const bounded = validEntries.slice(0, MAX_PERSISTED_GEOCODE_CELL_ENTRIES);
    const next: Record<string, CachedOsmGeocodeEntry> = {};
    for (const [k, v] of bounded) {
      next[k] = v;
    }
    window.localStorage.setItem(OSM_GEOCODE_CELL_CACHE_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}

export function loadCachedOsmGeocode(): CachedOsmGeocodeEntry | null {
  try {
    if (typeof window === 'undefined') return null;
    const raw = window.localStorage.getItem(OSM_GEOCODE_CACHE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedOsmGeocodeEntry>;
    if (typeof parsed.timestamp === 'number' && Number.isFinite(parsed.timestamp)) {
      return {
        ...(typeof parsed.cellKey === 'string' && parsed.cellKey.trim()
          ? { cellKey: parsed.cellKey.trim() }
          : {}),
        city: typeof parsed.city === 'string' && parsed.city.trim() ? parsed.city.trim() : null,
        district:
          typeof parsed.district === 'string' && parsed.district.trim()
            ? parsed.district.trim()
            : null,
        neighborhood:
          typeof parsed.neighborhood === 'string' && parsed.neighborhood.trim()
            ? parsed.neighborhood.trim()
            : null,
        venue_name:
          typeof parsed.venue_name === 'string' && parsed.venue_name.trim()
            ? parsed.venue_name.trim()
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
      // PRIV-04: Never persist raw lat/lng coordinates to localStorage
      window.localStorage.setItem(
        OSM_GEOCODE_CACHE_STORAGE_KEY,
        JSON.stringify(stripCoordsFromGeocodeEntry(entry))
      );
    }
  } catch {
    // ignore storage errors
  }
}

/**
 * Reverse geocodes the signed-in user's OWN GPS coordinates via OpenStreetMap Nominatim.
 * Rounds coordinates to 3 decimals (~110m) before external network requests, caches
 * `(city, district, neighborhood, venue_name, country_code)` per rounded 3-decimal cell
 * without persisting raw lat/lng, and strictly filters `venue_name` to public venues.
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
  if (!isValidLatLng(lat, lng)) {
    return {
      city: null,
      district: null,
      neighborhood: null,
      venue_name: null,
      country_code: null,
      label: 'Konum Aktif',
    };
  }

  const nowMs = options.nowMs ?? Date.now();
  const roundedLat = Number(lat.toFixed(3));
  const roundedLng = Number(lng.toFixed(3));
  const cellKey = formatGeocodeCellKey(roundedLat, roundedLng);
  const cachedCell = !options.force ? loadCachedCellGeocode(cellKey, nowMs) : null;

  if (cachedCell) {
    return {
      city: cachedCell.city,
      district: cachedCell.district,
      neighborhood: cachedCell.neighborhood,
      venue_name: cachedCell.venue_name ?? null,
      country_code: cachedCell.country_code,
      label: formatCurrentUserLocationLabel(cachedCell),
    };
  }

  const cached = loadCachedOsmGeocode();
  const fetchImpl = options.fetchFn ?? fetch;
  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;

  try {
    if (controller) {
      timeoutId = setTimeout(() => controller.abort(), RADAR_PLACE_GEOCODE_TIMEOUT_MS);
    }
    // PRIV-04: Round coordinates to 3 decimals (~110m) before calling Nominatim
    const nominatimUrl = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
      roundedLat.toFixed(3)
    )}&lon=${encodeURIComponent(roundedLng.toFixed(3))}&zoom=18&accept-language=tr&addressdetails=1`;
    const res = await fetchImpl(nominatimUrl, {
      headers: { Accept: 'application/json' },
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (res.ok) {
      const data = (await res.json()) as NominatimReverseResponse;
      const parsed = parseRadarPlaceFromNominatim(data);
      if (parsed.city || parsed.district || parsed.neighborhood || parsed.venue_name) {
        const cacheEntry: CachedOsmGeocodeEntry = {
          cellKey,
          city: parsed.city,
          district: parsed.district,
          neighborhood: parsed.neighborhood,
          venue_name: parsed.venue_name,
          country_code: parsed.country_code,
          timestamp: nowMs,
        };
        saveCachedCellGeocode(cellKey, cacheEntry, nowMs);
        saveCachedOsmGeocode(cacheEntry);
      }
      return {
        ...parsed,
        label: formatCurrentUserLocationLabel(parsed),
      };
    }
  } catch {
    // fall through to cached or safe fallback
  } finally {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
    }
  }

  const isSameRecentCellCache = Boolean(
    cached &&
      cached.cellKey === cellKey &&
      typeof cached.timestamp === 'number' &&
      Number.isFinite(cached.timestamp) &&
      nowMs - cached.timestamp >= 0 &&
      nowMs - cached.timestamp <= OSM_GEOCODE_MIN_INTERVAL_MS
  );
  if (isSameRecentCellCache && cached) {
    return {
      city: cached.city,
      district: cached.district,
      neighborhood: cached.neighborhood,
      venue_name: cached.venue_name ?? null,
      country_code: cached.country_code,
      label: formatCurrentUserLocationLabel(cached),
    };
  }

  return {
    city: null,
    district: null,
    neighborhood: null,
    venue_name: null,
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

const LOW_ACCURACY_FALLBACK_GEO_OPTIONS: PositionOptions = {
  enableHighAccuracy: false,
  timeout: 15_000,
  maximumAge: 300_000,
};

function readCurrentPositionWithOptions(
  geoOptions: PositionOptions
): Promise<CurrentPositionResult & { errorCode?: number }> {
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const lat = position.coords?.latitude;
        const lng = position.coords?.longitude;
        if (!isValidLatLng(lat, lng)) {
          resolve({ ok: false, errorReason: 'timeout_or_unavailable', errorCode: 2 });
          return;
        }
        resolve({
          ok: true,
          coord: {
            lat,
            lng,
            accuracy: Math.round(position.coords.accuracy || 25),
            timestamp: position.timestamp || Date.now(),
            source: 'gps',
          },
        });
      },
      (err) => {
        if (err && err.code === 1) {
          resolve({ ok: false, errorReason: 'permission_denied', errorCode: 1 });
          return;
        }
        resolve({
          ok: false,
          errorReason: 'timeout_or_unavailable',
          errorCode: err?.code,
        });
      },
      geoOptions
    );
  });
}

export async function requestCurrentGpsPosition(
  options: { forceFresh?: boolean } = {}
): Promise<CurrentPositionResult> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return { ok: false, errorReason: 'unsupported' };
  }

  const highAccuracyRes = await readCurrentPositionWithOptions({
    enableHighAccuracy: true,
    timeout: 10_000,
    maximumAge: options.forceFresh ? 0 : 10_000,
  });

  if (highAccuracyRes.ok || highAccuracyRes.errorReason === 'permission_denied') {
    return {
      ok: highAccuracyRes.ok,
      coord: highAccuracyRes.coord,
      errorReason: highAccuracyRes.errorReason,
    };
  }

  if (highAccuracyRes.errorCode === 2 || highAccuracyRes.errorCode === 3) {
    const fallbackRes = await readCurrentPositionWithOptions(LOW_ACCURACY_FALLBACK_GEO_OPTIONS);
    return {
      ok: fallbackRes.ok,
      coord: fallbackRes.coord,
      errorReason: fallbackRes.errorReason,
    };
  }

  return {
    ok: false,
    errorReason: highAccuracyRes.errorReason ?? 'timeout_or_unavailable',
  };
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

  let stopped = false;
  let usedLowAccuracyFallback = false;
  let activeWatchId: number | null = null;
  let watchGeneration = 0;

  const clearWatchId = (id: number) => {
    try {
      navigator.geolocation.clearWatch(id);
    } catch {
      // ignore cleanup errors
    }
  };

  const clearCurrentWatch = () => {
    if (activeWatchId === null) return;
    const idToClear = activeWatchId;
    activeWatchId = null;
    clearWatchId(idToClear);
  };

  const attachWatch = (geoOptions: PositionOptions) => {
    if (stopped) return;
    const generation = ++watchGeneration;
    const id = navigator.geolocation.watchPosition(
      (position) => {
        if (stopped || generation !== watchGeneration) return;
        const lat = position.coords?.latitude;
        const lng = position.coords?.longitude;
        if (!isValidLatLng(lat, lng)) {
          return;
        }
        callbacks.onPosition({
          lat,
          lng,
          accuracy: Math.round(position.coords.accuracy || 25),
          timestamp: position.timestamp || Date.now(),
          source: 'gps',
        });
      },
      (err) => {
        if (stopped || generation !== watchGeneration) return;
        if (err && err.code === 1) {
          callbacks.onPermissionDenied?.();
          return;
        }
        if (!usedLowAccuracyFallback && err && (err.code === 2 || err.code === 3)) {
          usedLowAccuracyFallback = true;
          clearCurrentWatch();
          attachWatch(LOW_ACCURACY_FALLBACK_GEO_OPTIONS);
          return;
        }
        callbacks.onFallback?.(err?.message || 'Konum alınamadı');
      },
      geoOptions
    );
    if (stopped || generation !== watchGeneration) {
      clearWatchId(id);
    } else {
      activeWatchId = id;
    }
  };

  attachWatch({
    enableHighAccuracy: true,
    maximumAge: 10_000,
    timeout: 10_000,
  });

  return () => {
    stopped = true;
    clearCurrentWatch();
  };
}
