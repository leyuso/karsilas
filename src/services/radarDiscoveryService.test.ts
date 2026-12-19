import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PRESENCE_ACTIVE_WINDOW_MS,
  PRESENCE_HEARTBEAT_INTERVAL_MS,
  collectRadarProfileIdsNeedingEnrichment,
  filterAndMapNearbyProfileRows,
  formatApproximateDistanceLabel,
  formatNearbyActiveCountBadge,
  formatRadarDistanceLabel,
  getDistanceBandLabel,
  isBlindZoneError,
  isLocationRpcThrottled,
  isPresenceRecentlyActive,
  isRadarClosedError,
  isValidPersistablePhotoUrl,
  mapNearbyUsersRpcRows,
  normalizeDistanceBand,
  normalizeRadarScope,
  normalizeRadiusMeters,
  parseMissingColumnFromPostgrestError,
  parseNearbyActiveCountRpcResult,
  radarScopeToRadiusMeters,
  resolveAvatarUrl,
  sanitizeProfilePhotoUrls,
  type NearbyUserRpcRow,
} from './radarDiscoveryService';
import {
  MAX_PROFILE_PHOTO_BYTES,
  extractTurkishRpcError,
  parseAccountStatusRpcResult,
  validateProfilePhotoFile,
} from './betaSupabaseService';
import { SUPABASE_CLIENT_URL as SUPABASE_URL } from '../lib/supabase';
import { getDiscoveryQueue } from './radarService';
import { RADAR_SCOPE_OPTIONS, type CurrentUserProfile } from '../types/radar';
import {
  OSM_GEOCODE_MIN_DISTANCE_METERS,
  OSM_GEOCODE_MIN_INTERVAL_MS,
  parseCityAndDistrictFromNominatim,
  shouldRefreshOsmGeocode,
} from './locationService';
import { TURKISH_CITIES, normalizeTurkishCityName } from '../constants/turkishCities';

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

