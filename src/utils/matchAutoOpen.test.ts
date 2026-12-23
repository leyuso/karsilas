import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  RECENT_ACCEPTED_MATCH_WINDOW_MS,
  markMatchIdAutoOpened,
  hasMatchBeenAutoOpened,
  shouldAutoOpenIncomingMatch,
} from './matchAutoOpen';

describe('matchAutoOpen — accepted meetup request direct chat redirect safeguards', () => {
  it('auto-opens a newly created active match when user is on Radar, Notifications, Profile, or Chat Inbox', () => {
    const candidate = {
      id: 'match-new-1',
      status: 'active',
      endedAt: null,
      deletedByMe: false,
      blockedByMe: false,
      blockedByOther: false,
      createdAt: 1_000_000,
    };

    for (const activeTab of ['radar', 'notifications', 'profile', 'chat']) {
      assert.equal(
        shouldAutoOpenIncomingMatch({
          candidate,
          autoOpenedMatchIds: new Set(),
          activeTab,
          activeMatchId: null,
          nowMs: 1_010_000,
        }),
        true,
        `expected auto-open on tab ${activeTab}`
      );
    }
  });

  it('prevents duplicate navigation once a matchId is recorded in autoOpenedMatchIds', () => {
    const candidate = {
      id: 'match-once-1',
      status: 'active',
      endedAt: null,
      createdAt: 1_000_000,
    };
    const seen = new Set<string>(['match-once-1']);

    assert.equal(
      shouldAutoOpenIncomingMatch({
        candidate,
        autoOpenedMatchIds: seen,
        activeTab: 'radar',
        activeMatchId: null,
      }),
      false
    );

    // Module-level helper persists in memory cleanly
    assert.equal(hasMatchBeenAutoOpened('match-track-99'), false);
    markMatchIdAutoOpened('match-track-99');
    assert.equal(hasMatchBeenAutoOpened('match-track-99'), true);
  });

  it('rejects ended, expired, deleted, and blocked matches', () => {
    const base = {
      id: 'match-guard-1',
      status: 'active',
      endedAt: null,
      deletedByMe: false,
      blockedByMe: false,
      blockedByOther: false,
      createdAt: 1_000_000,
    };

    assert.equal(
      shouldAutoOpenIncomingMatch({
        candidate: { ...base, status: 'ended' },
        autoOpenedMatchIds: new Set(),
        activeTab: 'radar',
        activeMatchId: null,
      }),
      false
    );
    assert.equal(
      shouldAutoOpenIncomingMatch({
        candidate: { ...base, status: 'expired' },
        autoOpenedMatchIds: new Set(),
        activeTab: 'radar',
        activeMatchId: null,
      }),
      false
    );
    assert.equal(
      shouldAutoOpenIncomingMatch({
        candidate: { ...base, endedAt: 1_005_000 },
        autoOpenedMatchIds: new Set(),
        activeTab: 'radar',
        activeMatchId: null,
      }),
      false
    );
    assert.equal(
      shouldAutoOpenIncomingMatch({
        candidate: { ...base, deletedByMe: true },
        autoOpenedMatchIds: new Set(),
        activeTab: 'radar',
        activeMatchId: null,
      }),
      false
    );
    assert.equal(
      shouldAutoOpenIncomingMatch({
        candidate: { ...base, blockedByMe: true },
        autoOpenedMatchIds: new Set(),
        activeTab: 'radar',
        activeMatchId: null,
      }),
      false
    );
    assert.equal(
      shouldAutoOpenIncomingMatch({
        candidate: { ...base, blockedByOther: true },
        autoOpenedMatchIds: new Set(),
        activeTab: 'radar',
        activeMatchId: null,
      }),
      false
    );
  });

  it('never redirects if already viewing the match or currently inside a different active chat', () => {
    const candidate = {
      id: 'match-new-2',
      status: 'active',
      endedAt: null,
      createdAt: 1_000_000,
    };

    // Already viewing this match
    assert.equal(
      shouldAutoOpenIncomingMatch({
        candidate,
        autoOpenedMatchIds: new Set(),
        activeTab: 'chat',
        activeMatchId: 'match-new-2',
      }),
      false
    );

    // Currently inside a different open chat screen
    assert.equal(
      shouldAutoOpenIncomingMatch({
        candidate,
        autoOpenedMatchIds: new Set(),
        activeTab: 'chat',
        activeMatchId: 'match-other-open',
      }),
      false
    );
  });

  it('enforces the 90-second recency window when requireRecentWithin90s is true (visibility/focus fallback)', () => {
    const now = 2_000_000;
    const recentMatch = {
      id: 'match-recent',
      status: 'active',
      endedAt: null,
      createdAt: now - (RECENT_ACCEPTED_MATCH_WINDOW_MS - 5_000),
    };
    const oldMatch = {
      id: 'match-old',
      status: 'active',
      endedAt: null,
      createdAt: now - (RECENT_ACCEPTED_MATCH_WINDOW_MS + 1_000),
    };

    assert.equal(
      shouldAutoOpenIncomingMatch({
        candidate: recentMatch,
        autoOpenedMatchIds: new Set(),
        activeTab: 'radar',
        activeMatchId: null,
        nowMs: now,
        requireRecentWithin90s: true,
      }),
      true
    );

    assert.equal(
      shouldAutoOpenIncomingMatch({
        candidate: oldMatch,
        autoOpenedMatchIds: new Set(),
        activeTab: 'radar',
        activeMatchId: null,
        nowMs: now,
        requireRecentWithin90s: true,
      }),
      false
    );
  });
});
