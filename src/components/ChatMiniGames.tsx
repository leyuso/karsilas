import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  Gamepad2,
  Loader2,
  MessageSquarePlus,
  Send,
  Sparkles,
  Trophy,
  X,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import {
  CHAT_GAME_CATALOG,
  RPS_OPTIONS,
  WINNER_ICEBREAKER_QUESTIONS,
  findActiveWaitingGame,
  formatRpsChoiceLabel,
  getGameCatalogItem,
  getNextWaitingGameExpiryDelayMs,
  getRpsOptionMeta,
  isValidChatGameMovePayload,
  isWaitingGameExpired,
  parseFirstImpressionConfig,
  parseFirstImpressionResult,
  parseRpsResult,
  parseVibeQuestions,
  parseVibeResult,
  reconcileFetchedChatGames,
  resolveEffectiveUserAId,
  resolveGameSubmissionState,
  resolveIsUserA,
  shouldAutoCloseLoserSheet,
  upsertChatGameInList,
  type ChatGameMovePayload,
  type ChatGameRecord,
  type ChatGameType,
  type FirstImpressionChoice,
  type RpsChoice,
  type VibeAnswer,
} from '../utils/chatMiniGamesLogic';
import {
  CHAT_GAME_SELECT_COLUMNS,
  RATE_LIMIT_COOLDOWN_MESSAGE,
  SAFE_QUERY_LIMITS,
  isRateLimitError,
} from '../utils/clientSecurityGuards';
import { getServerNowMs } from '../utils/serverClock';
import { withTimeout } from '../utils/startupPerformance';

const CHAT_GAME_RPC_TIMEOUT_MS = 10_000;

export interface UseChatMiniGamesParams {
  matchId: string | null;
  currentUserId: string;
  isChatLocked: boolean;
  initialUserAId?: string | null;
  fallbackIsUserA?: boolean | null;
  realtimeReconnectKey?: number;
}

export interface ChatMiniGamesController {
  games: ChatGameRecord[];
  activeWaitingGame: ChatGameRecord | null;
  focusedGame: ChatGameRecord | null;
  isUserA: boolean | null;
  userAId: string | null;
  hasUnansweredWaitingGame: boolean;
  isSheetOpen: boolean;
  submitting: boolean;
  cancelling: boolean;
  errorMsg: string | null;
  openLauncherOrActiveGame: () => void;
  openSpecificGame: (gameId: string) => void;
  showLauncher: () => void;
  closeSheet: () => void;
  startGame: (gameType: ChatGameType) => Promise<void>;
  submitMove: (gameId: string, move: ChatGameMovePayload) => Promise<void>;
  cancelGame: (gameId: string) => Promise<void>;
}

/**
 * Manages `public.chat_games` initial load, `matches.user_a` resolution,
 * Supabase Realtime subscription (with guaranteed cleanup + reconnect backfill),
 * `expires_at` expiry cleanup, and timeout-guarded RPC actions.
 */
