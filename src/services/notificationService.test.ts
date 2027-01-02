import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  computeUnreadNotificationCount,
  dedupeAndPrependNotification,
  filterNotificationsExcludingBlocked,
  formatRelativeTurkishTime,
  formatSoftMatchNotificationCopy,
  getCountdownWarningThreshold,
  isInAppNotificationVisible,
  mapNotificationRowWithProfile,
  resolveEffectiveUnreadNotificationCount,
  rollbackFailedClearAllNotifications,
  rollbackFailedMarkAllNotificationsRead,
  rollbackFailedNotificationDelete,
  truncateNotificationBody,
} from './notificationService';
import {
  buildBlockedUsersSummary,
  resolveBlockedUserDisplayName,
} from './betaSupabaseService';
import { mapSupabaseAuthError } from './authService';
import type { AppNotification } from '../types/radar';

describe('notificationService — real-time notifications, Turkish timestamps & countdown thresholds', () => {
  it('formats Turkish relative timestamps cleanly', () => {
    const now = Date.parse('2026-06-01T12:00:00.000Z');
    assert.equal(formatRelativeTurkishTime(now - 10_000, now), 'Az önce');
    assert.equal(formatRelativeTurkishTime(now - 2 * 60_000, now), '2 dk önce');
    assert.equal(formatRelativeTurkishTime(now - 65 * 60_000, now), '1 sa önce');
    assert.equal(formatRelativeTurkishTime(now - 3 * 24 * 3600_000, now), '3 gün önce');
    assert.equal(formatRelativeTurkishTime(now - 14 * 24 * 3600_000, now), '2 hf önce');
  });

  it('truncates long message notification bodies to 80 characters cleanly', () => {
    const shortMsg = 'Selam, kahve içelim mi?';
    assert.equal(truncateNotificationBody(shortMsg, 80), shortMsg);

    const longMsg = 'A'.repeat(120);
    const truncated = truncateNotificationBody(longMsg, 80);
    assert.equal(truncated.length, 80);
    assert.ok(truncated.endsWith('…'));
  });

  it('deduplicates incoming realtime notifications by id and computes unread count accurately', () => {
    const n1: AppNotification = {
      id: 'n1',
      userId: 'u1',
      type: 'meetup_request',
      title: 'Yeni Tanışma İsteği',
      body: 'Selin seninle tanışmak istedi.',
      status: 'pending',
      isRead: false,
      createdAt: '2026-06-01T11:58:00.000Z',
    };
    const n2: AppNotification = {
      id: 'n2',
      userId: 'u1',
      type: 'message',
      title: 'Kaan mesaj gönderdi',
      body: 'Merhaba!',
      status: 'info',
      isRead: true,
      createdAt: '2026-06-01T11:55:00.000Z',
    };

    const prepended = dedupeAndPrependNotification([n2, n1], { ...n1, body: 'Güncel metin' });
    assert.equal(prepended.length, 2);
    assert.equal(prepended[0].id, 'n1');
    assert.equal(prepended[0].body, 'Güncel metin');
    assert.equal(computeUnreadNotificationCount(prepended), 1);
  });

  it('excludes chat message rows from in-app Bildirimler visibility and unread badge count', () => {
    assert.equal(isInAppNotificationVisible({ type: 'meetup_request' }), true);
    assert.equal(isInAppNotificationVisible({ type: 'match' }), true);
    assert.equal(isInAppNotificationVisible({ type: 'countdown_warning' }), true);
    assert.equal(isInAppNotificationVisible({ type: 'message' }), false);
    assert.equal(isInAppNotificationVisible({ type: 'new_message' }), false);

    const unreadMessage: AppNotification = {
      id: 'm-unread',
      userId: 'u1',
      type: 'message',
      title: 'Kaan mesaj gönderdi',
      body: 'Selam!',
      status: 'info',
      isRead: false,
      createdAt: '2026-06-01T11:59:00.000Z',
    };
    const unreadMatch: AppNotification = {
      id: 'match-unread',
      userId: 'u1',
      type: 'match',
      title: 'Yeni Eşleşme',
      body: 'Selin ile eşleştin!',
      status: 'info',
      isRead: false,
      createdAt: '2026-06-01T11:58:00.000Z',
    };

    assert.equal(computeUnreadNotificationCount([unreadMessage, unreadMatch]), 1);
  });

  it('detects 2-minute and 1-minute countdown warning thresholds for 10-min chats', () => {
    assert.equal(getCountdownWarningThreshold(5 * 60_000), null);
    assert.equal(getCountdownWarningThreshold(2 * 60_000), 2);
    assert.equal(getCountdownWarningThreshold(90_000), 2);
    assert.equal(getCountdownWarningThreshold(60_000), 1);
    assert.equal(getCountdownWarningThreshold(15_000), 1);
    assert.equal(getCountdownWarningThreshold(0), null);
    assert.equal(getCountdownWarningThreshold(-5_000), null);
  });

  it('enriches notification rows with actor profile name, age, profession, and resolved avatar URL', () => {
    const mapped = mapNotificationRowWithProfile(
      {
        id: 'notif-42',
        user_id: 'u-me',
        actor_id: 'u-selin',
        type: 'meetup_request',
        title: 'Yeni Tanışma İsteği',
        body: 'Selin seninle tanışmak istedi.',
        status: 'pending',
        is_read: false,
        created_at: '2026-06-01T11:59:00.000Z',
      },
      {
        id: 'u-selin',
        nickname: 'Selin Kaya',
        age: 26,
        profession: 'Ürün Tasarımcısı',
        gender: 'female',
        avatar_url: 'u-selin/avatar-123.jpg',
      }
    );

    assert.equal(mapped.actorName, 'Selin Kaya');
    assert.equal(mapped.actorAge, 26);
    assert.equal(mapped.actorProfession, 'Ürün Tasarımcısı');
    assert.ok(
      mapped.actorAvatarUrl?.includes(
        '/storage/v1/object/public/avatars/u-selin/avatar-123.jpg'
      )
    );
  });

  it('maps Supabase Google OAuth and Auth error messages to friendly Turkish copy', () => {
    assert.equal(
      mapSupabaseAuthError('access_denied'),
      'Google giriş işlemi iptal edildi.'
    );
    assert.ok(
      mapSupabaseAuthError('Unsupported provider').includes('Google')
    );
    assert.ok(
      mapSupabaseAuthError('network error').includes('Bağlantı')
    );
    assert.ok(mapSupabaseAuthError(undefined).includes('tekrar dene'));
  });

  it('immediately removes blocked user notifications and drops unread badge count to 0', () => {
    const blockedActorId = 'user-asli-123';
    const otherActorId = 'user-can-456';

    const list: AppNotification[] = [
      {
        id: 'n-blocked-1',
        userId: 'u-me',
        actorId: blockedActorId,
        type: 'meetup_request',
        title: 'Yeni Tanışma İsteği',
        body: 'Aslı seninle tanışmak istedi.',
        status: 'pending',
        isRead: false,
        createdAt: '2026-06-01T12:00:00.000Z',
      },
      {
        id: 'n-blocked-2',
        userId: 'u-me',
        actorId: blockedActorId,
        type: 'match',
        title: 'Yeni Eşleşme',
        body: 'Aslı ile eşleştin!',
        status: 'info',
        isRead: false,
        createdAt: '2026-06-01T11:55:00.000Z',
      },
      {
        id: 'n-other-read',
        userId: 'u-me',
        actorId: otherActorId,
        type: 'match',
        title: 'Yeni Eşleşme',
        body: 'Can ile eşleştin!',
        status: 'info',
        isRead: true,
        createdAt: '2026-06-01T11:50:00.000Z',
      },
      {
        id: 'n-system',
        userId: 'u-me',
        actorId: null,
        type: 'countdown_warning',
        title: 'Süre uyarısı',
        body: 'Son 5 dakika',
        status: 'info',
        isRead: true,
        createdAt: '2026-06-01T11:45:00.000Z',
      },
    ];

    assert.equal(computeUnreadNotificationCount(list), 2);

    const cleaned = filterNotificationsExcludingBlocked(list, [blockedActorId]);
    assert.equal(cleaned.length, 2);
    assert.deepEqual(
      cleaned.map((n) => n.id),
      ['n-other-read', 'n-system']
    );
    assert.equal(computeUnreadNotificationCount(cleaned), 0);
  });

  it('resolves actual blocked user display names and avatars even after removal from active radar/matches', () => {
    assert.equal(
      resolveBlockedUserDisplayName({ display_name: 'Aslı', nickname: null }),
      'Aslı'
    );
    assert.equal(
      resolveBlockedUserDisplayName({ nickname: 'Mert', display_name: 'Mert K.' }),
      'Mert'
    );
    assert.equal(resolveBlockedUserDisplayName(null, 'Deniz'), 'Deniz');
    assert.equal(resolveBlockedUserDisplayName(null, null), 'Engellenen Kullanıcı');

    const summary = buildBlockedUsersSummary(
      ['u-asli', 'u-unknown'],
      {
        'u-asli': {
          id: 'u-asli',
          displayName: 'Aslı',
          avatarUrl: 'https://cdn.example.com/asli.jpg',
          areaLabel: 'Kadıköy',
        },
      },
      [],
      []
    );

    assert.equal(summary.length, 2);
    assert.equal(summary[0].displayName, 'Aslı');
    assert.equal(summary[0].avatarUrl, 'https://cdn.example.com/asli.jpg');
    assert.equal(summary[0].areaLabel, 'Kadıköy');
    assert.equal(summary[1].displayName, 'Engellenen Kullanıcı');
  });

  it('softens harsh match notification exclamation copy into sparkle emoji', () => {
    assert.equal(formatSoftMatchNotificationCopy('Selin ile eşleştin!'), 'Selin ile eşleştin ✨');
    assert.equal(formatSoftMatchNotificationCopy('Eşleştiniz!'), 'Eşleştiniz ✨');
    assert.equal(
      formatSoftMatchNotificationCopy('Mert ile eşleştin! 10 dakikalık sohbet başladı.'),
      'Mert ile eşleştin ✨ 10 dakikalık sohbet başladı.'
    );

    const mappedMatch = mapNotificationRowWithProfile({
      id: 'notif-match-1',
      user_id: 'u-me',
      actor_id: 'u-selin',
      type: 'match',
      title: 'Eşleştiniz!',
      body: 'Selin ile eşleştin!',
      status: 'info',
      is_read: false,
      created_at: '2026-06-01T12:00:00.000Z',
    });

    assert.equal(mappedMatch.title, 'Eşleştiniz ✨');
    assert.equal(mappedMatch.body, 'Selin ile eşleştin ✨');
  });

  it('uses cached unread count only before hydration and never sticks at non-zero once emptied', () => {
    // Before notifications are loaded, startup/bootstrap cache drives badge
    assert.equal(
      resolveEffectiveUnreadNotificationCount({
        notifications: [],
        notificationsHydrated: false,
        cachedUnreadCount: 3,
      }),
      3
    );

    // Once hydrated/mutated to empty [], stale cachedUnreadCount must NOT stick
    assert.equal(
      resolveEffectiveUnreadNotificationCount({
        notifications: [],
        notificationsHydrated: true,
        cachedUnreadCount: 3,
      }),
      0
    );

    const readNotif: AppNotification = {
      id: 'n-read',
      userId: 'u-me',
      type: 'match',
      title: 'Eşleşme',
      body: 'Okundu',
      status: 'info',
      isRead: true,
      createdAt: '2026-06-01T12:00:00.000Z',
    };
    assert.equal(
      resolveEffectiveUnreadNotificationCount({
        notifications: [readNotif],
        notificationsHydrated: true,
        cachedUnreadCount: 5,
      }),
      0
    );
  });

  it('rolls back a single failed notification delete without dropping realtime inserts or resurrecting other deletions', () => {
    const notifA: AppNotification = {
      id: 'n-a',
      userId: 'u-me',
      type: 'meetup_request',
      title: 'İstek A',
      body: 'A',
      status: 'pending',
      isRead: false,
      createdAt: '2026-06-01T12:00:00.000Z',
    };
    const notifC: AppNotification = {
      id: 'n-c',
      userId: 'u-me',
      type: 'meetup_request',
      title: 'Yeni Realtime İstek C',
      body: 'C',
      status: 'pending',
      isRead: false,
      createdAt: '2026-06-01T12:05:00.000Z',
    };

    // Initial state was [A, B]; user deleted A (fails) and B (succeeds), while Realtime inserted C -> current is [C]
    const rolledBack = rollbackFailedNotificationDelete([notifC], notifA);
    assert.deepEqual(
      rolledBack.map((n) => n.id),
      ['n-c', 'n-a']
    );

    // Idempotent if item is already present
    const noDup = rollbackFailedNotificationDelete(rolledBack, notifA);
    assert.deepEqual(
      noDup.map((n) => n.id),
      ['n-c', 'n-a']
    );
  });

  it('rolls back failed mark-all-read only for originally unread IDs while preserving realtime notifications', () => {
    const nAlreadyRead: AppNotification = {
      id: 'n-read',
      userId: 'u-me',
      type: 'match',
      title: 'Eski',
      body: 'Okunmuş',
      status: 'info',
      isRead: true,
      createdAt: '2026-06-01T11:50:00.000Z',
    };
    const nWasUnread: AppNotification = {
      id: 'n-unread',
      userId: 'u-me',
      type: 'meetup_request',
      title: 'Eski İstek',
      body: 'Okunmamış',
      status: 'pending',
      isRead: true, // optimistically marked read
      createdAt: '2026-06-01T11:55:00.000Z',
    };
    const nRealtimeNew: AppNotification = {
      id: 'n-realtime',
      userId: 'u-me',
      type: 'meetup_request',
      title: 'Yeni Realtime',
      body: 'Yeni',
      status: 'pending',
      isRead: false,
      createdAt: '2026-06-01T12:05:00.000Z',
    };

    const restored = rollbackFailedMarkAllNotificationsRead(
      [nRealtimeNew, nWasUnread, nAlreadyRead],
      new Set(['n-unread'])
    );
    assert.equal(restored.find((n) => n.id === 'n-realtime')?.isRead, false);
    assert.equal(restored.find((n) => n.id === 'n-unread')?.isRead, false);
    assert.equal(restored.find((n) => n.id === 'n-read')?.isRead, true);
  });

  it('rolls back failed clear-all by merging previous items without dropping newly arrived realtime notifications', () => {
    const prevA: AppNotification = {
      id: 'n-a',
      userId: 'u-me',
      type: 'meetup_request',
      title: 'A',
      body: 'A',
      status: 'pending',
      isRead: false,
      createdAt: '2026-06-01T12:00:00.000Z',
    };
    const prevB: AppNotification = {
      id: 'n-b',
      userId: 'u-me',
      type: 'match',
      title: 'B',
      body: 'B',
      status: 'info',
      isRead: true,
      createdAt: '2026-06-01T11:50:00.000Z',
    };
    const realtimeC: AppNotification = {
      id: 'n-c',
      userId: 'u-me',
      type: 'meetup_request',
      title: 'C',
      body: 'C',
      status: 'pending',
      isRead: false,
      createdAt: '2026-06-01T12:05:00.000Z',
    };

    const merged = rollbackFailedClearAllNotifications([realtimeC], [prevA, prevB]);
    assert.deepEqual(
      merged.map((n) => n.id),
      ['n-c', 'n-a', 'n-b']
    );
  });
});


