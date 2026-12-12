/**
 * Pure swipe gesture physics & dismiss threshold calculations for the photo-first Radar card.
 */

export const SWIPE_DRAG_START_SLOP_PX = 8;
export const SWIPE_PASS_THRESHOLD_PX = 88;
export const SWIPE_PASS_VELOCITY_PX_MS = -0.45;
export const SWIPE_PASS_MIN_VELOCITY_DX_PX = -48;

export interface SwipeCardVisualTransform {
  translateX: number;
  rotationDeg: number;
  opacity: number;
  passBadgeOpacity: number;
}

/**
 * Determines whether releasing a horizontal drag should dismiss/pass the current card.
 */
export function shouldDismissOnSwipeRelease(dx: number, velocityX: number): boolean {
  if (!Number.isFinite(dx) || !Number.isFinite(velocityX)) return false;
  if (dx <= -SWIPE_PASS_THRESHOLD_PX) return true;
  if (dx <= SWIPE_PASS_MIN_VELOCITY_DX_PX && velocityX <= SWIPE_PASS_VELOCITY_PX_MS) {
    return true;
  }
  return false;
}

/**
 * Computes natural card translation, rotation, opacity fade, and left-swipe indicator
 * opacity for live pointer/touch drag feedback.
 */
export function computeSwipeCardTransform(
  dx: number,
  isExitingLeft: boolean
): SwipeCardVisualTransform {
  if (isExitingLeft) {
    return {
      translateX: -460,
      rotationDeg: -18,
      opacity: 0,
      passBadgeOpacity: 1,
    };
  }

  if (!Number.isFinite(dx) || dx === 0) {
    return {
      translateX: 0,
      rotationDeg: 0,
      opacity: 1,
      passBadgeOpacity: 0,
    };
  }

  if (dx < 0) {
    const absDx = Math.abs(dx);
    return {
      translateX: dx,
      rotationDeg: Math.max(-14, dx * 0.055),
      opacity: Math.max(0.55, 1 - absDx / 360),
      passBadgeOpacity: Math.min(1, Math.max(0, (absDx - 24) / 70)),
    };
  }

  // Gentle rubber-band resistance when pulled right (springs back on release)
  return {
    translateX: Math.min(48, dx * 0.25),
    rotationDeg: Math.min(4, dx * 0.015),
    opacity: 1,
    passBadgeOpacity: 0,
  };
}
