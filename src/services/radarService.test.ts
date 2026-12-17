import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  MATCH_TTL_MS,
  canActivateVisibility,
  formatChatCountdown,
  formatDisplayName,
  getDiscoveryQueue,
  processWave,
  purgeExpiredMatches,
} from './radarService';
import { DISTANCE_BAND_OPTIONS } from '../types/radar';
import {
  createDemoBlindZones,
  createInitialDemoProfiles,
  createInitialUserProfile,
} from '../data/demoProfiles';

describe('radarService — V2 Indefinite Visibility, Distance Bands & Server-Enforced Ephemeral Chat', () => {
  it('enforces 10-min ephemeral chat TTL and formats countdown cleanly', () => {
    assert.equal(MATCH_TTL_MS, 10 * 60 * 1000);
    assert.equal(formatChatCountdown(9 * 60 * 1000 + 5 * 1000), '09:05');
    assert.equal(formatChatCountdown(0), '00:00');
  });

  it('exposes 3 fixed distance bands without exact meters and filters by band rank', () => {
    assert.deepEqual(
      DISTANCE_BAND_OPTIONS.map((o) => o.id),
      ['very_close', 'nearby', 'area']
    );

    const user = createInitialUserProfile(true);
    const baseProfiles = createInitialDemoProfiles(1_000_000);
    const areaProfile = { ...baseProfiles[0], id: 'band_area_user', distanceBand: 'area' as const };
    const closeProfile = {
      ...baseProfiles[1],
      id: 'band_close_user',
      distanceBand: 'very_close' as const,
      areaLabel: '',
      formattedDistanceLabel: '',
      district: null,
      city: null,
    };

    const onlyVeryClose = getDiscoveryQueue([areaProfile, closeProfile], {
      user,
      isVisible: true,
      blindZones: [],
      distanceBand: 'very_close',
      intentFilter: 'all',
      passedIds: [],
      wavedIds: [],
      matchedProfileIds: [],
      blockedIds: [],
    });
    assert.equal(onlyVeryClose.length, 1);
    assert.equal(onlyVeryClose[0].id, 'band_close_user');
    assert.equal(onlyVeryClose[0].distanceLabel, 'Çok yakında');

    const fullArea = getDiscoveryQueue([areaProfile, closeProfile], {
      user,
      isVisible: true,
      blindZones: [],
      distanceBand: 'area',
      intentFilter: 'all',
      passedIds: [],
      wavedIds: [],
      matchedProfileIds: [],
      blockedIds: [],
    });
    assert.equal(fullArea.length, 2);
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

  it('preserves waiting chats (timerStartedAt === null) and purges expired started chats', () => {
    const user = createInitialUserProfile(true);
    const profiles = createInitialDemoProfiles(1_000_000);
    const waveRes = processWave(profiles, 'demo_selin', {
      user,
      isVisible: true,
      blockedIds: [],
      now: 1_000_000,
    });
    assert.equal(waveRes.ok, true);
    assert.equal(waveRes.isMutualMatch, true);

    const waitingThread = { ...waveRes.newMatch!, id: 'waiting-1', timerStartedAt: null };
    const startedExpiredThread = {
      ...waveRes.newMatch!,
      id: 'started-1',
      timerStartedAt: 1_000_000,
      expiresAt: 1_000_000 + MATCH_TTL_MS,
    };

    const purged = purgeExpiredMatches(
      [waitingThread, startedExpiredThread],
      1_000_000 + MATCH_TTL_MS + 1
    );
    assert.equal(purged.activeMatches.length, 1);
    assert.equal(purged.activeMatches[0].id, 'waiting-1');
    assert.deepEqual(purged.purgedMatchIds, ['started-1']);

    // When the expired match is currently open, preserve it with status='expired' for the calm in-room banner
    const preservedOpen = purgeExpiredMatches(
      [waitingThread, startedExpiredThread],
      1_000_000 + MATCH_TTL_MS + 1,
      'started-1'
    );
    assert.equal(preservedOpen.activeMatches.length, 2);
    assert.equal(preservedOpen.activeMatches[1].id, 'started-1');
    assert.equal(preservedOpen.activeMatches[1].status, 'expired');
    assert.deepEqual(preservedOpen.purgedMatchIds, []);

    // Explicitly expired status (e.g. partner called delete_my_chat while waiting) is purged when not open
    const partnerEnded = { ...waitingThread, id: 'ended-wait-1', status: 'expired' as const };
    const purgedEnded = purgeExpiredMatches([partnerEnded], 1_000_000);
    assert.equal(purgedEnded.activeMatches.length, 0);
    assert.deepEqual(purgedEnded.purgedMatchIds, ['ended-wait-1']);
  });
});
