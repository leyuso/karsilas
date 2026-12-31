import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { ChatMessage } from '../types/radar';
import {
  CHAT_REALTIME_FALLBACK_POLL_MS,
  MAX_IN_MEMORY_MESSAGES_PER_MATCH,
  applyRealtimeMessageToMatchesIfChanged,
  canRunPresenceHeartbeat,
  canTrackScopedChatPresence,
  extractScopedMatchOnlineUserIds,
  isChatRealtimeSubscribedStatus,
  isPartnerOnline,
  mergeChatMessages,
  mergeMatchesPreservingMessages,
  mergeMatchesPreservingMessagesIfChanged,
  mergeRealtimeMessageRow,
  reconcileOptimisticMessage,
  shouldRunChatPollingFallback,
  shouldRunSilentChatRefresh,
} from './chatRealtimeService';

function msg(overrides: Partial<ChatMessage> & { id: string; createdAt: number }): ChatMessage {
  return {
    senderId: 'user-a',
    text: 'Merhaba',
    imageUrl: null,
    deliveredAt: null,
    isRead: false,
    readAt: null,
    ...overrides,
  };
}

test('mergeRealtimeMessageRow preserves all previous messages and sorts ascending by createdAt', () => {
  const history: ChatMessage[] = [
    msg({ id: 'm1', senderId: 'user-a', text: 'Selam', createdAt: 1000 }),
    msg({ id: 'm2', senderId: 'user-b', text: 'Selam, nasılsın?', createdAt: 2000 }),
  ];

  // Incoming realtime message arrives
  const afterIncoming = mergeRealtimeMessageRow(
    history,
    msg({ id: 'm3', senderId: 'user-b', text: 'Kahve içer miyiz?', createdAt: 3000 })
  );
  assert.equal(afterIncoming.length, 3);
  assert.deepEqual(
    afterIncoming.map((m) => m.id),
    ['m1', 'm2', 'm3']
  );

  // Out-of-order older message arrives from history merge — still sorted ascending without dropping newer ones
  const afterBackfill = mergeChatMessages(afterIncoming, [
    msg({ id: 'm0', senderId: 'user-a', text: 'İlk mesaj', createdAt: 500 }),
  ]);
  assert.equal(afterBackfill.length, 4);
  assert.deepEqual(
    afterBackfill.map((m) => m.id),
    ['m0', 'm1', 'm2', 'm3']
  );
});

test('optimistic send + Realtime INSERT race never duplicates or drops previous messages', () => {
  const existing: ChatMessage[] = [
    msg({ id: 'm1', senderId: 'user-b', text: 'Merhaba!', createdAt: 10_000 }),
    msg({ id: 'm2', senderId: 'user-a', text: 'Selam!', createdAt: 20_000 }),
  ];

  const tempId = 'temp_out_30000_abcd';
  const optimistic = msg({
    id: tempId,
    senderId: 'user-a',
    text: 'Nasılsın?',
    createdAt: 30_000,
    deliveredAt: null,
  });

  // 1. Optimistic append
  const withOptimistic = mergeChatMessages(existing, [optimistic]);
  assert.equal(withOptimistic.length, 3);

  // 2. Realtime INSERT arrives BEFORE sendMessageToSupabase HTTP response returns
  const serverRow = msg({
    id: 'uuid-server-3',
    senderId: 'user-a',
    text: 'Nasılsın?',
    createdAt: 30_450,
    deliveredAt: '2026-12-14T10:00:30.450Z',
  });
  const afterRealtime = mergeRealtimeMessageRow(withOptimistic, serverRow);
  assert.equal(afterRealtime.length, 3);
  assert.deepEqual(
    afterRealtime.map((m) => m.id),
    ['m1', 'm2', 'uuid-server-3']
  );

  // 3. sendMessageToSupabase HTTP response resolves afterward and reconciles tempId
  const afterReconcile = reconcileOptimisticMessage(afterRealtime, tempId, serverRow);
  assert.equal(afterReconcile.length, 3);
  assert.deepEqual(
    afterReconcile.map((m) => m.id),
    ['m1', 'm2', 'uuid-server-3']
  );
});

