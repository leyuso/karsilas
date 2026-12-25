import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findActiveWaitingGame,
  getNextWaitingGameExpiryDelayMs,
  isWaitingGameExpired,
  parseFirstImpressionConfig,
  parseFirstImpressionResult,
  parseRpsResult,
  parseVibeResult,
  reconcileFetchedChatGames,
  resolveGameSubmissionState,
  resolveIsUserA,
  shouldAutoCloseLoserSheet,
  upsertChatGameInList,
  type ChatGameRecord,
} from './chatMiniGamesLogic';

function makeGame(overrides: Partial<ChatGameRecord> = {}): ChatGameRecord {
  return {
    id: 'game-1',
    match_id: 'match-1',
    game_type: 'rps',
    status: 'waiting',
    starter_id: 'u-a',
    round_no: 1,
    config: {},
    a_submitted: false,
    b_submitted: false,
    winner_id: null,
    result: null,
    created_at: '2026-12-22T12:00:00.000Z',
    completed_at: null,
    expires_at: null,
    ...overrides,
  };
}

test('resolveGameSubmissionState maps a_submitted/b_submitted accurately for User A and User B', () => {
  const game = makeGame({ a_submitted: true, b_submitted: false, status: 'waiting' });

  const stateA = resolveGameSubmissionState(game, true);
  assert.deepEqual(stateA, {
    mySubmitted: true,
    partnerSubmitted: false,
    needsMyAction: false,
  });

  const stateB = resolveGameSubmissionState(game, false);
  assert.deepEqual(stateB, {
    mySubmitted: false,
    partnerSubmitted: true,
    needsMyAction: true,
  });

  const unknown = resolveGameSubmissionState(game, null);
  assert.equal(unknown.needsMyAction, false);
});

test('resolveIsUserA resolves cleanly from result.user_a or config.user_a even when matchUserAId is null', () => {
  const fromResult = makeGame({ result: { user_a: 'u-a', user_b: 'u-b' } });
  assert.equal(resolveIsUserA(fromResult, 'u-a', null), true);
  assert.equal(resolveIsUserA(fromResult, 'u-b', null), false);

  const fromConfig = makeGame({ config: { user_a: 'u-a', target_wins: 3 } });
  assert.equal(resolveIsUserA(fromConfig, 'u-a', null), true);
  assert.equal(resolveIsUserA(fromConfig, 'u-b', null), false);

  const fromMatch = makeGame();
  assert.equal(resolveIsUserA(fromMatch, 'u-a', 'u-a'), true);
  assert.equal(resolveIsUserA(fromMatch, 'u-b', 'u-a'), false);
});

test('upsertChatGameInList maintains newest-first order, drops cancelled rows, and locates waiting game', () => {
  const g1 = makeGame({ id: 'g-1', created_at: '2026-12-22T12:00:00.000Z', status: 'completed' });
  const g2 = makeGame({ id: 'g-2', created_at: '2026-12-22T12:02:00.000Z', status: 'waiting' });

  const list = upsertChatGameInList([g1], g2);
  assert.deepEqual(
    list.map((g) => g.id),
    ['g-2', 'g-1']
  );
  assert.equal(findActiveWaitingGame(list)?.id, 'g-2');

  const afterCancel = upsertChatGameInList(list, { ...g2, status: 'cancelled' });
  assert.deepEqual(
    afterCancel.map((g) => g.id),
    ['g-1']
  );
  assert.equal(findActiveWaitingGame(afterCancel), null);
});

test('parseRpsResult reads First-to-3 moves, scores, and last_round accurately even if matchUserAId is null', () => {
  const waitingRound3 = makeGame({
    status: 'waiting',
    round_no: 3,
    config: { target_wins: 3 },
    result: {
      user_a: 'u-a',
      user_b: 'u-b',
      score_a: 1,
      score_b: 1,
      scores: { 'u-a': 1, 'u-b': 1 },
      target_wins: 3,
      move_a: 'scissors',
      move_b: 'rock',
      moves: { 'u-a': 'scissors', 'u-b': 'rock' },
      last_round: {
        round: 2,
        draw: false,
        winner_id: 'u-b',
        move_a: 'scissors',
        move_b: 'rock',
        moves: { 'u-a': 'scissors', 'u-b': 'rock' },
      },
    },
  });

  // Perspective of User B (without matchUserAId passed)
  const parsedB = parseRpsResult(waitingRound3, {
    currentUserId: 'u-b',
    partnerId: 'u-a',
    isUserA: null,
  });
  assert.equal(parsedB.myChoice, 'rock');
  assert.equal(parsedB.partnerChoice, 'scissors');
  assert.equal(parsedB.myScore, 1);
  assert.equal(parsedB.partnerScore, 1);
  assert.equal(parsedB.targetWins, 3);
  assert.equal(parsedB.lastRound?.round, 2);
  assert.equal(parsedB.lastRound?.draw, false);
  assert.equal(parsedB.lastRound?.winnerId, 'u-b');
  assert.equal(parsedB.lastRound?.myChoice, 'rock');
  assert.equal(parsedB.lastRound?.partnerChoice, 'scissors');

  // Completed 3-1 win for User A
  const completedGame = makeGame({
    status: 'completed',
    round_no: 4,
    winner_id: 'u-a',
    completed_at: '2026-12-22T12:05:00.000Z',
    result: {
      user_a: 'u-a',
      user_b: 'u-b',
      score_a: 3,
      score_b: 1,
      scores: { 'u-a': 3, 'u-b': 1 },
      target_wins: 3,
      move_a: 'paper',
      move_b: 'rock',
      moves: { 'u-a': 'paper', 'u-b': 'rock' },
    },
  });

  const parsedWinA = parseRpsResult(completedGame, {
    currentUserId: 'u-a',
    partnerId: 'u-b',
    isUserA: null,
  });
  assert.equal(parsedWinA.myChoice, 'paper');
  assert.equal(parsedWinA.partnerChoice, 'rock');
  assert.equal(parsedWinA.myScore, 3);
  assert.equal(parsedWinA.partnerScore, 1);

  const parsedLossB = parseRpsResult(completedGame, {
    currentUserId: 'u-b',
    partnerId: 'u-a',
    isUserA: null,
  });
  assert.equal(parsedLossB.myChoice, 'rock');
  assert.equal(parsedLossB.partnerChoice, 'paper');
  assert.equal(parsedLossB.myScore, 1);
  assert.equal(parsedLossB.partnerScore, 3);
});