export function useChatMiniGames({
  matchId,
  currentUserId,
  isChatLocked,
  initialUserAId = null,
  fallbackIsUserA = null,
  realtimeReconnectKey = 0,
}: UseChatMiniGamesParams): ChatMiniGamesController {
  const [games, setGames] = useState<ChatGameRecord[]>([]);
  const [userAId, setUserAId] = useState<string | null>(initialUserAId);
  const [isSheetOpen, setIsSheetOpen] = useState(false);
  const [focusedGameId, setFocusedGameId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [expiryTick, setExpiryTick] = useState(0);
  const activeMatchIdRef = useRef<string | null>(matchId);
  const initialUserAIdRef = useRef<string | null>(initialUserAId);
  const focusedGameIdRef = useRef<string | null>(null);
  const gamesRef = useRef<ChatGameRecord[]>(games);
  const gameSubmitInFlightRef = useRef<boolean>(false);
  const gameCancelInFlightRef = useRef<boolean>(false);
  activeMatchIdRef.current = matchId;
  initialUserAIdRef.current = initialUserAId;
  focusedGameIdRef.current = focusedGameId;
  gamesRef.current = games;

  // Reset per-match UI state only when switching matches or signed-in user
  useEffect(() => {
    setGames([]);
    setUserAId(initialUserAIdRef.current ?? null);
    setFocusedGameId(null);
    setIsSheetOpen(false);
    setErrorMsg(null);
  }, [matchId, currentUserId]);

  useEffect(() => {
    if (initialUserAId) {
      setUserAId((prev) => (prev === initialUserAId ? prev : initialUserAId));
    }
  }, [initialUserAId]);

  useEffect(() => {
    if (!matchId || !currentUserId || isChatLocked) return;

    let cancelled = false;
    let fetchInFlight = false;
    let needsBackfillOnSubscribe = false;

    const fetchLatestGames = async () => {
      if (cancelled || fetchInFlight) return;
      fetchInFlight = true;
      try {
        const { data } = await withTimeout(
          Promise.resolve(
            supabase
              .from('chat_games')
              .select(CHAT_GAME_SELECT_COLUMNS)
              .eq('match_id', matchId)
              .neq('status', 'cancelled')
              .order('created_at', { ascending: false })
              .limit(SAFE_QUERY_LIMITS.chatGames)
          ),
          CHAT_GAME_RPC_TIMEOUT_MS,
          'chat_games_fetch'
        );
        if (cancelled || !Array.isArray(data)) return;
        const fetched = data as unknown as ChatGameRecord[];
        setGames((prev) => reconcileFetchedChatGames(prev, fetched, SAFE_QUERY_LIMITS.chatGames));
      } catch {
        // Keep existing local game state if network fetch times out or fails
      } finally {
        fetchInFlight = false;
      }
    };

    // 1. Reuse activeMatch.userAId when available; only query matches.user_a as a fallback
    if (initialUserAIdRef.current) {
      setUserAId(initialUserAIdRef.current);
    } else {
      void withTimeout(
        Promise.resolve(
          supabase
            .from('matches')
            .select('user_a')
            .eq('id', matchId)
            .or(`user_a.eq.${currentUserId},user_b.eq.${currentUserId}`)
            .maybeSingle()
        ),
        CHAT_GAME_RPC_TIMEOUT_MS,
        'chat_games_match_user_a'
      )
        .then(({ data }) => {
          if (cancelled) return;
          const row = data as { user_a?: string | null } | null;
          if (row?.user_a) {
            setUserAId(String(row.user_a));
          }
        })
        .catch(() => {});
    }

    // 2. Fetch latest non-cancelled games for this match (limit 5, newest first)
    void fetchLatestGames();

    // 3. Realtime subscription on `public.chat_games` filtered by `match_id`
    const channel = supabase
      .channel(`chat-games-${matchId}-${realtimeReconnectKey}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'chat_games',
          filter: `match_id=eq.${matchId}`,
        },
        (payload) => {
          if (cancelled) return;

          if (payload.eventType === 'DELETE') {
            const oldRow = payload.old as { id?: string } | undefined;
            if (!oldRow?.id) return;
            setGames((prev) => prev.filter((g) => g.id !== oldRow.id));
            if (focusedGameIdRef.current === oldRow.id) {
              setFocusedGameId(null);
            }
            return;
          }

          const incoming = payload.new as ChatGameRecord | undefined;
          if (!incoming?.id) return;

          setGames((prev) => upsertChatGameInList(prev, incoming, SAFE_QUERY_LIMITS.chatGames));

          if (
            (incoming.status === 'cancelled' || incoming.status === 'expired') &&
            focusedGameIdRef.current === incoming.id
          ) {
            setFocusedGameId(null);
          }
        }
      )
      .subscribe((status) => {
        if (cancelled) return;
        if (status === 'SUBSCRIBED') {
          if (needsBackfillOnSubscribe) {
            needsBackfillOnSubscribe = false;
            void fetchLatestGames();
          }
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          needsBackfillOnSubscribe = true;
        }
      });

    const handleVisibilityChange = () => {
      if (cancelled) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void fetchLatestGames();
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    return () => {
      cancelled = true;
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      void supabase.removeChannel(channel);
    };
  }, [matchId, currentUserId, isChatLocked, realtimeReconnectKey]);

  // Lightweight expiry timer so expired waiting games disappear cleanly without waiting for a failed RPC
  useEffect(() => {
    const nowMs = getServerNowMs();
    const hasAlreadyExpiredWaiting = games.some((g) => isWaitingGameExpired(g, nowMs));
    if (hasAlreadyExpiredWaiting) {
      setGames((prev) => {
        const currentNow = getServerNowMs();
        const filtered = prev.filter((g) => !isWaitingGameExpired(g, currentNow));
        return filtered.length === prev.length ? prev : filtered;
      });
      const currentFocused = focusedGameIdRef.current;
      if (
        currentFocused &&
        games.some((g) => g.id === currentFocused && isWaitingGameExpired(g, nowMs))
      ) {
        setFocusedGameId(null);
      }
      return;
    }

    const nextDelayMs = getNextWaitingGameExpiryDelayMs(games, nowMs);
    if (nextDelayMs === null) return;

    const timer = setTimeout(() => {
      setExpiryTick((prev) => prev + 1);
      setGames((prev) => {
        const currentNow = getServerNowMs();
        const filtered = prev.filter((g) => !isWaitingGameExpired(g, currentNow));
        return filtered.length === prev.length ? prev : filtered;
      });
    }, Math.min(nextDelayMs + 60, 60_000));

    return () => {
      clearTimeout(timer);
    };
  }, [games, expiryTick]);

  useEffect(() => {
    if (isChatLocked && isSheetOpen) {
      setIsSheetOpen(false);
    }
  }, [isChatLocked, isSheetOpen]);

  const activeWaitingGame = useMemo(() => {
    void expiryTick;
    return findActiveWaitingGame(games, getServerNowMs());
  }, [games, expiryTick]);

  const focusedGame = useMemo(() => {
    void expiryTick;
    if (focusedGameId) {
      const found = games.find((g) => g.id === focusedGameId);
      if (found && !isWaitingGameExpired(found, getServerNowMs())) return found;
    }
    return activeWaitingGame;
  }, [games, focusedGameId, activeWaitingGame, expiryTick]);

  const isUserA = useMemo(() => {
    const referenceGame = focusedGame ?? activeWaitingGame ?? games[0] ?? null;
    return resolveIsUserA(referenceGame, currentUserId, userAId, fallbackIsUserA);
  }, [focusedGame, activeWaitingGame, games, currentUserId, userAId, fallbackIsUserA]);

  const hasUnansweredWaitingGame = useMemo(() => {
    if (!activeWaitingGame || isChatLocked) return false;
    const waitingIsUserA = resolveIsUserA(
      activeWaitingGame,
      currentUserId,
      userAId,
      fallbackIsUserA
    );
    return resolveGameSubmissionState(activeWaitingGame, waitingIsUserA).needsMyAction;
  }, [activeWaitingGame, currentUserId, userAId, fallbackIsUserA, isChatLocked]);

  const openLauncherOrActiveGame = useCallback(() => {
    if (isChatLocked) return;
    setErrorMsg(null);
    if (activeWaitingGame) {
      setFocusedGameId(activeWaitingGame.id);
    } else {
      setFocusedGameId(null);
    }
    setIsSheetOpen(true);
  }, [activeWaitingGame, isChatLocked]);

  const openSpecificGame = useCallback(
    (gameId: string) => {
      if (isChatLocked) return;
      setErrorMsg(null);
      setFocusedGameId(gameId);
      setIsSheetOpen(true);
    },
    [isChatLocked]
  );

  const showLauncher = useCallback(() => {
    setErrorMsg(null);
    setFocusedGameId(null);
  }, []);

  const closeSheet = useCallback(() => {
    setErrorMsg(null);
    setIsSheetOpen(false);
  }, []);

  const startGame = useCallback(
    async (gameType: ChatGameType) => {
      const callMatchId = matchId;
      if (!callMatchId || isChatLocked || submitting || gameSubmitInFlightRef.current) return;
      gameSubmitInFlightRef.current = true;
      setSubmitting(true);
      setErrorMsg(null);
      try {
        const { data, error } = await withTimeout(
          Promise.resolve(
            supabase.rpc('start_chat_game', {
              p_match_id: callMatchId,
              p_game_type: gameType,
            })
          ),
          CHAT_GAME_RPC_TIMEOUT_MS,
          'start_chat_game'
        );

        if (activeMatchIdRef.current !== callMatchId) return;

        const payload = (Array.isArray(data) ? data[0] : data) as
          | {
              ok?: boolean;
              already_active?: boolean;
              game?: ChatGameRecord | null;
              message?: string;
              error?: string;
            }
          | null
          | undefined;

        if (error || payload?.ok !== true || !payload?.game) {
          if (isRateLimitError(error) || isRateLimitError(payload)) {
            setErrorMsg(RATE_LIMIT_COOLDOWN_MESSAGE);
            return;
          }
          setErrorMsg(
            payload?.message ||
              payload?.error ||
              error?.message ||
              'Oyun şu an başlatılamadı. Lütfen tekrar dene.'
          );
          return;
        }

        const startedGame = payload.game;
        setGames((prev) => upsertChatGameInList(prev, startedGame, SAFE_QUERY_LIMITS.chatGames));
        setFocusedGameId(startedGame.id);
        setIsSheetOpen(true);
      } catch (err) {
        if (activeMatchIdRef.current !== callMatchId) return;
        setErrorMsg(
          isRateLimitError(err)
            ? RATE_LIMIT_COOLDOWN_MESSAGE
            : 'Bağlantı hatası oluştu. Lütfen tekrar dene.'
        );
      } finally {
        gameSubmitInFlightRef.current = false;
        setSubmitting(false);
      }
    },
    [matchId, isChatLocked, submitting]
  );

  const submitMove = useCallback(
    async (gameId: string, move: ChatGameMovePayload) => {
      const callMatchId = matchId;
      if (!callMatchId || !gameId || isChatLocked || submitting || gameSubmitInFlightRef.current) return;
      const targetGame = gamesRef.current.find((g) => g.id === gameId);
      if (!isValidChatGameMovePayload(move, targetGame?.game_type)) {
        setErrorMsg('Geçersiz oyun hamlesi.');
        return;
      }
      gameSubmitInFlightRef.current = true;
      setSubmitting(true);
      setErrorMsg(null);
      try {
        const { data, error } = await withTimeout(
          Promise.resolve(
            supabase.rpc('submit_chat_game_move', {
              p_game_id: gameId,
              p_move: move,
            })
          ),
          CHAT_GAME_RPC_TIMEOUT_MS,
          'submit_chat_game_move'
        );

        if (activeMatchIdRef.current !== callMatchId) return;

        const payload = (Array.isArray(data) ? data[0] : data) as
          | {
              ok?: boolean;
              expired?: boolean;
              revealed?: boolean;
              draw?: boolean;
              game?: ChatGameRecord | null;
              message?: string;
              error?: string;
            }
          | null
          | undefined;

        if (!error && payload?.ok === false && payload.expired === true) {
          if (payload.game) {
            setGames((prev) =>
              upsertChatGameInList(prev, payload.game!, SAFE_QUERY_LIMITS.chatGames)
            );
          } else {
            setGames((prev) => prev.filter((g) => g.id !== gameId));
          }
          if (focusedGameIdRef.current === (payload.game?.id ?? gameId)) {
            setFocusedGameId(null);
          }
          setErrorMsg(
            payload.message ||
              payload.error ||
              'Oyun süresi dolduğu için iptal edildi.'
          );
          return;
        }

        if (error || payload?.ok !== true) {
          if (payload?.game) {
            setGames((prev) =>
              upsertChatGameInList(prev, payload.game!, SAFE_QUERY_LIMITS.chatGames)
            );
            if (
              (payload.game.status === 'cancelled' || payload.game.status === 'expired') &&
              focusedGameIdRef.current === payload.game.id
            ) {
              setFocusedGameId(null);
            }
          }
          if (isRateLimitError(error) || isRateLimitError(payload)) {
            setErrorMsg(RATE_LIMIT_COOLDOWN_MESSAGE);
            return;
          }
          setErrorMsg(
            payload?.message ||
              payload?.error ||
              error?.message ||
              'Seçimin gönderilemedi. Lütfen tekrar dene.'
          );
          return;
        }

        if (payload?.game) {
          setGames((prev) => upsertChatGameInList(prev, payload.game!, SAFE_QUERY_LIMITS.chatGames));
          setFocusedGameId(payload.game.id);
        }
      } catch (err) {
        if (activeMatchIdRef.current !== callMatchId) return;
        setErrorMsg(
          isRateLimitError(err)
            ? RATE_LIMIT_COOLDOWN_MESSAGE
            : 'Seçimin gönderilemedi. Bağlantını kontrol et.'
        );
      } finally {
        gameSubmitInFlightRef.current = false;
        setSubmitting(false);
      }
    },
    [matchId, isChatLocked, submitting]
  );

  const cancelGame = useCallback(
    async (gameId: string) => {
      const callMatchId = matchId;
      if (!callMatchId || isChatLocked) return;
      if (!gameId || cancelling || gameCancelInFlightRef.current) return;
      gameCancelInFlightRef.current = true;
      setCancelling(true);
      setErrorMsg(null);
      try {
        const { error } = await withTimeout(
          Promise.resolve(
            supabase.rpc('cancel_chat_game', {
              p_game_id: gameId,
            })
          ),
          CHAT_GAME_RPC_TIMEOUT_MS,
          'cancel_chat_game'
        );
        if (activeMatchIdRef.current !== callMatchId) return;
        if (error) {
          setErrorMsg(
            isRateLimitError(error)
              ? RATE_LIMIT_COOLDOWN_MESSAGE
              : error.message || 'Oyun iptal edilemedi.'
          );
          return;
        }
        setGames((prev) => prev.filter((g) => g.id !== gameId));
        if (focusedGameIdRef.current === gameId) {
          setFocusedGameId(null);
          setIsSheetOpen(false);
        }
      } catch (err) {
        if (activeMatchIdRef.current !== callMatchId) return;
        setErrorMsg(
          isRateLimitError(err) ? RATE_LIMIT_COOLDOWN_MESSAGE : 'Oyun iptal edilemedi.'
        );
      } finally {
        gameCancelInFlightRef.current = false;
        setCancelling(false);
      }
    },
    [matchId, cancelling, isChatLocked]
  );

  return {
    games,
    activeWaitingGame,
    focusedGame,
    isUserA,
    userAId,
    hasUnansweredWaitingGame,
    isSheetOpen,
    submitting,
    cancelling,
    errorMsg,
    openLauncherOrActiveGame,
    openSpecificGame,
    showLauncher,
    closeSheet,
    startGame,
    submitMove,
    cancelGame,
  };
}

interface ChatMiniGamesHeaderButtonProps {
  hasUnansweredWaitingGame: boolean;
  hasActiveGame: boolean;
  onClick: () => void;
}

export const ChatMiniGamesHeaderButton = memo(function ChatMiniGamesHeaderButton({
  hasUnansweredWaitingGame,
  hasActiveGame,
  onClick,
}: ChatMiniGamesHeaderButtonProps) {
  return (
    <button
      type="button"
      data-testid="active-chat-games-btn"
      onClick={onClick}
      aria-label={
        hasUnansweredWaitingGame
          ? 'Buz Kırıcı Oyunlar — sıran geldi'
          : 'Buz Kırıcı Oyunlar'
      }
      title="Buz Kırıcı Oyunlar"
      className={`relative w-9 h-9 rounded-full border flex items-center justify-center transition-colors cursor-pointer shrink-0 select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent] focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 ${
        hasActiveGame
          ? 'bg-cyan-50/95 hover:bg-cyan-100/90 border-cyan-300/90 text-cyan-700 dark:bg-[#00E5FF]/14 dark:hover:bg-[#00E5FF]/22 dark:border-[#00E5FF]/45 dark:text-[#00E5FF]'
          : 'bg-slate-100/90 hover:bg-slate-200/90 border-slate-200 text-slate-600 hover:text-slate-900 dark:bg-white/[0.06] dark:border-white/10 dark:hover:border-[#00E5FF]/45 dark:text-[#CBD5E1] dark:hover:text-white'
      }`}
    >
      <Gamepad2 className="w-4 h-4 pointer-events-none" strokeWidth={2.1} aria-hidden="true" />
      {hasUnansweredWaitingGame && (
        <span
          data-testid="active-chat-games-dot"
          aria-hidden="true"
          className="absolute top-0.5 right-0.5 w-2.5 h-2.5 rounded-full bg-[#00E5FF] ring-2 ring-white dark:ring-[#0D1121] animate-pulse"
        />
      )}
    </button>
  );
});

interface ChatMiniGamePinnedBannerProps {
  game: ChatGameRecord;
  currentUserId: string;
  partnerId: string | null;
  matchUserAId: string | null;
  isUserA: boolean | null;
  cancelling: boolean;
  onOpen: () => void;
  onCancel: () => void;
}

export const ChatMiniGamePinnedBanner = memo(function ChatMiniGamePinnedBanner({
  game,
  currentUserId,
  partnerId,
  matchUserAId,
  isUserA,
  cancelling,
  onOpen,
  onCancel,
}: ChatMiniGamePinnedBannerProps) {
  const catalog = getGameCatalogItem(game.game_type);
  const effectiveIsUserA = resolveIsUserA(game, currentUserId, matchUserAId, isUserA);
  const { mySubmitted, partnerSubmitted } = resolveGameSubmissionState(game, effectiveIsUserA);
  const rpsInfo =
    game.game_type === 'rps'
      ? parseRpsResult(game, {
          currentUserId,
          partnerId,
          isUserA: effectiveIsUserA,
          matchUserAId,
        })
      : null;

  const rpsScorePrefix =
    rpsInfo && (rpsInfo.myScore > 0 || rpsInfo.partnerScore > 0 || game.round_no > 1)
      ? `Skor ${rpsInfo.myScore}-${rpsInfo.partnerScore} · Tur ${game.round_no} · `
      : '';

  const statusLine = mySubmitted
    ? `${rpsScorePrefix}Seçimin kilitlendi · Karşı taraf bekleniyor`
    : rpsInfo?.lastRound?.draw
      ? `${rpsScorePrefix}Berabere! Tekrar seçin`
      : partnerSubmitted
        ? `${rpsScorePrefix}Karşı taraf seçimini yaptı · Sıra sende!`
        : rpsScorePrefix
          ? `${rpsScorePrefix}Hamleni seç!`
          : 'Aktif oyun daveti · Hemen katıl!';

  return (
    <div
      role="status"
      data-testid="chat-minigame-pinned-banner"
      className="mt-2 rounded-2xl bg-white/95 dark:bg-[#121829]/95 backdrop-blur-md border border-cyan-300/80 dark:border-[#00E5FF]/35 px-3 py-2 flex items-center justify-between gap-2 animate-toast-enter"
    >
      <button
        type="button"
        onClick={onOpen}
        className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer select-none"
      >
        <span
          aria-hidden="true"
          className="w-8 h-8 rounded-xl bg-cyan-50 dark:bg-[#00E5FF]/14 border border-cyan-200/80 dark:border-[#00E5FF]/30 flex items-center justify-center text-base shrink-0"
        >
          {catalog.emoji}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[12px] font-bold text-slate-900 dark:text-[#F8FAFC] truncate leading-tight">
            {catalog.title}
          </p>
          <p className="text-[11px] font-medium text-cyan-700 dark:text-sky-300 truncate leading-snug mt-0.5">
            {statusLine}
          </p>
        </div>
      </button>

      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          data-testid="chat-minigame-banner-open-btn"
          onClick={onOpen}
          className="min-h-[30px] px-2.5 rounded-xl border-0 bg-neon-gradient bg-no-repeat bg-origin-border bg-clip-border overflow-hidden text-white text-[11px] font-bold whitespace-nowrap cursor-pointer"
        >
          {mySubmitted ? 'Gör' : 'Oyna'}
        </button>
        <button
          type="button"
          data-testid="chat-minigame-banner-cancel-btn"
          disabled={cancelling}
          onClick={onCancel}
          className="min-h-[30px] px-2 rounded-xl bg-slate-100 hover:bg-slate-200/80 dark:bg-white/[0.06] dark:hover:bg-white/12 text-[11px] font-semibold text-slate-500 dark:text-[#94A3B8] cursor-pointer disabled:opacity-50"
        >
          İptal
        </button>
      </div>
    </div>
  );
});

interface ChatMiniGamesSheetProps {
  controller: ChatMiniGamesController;
  currentUserId: string;
  partnerId: string | null;
  partnerDisplayName: string;
  latestPartnerMessageAt: number | null;
  onPartnerQuestionArrived?: (toastMessage: string) => void;
  onSendIcebreakerMessage: (text: string) => Promise<void>;
  onWriteCustomQuestion: () => void;
}

export const ChatMiniGamesSheet = memo(function ChatMiniGamesSheet({
  controller,
  currentUserId,
  partnerId,
  partnerDisplayName,
  latestPartnerMessageAt,
  onPartnerQuestionArrived,
  onSendIcebreakerMessage,
  onWriteCustomQuestion,
}: ChatMiniGamesSheetProps) {
  const {
    isSheetOpen,
    focusedGame,
    isUserA,
    userAId,
    submitting,
    cancelling,
    errorMsg,
    closeSheet,
    showLauncher,
    startGame,
    submitMove,
    cancelGame,
  } = controller;

  // Local multi-step selection for 3 Soruda Uyum Testi & optimistic RPS round tap state
  const [vibeStep, setVibeStep] = useState(0);
  const [vibeAnswers, setVibeAnswers] = useState<VibeAnswer[]>([]);
  const [localRpsChoice, setLocalRpsChoice] = useState<RpsChoice | null>(null);
  const [sendingQuestion, setSendingQuestion] = useState<string | null>(null);
  const autoClosedGameIdRef = useRef<string | null>(null);

  // Reset local selection state whenever the focused game or round_no changes
  useEffect(() => {
    setVibeStep(0);
    setVibeAnswers([]);
    setLocalRpsChoice(null);
    setSendingQuestion(null);
  }, [focusedGame?.id, focusedGame?.round_no]);

  // Auto-close the loser's completed game sheet as soon as the winner's question arrives in chat
  useEffect(() => {
    if (
      shouldAutoCloseLoserSheet({
        isSheetOpen,
        focusedGame,
        currentUserId,
        latestPartnerMessageAt,
        alreadyAutoClosedGameId: autoClosedGameIdRef.current,
      })
    ) {
      autoClosedGameIdRef.current = focusedGame!.id;
      closeSheet();
      onPartnerQuestionArrived?.(`${partnerDisplayName} sorusunu sordu! 💬`);
    }
  }, [
    isSheetOpen,
    focusedGame,
    currentUserId,
    latestPartnerMessageAt,
    closeSheet,
    onPartnerQuestionArrived,
    partnerDisplayName,
  ]);

  if (!isSheetOpen) return null;

  const handleSendRewardText = async (text: string) => {
    if (sendingQuestion) return;
    setSendingQuestion(text);
    try {
      await onSendIcebreakerMessage(text);
      closeSheet();
    } finally {
      setSendingQuestion(null);
    }
  };

  const handleCustomQuestion = () => {
    closeSheet();
    onWriteCustomQuestion();
  };

  const renderWinnerRewardBlock = (headline: string) => (
    <div
      data-testid="chat-minigame-winner-reward"
      className="rounded-2xl bg-cyan-50/90 dark:bg-[#0F2438]/80 border border-cyan-200 dark:border-[#00E5FF]/35 p-3 space-y-2.5"
    >
      <div className="flex items-center gap-2">
        <Trophy className="w-4 h-4 text-amber-500 dark:text-amber-400 shrink-0" strokeWidth={2.2} />
        <p className="text-xs font-bold text-slate-900 dark:text-[#F8FAFC]">{headline}</p>
      </div>
      <div className="space-y-1.5">
        {WINNER_ICEBREAKER_QUESTIONS.map((question) => {
          const isSendingThis = sendingQuestion === question;
          return (
            <button
              key={question}
              type="button"
              disabled={Boolean(sendingQuestion)}
              onClick={() => void handleSendRewardText(question)}
              className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-white hover:bg-cyan-50 dark:bg-[#11172B] dark:hover:bg-[#17203A] border border-slate-200/90 dark:border-white/10 hover:border-cyan-400/70 dark:hover:border-[#00E5FF]/45 flex items-center justify-between gap-2 text-left text-[11.5px] font-medium text-slate-800 dark:text-[#E2E8F0] transition-colors cursor-pointer disabled:opacity-60"
            >
              <span className="leading-snug">{question}</span>
              {isSendingThis ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-600 dark:text-[#00E5FF] shrink-0" />
              ) : (
                <Send
                  className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF] shrink-0"
                  strokeWidth={2.2}
                />
              )}
            </button>
          );
        })}
      </div>
      <button
        type="button"
        data-testid="chat-minigame-custom-question-btn"
        onClick={handleCustomQuestion}
        className="w-full min-h-[38px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200/80 dark:bg-white/[0.07] dark:hover:bg-white/12 border border-slate-200 dark:border-white/10 flex items-center justify-center gap-1.5 text-[11.5px] font-bold text-slate-700 dark:text-[#F8FAFC] transition-colors cursor-pointer"
      >
        <MessageSquarePlus className="w-3.5 h-3.5 shrink-0" strokeWidth={2.2} />
        <span>Kendi sorumu yazayım</span>
      </button>
    </div>
  );

  const renderOutcomeBanner = (iWon: boolean, scoreText?: string) => (
    <div
      data-testid={iWon ? 'chat-minigame-win-banner' : 'chat-minigame-loss-banner'}
      className={`rounded-2xl border px-3.5 py-3 flex items-center justify-between gap-2.5 ${
        iWon
          ? 'bg-emerald-50/95 dark:bg-emerald-500/15 border-emerald-300 dark:border-emerald-400/45'
          : 'bg-rose-50/95 dark:bg-rose-500/15 border-rose-300 dark:border-rose-400/45'
      }`}
    >
      <p
        className={`text-[15px] font-extrabold tracking-tight ${
          iWon ? 'text-emerald-800 dark:text-emerald-200' : 'text-rose-800 dark:text-rose-200'
        }`}
      >
        {iWon ? '🏆 Kazandın!' : '😅 Kaybettin!'}
      </p>
      {scoreText && (
        <span
          className={`px-2.5 py-1 rounded-full text-xs font-extrabold tabular-nums shrink-0 ${
            iWon
              ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-200 border border-emerald-400/35'
              : 'bg-rose-500/15 text-rose-800 dark:text-rose-200 border border-rose-400/35'
          }`}
        >
          {scoreText}
        </span>
      )}
    </div>
  );

  const renderRpsBody = (game: ChatGameRecord) => {
    const effectiveIsUserA = resolveIsUserA(game, currentUserId, userAId, isUserA);
    const { mySubmitted, partnerSubmitted } = resolveGameSubmissionState(game, effectiveIsUserA);
    const parsed = parseRpsResult(game, {
      currentUserId,
      partnerId,
      isUserA: effectiveIsUserA,
      matchUserAId: userAId,
    });
    const myMeta = getRpsOptionMeta(parsed.myChoice);
    const partnerMeta = getRpsOptionMeta(parsed.partnerChoice);

    if (game.status === 'completed') {
      const iWon = Boolean(game.winner_id && game.winner_id === currentUserId);
      const finalScoreText = `${parsed.myScore} - ${parsed.partnerScore}`;

      return (
        <div className="space-y-3.5">
          {renderOutcomeBanner(iWon, finalScoreText)}

          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-2xl bg-slate-50 dark:bg-white/[0.05] border border-slate-200/80 dark:border-white/10 p-3 text-center">
              <p className="text-[10.5px] font-semibold text-slate-500 dark:text-[#94A3B8]">
                Sen (Son Tur)
              </p>
              <p className="text-2xl mt-1" aria-hidden="true">
                {myMeta?.emoji ?? '❔'}
              </p>
              <p className="text-xs font-bold text-slate-900 dark:text-[#F8FAFC] mt-0.5">
                {myMeta?.label ?? 'Seçim'}
              </p>
            </div>
            <div className="rounded-2xl bg-slate-50 dark:bg-white/[0.05] border border-slate-200/80 dark:border-white/10 p-3 text-center">
              <p className="text-[10.5px] font-semibold text-slate-500 dark:text-[#94A3B8] truncate">
                {partnerDisplayName} (Son Tur)
              </p>
              <p className="text-2xl mt-1" aria-hidden="true">
                {partnerMeta?.emoji ?? '❔'}
              </p>
              <p className="text-xs font-bold text-slate-900 dark:text-[#F8FAFC] mt-0.5">
                {partnerMeta?.label ?? 'Seçim'}
              </p>
            </div>
          </div>

          {iWon ? (
            <>
              {renderWinnerRewardBlock('Soru sırası sende — birini seç veya yaz')}
              <button
                type="button"
                onClick={showLauncher}
                className="w-full min-h-[40px] rounded-2xl bg-slate-100 hover:bg-slate-200/80 dark:bg-white/[0.06] dark:hover:bg-white/12 text-xs font-bold text-slate-700 dark:text-[#CBD5E1] cursor-pointer"
              >
                Yeni Oyun Seç
              </button>
            </>
          ) : (
            <>
              <div
                data-testid="chat-minigame-loser-waiting-note"
                className="rounded-2xl bg-rose-50/70 dark:bg-white/[0.05] border border-rose-200/70 dark:border-white/10 px-3.5 py-3 text-center"
              >
                <p className="text-xs font-semibold text-slate-700 dark:text-[#CBD5E1] leading-relaxed">
                  {partnerDisplayName} sorusunu seçiyor — gönderdiğinde sohbet ekranı otomatik
                  açılacak 👀
                </p>
              </div>
              <button
                type="button"
                data-testid="chat-minigame-return-chat-btn"
                onClick={closeSheet}
                className="w-full min-h-[44px] rounded-2xl border-0 bg-neon-gradient bg-no-repeat bg-origin-border bg-clip-border overflow-hidden text-white text-xs font-bold cursor-pointer"
              >
                Sohbete Dön
              </button>
            </>
          )}
        </div>
      );
    }

    const lastRound = parsed.lastRound;
    const lastRoundMyText = formatRpsChoiceLabel(lastRound?.myChoice ?? null);
    const lastRoundPartnerText = formatRpsChoiceLabel(lastRound?.partnerChoice ?? null);
    const lastRoundIWon = Boolean(lastRound?.winnerId && lastRound.winnerId === currentUserId);

    const handlePickRps = (choice: RpsChoice) => {
      if (submitting) return;
      setLocalRpsChoice(choice);
      void submitMove(game.id, { choice, round_no: game.round_no });
    };

    return (
      <div className="space-y-3.5">
        {/* Live First-to-3 Scoreboard */}
        <div
          data-testid="chat-minigame-rps-scoreboard"
          className="rounded-2xl bg-slate-50/95 dark:bg-white/[0.04] border border-slate-200/90 dark:border-white/10 px-3.5 py-2.5 flex items-center justify-between gap-2"
        >
          <div className="flex items-center gap-1.5 min-w-0 text-xs font-bold text-slate-900 dark:text-[#F8FAFC]">
            <span className="shrink-0">Sen</span>
            <span className="px-2 py-0.5 rounded-lg bg-cyan-500/15 text-cyan-700 dark:text-[#00E5FF] tabular-nums font-extrabold">
              {parsed.myScore}
            </span>
            <span className="text-slate-400 dark:text-[#64748B]">—</span>
            <span className="px-2 py-0.5 rounded-lg bg-fuchsia-500/15 text-fuchsia-700 dark:text-fuchsia-300 tabular-nums font-extrabold">
              {parsed.partnerScore}
            </span>
            <span className="truncate">{partnerDisplayName}</span>
          </div>
          <span className="px-2 py-0.5 rounded-full bg-slate-200/80 dark:bg-white/[0.08] text-[10.5px] font-semibold text-slate-600 dark:text-[#CBD5E1] whitespace-nowrap shrink-0 tabular-nums">
            {parsed.targetWins}&apos;te biter · Tur {game.round_no}
          </span>
        </div>

        {/* Previous Round Color-Coded Feedback Strip */}
        {lastRound && (
          <div
            data-testid="chat-minigame-rps-last-round-strip"
            className={`rounded-2xl border px-3 py-2.5 text-center ${
              lastRound.draw
                ? 'bg-amber-50 dark:bg-amber-500/14 border-amber-300/80 dark:border-amber-400/40 text-amber-800 dark:text-amber-200'
                : lastRoundIWon
                  ? 'bg-emerald-50 dark:bg-emerald-500/14 border-emerald-300/80 dark:border-emerald-400/40 text-emerald-800 dark:text-emerald-200'
                  : 'bg-rose-50 dark:bg-rose-500/14 border-rose-300/80 dark:border-rose-400/40 text-rose-800 dark:text-rose-200'
            }`}
          >
            <p className="text-[11.5px] font-bold leading-snug">
              {lastRound.draw
                ? `Tur ${lastRound.round}: Berabere! (${lastRoundMyText} vs ${lastRoundPartnerText})`
                : lastRoundIWon
                  ? `Tur ${lastRound.round}'i sen aldın! (Sen: ${lastRoundMyText} · Karşı taraf: ${lastRoundPartnerText})`
                  : `Tur ${lastRound.round}'i ${partnerDisplayName} aldı (Sen: ${lastRoundMyText} · ${partnerDisplayName}: ${lastRoundPartnerText})`}
            </p>
          </div>
        )}

        {partnerSubmitted && !mySubmitted && (
          <div className="mx-auto w-fit rounded-full bg-cyan-50 dark:bg-[#00E5FF]/14 border border-cyan-200 dark:border-[#00E5FF]/35 px-3 py-1 text-[11px] font-semibold text-cyan-700 dark:text-[#00E5FF]">
            Karşı taraf seçimini yaptı · Sıra sende!
          </div>
        )}

        {mySubmitted ? (
          <div className="rounded-2xl bg-slate-50 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/10 p-5 text-center space-y-2">
            <Loader2 className="w-6 h-6 animate-spin text-cyan-600 dark:text-[#00E5FF] mx-auto" />
            <p className="text-xs font-semibold text-slate-800 dark:text-[#F8FAFC]">
              Seçimin kilitlendi, karşı taraf bekleniyor...
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-2.5">
            {RPS_OPTIONS.map((opt) => {
              const isPicked = localRpsChoice === opt.id && submitting;
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={submitting}
                  data-testid={`chat-minigame-rps-${opt.id}`}
                  onClick={() => handlePickRps(opt.id)}
                  className={`min-h-[88px] rounded-2xl active:scale-[0.98] border flex flex-col items-center justify-center gap-1.5 transition-all cursor-pointer disabled:opacity-50 ${
                    isPicked
                      ? 'bg-cyan-50 dark:bg-[#00E5FF]/18 border-cyan-400 dark:border-[#00E5FF]/65'
                      : 'bg-slate-50 hover:bg-cyan-50/90 dark:bg-white/[0.05] dark:hover:bg-[#00E5FF]/14 border-slate-200 dark:border-white/12 hover:border-cyan-400 dark:hover:border-[#00E5FF]/55'
                  }`}
                >
                  <span className="text-3xl leading-none" aria-hidden="true">
                    {opt.emoji}
                  </span>
                  <span className="text-xs font-bold text-slate-800 dark:text-[#F8FAFC]">
                    {opt.label}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const renderVibeMatchBody = (game: ChatGameRecord) => {
    const effectiveIsUserA = resolveIsUserA(game, currentUserId, userAId, isUserA);
    const { mySubmitted, partnerSubmitted } = resolveGameSubmissionState(game, effectiveIsUserA);
    const questions = parseVibeQuestions(game.config);

    if (game.status === 'completed') {
      const parsed = parseVibeResult(game.config, game.result, effectiveIsUserA);
      return (
        <div className="space-y-3.5">
          <div className="flex flex-col items-center justify-center py-1">
            <div className="w-20 h-20 rounded-full bg-gradient-to-br from-cyan-500/20 via-sky-500/15 to-fuchsia-500/20 border-2 border-cyan-400 dark:border-[#00E5FF] flex flex-col items-center justify-center">
              <span
                data-testid="chat-minigame-vibe-score"
                className="text-2xl font-extrabold tabular-nums text-slate-900 dark:text-white leading-none"
              >
                %{parsed.score}
              </span>
              <span className="text-[10px] font-bold text-cyan-700 dark:text-[#00E5FF] mt-0.5">
                Uyum
              </span>
            </div>
          </div>

          <div className="space-y-1.5">
            {parsed.rows.map((row, idx) => (
              <div
                key={`${row.prompt}-${idx}`}
                className={`rounded-xl px-3 py-2 border text-[11px] ${
                  row.matched
                    ? 'bg-emerald-50/90 dark:bg-emerald-500/12 border-emerald-200 dark:border-emerald-400/35'
                    : 'bg-amber-50/90 dark:bg-amber-500/12 border-amber-200 dark:border-amber-400/35'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-800 dark:text-[#F8FAFC] truncate">
                    {row.prompt}
                  </span>
                  <span
                    className={`text-[10px] font-bold shrink-0 ${
                      row.matched
                        ? 'text-emerald-700 dark:text-emerald-300'
                        : 'text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    {row.matched ? 'Aynı ✓' : 'Farklı'}
                  </span>
                </div>
                <p className="text-[10.5px] text-slate-600 dark:text-[#CBD5E1] mt-0.5">
                  Sen: <strong className="font-semibold">{row.myLabel}</strong> ·{' '}
                  {partnerDisplayName}: <strong className="font-semibold">{row.partnerLabel}</strong>
                </p>
              </div>
            ))}
          </div>

          <div className="space-y-1.5">
            <p className="text-[11px] font-bold text-slate-500 dark:text-[#94A3B8]">
              Sohbeti başlat:
            </p>
            {parsed.starters.map((starter) => (
              <button
                key={starter}
                type="button"
                disabled={Boolean(sendingQuestion)}
                onClick={() => void handleSendRewardText(starter)}
                className="w-full min-h-[38px] px-3 py-2 rounded-xl bg-white hover:bg-cyan-50 dark:bg-[#11172B] dark:hover:bg-[#17203A] border border-slate-200 dark:border-white/10 hover:border-cyan-400/70 dark:hover:border-[#00E5FF]/45 flex items-center justify-between gap-2 text-left text-[11.5px] font-medium text-slate-800 dark:text-[#E2E8F0] cursor-pointer disabled:opacity-60"
              >
                <span className="leading-snug">{starter}</span>
                {sendingQuestion === starter ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-600 dark:text-[#00E5FF] shrink-0" />
                ) : (
                  <Send className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF] shrink-0" />
                )}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={showLauncher}
            className="w-full min-h-[40px] rounded-2xl bg-slate-100 hover:bg-slate-200/80 dark:bg-white/[0.06] dark:hover:bg-white/12 text-xs font-bold text-slate-700 dark:text-[#CBD5E1] cursor-pointer"
          >
            Yeni Oyun Seç
          </button>
        </div>
      );
    }

    if (mySubmitted) {
      return (
        <div className="rounded-2xl bg-slate-50 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/10 p-5 text-center space-y-2">
          <Loader2 className="w-6 h-6 animate-spin text-cyan-600 dark:text-[#00E5FF] mx-auto" />
          <p className="text-xs font-semibold text-slate-800 dark:text-[#F8FAFC]">
            Cevapların kilitlendi, karşı taraf bekleniyor...
          </p>
        </div>
      );
    }

    const currentQ = questions[vibeStep] ?? questions[0];
    if (!currentQ) {
      return (
        <p className="text-xs text-slate-500 dark:text-[#94A3B8] text-center py-4">
          Sorular yüklenemedi.
        </p>
      );
    }

    const handlePickVibe = (choice: VibeAnswer) => {
      if (submitting) return;
      const next = [...vibeAnswers.slice(0, vibeStep), choice];
      setVibeAnswers(next);
      if (next.length >= 3) {
        void submitMove(game.id, {
          answers: [next[0], next[1], next[2]],
        });
      } else {
        setVibeStep(next.length);
      }
    };

    return (
      <div className="space-y-3.5">
        {partnerSubmitted && (
          <div className="mx-auto w-fit rounded-full bg-cyan-50 dark:bg-[#00E5FF]/14 border border-cyan-200 dark:border-[#00E5FF]/35 px-3 py-1 text-[11px] font-semibold text-cyan-700 dark:text-[#00E5FF]">
            Karşı taraf seçimini yaptı · Sıra sende!
          </div>
        )}

        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold text-cyan-700 dark:text-[#00E5FF]">
            Soru {Math.min(vibeStep + 1, 3)} / 3
          </span>
          <div className="flex items-center gap-1.5">
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                className={`h-1.5 w-6 rounded-full transition-colors ${
                  i <= vibeStep
                    ? 'bg-cyan-500 dark:bg-[#00E5FF]'
                    : 'bg-slate-200 dark:bg-white/15'
                }`}
              />
            ))}
          </div>
        </div>

        <p className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC] text-center py-1">
          {currentQ.prompt}
        </p>

        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            disabled={submitting}
            data-testid="chat-minigame-vibe-a"
            onClick={() => handlePickVibe('a')}
            className="min-h-[68px] p-3 rounded-2xl bg-slate-50 hover:bg-cyan-50/90 active:scale-[0.98] dark:bg-white/[0.05] dark:hover:bg-[#00E5FF]/14 border border-slate-200 dark:border-white/12 hover:border-cyan-400 dark:hover:border-[#00E5FF]/55 text-xs font-bold text-slate-800 dark:text-[#F8FAFC] transition-all cursor-pointer disabled:opacity-50"
          >
            {currentQ.optionA}
          </button>
          <button
            type="button"
            disabled={submitting}
            data-testid="chat-minigame-vibe-b"
            onClick={() => handlePickVibe('b')}
            className="min-h-[68px] p-3 rounded-2xl bg-slate-50 hover:bg-fuchsia-50/90 active:scale-[0.98] dark:bg-white/[0.05] dark:hover:bg-fuchsia-500/14 border border-slate-200 dark:border-white/12 hover:border-fuchsia-400 dark:hover:border-fuchsia-400/55 text-xs font-bold text-slate-800 dark:text-[#F8FAFC] transition-all cursor-pointer disabled:opacity-50"
          >
            {currentQ.optionB}
          </button>
        </div>

        {vibeStep > 0 && (
          <button
            type="button"
            onClick={() => setVibeStep((prev) => Math.max(0, prev - 1))}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-slate-800 dark:text-[#94A3B8] dark:hover:text-white cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span>Önceki soru</span>
          </button>
        )}
      </div>
    );
  };

  const renderFirstImpressionBody = (game: ChatGameRecord) => {
    const effectiveIsUserA = resolveIsUserA(game, currentUserId, userAId, isUserA);
    const effectiveUserAId = resolveEffectiveUserAId(game, userAId);
    const { mySubmitted, partnerSubmitted } = resolveGameSubmissionState(game, effectiveIsUserA);
    const cfg = parseFirstImpressionConfig(game.config);
    const isSubject = Boolean(cfg.subjectId && cfg.subjectId === currentUserId);

    if (game.status === 'completed') {
      const parsed = parseFirstImpressionResult(
        game.config,
        game.result,
        effectiveUserAId,
        game.winner_id
      );
      const iWon = Boolean(game.winner_id && game.winner_id === currentUserId);
      const iLost = Boolean(game.winner_id && game.winner_id !== currentUserId);

      return (
        <div className="space-y-3.5">
          {game.winner_id && renderOutcomeBanner(iWon)}

          <p className="text-xs font-bold text-slate-900 dark:text-[#F8FAFC] text-center">
            {cfg.prompt}
          </p>

          <div className="space-y-1.5">
            {cfg.options.map((option, idx) => {
              const isReal = parsed.realIndex === idx;
              const isGuess = parsed.guessIndex === idx;
              return (
                <div
                  key={`${option}-${idx}`}
                  className={`rounded-xl px-3 py-2.5 border flex items-center justify-between gap-2 text-xs ${
                    isReal && isGuess
                      ? 'bg-emerald-50/95 dark:bg-emerald-500/15 border-emerald-300 dark:border-emerald-400/45 text-emerald-900 dark:text-emerald-200 font-bold'
                      : isReal
                        ? 'bg-cyan-50/90 dark:bg-[#00E5FF]/14 border-cyan-300 dark:border-[#00E5FF]/40 text-slate-900 dark:text-[#F8FAFC] font-semibold'
                        : isGuess
                          ? 'bg-amber-50/90 dark:bg-amber-500/14 border-amber-300 dark:border-amber-400/40 text-amber-900 dark:text-amber-200 font-semibold'
                          : 'bg-slate-50/80 dark:bg-white/[0.04] border-slate-200/80 dark:border-white/10 text-slate-500 dark:text-[#94A3B8]'
                  }`}
                >
                  <span className="leading-snug">{option}</span>
                  <div className="flex items-center gap-1 shrink-0">
                    {isReal && (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold">
                        Gerçek
                      </span>
                    )}
                    {isGuess && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] font-bold">
                        Tahmin
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {iWon ? (
            <>
              {renderWinnerRewardBlock('Soru sırası sende — birini seç veya yaz')}
              <button
                type="button"
                onClick={showLauncher}
                className="w-full min-h-[40px] rounded-2xl bg-slate-100 hover:bg-slate-200/80 dark:bg-white/[0.06] dark:hover:bg-white/12 text-xs font-bold text-slate-700 dark:text-[#CBD5E1] cursor-pointer"
              >
                Yeni Oyun Seç
              </button>
            </>
          ) : iLost ? (
            <>
              <div
                data-testid="chat-minigame-loser-waiting-note"
                className="rounded-2xl bg-rose-50/70 dark:bg-white/[0.05] border border-rose-200/70 dark:border-white/10 px-3.5 py-3 text-center"
              >
                <p className="text-xs font-semibold text-slate-700 dark:text-[#CBD5E1] leading-relaxed">
                  {partnerDisplayName} sorusunu seçiyor — gönderdiğinde sohbet ekranı otomatik
                  açılacak 👀
                </p>
              </div>
              <button
                type="button"
                data-testid="chat-minigame-return-chat-btn"
                onClick={closeSheet}
                className="w-full min-h-[44px] rounded-2xl border-0 bg-neon-gradient bg-no-repeat bg-origin-border bg-clip-border overflow-hidden text-white text-xs font-bold cursor-pointer"
              >
                Sohbete Dön
              </button>
            </>
          ) : (
            <>
              <div className="rounded-2xl bg-slate-100/90 dark:bg-white/[0.05] border border-slate-200/80 dark:border-white/10 px-3.5 py-3 text-center">
                <p className="text-xs font-semibold text-slate-700 dark:text-[#CBD5E1]">
                  Tahmin tutmadı — gizemini korudun ✨
                </p>
              </div>
              <button
                type="button"
                onClick={showLauncher}
                className="w-full min-h-[40px] rounded-2xl bg-slate-100 hover:bg-slate-200/80 dark:bg-white/[0.06] dark:hover:bg-white/12 text-xs font-bold text-slate-700 dark:text-[#CBD5E1] cursor-pointer"
              >
                Yeni Oyun Seç
              </button>
            </>
          )}
        </div>
      );
    }

    return (
      <div className="space-y-3.5">
        <div className="rounded-2xl bg-cyan-50/80 dark:bg-[#00E5FF]/10 border border-cyan-200/80 dark:border-[#00E5FF]/30 px-3 py-2 text-center">
          <p className="text-[11px] font-bold text-cyan-800 dark:text-[#00E5FF]">
            {isSubject
              ? 'Senin cevabın hangisi? (Karşı taraf tahmin edecek)'
              : 'Sence karşı taraf hangisini seçmiştir? Tahmin et!'}
          </p>
        </div>

        <p className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC] text-center">
          {cfg.prompt}
        </p>

        {partnerSubmitted && !mySubmitted && (
          <div className="mx-auto w-fit rounded-full bg-cyan-50 dark:bg-[#00E5FF]/14 border border-cyan-200 dark:border-[#00E5FF]/35 px-3 py-1 text-[11px] font-semibold text-cyan-700 dark:text-[#00E5FF]">
            Karşı taraf seçimini yaptı · Sıra sende!
          </div>
        )}

        {mySubmitted ? (
          <div className="rounded-2xl bg-slate-50 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/10 p-5 text-center space-y-2">
            <Loader2 className="w-6 h-6 animate-spin text-cyan-600 dark:text-[#00E5FF] mx-auto" />
            <p className="text-xs font-semibold text-slate-800 dark:text-[#F8FAFC]">
              Seçimin kilitlendi, karşı taraf bekleniyor...
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {cfg.options.map((option, idx) => {
              const choice = String(idx) as FirstImpressionChoice;
              return (
                <button
                  key={`${option}-${idx}`}
                  type="button"
                  disabled={submitting}
                  data-testid={`chat-minigame-fi-${idx}`}
                  onClick={() => void submitMove(game.id, { choice })}
                  className="w-full min-h-[46px] px-3.5 py-2.5 rounded-2xl bg-slate-50 hover:bg-cyan-50/90 active:scale-[0.99] dark:bg-white/[0.05] dark:hover:bg-[#00E5FF]/14 border border-slate-200 dark:border-white/12 hover:border-cyan-400 dark:hover:border-[#00E5FF]/55 flex items-center justify-between gap-2 text-left text-xs font-semibold text-slate-800 dark:text-[#F8FAFC] transition-all cursor-pointer disabled:opacity-50"
                >
                  <span>{option}</span>
                  <Check
                    className="w-3.5 h-3.5 text-slate-400 dark:text-[#64748B] shrink-0"
                    strokeWidth={2.2}
                  />
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const activeCatalog = focusedGame ? getGameCatalogItem(focusedGame.game_type) : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="chat-minigames-sheet-title"
      data-testid="chat-minigames-sheet"
      onClick={closeSheet}
      className="absolute inset-0 lg:fixed z-[94] bg-slate-900/45 dark:bg-black/75 backdrop-blur-sm flex items-end sm:items-center lg:items-center lg:justify-center justify-center p-0 sm:p-3 lg:p-6"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-[404px] lg:max-w-lg max-h-[86dvh] rounded-t-3xl sm:rounded-3xl lg:rounded-2xl lg:my-auto bg-white dark:bg-[#0D101D] border-t sm:border border-slate-200 dark:border-white/12 overflow-hidden flex flex-col animate-toast-enter pb-[env(safe-area-inset-bottom)] lg:pb-0"
      >
        {/* Sheet Header */}
        <div className="px-4 py-3.5 border-b border-slate-200/80 dark:border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span
              aria-hidden="true"
              className="w-8 h-8 rounded-xl bg-cyan-50 dark:bg-[#00E5FF]/14 border border-cyan-200/80 dark:border-[#00E5FF]/30 flex items-center justify-center text-cyan-600 dark:text-[#00E5FF] shrink-0"
            >
              {activeCatalog ? (
                <span className="text-base leading-none">{activeCatalog.emoji}</span>
              ) : (
                <Sparkles className="w-4 h-4" strokeWidth={2.1} />
              )}
            </span>
            <div className="min-w-0">
              <h2
                id="chat-minigames-sheet-title"
                className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC] truncate"
              >
                {activeCatalog ? activeCatalog.title : 'Buz Kırıcı Oyunlar'}
              </h2>
              {focusedGame && focusedGame.status === 'waiting' && (
                <p className="text-[10.5px] font-medium text-slate-500 dark:text-[#94A3B8]">
                  Tur {focusedGame.round_no} · Canlı Oyun
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {focusedGame && focusedGame.status === 'waiting' && (
              <button
                type="button"
                data-testid="chat-minigame-sheet-cancel-btn"
                disabled={cancelling}
                onClick={() => void cancelGame(focusedGame.id)}
                className="h-8 px-2.5 rounded-full bg-slate-100 hover:bg-red-50 dark:bg-white/[0.06] dark:hover:bg-red-500/15 text-[11px] font-semibold text-slate-500 hover:text-red-600 dark:text-[#94A3B8] dark:hover:text-red-300 transition-colors cursor-pointer disabled:opacity-50"
              >
                İptal
              </button>
            )}
            <button
              type="button"
              data-testid="chat-minigame-sheet-close-btn"
              onClick={closeSheet}
              aria-label="Kapat"
              className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200/80 dark:bg-white/[0.06] dark:hover:bg-white/12 text-slate-500 dark:text-[#94A3B8] flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Sheet Body */}
        <div className="p-4 overflow-y-auto space-y-3">
          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl bg-red-50 dark:bg-red-500/14 border border-red-200 dark:border-red-400/35 px-3 py-2 text-[11.5px] font-medium text-red-700 dark:text-red-200"
            >
              {errorMsg}
            </div>
          )}

          {!focusedGame ? (
            <div className="space-y-2.5">
              <p className="text-xs text-slate-500 dark:text-[#94A3B8] leading-relaxed">
                Sohbeti hızla ısıtmak için bir mini oyun seç. İkiniz de aynı anda hamlenizi yapın!
              </p>
              {CHAT_GAME_CATALOG.map((item) => (
                <button
                  key={item.type}
                  type="button"
                  disabled={submitting}
                  data-testid={`chat-minigame-launch-${item.type}`}
                  onClick={() => void startGame(item.type)}
                  className="w-full min-h-[66px] p-3.5 rounded-2xl bg-slate-50/90 hover:bg-cyan-50/70 active:scale-[0.99] dark:bg-white/[0.04] dark:hover:bg-[#00E5FF]/10 border border-slate-200/90 dark:border-white/10 hover:border-cyan-300 dark:hover:border-[#00E5FF]/45 flex items-center gap-3 text-left transition-all cursor-pointer disabled:opacity-60"
                >
                  <span
                    aria-hidden="true"
                    className="w-11 h-11 rounded-2xl bg-white dark:bg-[#141B2D] border border-slate-200/80 dark:border-white/10 flex items-center justify-center text-xl shrink-0"
                  >
                    {item.emoji}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-bold text-slate-900 dark:text-[#F8FAFC] leading-tight">
                      {item.title}
                    </p>
                    <p className="text-[11.5px] text-slate-500 dark:text-[#94A3B8] leading-snug mt-0.5">
                      {item.subtitle}
                    </p>
                  </div>
                  {submitting && (
                    <Loader2 className="w-4 h-4 animate-spin text-cyan-600 dark:text-[#00E5FF] shrink-0" />
                  )}
                </button>
              ))}
            </div>
          ) : focusedGame.game_type === 'rps' ? (
            renderRpsBody(focusedGame)
          ) : focusedGame.game_type === 'vibe_match' ? (
            renderVibeMatchBody(focusedGame)
          ) : (
            renderFirstImpressionBody(focusedGame)
          )}
        </div>
      </div>
    </div>
  );
});
