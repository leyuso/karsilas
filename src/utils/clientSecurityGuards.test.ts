import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CHAT_GAME_SELECT_COLUMNS,
  OWN_PROFILE_SELECT_COLUMNS,
  RATE_LIMIT_COOLDOWN_MESSAGE,
  SAFE_QUERY_LIMITS,
  createInFlightKeyLock,
  createMonotonicRequestTracker,
  isRateLimitError,
  isSelfInteraction,
  sanitizeProfileWritePayload,
} from './clientSecurityGuards';

describe('sanitizeProfileWritePayload', () => {
  const uid = '11111111-1111-4111-8111-111111111111';

  it('strips protected columns and id on update mode while keeping allowlisted editable fields', () => {
    const out = sanitizeProfileWritePayload('update', uid, {
      id: uid,
      display_name: 'Deniz',
      nickname: 'Deniz',
      bio: 'Kahveye varım',
      is_premium: true,
      premium_expires_at: '2099-01-01T00:00:00Z',
      is_test: true,
      is_tester: true,
      city: 'İstanbul',
      district: 'Kadıköy',
      latitude: 41.0,
      longitude: 29.0,
      is_frozen: false,
      birth_date: '1998-05-01',
      unknown_column: 'hack',
    });

    assert.deepEqual(out, {
      display_name: 'Deniz',
      nickname: 'Deniz',
      bio: 'Kahveye varım',
    });
    assert.equal('id' in out, false);
    assert.equal('is_premium' in out, false);
    assert.equal('premium_expires_at' in out, false);
    assert.equal('is_test' in out, false);
    assert.equal('is_tester' in out, false);
    assert.equal('city' in out, false);
    assert.equal('district' in out, false);
    assert.equal('birth_date' in out, false);
    assert.equal('unknown_column' in out, false);
  });

  it('allows birth_date on update mode ONLY when allowInitialBirthDate is true', () => {
    const out = sanitizeProfileWritePayload(
      'update',
      uid,
      { birth_date: '1998-05-01', age: 27, is_premium: true },
      { allowInitialBirthDate: true }
    );
    assert.deepEqual(out, { birth_date: '1998-05-01', age: 27 });
  });

  it('sets id on upsert mode and still strips protected columns', () => {
    const out = sanitizeProfileWritePayload('upsert', uid, {
      id: '22222222-2222-4222-8222-222222222222',
      nickname: 'Mert',
      is_premium: true,
      is_tester: true,
    });
    assert.deepEqual(out, {
      id: uid,
      nickname: 'Mert',
    });
  });
});

describe('isSelfInteraction', () => {
  it('detects matching UUIDs case-insensitively and ignores blanks', () => {
    assert.equal(
      isSelfInteraction(
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA'
      ),
      true
    );
    assert.equal(
      isSelfInteraction(
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
      ),
      false
    );
    assert.equal(isSelfInteraction('', ''), false);
    assert.equal(isSelfInteraction(null, 'abc'), false);
  });
});

describe('isRateLimitError', () => {
  it('detects HTTP 429 status, code 429, and rate-limit RPC error messages', () => {
    assert.equal(isRateLimitError({ status: 429, message: 'Error' }), true);
    assert.equal(isRateLimitError({ code: '429', message: 'Limit' }), true);
    assert.equal(isRateLimitError({ message: 'Too many requests, please slow down' }), true);
    assert.equal(isRateLimitError({ message: 'rate_limit_exceeded' }), true);
    assert.equal(isRateLimitError('HTTP 429 rate limit'), true);
    assert.equal(isRateLimitError({ message: 'Permission denied' }), false);
    assert.equal(isRateLimitError(null), false);
    assert.ok(RATE_LIMIT_COOLDOWN_MESSAGE.length > 10);
  });
});

describe('createMonotonicRequestTracker', () => {
  it('invalidates stale chat load responses when switching matches rapidly', () => {
    const tracker = createMonotonicRequestTracker();
    const chatAReq = tracker.next();
    const chatBReq = tracker.next();
    assert.equal(tracker.isLatest(chatAReq), false);
    assert.equal(tracker.isLatest(chatBReq), true);

    tracker.invalidate();
    assert.equal(tracker.isLatest(chatBReq), false);
  });
});

describe('createInFlightKeyLock', () => {
  it('blocks duplicate rapid taps until released', () => {
    const lock = createInFlightKeyLock();
    assert.equal(lock.acquire('wave:user-1'), true);
    assert.equal(lock.acquire('wave:user-1'), false);
    assert.equal(lock.acquire('wave:user-2'), true);
    assert.equal(lock.isLocked('wave:user-1'), true);

    lock.release('wave:user-1');
    assert.equal(lock.isLocked('wave:user-1'), false);
    assert.equal(lock.acquire('wave:user-1'), true);
  });
});

describe('explicit query columns and limits', () => {
  it('includes all required non-coordinate profile columns and excludes coordinates', () => {
    assert.ok(OWN_PROFILE_SELECT_COLUMNS.includes('id'));
    assert.ok(OWN_PROFILE_SELECT_COLUMNS.includes('show_in_nationwide'));
    assert.ok(OWN_PROFILE_SELECT_COLUMNS.includes('kvkk_accepted_at'));
    assert.equal(OWN_PROFILE_SELECT_COLUMNS.includes('latitude'), false);
    assert.equal(OWN_PROFILE_SELECT_COLUMNS.includes('longitude'), false);
    assert.equal(OWN_PROFILE_SELECT_COLUMNS.includes('location'), false);
  });

  it('defines explicit chat_games columns and finite query limits', () => {
    assert.ok(CHAT_GAME_SELECT_COLUMNS.includes('id'));
    assert.ok(CHAT_GAME_SELECT_COLUMNS.includes('a_submitted'));
    assert.ok(CHAT_GAME_SELECT_COLUMNS.includes('b_submitted'));
    assert.ok(CHAT_GAME_SELECT_COLUMNS.includes('result'));
    assert.ok(SAFE_QUERY_LIMITS.matches > 0 && SAFE_QUERY_LIMITS.matches <= 200);
    assert.ok(SAFE_QUERY_LIMITS.matchMessages > 0 && SAFE_QUERY_LIMITS.matchMessages <= 500);
    assert.ok(SAFE_QUERY_LIMITS.inboxMessages > 0 && SAFE_QUERY_LIMITS.inboxMessages <= 1000);
  });
});
