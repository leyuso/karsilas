import type { ChatMessage } from '../types/radar';
import { mergeMatchTimerFields } from '../utils/acceptMeetupFlow';
import { SAFE_QUERY_LIMITS } from '../utils/clientSecurityGuards';
import { mergeMatchLifecycleFields } from '../utils/matchChatLifecycle';

export const MAX_IN_MEMORY_MESSAGES_PER_MATCH = SAFE_QUERY_LIMITS.matchMessages;

export const ONLINE_RECENCY_WINDOW_MS = 60_000;
export const PRESENCE_DB_HEARTBEAT_INTERVAL_MS = 30_000;
export const TYPING_BROADCAST_DEBOUNCE_MS = 450;
export const TYPING_BROADCAST_THROTTLE_MS = 1_500;
export const TYPING_INACTIVITY_STOP_MS = 2_500;
export const TYPING_PARTNER_STALE_MS = 4_500;

export type MessageReceiptStatus = 'pending' | 'delivered' | 'read';

/**
 * Returns true ONLY when the signed-in account is active, fully onboarded, and not frozen,
 * permitting foreground `heartbeat_my_presence` updates.
 */
export function canRunPresenceHeartbeat(params: {
  isAuthenticated: boolean;
  authGateReady: boolean;
  accountGateState: string;
  onboardingCompleted: boolean;
  isFrozen?: boolean | null;
}): boolean {
  return (
    params.isAuthenticated === true &&
    params.authGateReady === true &&
    params.accountGateState === 'ACTIVE' &&
    params.onboardingCompleted === true &&
    params.isFrozen !== true
  );
}

/**
 * Returns true ONLY when the signed-in account is active, fully onboarded, not frozen,
 * and viewing an open non-blocked match room — preventing any frozen or incomplete account
 * from calling `.track()` on a scoped `chat-room:<matchId>` Realtime Presence channel.
 */
export function canTrackScopedChatPresence(params: {
  isAuthenticated: boolean;
  authGateReady: boolean;
  accountGateState: string;
  onboardingCompleted: boolean;
  isFrozen?: boolean | null;
  matchId?: string | null;
  isMatchBlocked?: boolean;
}): boolean {
  if (!canRunPresenceHeartbeat(params)) {
    return false;
  }
  if (params.isMatchBlocked === true) {
    return false;
  }
  return typeof params.matchId === 'string' && params.matchId.trim().length > 0;
}

/**
 * Extracts normalized user IDs from a scoped `chat-room:<matchId>` Supabase Realtime
 * `channel.presenceState()`. Checks both the presence key (preferred) and each entry's `user_id`.
 */
export function extractOnlineUserIdsFromPresenceState(
  presenceState: Record<string, unknown> | null | undefined
): Set<string> {
  const onlineIds = new Set<string>();
  if (!presenceState || typeof presenceState !== 'object') {
    return onlineIds;
  }

  for (const [key, entries] of Object.entries(presenceState)) {
    const trimmedKey = key.trim();
    if (trimmedKey && trimmedKey !== 'unknown') {
      onlineIds.add(trimmedKey);
    }

    if (Array.isArray(entries)) {
      for (const entry of entries) {
        if (entry && typeof entry === 'object' && 'user_id' in entry) {
          const uid = String((entry as { user_id?: unknown }).user_id ?? '').trim();
          if (uid) {
            onlineIds.add(uid);
          }
        }
      }
    }
  }

  return onlineIds;
}

/**
 * Extracts scoped peer presence IDs from a `chat-room:<matchId>` channel,
 * excluding the current user and (when `expectedPartnerId` is known) keeping only
 * that match's partner ID so unrelated accounts can never leak into client online state.
 */
export function extractScopedMatchOnlineUserIds(
  presenceState: Record<string, unknown> | null | undefined,
  options?: {
    currentUserId?: string | null;
    expectedPartnerId?: string | null;
  }
): Set<string> {
  const raw = extractOnlineUserIdsFromPresenceState(presenceState);
  const currentUid = options?.currentUserId?.trim() || null;
  const expectedPartnerId = options?.expectedPartnerId?.trim() || null;
  const scoped = new Set<string>();

  for (const id of raw) {
    if (currentUid && id === currentUid) continue;
    if (expectedPartnerId && id !== expectedPartnerId) continue;
    scoped.add(id);
  }

  return scoped;
}

