import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_MEETUP_REQUEST_REJECTED_MESSAGE,
  isMeetupRequestRejectedErrorText,
  isMeetupRequestRejectedStatus,
  parseMeetupRequestRpcPayload,
  resolveMeetupRequestRejectedMessage,
} from './meetupRequestProtection';

test('isMeetupRequestRejectedStatus matches all expected backend rejection statuses', () => {
  for (const s of ['rejected', 'muted', 'blocked', 'request_blocked', 'meetup_blocked', 'REJECTED']) {
    assert.equal(isMeetupRequestRejectedStatus(s), true, `Expected ${s} to match`);
  }
  for (const s of ['sent', 'matched', 'already_sent', 'limit_reached', '', null, undefined]) {
    assert.equal(isMeetupRequestRejectedStatus(s), false);
  }
});

test('isMeetupRequestRejectedErrorText detects thrown Postgres errors and Turkish rejection messages', () => {
  assert.equal(
    isMeetupRequestRejectedErrorText({ message: 'meetup_request_rejections violation for sender' }),
    true
  );
  assert.equal(
    isMeetupRequestRejectedErrorText({ message: 'Sender muted by recipient for meetup requests' }),
    true
  );
  assert.equal(
    isMeetupRequestRejectedErrorText({
      message: 'Bu kullanıcı senden tanışma isteği almak istemiyor.',
    }),
    true
  );
  assert.equal(
    isMeetupRequestRejectedErrorText({ message: 'Daily limit reached' }),
    false
  );
});

test('resolveMeetupRequestRejectedMessage preserves clean Turkish messages and replaces technical SQL noise', () => {
  assert.equal(
    resolveMeetupRequestRejectedMessage('Bu kullanıcı senden tanışma isteği almak istemiyor.'),
    'Bu kullanıcı senden tanışma isteği almak istemiyor.'
  );
  assert.equal(
    resolveMeetupRequestRejectedMessage('Bu kullanıcıya şu an tanışma isteği gönderemezsin.'),
    'Bu kullanıcıya şu an tanışma isteği gönderemezsin.'
  );
  assert.equal(
    resolveMeetupRequestRejectedMessage('ERROR: P0001 meetup_request_rejected'),
    DEFAULT_MEETUP_REQUEST_REJECTED_MESSAGE
  );
  assert.equal(
    resolveMeetupRequestRejectedMessage('sender_muted'),
    DEFAULT_MEETUP_REQUEST_REJECTED_MESSAGE
  );
  assert.equal(
    resolveMeetupRequestRejectedMessage(null),
    DEFAULT_MEETUP_REQUEST_REJECTED_MESSAGE
  );
});

test('parseMeetupRequestRpcPayload parses structured JSON rejection, limit, already_sent, and match responses', () => {
  const rejectedJson = parseMeetupRequestRpcPayload({
    ok: false,
    status: 'rejected',
    message: 'Bu kullanıcı senden tanışma isteği almak istemiyor.',
  });
  assert.equal(rejectedJson.isRejected, true);
  assert.equal(rejectedJson.isFailure, true);
  assert.equal(rejectedJson.isAlreadySent, false);
  assert.equal(rejectedJson.matched, false);
  assert.equal(rejectedJson.message, 'Bu kullanıcı senden tanışma isteği almak istemiyor.');

  const mutedWithoutOkFalse = parseMeetupRequestRpcPayload({
    status: 'muted',
    message: 'sender_muted',
  });
  assert.equal(mutedWithoutOkFalse.isRejected, true);
  assert.equal(mutedWithoutOkFalse.isFailure, true);

  const blockedPayload = parseMeetupRequestRpcPayload({
    ok: false,
    status: 'blocked',
  });
  assert.equal(blockedPayload.isRejected, true);
  assert.equal(blockedPayload.isFailure, true);

  const limitPayload = parseMeetupRequestRpcPayload({
    ok: false,
    status: 'limit_reached',
    message: 'Günlük limite ulaştın.',
  });
  assert.equal(limitPayload.isLimitReached, true);
  assert.equal(limitPayload.isRejected, false);
  assert.equal(limitPayload.isFailure, true);

  const matchedPayload = parseMeetupRequestRpcPayload({
    ok: true,
    status: 'matched',
    matched: true,
    match_id: 'match-123',
  });
  assert.equal(matchedPayload.isFailure, false);
  assert.equal(matchedPayload.isRejected, false);
  assert.equal(matchedPayload.matched, true);
  assert.equal(matchedPayload.matchId, 'match-123');
});
