import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_PUBLIC_PROFILE_CACHE_ENTRIES,
  PROFILE_RATE_LIMITED_MESSAGE,
  PROFILE_UNAVAILABLE_MESSAGE,
  PUBLIC_PROFILE_CACHE_TTL_MS,
  buildOptimisticProfileCard,
  clearPublicProfileCache,
  deduplicateProfileGallery,
  evictCachedPublicProfile,
  fetchPublicProfileCardById,
  getCachedPublicProfile,
  normalizePublicProfileRow,
  sanitizeCardText,
  setCachedPublicProfile,
  shouldFallbackToOptimisticProfile,
} from './publicProfileCardService';

const SAMPLE_UUID = '11111111-2222-4333-8444-555555555555';

describe('publicProfileCardService', () => {
  beforeEach(() => {
    clearPublicProfileCache();
  });

  it('sanitizes empty, whitespace, and literal null/undefined strings cleanly', () => {
    assert.equal(sanitizeCardText('  Selin  '), 'Selin');
    assert.equal(sanitizeCardText(''), null);
    assert.equal(sanitizeCardText('   '), null);
    assert.equal(sanitizeCardText('null'), null);
    assert.equal(sanitizeCardText('UNDEFINED'), null);
    assert.equal(sanitizeCardText('NaN'), null);
    assert.equal(sanitizeCardText(null), null);
  });

  it('deduplicates photos array and avatar_url in order while ignoring preset tokens', () => {
    const url1 = 'https://cdn.example.com/p1.jpg';
    const url2 = 'https://cdn.example.com/p2.jpg';
    const url3 = 'https://cdn.example.com/p3.jpg';

    assert.deepEqual(
      deduplicateProfileGallery([url1, url2, url1, 'avatar:preset_1'], url2),
      [url1, url2]
    );
    assert.deepEqual(
      deduplicateProfileGallery([url1], url3),
      [url1, url3]
    );
    assert.deepEqual(
      deduplicateProfileGallery([], 'avatar:preset_1'),
      []
    );
  });

  it('normalizes RPC row fields and avoids duplicating identical bio and status_note', () => {
    const card = normalizePublicProfileRow({
      id: SAMPLE_UUID,
      display_name: 'Selin',
      age: 25,
      gender: 'female',
      category: 'coffee',
      is_online: true,
      city: 'Mersin',
      district: 'Yenişehir',
      profession: 'Mimar',
      status_note: 'Sahilde kahve içiyorum',
      bio: 'Sahilde kahve içiyorum',
      avatar_url: 'https://cdn.example.com/a.jpg',
      photos: ['https://cdn.example.com/a.jpg', 'https://cdn.example.com/b.jpg'],
    });

    assert.equal(card.displayName, 'Selin');
    assert.equal(card.age, 25);
    assert.equal(card.gender, 'female');
    assert.equal(card.category, 'coffee');
    assert.equal(card.isOnline, true);
    assert.equal(card.city, 'Mersin');
    assert.equal(card.district, 'Yenişehir');
    assert.equal(card.profession, 'Mimar');
    assert.equal(card.statusNote, 'Sahilde kahve içiyorum');
    assert.equal(card.bio, null);
    assert.deepEqual(card.photos, [
      'https://cdn.example.com/a.jpg',
      'https://cdn.example.com/b.jpg',
    ]);
  });

  it('caches fetched profiles for 60 seconds and re-fetches after TTL expiry', async () => {
    let rpcCallCount = 0;
    const rpcInvoker = async (ids: string[]) => {
      rpcCallCount += 1;
      return {
        data: [
          {
            id: ids[0],
            display_name: 'Deniz',
            age: 27,
            gender: 'male',
            city: 'İstanbul',
            is_online: true,
          },
        ],
        error: null,
      };
    };

    const t0 = 1_000_000;
    const first = await fetchPublicProfileCardById(SAMPLE_UUID, {
      nowMs: t0,
      rpcInvoker,
    });
    assert.equal(first.ok, true);
    if (first.ok) {
      assert.equal(first.fromCache, false);
      assert.equal(first.profile.displayName, 'Deniz');
    }
    assert.equal(rpcCallCount, 1);

    // Within 60s TTL -> served from cache without RPC
    const second = await fetchPublicProfileCardById(SAMPLE_UUID, {
      nowMs: t0 + PUBLIC_PROFILE_CACHE_TTL_MS - 1,
      rpcInvoker,
    });
    assert.equal(second.ok, true);
    if (second.ok) {
      assert.equal(second.fromCache, true);
    }
    assert.equal(rpcCallCount, 1);

    // After 60s TTL -> fetches fresh profile
    const third = await fetchPublicProfileCardById(SAMPLE_UUID, {
      nowMs: t0 + PUBLIC_PROFILE_CACHE_TTL_MS + 1,
      rpcInvoker,
    });
    assert.equal(third.ok, true);
    if (third.ok) {
      assert.equal(third.fromCache, false);
    }
    assert.equal(rpcCallCount, 2);
  });

  it('returns clean Turkish fallback for empty RPC results, invalid IDs, and rate limits', async () => {
    const invalidIdRes = await fetchPublicProfileCardById('not-a-uuid');
    assert.deepEqual(invalidIdRes, {
      ok: false,
      reason: 'unavailable',
      message: PROFILE_UNAVAILABLE_MESSAGE,
    });

    const emptyRes = await fetchPublicProfileCardById(SAMPLE_UUID, {
      rpcInvoker: async () => ({ data: [], error: null }),
    });
    assert.deepEqual(emptyRes, {
      ok: false,
      reason: 'unavailable',
      message: PROFILE_UNAVAILABLE_MESSAGE,
    });

    const rateLimitedRes = await fetchPublicProfileCardById(SAMPLE_UUID, {
      rpcInvoker: async () => ({
        data: null,
        error: { message: 'rate_limit_exceeded: 60 req/min' },
      }),
    });
    assert.deepEqual(rateLimitedRes, {
      ok: false,
      reason: 'rate_limited',
      message: PROFILE_RATE_LIMITED_MESSAGE,
    });
  });

  it('builds optimistic preview cleanly before RPC resolves', () => {
    const preview = buildOptimisticProfileCard(SAMPLE_UUID, {
      displayName: 'Ece',
      avatarUrl: 'https://cdn.example.com/ece.jpg',
      isOnline: true,
      gender: 'female',
    });

    assert.equal(preview.displayName, 'Ece');
    assert.equal(preview.isOnline, true);
    assert.equal(preview.gender, 'female');
    assert.deepEqual(preview.photos, ['https://cdn.example.com/ece.jpg']);
  });

  it('evicts a single cached user on block and clears all cached users on logout', () => {
    const userA = '11111111-2222-4333-8444-555555555501';
    const userB = '11111111-2222-4333-8444-555555555502';
    const t0 = 2_000_000;

    setCachedPublicProfile(userA, buildOptimisticProfileCard(userA, { displayName: 'Ali' }), t0);
    setCachedPublicProfile(userB, buildOptimisticProfileCard(userB, { displayName: 'Veli' }), t0);

    assert.equal(getCachedPublicProfile(userA, t0 + 100)?.displayName, 'Ali');
    assert.equal(getCachedPublicProfile(userB, t0 + 100)?.displayName, 'Veli');

    evictCachedPublicProfile(userA);
    assert.equal(getCachedPublicProfile(userA, t0 + 100), null);
    assert.equal(getCachedPublicProfile(userB, t0 + 100)?.displayName, 'Veli');

    clearPublicProfileCache();
    assert.equal(getCachedPublicProfile(userB, t0 + 100), null);
  });

  it('bounds publicProfileCache to MAX_PUBLIC_PROFILE_CACHE_ENTRIES by evicting oldest entries', () => {
    const makeUuid = (idx: number) =>
      `11111111-2222-4333-8444-${String(idx).padStart(12, '0')}`;
    const t0 = 3_000_000;

    for (let i = 0; i < MAX_PUBLIC_PROFILE_CACHE_ENTRIES + 5; i += 1) {
      const id = makeUuid(i);
      setCachedPublicProfile(
        id,
        buildOptimisticProfileCard(id, { displayName: `User ${i}` }),
        t0 + i
      );
    }

    // First 5 oldest entries were evicted
    for (let i = 0; i < 5; i += 1) {
      assert.equal(getCachedPublicProfile(makeUuid(i), t0 + 500), null);
    }
    // Most recent MAX_PUBLIC_PROFILE_CACHE_ENTRIES entries remain cached
    assert.equal(
      getCachedPublicProfile(makeUuid(5), t0 + 500)?.displayName,
      'User 5'
    );
    assert.equal(
      getCachedPublicProfile(makeUuid(MAX_PUBLIC_PROFILE_CACHE_ENTRIES + 4), t0 + 500)?.displayName,
      `User ${MAX_PUBLIC_PROFILE_CACHE_ENTRIES + 4}`
    );
  });

  it('never falls back to optimistic card when server returns unavailable, even with preferInitialOnError=true', () => {
    assert.equal(shouldFallbackToOptimisticProfile('unavailable', true), false);
    assert.equal(shouldFallbackToOptimisticProfile('unavailable', false), false);
    assert.equal(shouldFallbackToOptimisticProfile('error', true), true);
    assert.equal(shouldFallbackToOptimisticProfile('rate_limited', true), true);
    assert.equal(shouldFallbackToOptimisticProfile('error', false), false);
    assert.equal(shouldFallbackToOptimisticProfile('rate_limited', false), false);
  });
});
