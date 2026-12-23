import type { MatchBlockStateRow } from './matchChatLifecycle';

export interface UserBlockRealtimeRecord {
  id?: string | null;
  blocker_id?: string | null;
  blocked_id?: string | null;
}

export interface UserBlockRealtimeResolution {
  relevant: boolean;
  eventType: 'INSERT' | 'DELETE';
  direction: 'blocked_by_me' | 'blocked_by_other' | 'unknown';
  peerId: string | null;
}

function normalizeUuid(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Resolves whether a Supabase Realtime `public.user_blocks` INSERT or DELETE payload
 * involves `currentUserId`, and extracts the affected peer ID and direction.
 *
 * For DELETE events when Postgres `REPLICA IDENTITY DEFAULT` is active, `payload.old`
 * may omit `blocker_id` / `blocked_id` (only containing `id`). In that case we return
 * `relevant: true, direction: 'unknown', peerId: null` so the client triggers an
 * authoritative `get_my_match_block_states()` + `get_my_blocked_users()` re-sync.
 */
export function resolveUserBlockRealtimeEvent(params: {
  eventType: 'INSERT' | 'DELETE';
  currentUserId: string;
  newRow?: UserBlockRealtimeRecord | null;
  oldRow?: UserBlockRealtimeRecord | null;
}): UserBlockRealtimeResolution {
  const currentUid = normalizeUuid(params.currentUserId);
  if (!currentUid) {
    return {
      relevant: false,
      eventType: params.eventType,
      direction: 'unknown',
      peerId: null,
    };
  }

  const row = params.eventType === 'INSERT' ? params.newRow : params.oldRow;
  const blockerId = normalizeUuid(row?.blocker_id);
  const blockedId = normalizeUuid(row?.blocked_id);

  if (blockerId === currentUid && blockedId && blockedId !== currentUid) {
    return {
      relevant: true,
      eventType: params.eventType,
      direction: 'blocked_by_me',
      peerId: blockedId,
    };
  }

  if (blockedId === currentUid && blockerId && blockerId !== currentUid) {
    return {
      relevant: true,
      eventType: params.eventType,
      direction: 'blocked_by_other',
      peerId: blockerId,
    };
  }

  if (params.eventType === 'DELETE' && !blockerId && !blockedId) {
    return {
      relevant: true,
      eventType: 'DELETE',
      direction: 'unknown',
      peerId: null,
    };
  }

  return {
    relevant: false,
    eventType: params.eventType,
    direction: 'unknown',
    peerId: null,
  };
}

/**
 * Collects all peer user IDs that currently have an active block in either direction
 * (`blocked_by_me` OR `blocked_by_other`) from `get_my_match_block_states()`.
 */
export function extractBlockedPeerIdsFromMatchBlockStates(
  blockStatesByMatchId: ReadonlyMap<string, MatchBlockStateRow>,
  currentUserId?: string | null
): {
  blockedByMePeerIds: string[];
  blockedByOtherPeerIds: string[];
  allBlockedPeerIds: string[];
} {
  const selfId = normalizeUuid(currentUserId);
  const byMe = new Set<string>();
  const byOther = new Set<string>();
  const all = new Set<string>();

  for (const row of blockStatesByMatchId.values()) {
    const peerId = normalizeUuid(row.peer_id);
    if (!peerId || (selfId && peerId === selfId)) continue;
    if (row.blocked_by_me) {
      byMe.add(peerId);
      all.add(peerId);
    }
    if (row.blocked_by_other) {
      byOther.add(peerId);
      all.add(peerId);
    }
  }

  return {
    blockedByMePeerIds: Array.from(byMe),
    blockedByOtherPeerIds: Array.from(byOther),
    allBlockedPeerIds: Array.from(all),
  };
}

/**
 * Filters raw rows returned by `get_my_blocked_users()` so the current user
 * (`blocked_id === currentUserId`) can NEVER appear in their own blocked users list.
 */
export function filterSelfOutOfBlockedUserRows<
  T extends {
    blocked_id?: string | null;
    target_user_id?: string | null;
    user_id?: string | null;
  }
>(rows: readonly T[], currentUserId: string): Array<{ id: string; row: T }> {
  const selfId = normalizeUuid(currentUserId);
  const seen = new Set<string>();
  const result: Array<{ id: string; row: T }> = [];

  for (const row of rows) {
    const id =
      normalizeUuid(row.blocked_id) ||
      normalizeUuid(row.target_user_id) ||
      normalizeUuid(row.user_id);
    if (!id || (selfId && id === selfId) || seen.has(id)) continue;
    seen.add(id);
    result.push({ id, row });
  }

  return result;
}

/**
 * Detects whether a Supabase message send error indicates a block restriction
 * (e.g. "Engellenmiş kullanıcıyla mesajlaşılamaz.").
 */
export function isBlockedMessageErrorText(errorMessage?: string | null): boolean {
  const normalized = (errorMessage ?? '').trim().toLocaleLowerCase('tr-TR');
  if (!normalized) return false;
  return (
    normalized.includes('engelle') ||
    normalized.includes('blocked') ||
    normalized.includes('user_block')
  );
}
