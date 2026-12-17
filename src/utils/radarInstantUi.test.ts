import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  INSTANT_ICEBREAKER_CHIPS,
  buildCircularInstantStripEntries,
  buildOptimisticRadarInstant,
  filterAndOrderRadarInstants,
  findActiveInstantIndexForUser,
  formatInstantLocationMeta,
  formatInstantRelativeTime,
  formatInstantRemainingTime,
  formatInstantRoundedDistance,
  getInstantCardShortName,
  isInstantViewedByMe,
  mergeInstantWithPublicProfile,
  replaceOptimisticInstant,
  resolveInstantStripEmptyState,
  rollbackOptimisticInstant,
  sortInstantActivityByPriority,
} from './radarInstantUi';
import type { RadarInstant } from '../types/radarInstant';

function makeInstant(overrides: Partial<RadarInstant> = {}): RadarInstant {
  const now = Date.UTC(2026, 11, 17, 12, 0, 0);
  return {
    id: 'inst-1',
    userId: '11111111-1111-4111-8111-111111111111',
    imageUrl:
      'https://fcdexgbbrqczhtwgrnat.supabase.co/storage/v1/object/public/instant-photos/11111111-1111-4111-8111-111111111111/1700000_abcd.jpg',
    caption: 'Moda sahilde kahve',
    scope: 'near_5km',
    locationLabel: 'Moda, Kadıköy',
    isLiveCapture: true,
    createdAt: new Date(now - 3600_000).toISOString(),
    expiresAt: new Date(now + 18 * 3600_000).toISOString(),
    viewCount: 3,
    reactionCount: 1,
    hasViewed: false,
    hasReacted: false,
    isMine: false,
    distanceMeters: 420,
    authorName: 'Selin Kaya',
    authorAge: 26,
    authorGender: 'female',
    authorAvatarUrl: null,
    authorAvatarId: 'preset_woman_1',
    city: 'İstanbul',
    district: 'Kadıköy',
    neighborhood: 'Moda',
    ...overrides,
  };
}