/**
 * Determines whether a chat partner is currently online ("Çevrimiçi").
 * Partner is considered online when:
 *  1. Actively present in the scoped per-match Realtime Presence channel (`chat-room:<matchId>`), OR
 *  2. Server-filtered profile data has `is_online === true` (and not stale beyond 60s when timestamp exists), OR
 *  3. `last_seen_at` / `last_seen` timestamp is within the last 60 seconds (unless explicitly `is_online === false`).
 */
export function isPartnerOnline(params: {
  partnerId: string;
  onlineUserIds?: ReadonlySet<string> | null;
  isOnlineFlag?: boolean | null;
  lastSeenAt?: string | number | null;
  nowMs?: number;
}): boolean {
  const partnerId = params.partnerId?.trim();
  if (!partnerId) return false;

  if (params.onlineUserIds?.has(partnerId)) {
    return true;
  }

  if (params.isOnlineFlag === false) {
    return false;
  }

  const nowMs = params.nowMs ?? Date.now();
  let parsedLastSeenMs: number | null = null;
  if (typeof params.lastSeenAt === 'number' && Number.isFinite(params.lastSeenAt)) {
    parsedLastSeenMs = params.lastSeenAt;
  } else if (typeof params.lastSeenAt === 'string' && params.lastSeenAt.trim().length > 0) {
    const parsed = Date.parse(params.lastSeenAt);
    if (Number.isFinite(parsed)) {
      parsedLastSeenMs = parsed;
    }
  }

  if (parsedLastSeenMs !== null) {
    return nowMs - parsedLastSeenMs <= ONLINE_RECENCY_WINDOW_MS;
  }

  return params.isOnlineFlag === true;
}

/**
 * Resolves the outgoing message checkmark state:
 * - `'read'`      -> double vivid cyan checkmarks (`isRead === true` or `readAt` set)
 * - `'delivered'` -> double muted/white checkmarks (`deliveredAt` set)
 * - `'pending'`   -> single muted checkmark (optimistically sent / awaiting delivery)
 */
export function resolveMessageReceiptStatus(
  msg: Pick<ChatMessage, 'deliveredAt' | 'isRead' | 'readAt'>
): MessageReceiptStatus {
  if (msg.isRead === true || (typeof msg.readAt === 'string' && msg.readAt.trim().length > 0)) {
    return 'read';
  }
  if (typeof msg.deliveredAt === 'string' && msg.deliveredAt.trim().length > 0) {
    return 'delivered';
  }
  return 'pending';
}

const OPTIMISTIC_MATCH_WINDOW_MS = 45_000;

function isTempOptimisticId(id: string): boolean {
  return id.startsWith('temp_out_');
}

function compareMessagesAscending(a: ChatMessage, b: ChatMessage): number {
  if (a.createdAt !== b.createdAt) {
    return a.createdAt - b.createdAt;
  }
  return a.id.localeCompare(b.id);
}

