import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ChatMessage, MatchThread } from '../types/radar';
import {
  filterVisibleMessagesForUser,
  formatMatchEndedBannerText,
  getLatestVisibleMessage,
  isMatchChatEnded,
  mergeMatchLifecycleFields,
  resolveMyClearedAtMs,
} from './matchChatLifecycle';
import { resolveChatListUnreadCount } from '../services/chatV2Service';
import {
  mergeMatchesPreservingMessages,
  mergeMatchesPreservingMessagesIfChanged,
} from '../services/chatRealtimeService';
import { isMatchRowActive } from './acceptMeetupFlow';
import {
  CHAT_GENERAL_INFO_CARD_TITLE,
  CHAT_PINNED_SYSTEM_SAFETY_NOTICE,
  RECEIVER_WARNING_OFFPLATFORM,
} from './chatSafetyGuard';

function makeMsg(
  id: string,
  senderId: string,
  createdAt: number,
  overrides: Partial<ChatMessage> = {}
): ChatMessage {
  return {
    id,
    senderId,
    text: `Mesaj ${id}`,
    createdAt,
    isRead: false,
    ...overrides,
  };
}

function makeMatch(overrides: Partial<MatchThread> = {}): MatchThread {
  return {
    id: 'match-1',
    profileId: 'user-b',
    displayName: 'Ayşe',
    avatarSrc: '/avatar.png',
    intent: 'coffee',
    quotedLiveNote: '',
    createdAt: 1_000,
    expiresAt: 600_000,
    status: 'active',
    isCurrentUserA: true,
    userAId: 'user-a',
    userBId: 'user-b',
    endedBy: null,
    endedAt: null,
    clearedByAAt: null,
    clearedByBAt: null,
    unreadCount: 0,
    messages: [],
    anomalyWarningActive: false,
    ...overrides,
  };
}

