import type { Gender, IntentId, MatchThread } from '../types/radar';
import { extractTurkishRpcError } from './clientSecurityGuards';
import { isMatchChatEnded } from './matchChatLifecycle';

export interface AcceptMeetupRpcResult {
  ok: boolean;
  matchId?: string;
  message?: string;
  error?: string;
}

export const DEFAULT_ACCEPT_MEETUP_ERROR = 'İstek kabul edilemedi.';

/**
 * Validates the server response from `public.accept_meetup_request(p_sender_id, p_notification_id)`.
 * Requires BOTH no transport/RPC error AND `data.success === true` AND a non-empty `data.match_id`.
 */
export function parseAcceptMeetupResponse(
  data: unknown,
  error: { message?: string | null } | null | undefined
): AcceptMeetupRpcResult {
  const payload = (Array.isArray(data) ? data[0] : data) as
    | {
        success?: unknown;
        match_id?: unknown;
        message?: unknown;
      }
    | null
    | undefined;

  const payloadMessage =
    typeof payload?.message === 'string' && payload.message.trim().length > 0
      ? payload.message.trim()
      : undefined;
  const errorMessage =
    typeof error?.message === 'string' && error.message.trim().length > 0
      ? error.message.trim()
      : undefined;

  if (error) {
    return {
      ok: false,
      error: payloadMessage
        ? extractTurkishRpcError(payloadMessage, DEFAULT_ACCEPT_MEETUP_ERROR)
        : extractTurkishRpcError(error, DEFAULT_ACCEPT_MEETUP_ERROR),
    };
  }

  const rawMatchId =
    typeof payload?.match_id === 'string' ? payload.match_id.trim() : '';

  if (payload?.success !== true || !rawMatchId) {
    return {
      ok: false,
      error: payloadMessage
        ? extractTurkishRpcError(payloadMessage, DEFAULT_ACCEPT_MEETUP_ERROR)
        : extractTurkishRpcError(errorMessage ?? null, DEFAULT_ACCEPT_MEETUP_ERROR),
    };
  }

  return {
    ok: true,
    matchId: rawMatchId,
    message: payloadMessage,
  };
}

/**
 * Parses a nullable server timestamp column (`expires_at`, `timer_started_at`, `user_*_joined_at`):
 * - `null` (or empty string) -> `null` (never coerced through `new Date(null)` = 1970)
 * - valid ISO / Postgres timestamp string or finite number -> epoch ms
 * - `undefined` or unparseable value -> `undefined`
 */
export function parseNullableTimestampMs(value: unknown): number | null | undefined {
  if (value === null) return null;
  if (value === undefined) return undefined;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : undefined;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    let parsed = Date.parse(trimmed);
    if (!Number.isFinite(parsed)) {
      // Normalize Postgres text format (`YYYY-MM-DD HH:MM:SS.sss+00`) for Safari/WebKit compatibility
      const normalized = trimmed
        .replace(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2})/, '$1T$2')
        .replace(/([+-]\d{2})$/, '$1:00');
      parsed = Date.parse(normalized);
    }
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

export interface ParsedJoinMatchChatPayload {
  ok: boolean;
  bothJoined?: boolean;
  userAJoinedAt?: number | null;
  userBJoinedAt?: number | null;
  timerStartedAt?: number | null;
  expiresAt?: number | null;
  extendedOnce?: boolean;
  extensionRequestedBy?: string | null;
  error?: string;
}

/**
 * Parses the server response from `public.join_match_chat(p_match_id)`:
 * `{ ok, both_joined, user_a_joined_at, user_b_joined_at, timer_started_at, expires_at, extended_once, extension_requested_by }`.
 * Respects application-level `ok: false` so failed payloads never overwrite active timer state.
 */