describe('radarDiscoveryService — V2 Distance Bands, Privacy RPC Mapping & Category Filtering', () => {
  test('normalizes the 3 fixed V2 distance bands and rejects wide/5km', () => {
    assert.equal(normalizeDistanceBand('very_close'), 'very_close');
    assert.equal(normalizeDistanceBand('nearby'), 'nearby');
    assert.equal(normalizeDistanceBand('area'), 'area');
    assert.equal(normalizeDistanceBand('wide'), 'nearby');
    assert.equal(normalizeDistanceBand(150), 'very_close');
    assert.equal(normalizeDistanceBand(500), 'nearby');
    assert.equal(normalizeDistanceBand(1000), 'area');
    assert.equal(normalizeDistanceBand(null), 'nearby');

    assert.equal(getDistanceBandLabel('very_close'), 'Çok yakında');
    assert.equal(getDistanceBandLabel('nearby'), 'Yakın çevrede');
    assert.equal(getDistanceBandLabel('area'), 'Türkiye Geneli');

    assert.equal(normalizeRadiusMeters(50), 50);
    assert.equal(normalizeRadiusMeters(150), 150);
    assert.equal(normalizeRadiusMeters(300), 300);
    assert.equal(normalizeRadiusMeters(500), 500);
    assert.equal(normalizeRadiusMeters(1000), 1000);
    assert.equal(normalizeRadiusMeters(5000), 1000);
    assert.equal(normalizeRadiusMeters(null), 500);
  });

  test('maps coarse distance band labels without exposing exact meter distances on cards', () => {
    assert.equal(formatApproximateDistanceLabel(0), 'Çok yakında');
    assert.equal(formatApproximateDistanceLabel(120), 'Çok yakında');
    assert.equal(formatApproximateDistanceLabel(350), 'Yakın çevrede');
    assert.equal(formatApproximateDistanceLabel(900), 'Türkiye Geneli');
    assert.equal(formatApproximateDistanceLabel('very_close'), 'Çok yakında');
    assert.equal(formatApproximateDistanceLabel('nearby'), 'Yakın çevrede');
    assert.equal(formatApproximateDistanceLabel('area'), 'Türkiye Geneli');
  });

  test('detects server Radar closed and silent update_user_location throttle responses cleanly', () => {
    assert.equal(isRadarClosedError('Radar kapalı'), true);
    assert.equal(isRadarClosedError('Radar suresi doldu'), true);
    assert.equal(isRadarClosedError('Network timeout'), false);

    assert.equal(isLocationRpcThrottled({ ok: true, throttled: true }), true);
    assert.equal(isLocationRpcThrottled([{ ok: true, throttled: true }]), true);
    assert.equal(isLocationRpcThrottled({ ok: true, throttled: false }), false);
    assert.equal(isLocationRpcThrottled({ ok: false, throttled: true }), false);
    assert.equal(isLocationRpcThrottled(null), false);
  });

  test('maps V2 get_nearby_profiles RPC fields with coarse distance bands and filters categories accurately', () => {
    const rpcRows: NearbyUserRpcRow[] = [
      {
        user_id: 'user-a',
        nickname: 'İbrahim',
        age: 29,
        profession: 'Kurucu',
        distance_band: 'very_close',
        updated_at: '2026-12-12T12:00:00.000Z',
      },
      {
        user_id: 'user-b',
        nickname: 'Bilal Yalçın',
        age: 24,
        profession: 'Öğrenci',
        bio: 'Şu an yakın çevrede sohbete açığım.',
        category: 'coffee',
        avatar_url: 'https://example.com/bilal.jpg',
        distance_band: 'very_close',
        updated_at: '2026-12-12T12:00:00.000Z',
      },
      {
        user_id: 'user-c',
        nickname: null,
        age: null,
        profession: null,
        bio: null,
        category: null,
        avatar_url: null,
        distance_band: 'nearby',
        updated_at: null,
      },
      {
        user_id: 'user-d',
        nickname: 'Emre Demir',
        age: 31,
        profession: 'Yazılımcı',
        bio: 'Ortak çalışma masası arıyorum.',
        category: 'cowork',
        avatar_url: null,
        distance_band: 'area',
        updated_at: '2026-12-12T11:55:00.000Z',
      },
    ];

    const mapped = mapNearbyUsersRpcRows(rpcRows, {
      currentUserId: 'user-a',
    });

    assert.equal(mapped.length, 3);
    assert.equal(mapped[0].id, 'user-b');
    assert.equal(mapped[0].firstName, 'Bilal Yalçın');
    assert.equal(mapped[0].age, 24);
    assert.equal(mapped[0].occupation, 'Öğrenci');
    assert.equal(mapped[0].liveNote, 'Şu an yakın çevrede sohbete açığım.');
    assert.equal(mapped[0].intent, 'coffee');
    assert.equal(mapped[0].hasExplicitCategory, true);
    assert.equal(mapped[0].distanceBand, 'very_close');
    assert.equal(mapped[0].photos[0].src, 'https://example.com/bilal.jpg');

    assert.equal(mapped[1].id, 'user-c');
    assert.equal(mapped[1].firstName, 'Kullanıcı');
    assert.equal(mapped[1].age, undefined);
    assert.equal(mapped[1].occupation, undefined);
    assert.equal(mapped[1].hasExplicitCategory, false);
    assert.equal(mapped[1].distanceBand, 'nearby');

    assert.equal(mapped[2].id, 'user-d');
    assert.equal(mapped[2].intent, 'cowork');
    assert.equal(mapped[2].distanceBand, 'area');

    // Under "Tümü" ('all') with 'area' band, all 3 coarse bands appear with Turkish band labels
    const queueAll = getDiscoveryQueue(mapped, {
      user: dummyViewer,
      isVisible: true,
      blindZones: [],
      distanceBand: 'area',
      intentFilter: 'all',
      passedIds: [],
      wavedIds: [],
      matchedProfileIds: [],
      blockedIds: [],
    });

    assert.equal(queueAll.length, 3);
    assert.equal(queueAll[0].displayName, 'Bilal Yalçın');
    assert.equal(queueAll[0].age, 24);
    assert.equal(queueAll[0].distanceLabel, 'Çok yakında');
    assert.equal(queueAll[1].displayName, 'Kullanıcı');
    assert.equal(queueAll[1].distanceLabel, 'Yakın çevrede');
    assert.equal(queueAll[2].displayName, 'Emre Demir');
    assert.equal(queueAll[2].distanceLabel, 'Türkiye Geneli');

    // Specific category filter ('coffee') matches Bilal Yalçın only
    const queueCoffee = getDiscoveryQueue(mapped, {
      user: dummyViewer,
      isVisible: true,
      blindZones: [],
      distanceBand: 'area',
      intentFilter: 'coffee',
      passedIds: [],
      wavedIds: [],
      matchedProfileIds: [],
      blockedIds: [],
    });
    assert.equal(queueCoffee.length, 1);
    assert.equal(queueCoffee[0].id, 'user-b');

    // Specific category filter ('cowork') matches Emre Demir only
    const queueCowork = getDiscoveryQueue(mapped, {
      user: dummyViewer,
      isVisible: true,
      blindZones: [],
      distanceBand: 'area',
      intentFilter: 'cowork',
      passedIds: [],
      wavedIds: [],
      matchedProfileIds: [],
      blockedIds: [],
    });
    assert.equal(queueCowork.length, 1);
    assert.equal(queueCowork[0].id, 'user-d');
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

  test('maps coordinate-free profile rows accurately and parses missing column PostgREST errors', () => {
    const now = Date.UTC(2026, 11, 12, 12, 0, 0);
    const recentIso = new Date(now - 10_000).toISOString();
    const res = filterAndMapNearbyProfileRows(
      [
        {
          id: 'user-b',
          full_name: 'Selin Kaya',
          is_visible: true,
          category: 'cowork',
          distance_band: 'nearby',
          last_seen_at: recentIso,
        },
      ],
      {
        currentUserId: 'user-a',
        selectedBand: 'area',
        categoryFilter: 'all',
        nowMs: now,
      }
    );
    assert.equal(res.length, 1);
    assert.equal(res[0].distanceBand, 'nearby');
    assert.equal(
      parseMissingColumnFromPostgrestError(
        "Could not find the 'radar_radius' column of 'profiles' in the schema cache"
      ),
      'radar_radius'
    );
  });

  test('strictly rejects temporary blob: and base64 data: URLs while keeping up to 3 permanent Storage URLs', () => {
    assert.equal(isValidPersistablePhotoUrl('blob:https://app.karsilas.com/abc-123'), false);
    assert.equal(isValidPersistablePhotoUrl('data:image/jpeg;base64,/9j/4AAQSkZJRg=='), false);
    assert.equal(isValidPersistablePhotoUrl('data:image/svg+xml;utf8,<svg/>'), false);
    assert.equal(isValidPersistablePhotoUrl(''), false);
    assert.equal(isValidPersistablePhotoUrl('   '), false);
    assert.equal(
      isValidPersistablePhotoUrl(
        'https://xyz.supabase.co/storage/v1/object/public/avatars/uid/avatar-1.jpg'
      ),
      true
    );

    const sanitized = sanitizeProfilePhotoUrls(
      [
        'blob:https://app.karsilas.com/dead-slot',
        'https://xyz.supabase.co/storage/v1/object/public/avatars/uid/p1.jpg',
        'data:image/png;base64,iVBORw0KGgo=',
        'https://xyz.supabase.co/storage/v1/object/public/avatars/uid/p2.jpg',
        'https://xyz.supabase.co/storage/v1/object/public/avatars/uid/p1.jpg',
        'https://xyz.supabase.co/storage/v1/object/public/avatars/uid/p3.jpg',
        'https://xyz.supabase.co/storage/v1/object/public/avatars/uid/p4.jpg',
      ],
      'https://xyz.supabase.co/storage/v1/object/public/avatars/uid/fallback.jpg'
    );

    assert.deepEqual(sanitized, [
      `${SUPABASE_URL}/storage/v1/object/public/avatars/uid/p1.jpg`,
      `${SUPABASE_URL}/storage/v1/object/public/avatars/uid/p2.jpg`,
      `${SUPABASE_URL}/storage/v1/object/public/avatars/uid/p3.jpg`,
    ]);

    const fallbackOnly = sanitizeProfilePhotoUrls(
      ['blob:https://dead.local/1'],
      'https://xyz.supabase.co/storage/v1/object/public/avatars/uid/cover.jpg'
    );
    assert.deepEqual(fallbackOnly, [
      `${SUPABASE_URL}/storage/v1/object/public/avatars/uid/cover.jpg`,
    ]);
  });

  test('resolveAvatarUrl repairs malformed Storage domains, resolves relative paths, and rejects blob/data URLs', () => {
    const expectedCanonical = `${SUPABASE_URL}/storage/v1/object/public/avatars/user-42/avatar-123.jpg`;

    assert.equal(resolveAvatarUrl(null), null);
    assert.equal(resolveAvatarUrl(undefined), null);
    assert.equal(resolveAvatarUrl(''), null);
    assert.equal(resolveAvatarUrl('   '), null);
    assert.equal(resolveAvatarUrl('blob:https://app.karsilas.com/dead-blob'), null);
    assert.equal(resolveAvatarUrl('data:image/svg+xml;utf8,<svg/>'), null);

    assert.equal(
      resolveAvatarUrl(
        'https://wrong-project.supabase.co/storage/v1/object/public/avatars/user-42/avatar-123.jpg'
      ),
      expectedCanonical
    );

    assert.equal(resolveAvatarUrl('user-42/avatar-123.jpg'), expectedCanonical);

    assert.equal(
      resolveAvatarUrl('https://cdn.example.com/portraits/a.jpg'),
      'https://cdn.example.com/portraits/a.jpg'
    );
  });

  test('maps multi-photo arrays and avatar_url from V2 RPC rows while stripping dead blob URLs', () => {
    const mapped = mapNearbyUsersRpcRows(
      [
        {
          user_id: 'user-photo',
          nickname: 'Bilal Yalçın',
          age: 24,
          profession: 'Öğrenci',
          bio: 'Kahve eşliğinde sohbet.',
          category: 'coffee',
          avatar_url: 'https://old-domain.supabase.co/storage/v1/object/public/avatars/b/cover.jpg',
          photos: [
            'blob:https://stale-device/slot-0',
            'https://old-domain.supabase.co/storage/v1/object/public/avatars/b/cover.jpg',
            'b/second.jpg',
          ],
          distance_band: 'very_close',
        },
      ],
      { currentUserId: 'viewer-1' }
    );

    assert.equal(mapped.length, 1);
    assert.equal(mapped[0].photos.length, 2);
    assert.equal(
      mapped[0].photos[0].src,
      `${SUPABASE_URL}/storage/v1/object/public/avatars/b/cover.jpg`
    );
    assert.equal(
      mapped[0].photos[1].src,
      `${SUPABASE_URL}/storage/v1/object/public/avatars/b/second.jpg`
    );
  });

  test('parses nearby active count RPC integer and formats Turkish local-area badge states', () => {
    assert.equal(parseNearbyActiveCountRpcResult(4), 4);
    assert.equal(parseNearbyActiveCountRpcResult('7'), 7);
    assert.equal(parseNearbyActiveCountRpcResult(0), 0);
    assert.equal(parseNearbyActiveCountRpcResult(-3), 0);
    assert.equal(parseNearbyActiveCountRpcResult(null), null);
    assert.equal(parseNearbyActiveCountRpcResult({ invalid: true }), null);

    assert.deepEqual(
      formatNearbyActiveCountBadge({ count: 4, permissionState: 'granted' }),
      {
        visible: true,
        tone: 'active',
        label: 'Çevrende 4 kişi aktif',
      }
    );

    assert.deepEqual(
      formatNearbyActiveCountBadge({ count: 0, permissionState: 'granted' }),
      {
        visible: true,
        tone: 'empty',
        label: 'Çevrende 0 kişi aktif',
      }
    );

    assert.deepEqual(
      formatNearbyActiveCountBadge({ count: null, permissionState: 'prompt' }),
      {
        visible: true,
        tone: 'prompt',
        label: 'Çevrendekileri görmek için konum izni ver',
      }
    );

    assert.deepEqual(
      formatNearbyActiveCountBadge({ count: null, permissionState: 'prompt', scope: 'turkey' }),
      {
        visible: false,
        tone: 'empty',
        label: '',
      }
    );

    assert.deepEqual(
      formatNearbyActiveCountBadge({ count: 5, permissionState: 'prompt', scope: 'turkey' }),
      {
        visible: true,
        tone: 'active',
        label: 'Türkiye genelinde 5 kişi',
      }
    );
  });

  test('uses 5-minute foreground refresh interval and maps wrapped SETOF jsonb rows cleanly', () => {
    assert.equal(PRESENCE_HEARTBEAT_INTERVAL_MS, 5 * 60 * 1000);

    const jsonbRows: NearbyUserRpcRow[] = [
      {
        id: 'user-null-cat',
        nickname: 'Deniz',
        age: 26,
        profession: 'Mimar',
        bio: 'Moda sahildeyim.',
        category: null,
        avatar_url: null,
        distance_band: 'very_close',
        last_seen: '2026-12-13T09:50:00.000Z',
      },
      {
        get_nearby_profiles: {
          id: 'user-wrapped-empty-cat',
          nickname: 'Selin',
          age: 27,
          category: '',
          distance_band: 'nearby',
          last_seen: '2026-12-13T09:51:00.000Z',
        },
      },
    ];

    const mapped = mapNearbyUsersRpcRows(jsonbRows, { currentUserId: 'user-a' });
    assert.equal(mapped.length, 2);
    assert.equal(mapped[0].id, 'user-null-cat');
    assert.equal(mapped[0].firstName, 'Deniz');
    assert.equal(mapped[1].id, 'user-wrapped-empty-cat');
    assert.equal(mapped[1].firstName, 'Selin');

    const allQueue = getDiscoveryQueue(mapped, {
      user: dummyViewer,
      isVisible: true,
      blindZones: [],
      distanceBand: 'area',
      intentFilter: 'all',
      passedIds: [],
      wavedIds: [],
      matchedProfileIds: [],
      blockedIds: [],
    });
    assert.equal(allQueue.length, 2);

    const coffeeQueue = getDiscoveryQueue(mapped, {
      user: dummyViewer,
      isVisible: true,
      blindZones: [],
      distanceBand: 'area',
      intentFilter: 'coffee',
      passedIds: [],
      wavedIds: [],
      matchedProfileIds: [],
      blockedIds: [],
    });
    assert.equal(coffeeQueue.length, 0);
  });

  test('defaults Radar scopes to turkey, uses renamed Turkish labels, and formats active/passive distances cleanly', () => {
    assert.deepEqual(
      RADAR_SCOPE_OPTIONS.map((o) => ({ id: o.id, label: o.label })),
      [
        { id: 'turkey', label: 'Türkiye genelinde' },
        { id: 'near_5km', label: 'Yakın çevrende' },
        { id: 'near_500m', label: 'Çok yakınında' },
      ]
    );

    assert.equal(normalizeRadarScope('near_500m'), 'near_500m');
    assert.equal(normalizeRadarScope('Çok yakınında'), 'near_500m');
    assert.equal(normalizeRadarScope('Çok Yakında'), 'near_500m');
    assert.equal(normalizeRadarScope('near_5km'), 'near_5km');
    assert.equal(normalizeRadarScope('Yakın Çevre'), 'near_5km');
    assert.equal(normalizeRadarScope('Yakın çevrende'), 'near_5km');
    assert.equal(normalizeRadarScope('Yakın Çevrede'), 'near_5km');
    assert.equal(normalizeRadarScope('turkey'), 'turkey');
    assert.equal(normalizeRadarScope('Türkiye Geneli'), 'turkey');
    assert.equal(normalizeRadarScope('Türkiye genelinde'), 'turkey');
    assert.equal(normalizeRadarScope('invalid'), 'turkey');
    assert.equal(normalizeRadarScope(null), 'turkey');

    assert.equal(radarScopeToRadiusMeters('near_500m'), 500);
    assert.equal(radarScopeToRadiusMeters('near_5km'), 5000);
    assert.equal(radarScopeToRadiusMeters('turkey'), 2000000);

    assert.equal(
      formatRadarDistanceLabel({ distanceMeters: 320, scope: 'near_500m', isOnline: true }),
      '~320 m'
    );
    assert.equal(
      formatRadarDistanceLabel({
        distanceMeters: 150,
        district: 'Moda',
        scope: 'near_500m',
        isOnline: true,
      }),
      '~150 m · Moda'
    );
    assert.equal(
      formatRadarDistanceLabel({ distanceMeters: 1840, scope: 'near_5km', isOnline: true }),
      '1.8 km'
    );
    assert.equal(
      formatRadarDistanceLabel({
        distanceMeters: null,
        city: 'İstanbul',
        district: 'Kadıköy',
        scope: 'turkey',
        isOnline: false,
      }),
      'İstanbul'
    );
    assert.equal(
      formatRadarDistanceLabel({
        distanceMeters: null,
        city: null,
        district: 'Kadıköy',
        scope: 'turkey',
        isOnline: false,
      }),
      'Kadıköy'
    );
    assert.equal(
      formatRadarDistanceLabel({
        distanceMeters: null,
        city: null,
        district: null,
        scope: 'turkey',
        isOnline: false,
      }),
      ''
    );
    assert.equal(
      formatRadarDistanceLabel({
        distanceMeters: 0,
        city: '',
        district: '',
        scope: 'turkey',
        isOnline: false,
      }),
      ''
    );

    assert.equal(isBlindZoneError('Kör bölge içindesin, konumun gizli'), true);
    assert.equal(isBlindZoneError('in_blind_zone'), true);
    assert.equal(isBlindZoneError('Network timeout'), false);
  });

  test('preserves backend active-first ordering and renders passive users without GPS/visibility in turkey scope', () => {
    const mapped = mapNearbyUsersRpcRows(
      [
        {
          user_id: 'peer-active-far',
          display_name: 'Ayşe Yılmaz',
          age: 27,
          gender: 'female',
          category: 'coffee',
          status_note: 'Sahilde yürüyüşteyim',
          city: 'İstanbul',
          district: 'Beşiktaş',
          cover_photo: 'https://cdn.example.com/ayse.jpg',
          is_online: true,
          last_seen_at: '2026-12-15T10:00:00.000Z',
          distance_meters: 3200,
          has_chatted_before: true,
          previous_chat_notice: 'Bu kişiyle daha önce eşleştin ve konuştun',
        },
        {
          user_id: 'peer-passive-district',
          display_name: 'Kerem Demir',
          age: 30,
          gender: 'male',
          category: 'cowork',
          status_note: 'Çankaya tarafındayım',
          city: null,
          district: 'Çankaya',
          cover_photo: null,
          is_online: false,
          last_seen_at: '2026-11-01T10:00:00.000Z',
          distance_meters: null,
          has_chatted_before: false,
          previous_chat_notice: null,
        },
        {
          user_id: 'peer-passive-empty-district',
          display_name: null,
          age: null,
          gender: null,
          category: null,
          status_note: null,
          city: null,
          district: null,
          cover_photo: null,
          is_online: false,
          last_seen_at: null,
          distance_meters: null,
          has_chatted_before: false,
          previous_chat_notice: null,
        },
      ],
      { currentUserId: 'viewer-1', requestedScope: 'turkey' }
    );

    assert.equal(mapped.length, 3);
    assert.deepEqual(
      mapped.map((m) => m.id),
      ['peer-active-far', 'peer-passive-district', 'peer-passive-empty-district']
    );

    // When location toggle is OFF (isVisible: false), NO Radar cards are rendered even in turkey scope
    const hiddenQueue = getDiscoveryQueue(mapped, {
      user: dummyViewer,
      isVisible: false,
      blindZones: [],
      radarScope: 'turkey',
      intentFilter: 'all',
      passedIds: [],
      wavedIds: [],
      matchedProfileIds: [],
      blockedIds: [],
    });
    assert.equal(hiddenQueue.length, 0);

    // When location toggle is ON (isVisible: true), turkey scope returns all active + passive cards in exact backend order
    const queue = getDiscoveryQueue(mapped, {
      user: dummyViewer,
      isVisible: true,
      blindZones: [],
      radarScope: 'turkey',
      intentFilter: 'all',
      passedIds: [],
      wavedIds: [],
      matchedProfileIds: [],
      blockedIds: [],
    });

    assert.equal(queue.length, 3);
    assert.deepEqual(
      queue.map((c) => c.id),
      ['peer-active-far', 'peer-passive-district', 'peer-passive-empty-district']
    );

    assert.equal(queue[0].displayName, 'Ayşe Yılmaz');
    assert.equal(queue[0].isOnline, true);
    assert.equal(queue[0].city, 'İstanbul');
    assert.equal(queue[0].formattedDistanceLabel, 'İstanbul');
    assert.equal(queue[0].hasChattedBefore, true);
    assert.equal(queue[0].previousChatNotice, 'Bu kişiyle daha önce eşleştin ve konuştun');
    assert.equal(queue[0].photos[0]?.src, 'https://cdn.example.com/ayse.jpg');

    assert.equal(queue[1].displayName, 'Kerem Demir');
    assert.equal(queue[1].isOnline, false);
    assert.equal(queue[1].district, 'Çankaya');
    // In turkey scope, show city ONLY — never fall back to district when city is empty
    assert.equal(queue[1].formattedDistanceLabel, '');

    assert.equal(queue[2].displayName, 'Kullanıcı');
    assert.equal(queue[2].isOnline, false);
    assert.equal(queue[2].age, undefined);
    // NEVER emit "Türkiye" when city and district are missing
    assert.equal(queue[2].formattedDistanceLabel, '');
    assert.equal(queue[2].hasChattedBefore, false);
    assert.equal(queue[2].previousChatNotice, null);
  });

  test('validates profile photo MIME type (JPEG/PNG/WebP only) and 5 MB limit', () => {
    assert.equal(validateProfilePhotoFile({ type: 'image/jpeg', size: 1024 }).valid, true);
    assert.equal(validateProfilePhotoFile({ type: 'image/png', size: 2_000_000 }).valid, true);
    assert.equal(
      validateProfilePhotoFile({ type: 'image/webp', size: MAX_PROFILE_PHOTO_BYTES }).valid,
      true
    );

    const gifRes = validateProfilePhotoFile({ type: 'image/gif', size: 500 });
    assert.equal(gifRes.valid, false);
    assert.match(gifRes.error ?? '', /JPEG|PNG|WebP/i);

    const largeRes = validateProfilePhotoFile({
      type: 'image/jpeg',
      size: MAX_PROFILE_PHOTO_BYTES + 1,
    });
    assert.equal(largeRes.valid, false);
    assert.match(largeRes.error ?? '', /5 MB/i);
  });

  test('parses check_my_account_status RPC payloads and maps Turkish RPC rate-limit errors cleanly', () => {
    const frozen = parseAccountStatusRpcResult({
      authenticated: true,
      account_state: 'FROZEN',
      has_profile: true,
      onboarding_completed: true,
      is_frozen: true,
      radar_scope: 'near_5km',
    });
    assert.equal(frozen?.account_state, 'FROZEN');
    assert.equal(frozen?.is_frozen, true);
    assert.equal(frozen?.radar_scope, 'near_5km');

    const onboarding = parseAccountStatusRpcResult([
      {
        authenticated: true,
        account_state: 'ONBOARDING_REQUIRED',
        has_profile: false,
        onboarding_completed: false,
        is_frozen: false,
        radar_scope: 'turkey',
      },
    ]);
    assert.equal(onboarding?.account_state, 'ONBOARDING_REQUIRED');
    assert.equal(onboarding?.radar_scope, 'turkey');

    assert.equal(
      extractTurkishRpcError(
        { message: 'Too many requests: rate limit exceeded' },
        'İşlem başarısız.'
      ),
      'Çok fazla deneme yaptın. Lütfen biraz bekleyip tekrar dene.'
    );
    assert.equal(
      extractTurkishRpcError(
        { message: 'Günlük istek limitine ulaştın.' },
        'İşlem başarısız.'
      ),
      'Günlük istek limitine ulaştın.'
    );
  });

  test('strictly filters nearby 500m and 5km scopes to active in-radius users and formats real distances', () => {
    const rows: NearbyUserRpcRow[] = [
      {
        user_id: 'peer-within-500m',
        display_name: 'Selin Kaya',
        age: 26,
        gender: 'female',
        category: 'coffee',
        status_note: 'Moda sahildeyim',
        city: 'İstanbul',
        district: 'Kadıköy',
        is_online: true,
        distance_meters: 150,
      },
      {
        user_id: 'peer-within-5km',
        display_name: 'Mert Can',
        age: 29,
        gender: 'male',
        category: 'walk',
        status_note: 'Fenerbahçe parkındayım',
        city: 'İstanbul',
        district: 'Fenerbahçe',
        is_online: true,
        distance_meters: 1840,
      },
      {
        user_id: 'peer-too-far',
        display_name: 'Deniz Ak',
        age: 28,
        gender: 'female',
        category: 'coffee',
        city: 'Ankara',
        district: 'Çankaya',
        is_online: true,
        distance_meters: 8200,
      },
      {
        user_id: 'peer-passive-near',
        display_name: 'Burak Yılmaz',
        age: 31,
        gender: 'male',
        category: 'cowork',
        city: 'İstanbul',
        district: 'Kadıköy',
        neighborhood: 'Moda Mahallesi',
        is_online: false,
        distance_meters: 120,
      },
    ];

    const near500 = mapNearbyUsersRpcRows(rows, {
      currentUserId: 'viewer-1',
      requestedScope: 'near_500m',
    });
    assert.deepEqual(
      near500.map((p) => p.id),
      ['peer-within-500m', 'peer-passive-near']
    );
    assert.equal(near500[0].formattedDistanceLabel, '~150 m · Kadıköy');
    assert.equal(near500[1].isOnline, false);
    assert.equal(near500[1].neighborhood, 'Moda');

    const near5k = mapNearbyUsersRpcRows(rows, {
      currentUserId: 'viewer-1',
      requestedScope: 'near_5km',
    });
    assert.deepEqual(
      near5k.map((p) => p.id),
      ['peer-within-500m', 'peer-within-5km', 'peer-passive-near']
    );
    assert.equal(near5k[1].formattedDistanceLabel, '1.8 km · Fenerbahçe');

    const queue5k = getDiscoveryQueue(near5k, {
      user: dummyViewer,
      isVisible: true,
      blindZones: [],
      radarScope: 'near_5km',
      intentFilter: 'all',
      passedIds: [],
      wavedIds: [],
      matchedProfileIds: [],
      blockedIds: [],
    });
    assert.deepEqual(
      queue5k.map((c) => c.id),
      ['peer-within-500m', 'peer-within-5km', 'peer-passive-near']
    );
    assert.equal(queue5k[2].isOnline, false);
    assert.equal(queue5k[2].neighborhood, 'Moda');
  });

  test('parses OSM Nominatim Turkish addresses and enforces 1 km / 30 min cache throttle', () => {
    const parsedIstanbul = parseCityAndDistrictFromNominatim({
      province: 'İstanbul İli',
      town: 'Kadıköy',
      suburb: 'Moda Mahallesi',
      country_code: 'tr',
    });
    assert.equal(parsedIstanbul.city, 'İstanbul');
    assert.equal(parsedIstanbul.district, 'Kadıköy');
    assert.equal(parsedIstanbul.neighborhood, 'Moda');
    assert.equal(parsedIstanbul.country_code, 'TR');

    const parsedIzmir = parseCityAndDistrictFromNominatim({
      state: 'Izmir Province',
      town: 'Bornova',
      country_code: 'tr',
    });
    assert.equal(parsedIzmir.city, 'İzmir');
    assert.equal(parsedIzmir.district, 'Bornova');
    assert.equal(parsedIzmir.country_code, 'TR');

    const parsedAnkara = parseCityAndDistrictFromNominatim({
      city: 'Ankara Büyükşehir Belediyesi',
      city_district: 'Çankaya',
      quarter: 'Kızılay',
      country_code: 'tr',
    });
    assert.equal(parsedAnkara.city, 'Ankara');
    assert.equal(parsedAnkara.district, 'Çankaya');
    assert.equal(parsedAnkara.neighborhood, 'Kızılay');

    const nowMs = 1_750_000_000_000;
    const cached = {
      lat: 40.9903,
      lng: 29.0291,
      city: 'İstanbul',
      district: 'Kadıköy',
      neighborhood: 'Moda',
      country_code: 'TR',
      timestamp: nowMs - 5 * 60 * 1000,
    };

    // Moved ~165m and only 5 min elapsed -> do NOT call Nominatim again
    assert.equal(
      shouldRefreshOsmGeocode(cached, 40.9918, 29.0291, nowMs),
      false
    );

    // Moved > 1 km -> refresh Nominatim
    assert.equal(
      shouldRefreshOsmGeocode(cached, 41.005, 29.0291, nowMs),
      true
    );

    // Same location but > 30 minutes elapsed -> refresh Nominatim
    assert.equal(
      shouldRefreshOsmGeocode(
        cached,
        40.9903,
        29.0291,
        cached.timestamp + OSM_GEOCODE_MIN_INTERVAL_MS + 1000
      ),
      true
    );
    assert.equal(OSM_GEOCODE_MIN_DISTANCE_METERS, 1000);
    assert.equal(OSM_GEOCODE_MIN_INTERVAL_MS, 30 * 60 * 1000);
  });

  test('includes all 81 official Turkish provinces and normalizes province variants', () => {
    assert.equal(TURKISH_CITIES.length, 81);
    assert.equal(new Set(TURKISH_CITIES).size, 81);
    assert.equal(TURKISH_CITIES[0], 'Adana');
    assert.equal(TURKISH_CITIES[TURKISH_CITIES.length - 1], 'Zonguldak');

    assert.equal(normalizeTurkishCityName('İstanbul İli'), 'İstanbul');
    assert.equal(normalizeTurkishCityName('Istanbul'), 'İstanbul');
    assert.equal(normalizeTurkishCityName('İzmir Province'), 'İzmir');
    assert.equal(normalizeTurkishCityName('Icel'), 'Mersin');
    assert.equal(normalizeTurkishCityName('Afyon'), 'Afyonkarahisar');
    assert.equal(normalizeTurkishCityName('Türkiye'), null);
    assert.equal(normalizeTurkishCityName(''), null);
  });

  test('propagates avatar_id from Radar RPC rows to DiscoveryCardProfile when cover_photo is absent', () => {
    const mapped = mapNearbyUsersRpcRows(
      [
        {
          user_id: 'peer-svg-avatar',
          display_name: 'Deniz',
          age: 26,
          gender: 'female',
          category: 'coffee',
          status_note: 'Sahilde yürüyüş',
          city: 'İzmir',
          district: 'Karşıyaka',
          cover_photo: null,
          avatar_id: 'preset_woman_2',
          is_online: true,
          distance_meters: 250,
        },
        {
          user_id: 'peer-no-photo-no-avatar',
          display_name: 'Kaan',
          age: 28,
          gender: 'male',
          category: 'walk',
          city: 'İstanbul',
          cover_photo: null,
          avatar_id: null,
          is_online: true,
          distance_meters: 310,
        },
      ],
      { currentUserId: 'viewer-1', requestedScope: 'near_500m' }
    );

    assert.equal(mapped.length, 2);
    assert.equal(mapped[0].avatarId, 'preset_woman_2');
    assert.equal(mapped[1].avatarId, null);

    const queue = getDiscoveryQueue(mapped, {
      user: dummyViewer,
      isVisible: true,
      blindZones: [],
      radarScope: 'near_500m',
      intentFilter: 'all',
      passedIds: [],
      wavedIds: [],
      matchedProfileIds: [],
      blockedIds: [],
    });

    assert.equal(queue.length, 2);
    assert.equal(queue[0].avatarId, 'preset_woman_2');
    assert.equal(queue[1].avatarId, null);
  });

  test('normalizes multi-photo galleries from photo_urls, Postgres array literals, objects, and profileById enrichment alongside profession', () => {
    const pgLiteral = `{"${SUPABASE_URL}/storage/v1/object/public/avatars/u1/p1.jpg","${SUPABASE_URL}/storage/v1/object/public/avatars/u1/p2.jpg","${SUPABASE_URL}/storage/v1/object/public/avatars/u1/p3.jpg"}`;
    const fromPg = sanitizeProfilePhotoUrls(pgLiteral, null, 3);
    assert.equal(fromPg.length, 3);
    assert.equal(fromPg[1], `${SUPABASE_URL}/storage/v1/object/public/avatars/u1/p2.jpg`);

    const fromObjects = sanitizeProfilePhotoUrls(
      [
        { url: `${SUPABASE_URL}/storage/v1/object/public/avatars/u2/a.jpg` },
        { src: `${SUPABASE_URL}/storage/v1/object/public/avatars/u2/b.jpg` },
      ],
      null,
      3
    );
    assert.equal(fromObjects.length, 2);

    const leanRpcRows: NearbyUserRpcRow[] = [
      {
        user_id: 'peer-lean',
        display_name: 'Selin Kaya',
        age: 27,
        gender: 'female',
        category: 'coffee',
        status_note: 'Sahilde kahve',
        city: 'İstanbul',
        district: 'Kadıköy',
        cover_photo: `${SUPABASE_URL}/storage/v1/object/public/avatars/selin/1.jpg`,
      },
      {
        user_id: 'peer-complete',
        display_name: 'Mert',
        age: 30,
        gender: 'male',
        profession: 'Mimar',
        category: 'cowork',
        photo_urls: [
          `${SUPABASE_URL}/storage/v1/object/public/avatars/mert/1.jpg`,
          `${SUPABASE_URL}/storage/v1/object/public/avatars/mert/2.jpg`,
        ],
      },
    ];

    const idsNeedingEnrichment = collectRadarProfileIdsNeedingEnrichment(leanRpcRows, 'viewer-1');
    assert.deepEqual(idsNeedingEnrichment, ['peer-lean']);

    const enrichedMap = new Map([
      [
        'peer-lean',
        {
          id: 'peer-lean',
          profession: 'Ürün Tasarımcısı',
          photos: [
            `${SUPABASE_URL}/storage/v1/object/public/avatars/selin/1.jpg`,
            `${SUPABASE_URL}/storage/v1/object/public/avatars/selin/2.jpg`,
            `${SUPABASE_URL}/storage/v1/object/public/avatars/selin/3.jpg`,
          ],
        },
      ],
    ]);

    const mapped = mapNearbyUsersRpcRows(leanRpcRows, {
      currentUserId: 'viewer-1',
      requestedScope: 'turkey',
      profileById: enrichedMap,
    });

    assert.equal(mapped.length, 2);
    assert.equal(mapped[0].photos.length, 3);
    assert.equal(mapped[0].occupation, 'Ürün Tasarımcısı');
    assert.equal(mapped[0].profession, 'Ürün Tasarımcısı');
    assert.equal(mapped[1].photos.length, 2);
    assert.equal(mapped[1].occupation, 'Mimar');
    assert.equal(mapped[1].profession, 'Mimar');
  });

  test('maps trimmed profession and normalized photos from get_nearby_radar_profiles with cover_photo / avatar_url fallback only when photos is empty', () => {
    const rpcRows: NearbyUserRpcRow[] = [
      {
        user_id: 'peer-multi',
        display_name: 'Deniz Arslan',
        age: 28,
        gender: 'female',
        profession: '  Yazılım Mühendisi  ',
        status_note: 'Kadıköyde kahvedeyim',
        category: 'coffee',
        photos: [
          '',
          null as unknown as string,
          '   ',
          `${SUPABASE_URL}/storage/v1/object/public/avatars/deniz/1.jpg`,
          `${SUPABASE_URL}/storage/v1/object/public/avatars/deniz/2.jpg`,
        ],
        cover_photo: `${SUPABASE_URL}/storage/v1/object/public/avatars/deniz/1.jpg`,
        avatar_url: `${SUPABASE_URL}/storage/v1/object/public/avatars/deniz/stale-old.jpg`,
      },
      {
        user_id: 'peer-cover-fallback',
        display_name: 'Kaan Yıldız',
        age: 30,
        gender: 'male',
        profession: '   ',
        category: 'cowork',
        photos: ['', null as unknown as string],
        cover_photo: `${SUPABASE_URL}/storage/v1/object/public/avatars/kaan/cover.jpg`,
        avatar_url: `${SUPABASE_URL}/storage/v1/object/public/avatars/kaan/avatar.jpg`,
      },
      {
        user_id: 'peer-avatar-fallback',
        display_name: 'Ece Koç',
        age: 25,
        gender: 'female',
        profession: null,
        category: 'social',
        photos: [],
        cover_photo: null,
        avatar_url: `${SUPABASE_URL}/storage/v1/object/public/avatars/ece/avatar.jpg`,
      },
    ];

    const mapped = mapNearbyUsersRpcRows(rpcRows, {
      currentUserId: 'viewer-1',
      requestedScope: 'turkey',
    });

    assert.equal(mapped.length, 3);
    assert.equal(mapped[0].profession, 'Yazılım Mühendisi');
    assert.equal(mapped[0].occupation, 'Yazılım Mühendisi');
    assert.deepEqual(
      mapped[0].photos.map((p) => p.src),
      [
        `${SUPABASE_URL}/storage/v1/object/public/avatars/deniz/1.jpg`,
        `${SUPABASE_URL}/storage/v1/object/public/avatars/deniz/2.jpg`,
      ]
    );

    assert.equal(mapped[1].profession, undefined);
    assert.equal(mapped[1].occupation, undefined);
    assert.deepEqual(
      mapped[1].photos.map((p) => p.src),
      [`${SUPABASE_URL}/storage/v1/object/public/avatars/kaan/cover.jpg`]
    );

    assert.equal(mapped[2].profession, undefined);
    assert.deepEqual(
      mapped[2].photos.map((p) => p.src),
      [`${SUPABASE_URL}/storage/v1/object/public/avatars/ece/avatar.jpg`]
    );

    const queue = getDiscoveryQueue(mapped, {
      user: dummyViewer,
      isVisible: true,
      blindZones: [],
      radarScope: 'turkey',
      intentFilter: 'all',
      passedIds: [],
      wavedIds: [],
      matchedProfileIds: [],
      blockedIds: [],
    });

    assert.equal(queue[0].profession, 'Yazılım Mühendisi');
    assert.equal(queue[0].occupation, 'Yazılım Mühendisi');
    assert.equal(queue[0].photos.length, 2);
    assert.equal(queue[1].profession, undefined);
    assert.equal(queue[1].photos.length, 1);
    assert.equal(queue[2].photos.length, 1);
  });
});
