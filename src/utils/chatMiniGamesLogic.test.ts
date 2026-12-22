import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findActiveWaitingGame,
  parseFirstImpressionConfig,
  parseFirstImpressionResult,
  parseRpsResult,
  parseVibeResult,
  resolveGameSubmissionState,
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

  // Unknown isUserA returns safe false flags
  const unknown = resolveGameSubmissionState(game, null);
  assert.equal(unknown.needsMyAction, false);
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

  // Cancelling g-2 removes it cleanly
  const afterCancel = upsertChatGameInList(list, { ...g2, status: 'cancelled' });
  assert.deepEqual(
    afterCancel.map((g) => g.id),
    ['g-1']
  );
  assert.equal(findActiveWaitingGame(afterCancel), null);
});

test('parseRpsResult handles draw reset rounds and completed winner reveal', () => {
  const drawGame = makeGame({
    status: 'waiting',
    round_no: 2,
    a_submitted: false,
    b_submitted: false,
    result: { draw: true, a_choice: 'rock', b_choice: 'rock' },
  });
  const parsedDraw = parseRpsResult(drawGame, false);
  assert.equal(parsedDraw.isDraw, true);
  assert.equal(parsedDraw.myChoice, 'rock');
  assert.equal(parsedDraw.partnerChoice, 'rock');

  const winGame = makeGame({
    status: 'completed',
    winner_id: 'u-b',
    result: { draw: false, a_choice: 'rock', b_choice: 'paper' },
  });
  const parsedWinB = parseRpsResult(winGame, false);
  assert.equal(parsedWinB.isDraw, false);
  assert.equal(parsedWinB.myChoice, 'paper');
  assert.equal(parsedWinB.partnerChoice, 'rock');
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
    { a_choice: '2', b_choice: '2' },
    'u-a',
    'u-b'
  );
  assert.equal(parsedRes.realIndex, 2);
  assert.equal(parsedRes.guessIndex, 2);
  assert.equal(parsedRes.matched, true);
});
