/**
 * Pure state, payload parsing, anti-cheat submission tracking, First-to-3 RPS
 * scoreboard/round feedback, and loser auto-close helpers for the 2-player
 * "Buz Kırıcı Oyunlar" chat mini-games.
 */

import { getServerNowMs } from './serverClock';

export type ChatGameType = 'rps' | 'vibe_match' | 'first_impression';
export type ChatGameStatus = 'waiting' | 'completed' | 'cancelled' | 'expired';
export type RpsChoice = 'rock' | 'paper' | 'scissors';
export type VibeAnswer = 'a' | 'b';
export type FirstImpressionChoice = '0' | '1' | '2';

export type ChatGameMovePayload =
  | { choice: RpsChoice; round_no: number }
  | { answers: [VibeAnswer, VibeAnswer, VibeAnswer] }
  | { choice: FirstImpressionChoice };

const ALLOWED_RPS_CHOICES = new Set<string>(['rock', 'paper', 'scissors']);
const ALLOWED_VIBE_ANSWERS = new Set<string>(['a', 'b']);
const ALLOWED_FIRST_IMPRESSION_CHOICES = new Set<string>(['0', '1', '2']);

/**
 * EDGE-10: Validates `p_move` shape and strict value allowlists before invoking
 * `submit_chat_game_move` RPC so malformed or oversized payloads are rejected client-side.
 */
export function isValidChatGameMovePayload(
  move: unknown,
  expectedGameType?: ChatGameType | null
): move is ChatGameMovePayload {
  if (!move || typeof move !== 'object' || Array.isArray(move)) return false;
  const record = move as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length === 0 || keys.length > 2) return false;

  if (expectedGameType === 'rps' || (!expectedGameType && 'round_no' in record)) {
    if (keys.length !== 2 || !('choice' in record) || !('round_no' in record)) return false;
    const choice = record.choice;
    const roundNo = record.round_no;
    return (
      typeof choice === 'string' &&
      ALLOWED_RPS_CHOICES.has(choice) &&
      typeof roundNo === 'number' &&
      Number.isInteger(roundNo) &&
      roundNo >= 1 &&
      roundNo <= 50
    );
  }

  if (expectedGameType === 'vibe_match' || (!expectedGameType && 'answers' in record)) {
    if (keys.length !== 1 || !('answers' in record)) return false;
    const answers = record.answers;
    return (
      Array.isArray(answers) &&
      answers.length === 3 &&
      answers.every((item) => typeof item === 'string' && ALLOWED_VIBE_ANSWERS.has(item))
    );
  }

  if (expectedGameType === 'first_impression' || (!expectedGameType && 'choice' in record)) {
    if (keys.length !== 1 || !('choice' in record)) return false;
    const choice = record.choice;
    return typeof choice === 'string' && ALLOWED_FIRST_IMPRESSION_CHOICES.has(choice);
  }

  return false;
}

export interface ChatGameRecord {
  id: string;
  match_id: string;
  game_type: ChatGameType;
  status: ChatGameStatus;
  starter_id: string;
  round_no: number;
  config: Record<string, unknown> | null;
  a_submitted: boolean;
  b_submitted: boolean;
  winner_id: string | null;
  result: Record<string, unknown> | null;
  created_at: string;
  updated_at?: string | null;
  completed_at: string | null;
  expires_at: string | null;
}

export interface ChatGameCatalogItem {
  type: ChatGameType;
  title: string;
  subtitle: string;
  emoji: string;
}

export const CHAT_GAME_CATALOG: readonly ChatGameCatalogItem[] = [
  {
    type: 'rps',
    title: 'Taş · Kağıt · Makas',
    subtitle: "3'te biter · Kazanan yenilene soru sorar",
    emoji: '🪨',
  },
  {
    type: 'vibe_match',
    title: '3 Soruda Uyum Testi',
    subtitle: '15 sn · Aynı anda seç, uyum puanını gör',
    emoji: '⚡',
  },
  {
    type: 'first_impression',
    title: 'İlk İzlenim Tahmini',
    subtitle: '15 sn · Doğru tahmin eden soru hakkı kazanır',
    emoji: '🔮',
  },
];

