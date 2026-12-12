import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PRESENCE_ACTIVE_WINDOW_MS,
  filterAndMapNearbyProfileRows,
  formatApproximateDistanceLabel,
  isPresenceRecentlyActive,
  mapNearbyUsersRpcRows,
  normalizeRadiusMeters,
  parseMissingColumnFromPostgrestError,
  type NearbyUserRpcRow,
  type RawSupabaseProfileRow,
} from './radarDiscoveryService';
import { getDiscoveryQueue } from './radarService';
import type { CurrentUserProfile } from '../types/radar';

const dummyViewer: CurrentUserProfile = {
  id: 'user-a',
  firstName: 'İbrahim',
  lastInitial: '',
  photos: [],
  intent: 'coffee',
  liveNote: '',
  isVerified: true,
  onboardingCompleted: true,
  locationPermissionGranted: true,
};

describe('radarDiscoveryService — PostGIS RPC mapping, distance formatting & category filtering', () => {
  test('maps all radius options consistently to meters', () => {
    assert.equal(normalizeRadiusMeters(50), 50);
    assert.equal(normalizeRadiusMeters(150), 150);
    assert.equal(normalizeRadiusMeters(300), 300);
    assert.equal(normalizeRadiusMeters(500), 500);
    assert.equal(normalizeRadiusMeters(1000), 1000);
    assert.equal(normalizeRadiusMeters(5000), 5000);
    assert.equal(normalizeRadiusMeters(1), 1000);
    assert.equal(normalizeRadiusMeters(5), 5000);
    assert.equal(normalizeRadiusMeters(null), 500);
  });

  test('formats approximate distances strictly according to Turkish RPC spec', () => {
    assert.equal(formatApproximateDistanceLabel(0), '50m içinde');
    assert.equal(formatApproximateDistanceLabel(49.4), '50m içinde');
    assert.equal(formatApproximateDistanceLabel(50), '50 m');
    assert.equal(formatApproximateDistanceLabel(124), '124 m');
    assert.equal(formatApproximateDistanceLabel(999), '999 m');
    assert.equal(formatApproximateDistanceLabel(1000), '1.0 km');
    assert.equal(formatApproximateDistanceLabel(1520), '1.5 km');
    assert.equal(formatApproximateDistanceLabel(4860), '4.9 km');
  });

  test('maps get_nearby_users RPC rows and NEVER drops users under "Tümü" even when category/bio/age/nickname are null', () => {
    const rpcRows: NearbyUserRpcRow[] = [
      {
        user_id: 'user-a',
        nickname: 'İbrahim',
        profession: 'Kurucu',
        distance_meters: 0,
        updated_at: '2026-12-12T12:00:00.000Z',
      },
      {
        user_id: 'user-b',
        nickname: 'Selin Kaya',
        profession: 'Ürün Tasarımcısı',
        distance_meters: 12.4,
        updated_at: '2026-12-12T12:00:00.000Z',
      },
      {
        user_id: 'user-c',
        nickname: null,
        profession: null,
        distance_meters: 184.6,
        updated_at: null,
      },
      {
        user_id: 'user-d',
        nickname: 'Emre Demir',
        profession: 'Yazılım Geliştirici',
        distance_meters: 1520,
        updated_at: '2026-12-12T11:55:00.000Z',
      },
    ];

    const profileMap = new Map<string, RawSupabaseProfileRow>([
      [
        'user-d',
        {
          id: 'user-d',
          nickname: 'Emre Demir',
          category: 'coffee',
          status_note: 'Filtre kahve molası',
        },
      ],
    ]);

    const mapped = mapNearbyUsersRpcRows(rpcRows, {
      currentUserId: 'user-a',
      profileById: profileMap,
    });

    assert.equal(mapped.length, 3);
    assert.equal(mapped[0].id, 'user-b');
    assert.equal(mapped[0].firstName, 'Selin Kaya');
    assert.equal(mapped[0].occupation, 'Ürün Tasarımcısı');
    assert.equal(mapped[1].id, 'user-c');
    assert.equal(mapped[1].firstName, 'Kullanıcı');
    assert.equal(mapped[1].occupation, undefined);
    assert.equal(mapped[2].id, 'user-d');

    // Under "Tümü" ('all'), EVERY returned RPC row must appear in discoveryQueue
    const queueAll = getDiscoveryQueue(mapped, {
      user: dummyViewer,
      isVisible: true,
      blindZones: [],
      radiusMeters: 5000,
      intentFilter: 'all',
      passedIds: [],
      wavedIds: [],
      matchedProfileIds: [],
      blockedIds: [],
    });

    assert.equal(queueAll.length, 3);
    assert.equal(queueAll[0].displayName, 'Selin Kaya');
    assert.equal(queueAll[0].distanceLabel, '50m içinde');
    assert.equal(queueAll[1].displayName, 'Kullanıcı');
    assert.equal(queueAll[1].distanceLabel, '185 m');
    assert.equal(queueAll[2].displayName, 'Emre Demir');
    assert.equal(queueAll[2].distanceLabel, '1.5 km');

    // When filtering by specific category 'coffee', only user-d with explicit coffee category matches
    const queueCoffee = getDiscoveryQueue(mapped, {
      user: dummyViewer,
      isVisible: true,
      blindZones: [],
      radiusMeters: 5000,
      intentFilter: 'coffee',
      passedIds: [],
      wavedIds: [],
      matchedProfileIds: [],
      blockedIds: [],
    });
    assert.equal(queueCoffee.length, 1);
    assert.equal(queueCoffee[0].id, 'user-d');
  });

  test('evaluates presence recency in UTC with a generous 30-minute window', () => {
    const now = Date.UTC(2026, 11, 12, 12, 0, 0);
    assert.equal(
      isPresenceRecentlyActive(new Date(now - 5 * 60 * 1000).toISOString(), null, now),
      true
    );
    assert.equal(
      isPresenceRecentlyActive(new Date(now - 35 * 60 * 1000).toISOString(), null, now),
      false
    );
    assert.equal(PRESENCE_ACTIVE_WINDOW_MS, 30 * 60 * 1000);
  });

  test('filters legacy rows accurately and parses missing column PostgREST errors', () => {
    const now = Date.UTC(2026, 11, 12, 12, 0, 0);
    const recentIso = new Date(now - 10_000).toISOString();
    const res = filterAndMapNearbyProfileRows(
      [
        {
          id: 'user-b',
          full_name: 'Selin Kaya',
          latitude: 40.9869,
          longitude: 29.0258,
          is_visible: true,
          category: 'cowork',
          last_seen_at: recentIso,
        },
      ],
      {
        currentUserId: 'user-a',
        viewerLat: 40.9869,
        viewerLng: 29.0258,
        radiusMeters: 5000,
        categoryFilter: 'all',
        nowMs: now,
      }
    );
    assert.equal(res.length, 1);
    assert.equal(
      parseMissingColumnFromPostgrestError(
        "Could not find the 'radar_radius' column of 'profiles' in the schema cache"
      ),
      'radar_radius'
    );
  });
});
