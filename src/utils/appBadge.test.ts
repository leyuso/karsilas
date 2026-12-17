import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  clearAppBadge,
  computeTotalUnreadBadgeCount,
  syncAppBadge,
  type BadgingNavigator,
} from './appBadge';

describe('appBadge', () => {
  it('computes safe non-negative integer total unread badge counts', () => {
    assert.equal(computeTotalUnreadBadgeCount(0, 0), 0);
    assert.equal(computeTotalUnreadBadgeCount(2, 3), 5);
    assert.equal(computeTotalUnreadBadgeCount(-4, 2.9), 2);
    assert.equal(computeTotalUnreadBadgeCount(Number.NaN, Number.POSITIVE_INFINITY), 0);
  });

  it('calls setAppBadge when totalUnread > 0 and clearAppBadge when totalUnread === 0', async () => {
    const calls: Array<{ method: 'set' | 'clear'; arg?: number }> = [];
    const mockNav: BadgingNavigator = {
      setAppBadge: async (n?: number) => {
        calls.push({ method: 'set', arg: n });
      },
      clearAppBadge: async () => {
        calls.push({ method: 'clear' });
      },
    };

    const r1 = await syncAppBadge(4, mockNav);
    const r2 = await syncAppBadge(0, mockNav);
    const r3 = await clearAppBadge(mockNav);

    assert.equal(r1, 'set');
    assert.equal(r2, 'cleared');
    assert.equal(r3, 'cleared');
    assert.deepEqual(calls, [
      { method: 'set', arg: 4 },
      { method: 'clear' },
      { method: 'clear' },
    ]);
  });

  it('handles unsupported browsers and thrown Badging API errors without crashing', async () => {
    assert.equal(await syncAppBadge(3, {}), 'unsupported');
    assert.equal(await clearAppBadge({}), 'unsupported');
    assert.equal(await syncAppBadge(3, null), 'unsupported');

    const throwingNav: BadgingNavigator = {
      setAppBadge: async () => {
        throw new Error('NotAllowedError');
      },
      clearAppBadge: async () => {
        throw new Error('SecurityError');
      },
    };

    assert.equal(await syncAppBadge(2, throwingNav), 'unsupported');
    assert.equal(await clearAppBadge(throwingNav), 'unsupported');
  });
});