function mergeSingleMessageMetadata(prev: ChatMessage, incoming: ChatMessage): ChatMessage {
  const nextIsRead = Boolean(prev.isRead || incoming.isRead || incoming.readAt);
  const nextReadAt = incoming.readAt ?? prev.readAt ?? null;
  const nextDeliveredAt = incoming.deliveredAt ?? prev.deliveredAt ?? null;
  const nextIsDeleted = Boolean(prev.isDeleted || incoming.isDeleted);
  const nextEditedAt =
    incoming.editedAt !== undefined ? incoming.editedAt : (prev.editedAt ?? null);
  const nextIsPinned = nextIsDeleted
    ? false
    : incoming.isPinned !== undefined
      ? Boolean(incoming.isPinned)
      : Boolean(prev.isPinned);

  return {
    ...prev,
    ...incoming,
    text: nextIsDeleted ? '' : incoming.text || prev.text,
    imageUrl: nextIsDeleted
      ? null
      : incoming.imageUrl !== undefined
        ? incoming.imageUrl
        : prev.imageUrl,
    deliveredAt: nextDeliveredAt,
    isRead: nextIsRead,
    readAt: nextReadAt,
    editedAt: nextEditedAt,
    isDeleted: nextIsDeleted,
    isPinned: nextIsPinned,
    replyToId:
      incoming.replyToId !== undefined ? incoming.replyToId : (prev.replyToId ?? null),
    anomalyTriggered: nextIsDeleted ? false : Boolean(prev.anomalyTriggered || incoming.anomalyTriggered),
    anomalyTriggers: nextIsDeleted
      ? []
      : incoming.anomalyTriggers && incoming.anomalyTriggers.length > 0
        ? incoming.anomalyTriggers
        : prev.anomalyTriggers,
    scamWarningTriggered: nextIsDeleted
      ? false
      : Boolean(prev.scamWarningTriggered || incoming.scamWarningTriggered),
  };
}

function capChronologicalMessages(
  sortedMessages: ChatMessage[],
  maxMessages: number = MAX_IN_MEMORY_MESSAGES_PER_MATCH
): ChatMessage[] {
  const limit = Math.max(1, Math.floor(maxMessages));
  if (sortedMessages.length <= limit) {
    return sortedMessages;
  }
  return sortedMessages.slice(sortedMessages.length - limit);
}

/**
 * Pure, lossless merge of existing chat messages with one or more incoming messages
 * (from Realtime `INSERT`/`UPDATE`, optimistic send, or server history fetches).
 * - NEVER drops recent messages from `existing` (except replacing a matching `temp_out_*` optimistic message
 *   once the confirmed server row arrives).
 * - Deduplicates strictly by `id` and preserves read/delivered flags monotonically.
 * - Always returns messages sorted ascending by `createdAt`, capped to the latest `maxMessages` (default 200)
 *   so multi-hour chats remain bounded in memory.
 */
export function mergeChatMessages(
  existing: readonly ChatMessage[],
  incomingList: readonly ChatMessage[],
  maxMessages: number = MAX_IN_MEMORY_MESSAGES_PER_MATCH
): ChatMessage[] {
  if (incomingList.length === 0) {
    return capChronologicalMessages([...existing].sort(compareMessagesAscending), maxMessages);
  }

  const byId = new Map<string, ChatMessage>();
  for (const msg of existing) {
    if (!msg?.id) continue;
    const current = byId.get(msg.id);
    byId.set(msg.id, current ? mergeSingleMessageMetadata(current, msg) : msg);
  }

  for (const incoming of incomingList) {
    if (!incoming?.id) continue;

    const existingSameId = byId.get(incoming.id);
    if (existingSameId) {
      byId.set(incoming.id, mergeSingleMessageMetadata(existingSameId, incoming));
      continue;
    }

    // If a confirmed server message arrives while an identical optimistic temp message is still
    // present (e.g., Realtime INSERT arrives before sendMessageToSupabase resolves), replace the temp entry.
    if (!isTempOptimisticId(incoming.id)) {
      let matchedTempKey: string | null = null;
      for (const [key, candidate] of byId.entries()) {
        if (!isTempOptimisticId(key)) continue;
        if (
          candidate.senderId === incoming.senderId &&
          candidate.text === incoming.text &&
          (candidate.imageUrl ?? null) === (incoming.imageUrl ?? null) &&
          Math.abs(candidate.createdAt - incoming.createdAt) <= OPTIMISTIC_MATCH_WINDOW_MS
        ) {
          matchedTempKey = key;
          break;
        }
      }

      if (matchedTempKey) {
        const tempPrev = byId.get(matchedTempKey)!;
        byId.delete(matchedTempKey);
        byId.set(incoming.id, mergeSingleMessageMetadata(tempPrev, incoming));
        continue;
      }
    }

    byId.set(incoming.id, incoming);
  }

  return capChronologicalMessages(
    Array.from(byId.values()).sort(compareMessagesAscending),
    maxMessages
  );
}