test('partial server history fetch NEVER wipes out newly sent or realtime messages', () => {
  const localWithFresh: ChatMessage[] = [
    msg({ id: 'm1', text: 'Bir', createdAt: 1000 }),
    msg({ id: 'm2', text: 'İki', createdAt: 2000 }),
    msg({ id: 'temp_out_3000_xy', text: 'Üç (optimistic)', createdAt: 3000 }),
  ];

  // Stale/partial server query only returns m1 & m2
  const staleServerLoad: ChatMessage[] = [
    msg({ id: 'm1', text: 'Bir', createdAt: 1000, isRead: true, readAt: '2026-12-14T10:00:05Z' }),
    msg({ id: 'm2', text: 'İki', createdAt: 2000 }),
  ];

  const merged = mergeChatMessages(localWithFresh, staleServerLoad);
  assert.equal(merged.length, 3);
  assert.deepEqual(
    merged.map((m) => m.id),
    ['m1', 'm2', 'temp_out_3000_xy']
  );
  assert.equal(merged[0].isRead, true);
});

test('mergeMatchesPreservingMessages never collapses existing thread history to 1 message', () => {
  const prevMatches = [
    {
      id: 'match-1',
      messages: [
        msg({ id: 'm1', text: 'Bir', createdAt: 1000 }),
        msg({ id: 'm2', text: 'İki', createdAt: 2000 }),
        msg({ id: 'm3', text: 'Üç', createdAt: 3000 }),
      ],
    },
  ];

  const freshMatches = [
    {
      id: 'match-1',
      messages: [
        msg({ id: 'm3', text: 'Üç', createdAt: 3000, isRead: true }),
        msg({ id: 'm4', text: 'Dört', createdAt: 4000 }),
      ],
    },
  ];

  const merged = mergeMatchesPreservingMessages(prevMatches, freshMatches);
  assert.equal(merged.length, 1);
  assert.deepEqual(
    merged[0].messages.map((m) => m.id),
    ['m1', 'm2', 'm3', 'm4']
  );
  assert.equal(merged[0].messages[2].isRead, true);
});

test('mergeMatchesPreservingMessages preserves non-null timerStartedAt and expiresAt against stale null/undefined refreshes', () => {
  const startedAt = Date.parse('2026-12-22T12:00:36.000Z');
  const expiresAt = Date.parse('2026-12-22T12:10:36.000Z');

  const prevMatches = [
    {
      id: 'match-race',
      status: 'active',
      timerStartedAt: startedAt,
      expiresAt,
      extendedOnce: false,
      extensionRequestedBy: null,
      messages: [msg({ id: 'm1', text: 'Selam', createdAt: startedAt + 1000 })],
    },
  ];

  // Stale list refresh resolved ~0.5s after join_match_chat with timer_started_at: null / undefined
  const staleFreshMatches = [
    {
      id: 'match-race',
      status: 'active',
      timerStartedAt: null as number | null,
      expiresAt: null as number | null,
      extendedOnce: false,
      extensionRequestedBy: null,
      messages: [msg({ id: 'm1', text: 'Selam', createdAt: startedAt + 1000 })],
    },
  ];

  const merged = mergeMatchesPreservingMessages(prevMatches, staleFreshMatches);
  assert.equal(merged[0].timerStartedAt, startedAt);
  assert.equal(merged[0].expiresAt, expiresAt);
});

test('mergeRealtimeMessageRow merges edited text, pinned toggle, and soft-deleted state cleanly', () => {
  const base: ChatMessage[] = [
    msg({
      id: 'm1',
      senderId: 'user-a',
      text: 'İlk metin',
      createdAt: 1000,
      isPinned: false,
      editedAt: null,
      isDeleted: false,
    }),
  ];

  // 1. Edit message
  const afterEdit = mergeRealtimeMessageRow(
    base,
    msg({
      id: 'm1',
      senderId: 'user-a',
      text: 'Düzenlenmiş metin',
      createdAt: 1000,
      editedAt: '2026-12-15T10:01:00.000Z',
    })
  );
  assert.equal(afterEdit[0].text, 'Düzenlenmiş metin');
  assert.equal(afterEdit[0].editedAt, '2026-12-15T10:01:00.000Z');
  assert.equal(afterEdit[0].isDeleted, false);

  // 2. Pin then unpin message
  const afterPin = mergeRealtimeMessageRow(
    afterEdit,
    msg({
      id: 'm1',
      senderId: 'user-a',
      text: 'Düzenlenmiş metin',
      createdAt: 1000,
      isPinned: true,
    })
  );
  assert.equal(afterPin[0].isPinned, true);

  const afterUnpin = mergeRealtimeMessageRow(
    afterPin,
    msg({
      id: 'm1',
      senderId: 'user-a',
      text: 'Düzenlenmiş metin',
      createdAt: 1000,
      isPinned: false,
    })
  );
  assert.equal(afterUnpin[0].isPinned, false);

  // 3. Soft delete clears text & forces isPinned=false
  const afterDelete = mergeRealtimeMessageRow(
    afterPin,
    msg({
      id: 'm1',
      senderId: 'user-a',
      text: '',
      createdAt: 1000,
      isDeleted: true,
      isPinned: true,
    })
  );
  assert.equal(afterDelete[0].isDeleted, true);
  assert.equal(afterDelete[0].text, '');
  assert.equal(afterDelete[0].isPinned, false);
});

