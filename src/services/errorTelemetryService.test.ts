import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ERROR_DEDUPE_WINDOW_MS,
  ErrorTelemetryLimiter,
  MAX_ERROR_REPORTS_PER_SESSION,
  MAX_ERROR_STACK_LENGTH,
  buildAppErrorPayload,
} from './errorTelemetryService';

describe('errorTelemetryService', () => {
  it('enforces session cap of 5 and 60s deduplication window', () => {
    const limiter = new ErrorTelemetryLimiter();
    const t0 = 1_700_000_000_000;

    assert.equal(limiter.canSend('Crash A', t0), true);
    assert.equal(limiter.canSend('Crash A', t0 + 5_000), false);
    assert.equal(limiter.canSend('Crash A', t0 + ERROR_DEDUPE_WINDOW_MS + 1), true);

    assert.equal(limiter.canSend('Crash B', t0 + 1_000), true);
    assert.equal(limiter.canSend('Crash C', t0 + 2_000), true);
    assert.equal(limiter.canSend('Crash D', t0 + 3_000), true);

    // 5 reports reached — 6th must be dropped
    assert.equal(MAX_ERROR_REPORTS_PER_SESSION, 5);
    assert.equal(limiter.canSend('Crash E', t0 + 4_000), false);
  });

  it('truncates error stack to 2000 chars and scrubs emails/coords', () => {
    const err = new Error('Failure for test@karsilas.app at 38.43621, 27.14284');
    err.stack = 'StackFrame\n'.repeat(400);

    const payload = buildAppErrorPayload({
      error: err,
      rawUserId: '11111111-2222-4333-8444-555555555555',
      route: '/radar',
      userAgent: 'TestAgent/1.0',
    });

    assert.ok(payload.error_stack && payload.error_stack.length <= MAX_ERROR_STACK_LENGTH);
    assert.ok(!payload.error_message.includes('test@karsilas.app'));
    assert.ok(!payload.error_message.includes('38.43621'));
    assert.equal(payload.user_id, '11111111-2222-4333-8444-555555555555');
  });

  it('captures pathname only and strips OAuth/recovery query strings and hash fragments from route', () => {
    const payload = buildAppErrorPayload({
      error: new Error('Auth callback crash'),
      route: '/auth/callback?code=secret_oauth_code#access_token=eyJabc.def.ghi&type=recovery',
      userAgent: 'TestAgent/1.0',
    });

    assert.equal(payload.route, '/auth/callback');
    assert.ok(!payload.route.includes('access_token'));
    assert.ok(!payload.route.includes('secret_oauth_code'));
  });
});
