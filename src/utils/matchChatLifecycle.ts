import type { ChatMessage, MatchThread } from '../types/radar';
import { isMatchThreadTimerExpired, type RawActiveMatchCandidate } from './acceptMeetupFlow';

export type MatchLifecycleFields = Pick<
  MatchThread,
  | 'userAId'
  | 'userBId'
  | 'isCurrentUserA'
  | 'endedBy'
  | 'endedAt'
  | 'clearedByAAt'
  | 'clearedByBAt'
  | 'blockedByMe'
  | 'blockedByOther'
> & {
  status?: string | null;
  expiresAt?: number | null;
};

export interface MatchBlockStateRow {
  match_id: string;
  peer_id: string;
  blocked_by_me: boolean;
  blocked_by_other: boolean;
  peer_display_name: string | null;
  peer_avatar_url: string | null;
}

export interface ChatReadOnlyBannerState {
  reason: 'blocked_by_other' | 'blocked_by_me' | 'ended_by_other' | 'ended_by_me' | 'expired';
  message: string;
}

export interface ChatInboxStatusMeta {
  kind: 'blocked' | 'ended' | 'expired';
  badge: string;
  subtitle: string;
}

/**
 * Returns true when a match chat has been permanently locked via `end_match_chat`
 * (`status === 'ended'` or `ended_at IS NOT NULL`).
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
 * Returns true when either participant has blocked the other on this match thread.
 */
export function isMatchChatBlocked(
  match?: Pick<MatchThread, 'blockedByMe' | 'blockedByOther'> | null
): boolean {
  return Boolean(match && (match.blockedByOther === true || match.blockedByMe === true));
}

/**
 * Determines whether a match should exclude its peer from the Radar discovery queue.
 * A user is hidden from Radar ONLY if there is a truly ACTIVE match:
 *   `(m.status ?? 'active') === 'active' && !m.ended_at && (!m.expires_at || new Date(m.expires_at).getTime() > Date.now())`
 * Users with expired or ended chats (even if kept in the inbox) remain visible on Radar
 * with the "Bu kişiyle daha önce eşleştin ve konuştun" badge.
 */
export function isMatchActiveForRadarExclusion(
  match: {
    status?: string | null;
    endedAt?: number | null;
    ended_at?: string | number | null;
    expiresAt?: number | null;
    expires_at?: string | number | null;
  },
  nowMs: number = Date.now()
): boolean {
  if ((match.status ?? 'active') !== 'active') return false;

  const rawEnded = match.endedAt ?? match.ended_at ?? null;
  if (rawEnded !== null && rawEnded !== '') return false;

  const rawExpires = match.expiresAt ?? match.expires_at ?? null;
  if (rawExpires === null || rawExpires === '') return true;

  const expiresMs =
    typeof rawExpires === 'number' ? rawExpires : new Date(rawExpires).getTime();
  return Number.isFinite(expiresMs) && expiresMs > nowMs;
}

/**
 * WhatsApp-style inbox visibility filter:
 * - NEVER filters out `status = 'ended'`, `status = 'expired'`, `ended_at IS NOT NULL`, or blocked matches.
 * - Excludes ONLY rows deleted by the current user (`deleted_by_a_at` when `user_a === currentUserId`,
 *   `deleted_by_b_at` when `user_b === currentUserId`) or rows the user does not participate in.
 */
export function isMatchRowVisibleInInbox(
  row: RawActiveMatchCandidate,
  currentUserId: string
): boolean {
  const matchId = row.match_id ?? row.id;
  if (!matchId || !currentUserId) return false;

  const hasUserPair = Boolean(row.user_a || row.user_b);
  const isUserA = row.user_a === currentUserId;
  const isUserB = row.user_b === currentUserId;

  if (hasUserPair) {
    if (!isUserA && !isUserB) return false;
    if (isUserA && row.deleted_by_a_at) return false;
    if (isUserB && row.deleted_by_b_at) return false;
    return true;
  }

  return Boolean(row.other_user_id);
}