/**
 * Replaces an optimistic `temp_out_*` message with the confirmed server message,
 * safely deduplicating if Realtime already inserted the confirmed ID, and preserves
 * ascending chronological order.
 */
export function reconcileOptimisticMessage(
  existing: readonly ChatMessage[],
  tempId: string,
  confirmed: ChatMessage
): ChatMessage[] {
  const withoutTemp = existing.filter((m) => m.id !== tempId);
  return mergeChatMessages(withoutTemp, [confirmed]);
}

/**
 * Merges a refreshed list of matches from Supabase with the current local matches state,
 * preserving and merging all existing/optimistic/realtime messages per match so background
 * match refreshes NEVER wipe out chat history.
 */
export function mergeMatchesPreservingMessages<
  T extends {
    id: string;
    messages: ChatMessage[];
    unreadCount?: number;
    status?: string | null;
    timerStartedAt?: number | null;
    expiresAt?: number | null;
    extendedOnce?: boolean;
    extensionRequestedBy?: string | null;
    userAId?: string | null;
    userBId?: string | null;
    endedBy?: string | null;
    endedAt?: number | null;
    clearedByAAt?: number | null;
    clearedByBAt?: number | null;
    blockedByMe?: boolean;
    blockedByOther?: boolean;
    displayName?: string;
    avatarSrc?: string;
  }
>(prevMatches: readonly T[], freshMatches: readonly T[]): T[] {
  const prevById = new Map(prevMatches.map((m) => [m.id, m]));
  return freshMatches.map((fresh) => {
    const prev = prevById.get(fresh.id);
    if (!prev) {
      return {
        ...fresh,
        messages: mergeChatMessages([], fresh.messages),
      };
    }

    const mergedTimer = mergeMatchTimerFields(prev, fresh);
    const timerPatch: Partial<T> = {};
    if ('status' in prev || 'status' in fresh) {
      timerPatch.status = mergedTimer.status;
    }
    if ('timerStartedAt' in prev || 'timerStartedAt' in fresh) {
      timerPatch.timerStartedAt = mergedTimer.timerStartedAt;
    }
    if ('expiresAt' in prev || 'expiresAt' in fresh) {
      timerPatch.expiresAt = mergedTimer.expiresAt;
    }
    if ('extendedOnce' in prev || 'extendedOnce' in fresh) {
      timerPatch.extendedOnce = mergedTimer.extendedOnce;
    }
    if ('extensionRequestedBy' in prev || 'extensionRequestedBy' in fresh) {
      timerPatch.extensionRequestedBy = mergedTimer.extensionRequestedBy;
    }

    const mergedLifecycle = mergeMatchLifecycleFields(prev, fresh);
    const lifecyclePatch: Partial<T> = {};
    if ('userAId' in prev || 'userAId' in fresh) {
      lifecyclePatch.userAId = mergedLifecycle.userAId;
    }
    if ('userBId' in prev || 'userBId' in fresh) {
      lifecyclePatch.userBId = mergedLifecycle.userBId;
    }
    if ('endedBy' in prev || 'endedBy' in fresh) {
      lifecyclePatch.endedBy = mergedLifecycle.endedBy;
    }
    if ('endedAt' in prev || 'endedAt' in fresh) {
      lifecyclePatch.endedAt = mergedLifecycle.endedAt;
    }
    if ('clearedByAAt' in prev || 'clearedByAAt' in fresh) {
      lifecyclePatch.clearedByAAt = mergedLifecycle.clearedByAAt;
    }
    if ('clearedByBAt' in prev || 'clearedByBAt' in fresh) {
      lifecyclePatch.clearedByBAt = mergedLifecycle.clearedByBAt;
    }
    if ('blockedByMe' in prev || 'blockedByMe' in fresh) {
      lifecyclePatch.blockedByMe = mergedLifecycle.blockedByMe;
    }
    if ('blockedByOther' in prev || 'blockedByOther' in fresh) {
      lifecyclePatch.blockedByOther = mergedLifecycle.blockedByOther;
    }

    const identityPatch: Partial<T> = {};
    const freshNameLower = (fresh.displayName ?? '').trim().toLocaleLowerCase('tr-TR');
    const prevNameTrimmed = (prev.displayName ?? '').trim();
    if (
      prevNameTrimmed &&
      prevNameTrimmed.toLocaleLowerCase('tr-TR') !== 'kullanıcı' &&
      (!freshNameLower || freshNameLower === 'kullanıcı')
    ) {
      identityPatch.displayName = prev.displayName;
    }
    if (
      prev.avatarSrc &&
      !prev.avatarSrc.includes('avatar-') &&
      (!fresh.avatarSrc || fresh.avatarSrc.includes('avatar-'))
    ) {
      identityPatch.avatarSrc = prev.avatarSrc;
    }

    return {
      ...fresh,
      ...timerPatch,
      ...lifecyclePatch,
      ...identityPatch,
      messages: mergeChatMessages(prev.messages, fresh.messages),
    };
  });
}

