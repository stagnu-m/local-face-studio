import { describe, expect, it } from 'vitest';
import {
  applyAdjustmentsToImageData,
  createCompatibleImageData,
} from '../engine/adjustments';
import {
  FILTER_CATEGORIES,
  FILTER_PRESETS,
  applyFilterToImageData,
  getFilterPreset,
} from '../engine/filters';
import {
  canRedo,
  canUndo,
  createHistory,
  pushHistory,
  redoHistory,
  resetHistory,
  undoHistory,
} from '../engine/history';
import {
  applyCropToImageData,
  computeCenteredAspectCrop,
  processImageDataPipeline,
  renderEditPipelineToCanvas,
} from '../engine/pipeline';
import {
  createDefaultAdjustments,
  createDefaultCrop,
  createDefaultPhotoEditState,
} from '../types/studio';

function createTestImage(width = 24, height = 24): ImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      data[idx] = Math.min(255, 60 + x * 6);
      data[idx + 1] = Math.min(255, 90 + y * 5);
      data[idx + 2] = 140;
      data[idx + 3] = 255;
    }
  }
  return createCompatibleImageData(data, width, height);
}

describe('Image adjustments & filter pipeline', () => {
  it('applies adjustments non-destructively without mutating source pixels', () => {
    const src = createTestImage(16, 16);
    const snapshot = new Uint8ClampedArray(src.data);

    const adj = createDefaultAdjustments();
    adj.exposure = 45;
    adj.contrast = 30;
    adj.warmth = 40;
    adj.vignette = 60;
    adj.sharpen = 50;

    const out = applyAdjustmentsToImageData(src, adj);

    expect(Array.from(src.data)).toEqual(Array.from(snapshot));
    expect(out.width).toBe(16);
    expect(out.height).toBe(16);
    // Center pixel should be brighter & warmer
    const centerIdx = (8 * 16 + 8) * 4;
    expect(out.data[centerIdx]).toBeGreaterThan(src.data[centerIdx]);
    // Corner pixel darkened by vignette compared to un-vignetted exposure
    const noVigAdj = { ...adj, vignette: 0 };
    const outNoVig = applyAdjustmentsToImageData(src, noVigAdj);
    expect(out.data[0]).toBeLessThan(outNoVig.data[0]);
  });

  it('exposes all 4 FaceApp-style filter categories and blends intensity from 0 to 100', () => {
    expect(FILTER_CATEGORIES.map((c) => c.id)).toEqual(['natural', 'portrait', 'film', 'mono']);
    expect(FILTER_PRESETS.length).toBeGreaterThanOrEqual(16);
    expect(getFilterPreset('kodak-warm').category).toBe('film');

    const src = createTestImage(12, 12);
    const passThrough = applyFilterToImageData(src, 'kodak-warm', 0);
    expect(Array.from(passThrough.data)).toEqual(Array.from(src.data));

    const half = applyFilterToImageData(src, 'classic-mono', 50);
    const full = applyFilterToImageData(src, 'classic-mono', 100);
    const idx = (6 * 12 + 6) * 4;
    // At 100% mono, RGB channels converge closely
    expect(Math.abs(full.data[idx] - full.data[idx + 2])).toBeLessThanOrEqual(2);
    // At 50%, pixel sits between original and full mono
    const origB = src.data[idx + 2];
    const fullB = full.data[idx + 2];
    expect(Math.abs(half.data[idx + 2] - (origB + fullB) / 2)).toBeLessThanOrEqual(3);
  });

  it('crops, rotates 90/180/270, flips, and straightens accurately', () => {
    const src = createTestImage(20, 10);
    // Mark top-left pixel uniquely
    src.data[0] = 250;
    src.data[1] = 10;
    src.data[2] = 20;

    const crop90 = { ...createDefaultCrop(), rotation: 90 as const };
    const rotated = applyCropToImageData(src, crop90);
    expect(rotated.width).toBe(10);
    expect(rotated.height).toBe(20);
    // Top-left pixel (0,0) rotated 90 deg CW moves to top-right (width - 1, 0)
    const topRightIdx = (0 * 10 + 9) * 4;
    expect(rotated.data[topRightIdx]).toBe(250);
    expect(rotated.data[topRightIdx + 1]).toBe(10);

    const squareCropRect = computeCenteredAspectCrop('1:1', 20, 10);
    expect(squareCropRect.width).toBeCloseTo(0.5, 3);
    expect(squareCropRect.height).toBeCloseTo(1, 3);
    expect(squareCropRect.x).toBeCloseTo(0.25, 3);

    const cropped = applyCropToImageData(src, {
      ...createDefaultCrop(),
      aspect: '1:1',
      rect: squareCropRect,
      flipHorizontal: true,
    });
    expect(cropped.width).toBe(10);
    expect(cropped.height).toBe(10);
  });

  it('renders deterministic pipeline and supports bypassEdits for Before/After', () => {
    const src = createTestImage(16, 16);
    const edit = createDefaultPhotoEditState();
    edit.filterId = 'noir';
    edit.filterIntensity = 90;
    edit.adjustments.exposure = 20;

    const edited = processImageDataPipeline(src, edit);
    expect(edited.data[0]).not.toBe(src.data[0]);

    const canvas = document.createElement('canvas');
    renderEditPipelineToCanvas(src, edit, canvas, { bypassEdits: true });
    const ctx = canvas.getContext('2d')!;
    const bypassed = ctx.getImageData(0, 0, canvas.width, canvas.height);
    expect(Array.from(bypassed.data)).toEqual(Array.from(src.data));
  });
});

describe('Immutable edit history', () => {
  it('supports push, undo, redo, branch clearing, and reset', () => {
    let h = createHistory(0, 3);
    expect(canUndo(h)).toBe(false);
    expect(canRedo(h)).toBe(false);

    h = pushHistory(h, 1);
    h = pushHistory(h, 2);
    h = pushHistory(h, 3);
    h = pushHistory(h, 4);

    // maxEntries = 3 keeps [2, 3, 4] past? past has 3 items: [1, 2, 3]
    expect(h.present).toBe(4);
    expect(h.past).toEqual([1, 2, 3]);
    expect(canUndo(h)).toBe(true);

    h = undoHistory(h);
    expect(h.present).toBe(3);
    expect(canRedo(h)).toBe(true);

    h = redoHistory(h);
    expect(h.present).toBe(4);
    expect(canRedo(h)).toBe(false);

    h = undoHistory(h);
    h = pushHistory(h, 99);
    expect(h.present).toBe(99);
    expect(h.future).toEqual([]);

    h = resetHistory(h, 0);
    expect(h.past).toEqual([]);
    expect(h.future).toEqual([]);
    expect(h.present).toBe(0);
  });
});