test('shouldRunChatPollingFallback enforces 15000ms cadence and runs only when visible, online, and realtime disconnected', () => {
  assert.equal(CHAT_REALTIME_FALLBACK_POLL_MS, 15_000);
  assert.equal(isChatRealtimeSubscribedStatus('SUBSCRIBED'), true);
  assert.equal(isChatRealtimeSubscribedStatus('CHANNEL_ERROR'), false);
  assert.equal(isChatRealtimeSubscribedStatus('TIMED_OUT'), false);
  assert.equal(isChatRealtimeSubscribedStatus('CLOSED'), false);

  // Connected Realtime -> fallback polling MUST stay off
  assert.equal(
    shouldRunChatPollingFallback({
      isAuthenticated: true,
      userId: 'u-1',
      isHidden: false,
      isOnline: true,
      isFetching: false,
      isRealtimeConnected: true,
    }),
    false
  );

  // Disconnected Realtime + visible + online + idle -> fallback polling runs
  assert.equal(
    shouldRunChatPollingFallback({
      isAuthenticated: true,
      userId: 'u-1',
      isHidden: false,
      isOnline: true,
      isFetching: false,
      isRealtimeConnected: false,
    }),
    true
  );

  // Hidden / offline / in-flight / unauthenticated -> never runs even when disconnected
  assert.equal(
    shouldRunChatPollingFallback({
      isAuthenticated: true,
      userId: 'u-1',
      isHidden: true,
      isOnline: true,
      isFetching: false,
      isRealtimeConnected: false,
    }),
    false
  );
  assert.equal(
    shouldRunChatPollingFallback({
      isAuthenticated: true,
      userId: 'u-1',
      isHidden: false,
      isOnline: false,
      isFetching: false,
      isRealtimeConnected: false,
    }),
    false
  );
  assert.equal(
    shouldRunChatPollingFallback({
      isAuthenticated: true,
      userId: 'u-1',
      isHidden: false,
      isOnline: true,
      isFetching: true,
      isRealtimeConnected: false,
    }),
    false
  );
  assert.equal(
    shouldRunSilentChatRefresh({
      isAuthenticated: false,
      userId: 'u-1',
      isHidden: false,
      isOnline: true,
      isFetching: false,
    }),
    false
  );
});

test('applyRealtimeMessageToMatchesIfChanged updates unread state via Realtime while preserving referential stability on duplicates', () => {
  const prev = [
    {
      id: 'match-1',
      displayName: 'Deneme',
      unreadCount: 0,
      messages: [msg({ id: 'm1', senderId: 'peer-1', text: 'Selam', createdAt: 1000, isRead: true, readAt: '2026-12-18T10:00:00Z' })],
    },
    {
      id: 'match-2',
      displayName: 'Emre',
      unreadCount: 0,
      messages: [msg({ id: 'm2', senderId: 'peer-2', text: 'Naber', createdAt: 2000, isRead: false })],
    },
  ];

  // Duplicate Realtime event -> exact same array reference, changed=false
  const dupRes = applyRealtimeMessageToMatchesIfChanged(
    prev,
    'match-2',
    msg({ id: 'm2', senderId: 'peer-2', text: 'Naber', createdAt: 2000, isRead: false })
  );
  assert.equal(dupRes.matched, true);
  assert.equal(dupRes.changed, false);
  assert.equal(dupRes.matches, prev);

  // New incoming unread message on match-2 -> updates only match-2, preserves match-1 reference
  const insertRes = applyRealtimeMessageToMatchesIfChanged(
    prev,
    'match-2',
    msg({ id: 'm3', senderId: 'peer-2', text: 'Kahve?', createdAt: 3000, isRead: false })
  );
  assert.equal(insertRes.matched, true);
  assert.equal(insertRes.changed, true);
  assert.notEqual(insertRes.matches, prev);
  assert.equal(insertRes.matches[0], prev[0]);
  assert.equal(insertRes.matches[1].messages.length, 2);

  // Realtime UPDATE marking m3 read from another device -> updates read flag cleanly
  const readRes = applyRealtimeMessageToMatchesIfChanged(
    insertRes.matches,
    'match-2',
    msg({ id: 'm3', senderId: 'peer-2', text: 'Kahve?', createdAt: 3000, isRead: true, readAt: '2026-12-18T10:05:00Z' })
  );
  assert.equal(readRes.matched, true);
  assert.equal(readRes.changed, true);
  assert.equal(readRes.matches[1].messages[1].isRead, true);

  // Unknown matchId -> matched=false, exact same array reference
  const unknownRes = applyRealtimeMessageToMatchesIfChanged(
    prev,
    'match-unknown',
    msg({ id: 'm9', senderId: 'peer-9', text: 'Merhaba', createdAt: 9000, isRead: false })
  );
  assert.equal(unknownRes.matched, false);
  assert.equal(unknownRes.changed, false);
  assert.equal(unknownRes.matches, prev);
});