test('parseRpsResult handles draw last_round properly', () => {
  const drawGame = makeGame({
    status: 'waiting',
    round_no: 2,
    result: {
      user_a: 'u-a',
      user_b: 'u-b',
      score_a: 0,
      score_b: 0,
      target_wins: 3,
      move_a: 'rock',
      move_b: 'rock',
      moves: { 'u-a': 'rock', 'u-b': 'rock' },
      last_round: {
        round: 1,
        draw: true,
        winner_id: null,
        move_a: 'rock',
        move_b: 'rock',
        moves: { 'u-a': 'rock', 'u-b': 'rock' },
      },
    },
  });
  const parsedDraw = parseRpsResult(drawGame, {
    currentUserId: 'u-b',
    partnerId: 'u-a',
    isUserA: false,
  });
  assert.equal(parsedDraw.isDraw, true);
  assert.equal(parsedDraw.lastRound?.draw, true);
  assert.equal(parsedDraw.lastRound?.round, 1);
  assert.equal(parsedDraw.lastRound?.myChoice, 'rock');
  assert.equal(parsedDraw.lastRound?.partnerChoice, 'rock');
});

test('shouldAutoCloseLoserSheet closes sheet only for loser when partner message arrives >= completed_at - 2000ms', () => {
  const completedAt = '2026-12-22T12:05:00.000Z';
  const completedMs = Date.parse(completedAt);
  const completedGame = makeGame({
    id: 'game-99',
    status: 'completed',
    winner_id: 'u-a',
    completed_at: completedAt,
  });

  // Loser with older message (10s before completion) -> do NOT close
  assert.equal(
    shouldAutoCloseLoserSheet({
      isSheetOpen: true,
      focusedGame: completedGame,
      currentUserId: 'u-b',
      latestPartnerMessageAt: completedMs - 10_000,
      alreadyAutoClosedGameId: null,
    }),
    false
  );

  // Loser with message within -2000ms skew window -> auto-close
  assert.equal(
    shouldAutoCloseLoserSheet({
      isSheetOpen: true,
      focusedGame: completedGame,
      currentUserId: 'u-b',
      latestPartnerMessageAt: completedMs - 1500,
      alreadyAutoClosedGameId: null,
    }),
    true
  );

  // Loser with message after completion -> auto-close
  assert.equal(
    shouldAutoCloseLoserSheet({
      isSheetOpen: true,
      focusedGame: completedGame,
      currentUserId: 'u-b',
      latestPartnerMessageAt: completedMs + 3000,
      alreadyAutoClosedGameId: null,
    }),
    true
  );

  // Already auto-closed once for this game -> do NOT re-trigger
  assert.equal(
    shouldAutoCloseLoserSheet({
      isSheetOpen: true,
      focusedGame: completedGame,
      currentUserId: 'u-b',
      latestPartnerMessageAt: completedMs + 3000,
      alreadyAutoClosedGameId: 'game-99',
    }),
    false
  );

  // Winner should never auto-close via loser hook
  assert.equal(
    shouldAutoCloseLoserSheet({
      isSheetOpen: true,
      focusedGame: completedGame,
      currentUserId: 'u-a',
      latestPartnerMessageAt: completedMs + 3000,
      alreadyAutoClosedGameId: null,
    }),
    false
  );
});

