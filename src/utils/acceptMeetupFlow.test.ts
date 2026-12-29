import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_ACCEPT_MEETUP_ERROR,
  buildChatListRouteUrl,
  buildChatRouteUrl,
  ensureAcceptedMatchInList,
  isMatchRowActive,
  isMatchThreadTimerExpired,
  parseAcceptMeetupResponse,
  parseNullableTimestampMs,
} from './acceptMeetupFlow';
import type { MatchThread } from '../types/radar';

test('parseAcceptMeetupResponse accepts valid { success: true, match_id } payload', () => {
  const res = parseAcceptMeetupResponse(
    { success: true, match_id: 'match-123', message: 'Sohbet açıldı' },
    null
  );
  assert.deepEqual(res, {
    ok: true,
    matchId: 'match-123',
    message: 'Sohbet açıldı',
  });
});

test('parseAcceptMeetupResponse supports single-row array RPC return', () => {
  const res = parseAcceptMeetupResponse(
    [{ success: true, match_id: 'match-arr-1' }],
    null
  );
  assert.equal(res.ok, true);
  assert.equal(res.matchId, 'match-arr-1');
});

test('parseAcceptMeetupResponse rejects transport/RPC error even if data is present and sanitizes raw RLS/SQL text', () => {
  const res = parseAcceptMeetupResponse(
    { success: true, match_id: 'match-123' },
    { message: 'RLS policy violation' }
  );
  assert.equal(res.ok, false);
  assert.equal(res.matchId, undefined);
  assert.equal(res.error, 'Bu işlem için yetkin bulunmuyor.');

  const sqlRes = parseAcceptMeetupResponse(
    null,
    { message: 'permission denied for table radar_locations (42501)' }
  );
  assert.equal(sqlRes.ok, false);
  assert.equal(sqlRes.error, 'Bu işlem için yetkin bulunmuyor.');

  const constraintRes = parseAcceptMeetupResponse(
    null,
    { message: 'duplicate key value violates unique constraint "radar_skips_pkey" (23505)' }
  );
  assert.equal(constraintRes.ok, false);
  assert.equal(constraintRes.error, DEFAULT_ACCEPT_MEETUP_ERROR);
});

test('parseAcceptMeetupResponse rejects success: false and surfaces server message', () => {
  const res = parseAcceptMeetupResponse(
    { success: false, message: 'Bu istek artık geçerli değil.' },
    null
  );
  assert.equal(res.ok, false);
  assert.equal(res.matchId, undefined);
  assert.equal(res.error, 'Bu istek artık geçerli değil.');
});

test('parseAcceptMeetupResponse rejects missing or blank match_id', () => {
  const missing = parseAcceptMeetupResponse({ success: true }, null);
  assert.equal(missing.ok, false);
  assert.equal(missing.error, DEFAULT_ACCEPT_MEETUP_ERROR);

  const blank = parseAcceptMeetupResponse(
    { success: true, match_id: '   ', message: 'Eşleşme oluşturulamadı.' },
    null
  );
  assert.equal(blank.ok, false);
  assert.equal(blank.error, 'Eşleşme oluşturulamadı.');
});

test('parseNullableTimestampMs preserves null and never coerces null to 1970 epoch', () => {
  assert.equal(parseNullableTimestampMs(null), null);
  assert.equal(parseNullableTimestampMs('   '), null);
  assert.equal(parseNullableTimestampMs(undefined), undefined);
  assert.equal(parseNullableTimestampMs('not-a-date'), undefined);

  const iso = '2026-12-22T12:00:00.000Z';
  assert.equal(parseNullableTimestampMs(iso), Date.parse(iso));
  assert.equal(parseNullableTimestampMs(1700000000000), 1700000000000);
});

