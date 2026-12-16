import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  SWIPE_REPLY_MAX_TRANSLATE_PX,
  SWIPE_REPLY_TRIGGER_PX,
  computeDampedSwipeTranslateX,
  evaluateSwipeReplyMove,
} from './swipeToReplyLogic';

describe('swipeToReplyLogic — direction lock & damped drag physics', () => {
  it('clamps translation strictly between 0 and -68px with smooth resistance past -48px', () => {
    assert.equal(computeDampedSwipeTranslateX(0), 0);
    assert.equal(computeDampedSwipeTranslateX(25), 0);
    assert.equal(computeDampedSwipeTranslateX(-20), -20);
    assert.equal(computeDampedSwipeTranslateX(-48), SWIPE_REPLY_TRIGGER_PX);

    const pastThreshold = computeDampedSwipeTranslateX(-68);
    assert.ok(pastThreshold < SWIPE_REPLY_TRIGGER_PX);
    assert.ok(pastThreshold > SWIPE_REPLY_MAX_TRANSLATE_PX);

    assert.equal(computeDampedSwipeTranslateX(-250), SWIPE_REPLY_MAX_TRANSLATE_PX);
  });

  it('aborts gesture tracking when vertical scrolling dominates first', () => {
    const verticalFirst = evaluateSwipeReplyMove({
      phase: 'pending',
      deltaX: -6,
      deltaY: 16,
    });
    assert.equal(verticalFirst.phase, 'aborted');
    assert.equal(verticalFirst.translateX, 0);
    assert.equal(verticalFirst.crossedThreshold, false);

    // Once aborted, even a later leftward move stays aborted for that touch
    const laterLeft = evaluateSwipeReplyMove({
      phase: verticalFirst.phase,
      deltaX: -60,
      deltaY: 18,
    });
    assert.equal(laterLeft.phase, 'aborted');
    assert.equal(laterLeft.translateX, 0);
  });

  it('does not lock for slight diagonal or rightward movement', () => {
    const diagonal = evaluateSwipeReplyMove({
      phase: 'pending',
      deltaX: -12,
      deltaY: 12,
    });
    assert.equal(diagonal.phase, 'aborted');
    assert.equal(diagonal.translateX, 0);

    const rightward = evaluateSwipeReplyMove({
      phase: 'pending',
      deltaX: 18,
      deltaY: 2,
    });
    assert.equal(rightward.phase, 'aborted');
    assert.equal(rightward.translateX, 0);
  });

  it('locks into horizontal swipe when deltaX < -10 and |deltaX| > |deltaY| * 1.3 and triggers at -48px', () => {
    const locked = evaluateSwipeReplyMove({
      phase: 'pending',
      deltaX: -16,
      deltaY: 4,
    });
    assert.equal(locked.phase, 'locked');
    assert.equal(locked.translateX, -16);
    assert.equal(locked.crossedThreshold, false);
    assert.ok(locked.progress > 0 && locked.progress < 1);

    const triggered = evaluateSwipeReplyMove({
      phase: locked.phase,
      deltaX: -52,
      deltaY: 8,
    });
    assert.equal(triggered.phase, 'locked');
    assert.ok(triggered.translateX <= SWIPE_REPLY_TRIGGER_PX);
    assert.ok(triggered.translateX >= SWIPE_REPLY_MAX_TRANSLATE_PX);
    assert.equal(triggered.crossedThreshold, true);
    assert.equal(triggered.progress, 1);

    // Pulling back above -48px un-arms threshold before release
    const pulledBack = evaluateSwipeReplyMove({
      phase: triggered.phase,
      deltaX: -24,
      deltaY: 8,
    });
    assert.equal(pulledBack.phase, 'locked');
    assert.equal(pulledBack.translateX, -24);
    assert.equal(pulledBack.crossedThreshold, false);
  });
});