/**
 * Idempotently inserts or patches a message row from Supabase Realtime `INSERT` or `UPDATE`.
 * Reconciles matching optimistic temp messages, preserves read/delivered receipts,
 * and keeps the list sorted ascending by `createdAt`.
 */
export function mergeRealtimeMessageRow(
  existing: readonly ChatMessage[],
  incoming: ChatMessage
): ChatMessage[] {
  return mergeChatMessages(existing, [incoming]);
}

/**
 * Marks all incoming unread messages (sent by the partner) as read locally.
 */
export function markIncomingMessagesReadLocally(
  messages: readonly ChatMessage[],
  currentUserId: string,
  readAtIso: string
): ChatMessage[] {
  let changed = false;
  const next = messages.map((msg) => {
    if (msg.senderId === currentUserId) return msg;
    if (msg.isRead && msg.readAt) return msg;
    changed = true;
    return {
      ...msg,
      deliveredAt: msg.deliveredAt ?? readAtIso,
      isRead: true,
      readAt: msg.readAt ?? readAtIso,
    };
  });
  return changed ? next : (messages as ChatMessage[]);
}

/**
 * Checks whether a chat thread currently has any unread messages sent by the partner.
 */
export function hasUnreadIncomingMessages(
  messages: readonly ChatMessage[],
  currentUserId: string
): boolean {
  return messages.some(
    (msg) => msg.senderId !== currentUserId && !msg.isRead && !msg.readAt
  );
}

export const CHAT_REALTIME_FALLBACK_POLL_MS = 15_000;

export interface SilentChatRefreshGateInput {
  isAuthenticated: boolean;
  userId: string | null | undefined;
  isHidden: boolean;
  isOnline: boolean;
  isFetching: boolean;
}

export interface ChatPollingFallbackGateInput extends SilentChatRefreshGateInput {
  isRealtimeConnected: boolean;
}

/**
 * Pure guard for immediate silent chat/unread refreshes (visibilitychange, focus, read/open).
 * Ensures refreshes skip while hidden/offline/logged-out and never overlap in-flight requests.
 */
export function shouldRunSilentChatRefresh(input: SilentChatRefreshGateInput): boolean {
  return (
    input.isAuthenticated &&
    Boolean(input.userId) &&
    !input.isHidden &&
    input.isOnline &&
    !input.isFetching
  );
}

/**
 * Returns true strictly when a Supabase Realtime channel status indicates an active subscription.
 */
export function isChatRealtimeSubscribedStatus(status: string): boolean {
  return status === 'SUBSCRIBED';
}

/**
 * Pure guard for the 15000ms polling fallback.
 * Runs ONLY when authenticated, online, page visible, not already fetching,
 * AND Supabase Realtime is currently disconnected.
 */
export function shouldRunChatPollingFallback(input: ChatPollingFallbackGateInput): boolean {
  return !input.isRealtimeConnected && shouldRunSilentChatRefresh(input);
}