export function parseJoinMatchChatPayload(
  data: unknown,
  error: { message?: string | null } | null | undefined
): ParsedJoinMatchChatPayload {
  if (error) {
    return {
      ok: false,
      error: extractTurkishRpcError(error, 'Sohbete katılınamadı.'),
    };
  }

  const row = (Array.isArray(data) ? data[0] : data) as
    | {
        ok?: unknown;
        both_joined?: unknown;
        user_a_joined_at?: unknown;
        user_b_joined_at?: unknown;
        timer_started_at?: unknown;
        expires_at?: unknown;
        extended_once?: unknown;
        extension_requested_by?: unknown;
        message?: unknown;
        error?: unknown;
      }
    | null
    | undefined;

  if (!row || typeof row !== 'object') {
    return { ok: true };
  }

  if (row.ok === false) {
    const rawErr =
      (typeof row.message === 'string' && row.message.trim()) ||
      (typeof row.error === 'string' && row.error.trim()) ||
      '';
    return {
      ok: false,
      error: extractTurkishRpcError(rawErr, 'Sohbete katılınamadı.'),
    };
  }

  const parsedUserAJoined = parseNullableTimestampMs(row.user_a_joined_at);
  const parsedUserBJoined = parseNullableTimestampMs(row.user_b_joined_at);
  const parsedTimerStart = parseNullableTimestampMs(row.timer_started_at);
  const parsedExpires = parseNullableTimestampMs(row.expires_at);

  return {
    ok: true,
    bothJoined: typeof row.both_joined === 'boolean' ? row.both_joined : undefined,
    userAJoinedAt: parsedUserAJoined,
    userBJoinedAt: parsedUserBJoined,
    timerStartedAt: parsedTimerStart,
    expiresAt: parsedExpires,
    extendedOnce: typeof row.extended_once === 'boolean' ? row.extended_once : undefined,
    extensionRequestedBy:
      row.extension_requested_by !== undefined
        ? row.extension_requested_by
          ? String(row.extension_requested_by)
          : null
        : undefined,
  };
}

export interface MatchTimerFields {
  status?: string | null;
  endedAt?: number | null;
  timerStartedAt?: number | null;
  expiresAt?: number | null;
  extendedOnce?: boolean;
  extensionRequestedBy?: string | null;
}

function isPositiveTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/**
 * Monotonic merge for active match timer fields:
 * - If a previously expired or ended match is reopened (`prev.status === 'expired'` -> `incoming.status !== 'expired'`,
 *   or `(prev.status === 'ended' || prev.endedAt != null)` -> `incoming.status === 'active' && incoming.endedAt === null`),
 *   accepts the incoming reset state cleanly (including `timerStartedAt: null`, `expiresAt: null`, `endedAt: null`).
 * - Otherwise, an already non-null `prev.timerStartedAt` is NEVER overwritten by `null` or `undefined`
 *   from a stale list refresh, racing `get_my_active_matches()`, or partial Realtime payload.
 */
export function mergeMatchTimerFields(
  prev: MatchTimerFields,
  incoming: MatchTimerFields
): MatchTimerFields {
  const isReopenedFromExpired =
    prev.status === 'expired' &&
    incoming.status !== undefined &&
    incoming.status !== 'expired';

  const prevHasEndedAt = typeof prev.endedAt === 'number' && Number.isFinite(prev.endedAt);
  const isReopenedFromEnded =
    incoming.status === 'active' &&
    incoming.endedAt === null &&
    (prev.status === 'ended' || (prevHasEndedAt && incoming.expiresAt === null));

  if (isReopenedFromExpired || isReopenedFromEnded) {
    return {
      status: incoming.status,
      endedAt: isReopenedFromEnded ? null : incoming.endedAt,
      timerStartedAt: incoming.timerStartedAt !== undefined ? incoming.timerStartedAt : null,
      expiresAt: incoming.expiresAt !== undefined ? incoming.expiresAt : null,
      extendedOnce: Boolean(incoming.extendedOnce),
      extensionRequestedBy:
        incoming.extensionRequestedBy !== undefined ? incoming.extensionRequestedBy : null,
    };
  }

  const prevTimer = prev.timerStartedAt;
  const incomingTimer = incoming.timerStartedAt;
  const prevExpires = prev.expiresAt;
  const incomingExpires = incoming.expiresAt;

  const prevHasTimer = isPositiveTimestamp(prevTimer);
  const incomingHasTimer = isPositiveTimestamp(incomingTimer);
  const prevHasExpires = isPositiveTimestamp(prevExpires);
  const incomingHasExpires = isPositiveTimestamp(incomingExpires);

  const nextStatus =
    prev.status === 'ended' || incoming.status === 'ended'
      ? 'ended'
      : incoming.status !== undefined && incoming.status !== null
        ? incoming.status
        : prev.status;

  // Guard: once timerStartedAt is populated on an active match, never revert to null/undefined
  const nextTimerStartedAt = incomingHasTimer
    ? incomingTimer
    : prevHasTimer
      ? prevTimer
      : incomingTimer !== undefined
        ? incomingTimer
        : prevTimer;

  // Guard: when preserving prev.timerStartedAt over a stale null/undefined refresh, also preserve expiresAt
  let nextExpiresAt: number | null | undefined;
  if (incomingHasTimer) {
    nextExpiresAt = incomingHasExpires
      ? incomingExpires
      : prevHasExpires
        ? prevExpires
        : incomingExpires !== undefined
          ? incomingExpires
          : prevExpires;
  } else if (prevHasTimer) {
    if (incomingHasExpires && (!prevHasExpires || incomingExpires > prevExpires)) {
      nextExpiresAt = incomingExpires;
    } else {
      nextExpiresAt = prevHasExpires ? prevExpires : incomingExpires;
    }
  } else {
    nextExpiresAt = incomingExpires !== undefined ? incomingExpires : prevExpires;
  }

  const nextExtendedOnce =
    prev.extendedOnce || incoming.extendedOnce
      ? true
      : incoming.extendedOnce !== undefined
        ? incoming.extendedOnce
        : prev.extendedOnce;

  const nextExtensionRequestedBy =
    prevHasTimer && !incomingHasTimer
      ? prev.extensionRequestedBy
      : incoming.extensionRequestedBy !== undefined
        ? incoming.extensionRequestedBy
        : prev.extensionRequestedBy;

  return {
    status: nextStatus,
    timerStartedAt: nextTimerStartedAt,
    expiresAt: nextExpiresAt,
    extendedOnce: nextExtendedOnce,
    extensionRequestedBy: nextExtensionRequestedBy,
  };
}

