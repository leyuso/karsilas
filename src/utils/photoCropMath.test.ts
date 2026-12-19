import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  PHOTO_CROP_MAX_ZOOM,
  PHOTO_CROP_MIN_ZOOM,
  clampCropOffset,
  clampZoom,
  computeCanvasExportPlan,
  computeCropBounds,
  computePinchZoom,
  computePointerDistance,
  rotateCropClockwise90,
} from './photoCropMath';

describe('photoCropMath — Framing bounds, rotation, pinch-zoom & canvas export geometry', () => {
  it('computes base cover scale and strict no-gap pan bounds for landscape and portrait photos', () => {
    // 1600x800 landscape inside 240x300 (4:5) frame -> height governs baseScale (300/800 = 0.375)
    // Rendered at zoom=1 -> 600x300 -> maxOffsetX = 180, maxOffsetY = 0
    const bounds = computeCropBounds({
      naturalWidth: 1600,
      naturalHeight: 800,
      frameWidth: 240,
      frameHeight: 300,
      rotation: 0,
      zoom: 1,
    });
    assert.equal(bounds.baseScale, 0.375);
    assert.equal(bounds.renderedWidth, 600);
    assert.equal(bounds.renderedHeight, 300);
    assert.equal(bounds.maxOffsetX, 180);
    assert.equal(bounds.maxOffsetY, 0);

    // Extreme pan attempts are clamped strictly within bounds (zero black gaps)
    const clamped = clampCropOffset(
      { x: 999, y: -250 },
      {
        naturalWidth: 1600,
        naturalHeight: 800,
        frameWidth: 240,
        frameHeight: 300,
        rotation: 0,
        zoom: 1,
      }
    );
    assert.deepEqual(clamped, { x: 180, y: 0 });
  });

  it('swaps effective dimensions on 90/270 degree rotation and re-clamps offsets cleanly', () => {
    assert.equal(rotateCropClockwise90(0), 90);
    assert.equal(rotateCropClockwise90(90), 180);
    assert.equal(rotateCropClockwise90(180), 270);
    assert.equal(rotateCropClockwise90(270), 0);

    // 1600x800 rotated 90deg becomes effective 800x1600 inside 240x300 frame
    // Width governs baseScale (240/800 = 0.3), rendered = 240x480 -> maxOffsetX=0, maxOffsetY=90
    const rotated = computeCropBounds({
      naturalWidth: 1600,
      naturalHeight: 800,
      frameWidth: 240,
      frameHeight: 300,
      rotation: 90,
      zoom: 1,
    });
    assert.ok(Math.abs(rotated.baseScale - 0.3) < 1e-6);
    assert.ok(Math.abs(rotated.renderedWidth - 240) < 1e-6);
    assert.ok(Math.abs(rotated.renderedHeight - 480) < 1e-6);
    assert.equal(rotated.maxOffsetX, 0);
    assert.ok(Math.abs(rotated.maxOffsetY - 90) < 1e-6);

    const clampedAfterRotate = clampCropOffset(
      { x: 120, y: -500 },
      {
        naturalWidth: 1600,
        naturalHeight: 800,
        frameWidth: 240,
        frameHeight: 300,
        rotation: 90,
        zoom: 1,
      }
    );
    assert.equal(clampedAfterRotate.x, 0);
    assert.ok(Math.abs(clampedAfterRotate.y + 90) < 1e-6);
  });

  it('clamps zoom and pinch-to-zoom strictly between 1x and 3x', () => {
    assert.equal(clampZoom(0.2), PHOTO_CROP_MIN_ZOOM);
    assert.equal(clampZoom(5.5), PHOTO_CROP_MAX_ZOOM);
    assert.equal(clampZoom(1.75), 1.75);

    const dist = computePointerDistance({ x: 0, y: 0 }, { x: 30, y: 40 });
    assert.equal(dist, 50);
    assert.equal(computePinchZoom(1, 50, 100), 2);
    assert.equal(computePinchZoom(2, 50, 100), PHOTO_CROP_MAX_ZOOM);
    assert.equal(computePinchZoom(1.5, 100, 20), PHOTO_CROP_MIN_ZOOM);
  });

  it('produces proportional 1:1 canvas export geometry matching the preview crop frame', () => {
    // 4:5 card frame (240x300) exported at maxOutputDimension=1080 -> 864x1080
    const plan = computeCanvasExportPlan({
      naturalWidth: 1200,
      naturalHeight: 1500,
      frameWidth: 240,
      frameHeight: 300,
      rotation: 0,
      zoom: 2,
      offsetX: 60,
      offsetY: -40,
      maxOutputDimension: 1080,
    });

    assert.equal(plan.outputWidth, 864);
    assert.equal(plan.outputHeight, 1080);
    assert.ok(Math.abs(plan.pixelRatio - 3.6) < 1e-6);
    assert.ok(Math.abs(plan.drawWidth - 864) < 1e-6);
    assert.ok(Math.abs(plan.drawHeight - 1080) < 1e-6);
    assert.ok(Math.abs(plan.translateX - (432 + 60 * 3.6)) < 1e-6);
    assert.ok(Math.abs(plan.translateY - (540 - 40 * 3.6)) < 1e-6);
    assert.equal(plan.zoom, 2);
    assert.equal(plan.rotationRad, 0);
  });
});
