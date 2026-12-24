import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ChatMessage, MatchThread } from '../types/radar';
import {
  applyMatchBlockStates,
  filterVisibleMessagesForUser,
  formatMatchEndedBannerText,
  getLatestVisibleMessage,
  isMatchActiveForRadarExclusion,
  isMatchChatBlocked,
  isMatchChatEnded,
  isMatchRowVisibleInInbox,
  markExpiredMatchesInPlace,
  mergeMatchLifecycleFields,
  resolveChatInboxStatusMeta,
  resolveChatReadOnlyBanner,
  resolveMyClearedAtMs,
  type MatchBlockStateRow,
} from './matchChatLifecycle';
import { getDiscoveryQueue } from '../services/radarService';
import { createInitialDemoProfiles, createInitialUserProfile } from '../data/demoProfiles';
import { resolveChatListUnreadCount } from '../services/chatV2Service';
import {
  mergeMatchesPreservingMessages,
  mergeMatchesPreservingMessagesIfChanged,
} from '../services/chatRealtimeService';
import { isMatchRowActive } from './acceptMeetupFlow';
import {
  CHAT_GENERAL_INFO_CARD_TITLE,
  CHAT_PINNED_SYSTEM_SAFETY_NOTICE,
  CHAT_SAFETY_DETAIL_BULLETS,
  CHAT_SAFETY_ROTATING_TIPS,
  RECEIVER_WARNING_OFFPLATFORM,
  selectDeterministicSafetyTipForMatch,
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

  it('merges ended_by/ended_at, cleared_by_*_at, and block states monotonically across match refreshes', () => {
    const prev = makeMatch({
      endedBy: 'user-b',
      endedAt: 20_000,
      clearedByAAt: 15_000,
      clearedByBAt: null,
      blockedByMe: true,
    });
    const staleFresh = makeMatch({
      endedBy: null,
      endedAt: null,
      clearedByAAt: 10_000,
      clearedByBAt: 18_000,
      displayName: 'Kullanıcı',
      blockedByMe: true,
    });

    const lifecycle = mergeMatchLifecycleFields(prev, staleFresh);
    assert.equal(lifecycle.endedAt, 20_000);
    assert.equal(lifecycle.endedBy, 'user-b');
    assert.equal(lifecycle.clearedByAAt, 15_000);
    assert.equal(lifecycle.clearedByBAt, 18_000);
    assert.equal(lifecycle.blockedByMe, true);

    const merged = mergeMatchesPreservingMessages([prev], [staleFresh]);
    assert.equal(merged[0].endedAt, 20_000);
    assert.equal(merged[0].endedBy, 'user-b');
    assert.equal(merged[0].clearedByAAt, 15_000);
    assert.equal(merged[0].clearedByBAt, 18_000);
    // Preserves non-generic display name if peer profile vanishes after block
    assert.equal(merged[0].displayName, 'Ayşe');

    // Referential stability detects when ended_at or blockedByOther changes
    const activePrev = [makeMatch()];
    const blockedFresh = [makeMatch({ blockedByOther: true })];
    const updated = mergeMatchesPreservingMessagesIfChanged(activePrev, blockedFresh);
    assert.notEqual(updated, activePrev);
    assert.equal(updated[0].blockedByOther, true);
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

  it('keeps ended, expired, and blocked chats visible in WhatsApp-style inbox and excludes only rows deleted by caller', () => {
    const endedRow = {
      id: 'match-ended',
      user_a: 'user-a',
      user_b: 'user-b',
      status: 'ended',
      ended_at: '2026-12-23T10:03:00Z',
      deleted_by_a_at: null,
      deleted_by_b_at: null,
    };
    const expiredRow = {
      id: 'match-expired',
      user_a: 'user-a',
      user_b: 'user-b',
      status: 'expired',
      expires_at: '2026-12-23T09:00:00Z',
      deleted_by_a_at: null,
      deleted_by_b_at: '2026-12-23T09:05:00Z',
    };
    const deletedByARow = {
      ...expiredRow,
      id: 'match-deleted-a',
      deleted_by_a_at: '2026-12-23T09:10:00Z',
    };

    assert.equal(isMatchRowVisibleInInbox(endedRow, 'user-a'), true);
    assert.equal(isMatchRowVisibleInInbox(expiredRow, 'user-a'), true);
    // Deleted by B hides only for B, never for A
    assert.equal(isMatchRowVisibleInInbox(expiredRow, 'user-b'), false);
    assert.equal(isMatchRowVisibleInInbox(deletedByARow, 'user-a'), false);
  });

  it('marks expired chats in place without removing them from state', () => {
    const now = 700_000;
    const activeExpired = makeMatch({
      id: 'm-exp',
      status: 'active',
      timerStartedAt: 100_000,
      expiresAt: 650_000,
    });
    const stillActive = makeMatch({
      id: 'm-live',
      status: 'active',
      timerStartedAt: 500_000,
      expiresAt: 1_100_000,
    });

    const result = markExpiredMatchesInPlace([activeExpired, stillActive], now);
    assert.equal(result.changed, true);
    assert.equal(result.matches.length, 2);
    assert.equal(result.matches[0].status, 'expired');
    assert.equal(result.matches[1].status, 'active');

    // Second pass is referentially stable
    const second = markExpiredMatchesInPlace(result.matches, now);
    assert.equal(second.changed, false);
    assert.equal(second.matches, result.matches);
  });

  it('merges get_my_match_block_states with peer_display_name and peer_avatar_url fallbacks', () => {
    const blockedMatch = makeMatch({
      id: 'm-blocked',
      displayName: 'Kullanıcı',
      avatarSrc: '/avatars/avatar-neutral-1.svg',
      blockedByMe: false,
      blockedByOther: false,
    });
    const blockMap = new Map<string, MatchBlockStateRow>([
      [
        'm-blocked',
        {
          match_id: 'm-blocked',
          peer_id: 'user-b',
          blocked_by_me: false,
          blocked_by_other: true,
          peer_display_name: 'Deniz',
          peer_avatar_url: 'https://cdn.example.com/deniz.jpg',
        },
      ],
    ]);

    const { matches, changed } = applyMatchBlockStates([blockedMatch], blockMap);
    assert.equal(changed, true);
    assert.equal(matches[0].blockedByOther, true);
    assert.equal(matches[0].blockedByMe, false);
    assert.equal(matches[0].displayName, 'Deniz');
    assert.equal(matches[0].avatarSrc, 'https://cdn.example.com/deniz.jpg');
    assert.equal(isMatchChatBlocked(matches[0]), true);
  });

  it('resolves WhatsApp-style read-only bottom banner in exact priority order and Turkish copy', () => {
    const now = 900_000;

    // Priority 1: blocked_by_other wins over everything else (even blocked_by_me, ended, expired)
    const p1 = resolveChatReadOnlyBanner(
      makeMatch({
        blockedByOther: true,
        blockedByMe: true,
        status: 'ended',
        endedBy: 'user-a',
        endedAt: 100_000,
        timerStartedAt: 10_000,
        expiresAt: 20_000,
      }),
      'user-a',
      now
    );
    assert.deepEqual(p1, {
      reason: 'blocked_by_other',
      message: 'Bu kişi seni engelledi. Artık mesaj gönderemezsin.',
    });

    // Priority 2: blocked_by_me wins over ended & expired
    const p2 = resolveChatReadOnlyBanner(
      makeMatch({
        blockedByOther: false,
        blockedByMe: true,
        status: 'ended',
        endedBy: 'user-b',
        endedAt: 100_000,
      }),
      'user-a',
      now
    );
    assert.deepEqual(p2, {
      reason: 'blocked_by_me',
      message: 'Bu kişiyi engelledin. Artık mesaj gönderemezsin.',
    });

    // Priority 3a: ended by other
    const p3a = resolveChatReadOnlyBanner(
      makeMatch({
        status: 'ended',
        endedBy: 'user-b',
        endedAt: 100_000,
      }),
      'user-a',
      now
    );
    assert.deepEqual(p3a, {
      reason: 'ended_by_other',
      message: 'Bu kişi sohbeti bitirdi. Artık mesaj gönderemezsin.',
    });

    // Priority 3b: ended by self
    const p3b = resolveChatReadOnlyBanner(
      makeMatch({
        status: 'ended',
        endedBy: 'user-a',
        endedAt: 100_000,
      }),
      'user-a',
      now
    );
    assert.deepEqual(p3b, {
      reason: 'ended_by_me',
      message: 'Sohbeti bitirdin. Eski mesajları okuyabilir veya sohbeti silebilirsin.',
    });

    // Priority 4: expired
    const p4 = resolveChatReadOnlyBanner(
      makeMatch({
        status: 'expired',
        timerStartedAt: 10_000,
        expiresAt: 20_000,
      }),
      'user-a',
      now
    );
    assert.deepEqual(p4, {
      reason: 'expired',
      message: 'Sohbet süresi doldu. Eski mesajları okuyabilir veya sohbeti silebilirsin.',
    });

    // Active non-blocked chat returns null
    const active = resolveChatReadOnlyBanner(
      makeMatch({
        status: 'active',
        timerStartedAt: 800_000,
        expiresAt: 1_400_000,
      }),
      'user-a',
      now
    );
    assert.equal(active, null);
  });

  it('resolves inbox muted status badges for blocked, ended, and expired conversations', () => {
    const now = 900_000;
    assert.equal(
      resolveChatInboxStatusMeta(makeMatch({ blockedByOther: true }), now)?.badge,
      'Engellendi'
    );
    assert.equal(
      resolveChatInboxStatusMeta(makeMatch({ status: 'ended', endedAt: 100_000 }), now)?.badge,
      'Sohbet sona erdi'
    );
    assert.equal(
      resolveChatInboxStatusMeta(makeMatch({ status: 'expired' }), now)?.badge,
      'Süre doldu'
    );
    assert.equal(
      resolveChatInboxStatusMeta(makeMatch({ status: 'active', timerStartedAt: null, expiresAt: null }), now),
      null
    );
  });

  it('selects deterministic Shield safety tips without timer/extension mentions and exposes exact 3 Detay bullets', () => {
    assert.equal(CHAT_SAFETY_ROTATING_TIPS.length, 4);
    assert.equal(CHAT_SAFETY_DETAIL_BULLETS.length, 3);

    for (const tip of CHAT_SAFETY_ROTATING_TIPS) {
      assert.equal(/10\s*dakika|\+10|uzat/i.test(tip), false);
    }

    const firstPick = selectDeterministicSafetyTipForMatch('match-uuid-1234');
    const secondPick = selectDeterministicSafetyTipForMatch('match-uuid-1234');
    assert.equal(firstPick, secondPick);
    assert.ok(CHAT_SAFETY_ROTATING_TIPS.includes(firstPick));

    // Across many IDs, all 4 rotating tips are reachable
    const seen = new Set<string>();
    for (let i = 0; i < 64; i += 1) {
      seen.add(selectDeterministicSafetyTipForMatch(`match-id-${i}`));
    }
    assert.equal(seen.size, 4);

    assert.equal(
      CHAT_SAFETY_DETAIL_BULLETS[0],
      "Şantaja karşı: Uygulamada fotoğraf gönderimi kapalıdır; seni hızla WhatsApp, Instagram veya Telegram'a çekip görüntü isteyenlere itibar etme."
    );
    assert.equal(
      CHAT_SAFETY_DETAIL_BULLETS[1],
      'Dolandırıcılığa karşı: Para, IBAN, hediye kartı, yatırım linki veya SMS kodu isteyen kimseye yanıt verme.'
    );
    assert.equal(
      CHAT_SAFETY_DETAIL_BULLETS[2],
      'Gizliliğin için: Telefon, ev/iş adresi ve sosyal medya hesaplarını karşındakini tanımadan paylaşma.'
    );
  });

  it('preserves legacy General Information Card exports and omits private-photo warnings', () => {
    assert.equal(CHAT_GENERAL_INFO_CARD_TITLE, 'Anlık ve Güvenli Sohbet');
    assert.equal(
      CHAT_PINNED_SYSTEM_SAFETY_NOTICE,
      'İkiniz de sohbete katıldığında 10 dakikalık süre başlar; isterseniz tek seferlik +10 dakika uzatabilirsiniz. Kişisel bilgilerini paylaşırken dikkatli ol; sohbeti dilediğin zaman bitirebilir veya bildirebilirsin.'
    );
    assert.equal(isMatchChatEnded({ status: 'ended', endedAt: null }), true);
    assert.equal(/özel fotoğraf/i.test(CHAT_PINNED_SYSTEM_SAFETY_NOTICE), false);
    assert.equal(/özel fotoğraf/i.test(RECEIVER_WARNING_OFFPLATFORM), false);
  });

  it('excludes users from Radar ONLY when a match is truly active (keeps expired and ended chats visible with past-chat badge)', () => {
    const now = 1_000_000;

    // Truly active match with future expiresAt -> excluded
    assert.equal(
      isMatchActiveForRadarExclusion(
        makeMatch({ id: 'm-active', profileId: 'u-active', status: 'active', endedAt: null, expiresAt: now + 60_000 }),
        now
      ),
      true
    );

    // Truly active match waiting for timer start (expiresAt: null) -> excluded
    assert.equal(
      isMatchActiveForRadarExclusion(
        makeMatch({ id: 'm-waiting', profileId: 'u-waiting', status: 'active', endedAt: null, expiresAt: null }),
        now
      ),
      true
    );

    // Default missing status treated as active when not ended and not expired -> excluded
    assert.equal(
      isMatchActiveForRadarExclusion({ status: undefined, ended_at: null, expires_at: new Date(now + 60_000).toISOString() }, now),
      true
    );

    // Ended via status -> NOT excluded
    assert.equal(
      isMatchActiveForRadarExclusion(
        makeMatch({ id: 'm-ended-status', profileId: 'u-ended-status', status: 'ended', endedAt: null, expiresAt: now + 60_000 }),
        now
      ),
      false
    );

    // Ended via endedAt / ended_at -> NOT excluded
    assert.equal(
      isMatchActiveForRadarExclusion(
        makeMatch({ id: 'm-ended-at', profileId: 'u-ended-at', status: 'active', endedAt: now - 5_000, expiresAt: now + 60_000 }),
        now
      ),
      false
    );
    assert.equal(
      isMatchActiveForRadarExclusion({ status: 'active', ended_at: '2026-12-23T10:00:00Z', expires_at: null }, now),
      false
    );

    // Expired via status or expiresAt <= now -> NOT excluded
    assert.equal(
      isMatchActiveForRadarExclusion(
        makeMatch({ id: 'm-expired-status', profileId: 'u-exp-status', status: 'expired', endedAt: null, expiresAt: now - 1_000 }),
        now
      ),
      false
    );
    assert.equal(
      isMatchActiveForRadarExclusion(
        makeMatch({ id: 'm-expired-time', profileId: 'u-exp-time', status: 'active', endedAt: null, expiresAt: now }),
        now
      ),
      false
    );
    assert.equal(
      isMatchActiveForRadarExclusion({ status: 'active', ended_at: null, expires_at: new Date(now - 1).toISOString() }, now),
      false
    );

    // Integration with getDiscoveryQueue: expired & ended chat peers stay on Radar with hasChattedBefore: true
    const matchesList: MatchThread[] = [
      makeMatch({ id: 'm1', profileId: 'peer-active', status: 'active', endedAt: null, expiresAt: now + 300_000 }),
      makeMatch({ id: 'm2', profileId: 'peer-expired', status: 'expired', endedAt: null, expiresAt: now - 10_000 }),
      makeMatch({ id: 'm3', profileId: 'peer-ended', status: 'ended', endedAt: now - 5_000, expiresAt: null }),
    ];
    const matchedProfileIds = matchesList
      .filter((m) => isMatchActiveForRadarExclusion(m, now))
      .map((m) => m.profileId);

    const baseUser = createInitialUserProfile(true);
    const baseDemo = createInitialDemoProfiles(now);
    const makeRadarProfile = (id: string, name: string, hasChattedBefore: boolean) => ({
      ...baseDemo[0],
      id,
      firstName: name,
      displayName: name,
      hasChattedBefore,
    });

    const queue = getDiscoveryQueue(
      [
        makeRadarProfile('peer-active', 'Aktif', false),
        makeRadarProfile('peer-expired', 'Süresi Dolan', true),
        makeRadarProfile('peer-ended', 'Bitirilen', true),
      ],
      {
        user: baseUser,
        isVisible: true,
        blindZones: [],
        distanceBand: 'area',
        radarScope: 'near_5km',
        intentFilter: 'all',
        mockGpsDetected: false,
        passedIds: [],
        wavedIds: [],
        matchedProfileIds,
        blockedIds: [],
        mutedIds: [],
      }
    );

    assert.deepEqual(
      queue.map((p) => p.id),
      ['peer-expired', 'peer-ended']
    );
    assert.equal(queue[0].hasChattedBefore, true);
    assert.equal(queue[1].hasChattedBefore, true);
  });
});

