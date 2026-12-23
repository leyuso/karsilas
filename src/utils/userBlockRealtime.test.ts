import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  extractBlockedPeerIdsFromMatchBlockStates,
  filterSelfOutOfBlockedUserRows,
  isBlockedMessageErrorText,
  resolveUserBlockRealtimeEvent,
} from './userBlockRealtime';
import { applyMatchBlockStates, type MatchBlockStateRow } from './matchChatLifecycle';

describe('userBlockRealtime — Realtime user_blocks sync, self-exclusion & block error detection', () => {
  const ME = 'user-me-1111';
  const PEER = 'user-peer-2222';
  const OTHER = 'user-other-3333';

  it('resolves INSERT events involving currentUserId as blocker or blocked and ignores unrelated rows', () => {
    const byMe = resolveUserBlockRealtimeEvent({
      eventType: 'INSERT',
      currentUserId: ME,
      newRow: { blocker_id: ME, blocked_id: PEER },
    });
    assert.deepEqual(byMe, {
      relevant: true,
      eventType: 'INSERT',
      direction: 'blocked_by_me',
      peerId: PEER,
    });

    const byOther = resolveUserBlockRealtimeEvent({
      eventType: 'INSERT',
      currentUserId: ME,
      newRow: { blocker_id: PEER, blocked_id: ME },
    });
    assert.deepEqual(byOther, {
      relevant: true,
      eventType: 'INSERT',
      direction: 'blocked_by_other',
      peerId: PEER,
    });

    const unrelated = resolveUserBlockRealtimeEvent({
      eventType: 'INSERT',
      currentUserId: ME,
      newRow: { blocker_id: PEER, blocked_id: OTHER },
    });
    assert.equal(unrelated.relevant, false);
  });

  it('resolves DELETE events with full replica identity AND falls back to relevant re-sync when payload.old only has id', () => {
    const fullDeleteByOther = resolveUserBlockRealtimeEvent({
      eventType: 'DELETE',
      currentUserId: ME,
      oldRow: { id: 'row-1', blocker_id: PEER, blocked_id: ME },
    });
    assert.deepEqual(fullDeleteByOther, {
      relevant: true,
      eventType: 'DELETE',
      direction: 'blocked_by_other',
      peerId: PEER,
    });

    const defaultReplicaDelete = resolveUserBlockRealtimeEvent({
      eventType: 'DELETE',
      currentUserId: ME,
      oldRow: { id: 'row-1' },
    });
    assert.deepEqual(defaultReplicaDelete, {
      relevant: true,
      eventType: 'DELETE',
      direction: 'unknown',
      peerId: null,
    });

    const unrelatedDelete = resolveUserBlockRealtimeEvent({
      eventType: 'DELETE',
      currentUserId: ME,
      oldRow: { id: 'row-2', blocker_id: PEER, blocked_id: OTHER },
    });
    assert.equal(unrelatedDelete.relevant, false);
  });

  it('excludes currentUserId (blocked_id === currentUserId) and duplicates from get_my_blocked_users rows', () => {
    const rows = [
      { blocked_id: ME, display_name: 'Ben' },
      { blocked_id: PEER, display_name: 'Deniz' },
      { blocked_id: PEER, display_name: 'Deniz Dup' },
      { blocked_id: OTHER, display_name: 'Ege' },
      { blocked_id: '' },
    ];
    const filtered = filterSelfOutOfBlockedUserRows(rows, ME);
    assert.deepEqual(
      filtered.map((item) => item.id),
      [PEER, OTHER]
    );
  });

  it('extracts directional and combined blocked peer IDs from get_my_match_block_states', () => {
    const map = new Map<string, MatchBlockStateRow>([
      [
        'm-1',
        {
          match_id: 'm-1',
          peer_id: PEER,
          blocked_by_me: true,
          blocked_by_other: false,
          peer_display_name: 'Deniz',
          peer_avatar_url: null,
        },
      ],
      [
        'm-2',
        {
          match_id: 'm-2',
          peer_id: OTHER,
          blocked_by_me: false,
          blocked_by_other: true,
          peer_display_name: 'Ege',
          peer_avatar_url: null,
        },
      ],
    ]);

    const extracted = extractBlockedPeerIdsFromMatchBlockStates(map, ME);
    assert.deepEqual(extracted.blockedByMePeerIds, [PEER]);
    assert.deepEqual(extracted.blockedByOtherPeerIds, [OTHER]);
    assert.deepEqual(extracted.allBlockedPeerIds, [PEER, OTHER]);
  });

  it('authoritative applyMatchBlockStates clears stale blocked flags when a match is unblocked on server', () => {
    const existing = [
      {
        id: 'm-1',
        displayName: 'Deniz',
        avatarSrc: '',
        blockedByMe: true,
        blockedByOther: false,
      },
      {
        id: 'm-2',
        displayName: 'Ege',
        avatarSrc: '',
        blockedByMe: false,
        blockedByOther: true,
      },
    ];

    // Server returns empty map (no active blocks anymore) with authoritative: true
    const afterUnblock = applyMatchBlockStates(existing, new Map(), undefined, {
      authoritative: true,
    });
    assert.equal(afterUnblock.changed, true);
    assert.equal(afterUnblock.matches[0].blockedByMe, false);
    assert.equal(afterUnblock.matches[0].blockedByOther, false);
    assert.equal(afterUnblock.matches[1].blockedByMe, false);
    assert.equal(afterUnblock.matches[1].blockedByOther, false);
  });

  it('detects Turkish and English DB block errors from sendMessage', () => {
    assert.equal(isBlockedMessageErrorText('Engellenmiş kullanıcıyla mesajlaşılamaz.'), true);
    assert.equal(isBlockedMessageErrorText('Bu kişi seni engelledi.'), true);
    assert.equal(isBlockedMessageErrorText('user_block violation'), true);
    assert.equal(isBlockedMessageErrorText('Sohbet süresi doldu.'), false);
    assert.equal(isBlockedMessageErrorText(null), false);
  });
});