test('isMatchRowActive treats reopened/new matches with expires_at: null as active', () => {
  const now = Date.parse('2026-12-22T12:00:00.000Z');

  // Reopened match via get_my_active_matches: expires_at is null, timer_started_at is null
  assert.equal(
    isMatchRowActive(
      {
        match_id: 'm-reopened',
        other_user_id: 'u-other',
        status: 'active',
        timer_started_at: null,
        expires_at: null,
      },
      'u-me',
      now
    ),
    true
  );

  // Even if timer_started_at were set, expires_at: null must NEVER be treated as 1970 expired
  assert.equal(
    isMatchRowActive(
      {
        id: 'm-null-exp',
        user_a: 'u-me',
        user_b: 'u-other',
        status: 'active',
        timer_started_at: '2026-12-22T11:55:00.000Z',
        expires_at: null,
      },
      'u-me',
      now
    ),
    true
  );

  // Expired match with past expires_at and non-null timer_started_at
  assert.equal(
    isMatchRowActive(
      {
        id: 'm-expired',
        user_a: 'u-me',
        user_b: 'u-other',
        status: 'active',
        timer_started_at: '2026-12-22T11:40:00.000Z',
        expires_at: '2026-12-22T11:50:00.000Z',
      },
      'u-me',
      now
    ),
    false
  );

  // Explicitly expired status or soft-deleted by current user
  assert.equal(
    isMatchRowActive(
      {
        id: 'm-status-exp',
        user_a: 'u-me',
        user_b: 'u-other',
        status: 'expired',
        expires_at: null,
      },
      'u-me',
      now
    ),
    false
  );
  assert.equal(
    isMatchRowActive(
      {
        id: 'm-deleted-b',
        user_a: 'u-other',
        user_b: 'u-me',
        status: 'active',
        expires_at: null,
        deleted_by_b_at: '2026-12-22T11:00:00.000Z',
      },
      'u-me',
      now
    ),
    false
  );
});

test('isMatchThreadTimerExpired treats expiresAt: null as active, never expired', () => {
  const now = 1_800_000_000_000;
  assert.equal(
    isMatchThreadTimerExpired({ status: 'active', timerStartedAt: null, expiresAt: null }, now),
    false
  );
  assert.equal(
    isMatchThreadTimerExpired(
      { status: 'active', timerStartedAt: now - 10_000, expiresAt: null },
      now
    ),
    false
  );
  assert.equal(
    isMatchThreadTimerExpired(
      { status: 'active', timerStartedAt: null, expiresAt: now - 5_000 },
      now
    ),
    false
  );
  assert.equal(
    isMatchThreadTimerExpired(
      { status: 'active', timerStartedAt: now - 600_000, expiresAt: now - 1 },
      now
    ),
    true
  );
  assert.equal(
    isMatchThreadTimerExpired({ status: 'expired', timerStartedAt: null, expiresAt: null }, now),
    true
  );
});

test('buildChatRouteUrl writes ?tab=chat&match=<id> and cleans legacy chat/matchId params', () => {
  assert.equal(
    buildChatRouteUrl('https://karsilas.app/?chat=old&foo=1', 'match-xyz'),
    '/?foo=1&tab=chat&match=match-xyz'
  );
  assert.equal(
    buildChatRouteUrl('https://karsilas.app/', 'match-abc'),
    '/?tab=chat&match=match-abc'
  );
});

test('buildChatListRouteUrl strips match/matchId/chat params and returns /?tab=chat deterministically', () => {
  assert.equal(
    buildChatListRouteUrl('https://karsilas.app/?tab=chat&match=match-xyz'),
    '/?tab=chat'
  );
  assert.equal(
    buildChatListRouteUrl('https://karsilas.app/?tab=chat&matchId=m1&chat=m2&foo=1#top'),
    '/?tab=chat&foo=1#top'
  );
  assert.equal(buildChatListRouteUrl('https://karsilas.app/'), '/?tab=chat');
});

