/**
 * Pure framing, bounds-clamping, pinch-zoom, rotation, and canvas export math
 * for the reusable Profile Photo Crop & Adjust Modal.
 *
 * Guarantees the rotated & zoomed image ALWAYS covers 100% of the crop frame
 * with zero black gaps and zero aspect-ratio distortion.
 */

export const PHOTO_CROP_MIN_ZOOM = 1;
export const PHOTO_CROP_MAX_ZOOM = 3;
export const PHOTO_CROP_DEFAULT_MAX_OUTPUT_PX = 1080;

export type PhotoCropRotation = 0 | 90 | 180 | 270;

export interface PhotoCropFrameMetrics {
  naturalWidth: number;
  naturalHeight: number;
  frameWidth: number;
  frameHeight: number;
  rotation: PhotoCropRotation;
  zoom: number;
}

export interface PhotoCropBounds {
  baseScale: number;
  renderedWidth: number;
  renderedHeight: number;
  maxOffsetX: number;
  maxOffsetY: number;
}

export interface PhotoCropCanvasPlan {
  outputWidth: number;
  outputHeight: number;
  pixelRatio: number;
  translateX: number;
  translateY: number;
  drawWidth: number;
  drawHeight: number;
  rotationRad: number;
  zoom: number;
}

export function clampZoom(
  zoom: number,
  minZoom: number = PHOTO_CROP_MIN_ZOOM,
  maxZoom: number = PHOTO_CROP_MAX_ZOOM
): number {
  if (!Number.isFinite(zoom)) return minZoom;
  return Math.min(maxZoom, Math.max(minZoom, zoom));
}

export function normalizeCropRotation(deg: number): PhotoCropRotation {
  if (!Number.isFinite(deg)) return 0;
  const snapped = Math.round(deg / 90) * 90;
  const mod = ((snapped % 360) + 360) % 360;
  if (mod === 90 || mod === 180 || mod === 270) return mod;
  return 0;
}

export function rotateCropClockwise90(current: PhotoCropRotation): PhotoCropRotation {
  return normalizeCropRotation(current + 90);
}

/**
 * Computes effective rotated dimensions, base cover scale (minimum scale at zoom=1 so the
 * image fills the crop frame completely with no empty edges), and maximum allowed pan offsets.
 */
export function computeCropBounds(metrics: PhotoCropFrameMetrics): PhotoCropBounds {
  const safeNatW = Math.max(1, metrics.naturalWidth);
  const safeNatH = Math.max(1, metrics.naturalHeight);
  const safeFrameW = Math.max(1, metrics.frameWidth);
  const safeFrameH = Math.max(1, metrics.frameHeight);
  const safeZoom = clampZoom(metrics.zoom);

  const isQuarterTurn = metrics.rotation === 90 || metrics.rotation === 270;
  const effectiveW = isQuarterTurn ? safeNatH : safeNatW;
  const effectiveH = isQuarterTurn ? safeNatW : safeNatH;

  const baseScale = Math.max(safeFrameW / effectiveW, safeFrameH / effectiveH);
  const renderedWidth = effectiveW * baseScale * safeZoom;
  const renderedHeight = effectiveH * baseScale * safeZoom;

  const maxOffsetX = Math.max(0, (renderedWidth - safeFrameW) / 2);
  const maxOffsetY = Math.max(0, (renderedHeight - safeFrameH) / 2);

  return {
    baseScale,
    renderedWidth,
    renderedHeight,
    maxOffsetX,
    maxOffsetY,
  };
}

/**
 * Clamps pan offsets strictly within `[-maxOffsetX, +maxOffsetX]` and `[-maxOffsetY, +maxOffsetY]`
 * so the image always covers the crop frame without gaps.
 */
export function clampCropOffset(
  offset: { x: number; y: number },
  metrics: PhotoCropFrameMetrics
): { x: number; y: number } {
  const { maxOffsetX, maxOffsetY } = computeCropBounds(metrics);
  const rawX = Number.isFinite(offset.x) ? offset.x : 0;
  const rawY = Number.isFinite(offset.y) ? offset.y : 0;

  const clampedX = Math.min(maxOffsetX, Math.max(-maxOffsetX, rawX));
  const clampedY = Math.min(maxOffsetY, Math.max(-maxOffsetY, rawY));

  return {
    x: clampedX === 0 ? 0 : clampedX,
    y: clampedY === 0 ? 0 : clampedY,
  };
}

/**
 * Computes Euclidean distance between two touch/pointer coordinates for pinch-to-zoom.
 */
export function computePointerDistance(
  p1: { x: number; y: number },
  p2: { x: number; y: number }
): number {
  return Math.hypot(p2.x - p1.x, p2.y - p1.y);
}

/**
 * Computes the clamped next zoom factor from a pinch gesture.
 */
export function computePinchZoom(
  startZoom: number,
  startDistance: number,
  currentDistance: number
): number {
  if (!Number.isFinite(startDistance) || startDistance <= 1) {
    return clampZoom(startZoom);
  }
  if (!Number.isFinite(currentDistance) || currentDistance <= 0) {
    return clampZoom(startZoom);
  }
  return clampZoom(startZoom * (currentDistance / startDistance));
}

/**
 * Builds the exact HTMLCanvasElement export transform plan matching the CSS preview 1:1.
 */
export function computeCanvasExportPlan(
  metrics: PhotoCropFrameMetrics & {
    offsetX: number;
    offsetY: number;
    maxOutputDimension?: number;
  }
): PhotoCropCanvasPlan {
  const safeFrameW = Math.max(1, metrics.frameWidth);
  const safeFrameH = Math.max(1, metrics.frameHeight);
  const maxDim = Math.max(128, metrics.maxOutputDimension ?? PHOTO_CROP_DEFAULT_MAX_OUTPUT_PX);

  const aspect = safeFrameW / safeFrameH;
  const outputWidth = aspect >= 1 ? maxDim : Math.round(maxDim * aspect);
  const outputHeight = aspect >= 1 ? Math.round(maxDim / aspect) : maxDim;
  const pixelRatio = outputWidth / safeFrameW;

  const safeZoom = clampZoom(metrics.zoom);
  const bounds = computeCropBounds({ ...metrics, zoom: safeZoom });
  const clamped = clampCropOffset(
    { x: metrics.offsetX, y: metrics.offsetY },
    { ...metrics, zoom: safeZoom }
  );

  return {
    outputWidth,
    outputHeight,
    pixelRatio,
    translateX: outputWidth / 2 + clamped.x * pixelRatio,
    translateY: outputHeight / 2 + clamped.y * pixelRatio,
    drawWidth: Math.max(1, metrics.naturalWidth) * bounds.baseScale * pixelRatio,
    drawHeight: Math.max(1, metrics.naturalHeight) * bounds.baseScale * pixelRatio,
    rotationRad: (metrics.rotation * Math.PI) / 180,
    zoom: safeZoom,
  };
}
