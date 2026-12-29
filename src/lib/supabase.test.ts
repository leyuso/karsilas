import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SUPABASE_FETCH_TIMEOUT_MS,
  createTimeoutFetch,
} from './supabase';

test('DEFAULT_SUPABASE_FETCH_TIMEOUT_MS is 15 seconds', () => {
  assert.equal(DEFAULT_SUPABASE_FETCH_TIMEOUT_MS, 15_000);
});

test('createTimeoutFetch aborts hung requests after the configured timeout', async () => {
  let receivedSignal: AbortSignal | undefined;

  const slowFetch: typeof fetch = (_input, init) => {
    receivedSignal = init?.signal ?? undefined;
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        reject(init.signal?.reason ?? new Error('aborted'));
      });
    });
  };

  const wrapped = createTimeoutFetch(slowFetch, 35);
  await assert.rejects(() => wrapped('https://example.supabase.co/rest/v1/profiles'), /timed out/i);
  assert.equal(receivedSignal?.aborted, true);
});

test('createTimeoutFetch preserves caller-provided AbortSignal cancellation', async () => {
  const callerController = new AbortController();
  const customReason = new Error('caller_cancelled');

  const hangingFetch: typeof fetch = (_input, init) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        reject(init.signal?.reason ?? new Error('aborted'));
      });
    });

  const wrapped = createTimeoutFetch(hangingFetch, 5_000);
  const reqPromise = wrapped('https://example.supabase.co/rest/v1/matches', {
    signal: callerController.signal,
  });

  setTimeout(() => callerController.abort(customReason), 15);
  await assert.rejects(() => reqPromise, (err) => err === customReason);
});

test('createTimeoutFetch bypasses timeout wrapper for keepalive: true requests', async () => {
  let seenSignal: AbortSignal | null | undefined;
  let seenKeepalive: boolean | undefined;

  const mockFetch: typeof fetch = async (_input, init) => {
    seenSignal = init?.signal;
    seenKeepalive = init?.keepalive;
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  const wrapped = createTimeoutFetch(mockFetch, 10);
  const res = await wrapped('https://example.supabase.co/rest/v1/rpc/set_active_chat_screen', {
    method: 'POST',
    keepalive: true,
  });

  assert.equal(res.status, 200);
  assert.equal(seenKeepalive, true);
  assert.equal(seenSignal, undefined);
});

test('createTimeoutFetch resolves normally before timeout without aborting', async () => {
  let seenSignal: AbortSignal | null | undefined;

  const fastFetch: typeof fetch = async (_input, init) => {
    seenSignal = init?.signal;
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  const wrapped = createTimeoutFetch(fastFetch, 500);
  const res = await wrapped('https://example.supabase.co/rest/v1/profiles');

  assert.equal(res.status, 200);
  assert.equal(seenSignal?.aborted, false);
});