export interface RawActiveMatchCandidate {
  id?: string | null;
  match_id?: string | null;
  user_a?: string | null;
  user_b?: string | null;
  other_user_id?: string | null;
  status?: string | null;
  timer_started_at?: string | null;
  expires_at?: string | null;
  deleted_by_a_at?: string | null;
  deleted_by_b_at?: string | null;
  cleared_by_a_at?: string | null;
  cleared_by_b_at?: string | null;
  ended_by?: string | null;
  ended_at?: string | null;
}

/**
 * Determines whether a match row returned by `get_my_active_matches` or `public.matches`
 * is active for `currentUserId`.
 * Explicitly treats `expires_at === null` (reopened/new match waiting for both users)
 * and `timer_started_at === null` as ACTIVE, never expired.
 * Per-user `cleared_by_*_at` NEVER hides a match, and `ended_at` keeps the thread readable
 * until normal expiry or deletion.
 */
export function isMatchRowActive(
  row: RawActiveMatchCandidate,
  currentUserId: string,
  nowMs: number = Date.now()
): boolean {
  const matchId = row.match_id ?? row.id;
  if (!matchId) return false;

  const hasUserPair = Boolean(row.user_a || row.user_b);
  const isUserA = row.user_a === currentUserId;
  const isUserB = row.user_b === currentUserId;

  if (hasUserPair) {
    if (!isUserA && !isUserB) return false;
    if (isUserA && row.deleted_by_a_at) return false;
    if (isUserB && row.deleted_by_b_at) return false;
  } else if (!row.other_user_id) {
    return false;
  }

  if (row.status === 'expired') return false;

  // Waiting-for-partner or reopened match: timer hasn't started or expires_at is null -> ACTIVE
  if (row.timer_started_at == null || row.expires_at == null) {
    return true;
  }

  const parsedExpires = parseNullableTimestampMs(row.expires_at);
  if (parsedExpires === null || parsedExpires === undefined) {
    return true;
  }

  return parsedExpires > nowMs;
}

/**
 * Determines whether a client-side `MatchThread` has expired.
 * Strictly treats `expiresAt === null` / `undefined` or `!timerStartedAt` as ACTIVE.
 */
export function isMatchThreadTimerExpired(
  match: Pick<MatchThread, 'status' | 'timerStartedAt' | 'expiresAt'>,
  nowMs: number = Date.now()
): boolean {
  if (match.status === 'expired') return true;
  if (!match.timerStartedAt) return false;
  if (typeof match.expiresAt !== 'number' || !Number.isFinite(match.expiresAt)) {
    return false;
  }
  return match.expiresAt <= nowMs;
}