export const WINNER_ICEBREAKER_QUESTIONS: readonly string[] = [
  'Şu an spontane bir kahve içsek nereyi seçerdin?',
  'Son zamanlarda seni en çok ne güldürdü?',
  'İlk buluşmada seni en hızlı ne soğutur?',
];

export const RPS_OPTIONS: readonly {
  id: RpsChoice;
  emoji: string;
  label: string;
}[] = [
  { id: 'rock', emoji: '🪨', label: 'Taş' },
  { id: 'paper', emoji: '📄', label: 'Kağıt' },
  { id: 'scissors', emoji: '✂️', label: 'Makas' },
];

export function getGameCatalogItem(gameType: ChatGameType): ChatGameCatalogItem {
  return CHAT_GAME_CATALOG.find((item) => item.type === gameType) ?? CHAT_GAME_CATALOG[0];
}

export function getRpsOptionMeta(choice: unknown): { emoji: string; label: string } | null {
  if (choice === 'rock') return { emoji: '🪨', label: 'Taş' };
  if (choice === 'paper') return { emoji: '📄', label: 'Kağıt' };
  if (choice === 'scissors') return { emoji: '✂️', label: 'Makas' };
  return null;
}

export function formatRpsChoiceLabel(choice: RpsChoice | null): string {
  const meta = getRpsOptionMeta(choice);
  return meta ? `${meta.emoji} ${meta.label}` : '—';
}

/**
 * Resolves `user_a` ID reliably from `game.result.user_a`, `game.config.user_a`,
 * or the fetched `matches.user_a` fallback.
 */
export function resolveEffectiveUserAId(
  game: Pick<ChatGameRecord, 'config' | 'result'> | null | undefined,
  matchUserAId: string | null
): string | null {
  const res = game?.result && typeof game.result === 'object' ? game.result : null;
  if (typeof res?.user_a === 'string' && res.user_a.trim()) return res.user_a.trim();
  const cfg = game?.config && typeof game.config === 'object' ? game.config : null;
  if (typeof cfg?.user_a === 'string' && cfg.user_a.trim()) return cfg.user_a.trim();
  if (typeof matchUserAId === 'string' && matchUserAId.trim()) return matchUserAId.trim();
  return null;
}

/**
 * Resolves whether `currentUserId` is `user_a` cleanly using:
 * `result.user_a`, `config.user_a`, `matchUserAId`, or `user_b` complement.
 */
export function resolveIsUserA(
  game: Pick<ChatGameRecord, 'config' | 'result'> | null | undefined,
  currentUserId: string,
  matchUserAId: string | null,
  fallbackIsUserA?: boolean | null
): boolean | null {
  if (!currentUserId) return null;
  const effectiveUserA = resolveEffectiveUserAId(game, matchUserAId);
  if (effectiveUserA) {
    return effectiveUserA === currentUserId;
  }
  const res = game?.result && typeof game.result === 'object' ? game.result : null;
  if (typeof res?.user_b === 'string' && res.user_b.trim()) {
    return res.user_b.trim() !== currentUserId;
  }
  const cfg = game?.config && typeof game.config === 'object' ? game.config : null;
  if (typeof cfg?.user_b === 'string' && cfg.user_b.trim()) {
    return cfg.user_b.trim() !== currentUserId;
  }
  if (typeof fallbackIsUserA === 'boolean') {
    return fallbackIsUserA;
  }
  return null;
}

export interface GameSubmissionState {
  mySubmitted: boolean;
  partnerSubmitted: boolean;
  needsMyAction: boolean;
}

/**
 * Computes participant submission flags strictly from `isUserA` (`currentUserId === match.user_a`).
 */
export function resolveGameSubmissionState(
  game: Pick<ChatGameRecord, 'status' | 'a_submitted' | 'b_submitted'> | null | undefined,
  isUserA: boolean | null
): GameSubmissionState {
  if (!game || isUserA === null) {
    return { mySubmitted: false, partnerSubmitted: false, needsMyAction: false };
  }
  const mySubmitted = isUserA ? Boolean(game.a_submitted) : Boolean(game.b_submitted);
  const partnerSubmitted = isUserA ? Boolean(game.b_submitted) : Boolean(game.a_submitted);
  return {
    mySubmitted,
    partnerSubmitted,
    needsMyAction: game.status === 'waiting' && !mySubmitted,
  };
}