/**
 * Marks any timer-expired matches as `status: 'expired'` in place WITHOUT removing them
 * from the inbox/local state (WhatsApp-style persistence until manual delete).
 */
export function markExpiredMatchesInPlace(
  matches: MatchThread[],
  nowMs: number = Date.now()
): { matches: MatchThread[]; changed: boolean } {
  let changed = false;
  const next = matches.map((match) => {
    if (
      match.status !== 'ended' &&
      match.status !== 'expired' &&
      !isMatchChatEnded(match) &&
      isMatchThreadTimerExpired(match, nowMs)
    ) {
      changed = true;
      return { ...match, status: 'expired' as const };
    }
    return match;
  });

  return { matches: changed ? next : matches, changed };
}

function isGenericPeerName(name?: string | null): boolean {
  const trimmed = (name ?? '').trim().toLocaleLowerCase('tr-TR');
  return !trimmed || trimmed === 'kullanıcı' || trimmed === 'karşılaşma';
}

/**
 * Merges `get_my_match_block_states()` rows into local matches by `match_id`,
 * applying `peer_display_name` and `peer_avatar_url` as fallbacks whenever the direct
 * profile fetch omits a blocked peer.
 */
export function applyMatchBlockStates<
  T extends Pick<MatchThread, 'id' | 'displayName' | 'avatarSrc' | 'blockedByMe' | 'blockedByOther'>
>(
  matches: readonly T[],
  blockStatesByMatchId: ReadonlyMap<string, MatchBlockStateRow>,
  resolveFallbackAvatar?: (rawUrl?: string | null) => string | null,
  options?: { authoritative?: boolean }
): { matches: T[]; changed: boolean } {
  const authoritative = Boolean(options?.authoritative);
  let changed = false;
  const next = matches.map((match) => {
    const state = blockStatesByMatchId.get(match.id);
    const nextBlockedByMe = state
      ? Boolean(state.blocked_by_me)
      : authoritative
        ? false
        : Boolean(match.blockedByMe);
    const nextBlockedByOther = state
      ? Boolean(state.blocked_by_other)
      : authoritative
        ? false
        : Boolean(match.blockedByOther);

    let nextDisplayName = match.displayName;
    if (state?.peer_display_name?.trim() && isGenericPeerName(match.displayName)) {
      nextDisplayName = state.peer_display_name.trim();
    }

    let nextAvatarSrc = match.avatarSrc;
    if (state?.peer_avatar_url?.trim()) {
      const candidate = resolveFallbackAvatar
        ? resolveFallbackAvatar(state.peer_avatar_url)
        : state.peer_avatar_url.trim();
      if (candidate && (!match.avatarSrc || match.avatarSrc.includes('avatar-'))) {
        nextAvatarSrc = candidate;
      }
    }

    if (
      Boolean(match.blockedByMe) === nextBlockedByMe &&
      Boolean(match.blockedByOther) === nextBlockedByOther &&
      match.displayName === nextDisplayName &&
      match.avatarSrc === nextAvatarSrc
    ) {
      return match;
    }

    changed = true;
    return {
      ...match,
      blockedByMe: nextBlockedByMe,
      blockedByOther: nextBlockedByOther,
      displayName: nextDisplayName,
      avatarSrc: nextAvatarSrc,
    };
  });

  return { matches: changed ? next : (matches as T[]), changed };
}

/**
 * Resolves the WhatsApp-style read-only bottom system banner for a chat thread
 * using the strict required priority order:
 * 1. `blocked_by_other === true`
 * 2. `blocked_by_me === true`
 * 3. `status === 'ended' || Boolean(ended_at)` (other vs self)
 * 4. `status === 'expired'` or timer expired
 */