test('ensureAcceptedMatchInList revives cached expired match or inserts active placeholder with expiresAt: null', () => {
  const baseMatch: MatchThread = {
    id: 'm-1',
    profileId: 'p-1',
    displayName: 'Deniz',
    avatarSrc: '/a.png',
    intent: 'coffee',
    quotedLiveNote: '',
    createdAt: 1000,
    timerStartedAt: 2000,
    expiresAt: 3000,
    status: 'expired',
    extendedOnce: true,
    extensionRequestedBy: 'p-1',
    unreadCount: 0,
    messages: [],
    anomalyWarningActive: false,
  };

  const revived = ensureAcceptedMatchInList([baseMatch], {
    matchId: 'm-1',
    profileId: 'p-1',
    displayName: 'Deniz',
    avatarSrc: '/a.png',
  });
  assert.equal(revived[0].status, 'active');
  assert.equal(revived[0].timerStartedAt, null);
  assert.equal(revived[0].expiresAt, null);
  assert.equal(revived[0].extendedOnce, false);

  const inserted = ensureAcceptedMatchInList([], {
    matchId: 'm-2',
    profileId: 'p-2',
    displayName: 'Ege',
    avatarSrc: '/b.png',
    nowMs: 5000,
  });
  assert.equal(inserted.length, 1);
  assert.equal(inserted[0].id, 'm-2');
  assert.equal(inserted[0].expiresAt, null);
  assert.equal(inserted[0].timerStartedAt, null);
  assert.equal(inserted[0].status, 'active');
});

test('chat timer, purge, clamp, and circular countdown treat expiresAt: null as active/waiting', async () => {
  const { evaluateChatTimerState } = await import('../services/chatV2Service');
  const { clampMatchToEphemeralWindow, purgeExpiredMatches } = await import(
    '../services/radarService'
  );
  const { computeRemainingChatSeconds } = await import('./circularChatTimerLogic');

  const now = Date.parse('2026-12-22T12:00:00.000Z');
  const reopenedMatch: MatchThread = {
    id: 'm-reopen-null',
    profileId: 'u-2',
    displayName: 'Can',
    avatarSrc: '/a.png',
    intent: 'coffee',
    quotedLiveNote: '',
    createdAt: now - 3 * 24 * 60 * 60 * 1000, // old created_at from previous match
    timerStartedAt: null,
    expiresAt: null,
    status: 'active',
    extendedOnce: false,
    extensionRequestedBy: null,
    unreadCount: 0,
    messages: [],
    anomalyWarningActive: false,
  };

  const timerSnap = evaluateChatTimerState(reopenedMatch, 'u-1', now);
  assert.equal(timerSnap.phase, 'waiting_for_partner');
  assert.equal(timerSnap.formattedTime, '10:00');

  // Even if timerStartedAt were set while expiresAt is still null, never mark expired
  const timerSnapWithStart = evaluateChatTimerState(
    { ...reopenedMatch, timerStartedAt: now - 5000, expiresAt: null },
    'u-1',
    now
  );
  assert.equal(timerSnapWithStart.phase, 'waiting_for_partner');

  const purged = purgeExpiredMatches([reopenedMatch], now);
  assert.equal(purged.activeMatches.length, 1);
  assert.equal(purged.purgedMatchIds.length, 0);

  const clamped = clampMatchToEphemeralWindow(reopenedMatch, now);
  assert.equal(clamped.expiresAt, null);

  const countdown = computeRemainingChatSeconds({
    expiresAt: null,
    timerStartedAt: now - 5000,
    nowMs: now,
  });
  assert.equal(countdown.isWaiting, true);
  assert.equal(countdown.remainingSeconds, 600);
});

test('parseNullableTimestampMs parses Postgres space-separated timestamps with +00 offset', () => {
  const parsed = parseNullableTimestampMs('2026-12-22 12:00:00.123456+00');
  assert.equal(parsed, Date.parse('2026-12-22T12:00:00.123456+00:00'));
});