export function isTerminalChatGameStatus(status: ChatGameStatus): boolean {
  return status === 'completed' || status === 'cancelled' || status === 'expired';
}

function parseTimestampMs(raw: string | null | undefined): number | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

function isIncomingGameStaleComparedToExisting(
  existing: ChatGameRecord,
  incoming: ChatGameRecord
): boolean {
  const existingTerminal = isTerminalChatGameStatus(existing.status);
  const incomingTerminal = isTerminalChatGameStatus(incoming.status);

  // Never allow a stale non-terminal payload ('waiting') to overwrite a terminal state.
  if (existingTerminal && !incomingTerminal) {
    return true;
  }

  // Never allow a completed game to be regressed into cancelled/expired by an older event.
  if (existing.status === 'completed' && incoming.status !== 'completed') {
    return true;
  }

  const existingUpdatedMs = parseTimestampMs(existing.updated_at);
  const incomingUpdatedMs = parseTimestampMs(incoming.updated_at);
  if (existingUpdatedMs !== null && incomingUpdatedMs !== null && incomingUpdatedMs < existingUpdatedMs) {
    // Allow a terminal transition even if clocks/fields lag, but block non-terminal regressions.
    if (!incomingTerminal || existingTerminal) {
      return true;
    }
  }

  const existingRound = Number.isFinite(existing.round_no) ? existing.round_no : 0;
  const incomingRound = Number.isFinite(incoming.round_no) ? incoming.round_no : 0;
  if (incomingRound < existingRound) {
    if (!incomingTerminal || existingTerminal) {
      return true;
    }
  }

  // Within the same waiting round, never regress submission count (e.g. stale out-of-order Realtime update).
  if (
    existing.status === 'waiting' &&
    incoming.status === 'waiting' &&
    incomingRound === existingRound
  ) {
    const existingSubmissions = (existing.a_submitted ? 1 : 0) + (existing.b_submitted ? 1 : 0);
    const incomingSubmissions = (incoming.a_submitted ? 1 : 0) + (incoming.b_submitted ? 1 : 0);
    if (incomingSubmissions < existingSubmissions) {
      return true;
    }
  }

  return false;
}

/**
 * Monotonically upserts a Realtime or RPC `chat_games` row into local state:
 * - Never lets an older `round_no` / `updated_at` or stale `'waiting'` payload
 *   overwrite a terminal state (`'completed'`, `'cancelled'`, `'expired'`).
 * - Drops cancelled/expired rows from active display.
 * - Keeps latest active/completed rows ordered by `created_at desc` (max 5).
 */
export function upsertChatGameInList(
  prevGames: readonly ChatGameRecord[],
  incoming: ChatGameRecord,
  limit = 5
): ChatGameRecord[] {
  const existing = prevGames.find((g) => g.id === incoming.id) ?? null;
  if (existing && isIncomingGameStaleComparedToExisting(existing, incoming)) {
    return [...prevGames];
  }

  const withoutId = prevGames.filter((g) => g.id !== incoming.id);
  if (incoming.status === 'cancelled' || incoming.status === 'expired') {
    return withoutId;
  }
  return [incoming, ...withoutId]
    .sort((a, b) => {
      const ta = Date.parse(a.created_at || '');
      const tb = Date.parse(b.created_at || '');
      if (Number.isFinite(ta) && Number.isFinite(tb) && tb !== ta) {
        return tb - ta;
      }
      return b.id.localeCompare(a.id);
    })
    .slice(0, limit);
}

/**
 * Reconciles a fresh server list fetch monotonically against local state,
 * preserving newer local rows for the same ID while dropping rows removed/cancelled on server.
 */
