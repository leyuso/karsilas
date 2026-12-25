import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  getServerClockOffsetMs,
  getServerNowMs,
  hydrateServerClockOffset,
  resetServerClock,
  syncServerClock,
} from './serverClock';

describe('serverClock', () => {
  beforeEach(() => {
    resetServerClock();
  });

  it('computes clockOffsetMs = Date.parse(server_time) - Date.now() and shifts getServerNowMs', () => {
    const clientNow = 1_700_000_000_000;
    const serverIso = new Date(clientNow + 45_000).toISOString();

    const offset = syncServerClock(serverIso, clientNow);
    assert.equal(offset, 45_000);
    assert.equal(getServerClockOffsetMs(), 45_000);
    assert.equal(getServerNowMs(clientNow + 1_000), clientNow + 46_000);
  });

  it('handles negative clock skew (client ahead of server)', () => {
    const clientNow = 1_700_000_120_000;
    const serverIso = new Date(clientNow - 120_000).toISOString();

    syncServerClock(serverIso, clientNow);
    assert.equal(getServerClockOffsetMs(), -120_000);
    assert.equal(getServerNowMs(clientNow), clientNow - 120_000);
  });

  it('ignores malformed server_time without corrupting existing offset', () => {
    const clientNow = 1_700_000_000_000;
    syncServerClock(new Date(clientNow + 10_000).toISOString(), clientNow);
    syncServerClock('not-a-timestamp', clientNow);
    syncServerClock(null, clientNow);
    assert.equal(getServerClockOffsetMs(), 10_000);
  });

  it('hydrates and resets clock offset cleanly', () => {
    hydrateServerClockOffset(-8_500);
    assert.equal(getServerClockOffsetMs(), -8_500);
    resetServerClock();
    assert.equal(getServerClockOffsetMs(), 0);
  });
});
