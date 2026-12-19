import type { AppTab, Gender, IntentId, MatchThread } from '../types/radar';
import { getDefaultAvatarForGender } from '../services/complianceService';

const DEFAULT_WAITING_TTL_MS = 24 * 60 * 60 * 1000;

export interface ParsedAcceptMeetupPayload {
  ok: boolean;
  matchId: string | null;
  error?: string;
}

export interface ActiveMatchLookupRow {
  id?: string | null;
  match_id?: string | null;
  matchId?: string | null;
  profileId?: string | null;
  other_user_id?: string | null;
  otherUserId?: string | null;
  peer_id?: string | null;
  peerId?: string | null;
  user_a?: string | null;
  user_b?: string | null;
  status?: string | null;
  timer_started_at?: string | null;
  timerStartedAt?: number | null;
  expires_at?: string | null;
  expiresAt?: number | null;
}

function readNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Extracts `match_id` (falling back to `matchId` / `id` only if needed) from
 * `accept_meetup_request` RPC responses. Handles scalar strings, single-element
 * arrays, and structured JSON/row objects.
 */
export function extractMatchIdFromAcceptPayload(data: unknown): string | null {
  if (typeof data === 'string') {
    return readNonEmptyString(data);
  }
  const row = Array.isArray(data) ? data[0] : data;
  if (typeof row === 'string') {
    return readNonEmptyString(row);
  }
  if (!row || typeof row !== 'object') {
    return null;
  }
  const record = row as Record<string, unknown>;
  return (
    readNonEmptyString(record.match_id) ??
    readNonEmptyString(record.matchId) ??
    readNonEmptyString(record.id) ??
    null
  );
}

/**
 * Parses `accept_meetup_request` RPC return payloads into `{ ok, matchId, error }`.
 */
export function parseAcceptMeetupRpcPayload(data: unknown): ParsedAcceptMeetupPayload {
  const row = Array.isArray(data) ? data[0] : data;
  const matchId = extractMatchIdFromAcceptPayload(data);

  if (row && typeof row === 'object') {
    const record = row as Record<string, unknown>;
    const explicitOk = record.ok;
    const explicitSuccess = record.success;
    const message =
      readNonEmptyString(record.error) ??
      readNonEmptyString(record.message) ??
      undefined;

    if (explicitOk === false || explicitSuccess === false) {
      return {
        ok: false,
        matchId,
        error: message || 'Tanışma isteği kabul edilemedi.',
      };
    }
  }

  return {
    ok: true,
    matchId,
  };
}

/**
 * Resolves the active match ID for a given `senderId` (`other_user_id`) from either
 * raw `get_my_active_matches()` RPC rows or hydrated `MatchThread` objects.
 * Never excludes rows where `timer_started_at` / `timerStartedAt` is `null`.
 */
export function resolveMatchIdFromActiveMatches(
  rows: ReadonlyArray<ActiveMatchLookupRow> | null | undefined,
  senderId: string | null | undefined,
  nowMs = Date.now()
): string | null {
  const target = readNonEmptyString(senderId)?.toLowerCase();
  if (!target || !Array.isArray(rows) || rows.length === 0) return null;

  for (const row of rows) {
    if (!row) continue;
    const status = readNonEmptyString(row.status)?.toLowerCase();
    if (status === 'expired') continue;

    // Only treat a match as expired if timer has already started AND expires_at is in the past.
    const hasTimerStarted =
      (typeof row.timerStartedAt === 'number' && Number.isFinite(row.timerStartedAt)) ||
      Boolean(readNonEmptyString(row.timer_started_at));
    if (hasTimerStarted) {
      const expiresMs =
        typeof row.expiresAt === 'number' && Number.isFinite(row.expiresAt)
          ? row.expiresAt
          : row.expires_at
            ? Date.parse(row.expires_at)
            : NaN;
      if (Number.isFinite(expiresMs) && expiresMs <= nowMs) {
        continue;
      }
    }

    const candidates = [
      row.other_user_id,
      row.otherUserId,
      row.profileId,
      row.peer_id,
      row.peerId,
      row.user_a,
      row.user_b,
    ]
      .map((val) => readNonEmptyString(val)?.toLowerCase())
      .filter((val): val is string => Boolean(val));

    if (!candidates.includes(target)) continue;

    const resolvedId =
      readNonEmptyString(row.match_id) ??
      readNonEmptyString(row.matchId) ??
      readNonEmptyString(row.id);
    if (resolvedId) {
      return resolvedId;
    }
  }

  return null;
}

/**
 * Builds the canonical URL for tab/chat room sync (`/?tab=chat&match=<matchId>`).
 * Preserves unrelated query parameters and hash while cleaning legacy `chat`/`matchId` keys.
 */
export function buildAppRouteUrl(
  currentHref: string,
  tab: AppTab,
  matchId: string | null
): string {
  const url = new URL(currentHref, 'https://karsilas.local');
  url.searchParams.delete('chat');
  url.searchParams.delete('matchId');

  const cleanMatchId = readNonEmptyString(matchId);
  if (tab === 'chat' && cleanMatchId) {
    url.searchParams.set('tab', 'chat');
    url.searchParams.set('match', cleanMatchId);
  } else {
    url.searchParams.delete('tab');
    url.searchParams.delete('match');
  }

  const nextSearch = url.searchParams.toString();
  const pathname = url.pathname || '/';
  return `${pathname}${nextSearch ? `?${nextSearch}` : ''}${url.hash}`;
}

export interface FallbackMatchThreadSeed {
  senderId: string;
  displayName?: string | null;
  avatarSrc?: string | null;
  avatarId?: string | null;
  gender?: Gender | null;
  intent?: IntentId | null;
  liveNote?: string | null;
  nowMs?: number;
}

/**
 * Guarantees `matchId` exists in the `matches` list so `ChatScreen` mounts the room
 * immediately even when `timer_started_at` is `null` or the active-matches query lags.
 */
export function ensureMatchThreadInList(
  existing: MatchThread[],
  matchId: string,
  seed: FallbackMatchThreadSeed
): MatchThread[] {
  const cleanMatchId = readNonEmptyString(matchId);
  if (!cleanMatchId) return existing;
  if (existing.some((m) => m.id === cleanMatchId)) {
    return existing;
  }

  const nowMs = seed.nowMs ?? Date.now();
  const gender: Gender = seed.gender ?? 'prefer_not_to_say';
  const fallbackAvatar = seed.avatarSrc?.trim() || getDefaultAvatarForGender(gender).src;

  const placeholder: MatchThread = {
    id: cleanMatchId,
    profileId: seed.senderId,
    displayName: seed.displayName?.trim() || 'Kullanıcı',
    avatarSrc: fallbackAvatar,
    peerGender: gender,
    peerAvatarId: seed.avatarId ?? null,
    intent: seed.intent ?? 'coffee',
    quotedLiveNote: seed.liveNote?.trim() || '',
    createdAt: nowMs,
    timerStartedAt: null,
    expiresAt: nowMs + DEFAULT_WAITING_TTL_MS,
    status: 'active',
    extendedOnce: false,
    extensionRequestedBy: null,
    chatTheme: 'default',
    unreadCount: 0,
    messages: [],
    anomalyWarningActive: false,
    isSupabaseMatch: true,
  };

  return [placeholder, ...existing];
}