export function reconcileFetchedChatGames(
  prevGames: readonly ChatGameRecord[],
  fetchedGames: readonly ChatGameRecord[],
  limit = 5
): ChatGameRecord[] {
  const prevById = new Map(prevGames.map((g) => [g.id, g]));
  let next: ChatGameRecord[] = [];
  for (const row of fetchedGames) {
    if (!row?.id || row.status === 'cancelled' || row.status === 'expired') continue;
    const prev = prevById.get(row.id);
    const chosen = prev && isIncomingGameStaleComparedToExisting(prev, row) ? prev : row;
    next = upsertChatGameInList(next, chosen, limit);
  }
  return next;
}

export function isWaitingGameExpired(
  game: Pick<ChatGameRecord, 'status' | 'expires_at'>,
  nowMs: number = getServerNowMs()
): boolean {
  if (game.status !== 'waiting') return false;
  const expiresAtMs = parseTimestampMs(game.expires_at);
  if (expiresAtMs === null) return false;
  return expiresAtMs <= nowMs;
}

export function findActiveWaitingGame(
  games: readonly ChatGameRecord[],
  nowMs: number = getServerNowMs()
): ChatGameRecord | null {
  return (
    games.find((g) => {
      if (g.status !== 'waiting') return false;
      const expiresAtMs = parseTimestampMs(g.expires_at);
      return expiresAtMs === null || expiresAtMs > nowMs;
    }) ?? null
  );
}

/**
 * Computes milliseconds until the next waiting game expires (for scheduling a single timeout),
 * or `null` when no waiting game has a future `expires_at`.
 */
export function getNextWaitingGameExpiryDelayMs(
  games: readonly ChatGameRecord[],
  nowMs: number = getServerNowMs()
): number | null {
  let minDelay: number | null = null;
  for (const g of games) {
    if (g.status !== 'waiting') continue;
    const expiresAtMs = parseTimestampMs(g.expires_at);
    if (expiresAtMs === null) continue;
    const delay = expiresAtMs - nowMs;
    if (delay <= 0) continue;
    if (minDelay === null || delay < minDelay) {
      minDelay = delay;
    }
  }
  return minDelay;
}

export interface ParsedRpsLastRound {
  round: number;
  draw: boolean;
  winnerId: string | null;
  myChoice: RpsChoice | null;
  partnerChoice: RpsChoice | null;
}

export interface ParsedRpsReveal {
  isDraw: boolean;
  myChoice: RpsChoice | null;
  partnerChoice: RpsChoice | null;
  aChoice: RpsChoice | null;
  bChoice: RpsChoice | null;
  myScore: number;
  partnerScore: number;
  scoreA: number;
  scoreB: number;
  targetWins: number;
  lastRound: ParsedRpsLastRound | null;
}

function normalizeRpsChoice(raw: unknown): RpsChoice | null {
  if (typeof raw === 'string') {
    const normalized = raw.trim().toLowerCase();
    if (normalized === 'rock' || normalized === 'paper' || normalized === 'scissors') {
      return normalized;
    }
  }
  if (raw && typeof raw === 'object' && 'choice' in raw) {
    return normalizeRpsChoice((raw as { choice?: unknown }).choice);
  }
  return null;
}

function readRecord(raw: unknown): Record<string, unknown> | null {
  return raw && typeof raw === 'object' && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : null;
}

function readNonNegativeInt(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
    return Math.floor(raw);
  }
  if (typeof raw === 'string' && raw.trim() !== '') {
    const n = Number.parseInt(raw.trim(), 10);
    if (Number.isFinite(n) && n >= 0) return n;
  }
  return null;
}

function resolveOtherUserId(
  currentUserId: string,
  explicitPartnerId: string | null | undefined,
  res: Record<string, unknown> | null,
  movesMap: Record<string, unknown> | null,
  scoresMap: Record<string, unknown> | null
): string | null {
  if (typeof explicitPartnerId === 'string' && explicitPartnerId.trim()) {
    return explicitPartnerId.trim();
  }
  const userA = typeof res?.user_a === 'string' && res.user_a.trim() ? res.user_a.trim() : null;
  const userB = typeof res?.user_b === 'string' && res.user_b.trim() ? res.user_b.trim() : null;
  if (userA && userA !== currentUserId) return userA;
  if (userB && userB !== currentUserId) return userB;

  if (movesMap) {
    const otherKey = Object.keys(movesMap).find((k) => k && k !== currentUserId);
    if (otherKey) return otherKey;
  }
  if (scoresMap) {
    const otherKey = Object.keys(scoresMap).find((k) => k && k !== currentUserId);
    if (otherKey) return otherKey;
  }
  return null;
}

