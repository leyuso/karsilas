import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { NearbyProfileRecord } from '../types/radar';
import { mergeProfilesPreservingViewedOrder } from './radarCardOrder';

function makeProfile(id: string, overrides: Partial<NearbyProfileRecord> = {}): NearbyProfileRecord {
  return {
    id,
    firstName: `User_${id}`,
    lastInitial: 'K',
    age: 26,
    gender: 'female',
    photos: [{ id: `${id}_p1`, src: `https://example.com/${id}.jpg`, alt: id }],
    intent: 'coffee',
    liveNote: `Note ${id}`,
    isVerified: true,
    areaLabel: 'Mersin',
    distanceBand: 'area',
    distanceMeters: 400,
    serverDistanceMeters: 400,
    sessionExpiresAt: Date.now() + 60_000,
    isOnline: true,
    willMutualMatch: false,
    icebreakers: [],
    behavioral: {
      accountAgeDays: 10,
      sameSpotWaveStreak: 0,
    },
    uniqueReporterIds: [],
    reports: [],
    status: 'active',
    ...overrides,
  };
}

describe('radarCardOrder — stable discovery card ordering across background refetches', () => {
  it('pins the currently viewed card at index 0 and preserves existing order when a background refetch shuffles or reorders incoming profiles', () => {
    const prev = [
      makeProfile('A', { liveNote: 'Old A', distanceMeters: 300 }),
      makeProfile('B', { liveNote: 'Old B', distanceMeters: 500 }),
      makeProfile('C', { liveNote: 'Old C', distanceMeters: 700 }),
    ];

    // Background refetch returns completely shuffled order + a new profile D + updated data for A
    const incoming = [
      makeProfile('D', { liveNote: 'New D', distanceMeters: 100 }),
      makeProfile('C', { liveNote: 'Fresh C', distanceMeters: 200 }),
      makeProfile('A', { liveNote: 'Fresh A', distanceMeters: 350 }),
      makeProfile('B', { liveNote: 'Fresh B', distanceMeters: 450 }),
    ];

    const merged = mergeProfilesPreservingViewedOrder(prev, incoming, 'A');
    assert.deepEqual(
      merged.map((p) => p.id),
      ['A', 'B', 'C', 'D']
    );
    // Fresh metadata is still reflected on the pinned card without swapping it out
    assert.equal(merged[0].liveNote, 'Fresh A');
    assert.equal(merged[0].distanceMeters, 350);
  });

  it('keeps the explicitly viewed profile active even if it was not index 0 in prevProfiles', () => {
    const prev = [makeProfile('A'), makeProfile('B'), makeProfile('C')];
    const incoming = [makeProfile('C'), makeProfile('B'), makeProfile('A')];

    const merged = mergeProfilesPreservingViewedOrder(prev, incoming, 'B');
    assert.deepEqual(
      merged.map((p) => p.id),
      ['B', 'A', 'C']
    );
  });

  it('falls back cleanly to the next remaining card when the viewed profile is no longer in incomingProfiles', () => {
    const prev = [makeProfile('A'), makeProfile('B'), makeProfile('C')];
    const incoming = [makeProfile('C'), makeProfile('B'), makeProfile('D')];

    const merged = mergeProfilesPreservingViewedOrder(prev, incoming, 'A');
    assert.deepEqual(
      merged.map((p) => p.id),
      ['B', 'C', 'D']
    );
  });

  it('adopts incoming order directly when resetOrder is true (explicit scope change)', () => {
    const prev = [makeProfile('A'), makeProfile('B')];
    const incoming = [makeProfile('C'), makeProfile('A')];

    const merged = mergeProfilesPreservingViewedOrder(prev, incoming, 'A', {
      resetOrder: true,
    });
    assert.deepEqual(
      merged.map((p) => p.id),
      ['C', 'A']
    );
  });
});
