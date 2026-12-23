import type { ChatMessage, MatchThread } from '../types/radar';
import {
  filterVisibleMessagesForUser,
  resolveMyClearedAtMs,
} from '../utils/matchChatLifecycle';
import { LAST_FIVE_MINUTES_MS } from './chatSafetyService';

export const MESSAGE_GROUP_WINDOW_MS = 2 * 60 * 1000;
export const LAST_ONE_MINUTE_MS = 60 * 1000;

export interface GroupedMessageMeta {
  message: ChatMessage;
  isFirstInGroup: boolean;
  isLastInGroup: boolean;
  isEmojiOnly: boolean;
}

/**
 * Returns true if the text contains ONLY 1 to 3 emojis (and optional whitespace).
 * Uses Unicode Extended_Pictographic matching so compound ZWJ / skin-tone emojis count cleanly.
 */
export function isShortEmojiOnlyMessage(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 32) return false;
  // Reject any ASCII letters, digits, or standard punctuation
  if (/[a-zA-Z0-9.,!?;:'"()[\]{}<>/\\@#$%^&*_=+~`-]/.test(trimmed)) return false;

  const strippedSpaces = trimmed.replace(/\s+/g, '');
  if (!strippedSpaces) return false;

  // Split by Intl.Segmenter if available (handles ZWJ & variation selectors accurately)
  let graphemes: string[];
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const seg = new Intl.Segmenter('tr', { granularity: 'grapheme' });
    graphemes = Array.from(seg.segment(strippedSpaces), (s) => s.segment);
  } else {
    graphemes = Array.from(strippedSpaces);
  }

  if (graphemes.length < 1 || graphemes.length > 3) return false;

  const emojiRe = /\p{Extended_Pictographic}/u;
  return graphemes.every((g) => emojiRe.test(g));
}

/**
 * Computes smart visual grouping for consecutive messages from the same sender
 * within 2 minutes (`MESSAGE_GROUP_WINDOW_MS`):
 * - `isFirstInGroup`: adds `mt-3` separation from previous sender/gap
 * - `isLastInGroup`: receives the subtle corner tail (`rounded-br-sm` or `rounded-bl-sm`)
 */
export function groupChatMessages(messages: readonly ChatMessage[]): GroupedMessageMeta[] {
  return messages.map((msg, idx) => {
    const prev = idx > 0 ? messages[idx - 1] : null;
    const next = idx < messages.length - 1 ? messages[idx + 1] : null;

    const sameAsPrev =
      prev !== null &&
      prev.senderId === msg.senderId &&
      Math.abs(msg.createdAt - prev.createdAt) <= MESSAGE_GROUP_WINDOW_MS;

    const sameAsNext =
      next !== null &&
      next.senderId === msg.senderId &&
      Math.abs(next.createdAt - msg.createdAt) <= MESSAGE_GROUP_WINDOW_MS;

    return {
      message: msg,
      isFirstInGroup: !sameAsPrev,
      isLastInGroup: !sameAsNext,
      isEmojiOnly: !msg.imageUrl && isShortEmojiOnlyMessage(msg.text),
    };
  });
}

export type ChatTimerPhase =
  | 'waiting_for_partner'
  | 'active'
  | 'last_five_minutes'
  | 'last_one_minute'
  | 'expired';

export type ChatExtensionUiState =
  | 'hidden'
  | 'can_request'
  | 'waiting_for_partner'
  | 'partner_requested'
  | 'already_extended';

export interface ChatTimerSnapshot {
  phase: ChatTimerPhase;
  remainingMs: number;
  formattedTime: string;
  extensionState: ChatExtensionUiState;
}

/**
 * Pure server-enforced 10-minute timer & mutual `+10 dk Uzat` state resolver.
 */
