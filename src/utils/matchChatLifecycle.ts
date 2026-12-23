import type { ChatMessage, MatchThread } from '../types/radar';

export type MatchLifecycleFields = Pick<
  MatchThread,
  'userAId' | 'userBId' | 'isCurrentUserA' | 'endedBy' | 'endedAt' | 'clearedByAAt' | 'clearedByBAt'
>;

/**
 * Returns true when a match chat has been permanently locked via `end_match_chat`
 * (`ended_at IS NOT NULL`). Treated independently of `status` / expiry timer logic.
 */
export function isMatchChatEnded(
  match?: Pick<MatchThread, 'endedAt' | 'status'> | null
): boolean {
  return Boolean(
    match &&
      (match.status === 'ended' ||
        (typeof match.endedAt === 'number' && Number.isFinite(match.endedAt)))
  );
}

/**
 * Resolves the signed-in user's per-user clear cutoff (`cleared_by_a_at` or `cleared_by_b_at`).
 * Uses explicit `userAId` / `userBId` matching first and falls back to `isCurrentUserA`.
 */
export function resolveMyClearedAtMs(
  match?: Pick<
    MatchThread,
    'userAId' | 'userBId' | 'isCurrentUserA' | 'clearedByAAt' | 'clearedByBAt'
  > | null,
  currentUserId?: string | null
): number | null {
  if (!match) return null;

  let candidate: number | null | undefined = null;
  if (currentUserId && match.userAId && match.userAId === currentUserId) {
    candidate = match.clearedByAAt;
  } else if (currentUserId && match.userBId && match.userBId === currentUserId) {
    candidate = match.clearedByBAt;
  } else if (typeof match.isCurrentUserA === 'boolean') {
    candidate = match.isCurrentUserA ? match.clearedByAAt : match.clearedByBAt;
  }

  return typeof candidate === 'number' && Number.isFinite(candidate) ? candidate : null;
}

/**
 * Filters chat messages so that messages at or before the current user's `cleared_by_*_at`
 * cutoff are hidden, while any subsequent messages (`createdAt > clearedAtMs`) appear normally.
 */
export function filterVisibleMessagesForUser<T extends Pick<ChatMessage, 'createdAt'>>(
  messages: readonly T[],
  clearedAtMs: number | null | undefined
): T[] {
  if (typeof clearedAtMs !== 'number' || !Number.isFinite(clearedAtMs)) {
    return messages as T[];
  }
  return messages.filter(
    (msg) => Number.isFinite(msg.createdAt) && msg.createdAt > clearedAtMs
  );
}

/**
 * Returns the latest message visible to `currentUserId` after applying `cleared_by_*_at`.
 */
export function getLatestVisibleMessage(
  match: Pick<
    MatchThread,
    'messages' | 'userAId' | 'userBId' | 'isCurrentUserA' | 'clearedByAAt' | 'clearedByBAt'
  >,
  currentUserId?: string | null
): ChatMessage | undefined {
  const clearedAtMs = resolveMyClearedAtMs(match, currentUserId);
  const visible = filterVisibleMessagesForUser(match.messages, clearedAtMs);
  return visible.length > 0 ? visible[visible.length - 1] : undefined;
}

/**
 * Formats the permanent end-of-chat banner text: `"[Username] sohbeti bitirdi"`.
 * Uses the same display name shown in the chat header, with safe Turkish fallbacks.
 */
export function formatMatchEndedBannerText(params: {
  endedBy?: string | null;
  currentUserId?: string | null;
  currentUserDisplayName?: string | null;
  peerDisplayName?: string | null;
}): string {
  const endedBy = params.endedBy?.trim() || '';
  if (!endedBy) {
    return 'Sohbet bitirildi';
  }

  const isCurrentUser =
    Boolean(params.currentUserId) && endedBy === params.currentUserId;
  const actorName = isCurrentUser
    ? params.currentUserDisplayName?.trim() || 'Sen'
    : params.peerDisplayName?.trim() || 'Kullanıcı';

  return `${actorName} sohbeti bitirdi`;
}

function maxTimestamp(a?: number | null, b?: number | null): number | null {
  const validA = typeof a === 'number' && Number.isFinite(a) ? a : null;
  const validB = typeof b === 'number' && Number.isFinite(b) ? b : null;
  if (validA !== null && validB !== null) return Math.max(validA, validB);
  return validB ?? validA;
}

/**
 * Monotonically merges `ended_by`, `ended_at`, `cleared_by_a_at`, `cleared_by_b_at`,
 * and participant IDs across Realtime updates and periodic match refreshes so a stale
 * snapshot never unlocks an ended chat or reverts a newer clear timestamp.
 */
export function mergeMatchLifecycleFields(
  prev: Partial<MatchLifecycleFields>,
  fresh: Partial<MatchLifecycleFields>
): {
  userAId: string | null;
  userBId: string | null;
  endedBy: string | null;
  endedAt: number | null;
  clearedByAAt: number | null;
  clearedByBAt: number | null;
} {
  const prevEndedAt =
    typeof prev.endedAt === 'number' && Number.isFinite(prev.endedAt) ? prev.endedAt : null;
  const freshEndedAt =
    typeof fresh.endedAt === 'number' && Number.isFinite(fresh.endedAt) ? fresh.endedAt : null;

  const endedAt = freshEndedAt ?? prevEndedAt;
  const endedBy =
    endedAt !== null
      ? (fresh.endedBy ?? prev.endedBy ?? null)
      : null;

  return {
    userAId: fresh.userAId ?? prev.userAId ?? null,
    userBId: fresh.userBId ?? prev.userBId ?? null,
    endedBy,
    endedAt,
    clearedByAAt: maxTimestamp(prev.clearedByAAt, fresh.clearedByAAt),
    clearedByBAt: maxTimestamp(prev.clearedByBAt, fresh.clearedByBAt),
  };
}
