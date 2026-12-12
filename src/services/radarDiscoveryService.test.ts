import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  PRESENCE_ACTIVE_WINDOW_MS,
  filterAndMapNearbyProfileRows,
  formatApproximateDistanceLabel,
  isPresenceRecentlyActive,
  normalizeRadiusMeters,
  parseMissingColumnFromPostgrestError,
  type RawSupabaseProfileRow,
} from './radarDiscoveryService';

describe('radarDiscoveryService — Haversine meters, UTC recency & category filtering', () => {
  test('maps all radius options consistently to meters', () => {
    assert.equal(normalizeRadiusMeters(50), 50);
    assert.equal(normalizeRadiusMeters(150), 150);
    assert.equal(normalizeRadiusMeters(300), 300);
    assert.equal(normalizeRadiusMeters(500), 500);
    assert.equal(normalizeRadiusMeters(1000), 1000);
    assert.equal(normalizeRadiusMeters(5000), 5000);
    assert.equal(normalizeRadiusMeters(1), 1000);
    assert.equal(normalizeRadiusMeters(5), 5000);
    assert.equal(normalizeRadiusMeters('5000'), 5000);
  });

  test('evaluates presence recency in UTC with a generous 30-minute window', () => {
    const now = Date.UTC(2026, 11, 12, 12, 0, 0);
    const fiveMinAgo = new Date(now - 5 * 60 * 1000).toISOString();
    const twentyNineMinAgo = new Date(now - 29 * 60 * 1000).toISOString();
    const fortyMinAgo = new Date(now - 40 * 60 * 1000).toISOString();

    assert.equal(isPresenceRecentlyActive(fiveMinAgo, null, now), true);
    assert.equal(isPresenceRecentlyActive(twentyNineMinAgo, null, now), true);
    assert.equal(isPresenceRecentlyActive(fortyMinAgo, null, now), false);
    // Missing last_seen_at still passes when explicitly visible
    assert.equal(isPresenceRecentlyActive(null, null, now), true);
    assert.equal(PRESENCE_ACTIVE_WINDOW_MS, 30 * 60 * 1000);
  });

  test('formats approximate distances cleanly in Turkish', () => {
    assert.equal(formatApproximateDistanceLabel(0), '50m içinde');
    assert.equal(formatApproximateDistanceLabel(42), '50m içinde');
    assert.equal(formatApproximateDistanceLabel(124), '120m');
    assert.equal(formatApproximateDistanceLabel(1450), '1,5 km');
  });

  test('discovers two real users at the same location regardless of peer radar_radius and respects "Tümü" vs specific category', () => {
    const now = Date.UTC(2026, 11, 12, 12, 0, 0);
    const recentIso = new Date(now - 10_000).toISOString();
    const viewerLat = 40.9869;
    const viewerLng = 29.0258;

    const rows: RawSupabaseProfileRow[] = [
      // Self (must be excluded)
      {
        id: 'user-a',
        full_name: 'İbrahim Yılmaz',
        latitude: viewerLat,
        longitude: viewerLng,
        is_visible: true,
        category: 'coffee',
        radar_radius: 5000,
        last_seen_at: recentIso,
      },
      // Peer at the exact same spot, different category, tiny peer radar_radius (50m)
      {
        id: 'user-b',
        full_name: 'Selin Kaya',
        birth_date: '1998-05-10',
        gender: 'female',
        category: 'cowork',
        bio: 'Moda sahilde çalışıyorum',
        latitude: viewerLat,
        longitude: viewerLng,
        location_name: 'Moda',
        is_visible: true,
        radar_radius: 50,
        last_seen_at: recentIso,
      },
      // Peer ~120m away, coffee category
      {
        id: 'user-c',
        nickname: 'Deniz Arslan',
        age: 26,
        gender: 'male',
        category: 'coffee',
        status_note: 'Kahve molası',
        latitude: viewerLat + 0.00108, // ~120m north
        longitude: viewerLng,
        district: 'Caferağa',
        is_visible: true,
        last_seen_at: recentIso,
      },
      // Hidden user (must be excluded)
      {
        id: 'user-hidden',
        full_name: 'Gizli Kişi',
        latitude: viewerLat,
        longitude: viewerLng,
        is_visible: false,
        last_seen_at: recentIso,
      },
      // Too far (~12 km away, excluded at 5 km)
      {
        id: 'user-far',
        full_name: 'Uzak Kullanıcı',
        latitude: viewerLat + 0.11,
        longitude: viewerLng,
        is_visible: true,
        last_seen_at: recentIso,
      },
    ];

    // Category "Tümü" ('all') at 5 km -> sees BOTH user-b (0m) and user-c (~120m), sorted closest first
    const allNearby = filterAndMapNearbyProfileRows(rows, {
      currentUserId: 'user-a',
      viewerLat,
      viewerLng,
      radiusMeters: 5000,
      categoryFilter: 'all',
      nowMs: now,
    });

    assert.equal(allNearby.length, 2);
    assert.equal(allNearby[0].id, 'user-b');
    assert.equal(allNearby[0].firstName, 'Selin Kaya');
    assert.equal(allNearby[0].serverDistanceMeters, 0);
    assert.equal(allNearby[0].areaLabel, 'Moda');
    assert.equal(allNearby[1].id, 'user-c');
    assert.ok(allNearby[1].serverDistanceMeters >= 110 && allNearby[1].serverDistanceMeters <= 130);

    // Narrowing to 50 m -> only user-b
    const sameVenue = filterAndMapNearbyProfileRows(rows, {
      currentUserId: 'user-a',
      viewerLat,
      viewerLng,
      radiusMeters: 50,
      categoryFilter: 'all',
      nowMs: now,
    });
    assert.equal(sameVenue.length, 1);
    assert.equal(sameVenue[0].id, 'user-b');

    // Filtering to 'coffee' -> only user-c
    const coffeeOnly = filterAndMapNearbyProfileRows(rows, {
      currentUserId: 'user-a',
      viewerLat,
      viewerLng,
      radiusMeters: 5000,
      categoryFilter: 'coffee',
      nowMs: now,
    });
    assert.equal(coffeeOnly.length, 1);
    assert.equal(coffeeOnly[0].id, 'user-c');
  });

  test('parses missing column errors from PostgREST and Postgres messages', () => {
    assert.equal(
      parseMissingColumnFromPostgrestError(
        "Could not find the 'radar_radius' column of 'profiles' in the schema cache"
      ),
      'radar_radius'
    );
    assert.equal(
      parseMissingColumnFromPostgrestError('column profiles.full_name does not exist'),
      'full_name'
    );
    assert.equal(parseMissingColumnFromPostgrestError('permission denied for table profiles'), null);
  });
});