export interface ParseRpsResultContext {
  currentUserId: string;
  partnerId?: string | null;
  isUserA: boolean | null;
  matchUserAId?: string | null;
}

export function parseRpsResult(
  game: Pick<ChatGameRecord, 'status' | 'round_no' | 'config' | 'result'>,
  contextOrIsUserA: boolean | null | ParseRpsResultContext
): ParsedRpsReveal {
  const ctx: ParseRpsResultContext =
    typeof contextOrIsUserA === 'object' && contextOrIsUserA !== null
      ? contextOrIsUserA
      : { currentUserId: '', partnerId: null, isUserA: contextOrIsUserA, matchUserAId: null };

  const res = readRecord(game.result);
  const cfg = readRecord(game.config);
  const lastRoundRaw = readRecord(res?.last_round);

  const effectiveIsUserA = ctx.currentUserId
    ? (resolveIsUserA(game, ctx.currentUserId, ctx.matchUserAId ?? null, ctx.isUserA) ??
      ctx.isUserA)
    : ctx.isUserA;

  const movesMap = readRecord(res?.moves);
  const lastRoundMovesMap = readRecord(lastRoundRaw?.moves);
  const scoresMap = readRecord(res?.scores);

  const partnerId = ctx.currentUserId
    ? resolveOtherUserId(
        ctx.currentUserId,
        ctx.partnerId,
        res,
        movesMap ?? lastRoundMovesMap,
        scoresMap
      )
    : (ctx.partnerId ?? null);

  const aChoice =
    normalizeRpsChoice(res?.move_a) ??
    normalizeRpsChoice(res?.a_choice) ??
    normalizeRpsChoice(res?.a) ??
    normalizeRpsChoice(res?.user_a_choice) ??
    normalizeRpsChoice(lastRoundRaw?.move_a) ??
    normalizeRpsChoice(lastRoundRaw?.a_choice) ??
    normalizeRpsChoice(lastRoundRaw?.a) ??
    null;

  const bChoice =
    normalizeRpsChoice(res?.move_b) ??
    normalizeRpsChoice(res?.b_choice) ??
    normalizeRpsChoice(res?.b) ??
    normalizeRpsChoice(res?.user_b_choice) ??
    normalizeRpsChoice(lastRoundRaw?.move_b) ??
    normalizeRpsChoice(lastRoundRaw?.b_choice) ??
    normalizeRpsChoice(lastRoundRaw?.b) ??
    null;

  const myChoice =
    (ctx.currentUserId ? normalizeRpsChoice(movesMap?.[ctx.currentUserId]) : null) ??
    (ctx.currentUserId ? normalizeRpsChoice(lastRoundMovesMap?.[ctx.currentUserId]) : null) ??
    (effectiveIsUserA === true ? aChoice : effectiveIsUserA === false ? bChoice : null);

  const partnerChoice =
    (partnerId ? normalizeRpsChoice(movesMap?.[partnerId]) : null) ??
    (partnerId ? normalizeRpsChoice(lastRoundMovesMap?.[partnerId]) : null) ??
    (effectiveIsUserA === true ? bChoice : effectiveIsUserA === false ? aChoice : null);

  const scoreA = readNonNegativeInt(res?.score_a) ?? 0;
  const scoreB = readNonNegativeInt(res?.score_b) ?? 0;

  const myScore =
    (ctx.currentUserId ? readNonNegativeInt(scoresMap?.[ctx.currentUserId]) : null) ??
    (effectiveIsUserA === true ? scoreA : effectiveIsUserA === false ? scoreB : 0);

  const partnerScore =
    (partnerId ? readNonNegativeInt(scoresMap?.[partnerId]) : null) ??
    (effectiveIsUserA === true ? scoreB : effectiveIsUserA === false ? scoreA : 0);

  const targetWinsRaw =
    readNonNegativeInt(res?.target_wins) ?? readNonNegativeInt(cfg?.target_wins);
  const targetWins = targetWinsRaw && targetWinsRaw > 0 ? targetWinsRaw : 3;

  let lastRound: ParsedRpsLastRound | null = null;
  if (lastRoundRaw) {
    const lrAChoice =
      normalizeRpsChoice(lastRoundRaw.move_a) ??
      normalizeRpsChoice(lastRoundRaw.a_choice) ??
      normalizeRpsChoice(lastRoundRaw.a) ??
      aChoice;
    const lrBChoice =
      normalizeRpsChoice(lastRoundRaw.move_b) ??
      normalizeRpsChoice(lastRoundRaw.b_choice) ??
      normalizeRpsChoice(lastRoundRaw.b) ??
      bChoice;

    const lrMyChoice =
      (ctx.currentUserId ? normalizeRpsChoice(lastRoundMovesMap?.[ctx.currentUserId]) : null) ??
      (effectiveIsUserA === true ? lrAChoice : effectiveIsUserA === false ? lrBChoice : null);

    const lrPartnerChoice =
      (partnerId ? normalizeRpsChoice(lastRoundMovesMap?.[partnerId]) : null) ??
      (effectiveIsUserA === true ? lrBChoice : effectiveIsUserA === false ? lrAChoice : null);

    const lrRound =
      readNonNegativeInt(lastRoundRaw.round) ?? Math.max(1, (game.round_no || 2) - 1);
    const lrWinnerId =
      typeof lastRoundRaw.winner_id === 'string' && lastRoundRaw.winner_id.trim()
        ? lastRoundRaw.winner_id.trim()
        : null;
    const lrDraw = Boolean(lastRoundRaw.draw === true || (!lrWinnerId && lrMyChoice && lrMyChoice === lrPartnerChoice));

    lastRound = {
      round: lrRound,
      draw: lrDraw,
      winnerId: lrWinnerId,
      myChoice: lrMyChoice,
      partnerChoice: lrPartnerChoice,
    };
  }

  const isDraw = Boolean(res?.draw === true || lastRound?.draw === true);

  return {
    isDraw,
    myChoice,
    partnerChoice,
    aChoice,
    bChoice,
    myScore,
    partnerScore,
    scoreA,
    scoreB,
    targetWins,
    lastRound,
  };
}

