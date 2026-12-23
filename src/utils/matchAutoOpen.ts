export const AUTO_OPENED_MATCH_IDS_STORAGE_KEY = 'karsilas_auto_opened_match_ids_v1';
export const RECENT_ACCEPTED_MATCH_WINDOW_MS = 90_000;

const inMemoryAutoOpenedIds = new Set<string>();

function readPersistedAutoOpenedIds(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.sessionStorage.getItem(AUTO_OPENED_MATCH_IDS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      : [];
  } catch {
    return [];
  }
}

function writePersistedAutoOpenedIds(ids: Iterable<string>): void {
  if (typeof window === 'undefined') return;
  try {
    const arr = Array.from(ids).slice(-200);
    window.sessionStorage.setItem(AUTO_OPENED_MATCH_IDS_STORAGE_KEY, JSON.stringify(arr));
  } catch {
    // Ignore storage quota/private-mode errors
  }
}

export function getAutoOpenedMatchIds(): Set<string> {
  for (const id of readPersistedAutoOpenedIds()) {
    inMemoryAutoOpenedIds.add(id);
  }
  return inMemoryAutoOpenedIds;
}

export function hasMatchBeenAutoOpened(matchId: string): boolean {
  if (!matchId) return true;
  return getAutoOpenedMatchIds().has(matchId);
}

export function markMatchIdAutoOpened(matchId: string): void {
  if (!matchId) return;
  const set = getAutoOpenedMatchIds();
  if (set.has(matchId)) return;
  set.add(matchId);
  writePersistedAutoOpenedIds(set);
}

export interface AutoOpenMatchCandidate {
  id: string;
  status?: string | null;
  endedAt?: number | null;
  deletedByMe?: boolean;
  blockedByMe?: boolean;
  blockedByOther?: boolean;
  createdAt?: number | null;
}

export interface AutoOpenDecisionInput {
  candidate: AutoOpenMatchCandidate | null | undefined;
  autoOpenedMatchIds: ReadonlySet<string>;
  activeTab: string;
  activeMatchId: string | null;
  nowMs?: number;
  /**
   * When true (visibilitychange / focus fallback), requires the match to have been created
   * within the last 90 seconds so older inbox threads never unexpectedly hijack navigation.
   */
  requireRecentWithin90s?: boolean;
}

/**
 * Pure safeguard gate deciding whether an incoming active match should auto-redirect the user
 * directly into its chat screen.
 *
 * Prevents redirect loops and interrupting another open chat:
 * - Never auto-opens a match already recorded in `autoOpenedMatchIds`.
 * - Requires `status === 'active'`, `endedAt == null`, not deleted by current user, not blocked.
 * - Never redirects if the user is already viewing this match OR is inside a different open chat.
 * - On visibility/focus fallback, requires creation within the last 90 seconds.
 */
export function shouldAutoOpenIncomingMatch(input: AutoOpenDecisionInput): boolean {
  const { candidate, autoOpenedMatchIds, activeTab, activeMatchId } = input;
  if (!candidate?.id) return false;

  if (autoOpenedMatchIds.has(candidate.id)) return false;

  const status = (candidate.status ?? 'active').trim().toLowerCase();
  if (status !== 'active') return false;

  if (typeof candidate.endedAt === 'number' && Number.isFinite(candidate.endedAt)) {
    return false;
  }

  if (candidate.deletedByMe === true) return false;
  if (candidate.blockedByMe === true || candidate.blockedByOther === true) return false;

  // Already viewing this match
  if (activeMatchId === candidate.id) return false;

  // Never interrupt a different active chat screen
  if (activeTab === 'chat' && Boolean(activeMatchId)) return false;

  if (input.requireRecentWithin90s) {
    const nowMs = input.nowMs ?? Date.now();
    const createdAt = candidate.createdAt;
    if (typeof createdAt !== 'number' || !Number.isFinite(createdAt)) {
      return false;
    }
    const ageMs = nowMs - createdAt;
    // Allow small clock skew (-30s) up to 90s recency window
    if (ageMs > RECENT_ACCEPTED_MATCH_WINDOW_MS || ageMs < -30_000) {
      return false;
    }
  }

  return true;
}
