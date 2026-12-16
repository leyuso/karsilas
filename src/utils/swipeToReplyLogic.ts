/**
 * Pure touch-gesture direction lock & damped drag physics for Swipe-Left-to-Reply
 * on Active Chat message bubbles.
 */

export type SwipeReplyPhase = 'idle' | 'pending' | 'locked' | 'aborted';

/** Horizontal leftward pull required to lock into swipe-to-reply mode (px). */
export const SWIPE_REPLY_LOCK_DX = -10;

/** Horizontal movement must exceed vertical movement by this multiplier to lock. */
export const SWIPE_REPLY_HORIZONTAL_RATIO = 1.3;

/** Vertical movement threshold that aborts horizontal tracking so native scrolling stays smooth. */
export const SWIPE_REPLY_VERTICAL_ABORT_DY = 10;

/** Leftward translation threshold that arms and triggers Reply on release (px). */
export const SWIPE_REPLY_TRIGGER_PX = -48;

/** Maximum clamped leftward translation (px). */
export const SWIPE_REPLY_MAX_TRANSLATE_PX = -68;

/**
 * Computes smoothly damped leftward translation clamped strictly within [-68, 0].
 * Feels 1:1 responsive up to the -48px trigger point, then applies gentle rubber-band
 * resistance up to the -68px clamp.
 */
export function computeDampedSwipeTranslateX(deltaX: number): number {
  if (!Number.isFinite(deltaX) || deltaX >= 0) return 0;

  const pull = Math.abs(deltaX);
  const triggerAbs = Math.abs(SWIPE_REPLY_TRIGGER_PX);
  const maxAbs = Math.abs(SWIPE_REPLY_MAX_TRANSLATE_PX);

  if (pull <= triggerAbs) {
    return -pull;
  }

  const excess = pull - triggerAbs;
  const damped = triggerAbs + excess * 0.35;
  return -Math.min(maxAbs, damped);
}

export interface SwipeReplyMoveEvaluation {
  phase: SwipeReplyPhase;
  translateX: number;
  /** Normalized 0..1 progress toward the -48px trigger threshold. */
  progress: number;
  crossedThreshold: boolean;
}

/**
 * Pure state transition for `onTouchMove` during a potential swipe-left-to-reply gesture.
 * - Never locks when vertical scrolling dominates first (`aborted` immediately).
 * - Only locks when `deltaX < -10` AND `|deltaX| > |deltaY| * 1.3`.
 */
export function evaluateSwipeReplyMove(params: {
  phase: SwipeReplyPhase;
  deltaX: number;
  deltaY: number;
}): SwipeReplyMoveEvaluation {
  const { phase, deltaX, deltaY } = params;

  if (phase === 'idle' || phase === 'aborted') {
    return {
      phase,
      translateX: 0,
      progress: 0,
      crossedThreshold: false,
    };
  }

  const absX = Math.abs(deltaX);
  const absY = Math.abs(deltaY);

  if (phase === 'pending') {
    const isLeftHorizontalLock =
      deltaX < SWIPE_REPLY_LOCK_DX && absX > absY * SWIPE_REPLY_HORIZONTAL_RATIO;

    if (isLeftHorizontalLock) {
      const translateX = computeDampedSwipeTranslateX(deltaX);
      const progress = Math.min(1, Math.abs(translateX) / Math.abs(SWIPE_REPLY_TRIGGER_PX));
      return {
        phase: 'locked',
        translateX,
        progress,
        crossedThreshold: translateX <= SWIPE_REPLY_TRIGGER_PX,
      };
    }

    const verticalDominates =
      absY >= SWIPE_REPLY_VERTICAL_ABORT_DY && absX <= absY * SWIPE_REPLY_HORIZONTAL_RATIO;
    const swipingRight = deltaX > 12;

    if (verticalDominates || swipingRight) {
      return {
        phase: 'aborted',
        translateX: 0,
        progress: 0,
        crossedThreshold: false,
      };
    }

    return {
      phase: 'pending',
      translateX: 0,
      progress: 0,
      crossedThreshold: false,
    };
  }

  // phase === 'locked'
  const translateX = computeDampedSwipeTranslateX(deltaX);
  const progress = Math.min(1, Math.abs(translateX) / Math.abs(SWIPE_REPLY_TRIGGER_PX));
  return {
    phase: 'locked',
    translateX,
    progress,
    crossedThreshold: translateX <= SWIPE_REPLY_TRIGGER_PX,
  };
}
