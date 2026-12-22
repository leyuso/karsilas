import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  calculateHaversineDistanceMeters,
  formatCurrentUserLocationLabel,
  parseCityAndDistrictFromNominatim,
  parseDistrictFromNominatim,
  reverseGeocodeCityAndDistrict,
  shouldSyncRadarLocation,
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
      country_code: null,
      label: 'Konum Aktif',
    });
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
});
