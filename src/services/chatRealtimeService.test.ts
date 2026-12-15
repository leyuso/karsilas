import test from 'node:test';
import assert from 'node:assert/strict';
import type { ChatMessage } from '../types/radar';
import {
  mergeChatMessages,
  mergeMatchesPreservingMessages,
  mergeRealtimeMessageRow,
  reconcileOptimisticMessage,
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

