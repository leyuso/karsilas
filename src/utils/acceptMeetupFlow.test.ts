import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAppRouteUrl,
  ensureMatchThreadInList,
  extractMatchIdFromAcceptPayload,
  parseAcceptMeetupRpcPayload,
  resolveMatchIdFromActiveMatches,
} from './acceptMeetupFlow';

test('extractMatchIdFromAcceptPayload reads match_id first, then matchId, then id', () => {
  assert.equal(
    extractMatchIdFromAcceptPayload({ match_id: 'm-primary', matchId: 'm-camel', id: 'm-id' }),
    'm-primary'
  );
  assert.equal(
    extractMatchIdFromAcceptPayload([{ match_id: 'm-array-primary' }]),
    'm-array-primary'
  );
  assert.equal(
    extractMatchIdFromAcceptPayload({ matchId: 'm-camel-only', id: 'm-id' }),
    'm-camel-only'
  );
  assert.equal(extractMatchIdFromAcceptPayload({ id: 'm-id-only' }), 'm-id-only');
  assert.equal(extractMatchIdFromAcceptPayload('m-scalar'), 'm-scalar');
  assert.equal(extractMatchIdFromAcceptPayload({ match_id: '   ' }), null);
  assert.equal(extractMatchIdFromAcceptPayload(null), null);
});

test('parseAcceptMeetupRpcPayload distinguishes explicit failures from valid responses', () => {
  const okWithId = parseAcceptMeetupRpcPayload({ ok: true, match_id: 'match-123' });
  assert.deepEqual(okWithId, { ok: true, matchId: 'match-123' });

  const okMissingId = parseAcceptMeetupRpcPayload({ ok: true });
  assert.deepEqual(okMissingId, { ok: true, matchId: null });

  const explicitErr = parseAcceptMeetupRpcPayload({
    ok: false,
    error: 'İstek artık geçerli değil.',
  });
  assert.deepEqual(explicitErr, {
    ok: false,
    matchId: null,
    error: 'İstek artık geçerli değil.',
  });
});

test('resolveMatchIdFromActiveMatches finds match by other_user_id even when timer_started_at is null', () => {
  const now = 1_750_000_000_000;
  const senderId = '11111111-2222-4333-8444-555555555555';

  const rows = [
    {
      match_id: 'match-expired',
      other_user_id: senderId,
      status: 'expired',
      timer_started_at: new Date(now - 60_000).toISOString(),
      expires_at: new Date(now - 10_000).toISOString(),
    },
    {
      match_id: 'match-waiting-null-timer',
      other_user_id: senderId.toUpperCase(),
      status: 'active',
      timer_started_at: null,
      expires_at: new Date(now - 5_000).toISOString(), // must NOT be treated as expired when timer_started_at is null
    },
  ];

  assert.equal(
    resolveMatchIdFromActiveMatches(rows, senderId, now),
    'match-waiting-null-timer'
  );
});

test('resolveMatchIdFromActiveMatches supports hydrated MatchThread items and skips timed-out chats', () => {
  const now = 1_750_000_000_000;
  const senderId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

  const rows = [
    {
      id: 'match-timed-out',
      profileId: senderId,
      status: 'active',
      timerStartedAt: now - 700_000,
      expiresAt: now - 10_000,
    },
    {
      id: 'match-live',
      profileId: senderId,
      status: 'active',
      timerStartedAt: now - 60_000,
      expiresAt: now + 540_000,
    },
  ];

  assert.equal(resolveMatchIdFromActiveMatches(rows, senderId, now), 'match-live');
  assert.equal(resolveMatchIdFromActiveMatches(rows, 'other-user', now), null);
});

test('buildAppRouteUrl syncs /?tab=chat&match=<matchId> and cleans legacy params when leaving chat', () => {
  assert.equal(
    buildAppRouteUrl('https://karsilas.app/', 'chat', 'match-77'),
    '/?tab=chat&match=match-77'
  );
  assert.equal(
    buildAppRouteUrl('https://karsilas.app/?chat=old&matchId=old2&utm=1#top', 'chat', 'match-88'),
    '/?utm=1&tab=chat&match=match-88#top'
  );
  assert.equal(
    buildAppRouteUrl('https://karsilas.app/?tab=chat&match=match-88', 'chat', null),
    '/'
  );
  assert.equal(
    buildAppRouteUrl('https://karsilas.app/?tab=chat&match=match-88', 'notifications', null),
    '/'
  );
});

test('ensureMatchThreadInList prepends a timer_started_at=null placeholder only when matchId is missing', () => {
  const now = 1_750_000_000_000;
  const next = ensureMatchThreadInList([], 'match-new', {
    senderId: 'sender-1',
    displayName: 'Selin',
    gender: 'female',
    nowMs: now,
  });

  assert.equal(next.length, 1);
  assert.equal(next[0].id, 'match-new');
  assert.equal(next[0].profileId, 'sender-1');
  assert.equal(next[0].displayName, 'Selin');
  assert.equal(next[0].timerStartedAt, null);
  assert.equal(next[0].status, 'active');

  // Does not duplicate if already present
  const unchanged = ensureMatchThreadInList(next, 'match-new', {
    senderId: 'sender-1',
    displayName: 'Different Name',
    nowMs: now,
  });
  assert.strictEqual(unchanged, next);
});
