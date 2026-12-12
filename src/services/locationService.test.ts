import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  calculateHaversineDistanceMeters,
  parseDistrictFromNominatim,
  shouldSyncRadarLocation,
} from './locationService';

describe('locationService — Nominatim & GPS throttling', () => {
  it('extracts district in exact priority order: suburb || town || city_district || county || city', () => {
    assert.equal(
      parseDistrictFromNominatim({ suburb: 'Moda Mahallesi', town: 'Kadıköy' }),
      'Moda'
    );
    assert.equal(
      parseDistrictFromNominatim({ town: 'Beşiktaş İlçesi', city: 'İstanbul' }),
      'Beşiktaş'
    );
    assert.equal(
      parseDistrictFromNominatim({ city_district: 'Karaköy', city: 'İstanbul' }),
      'Karaköy'
    );
    assert.equal(parseDistrictFromNominatim({ county: 'Akdeniz' }), 'Akdeniz');
    assert.equal(parseDistrictFromNominatim({ city: 'İstanbul' }), 'İstanbul');
    assert.equal(parseDistrictFromNominatim(undefined), 'Konum Aktif');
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