export interface ShouldAutoCloseLoserSheetParams {
  isSheetOpen: boolean;
  focusedGame: Pick<ChatGameRecord, 'id' | 'status' | 'winner_id' | 'completed_at'> | null;
  currentUserId: string;
  latestPartnerMessageAt: number | null;
  alreadyAutoClosedGameId: string | null;
}

/**
 * Returns true when the loser has a completed game sheet open and a new partner
 * message (the winner's icebreaker question) arrives at or after `completed_at - 2000ms`.
 */
export function shouldAutoCloseLoserSheet({
  isSheetOpen,
  focusedGame,
  currentUserId,
  latestPartnerMessageAt,
  alreadyAutoClosedGameId,
}: ShouldAutoCloseLoserSheetParams): boolean {
  if (!isSheetOpen || !focusedGame || !currentUserId) return false;
  if (focusedGame.status !== 'completed') return false;
  if (!focusedGame.winner_id || focusedGame.winner_id === currentUserId) return false;
  if (!focusedGame.completed_at) return false;
  if (latestPartnerMessageAt === null || !Number.isFinite(latestPartnerMessageAt)) return false;
  if (alreadyAutoClosedGameId === focusedGame.id) return false;

  const completedAtMs = Date.parse(focusedGame.completed_at);
  if (!Number.isFinite(completedAtMs)) return false;

  return latestPartnerMessageAt >= completedAtMs - 2000;
}

export interface VibeQuestion {
  prompt: string;
  optionA: string;
  optionB: string;
}

function readOptionLabel(raw: unknown, fallback: string): string {
  if (typeof raw === 'string' && raw.trim()) return raw.trim();
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const candidate = obj.label ?? obj.text ?? obj.title;
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
  }
  return fallback;
}