function areSingleMessagesEquivalent(a: ChatMessage, b: ChatMessage): boolean {
  if (a === b) return true;
  return (
    a.id === b.id &&
    a.senderId === b.senderId &&
    a.text === b.text &&
    (a.imageUrl ?? null) === (b.imageUrl ?? null) &&
    a.createdAt === b.createdAt &&
    (a.deliveredAt ?? null) === (b.deliveredAt ?? null) &&
    Boolean(a.isRead) === Boolean(b.isRead) &&
    (a.readAt ?? null) === (b.readAt ?? null) &&
    (a.editedAt ?? null) === (b.editedAt ?? null) &&
    Boolean(a.isDeleted) === Boolean(b.isDeleted) &&
    Boolean(a.isPinned) === Boolean(b.isPinned) &&
    (a.replyToId ?? null) === (b.replyToId ?? null) &&
    Boolean(a.anomalyTriggered) === Boolean(b.anomalyTriggered) &&
    Boolean(a.scamWarningTriggered) === Boolean(b.scamWarningTriggered)
  );
}

function areMessageArraysEquivalent(
  a: readonly ChatMessage[],
  b: readonly ChatMessage[]
): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (!areSingleMessagesEquivalent(a[i], b[i])) return false;
  }
  return true;
}

type ComparableMatchRow = {
  id: string;
  messages: ChatMessage[];
  unreadCount?: number;
  status?: string | null;
  timerStartedAt?: number | null;
  expiresAt?: number | null;
  extendedOnce?: boolean;
  extensionRequestedBy?: string | null;
  userAId?: string | null;
  userBId?: string | null;
  endedBy?: string | null;
  endedAt?: number | null;
  clearedByAAt?: number | null;
  clearedByBAt?: number | null;
  blockedByMe?: boolean;
  blockedByOther?: boolean;
  chatTheme?: string;
  displayName?: string;
  avatarSrc?: string;
  partnerIsOnline?: boolean;
  partnerLastSeenAt?: string | null;
  anomalyWarningActive?: boolean;
};

function areMatchRowsEquivalent<T extends ComparableMatchRow>(a: T, b: T): boolean {
  if (a === b) return true;
  return (
    a.id === b.id &&
    (a.unreadCount ?? 0) === (b.unreadCount ?? 0) &&
    (a.status ?? 'active') === (b.status ?? 'active') &&
    (a.timerStartedAt ?? null) === (b.timerStartedAt ?? null) &&
    (a.expiresAt ?? null) === (b.expiresAt ?? null) &&
    Boolean(a.extendedOnce) === Boolean(b.extendedOnce) &&
    (a.extensionRequestedBy ?? null) === (b.extensionRequestedBy ?? null) &&
    (a.userAId ?? null) === (b.userAId ?? null) &&
    (a.userBId ?? null) === (b.userBId ?? null) &&
    (a.endedBy ?? null) === (b.endedBy ?? null) &&
    (a.endedAt ?? null) === (b.endedAt ?? null) &&
    (a.clearedByAAt ?? null) === (b.clearedByAAt ?? null) &&
    (a.clearedByBAt ?? null) === (b.clearedByBAt ?? null) &&
    Boolean(a.blockedByMe) === Boolean(b.blockedByMe) &&
    Boolean(a.blockedByOther) === Boolean(b.blockedByOther) &&
    (a.chatTheme ?? 'default') === (b.chatTheme ?? 'default') &&
    (a.displayName ?? '') === (b.displayName ?? '') &&
    (a.avatarSrc ?? '') === (b.avatarSrc ?? '') &&
    a.partnerIsOnline === b.partnerIsOnline &&
    (a.partnerLastSeenAt ?? null) === (b.partnerLastSeenAt ?? null) &&
    Boolean(a.anomalyWarningActive) === Boolean(b.anomalyWarningActive) &&
    areMessageArraysEquivalent(a.messages, b.messages)
  );
}

/**
 * Lossless merge of refreshed Supabase matches that preserves referential stability:
 * - Reuses existing match references when an individual row has not changed.
 * - Returns the exact `prevMatches` array reference when nothing changed at all,
 *   preventing unnecessary React re-renders, scroll jumps, or focus disruption.
 */