test('mergeMatchesPreservingMessagesIfChanged returns identical reference when nothing changed and updates when unread/messages change', () => {
  const prev = [
    {
      id: 'match-1',
      displayName: 'Deneme',
      unreadCount: 0,
      status: 'active',
      timerStartedAt: 1000,
      expiresAt: 601_000,
      partnerIsOnline: true,
      messages: [msg({ id: 'm1', senderId: 'peer', text: 'Selam', createdAt: 1000, isRead: true, readAt: '2026-12-18T10:00:00Z' })],
    },
    {
      id: 'match-2',
      displayName: 'Emre',
      unreadCount: 0,
      status: 'active',
      timerStartedAt: 2000,
      expiresAt: 602_000,
      partnerIsOnline: false,
      messages: [msg({ id: 'm2', senderId: 'peer-2', text: 'Naber', createdAt: 2000, isRead: false })],
    },
  ];

  // Identical payload (even with stale unread flag on already-read local message) -> returns exact same array reference
  const unchangedFresh = [
    {
      ...prev[0],
      messages: [msg({ id: 'm1', senderId: 'peer', text: 'Selam', createdAt: 1000, isRead: false, readAt: null })],
    },
    {
      ...prev[1],
      messages: [msg({ id: 'm2', senderId: 'peer-2', text: 'Naber', createdAt: 2000, isRead: false })],
    },
  ];
  const afterUnchanged = mergeMatchesPreservingMessagesIfChanged(prev, unchangedFresh);
  assert.equal(afterUnchanged, prev);

  // New incoming message arrives on match-2 -> returns new array while reusing unchanged match-1 reference
  const withNewIncoming = [
    unchangedFresh[0],
    {
      ...prev[1],
      messages: [
        ...prev[1].messages,
        msg({ id: 'm3', senderId: 'peer-2', text: 'Yeni mesaj!', createdAt: 3000, isRead: false }),
      ],
    },
  ];
  const afterIncoming = mergeMatchesPreservingMessagesIfChanged(prev, withNewIncoming);
  assert.notEqual(afterIncoming, prev);
  assert.equal(afterIncoming[0], prev[0]);
  assert.notEqual(afterIncoming[1], prev[1]);
  assert.equal(afterIncoming[1].messages.length, 2);
});

test('mergeChatMessages caps stored messages per match to the latest 200 in ascending chronological order', () => {
  assert.equal(MAX_IN_MEMORY_MESSAGES_PER_MATCH, 200);

  const initial210: ChatMessage[] = Array.from({ length: 210 }, (_, idx) =>
    msg({
      id: `m-${String(idx + 1).padStart(3, '0')}`,
      text: `Mesaj ${idx + 1}`,
      createdAt: (idx + 1) * 1000,
    })
  );

  // Merging with empty incoming still enforces the 200-message cap
  const cappedInitial = mergeChatMessages(initial210, []);
  assert.equal(cappedInitial.length, 200);
  assert.equal(cappedInitial[0].id, 'm-011');
  assert.equal(cappedInitial[199].id, 'm-210');

  // Appending 15 newer messages shifts the window forward chronologically
  const newer15: ChatMessage[] = Array.from({ length: 15 }, (_, idx) =>
    msg({
      id: `m-${String(211 + idx).padStart(3, '0')}`,
      text: `Mesaj ${211 + idx}`,
      createdAt: (211 + idx) * 1000,
    })
  );
  const afterNewer = mergeChatMessages(cappedInitial, newer15);
  assert.equal(afterNewer.length, 200);
  assert.equal(afterNewer[0].id, 'm-026');
  assert.equal(afterNewer[199].id, 'm-225');
});