export function parseVibeQuestions(config: Record<string, unknown> | null): VibeQuestion[] {
  const rawList = Array.isArray(config?.questions) ? config.questions : [];
  return rawList.slice(0, 3).map((item, idx) => {
    const obj = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
    const promptCandidate = obj.prompt ?? obj.question ?? obj.q ?? obj.title ?? obj.text;
    const prompt =
      typeof promptCandidate === 'string' && promptCandidate.trim()
        ? promptCandidate.trim()
        : `Soru ${idx + 1}`;
    const optionA = readOptionLabel(obj.a ?? obj.option_a ?? obj.optionA, 'Seçenek A');
    const optionB = readOptionLabel(obj.b ?? obj.option_b ?? obj.optionB, 'Seçenek B');
    return { prompt, optionA, optionB };
  });
}

export interface VibeBreakdownRow {
  prompt: string;
  matched: boolean;
  myLabel: string;
  partnerLabel: string;
}

export interface ParsedVibeResult {
  score: number;
  rows: VibeBreakdownRow[];
  starters: [string, string];
}

function normalizeVibeAnswer(raw: unknown): VibeAnswer | null {
  return raw === 'a' || raw === 'b' ? raw : null;
}

export function parseVibeResult(
  config: Record<string, unknown> | null,
  result: Record<string, unknown> | null,
  isUserA: boolean | null
): ParsedVibeResult {
  const questions = parseVibeQuestions(config);
  const res = result && typeof result === 'object' ? result : {};

  const aRaw = Array.isArray(res.a_answers)
    ? res.a_answers
    : Array.isArray(res.answers_a)
      ? res.answers_a
      : Array.isArray(res.a)
        ? res.a
        : [];
  const bRaw = Array.isArray(res.b_answers)
    ? res.b_answers
    : Array.isArray(res.answers_b)
      ? res.answers_b
      : Array.isArray(res.b)
        ? res.b
        : [];
  const breakdownRaw = Array.isArray(res.breakdown)
    ? res.breakdown
    : Array.isArray(res.details)
      ? res.details
      : [];

  const rows: VibeBreakdownRow[] = questions.map((q, idx) => {
    const bd =
      breakdownRaw[idx] && typeof breakdownRaw[idx] === 'object'
        ? (breakdownRaw[idx] as Record<string, unknown>)
        : null;

    const aAns = normalizeVibeAnswer(aRaw[idx] ?? bd?.a ?? bd?.a_answer);
    const bAns = normalizeVibeAnswer(bRaw[idx] ?? bd?.b ?? bd?.b_answer);

    const myAns = isUserA === true ? aAns : isUserA === false ? bAns : aAns;
    const partnerAns = isUserA === true ? bAns : isUserA === false ? aAns : bAns;

    const matched =
      typeof bd?.matched === 'boolean'
        ? bd.matched
        : typeof bd?.same === 'boolean'
          ? bd.same
          : Boolean(aAns && bAns && aAns === bAns);

    const labelFor = (ans: VibeAnswer | null) =>
      ans === 'a' ? q.optionA : ans === 'b' ? q.optionB : '—';

    return {
      prompt: q.prompt,
      matched,
      myLabel: labelFor(myAns),
      partnerLabel: labelFor(partnerAns),
    };
  });

  const rawScore = res.score ?? res.compatibility ?? res.percent;
  let score: number;
  if (typeof rawScore === 'number' && Number.isFinite(rawScore)) {
    score = Math.max(0, Math.min(100, Math.round(rawScore)));
  } else if (rows.length > 0) {
    const matchCount = rows.filter((r) => r.matched).length;
    score = Math.round((matchCount / rows.length) * 100);
  } else {
    score = 0;
  }

  const hasDiff = rows.some((r) => !r.matched);
  const firstStarter = hasDiff
    ? `Uyumumuz %${score} çıktı, farklı seçtiğimiz soruyu merak ettim 😄`
    : `Uyumumuz %${score} çıktı! Bu kadar aynı düşünmemiz tesadüf mü? 😄`;
  const secondStarter =
    score >= 67
      ? `%${score} uyum bence gayet iyi, kahvede devam edelim mi? ☕`
      : `%${score} uyum çıktı — zıt kutuplar birbirini çeker derler, sen ne dersin? ✨`;

  return {
    score,
    rows,
    starters: [firstStarter, secondStarter],
  };
}

