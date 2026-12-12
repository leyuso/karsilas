import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeSwipeCardTransform,
  shouldDismissOnSwipeRelease,
} from './cardSwipePhysics';

describe('cardSwipePhysics', () => {
  it('dismisses on swipe left past distance threshold or fast flick', () => {
    assert.equal(shouldDismissOnSwipeRelease(-95, -0.1), true);
    assert.equal(shouldDismissOnSwipeRelease(-55, -0.6), true);
    assert.equal(shouldDismissOnSwipeRelease(-40, -0.1), false);
    assert.equal(shouldDismissOnSwipeRelease(120, 0.8), false);
  });

  it('produces natural left rotation, fade, and pass stamp opacity when dragging left', () => {
    const midLeft = computeSwipeCardTransform(-100, false);
    assert.equal(midLeft.translateX, -100);
    assert.ok(midLeft.rotationDeg < -4 && midLeft.rotationDeg >= -14);
    assert.ok(midLeft.opacity < 1 && midLeft.opacity >= 0.55);
    assert.equal(midLeft.passBadgeOpacity, 1);
  });

  it('applies gentle rubber-band resistance when pulled right and exits off-screen when dismissed', () => {
    const pulledRight = computeSwipeCardTransform(100, false);
    assert.equal(pulledRight.translateX, 25);
    assert.equal(pulledRight.passBadgeOpacity, 0);

    const exited = computeSwipeCardTransform(-100, true);
    assert.equal(exited.translateX, -460);
    assert.equal(exited.opacity, 0);
  });
});
