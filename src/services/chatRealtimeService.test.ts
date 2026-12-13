import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { ChatMessage } from '../types/radar';
import {
  ONLINE_RECENCY_WINDOW_MS,
  extractOnlineUserIdsFromPresenceState,
  hasUnreadIncomingMessages,
  isPartnerOnline,
  markIncomingMessagesReadLocally,
  mergeRealtimeMessageRow,
  resolveMessageReceiptStatus,
} from './chatRealtimeService';

describe('chatRealtimeService — Online Presence, Typing, and Read Receipts', () => {
  test('extractOnlineUserIdsFromPresenceState collects keys and nested user_id values', () => {
    const set = extractOnlineUserIdsFromPresenceState({
      '11111111-1111-5111-8111-111111111111': [{ phx_ref: 'a', user_id: '11111111-1111-5111-8111-111111111111' }],
      'custom-key': [{ phx_ref: 'b', user_id: '22222222-2222-5222-8222-222222222222' }],
      unknown: [{ phx_ref: 'c' }],
    });

    assert.equal(set.has('11111111-1111-5111-8111-111111111111'), true);
    assert.equal(set.has('22222222-2222-5222-8222-222222222222'), true);
    assert.equal(set.has('unknown'), false);
  });

  test('isPartnerOnline treats Realtime Presence peers and <=60s last_seen_at peers as online', () => {
    const nowMs = 1_700_000_000_000;
    const presence = new Set(['peer-live']);

    assert.equal(
      isPartnerOnline({ partnerId: 'peer-live', onlineUserIds: presence, isOnlineFlag: false, nowMs }),
      true
    );

    // Recent last_seen_at within 60s -> online
    assert.equal(
      isPartnerOnline({
        partnerId: 'peer-recent',
        onlineUserIds: presence,
        isOnlineFlag: true,
        lastSeenAt: new Date(nowMs - 25_000).toISOString(),
        nowMs,
      }),
      true
    );

    // Stale last_seen_at older than 60s -> offline
    assert.equal(
      isPartnerOnline({
        partnerId: 'peer-stale',
        onlineUserIds: presence,
        isOnlineFlag: true,
        lastSeenAt: new Date(nowMs - ONLINE_RECENCY_WINDOW_MS - 5_000).toISOString(),
        nowMs,
      }),
      false
    );

    // Explicitly marked offline (`is_online = false`) -> offline even with recent timestamp
    assert.equal(
      isPartnerOnline({
        partnerId: 'peer-hidden',
        onlineUserIds: presence,
        isOnlineFlag: false,
        lastSeenAt: new Date(nowMs - 5_000).toISOString(),
        nowMs,
      }),
      false
    );
  });

  test('resolveMessageReceiptStatus distinguishes pending, delivered, and read states', () => {
    assert.equal(
      resolveMessageReceiptStatus({ deliveredAt: null, isRead: false, readAt: null }),
      'pending'
    );
    assert.equal(
      resolveMessageReceiptStatus({
        deliveredAt: '2026-01-01T10:00:00.000Z',
        isRead: false,
        readAt: null,
      }),
      'delivered'
    );
    assert.equal(
      resolveMessageReceiptStatus({
        deliveredAt: '2026-01-01T10:00:00.000Z',
        isRead: true,
        readAt: '2026-01-01T10:00:05.000Z',
      }),
      'read'
    );
    assert.equal(
      resolveMessageReceiptStatus({
        deliveredAt: null,
        isRead: false,
        readAt: '2026-01-01T10:00:05.000Z',
      }),
      'read'
    );
  });

  test('mergeRealtimeMessageRow appends new rows and patches read receipts in-place without duplicates', () => {
    const initial: ChatMessage[] = [
      {
        id: 'm1',
        senderId: 'me',
        text: 'Selam!',
        createdAt: 1000,
        deliveredAt: '2026-01-01T10:00:00.000Z',
        isRead: false,
        readAt: null,
      },
    ];

    const afterUpdate = mergeRealtimeMessageRow(initial, {
      id: 'm1',
      senderId: 'me',
      text: 'Selam!',
      createdAt: 1000,
      deliveredAt: '2026-01-01T10:00:00.000Z',
      isRead: true,
      readAt: '2026-01-01T10:00:04.000Z',
    });

    assert.equal(afterUpdate.length, 1);
    assert.equal(afterUpdate[0].isRead, true);
    assert.equal(afterUpdate[0].readAt, '2026-01-01T10:00:04.000Z');

    const afterInsert = mergeRealtimeMessageRow(afterUpdate, {
      id: 'm2',
      senderId: 'peer',
      text: 'Merhaba!',
      createdAt: 2000,
      deliveredAt: '2026-01-01T10:00:10.000Z',
      isRead: false,
      readAt: null,
    });

    assert.equal(afterInsert.length, 2);
    assert.equal(afterInsert[1].id, 'm2');
  });

  test('markIncomingMessagesReadLocally marks only partner messages as read', () => {
    const msgs: ChatMessage[] = [
      { id: 'm1', senderId: 'me', text: 'Selam', createdAt: 1000, isRead: false, readAt: null },
      { id: 'm2', senderId: 'peer', text: 'Merhaba', createdAt: 2000, isRead: false, readAt: null },
    ];

    assert.equal(hasUnreadIncomingMessages(msgs, 'me'), true);
    const updated = markIncomingMessagesReadLocally(msgs, 'me', '2026-01-01T10:05:00.000Z');
    assert.equal(updated[0].isRead, false);
    assert.equal(updated[1].isRead, true);
    assert.equal(updated[1].readAt, '2026-01-01T10:05:00.000Z');
    assert.equal(hasUnreadIncomingMessages(updated, 'me'), false);
  });
});
