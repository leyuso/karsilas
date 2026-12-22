import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_APP_CONFIG,
  formatLiveCommunityStatsPill,
  normalizeAppConfig,
  normalizeLiveCommunityStats,
} from './appConfig';

describe('appConfig utilities', () => {
  it('normalizeAppConfig fails open when input is missing or partial', () => {
    assert.deepEqual(normalizeAppConfig(null), DEFAULT_APP_CONFIG);
    assert.deepEqual(normalizeAppConfig(undefined), DEFAULT_APP_CONFIG);
    assert.deepEqual(normalizeAppConfig({ signups_enabled: false, maintenance_message: 'Bakımda' }), {
      signups_enabled: false,
      nationwide_feed_enabled: true,
      chat_enabled: true,
      maintenance_message: 'Bakımda',
    });
  });

  it('normalizeAppConfig trims empty maintenance messages to null', () => {
    const cfg = normalizeAppConfig({
      signups_enabled: true,
      nationwide_feed_enabled: false,
      chat_enabled: false,
      maintenance_message: '   ',
    });
    assert.equal(cfg.nationwide_feed_enabled, false);
    assert.equal(cfg.chat_enabled, false);
    assert.equal(cfg.maintenance_message, null);
  });

  it('normalizeLiveCommunityStats parses valid numeric counts and rejects invalid inputs', () => {
    assert.deepEqual(normalizeLiveCommunityStats({ online_now: 14, matches_7d: 9 }), {
      online_now: 14,
      matches_7d: 9,
    });
    assert.deepEqual(normalizeLiveCommunityStats([{ online_now: '12', matches_7d: '7' }]), {
      online_now: 12,
      matches_7d: 7,
    });
    assert.equal(normalizeLiveCommunityStats(null), null);
  });

  it('formatLiveCommunityStatsPill returns null below launch thresholds and formats above', () => {
    assert.equal(formatLiveCommunityStatsPill({ online_now: 9, matches_7d: 4 }), null);
    assert.equal(formatLiveCommunityStatsPill(null), null);
    assert.equal(
      formatLiveCommunityStatsPill({ online_now: 10, matches_7d: 2 }),
      'Şu an 10 kişi çevrimiçi'
    );
    assert.equal(
      formatLiveCommunityStatsPill({ online_now: 3, matches_7d: 5 }),
      'Bu hafta 5 eşleşme'
    );
    assert.equal(
      formatLiveCommunityStatsPill({ online_now: 18, matches_7d: 12 }),
      'Şu an 18 kişi çevrimiçi · Bu hafta 12 eşleşme'
    );
  });
});
