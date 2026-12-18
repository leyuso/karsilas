import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ChatMessage } from '../types/radar';
import {
  evaluateChatTimerState,
  formatChatUnreadBadgeCount,
  groupChatMessages,
  isChatScrollNearBottom,
  isShortEmojiOnlyMessage,
  resolveChatListUnreadCount,
  resolveThreadAutoScrollAction,
} from './chatV2Service';

describe('chatV2Service', () => {
  it('detects 1-3 emoji-only messages accurately', () => {
    assert.equal(isShortEmojiOnlyMessage('👋'), true);
    assert.equal(isShortEmojiOnlyMessage('☕️✨'), true);
    assert.equal(isShortEmojiOnlyMessage('😊 🙌 🔥'), true);
    assert.equal(isShortEmojiOnlyMessage('😊🙌🔥🎉'), false);
    assert.equal(isShortEmojiOnlyMessage('Selam 👋'), false);
    assert.equal(isShortEmojiOnlyMessage('123'), false);
    assert.equal(isShortEmojiOnlyMessage(''), false);
  });

  it('groups consecutive same-sender messages within 2 minutes', () => {
    const t0 = 1_700_000_000_000;
    const msgs: ChatMessage[] = [
      { id: '1', senderId: 'a', text: 'Selam', createdAt: t0 },
      { id: '2', senderId: 'a', text: 'Nasılsın?', createdAt: t0 + 30_000 },
      { id: '3', senderId: 'a', text: '👋', createdAt: t0 + 5 * 60_000 },
      { id: '4', senderId: 'b', text: 'İyiyim!', createdAt: t0 + 5 * 60_000 + 10_000 },
    ];

    const grouped = groupChatMessages(msgs);
    assert.equal(grouped[0].isFirstInGroup, true);
    assert.equal(grouped[0].isLastInGroup, false);
    assert.equal(grouped[1].isFirstInGroup, false);
    assert.equal(grouped[1].isLastInGroup, true);
    assert.equal(grouped[2].isFirstInGroup, true);
    assert.equal(grouped[2].isLastInGroup, true);
    assert.equal(grouped[2].isEmojiOnly, true);
    assert.equal(grouped[3].isFirstInGroup, true);
    assert.equal(grouped[3].isLastInGroup, true);
  });

  it('evaluates waiting, active, last 2m, last 1m, expired, and mutual extension states', () => {
    const now = 1_700_000_000_000;

    const waiting = evaluateChatTimerState(
      {
        timerStartedAt: null,
        expiresAt: now + 24 * 60 * 60 * 1000,
        extendedOnce: false,
        extensionRequestedBy: null,
      },
      'u1',
      now
    );
    assert.equal(waiting.phase, 'waiting_for_partner');
    assert.equal(waiting.formattedTime, '10:00');
    assert.equal(waiting.extensionState, 'hidden');

    const waitingUndefined = evaluateChatTimerState(
      {
        timerStartedAt: undefined,
        expiresAt: now + 24 * 60 * 60 * 1000,
        extendedOnce: false,
        extensionRequestedBy: null,
      },
      'u1',
      now
    );
    assert.equal(waitingUndefined.phase, 'waiting_for_partner');
    assert.equal(waitingUndefined.formattedTime, '10:00');
    assert.equal(waitingUndefined.extensionState, 'hidden');

    const activeStarted = evaluateChatTimerState(
      {
        timerStartedAt: now - 5_000,
        expiresAt: now + 595_000,
        extendedOnce: false,
        extensionRequestedBy: null,
      },
      'u1',
      now
    );
    assert.equal(activeStarted.phase, 'active');
    assert.equal(activeStarted.formattedTime, '09:55');

    const lastTwo = evaluateChatTimerState(
      { timerStartedAt: now - 500_000, expiresAt: now + 90_000, extendedOnce: false, extensionRequestedBy: null },
      'u1',
      now
    );
    assert.equal(lastTwo.phase, 'last_five_minutes');
    assert.equal(lastTwo.extensionState, 'can_request');
    assert.equal(lastTwo.formattedTime, '01:30');

    const partnerRequested = evaluateChatTimerState(
      { timerStartedAt: now - 555_000, expiresAt: now + 45_000, extendedOnce: false, extensionRequestedBy: 'u2' },
      'u1',
      now
    );
    assert.equal(partnerRequested.phase, 'last_one_minute');
    assert.equal(partnerRequested.extensionState, 'partner_requested');
    assert.equal(partnerRequested.formattedTime, '00:45');

    const selfRequested = evaluateChatTimerState(
      { timerStartedAt: now - 555_000, expiresAt: now + 45_000, extendedOnce: false, extensionRequestedBy: 'u1' },
      'u1',
      now
    );
    assert.equal(selfRequested.extensionState, 'waiting_for_partner');

    const alreadyExtended = evaluateChatTimerState(
      {
        timerStartedAt: now - 555_000,
        expiresAt: now + 645_000,
        extendedOnce: true,
        extensionRequestedBy: null,
      },
      'u1',
      now
    );
    assert.equal(alreadyExtended.phase, 'active');
    assert.equal(alreadyExtended.extensionState, 'already_extended');

    const partnerDeletedWaiting = evaluateChatTimerState(
      {
        timerStartedAt: null,
        expiresAt: now + 24 * 60 * 60 * 1000,
        status: 'expired',
        extendedOnce: false,
        extensionRequestedBy: null,
      },
      'u1',
      now
    );
    assert.equal(partnerDeletedWaiting.phase, 'expired');
    assert.equal(partnerDeletedWaiting.formattedTime, '00:00');
    assert.equal(partnerDeletedWaiting.extensionState, 'hidden');

    const expired = evaluateChatTimerState(
      { timerStartedAt: now - 610_000, expiresAt: now - 1000, extendedOnce: false, extensionRequestedBy: null },
      'u1',
      now
    );
    assert.equal(expired.phase, 'expired');
    assert.equal(expired.formattedTime, '00:00');
  });

  it('resolves chat list unread counts from incoming unread messages and explicit counts', () => {
    const t0 = 1_700_000_000_000;
    const messages: ChatMessage[] = [
      { id: '1', senderId: 'me', text: 'Selam', createdAt: t0, isRead: false },
      { id: '2', senderId: 'peer', text: 'Merhaba', createdAt: t0 + 1000, isRead: true, readAt: '2026-01-01T00:00:00Z' },
      { id: '3', senderId: 'peer', text: 'Silinen', createdAt: t0 + 2000, isDeleted: true },
      { id: '4', senderId: 'peer', text: 'Yeni 1', createdAt: t0 + 3000, isRead: false },
      { id: '5', senderId: 'peer', text: 'Yeni 2', createdAt: t0 + 4000 },
    ];

    assert.equal(resolveChatListUnreadCount({ unreadCount: 0, messages }, 'me'), 2);
    assert.equal(resolveChatListUnreadCount({ unreadCount: 5, messages }, 'me'), 5);
    assert.equal(
      resolveChatListUnreadCount(
        {
          unreadCount: 0,
          messages: messages.map((m) => ({ ...m, isRead: true })),
        },
        'me'
      ),
      0
    );

    assert.equal(formatChatUnreadBadgeCount(0), '');
    assert.equal(formatChatUnreadBadgeCount(-3), '');
    assert.equal(formatChatUnreadBadgeCount(4), '4');
    assert.equal(formatChatUnreadBadgeCount(99), '99');
    assert.equal(formatChatUnreadBadgeCount(120), '99+');
  });

  it('auto-scrolls instantly on thread open and hydration while preserving manual scroll-up', () => {
    assert.equal(
      isChatScrollNearBottom({ scrollHeight: 2000, scrollTop: 1500, clientHeight: 500 }),
      true
    );
    assert.equal(
      isChatScrollNearBottom({ scrollHeight: 2000, scrollTop: 1200, clientHeight: 500 }),
      false
    );

    // 1. Freshly opened thread -> instant snap to latest message
    assert.equal(
      resolveThreadAutoScrollAction({
        activeMatchId: 'm1',
        initialScrolledMatchId: null,
        messageCount: 25,
        lastMessageId: 'msg-25',
        prevMessageCount: 0,
        prevLastMessageId: null,
        isPartnerTyping: false,
        prevPartnerTyping: false,
        userScrolledUp: false,
        isNearBottom: true,
      }),
      'instant'
    );

    // 2. Async message hydration right after open (before initial scroll marked complete) -> instant snap
    assert.equal(
      resolveThreadAutoScrollAction({
        activeMatchId: 'm1',
        initialScrolledMatchId: null,
        messageCount: 30,
        lastMessageId: 'msg-30',
        prevMessageCount: 0,
        prevLastMessageId: null,
        isPartnerTyping: false,
        prevPartnerTyping: false,
        userScrolledUp: false,
        isNearBottom: false,
      }),
      'instant'
    );

    // 3. After initial open, user scrolled up manually -> never snaps back even on new message or typing
    assert.equal(
      resolveThreadAutoScrollAction({
        activeMatchId: 'm1',
        initialScrolledMatchId: 'm1',
        messageCount: 31,
        lastMessageId: 'msg-31',
        prevMessageCount: 30,
        prevLastMessageId: 'msg-30',
        isPartnerTyping: true,
        prevPartnerTyping: false,
        userScrolledUp: true,
        isNearBottom: false,
      }),
      'none'
    );

    // 4. After initial open, user is near bottom and a new message arrives -> smooth scroll
    assert.equal(
      resolveThreadAutoScrollAction({
        activeMatchId: 'm1',
        initialScrolledMatchId: 'm1',
        messageCount: 31,
        lastMessageId: 'msg-31',
        prevMessageCount: 30,
        prevLastMessageId: 'msg-30',
        isPartnerTyping: false,
        prevPartnerTyping: false,
        userScrolledUp: false,
        isNearBottom: true,
      }),
      'smooth'
    );

    // 5. No new message / timer tick re-render -> no redundant scroll
    assert.equal(
      resolveThreadAutoScrollAction({
        activeMatchId: 'm1',
        initialScrolledMatchId: 'm1',
        messageCount: 31,
        lastMessageId: 'msg-31',
        prevMessageCount: 31,
        prevLastMessageId: 'msg-31',
        isPartnerTyping: false,
        prevPartnerTyping: false,
        userScrolledUp: false,
        isNearBottom: true,
      }),
      'none'
    );
  });
});