export function evaluateChatTimerState(
  match: Pick<
    MatchThread,
    'timerStartedAt' | 'expiresAt' | 'extendedOnce' | 'extensionRequestedBy' | 'status'
  >,
  currentUserId: string,
  nowMs: number
): ChatTimerSnapshot {
  if (match.status === 'expired') {
    return {
      phase: 'expired',
      remainingMs: 0,
      formattedTime: '00:00',
      extensionState: 'hidden',
    };
  }

  if (
    !match.timerStartedAt ||
    typeof match.expiresAt !== 'number' ||
    !Number.isFinite(match.expiresAt)
  ) {
    return {
      phase: 'waiting_for_partner',
      remainingMs: 10 * 60 * 1000,
      formattedTime: '10:00',
      extensionState: 'hidden',
    };
  }

  const remainingMs = Math.max(0, match.expiresAt - nowMs);
  const totalSec = Math.floor(remainingMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const formattedTime = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

  if (remainingMs <= 0) {
    return {
      phase: 'expired',
      remainingMs: 0,
      formattedTime: '00:00',
      extensionState: 'hidden',
    };
  }

  const phase: ChatTimerPhase =
    remainingMs <= LAST_ONE_MINUTE_MS
      ? 'last_one_minute'
      : remainingMs <= LAST_FIVE_MINUTES_MS
        ? 'last_five_minutes'
        : 'active';

  let extensionState: ChatExtensionUiState = 'hidden';
  if (match.extendedOnce) {
    extensionState = 'already_extended';
  } else if (match.extensionRequestedBy) {
    extensionState =
      match.extensionRequestedBy === currentUserId
        ? 'waiting_for_partner'
        : 'partner_requested';
  } else if (phase === 'last_five_minutes' || phase === 'last_one_minute') {
    extensionState = 'can_request';
  }

  return {
    phase,
    remainingMs,
    formattedTime,
    extensionState,
  };
}

export const CHAT_NEAR_BOTTOM_THRESHOLD_PX = 84;

/**
 * Resolves the effective unread incoming message count for a chat list row.
 * Uses the higher of the explicit `match.unreadCount` and the count of non-deleted
 * incoming messages in `match.messages` not yet marked read, so unread badges stay
 * accurate across initial loads, refreshes, and realtime arrivals without extra queries.
 */
export function resolveChatListUnreadCount(
  match: Pick<
    MatchThread,
    'unreadCount' | 'messages' | 'userAId' | 'userBId' | 'isCurrentUserA' | 'clearedByAAt' | 'clearedByBAt'
  >,
  currentUserId: string
): number {
  const myClearedAt = resolveMyClearedAtMs(match, currentUserId);
  const visibleMessages = filterVisibleMessagesForUser(match.messages, myClearedAt);

  if (myClearedAt !== null && visibleMessages.length === 0) {
    return 0;
  }

  const explicit = Number.isFinite(match.unreadCount)
    ? Math.max(0, Math.floor(match.unreadCount))
    : 0;
  const derivedFromMessages = visibleMessages.reduce((count, msg) => {
    if (msg.senderId === currentUserId) return count;
    if (msg.isDeleted) return count;
    if (msg.isRead || Boolean(msg.readAt)) return count;
    return count + 1;
  }, 0);

  if (myClearedAt !== null) {
    return derivedFromMessages;
  }
  return Math.max(explicit, derivedFromMessages);
}

/**
 * Formats an unread badge count compactly for chat list pills (`1`–`99`, or `99+`).
 */
export function formatChatUnreadBadgeCount(unreadCount: number): string {
  const safe = Number.isFinite(unreadCount) ? Math.max(0, Math.floor(unreadCount)) : 0;
  if (safe <= 0) return '';
  if (safe > 99) return '99+';
  return String(safe);
}

/**
 * Determines whether a scrollable message container is positioned near its bottom edge.
 */
export function isChatScrollNearBottom(
  metrics: { scrollHeight: number; scrollTop: number; clientHeight: number },
  thresholdPx: number = CHAT_NEAR_BOTTOM_THRESHOLD_PX
): boolean {
  const distanceFromBottom = metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight;
  if (!Number.isFinite(distanceFromBottom)) return true;
  return distanceFromBottom < thresholdPx;
}

export type ThreadAutoScrollAction = 'none' | 'instant' | 'smooth';

export interface ThreadAutoScrollDecisionInput {
  activeMatchId: string | null;
  initialScrolledMatchId: string | null;
  messageCount: number;
  lastMessageId: string | null;
  prevMessageCount: number;
  prevLastMessageId: string | null;
  isPartnerTyping: boolean;
  prevPartnerTyping: boolean;
  userScrolledUp: boolean;
  isNearBottom: boolean;
}

/**
 * Decides whether the open chat thread should scroll immediately (`instant`),
 * smoothly (`smooth`), or leave the user's scroll position untouched (`none`).
 * Ensures newly opened threads (including async-hydrated messages) land at the
 * latest message while strictly preserving manual scroll-up afterward.
 */
export function resolveThreadAutoScrollAction(
  input: ThreadAutoScrollDecisionInput
): ThreadAutoScrollAction {
  if (!input.activeMatchId) return 'none';

  // Thread not yet snapped to bottom with messages (either just opened or hydrating)
  if (input.initialScrolledMatchId !== input.activeMatchId) {
    return input.userScrolledUp ? 'none' : 'instant';
  }

  // After initial open, strictly respect manual scroll-up
  if (input.userScrolledUp || !input.isNearBottom) {
    return 'none';
  }

  const hasNewMessages =
    input.messageCount > input.prevMessageCount ||
    (input.lastMessageId !== null && input.lastMessageId !== input.prevLastMessageId);
  const typingStarted = input.isPartnerTyping && !input.prevPartnerTyping;

  return hasNewMessages || typingStarted ? 'smooth' : 'none';
}