export function resolveChatReadOnlyBanner(
  match: Pick<
    MatchThread,
    'blockedByOther' | 'blockedByMe' | 'status' | 'endedAt' | 'endedBy' | 'timerStartedAt' | 'expiresAt'
  > | null | undefined,
  currentUserId?: string | null,
  nowMs: number = Date.now()
): ChatReadOnlyBannerState | null {
  if (!match) return null;

  if (match.blockedByOther === true) {
    return {
      reason: 'blocked_by_other',
      message: 'Bu kişi seni engelledi. Artık mesaj gönderemezsin.',
    };
  }

  if (match.blockedByMe === true) {
    return {
      reason: 'blocked_by_me',
      message: 'Bu kişiyi engelledin. Artık mesaj gönderemezsin.',
    };
  }

  if (isMatchChatEnded(match)) {
    const endedBy = match.endedBy?.trim() || '';
    const endedByOther = Boolean(endedBy && currentUserId && endedBy !== currentUserId);
    if (endedByOther) {
      return {
        reason: 'ended_by_other',
        message: 'Bu kişi sohbeti bitirdi. Artık mesaj gönderemezsin.',
      };
    }
    return {
      reason: 'ended_by_me',
      message: 'Sohbeti bitirdin. Eski mesajları okuyabilir veya sohbeti silebilirsin.',
    };
  }

  if (isMatchThreadTimerExpired(match, nowMs)) {
    return {
      reason: 'expired',
      message: 'Sohbet süresi doldu. Eski mesajları okuyabilir veya sohbeti silebilirsin.',
    };
  }

  return null;
}

/**
 * Resolves subtle muted status badge & subtitle for ended, expired, or blocked inbox conversations.
 */
export function resolveChatInboxStatusMeta(
  match: Pick<
    MatchThread,
    'blockedByOther' | 'blockedByMe' | 'status' | 'endedAt' | 'timerStartedAt' | 'expiresAt'
  >,
  nowMs: number = Date.now()
): ChatInboxStatusMeta | null {
  if (match.blockedByOther === true || match.blockedByMe === true) {
    return {
      kind: 'blocked',
      badge: 'Engellendi',
      subtitle: 'Engellendi',
    };
  }

  if (isMatchChatEnded(match)) {
    return {
      kind: 'ended',
      badge: 'Sohbet sona erdi',
      subtitle: 'Sohbet sona erdi',
    };
  }

  if (isMatchThreadTimerExpired(match, nowMs)) {
    return {
      kind: 'expired',
      badge: 'Süre doldu',
      subtitle: 'Süre doldu',
    };
  }

  return null;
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
 * block states, and participant IDs across Realtime updates and periodic match refreshes
 * so a stale snapshot never unlocks an ended chat or reverts a newer clear timestamp.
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
  blockedByMe: boolean;
  blockedByOther: boolean;
} {
  const prevEndedAt =
    typeof prev.endedAt === 'number' && Number.isFinite(prev.endedAt) ? prev.endedAt : null;
  const freshEndedAt =
    typeof fresh.endedAt === 'number' && Number.isFinite(fresh.endedAt) ? fresh.endedAt : null;

  const isReopenedFromEnded =
    fresh.status === 'active' &&
    fresh.endedAt === null &&
    (prev.status === 'ended' || (prevEndedAt !== null && fresh.expiresAt === null));

  const endedAt = isReopenedFromEnded ? null : (freshEndedAt ?? prevEndedAt);
  const endedBy = isReopenedFromEnded
    ? null
    : endedAt !== null
      ? (fresh.endedBy ?? prev.endedBy ?? null)
      : null;

  return {
    userAId: fresh.userAId ?? prev.userAId ?? null,
    userBId: fresh.userBId ?? prev.userBId ?? null,
    endedBy,
    endedAt,
    clearedByAAt: maxTimestamp(prev.clearedByAAt, fresh.clearedByAAt),
    clearedByBAt: maxTimestamp(prev.clearedByBAt, fresh.clearedByBAt),
    blockedByMe:
      typeof fresh.blockedByMe === 'boolean' ? fresh.blockedByMe : Boolean(prev.blockedByMe),
    blockedByOther:
      typeof fresh.blockedByOther === 'boolean'
        ? fresh.blockedByOther
        : Boolean(prev.blockedByOther),
  };
}
