import type { ChatMessage } from '../types/radar';

export const GLOBAL_PRESENCE_CHANNEL_NAME = 'kar-presence-global';
export const ONLINE_RECENCY_WINDOW_MS = 60_000;
export const PRESENCE_DB_HEARTBEAT_INTERVAL_MS = 30_000;
export const TYPING_BROADCAST_THROTTLE_MS = 1_500;
export const TYPING_INACTIVITY_STOP_MS = 2_500;
export const TYPING_PARTNER_STALE_MS = 4_500;

export type MessageReceiptStatus = 'pending' | 'delivered' | 'read';

/**
 * Extracts normalized user IDs from Supabase Realtime `channel.presenceState()`.
 * Checks both the presence key (preferred) and each entry's `user_id` field.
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
 * Determines whether a chat partner is currently online ("Çevrimiçi").
 * Partner is considered online when:
 *  1. Actively present in the global Supabase Realtime Presence channel, OR
 *  2. Profile explicitly has `is_online === true` (and not stale beyond 60s when timestamp exists), OR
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

/**
 * Idempotently inserts or patches a message row from Supabase Realtime `INSERT` or `UPDATE`.
 * Ensures real-time `is_read` / `read_at` / `delivered_at` changes immediately update bubbles
 * without creating duplicate messages.
 */
export function mergeRealtimeMessageRow(
  existing: readonly ChatMessage[],
  incoming: ChatMessage
): ChatMessage[] {
  const idx = existing.findIndex((m) => m.id === incoming.id);
  if (idx >= 0) {
    const prev = existing[idx];
    const nextIsRead = Boolean(prev.isRead || incoming.isRead || incoming.readAt);
    const nextReadAt = incoming.readAt ?? prev.readAt ?? null;
    const nextDeliveredAt = incoming.deliveredAt ?? prev.deliveredAt ?? null;

    if (
      prev.isRead === nextIsRead &&
      prev.readAt === nextReadAt &&
      prev.deliveredAt === nextDeliveredAt &&
      prev.text === incoming.text &&
      prev.imageUrl === incoming.imageUrl
    ) {
      return existing as ChatMessage[];
    }

    const updated = [...existing];
    updated[idx] = {
      ...prev,
      text: incoming.text || prev.text,
      imageUrl: incoming.imageUrl !== undefined ? incoming.imageUrl : prev.imageUrl,
      deliveredAt: nextDeliveredAt,
      isRead: nextIsRead,
      readAt: nextReadAt,
    };
    return updated;
  }

  return [...existing, incoming];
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