/**
 * Builds the synced URL path + query + hash for an open chat room (`/?tab=chat&match=<matchId>`),
 * removing legacy alias params (`chat`, `matchId`) while preserving unrelated params and hash.
 */
export function buildChatRouteUrl(currentHref: string, matchId: string): string {
  try {
    const url = new URL(currentHref, 'https://karsilas.local');
    url.searchParams.delete('chat');
    url.searchParams.delete('matchId');
    url.searchParams.set('tab', 'chat');
    url.searchParams.set('match', matchId);
    const search = url.searchParams.toString();
    return `${url.pathname}${search ? `?${search}` : ''}${url.hash}`;
  } catch {
    return `/?tab=chat&match=${encodeURIComponent(matchId)}`;
  }
}

/**
 * Strips active-chat query parameters (`match`, `matchId`, `chat`) from the current URL
 * and normalizes it to `/?tab=chat`, preserving unrelated query params and hash.
 */
export function buildChatListRouteUrl(currentHref: string): string {
  try {
    const url = new URL(currentHref, 'https://karsilas.local');
    url.searchParams.delete('chat');
    url.searchParams.delete('matchId');
    url.searchParams.delete('match');
    url.searchParams.set('tab', 'chat');
    const search = url.searchParams.toString();
    return `${url.pathname}${search ? `?${search}` : ''}${url.hash}`;
  } catch {
    return '/?tab=chat';
  }
}

/**
 * Synchronizes the browser URL when switching top-level tabs so stale `?tab=chat` or
 * `?match=...` parameters never linger when navigating to Radar, Notifications, or Profile.
 */
export function buildTabRouteUrl(
  currentHref: string,
  tab: 'radar' | 'chat' | 'notifications' | 'profile',
  activeMatchId?: string | null
): string {
  if (tab === 'chat') {
    return activeMatchId
      ? buildChatRouteUrl(currentHref, activeMatchId)
      : buildChatListRouteUrl(currentHref);
  }
  try {
    const url = new URL(currentHref, 'https://karsilas.local');
    url.searchParams.delete('chat');
    url.searchParams.delete('matchId');
    url.searchParams.delete('match');
    url.searchParams.delete('tab');
    const search = url.searchParams.toString();
    return `${url.pathname}${search ? `?${search}` : ''}${url.hash}`;
  } catch {
    return '/';
  }
}

export interface AcceptedMatchFallbackSeed {
  matchId: string;
  profileId: string;
  displayName: string;
  avatarSrc: string;
  peerGender?: Gender;
  peerAvatarId?: string | null;
  intent?: IntentId;
  quotedLiveNote?: string;
  nowMs?: number;
}

/**
 * Ensures the accepted `matchId` is immediately present in the local `matches` list
 * with `timerStartedAt: null, expiresAt: null, status: 'active'` so the chat room
 * mounts immediately and can call `join_match_chat(matchId)`.
 */
export function ensureAcceptedMatchInList(
  matches: MatchThread[],
  seed: AcceptedMatchFallbackSeed
): MatchThread[] {
  const existing = matches.find((m) => m.id === seed.matchId);
  if (existing) {
    if (existing.status === 'expired' || isMatchChatEnded(existing)) {
      return matches.map((m) =>
        m.id === seed.matchId
          ? {
              ...m,
              status: 'active',
              endedAt: null,
              endedBy: null,
              timerStartedAt: null,
              expiresAt: null,
              extendedOnce: false,
              extensionRequestedBy: null,
            }
          : m
      );
    }
    return matches;
  }

  const createdMatch: MatchThread = {
    id: seed.matchId,
    profileId: seed.profileId,
    displayName: seed.displayName.trim() || 'Kullanıcı',
    avatarSrc: seed.avatarSrc,
    peerGender: seed.peerGender,
    peerAvatarId: seed.peerAvatarId ?? null,
    intent: seed.intent ?? 'coffee',
    quotedLiveNote: seed.quotedLiveNote ?? '',
    createdAt: seed.nowMs ?? Date.now(),
    timerStartedAt: null,
    expiresAt: null,
    status: 'active',
    extendedOnce: false,
    extensionRequestedBy: null,
    unreadCount: 0,
    messages: [],
    anomalyWarningActive: false,
    isSupabaseMatch: true,
  };

  return [createdMatch, ...matches];
}