describe('matchChatLifecycle — separate Sohbeti Bitir (permanent lock) & Sohbeti Sil (per-user clear)', () => {
  it('resolves per-user cleared_by_*_at cutoff cleanly for user_a and user_b', () => {
    const match = makeMatch({
      clearedByAAt: 5_000,
      clearedByBAt: 9_000,
    });
    assert.equal(resolveMyClearedAtMs(match, 'user-a'), 5_000);
    assert.equal(resolveMyClearedAtMs(match, 'user-b'), 9_000);

    // Fallback to isCurrentUserA when explicit userAId/userBId are omitted
    const fallbackMatch = makeMatch({
      userAId: null,
      userBId: null,
      isCurrentUserA: false,
      clearedByAAt: 5_000,
      clearedByBAt: 9_000,
    });
    assert.equal(resolveMyClearedAtMs(fallbackMatch, 'unknown'), 9_000);
  });

  it('filters messages strictly newer than myClearedAt while keeping the other user unaffected and showing subsequent messages', () => {
    const m1 = makeMsg('m1', 'user-b', 2_000);
    const m2 = makeMsg('m2', 'user-a', 4_000);
    const m3 = makeMsg('m3', 'user-b', 7_000); // arrives AFTER user_a cleared at 5_000

    const match = makeMatch({
      clearedByAAt: 5_000,
      clearedByBAt: null,
      messages: [m1, m2],
    });

    // User A cleared at 5_000 -> sees empty list, zero unread, no preview message
    assert.deepEqual(
      filterVisibleMessagesForUser(match.messages, resolveMyClearedAtMs(match, 'user-a')),
      []
    );
    assert.equal(getLatestVisibleMessage(match, 'user-a'), undefined);
    assert.equal(resolveChatListUnreadCount({ ...match, unreadCount: 2 }, 'user-a'), 0);

    // User B did NOT clear -> still sees all messages & unread counts
    assert.equal(
      filterVisibleMessagesForUser(match.messages, resolveMyClearedAtMs(match, 'user-b')).length,
      2
    );
    assert.equal(getLatestVisibleMessage(match, 'user-b')?.id, 'm2');

    // A new message arrives later (createdAt > 5_000) -> visible to BOTH users and counted as unread for User A
    const afterNewMsg = { ...match, messages: [m1, m2, m3] };
    const visibleForA = filterVisibleMessagesForUser(
      afterNewMsg.messages,
      resolveMyClearedAtMs(afterNewMsg, 'user-a')
    );
    assert.deepEqual(
      visibleForA.map((m) => m.id),
      ['m3']
    );
    assert.equal(getLatestVisibleMessage(afterNewMsg, 'user-a')?.id, 'm3');
    assert.equal(resolveChatListUnreadCount(afterNewMsg, 'user-a'), 1);

    // Clearing does NOT lock the chat
    assert.equal(isMatchChatEnded(afterNewMsg), false);
  });

  it('detects permanently ended chats via ended_at and formats "[Username] sohbeti bitirdi" accurately', () => {
    const active = makeMatch();
    assert.equal(isMatchChatEnded(active), false);

    const endedByPeer = makeMatch({
      endedBy: 'user-b',
      endedAt: 10_000,
    });
    assert.equal(isMatchChatEnded(endedByPeer), true);
    assert.equal(
      formatMatchEndedBannerText({
        endedBy: endedByPeer.endedBy,
        currentUserId: 'user-a',
        currentUserDisplayName: 'Emre',
        peerDisplayName: 'Ayşe',
      }),
      'Ayşe sohbeti bitirdi'
    );

    const endedBySelf = makeMatch({
      endedBy: 'user-a',
      endedAt: 10_000,
    });
    assert.equal(
      formatMatchEndedBannerText({
        endedBy: endedBySelf.endedBy,
        currentUserId: 'user-a',
        currentUserDisplayName: 'Emre',
        peerDisplayName: 'Ayşe',
      }),
      'Emre sohbeti bitirdi'
    );

    // Safe fallback when display names are missing
    assert.equal(
      formatMatchEndedBannerText({
        endedBy: 'user-b',
        currentUserId: 'user-a',
        currentUserDisplayName: '',
        peerDisplayName: '',
      }),
      'Kullanıcı sohbeti bitirdi'
    );
    assert.equal(
      formatMatchEndedBannerText({
        endedBy: null,
        currentUserId: 'user-a',
        currentUserDisplayName: 'Emre',
        peerDisplayName: 'Ayşe',
      }),
      'Sohbet bitirildi'
    );
  });

  it('merges ended_by/ended_at and cleared_by_*_at monotonically across match refreshes', () => {
    const prev = makeMatch({
      endedBy: 'user-b',
      endedAt: 20_000,
      clearedByAAt: 15_000,
      clearedByBAt: null,
    });
    const staleFresh = makeMatch({
      endedBy: null,
      endedAt: null,
      clearedByAAt: 10_000,
      clearedByBAt: 18_000,
    });

    const lifecycle = mergeMatchLifecycleFields(prev, staleFresh);
    assert.equal(lifecycle.endedAt, 20_000);
    assert.equal(lifecycle.endedBy, 'user-b');
    assert.equal(lifecycle.clearedByAAt, 15_000);
    assert.equal(lifecycle.clearedByBAt, 18_000);

    const merged = mergeMatchesPreservingMessages([prev], [staleFresh]);
    assert.equal(merged[0].endedAt, 20_000);
    assert.equal(merged[0].endedBy, 'user-b');
    assert.equal(merged[0].clearedByAAt, 15_000);
    assert.equal(merged[0].clearedByBAt, 18_000);

    // Referential stability detects when ended_at changes
    const activePrev = [makeMatch()];
    const endedFresh = [makeMatch({ endedBy: 'user-b', endedAt: 30_000 })];
    const updated = mergeMatchesPreservingMessagesIfChanged(activePrev, endedFresh);
    assert.notEqual(updated, activePrev);
    assert.equal(updated[0].endedAt, 30_000);
  });

  it('keeps cleared and ended chats active in isMatchRowActive (cleared_by_*_at never permanently hides a match)', () => {
    const clearedRow = {
      id: 'match-1',
      user_a: 'user-a',
      user_b: 'user-b',
      status: 'active',
      timer_started_at: '2026-12-23T10:00:00Z',
      expires_at: '2026-12-23T10:10:00Z',
      cleared_by_a_at: '2026-12-23T10:02:00Z',
      cleared_by_b_at: null,
      ended_by: null,
      ended_at: null,
    };
    const now = Date.parse('2026-12-23T10:05:00Z');
    assert.equal(isMatchRowActive(clearedRow, 'user-a', now), true);
    assert.equal(isMatchRowActive(clearedRow, 'user-b', now), true);

    const endedRow = {
      ...clearedRow,
      ended_by: 'user-b',
      ended_at: '2026-12-23T10:03:00Z',
    };
    assert.equal(isMatchRowActive(endedRow, 'user-a', now), true);
  });

  it('ensures General Information Card matches the exact Turkish copy and receiver safety copy omits private-photo warnings', () => {
    assert.equal(CHAT_GENERAL_INFO_CARD_TITLE, 'Anlık ve Güvenli Sohbet');
    assert.equal(
      CHAT_PINNED_SYSTEM_SAFETY_NOTICE,
      'İkiniz de sohbete katıldığında 10 dakikalık süre başlar; isterseniz tek seferlik +10 dakika uzatabilirsiniz. Kişisel bilgilerini paylaşırken dikkatli ol; sohbeti dilediğin zaman bitirebilir veya bildirebilirsin.'
    );
    assert.equal(isMatchChatEnded({ status: 'ended', endedAt: null }), true);
    assert.equal(/özel fotoğraf/i.test(CHAT_PINNED_SYSTEM_SAFETY_NOTICE), false);
    assert.equal(/özel fotoğraf/i.test(RECEIVER_WARNING_OFFPLATFORM), false);
  });
});
