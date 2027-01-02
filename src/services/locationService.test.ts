import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  calculateHaversineDistanceMeters,
  clearGeocodeCellCache,
  clearLocationCaches,
  formatCurrentUserLocationLabel,
  formatGeocodeCellKey,
  MAX_PERSISTED_GEOCODE_CELL_ENTRIES,
  OSM_GEOCODE_CACHE_STORAGE_KEY,
  OSM_GEOCODE_CELL_CACHE_STORAGE_KEY,
  OSM_GEOCODE_LEGACY_CACHE_STORAGE_KEY,
  OSM_GEOCODE_MIN_INTERVAL_MS,
  parseCityAndDistrictFromNominatim,
  parseDistrictFromNominatim,
  parseRadarPlaceFromNominatim,
  RADAR_PLACE_GEOCODE_TTL_MS,
  requestCurrentGpsPosition,
  reverseGeocodeCityAndDistrict,
  shouldSyncRadarLocation,
  startHighAccuracyWatch,
} from './locationService';

describe('locationService — Nominatim 3-level Turkish extraction & GPS throttling', () => {
  it('extracts city, district, neighborhood, and country_code for Turkey 3-level hierarchy', () => {
    const mersin = parseCityAndDistrictFromNominatim({
      province: 'Mersin İli',
      county: 'Akdeniz İlçesi',
      neighbourhood: 'Gündoğdu Mahallesi',
      country_code: 'tr',
    });
    assert.deepEqual(mersin, {
      city: 'Mersin',
      district: 'Akdeniz',
      neighborhood: 'Gündoğdu',
      country_code: 'TR',
    });

    const istanbul = parseCityAndDistrictFromNominatim({
      state: 'İstanbul Province',
      town: 'Kadıköy İlçesi',
      suburb: 'Moda Mahallesi',
      country_code: 'tr',
    });
    assert.deepEqual(istanbul, {
      city: 'İstanbul',
      district: 'Kadıköy',
      neighborhood: 'Moda',
      country_code: 'TR',
    });

    const ankara = parseCityAndDistrictFromNominatim({
      city: 'Ankara Büyükşehir Belediyesi',
      city_district: 'Çankaya',
      quarter: 'Bahçelievler Mah.',
      country_code: 'TR',
    });
    assert.deepEqual(ankara, {
      city: 'Ankara',
      district: 'Çankaya',
      neighborhood: 'Bahçelievler',
      country_code: 'TR',
    });
  });

  it('prevents district from duplicating city and neighborhood from duplicating district/city', () => {
    const deduped = parseCityAndDistrictFromNominatim({
      province: 'Mersin',
      town: 'Mersin',
      municipality: 'Yenişehir',
      suburb: 'Yenişehir',
      village: 'Kocavilayet',
      country_code: 'tr',
    });
    assert.deepEqual(deduped, {
      city: 'Mersin',
      district: 'Yenişehir',
      neighborhood: 'Kocavilayet',
      country_code: 'TR',
    });

    const cityAsDistrict = parseCityAndDistrictFromNominatim({
      province: 'İstanbul',
      city: 'Beşiktaş',
      hamlet: 'Bebek Mahallesi',
      country_code: 'tr',
    });
    assert.deepEqual(cityAsDistrict, {
      city: 'İstanbul',
      district: 'Beşiktaş',
      neighborhood: 'Bebek',
      country_code: 'TR',
    });
  });

  it('formats current-user header chip label as city ONLY or Konum Aktif (never neighborhood or district)', () => {
    assert.equal(
      parseDistrictFromNominatim({
        province: 'İstanbul',
        town: 'Kadıköy',
        suburb: 'Moda Mahallesi',
      }),
      'İstanbul'
    );
    assert.equal(
      parseDistrictFromNominatim({ town: 'Beşiktaş İlçesi', province: 'İstanbul' }),
      'İstanbul'
    );
    assert.equal(
      parseDistrictFromNominatim({ city_district: 'Karaköy', province: 'İstanbul' }),
      'İstanbul'
    );
    assert.equal(parseDistrictFromNominatim({ province: 'İstanbul' }), 'İstanbul');
    assert.equal(parseDistrictFromNominatim(undefined), 'Konum Aktif');
    assert.equal(
      formatCurrentUserLocationLabel({
        neighborhood: 'Gündoğdu Mahallesi',
        district: 'Akdeniz İlçesi',
        city: 'Mersin İli',
      }),
      'Mersin'
    );
    assert.equal(
      formatCurrentUserLocationLabel({
        neighborhood: 'Moda',
        district: 'Kadıköy',
        city: null,
      }),
      'Konum Aktif'
    );
  });

  it('gracefully handles Nominatim network failures without throwing', async () => {
    const failingFetch: typeof fetch = async () => {
      throw new Error('Network down');
    };
    const res = await reverseGeocodeCityAndDistrict(36.8, 34.6, {
      force: true,
      fetchFn: failingFetch,
    });
    assert.deepEqual(res, {
      city: null,
      district: null,
      neighborhood: null,
      venue_name: null,
      country_code: null,
      label: 'Konum Aktif',
    });
  });

  it('extracts venue_name ONLY for explicitly allowed public venue categories', () => {
    const baseAddress = {
      province: 'Mersin İli',
      town: 'Yenişehir İlçesi',
      suburb: 'Güvenevler Mahallesi',
      country_code: 'tr',
    };

    const allowedCases = [
      { category: 'shop', type: 'mall', name: 'Forum Mersin AVM' },
      { category: 'amenity', type: 'cafe', name: 'Starbucks' },
      { category: 'amenity', type: 'restaurant', name: 'Mersin Marina Bistro' },
      { category: 'leisure', type: 'park', name: 'Kültürpark' },
      { category: 'leisure', type: 'marina', name: 'Mersin Marina' },
      { category: 'amenity', type: 'university', name: 'Mersin Üniversitesi' },
      { category: 'amenity', type: 'cinema', name: 'Paribu Cineverse' },
      { category: 'leisure', type: 'fitness_centre', name: 'MACFit' },
      { category: 'amenity', type: 'library', name: 'İl Halk Kütüphanesi' },
      { category: 'natural', type: 'beach', name: 'Kızkalesi Plajı' },
    ];

    for (const c of allowedCases) {
      const parsed = parseRadarPlaceFromNominatim({
        category: c.category,
        type: c.type,
        name: c.name,
        address: baseAddress,
      });
      assert.equal(parsed.city, 'Mersin');
      assert.equal(parsed.district, 'Yenişehir');
      assert.equal(parsed.neighborhood, 'Güvenevler');
      assert.equal(parsed.venue_name, c.name);
    }
  });

  it('strictly blocks residential buildings, streets, door numbers, schools, hospitals, clinics, and police stations as venue_name', () => {
    const baseAddress = {
      province: 'İstanbul',
      town: 'Kadıköy',
      suburb: 'Moda Mahallesi',
      country_code: 'tr',
    };

    const blockedCases = [
      { category: 'building', type: 'apartments', name: 'Güneş Apartmanı' },
      { category: 'building', type: 'house', name: 'Kaya Evi' },
      { category: 'building', type: 'residential', name: 'Moda Sitesi B Blok' },
      { category: 'highway', type: 'residential', name: 'Moda Caddesi' },
      { category: 'place', type: 'house', name: '14' },
      { category: 'amenity', type: 'school', name: 'Atatürk İlkokulu' },
      { category: 'amenity', type: 'school', name: 'Kadıköy Anadolu Lisesi' },
      { category: 'amenity', type: 'hospital', name: 'Haydarpaşa Numune Hastanesi' },
      { category: 'amenity', type: 'clinic', name: 'Özel Moda Kliniği' },
      { category: 'amenity', type: 'police', name: 'Kadıköy Polis Karakolu' },
      // Mis-tagged OSM POI whose name reveals residential/sensitive location
      { category: 'amenity', type: 'cafe', name: 'Güneş Apartmanı No: 12' },
      { category: 'amenity', type: 'cafe', name: 'Atatürk İlkokulu' },
      { category: 'leisure', type: 'park', name: 'Mersin Şehir Hastanesi' },
      { category: 'amenity', type: 'pub', name: 'Kadıköy Polis Karakolu' },
    ];

    for (const c of blockedCases) {
      const parsed = parseRadarPlaceFromNominatim({
        category: c.category,
        type: c.type,
        name: c.name,
        address: baseAddress,
      });
      assert.equal(parsed.city, 'İstanbul');
      assert.equal(parsed.district, 'Kadıköy');
      assert.equal(parsed.neighborhood, 'Moda');
      assert.equal(parsed.venue_name, null, `Expected venue_name null for ${c.name}`);
    }
  });

  it('caches reverse-geocode results per rounded 3-decimal cell with a 5-minute TTL', async () => {
    clearGeocodeCellCache();
    assert.equal(formatGeocodeCellKey(36.77412, 34.58894), '36.774,34.589');

    let fetchCount = 0;
    const mockFetch: typeof fetch = async () => {
      fetchCount += 1;
      return new Response(
        JSON.stringify({
          category: 'shop',
          type: 'mall',
          name: 'Forum Mersin AVM',
          address: {
            province: 'Mersin',
            town: 'Yenişehir',
            suburb: 'Güvenevler Mahallesi',
            country_code: 'tr',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const t0 = 1_700_000_000_000;
    const first = await reverseGeocodeCityAndDistrict(36.7741, 34.5889, {
      fetchFn: mockFetch,
      nowMs: t0,
    });
    assert.equal(fetchCount, 1);
    assert.equal(first.venue_name, 'Forum Mersin AVM');

    // Same rounded 3-decimal cell within 5 minutes -> cache hit, no extra fetch
    const second = await reverseGeocodeCityAndDistrict(36.7744, 34.5892, {
      fetchFn: mockFetch,
      nowMs: t0 + 60_000,
    });
    assert.equal(fetchCount, 1);
    assert.equal(second.venue_name, 'Forum Mersin AVM');

    // Same cell after 5-minute TTL -> cache expired, re-fetches
    await reverseGeocodeCityAndDistrict(36.7744, 34.5892, {
      fetchFn: mockFetch,
      nowMs: t0 + RADAR_PLACE_GEOCODE_TTL_MS + 1,
    });
    assert.equal(fetchCount, 2);

    // Different 3-decimal cell -> fetches immediately
    await reverseGeocodeCityAndDistrict(36.78, 34.6, {
      fetchFn: mockFetch,
      nowMs: t0 + RADAR_PLACE_GEOCODE_TTL_MS + 1000,
    });
    assert.equal(fetchCount, 3);
    clearGeocodeCellCache();
  });

  it('computes realistic Haversine distance and throttles tiny GPS jitter', () => {
    const a = { lat: 40.9869, lng: 29.0258 };
    const b = { lat: 40.9879, lng: 29.0258 };
    const dist = calculateHaversineDistanceMeters(a, b);
    assert.ok(dist > 100 && dist < 120);

    assert.equal(
      shouldSyncRadarLocation(
        { lat: a.lat, lng: a.lng, syncedAt: 1000 },
        { lat: a.lat, lng: a.lng, now: 5000 }
      ),
      false
    );
    assert.equal(
      shouldSyncRadarLocation(
        { lat: a.lat, lng: a.lng, syncedAt: 1000 },
        { lat: b.lat, lng: b.lng, now: 5000 }
      ),
      true
    );
  });

  it('caps persisted geocode cell cache at 32 entries and clears all GPS cache keys on clearLocationCaches', async () => {
    const store = new Map<string, string>();
    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
      },
    };

    try {
      clearLocationCaches();
      const mockFetch: typeof fetch = async () =>
        new Response(
          JSON.stringify({
            category: 'amenity',
            type: 'cafe',
            name: 'Moda Kahve',
            address: {
              province: 'İstanbul',
              town: 'Kadıköy',
              suburb: 'Moda Mahallesi',
              country_code: 'tr',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );

      const t0 = 1_750_000_000_000;
      for (let i = 0; i < 40; i += 1) {
        await reverseGeocodeCityAndDistrict(40.9 + i * 0.01, 29.0 + i * 0.01, {
          fetchFn: mockFetch,
          nowMs: t0 + i * 100,
        });
      }

      const rawCells = store.get(OSM_GEOCODE_CELL_CACHE_STORAGE_KEY);
      assert.ok(rawCells);
      const parsedCells = JSON.parse(rawCells) as Record<string, unknown>;
      assert.equal(Object.keys(parsedCells).length, MAX_PERSISTED_GEOCODE_CELL_ENTRIES);

      store.set(OSM_GEOCODE_LEGACY_CACHE_STORAGE_KEY, '{"lat":40.9,"lng":29.0}');
      assert.ok(store.has(OSM_GEOCODE_CACHE_STORAGE_KEY));
      assert.ok(store.has(OSM_GEOCODE_CELL_CACHE_STORAGE_KEY));
      assert.ok(store.has(OSM_GEOCODE_LEGACY_CACHE_STORAGE_KEY));

      clearLocationCaches();
      assert.equal(store.has(OSM_GEOCODE_CACHE_STORAGE_KEY), false);
      assert.equal(store.has(OSM_GEOCODE_CELL_CACHE_STORAGE_KEY), false);
      assert.equal(store.has(OSM_GEOCODE_LEGACY_CACHE_STORAGE_KEY), false);
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
    }
  });

  it('retries requestCurrentGpsPosition once with low-accuracy Wi-Fi options on code 2/3 and accepts coarse desktop accuracy', async () => {
    const prevNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const calls: PositionOptions[] = [];

    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        geolocation: {
          getCurrentPosition: (
            success: PositionCallback,
            error: PositionErrorCallback,
            opts?: PositionOptions
          ) => {
            calls.push(opts ?? {});
            if (calls.length === 1) {
              error({ code: 3, message: 'Timeout expired' } as GeolocationPositionError);
              return;
            }
            success({
              coords: {
                latitude: 41.0082,
                longitude: 28.9784,
                accuracy: 1850,
              } as GeolocationCoordinates,
              timestamp: 1_700_000_000_000,
            } as GeolocationPosition);
          },
        },
      },
    });

    try {
      const res = await requestCurrentGpsPosition({ forceFresh: true });
      assert.equal(calls.length, 2);
      assert.equal(calls[0]?.enableHighAccuracy, true);
      assert.deepEqual(calls[1], {
        enableHighAccuracy: false,
        timeout: 15_000,
        maximumAge: 300_000,
      });
      assert.equal(res.ok, true);
      assert.equal(res.coord?.lat, 41.0082);
      assert.equal(res.coord?.lng, 28.9784);
      assert.equal(res.coord?.accuracy, 1850);
      assert.equal(res.coord?.source, 'gps');
    } finally {
      if (prevNavigatorDesc) {
        Object.defineProperty(globalThis, 'navigator', prevNavigatorDesc);
      } else {
        delete (globalThis as { navigator?: unknown }).navigator;
      }
    }
  });

  it('does NOT retry requestCurrentGpsPosition when permission is denied (code 1)', async () => {
    const prevNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    let attempts = 0;

    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        geolocation: {
          getCurrentPosition: (_success: PositionCallback, error: PositionErrorCallback) => {
            attempts += 1;
            error({ code: 1, message: 'User denied Geolocation' } as GeolocationPositionError);
          },
        },
      },
    });

    try {
      const res = await requestCurrentGpsPosition();
      assert.equal(attempts, 1);
      assert.equal(res.ok, false);
      assert.equal(res.errorReason, 'permission_denied');
    } finally {
      if (prevNavigatorDesc) {
        Object.defineProperty(globalThis, 'navigator', prevNavigatorDesc);
      } else {
        delete (globalThis as { navigator?: unknown }).navigator;
      }
    }
  });

  it('falls back to low-accuracy watchPosition on code 2/3 and clears the fallback watch ID on cleanup', () => {
    const prevNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const watchCalls: PositionOptions[] = [];
    const clearedIds: number[] = [];
    const positions: Array<{ lat: number; lng: number; accuracy: number }> = [];
    let fallbackCount = 0;
    let nextId = 10;

    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        geolocation: {
          watchPosition: (
            success: PositionCallback,
            error: PositionErrorCallback,
            opts?: PositionOptions
          ) => {
            watchCalls.push(opts ?? {});
            const id = ++nextId;
            if (watchCalls.length === 1) {
              error({ code: 2, message: 'Position unavailable' } as GeolocationPositionError);
            } else {
              success({
                coords: {
                  latitude: 39.9334,
                  longitude: 32.8597,
                  accuracy: 2400,
                } as GeolocationCoordinates,
                timestamp: 1_700_000_001_000,
              } as GeolocationPosition);
            }
            return id;
          },
          clearWatch: (id: number) => {
            clearedIds.push(id);
          },
        },
      },
    });

    try {
      const stop = startHighAccuracyWatch({
        onPosition: (coord) => {
          positions.push({ lat: coord.lat, lng: coord.lng, accuracy: coord.accuracy });
        },
        onFallback: () => {
          fallbackCount += 1;
        },
      });

      assert.equal(watchCalls.length, 2);
      assert.equal(watchCalls[0]?.enableHighAccuracy, true);
      assert.deepEqual(watchCalls[1], {
        enableHighAccuracy: false,
        timeout: 15_000,
        maximumAge: 300_000,
      });
      assert.equal(fallbackCount, 0);
      assert.deepEqual(positions, [{ lat: 39.9334, lng: 32.8597, accuracy: 2400 }]);

      stop();
      assert.deepEqual(clearedIds, [11, 12]);
    } finally {
      if (prevNavigatorDesc) {
        Object.defineProperty(globalThis, 'navigator', prevNavigatorDesc);
      } else {
        delete (globalThis as { navigator?: unknown }).navigator;
      }
    }
  });

  it('rejects stale or different-cell cached city/venue when Nominatim fails, while keeping same-cell cache within 30 minutes', async () => {
    const store = new Map<string, string>();
    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
      },
    };

    try {
      clearLocationCaches();
      const t0 = 1_800_000_000_000;
      const istanbulFetch: typeof fetch = async () =>
        new Response(
          JSON.stringify({
            category: 'amenity',
            type: 'cafe',
            name: 'Moda Kahve',
            address: {
              province: 'İstanbul',
              town: 'Kadıköy',
              suburb: 'Moda Mahallesi',
              country_code: 'tr',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );

      const initial = await reverseGeocodeCityAndDistrict(40.987, 29.026, {
        fetchFn: istanbulFetch,
        nowMs: t0,
      });
      assert.equal(initial.city, 'İstanbul');
      assert.equal(initial.venue_name, 'Moda Kahve');

      const failingFetch: typeof fetch = async () => new Response('Too Many Requests', { status: 429 });

      // 1. Different cell (Ankara) when Nominatim fails -> NEVER return cached İstanbul/Moda
      const ankaraFailure = await reverseGeocodeCityAndDistrict(39.921, 32.854, {
        fetchFn: failingFetch,
        nowMs: t0 + 60_000,
      });
      assert.deepEqual(ankaraFailure, {
        city: null,
        district: null,
        neighborhood: null,
        venue_name: null,
        country_code: null,
        label: 'Konum Aktif',
      });

      // 2. Same cell within 30 minutes (after 5-min cell cache expires) -> safe fallback to cached İstanbul
      const sameCellWithin30Min = await reverseGeocodeCityAndDistrict(40.987, 29.026, {
        fetchFn: failingFetch,
        nowMs: t0 + RADAR_PLACE_GEOCODE_TTL_MS + 60_000,
      });
      assert.equal(sameCellWithin30Min.city, 'İstanbul');
      assert.equal(sameCellWithin30Min.district, 'Kadıköy');
      assert.equal(sameCellWithin30Min.venue_name, 'Moda Kahve');

      // 3. Same cell older than 30 minutes -> expired cache rejected, returns neutral Konum Aktif
      const sameCellExpired = await reverseGeocodeCityAndDistrict(40.987, 29.026, {
        fetchFn: failingFetch,
        nowMs: t0 + OSM_GEOCODE_MIN_INTERVAL_MS + 1,
      });
      assert.deepEqual(sameCellExpired, {
        city: null,
        district: null,
        neighborhood: null,
        venue_name: null,
        country_code: null,
        label: 'Konum Aktif',
      });
    } finally {
      clearLocationCaches();
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
    }
  });
});