export function mergeMatchesPreservingMessagesIfChanged<T extends ComparableMatchRow>(
  prevMatches: readonly T[],
  freshMatches: readonly T[]
): T[] {
  const prevById = new Map(prevMatches.map((m) => [m.id, m]));
  const merged = mergeMatchesPreservingMessages(prevMatches, freshMatches);

  let anyChanged = prevMatches.length !== merged.length;
  const stabilized = merged.map((candidate, index) => {
    const prev = prevById.get(candidate.id);
    if (prev && areMatchRowsEquivalent(prev, candidate)) {
      if (prevMatches[index] !== prev) {
        anyChanged = true;
      }
      return prev;
    }
    anyChanged = true;
    return candidate;
  });

  return anyChanged ? stabilized : (prevMatches as T[]);
}

/**
 * Applies a Realtime `public.messages` INSERT/UPDATE row to the matching thread in `prevMatches`.
 * - Preserves exact array and row references when the event is a no-op/duplicate.
 * - Reports whether the target `matchId` existed locally so callers can fall back to a
 *   silent match-list fetch if a message arrived before a newly created match row.
 */
export function applyRealtimeMessageToMatchesIfChanged<T extends ComparableMatchRow>(
  prevMatches: readonly T[],
  matchId: string,
  incoming: ChatMessage
): { matches: T[]; matched: boolean; changed: boolean } {
  const targetIndex = prevMatches.findIndex((m) => m.id === matchId);
  if (targetIndex === -1) {
    return { matches: prevMatches as T[], matched: false, changed: false };
  }

  const target = prevMatches[targetIndex];
  const nextMessages = mergeRealtimeMessageRow(target.messages, incoming);
  if (areMessageArraysEquivalent(target.messages, nextMessages)) {
    return { matches: prevMatches as T[], matched: true, changed: false };
  }

  const nextMatches = [...prevMatches];
  nextMatches[targetIndex] = {
    ...target,
    messages: nextMessages,
  };
  return { matches: nextMatches, matched: true, changed: true };
}

export interface MatchProfilePatch {
  displayName?: string | null;
  avatarSrc?: string | null;
  quotedLiveNote?: string | null;
  intent?: string | null;
  partnerIsOnline?: boolean;
}

/**
 * Patches visible profile fields on matching chat threads ONLY when at least one visible field
 * actually changed. Pure presence heartbeat ticks (`last_seen_at` / `updated_at`) that do not
 * alter visible display fields return `prevMatches` unchanged (zero re-render churn).
 */
export function applyProfileUpdateToMatchesIfChanged<
  T extends {
    profileId: string;
    displayName: string;
    avatarSrc: string;
    quotedLiveNote?: string;
    intent?: string;
    partnerIsOnline?: boolean;
  },
>(
  prevMatches: readonly T[],
  changedUserId: string,
  patch: MatchProfilePatch
): T[] {
  let anyChanged = false;
  const nextMatches = prevMatches.map((match) => {
    if (match.profileId !== changedUserId) return match;

    const nextDisplayName =
      patch.displayName && patch.displayName !== match.displayName ? patch.displayName : match.displayName;
    const nextAvatarSrc =
      patch.avatarSrc && patch.avatarSrc !== match.avatarSrc ? patch.avatarSrc : match.avatarSrc;
    const nextLiveNote =
      patch.quotedLiveNote && patch.quotedLiveNote !== match.quotedLiveNote
        ? patch.quotedLiveNote
        : match.quotedLiveNote;
    const nextIntent =
      patch.intent && patch.intent !== match.intent ? patch.intent : match.intent;
    const nextOnline =
      typeof patch.partnerIsOnline === 'boolean' ? patch.partnerIsOnline : match.partnerIsOnline;

    if (
      nextDisplayName === match.displayName &&
      nextAvatarSrc === match.avatarSrc &&
      nextLiveNote === match.quotedLiveNote &&
      nextIntent === match.intent &&
      nextOnline === match.partnerIsOnline
    ) {
      return match;
    }

    anyChanged = true;
    return {
      ...match,
      displayName: nextDisplayName,
      avatarSrc: nextAvatarSrc,
      quotedLiveNote: nextLiveNote,
      intent: nextIntent,
      partnerIsOnline: nextOnline,
    };
  });

  return anyChanged ? nextMatches : (prevMatches as T[]);
}
