/**
 * Pure state, payload parsing, anti-cheat submission tracking, and icebreaker
 * reward helpers for the 2-player "Buz Kırıcı Oyunlar" chat mini-games.
 */

export type ChatGameType = 'rps' | 'vibe_match' | 'first_impression';
export type ChatGameStatus = 'waiting' | 'completed' | 'cancelled';
export type RpsChoice = 'rock' | 'paper' | 'scissors';
export type VibeAnswer = 'a' | 'b';
export type FirstImpressionChoice = '0' | '1' | '2';

export type ChatGameMovePayload =
  | { choice: RpsChoice }
  | { answers: [VibeAnswer, VibeAnswer, VibeAnswer] }
  | { choice: FirstImpressionChoice };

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
    subtitle: '10 sn · Kazanan yenilene soru sorar',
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

/**
 * Upserts a Realtime or RPC `chat_games` row into local state:
 * - Drops cancelled rows from active display
 * - Keeps latest non-cancelled rows ordered by `created_at desc` (max 5)
 */
export function upsertChatGameInList(
  prevGames: readonly ChatGameRecord[],
  incoming: ChatGameRecord,
  limit = 5
): ChatGameRecord[] {
  const withoutId = prevGames.filter((g) => g.id !== incoming.id);
  if (incoming.status === 'cancelled') {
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

export function findActiveWaitingGame(
  games: readonly ChatGameRecord[]
): ChatGameRecord | null {
  return games.find((g) => g.status === 'waiting') ?? null;
}

export interface ParsedRpsReveal {
  isDraw: boolean;
  myChoice: RpsChoice | null;
  partnerChoice: RpsChoice | null;
  aChoice: RpsChoice | null;
  bChoice: RpsChoice | null;
}

function normalizeRpsChoice(raw: unknown): RpsChoice | null {
  if (raw === 'rock' || raw === 'paper' || raw === 'scissors') return raw;
  if (raw && typeof raw === 'object' && 'choice' in raw) {
    return normalizeRpsChoice((raw as { choice?: unknown }).choice);
  }
  return null;
}

export function parseRpsResult(
  game: Pick<ChatGameRecord, 'status' | 'result'>,
  isUserA: boolean | null
): ParsedRpsReveal {
  const res = game.result && typeof game.result === 'object' ? game.result : null;
  const lastRound =
    res && res.last_round && typeof res.last_round === 'object'
      ? (res.last_round as Record<string, unknown>)
      : null;

  const aChoice =
    normalizeRpsChoice(res?.a_choice) ??
    normalizeRpsChoice(res?.move_a) ??
    normalizeRpsChoice(res?.a) ??
    normalizeRpsChoice(res?.user_a_choice) ??
    normalizeRpsChoice(lastRound?.a_choice) ??
    normalizeRpsChoice(lastRound?.a) ??
    null;

  const bChoice =
    normalizeRpsChoice(res?.b_choice) ??
    normalizeRpsChoice(res?.move_b) ??
    normalizeRpsChoice(res?.b) ??
    normalizeRpsChoice(res?.user_b_choice) ??
    normalizeRpsChoice(lastRound?.b_choice) ??
    normalizeRpsChoice(lastRound?.b) ??
    null;

  const isDraw = Boolean(res?.draw === true);
  const myChoice = isUserA === true ? aChoice : isUserA === false ? bChoice : null;
  const partnerChoice = isUserA === true ? bChoice : isUserA === false ? aChoice : null;

  return { isDraw, myChoice, partnerChoice, aChoice, bChoice };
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
  const subjectId = typeof cfg.subject_id === 'string' && cfg.subject_id.trim()
    ? cfg.subject_id.trim()
    : null;
  const promptRaw = cfg.prompt ?? cfg.question ?? cfg.q;
  const prompt =
    typeof promptRaw === 'string' && promptRaw.trim()
      ? promptRaw.trim()
      : 'Hangisi seni daha iyi anlatır?';
  const rawOptions = Array.isArray(cfg.options) ? cfg.options : [];
  const options = rawOptions.slice(0, 3).map((opt, idx) =>
    readOptionLabel(opt, `Seçenek ${idx + 1}`)
  );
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

  if (realIndex === null || guessIndex === null) {
    const aIdx = parseOptionIndex(res.a_choice ?? res.move_a ?? res.a);
    const bIdx = parseOptionIndex(res.b_choice ?? res.move_b ?? res.b);
    if (cfg.subjectId && userAId) {
      const subjectIsA = cfg.subjectId === userAId;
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
