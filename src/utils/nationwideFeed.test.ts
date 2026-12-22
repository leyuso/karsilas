import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { NearbyProfileRecord, ProfilePhoto } from '../types/radar';
import { shuffleNationwideBySubgroup } from './nationwideFeed';

function makeProfile(
  overrides: Partial<NearbyProfileRecord> & { id: string }
): NearbyProfileRecord {
  const { id, ...rest } = overrides;
  return {
    id,
    firstName: rest.firstName ?? `User ${id}`,
    lastInitial: '',
    age: rest.age ?? 25,
    gender: rest.gender ?? 'female',
    city: rest.city ?? 'İstanbul',
    district: null,
    neighborhood: null,
    distanceMeters: rest.distanceMeters ?? null,
    serverDistanceMeters: 0,
    areaLabel: rest.city ?? 'İstanbul',
    intent: rest.intent ?? 'coffee',
    liveNote: rest.liveNote ?? '',
    photos: rest.photos ?? [],
    avatarId: rest.avatarId ?? null,
    isVerified: true,
    status: 'active',
    sessionExpiresAt: Date.now() + 3600_000,
    willMutualMatch: false,
    icebreakers: [],
    behavioral: {
      accountAgeDays: 10,
      sameSpotWaveStreak: 0,
    },
    uniqueReporterIds: [],
    reports: [],
    ...rest,
  };
}

const REAL_PHOTO: ProfilePhoto[] = [
  {
    id: 'p1',
    src: 'https://proj.supabase.co/storage/v1/object/public/avatars/u1.jpg',
    alt: 'Profile photo',
  },
];
const PRESET_PHOTO: ProfilePhoto[] = [
  { id: 'p1', src: 'preset:orb-cyan', alt: 'Preset avatar' },
];

describe('shuffleNationwideBySubgroup', () => {
  it('preserves strict 4-tier priority order: sameCity+photo -> otherCity+photo -> sameCity+noPhoto -> otherCity+noPhoto', () => {
    const input = [
      makeProfile({ id: 'other-no-1', city: 'Ankara', photos: [] }),
      makeProfile({ id: 'same-no-1', city: 'Mersin', photos: PRESET_PHOTO }),
      makeProfile({ id: 'other-photo-1', city: 'İzmir', photos: REAL_PHOTO }),
      makeProfile({ id: 'same-photo-1', city: 'mersin', photos: REAL_PHOTO }),
      makeProfile({ id: 'same-photo-2', city: 'Mersin', photos: REAL_PHOTO }),
      makeProfile({ id: 'other-photo-2', city: 'Bursa', photos: REAL_PHOTO }),
      makeProfile({ id: 'same-no-2', city: 'MERSİN', photos: [] }),
      makeProfile({ id: 'other-no-2', city: 'Antalya', photos: PRESET_PHOTO }),
    ];

    const out = shuffleNationwideBySubgroup(input, 'Mersin', () => 0.25);
    const ids = out.map((p) => p.id);

    assert.equal(ids.length, 8);
    assert.deepEqual(new Set(ids.slice(0, 2)), new Set(['same-photo-1', 'same-photo-2']));
    assert.deepEqual(new Set(ids.slice(2, 4)), new Set(['other-photo-1', 'other-photo-2']));
    assert.deepEqual(new Set(ids.slice(4, 6)), new Set(['same-no-1', 'same-no-2']));
    assert.deepEqual(new Set(ids.slice(6, 8)), new Set(['other-no-1', 'other-no-2']));
  });

  it('shuffles items inside a subgroup when rng varies', () => {
    const input = [
      makeProfile({ id: 'a', city: 'Mersin', photos: REAL_PHOTO }),
      makeProfile({ id: 'b', city: 'Mersin', photos: REAL_PHOTO }),
      makeProfile({ id: 'c', city: 'Mersin', photos: REAL_PHOTO }),
      makeProfile({ id: 'd', city: 'Mersin', photos: REAL_PHOTO }),
    ];

    const out1 = shuffleNationwideBySubgroup(input, 'Mersin', () => 0);
    const out2 = shuffleNationwideBySubgroup(input, 'Mersin', () => 0.99);

    assert.notDeepEqual(
      out1.map((p) => p.id),
      out2.map((p) => p.id)
    );
    // Input array is not mutated
    assert.deepEqual(
      input.map((p) => p.id),
      ['a', 'b', 'c', 'd']
    );
  });

  it('handles missing viewerCity gracefully by placing photo profiles before non-photo profiles', () => {
    const input = [
      makeProfile({ id: 'no-photo', city: 'İzmir', photos: [] }),
      makeProfile({ id: 'with-photo', city: 'Ankara', photos: REAL_PHOTO }),
    ];

    const out = shuffleNationwideBySubgroup(input, null, () => 0.5);
    assert.deepEqual(
      out.map((p) => p.id),
      ['with-photo', 'no-photo']
    );
  });
});
