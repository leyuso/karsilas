import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CONTINUOUS_VISIBILITY_RPC_MINUTES,
  MATCH_TTL_MS,
  RADIUS_OPTIONS,
  canActivateVisibility,
  formatChatCountdown,
  formatDisplayName,
  getDiscoveryQueue,
  processWave,
  purgeExpiredMatches,
} from './radarService';
import {
  createDemoBlindZones,
  createInitialDemoProfiles,
  createInitialUserProfile,
} from '../data/demoProfiles';

describe('radarService — Unlimited visibility, 5 km radius & 30-min ephemeral chat', () => {
  it('uses continuous radar visibility while preserving 30-minute ephemeral chats', () => {
    assert.ok(CONTINUOUS_VISIBILITY_RPC_MINUTES >= 525_600);
    assert.equal(MATCH_TTL_MS, 30 * 60 * 1000);
    assert.equal(formatChatCountdown(29 * 60 * 1000 + 5 * 1000), '29:05 kaldı');
  });

  it('exposes radar radius options up to 5 km (5000m) and filters distant profiles accurately', () => {
    const metersList = RADIUS_OPTIONS.map((r) => r.meters);
    assert.ok(metersList.includes(1000));
    assert.ok(metersList.includes(5000));

    const user = createInitialUserProfile(true);
    const baseProfiles = createInitialDemoProfiles(1_000_000);
    const farProfile = { ...baseProfiles[0], id: 'far_3200m', serverDistanceMeters: 3200 };

    const within1km = getDiscoveryQueue([farProfile], {
      user,
      isVisible: true,
      blindZones: [],
      radiusMeters: 1000,
      intentFilter: 'all',
      passedIds: [],
      wavedIds: [],
      matchedProfileIds: [],
      blockedIds: [],
    });
    assert.equal(within1km.length, 0);

    const within5km = getDiscoveryQueue([farProfile], {
      user,
      isVisible: true,
      blindZones: [],
      radiusMeters: 5000,
      intentFilter: 'all',
      passedIds: [],
      wavedIds: [],
      matchedProfileIds: [],
      blockedIds: [],
    });
    assert.equal(within5km.length, 1);
    assert.equal(within5km[0].id, 'far_3200m');
  });

  it('formats nickname-only display names cleanly without trailing punctuation', () => {
    assert.equal(formatDisplayName('Defne_m'), 'Defne_m');
    assert.equal(formatDisplayName('  Rüzgar '), 'Rüzgar');
  });

  it('blocks visibility activation when Mock GPS or an active blind zone is triggered', () => {
    const user = createInitialUserProfile(true);
    const zones = createDemoBlindZones();
    assert.equal(canActivateVisibility(user, zones, { mockGpsDetected: true }).allowed, false);

    zones[0].simulatedInside = true;
    const res = canActivateVisibility(user, zones);
    assert.equal(res.allowed, false);
    assert.equal(res.reason, 'blind_zone');
  });

  it('filters discovery queue and processes unlimited free likes/matches', () => {
    const user = createInitialUserProfile(true);
    const profiles = createInitialDemoProfiles(1_000_000);
    const queue = getDiscoveryQueue(profiles, {
      user,
      isVisible: true,
      blindZones: [],
      radiusMeters: 500,
      intentFilter: 'all',
      passedIds: [],
      wavedIds: [],
      matchedProfileIds: [],
      blockedIds: [],
    });
    assert.ok(queue.length >= 4);

    const waveRes = processWave(profiles, 'demo_selin', {
      user,
      isVisible: true,
      blockedIds: [],
      now: 1_000_000,
    });
    assert.equal(waveRes.ok, true);
    assert.equal(waveRes.isMutualMatch, true);
    assert.equal(waveRes.newMatch?.expiresAt, 1_000_000 + MATCH_TTL_MS);

    const purged = purgeExpiredMatches([waveRes.newMatch!], 1_000_000 + MATCH_TTL_MS + 1);
    assert.equal(purged.activeMatches.length, 0);
    assert.equal(purged.purgedMatchIds.length, 1);
  });
});