test('parseVibeResult computes compatibility score, matching/differing rows, and tailored starters', () => {
  const config = {
    questions: [
      { prompt: 'Sabah kahvesi?', a: 'Filtre', b: 'Latte' },
      { prompt: 'Tatil modu?', a: 'Deniz', b: 'Dağ' },
      { prompt: 'Akşam planı?', a: 'Sakin sohbet', b: 'Canlı müzik' },
    ],
  };
  const result = {
    score: 67,
    a_answers: ['a', 'b', 'a'],
    b_answers: ['a', 'a', 'a'],
  };

  const parsedB = parseVibeResult(config, result, false);
  assert.equal(parsedB.score, 67);
  assert.equal(parsedB.rows.length, 3);
  assert.equal(parsedB.rows[0].matched, true);
  assert.equal(parsedB.rows[1].matched, false);
  assert.equal(parsedB.rows[1].myLabel, 'Deniz');
  assert.equal(parsedB.rows[1].partnerLabel, 'Dağ');
  assert.equal(parsedB.rows[2].matched, true);
  assert.ok(parsedB.starters[0].includes('%67'));
});

test('parseFirstImpressionConfig and parseFirstImpressionResult map subject answer vs partner guess accurately', () => {
  const config = {
    subject_id: 'u-a',
    prompt: 'Hafta sonu sabahı ilk ne yapar?',
    options: ['Erken yürüyüş', 'Geç kahvaltı', 'Kahve + kitap'],
  };
  const parsedCfg = parseFirstImpressionConfig(config);
  assert.equal(parsedCfg.subjectId, 'u-a');
  assert.equal(parsedCfg.options.length, 3);

  const parsedRes = parseFirstImpressionResult(
    config,
    { move_a: '2', move_b: '2', user_a: 'u-a' },
    null,
    'u-b'
  );
  assert.equal(parsedRes.realIndex, 2);
  assert.equal(parsedRes.guessIndex, 2);
  assert.equal(parsedRes.matched, true);
});

test('findActiveWaitingGame filters out expired waiting games using expires_at and computes next expiry delay', () => {
  const nowMs = Date.parse('2026-12-25T12:00:00.000Z');
  const expiredWaiting = makeGame({
    id: 'g-expired',
    status: 'waiting',
    expires_at: '2026-12-25T11:59:59.000Z',
  });
  const activeWaiting = makeGame({
    id: 'g-active',
    status: 'waiting',
    expires_at: '2026-12-25T12:00:45.000Z',
  });

  assert.equal(isWaitingGameExpired(expiredWaiting, nowMs), true);
  assert.equal(isWaitingGameExpired(activeWaiting, nowMs), false);
  assert.equal(findActiveWaitingGame([expiredWaiting], nowMs), null);
  assert.equal(findActiveWaitingGame([expiredWaiting, activeWaiting], nowMs)?.id, 'g-active');
  assert.equal(getNextWaitingGameExpiryDelayMs([expiredWaiting, activeWaiting], nowMs), 45_000);
});

test('upsertChatGameInList is monotonic and never regresses terminal states, round_no, or updated_at', () => {
  const completed = makeGame({
    id: 'g-mono',
    status: 'completed',
    round_no: 3,
    updated_at: '2026-12-25T12:05:00.000Z',
    completed_at: '2026-12-25T12:05:00.000Z',
    winner_id: 'u-a',
  });

  // Stale waiting payload must NOT overwrite completed state
  const afterStaleWaiting = upsertChatGameInList([completed], {
    ...completed,
    status: 'waiting',
    round_no: 2,
    updated_at: '2026-12-25T12:04:00.000Z',
    completed_at: null,
  });
  assert.equal(afterStaleWaiting[0].status, 'completed');
  assert.equal(afterStaleWaiting[0].round_no, 3);

  // Stale expired/cancelled payload must NOT drop a completed game
  const afterStaleExpired = upsertChatGameInList([completed], {
    ...completed,
    status: 'expired',
  });
  assert.equal(afterStaleExpired.length, 1);
  assert.equal(afterStaleExpired[0].status, 'completed');

  // Older round_no or older updated_at must NOT overwrite newer waiting round
  const round2Submitted = makeGame({
    id: 'g-round',
    status: 'waiting',
    round_no: 2,
    a_submitted: true,
    b_submitted: false,
    updated_at: '2026-12-25T12:03:00.000Z',
  });
  const afterOlderRound = upsertChatGameInList([round2Submitted], {
    ...round2Submitted,
    round_no: 1,
    a_submitted: false,
    updated_at: '2026-12-25T12:02:00.000Z',
  });
  assert.equal(afterOlderRound[0].round_no, 2);
  assert.equal(afterOlderRound[0].a_submitted, true);

  // Same round regression (fewer submissions) is ignored
  const afterStaleUnsubmitted = upsertChatGameInList([round2Submitted], {
    ...round2Submitted,
    a_submitted: false,
    updated_at: null,
  });
  assert.equal(afterStaleUnsubmitted[0].a_submitted, true);

  // Explicit 'expired' status drops a waiting game cleanly
  const afterExpired = upsertChatGameInList([round2Submitted], {
    ...round2Submitted,
    status: 'expired',
  });
  assert.equal(afterExpired.length, 0);

  // Reconcile preserves newer local row while dropping rows removed on server
  const reconciled = reconcileFetchedChatGames([completed, round2Submitted], [
    { ...completed, status: 'waiting', round_no: 1 },
  ]);
  assert.equal(reconciled.length, 1);
  assert.equal(reconciled[0].id, 'g-mono');
  assert.equal(reconciled[0].status, 'completed');
});
