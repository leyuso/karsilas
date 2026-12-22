import type { Gender, IntentId, MatchThread } from '../types/radar';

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
      error: payloadMessage || errorMessage || DEFAULT_ACCEPT_MEETUP_ERROR,
    };
  }

  const rawMatchId =
    typeof payload?.match_id === 'string' ? payload.match_id.trim() : '';

  if (payload?.success !== true || !rawMatchId) {
    return {
      ok: false,
      error: payloadMessage || errorMessage || DEFAULT_ACCEPT_MEETUP_ERROR,
    };
  }

  return {
    ok: true,
    matchId: rawMatchId,
    message: payloadMessage,
  };
}

/**
 * Parses a nullable server timestamp column (`expires_at`, `timer_started_at`):
 * - `null` (or empty string) -> `null` (never coerced through `new Date(null)` = 1970)
 * - valid ISO string / finite number -> epoch ms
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
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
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
}

/**
 * Determines whether a match row returned by `get_my_active_matches` or `public.matches`
 * is active for `currentUserId`.
 * Explicitly treats `expires_at === null` (reopened/new match waiting for both users)
 * and `timer_started_at === null` as ACTIVE, never expired.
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
    if (existing.status === 'expired') {
      return matches.map((m) =>
        m.id === seed.matchId
          ? {
              ...m,
              status: 'active',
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