export interface ParsedFirstImpressionConfig {
  subjectId: string | null;
  prompt: string;
  options: string[];
}

export function parseFirstImpressionConfig(
  config: Record<string, unknown> | null
): ParsedFirstImpressionConfig {
  const cfg = config && typeof config === 'object' ? config : {};
  const subjectId =
    typeof cfg.subject_id === 'string' && cfg.subject_id.trim() ? cfg.subject_id.trim() : null;
  const promptRaw = cfg.prompt ?? cfg.question ?? cfg.q;
  const prompt =
    typeof promptRaw === 'string' && promptRaw.trim()
      ? promptRaw.trim()
      : 'Hangisi seni daha iyi anlatır?';
  const rawOptions = Array.isArray(cfg.options) ? cfg.options : [];
  const options = rawOptions
    .slice(0, 3)
    .map((opt, idx) => readOptionLabel(opt, `Seçenek ${idx + 1}`));
  return { subjectId, prompt, options };
}

export interface ParsedFirstImpressionResult {
  realIndex: number | null;
  guessIndex: number | null;
  matched: boolean;
}

function parseOptionIndex(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw <= 2) {
    return raw;
  }
  if (typeof raw === 'string') {
    const n = Number.parseInt(raw.trim(), 10);
    if (Number.isInteger(n) && n >= 0 && n <= 2) return n;
  }
  if (raw && typeof raw === 'object' && 'choice' in raw) {
    return parseOptionIndex((raw as { choice?: unknown }).choice);
  }
  return null;
}

export function parseFirstImpressionResult(
  config: Record<string, unknown> | null,
  result: Record<string, unknown> | null,
  userAId: string | null,
  winnerId: string | null
): ParsedFirstImpressionResult {
  const cfg = parseFirstImpressionConfig(config);
  const res = result && typeof result === 'object' ? result : {};

  let realIndex =
    parseOptionIndex(res.subject_choice) ??
    parseOptionIndex(res.real_answer) ??
    parseOptionIndex(res.actual_choice) ??
    parseOptionIndex(res.actual) ??
    parseOptionIndex(res.answer) ??
    null;

  let guessIndex =
    parseOptionIndex(res.guesser_choice) ??
    parseOptionIndex(res.guess) ??
    parseOptionIndex(res.prediction) ??
    parseOptionIndex(res.partner_guess) ??
    null;

  const movesMap = readRecord(res.moves);
  if ((realIndex === null || guessIndex === null) && movesMap && cfg.subjectId) {
    if (realIndex === null) {
      realIndex = parseOptionIndex(movesMap[cfg.subjectId]);
    }
    if (guessIndex === null) {
      const otherKey = Object.keys(movesMap).find((k) => k && k !== cfg.subjectId);
      if (otherKey) {
        guessIndex = parseOptionIndex(movesMap[otherKey]);
      }
    }
  }

  if (realIndex === null || guessIndex === null) {
    const aIdx = parseOptionIndex(res.move_a ?? res.a_choice ?? res.a);
    const bIdx = parseOptionIndex(res.move_b ?? res.b_choice ?? res.b);
    const effectiveUserA =
      (typeof res.user_a === 'string' && res.user_a.trim() ? res.user_a.trim() : null) ??
      (typeof config?.user_a === 'string' && config.user_a.trim() ? config.user_a.trim() : null) ??
      userAId;
    if (cfg.subjectId && effectiveUserA) {
      const subjectIsA = cfg.subjectId === effectiveUserA;
      if (realIndex === null) realIndex = subjectIsA ? aIdx : bIdx;
      if (guessIndex === null) guessIndex = subjectIsA ? bIdx : aIdx;
    }
  }

  const matched =
    typeof res.correct === 'boolean'
      ? res.correct
      : typeof res.matched === 'boolean'
        ? res.matched
        : realIndex !== null && guessIndex !== null
          ? realIndex === guessIndex
          : Boolean(winnerId);

  return { realIndex, guessIndex, matched };
}