describe('radarInstantUi — Formatting, Privacy, Blocking & Optimistic State', () => {
  const baseNow = Date.UTC(2026, 11, 17, 12, 0, 0);

  test('formats remaining time in concise Turkish for hours, minutes, under-a-minute, and expired', () => {
    assert.equal(
      formatInstantRemainingTime(new Date(baseNow + 12 * 3600_000).toISOString(), baseNow),
      '12 sa'
    );
    assert.equal(
      formatInstantRemainingTime(new Date(baseNow + 2 * 3600_000 + 15 * 60_000).toISOString(), baseNow, 'verbose'),
      '2 sa 15 dk kaldı'
    );
    assert.equal(
      formatInstantRemainingTime(new Date(baseNow + 42 * 60_000).toISOString(), baseNow),
      '42 dk'
    );
    assert.equal(
      formatInstantRemainingTime(new Date(baseNow + 25_000).toISOString(), baseNow),
      '< 1 dk'
    );
    assert.equal(
      formatInstantRemainingTime(new Date(baseNow - 1000).toISOString(), baseNow),
      'Süresi doldu'
    );
  });

  test('rounds server distances and never leaks raw lat/lng coordinates in location metadata', () => {
    assert.equal(formatInstantRoundedDistance(12), '~50 m');
    assert.equal(formatInstantRoundedDistance(332), '~350 m');
    assert.equal(formatInstantRoundedDistance(1840), '1.8 km');
    assert.equal(formatInstantRoundedDistance(null), null);

    assert.equal(
      formatInstantLocationMeta({
        locationLabel: 'Moda Sahil',
        distanceMeters: 320,
        scope: 'near_500m',
      }),
      'Moda Sahil · ~300 m'
    );

    // Raw coordinates must be completely stripped, keeping only rounded distance
    assert.equal(
      formatInstantLocationMeta({
        locationLabel: '40.9862, 29.0285',
        distanceMeters: 410,
        scope: 'near_5km',
      }),
      '~400 m'
    );

    // Turkey scope hides local distance and strips raw coords
    assert.equal(
      formatInstantLocationMeta({
        locationLabel: 'lat: 41.01 lng: 28.97',
        distanceMeters: 4200,
        scope: 'turkey',
      }),
      null
    );
    assert.equal(
      formatInstantLocationMeta({
        locationLabel: 'Beşiktaş, İstanbul',
        distanceMeters: 4200,
        scope: 'turkey',
      }),
      'Beşiktaş, İstanbul'
    );
  });

  test('immediately hides instants from blocked users and expired instants, ordering own -> unviewed -> viewed', () => {
    const blockedUid = '22222222-2222-4222-8222-222222222222';
    const list: RadarInstant[] = [
      makeInstant({ id: 'viewed-1', userId: '33333333-3333-4333-8333-333333333333', hasViewed: true }),
      makeInstant({ id: 'blocked-1', userId: blockedUid, hasViewed: false }),
      makeInstant({ id: 'unviewed-1', userId: '44444444-4444-4444-8444-444444444444', hasViewed: false }),
      makeInstant({
        id: 'expired-1',
        userId: '55555555-5555-4555-8555-555555555555',
        expiresAt: new Date(baseNow - 5000).toISOString(),
      }),
      makeInstant({ id: 'mine-1', userId: '99999999-9999-4999-8999-999999999999', isMine: true, hasViewed: true }),
    ];

    const result = filterAndOrderRadarInstants(
      list,
      [blockedUid.toUpperCase()],
      new Set<string>(),
      baseNow
    );

    assert.deepEqual(
      result.map((i) => i.id),
      ['mine-1', 'unviewed-1', 'viewed-1']
    );

    // Once unviewed-1 is viewed locally in the current session, it moves to viewed tier
    const afterView = filterAndOrderRadarInstants(
      list,
      [blockedUid],
      new Set<string>(['unviewed-1']),
      baseNow
    );
    assert.equal(isInstantViewedByMe(list[2], new Set(['unviewed-1'])), true);
    assert.deepEqual(
      afterView.map((i) => i.id),
      ['mine-1', 'viewed-1', 'unviewed-1']
    );
  });

  test('supports optimistic instant creation, server confirmation replacement, and error rollback', () => {
    const existing = [makeInstant({ id: 'existing-1' })];
    const optimistic = buildOptimisticRadarInstant({
      tempId: 'optimistic_123',
      userId: '99999999-9999-4999-8999-999999999999',
      authorName: 'İbrahim',
      imageUrl:
        'https://fcdexgbbrqczhtwgrnat.supabase.co/storage/v1/object/public/instant-photos/99999999-9999-4999-8999-999999999999/123_aa.jpg',
      caption: '  Yeni kahve molası  ',
      scope: 'near_5km',
      locationLabel: '41.0082, 28.9784',
      isLiveCapture: true,
      nowMs: baseNow,
    });

    assert.equal(optimistic.caption, 'Yeni kahve molası');
    assert.equal(optimistic.locationLabel, null);
    assert.equal(optimistic.isMine, true);
    assert.equal(getInstantCardShortName(optimistic), 'Sen');
    assert.equal(getInstantCardShortName(existing[0]), 'Selin');

    const withOptimistic = [optimistic, ...existing];
    assert.equal(withOptimistic.length, 2);

    const confirmed = makeInstant({ id: 'server-uuid-999', isMine: true, userId: optimistic.userId });
    const replaced = replaceOptimisticInstant(withOptimistic, 'optimistic_123', confirmed);
    assert.deepEqual(
      replaced.map((i) => i.id),
      ['server-uuid-999', 'existing-1']
    );

    const rolledBack = rollbackOptimisticInstant(withOptimistic, 'optimistic_123');
    assert.deepEqual(
      rolledBack.map((i) => i.id),
      ['existing-1']
    );
  });

  test('groups instants into Instagram-style circular strip entries with own story separate and unviewed authors first', () => {
    const items: RadarInstant[] = [
      makeInstant({
        id: 'mine-1',
        userId: '99999999-9999-4999-8999-999999999999',
        isMine: true,
        isLiveCapture: true,
      }),
      makeInstant({
        id: 'u1-viewed',
        userId: '11111111-1111-4111-8111-111111111111',
        authorName: 'Selin Kaya',
        hasViewed: true,
        isLiveCapture: false,
      }),
      makeInstant({
        id: 'u2-unviewed',
        userId: '22222222-2222-4222-8222-222222222222',
        authorName: 'Emre Demir',
        hasViewed: false,
        isLiveCapture: true,
      }),
      makeInstant({
        id: 'u1-unviewed-second',
        userId: '11111111-1111-4111-8111-111111111111',
        authorName: 'Selin Kaya',
        hasViewed: false,
        isLiveCapture: false,
      }),
    ];

    const strip = buildCircularInstantStripEntries(items);
    assert.equal(strip.own.hasActive, true);
    assert.equal(strip.own.firstIndex, 0);
    assert.equal(strip.own.count, 1);
    assert.equal(strip.own.isLiveCapture, true);

    assert.equal(strip.others.length, 2);
    // Both users now have unviewed instants; Emre's first unviewed is index 2, Selin's jumps to her first unviewed at index 3
    assert.equal(strip.others[0].shortName, 'Emre');
    assert.equal(strip.others[0].hasUnviewed, true);
    assert.equal(strip.others[0].isLiveCapture, true);
    assert.equal(strip.others[0].firstIndex, 2);

    assert.equal(strip.others[1].shortName, 'Selin');
    assert.equal(strip.others[1].hasUnviewed, true);
    assert.equal(strip.others[1].firstIndex, 3);
    assert.equal(strip.others[1].count, 2);

    // Once Selin's second instant is also locally viewed, she moves after Emre with hasUnviewed = false
    const afterViewingSelin = buildCircularInstantStripEntries(
      items,
      new Set(['u1-unviewed-second'])
    );
    assert.equal(afterViewingSelin.others[0].shortName, 'Emre');
    assert.equal(afterViewingSelin.others[0].hasUnviewed, true);
    assert.equal(afterViewingSelin.others[1].shortName, 'Selin');
    assert.equal(afterViewingSelin.others[1].hasUnviewed, false);
  });

  test('enriches missing authorAvatarUrl on RadarInstant from get_public_profiles patch without overwriting valid existing values', () => {
    const raw = makeInstant({
      authorName: 'Kullanıcı',
      authorAvatarUrl: null,
      authorAvatarId: null,
      authorAge: undefined,
    });
    const enriched = mergeInstantWithPublicProfile(raw, {
      displayName: 'Deniz Ak',
      avatarUrl: 'https://cdn.example.com/deniz.jpg',
      avatarId: 'preset_woman_2',
      age: 25,
      gender: 'female',
    });

    assert.equal(enriched.authorName, 'Deniz Ak');
    assert.equal(enriched.authorAvatarUrl, 'https://cdn.example.com/deniz.jpg');
    assert.equal(enriched.authorAvatarId, 'preset_woman_2');
    assert.equal(enriched.authorAge, 25);

    // Existing valid photo is preserved
    const alreadyHasPhoto = makeInstant({
      authorName: 'Mert',
      authorAvatarUrl: 'https://cdn.example.com/mert.jpg',
    });
    const merged = mergeInstantWithPublicProfile(alreadyHasPhoto, {
      displayName: 'Other Name',
      avatarUrl: 'https://cdn.example.com/other.jpg',
    });
    assert.equal(merged.authorName, 'Mert');
    assert.equal(merged.authorAvatarUrl, 'https://cdn.example.com/mert.jpg');
  });

  test('formats relative viewer/reaction timestamps in concise Turkish', () => {
    const now = Date.UTC(2026, 11, 17, 12, 0, 0);
    assert.equal(formatInstantRelativeTime(new Date(now - 20 * 1000).toISOString(), now), 'Az önce');
    assert.equal(formatInstantRelativeTime(new Date(now - 2 * 60 * 1000).toISOString(), now), '2 dk önce');
    assert.equal(formatInstantRelativeTime(new Date(now - 3 * 3600 * 1000).toISOString(), now), '3 sa önce');
    assert.equal(formatInstantRelativeTime(new Date(now - 26 * 3600 * 1000).toISOString(), now), '1 gün önce');
    assert.equal(formatInstantRelativeTime('', now), '');
  });

  test('resolves non-contradictory empty states for circular Radar Instants strip', () => {
    // Nobody has an active instant -> prompt to share the first one
    const emptyNone = resolveInstantStripEmptyState(false, 'turkey', true);
    assert.equal(emptyNone.variant, 'none');
    assert.equal(emptyNone.message, 'İlk anlığı sen paylaş');
    assert.equal(emptyNone.actionKind, 'create');

    // Own user has an active instant in Turkey -> muted text + "+ Ekle", never "ilk"
    const ownTurkey = resolveInstantStripEmptyState(true, 'turkey', true);
    assert.equal(ownTurkey.variant, 'own_only');
    assert.equal(ownTurkey.message, 'Bu kapsamda başka anlık yok');
    assert.equal(ownTurkey.actionKind, 'create');
    assert.equal(ownTurkey.actionLabel, '+ Ekle');
    assert.equal(ownTurkey.message.toLowerCase().includes('ilk'), false);

    // Own user has an active instant in 500m / 5km -> subtle scope switch hint
    const own500m = resolveInstantStripEmptyState(true, 'near_500m', true);
    assert.equal(own500m.actionKind, 'switch_scope');
    assert.equal(own500m.nextScope, 'near_5km');

    const own5km = resolveInstantStripEmptyState(true, 'near_5km', true);
    assert.equal(own5km.actionKind, 'switch_scope');
    assert.equal(own5km.nextScope, 'turkey');

    // Without scope switcher callback, falls back cleanly to "+ Ekle"
    const ownNoSwitch = resolveInstantStripEmptyState(true, 'near_500m', false);
    assert.equal(ownNoSwitch.actionKind, 'create');
    assert.equal(ownNoSwitch.actionLabel, '+ Ekle');
  });

  test('exposes the 4 Turkish icebreaker chips and stably prioritizes incoming unmatched requests', () => {
    assert.deepEqual(INSTANT_ICEBREAKER_CHIPS, [
      '👋 Selam!',
      '☕ Kahveye ne dersin?',
      '🔥 Harika kare!',
      '✨ Tanışalım mı?',
    ]);

    const rows = [
      { id: 'regular-1', has_incoming_request: false, active_match_id: null },
      { id: 'matched-incoming', has_incoming_request: true, active_match_id: 'm-1' },
      { id: 'incoming-1', has_incoming_request: true, active_match_id: null },
      { id: 'regular-2', has_incoming_request: false, active_match_id: null },
      { id: 'incoming-2', has_incoming_request: true, active_match_id: null },
    ];

    const sorted = sortInstantActivityByPriority(rows);
    assert.deepEqual(
      sorted.map((r) => r.id),
      ['incoming-1', 'incoming-2', 'regular-1', 'matched-incoming', 'regular-2']
    );
  });

  test('finds active Instant index for a Radar card user, preferring first unviewed instant', () => {
    const uid = '11111111-1111-4111-8111-111111111111';
    const list: RadarInstant[] = [
      makeInstant({ id: 'mine-1', userId: uid, isMine: true }),
      makeInstant({ id: 'u1-viewed', userId: uid, isMine: false, hasViewed: true }),
      makeInstant({ id: 'u2-other', userId: '22222222-2222-4222-8222-222222222222', hasViewed: false }),
      makeInstant({ id: 'u1-unviewed', userId: uid, isMine: false, hasViewed: false }),
    ];

    assert.equal(findActiveInstantIndexForUser(list, uid.toUpperCase()), 3);
    assert.equal(findActiveInstantIndexForUser(list, uid, new Set(['u1-unviewed'])), 1);
    assert.equal(findActiveInstantIndexForUser(list, '99999999-9999-4999-8999-999999999999'), -1);
    assert.equal(findActiveInstantIndexForUser(list, null), -1);
  });
});



