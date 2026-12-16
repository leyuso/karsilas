import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { NearbyProfileRecord } from '../types/radar';
import {
  popSkippedProfile,
  promoteRestoredProfileToTop,
  pushSkippedProfile,
} from './radarUndoStack';

function makeProfile(id: string, firstName: string): NearbyProfileRecord {
  return {
    id,
    firstName,
    lastInitial: '',
    age: 26,
    gender: 'female',
    intent: 'coffee',
    liveNote: 'Kahve içelim',
    photos: [],
    isVerified: false,
    serverDistanceMeters: 250,
    distanceMeters: 250,
    areaLabel: 'Mersin',
    willMutualMatch: false,
    icebreakers: [],
    behavioral: { accountAgeDays: 10, sameSpotWaveStreak: 0 },
    uniqueReporterIds: [],
    reports: [],
    sessionExpiresAt: Date.now() + 60_000,
    status: 'active',
    fromNearbyRpc: true,
    isOnline: true,
  };
}

describe('radarUndoStack', () => {
  it('pushes skipped profiles in LIFO order and deduplicates repeated IDs', () => {
    const a = makeProfile('p-1', 'Ayşe');
    const b = makeProfile('p-2', 'Zeynep');
    const aUpdated = makeProfile('p-1', 'Ayşe Güncel');

    const s1 = pushSkippedProfile([], a);
    const s2 = pushSkippedProfile(s1, b);
    const s3 = pushSkippedProfile(s2, aUpdated);

    assert.deepEqual(
      s3.map((p) => p.id),
      ['p-2', 'p-1']
    );
    assert.equal(s3[1].firstName, 'Ayşe Güncel');
  });

  it('pops the last skipped profile or a targeted profile cleanly', () => {
    const a = makeProfile('p-1', 'Ayşe');
    const b = makeProfile('p-2', 'Zeynep');
    const stack = [a, b];

    const firstPop = popSkippedProfile(stack);
    assert.equal(firstPop.restored?.id, 'p-2');
    assert.deepEqual(
      firstPop.nextStack.map((p) => p.id),
      ['p-1']
    );

    const targetedPop = popSkippedProfile(stack, 'p-1');
    assert.equal(targetedPop.restored?.id, 'p-1');
    assert.deepEqual(
      targetedPop.nextStack.map((p) => p.id),
      ['p-2']
    );

    const emptyPop = popSkippedProfile([]);
    assert.equal(emptyPop.restored, null);
    assert.deepEqual(emptyPop.nextStack, []);
  });

  it('promotes the restored profile immediately to index 0 without duplicating it', () => {
    const a = makeProfile('p-1', 'Ayşe');
    const b = makeProfile('p-2', 'Zeynep');
    const c = makeProfile('p-3', 'Deniz');

    const promotedExisting = promoteRestoredProfileToTop([a, b, c], b);
    assert.deepEqual(
      promotedExisting.map((p) => p.id),
      ['p-2', 'p-1', 'p-3']
    );

    const promotedMissing = promoteRestoredProfileToTop([a, c], b);
    assert.deepEqual(
      promotedMissing.map((p) => p.id),
      ['p-2', 'p-1', 'p-3']
    );
  });
});