test('parseJoinMatchChatPayload parses full join_match_chat response and rejects ok: false', async () => {
  const { parseJoinMatchChatPayload } = await import('./acceptMeetupFlow');

  const okRes = parseJoinMatchChatPayload(
    {
      ok: true,
      both_joined: true,
      user_a_joined_at: '2026-12-22T12:00:00.000Z',
      user_b_joined_at: '2026-12-22T12:00:36.000Z',
      timer_started_at: '2026-12-22T12:00:36.000Z',
      expires_at: '2026-12-22T12:10:36.000Z',
      extended_once: false,
      extension_requested_by: null,
    },
    null
  );
  assert.equal(okRes.ok, true);
  assert.equal(okRes.bothJoined, true);
  assert.equal(okRes.timerStartedAt, Date.parse('2026-12-22T12:00:36.000Z'));
  assert.equal(okRes.expiresAt, Date.parse('2026-12-22T12:10:36.000Z'));
  assert.equal(okRes.userAJoinedAt, Date.parse('2026-12-22T12:00:00.000Z'));
  assert.equal(okRes.userBJoinedAt, Date.parse('2026-12-22T12:00:36.000Z'));

  const failRes = parseJoinMatchChatPayload(
    { ok: false, message: 'Sohbet bulunamadı.' },
    null
  );
  assert.equal(failRes.ok, false);
  assert.equal(failRes.error, 'Sohbet bulunamadı.');
  assert.equal(failRes.timerStartedAt, undefined);
});

test('mergeMatchTimerFields never overwrites non-null timerStartedAt with null/undefined on stale refresh', async () => {
  const { mergeMatchTimerFields } = await import('./acceptMeetupFlow');

  const startedAt = Date.parse('2026-12-22T12:00:36.000Z');
  const expiresAt = Date.parse('2026-12-22T12:10:36.000Z');
  const extendedExpiresAt = Date.parse('2026-12-22T12:20:36.000Z');

  // Racing stale list refresh returns timer_started_at: null / undefined after join_match_chat started timer
  const afterStaleNull = mergeMatchTimerFields(
    { status: 'active', timerStartedAt: startedAt, expiresAt, extendedOnce: false, extensionRequestedBy: null },
    { status: 'active', timerStartedAt: null, expiresAt: null, extendedOnce: false, extensionRequestedBy: null }
  );
  assert.equal(afterStaleNull.timerStartedAt, startedAt);
  assert.equal(afterStaleNull.expiresAt, expiresAt);

  const afterStaleUndefined = mergeMatchTimerFields(
    { status: 'active', timerStartedAt: startedAt, expiresAt, extendedOnce: false, extensionRequestedBy: 'u-a' },
    { status: 'active', timerStartedAt: undefined, expiresAt: undefined }
  );
  assert.equal(afterStaleUndefined.timerStartedAt, startedAt);
  assert.equal(afterStaleUndefined.expiresAt, expiresAt);
  assert.equal(afterStaleUndefined.extensionRequestedBy, 'u-a');

  // Legitimate server update (e.g., +10 min extension) updates expiresAt and extendedOnce
  const afterExtend = mergeMatchTimerFields(
    { status: 'active', timerStartedAt: startedAt, expiresAt, extendedOnce: false, extensionRequestedBy: 'u-a' },
    { status: 'active', timerStartedAt: startedAt, expiresAt: extendedExpiresAt, extendedOnce: true, extensionRequestedBy: null }
  );
  assert.equal(afterExtend.timerStartedAt, startedAt);
  assert.equal(afterExtend.expiresAt, extendedExpiresAt);
  assert.equal(afterExtend.extendedOnce, true);
  assert.equal(afterExtend.extensionRequestedBy, null);

  // Reopened match (expired -> active) resets cleanly to waiting state (null)
  const afterReopen = mergeMatchTimerFields(
    { status: 'expired', timerStartedAt: startedAt, expiresAt, extendedOnce: true, extensionRequestedBy: 'u-a' },
    { status: 'active', timerStartedAt: null, expiresAt: null, extendedOnce: false, extensionRequestedBy: null }
  );
  assert.equal(afterReopen.status, 'active');
  assert.equal(afterReopen.timerStartedAt, null);
  assert.equal(afterReopen.expiresAt, null);
  assert.equal(afterReopen.extendedOnce, false);
});