test('scoped presence & heartbeat guards block frozen, un-onboarded, and blocked accounts', () => {
  const activeOnboarded = {
    isAuthenticated: true,
    authGateReady: true,
    accountGateState: 'ACTIVE',
    onboardingCompleted: true,
    isFrozen: false,
    matchId: 'match-123',
    isMatchBlocked: false,
  };

  assert.equal(canRunPresenceHeartbeat(activeOnboarded), true);
  assert.equal(canTrackScopedChatPresence(activeOnboarded), true);

  // Frozen account MUST NEVER track presence or send heartbeat
  assert.equal(canRunPresenceHeartbeat({ ...activeOnboarded, isFrozen: true }), false);
  assert.equal(canTrackScopedChatPresence({ ...activeOnboarded, isFrozen: true }), false);
  assert.equal(canRunPresenceHeartbeat({ ...activeOnboarded, accountGateState: 'FROZEN' }), false);
  assert.equal(canTrackScopedChatPresence({ ...activeOnboarded, accountGateState: 'FROZEN' }), false);

  // Incomplete onboarding MUST NEVER track presence or send heartbeat
  assert.equal(canRunPresenceHeartbeat({ ...activeOnboarded, onboardingCompleted: false }), false);
  assert.equal(canTrackScopedChatPresence({ ...activeOnboarded, onboardingCompleted: false }), false);
  assert.equal(
    canTrackScopedChatPresence({ ...activeOnboarded, accountGateState: 'ONBOARDING_REQUIRED' }),
    false
  );

  // Blocked match or missing matchId MUST NOT track scoped chat presence
  assert.equal(canTrackScopedChatPresence({ ...activeOnboarded, isMatchBlocked: true }), false);
  assert.equal(canTrackScopedChatPresence({ ...activeOnboarded, matchId: null }), false);
  assert.equal(canTrackScopedChatPresence({ ...activeOnboarded, matchId: '   ' }), false);
});

test('extractScopedMatchOnlineUserIds isolates expected match partner and ignores self/strangers', () => {
  const state = {
    'user-self': [{ user_id: 'user-self', online_at: '2026-12-31T00:00:00Z' }],
    'user-partner': [{ user_id: 'user-partner', online_at: '2026-12-31T00:00:00Z' }],
    'user-stranger': [{ user_id: 'user-stranger', online_at: '2026-12-31T00:00:00Z' }],
  };

  const scopedWithPartner = extractScopedMatchOnlineUserIds(state, {
    currentUserId: 'user-self',
    expectedPartnerId: 'user-partner',
  });
  assert.deepEqual([...scopedWithPartner], ['user-partner']);

  const scopedWithoutPartnerId = extractScopedMatchOnlineUserIds(state, {
    currentUserId: 'user-self',
  });
  assert.equal(scopedWithoutPartnerId.has('user-self'), false);
  assert.equal(scopedWithoutPartnerId.has('user-partner'), true);
});

test('isPartnerOnline works via server-filtered fields without a global presence channel', () => {
  const nowMs = Date.parse('2026-12-31T10:00:00.000Z');

  // Server-filtered match row marks partner online + recent last_seen_at -> online even with empty Set
  assert.equal(
    isPartnerOnline({
      partnerId: 'peer-1',
      onlineUserIds: new Set(),
      isOnlineFlag: true,
      lastSeenAt: '2026-12-31T09:59:30.000Z',
      nowMs,
    }),
    true
  );

  // Server-filtered match row marks partner offline -> offline
  assert.equal(
    isPartnerOnline({
      partnerId: 'peer-1',
      onlineUserIds: new Set(),
      isOnlineFlag: false,
      lastSeenAt: '2026-12-31T09:59:50.000Z',
      nowMs,
    }),
    false
  );

  // Scoped active chat-room presence marks partner online immediately
  assert.equal(
    isPartnerOnline({
      partnerId: 'peer-1',
      onlineUserIds: new Set(['peer-1']),
      isOnlineFlag: false,
      lastSeenAt: null,
      nowMs,
    }),
    true
  );
});

test('no global all-user Realtime presence broadcast channel remains in App.tsx or chatRealtimeService.ts', () => {
  const appSource = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
  const serviceSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/services/chatRealtimeService.ts'),
    'utf8'
  );

  assert.equal(appSource.includes('kar-presence-global'), false);
  assert.equal(appSource.includes('GLOBAL_PRESENCE_CHANNEL_NAME'), false);
  assert.equal(serviceSource.includes('kar-presence-global'), false);
  assert.equal(serviceSource.includes('GLOBAL_PRESENCE_CHANNEL_NAME'), false);
});



