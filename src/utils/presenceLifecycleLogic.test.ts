import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  PRESENCE_ONLINE_THROTTLE_MS,
  isEndedMatchErrorText,
  shouldSendOnlinePresenceHeartbeat,
} from './presenceLifecycleLogic';

describe('presenceLifecycleLogic', () => {
  it('throttles online presence heartbeats to at most once every 30s', () => {
    const t0 = 1_700_000_000_000;
    assert.equal(PRESENCE_ONLINE_THROTTLE_MS, 30_000);
    assert.equal(shouldSendOnlinePresenceHeartbeat(null, t0), true);
    assert.equal(shouldSendOnlinePresenceHeartbeat(t0, t0 + 5_000), false);
    assert.equal(shouldSendOnlinePresenceHeartbeat(t0, t0 + 29_999), false);
    assert.equal(shouldSendOnlinePresenceHeartbeat(t0, t0 + 30_000), true);
    assert.equal(shouldSendOnlinePresenceHeartbeat(t0, t0 + 60_000), true);
  });

  it('detects ended/expired match error messages cleanly', () => {
    assert.equal(isEndedMatchErrorText('Match has expired'), true);
    assert.equal(isEndedMatchErrorText('Bu sohbet sona erdi.'), true);
    assert.equal(isEndedMatchErrorText('Sohbetin süresi doldu.'), true);
    assert.equal(isEndedMatchErrorText('Bağlantı zaman aşımı'), false);
    assert.equal(isEndedMatchErrorText(null), false);
  });
});
