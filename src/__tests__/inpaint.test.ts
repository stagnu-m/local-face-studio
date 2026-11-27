import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ObjectRemoverPanel } from '../components/ObjectRemoverPanel';
import { createCompatibleImageData } from '../engine/adjustments';
import {
  hasActiveObjectMask,
  inpaintImageData,
  rasterizeObjectMask,
  renderObjectMaskOverlayToCanvas,
} from '../engine/inpaint';
import { runInpaintPass } from '../engine/inpaintRunner';
import {
  clearAllProjects,
  getProject,
  listProjects,
  saveProject,
} from '../storage/projectStore';
import {
  createDefaultAdjustments,
  createDefaultCrop,
  createDefaultPhotoEditState,
  createDefaultPortraitEffects,
  type ObjectMaskStroke,
  type PhotoProject,
} from '../types/studio';

function createTexturedBackgroundWithObject(
  width = 64,
  height = 64
): { corrupted: ImageData; groundTruth: ImageData; mask: Uint8Array } {
  const gtData = new Uint8ClampedArray(width * height * 4);
  const srcData = new Uint8ClampedArray(width * height * 4);
  const mask = new Uint8Array(width * height);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const p4 = idx * 4;

      const stripe = y % 6 < 3 ? 18 : -18;
      const grad = Math.round((x / width) * 30);
      const bgR = 90 + grad + stripe;
      const bgG = 140 + Math.round(grad * 0.5) + stripe;
      const bgB = 185 - Math.round(grad * 0.3) + stripe;

      gtData[p4] = bgR;
      gtData[p4 + 1] = bgG;
      gtData[p4 + 2] = bgB;
      gtData[p4 + 3] = 255;

      const isObject = x >= 24 && x <= 39 && y >= 24 && y <= 39;
      if (isObject) {
        srcData[p4] = 245;
        srcData[p4 + 1] = 30;
        srcData[p4 + 2] = 65;
        srcData[p4 + 3] = 255;
        mask[idx] = 255;
      } else {
        srcData[p4] = bgR;
        srcData[p4 + 1] = bgG;
        srcData[p4 + 2] = bgB;
        srcData[p4 + 3] = 255;
      }
    }
  }

  return {
    corrupted: createCompatibleImageData(srcData, width, height),
    groundTruth: createCompatibleImageData(gtData, width, height),
    mask,
  };
}

function createGradientWithObject(
  width = 56,
  height = 56
): { corrupted: ImageData; groundTruth: ImageData; mask: Uint8Array } {
  const gtData = new Uint8ClampedArray(width * height * 4);
  const srcData = new Uint8ClampedArray(width * height * 4);
  const mask = new Uint8Array(width * height);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const p4 = idx * 4;
      const bgR = Math.round(60 + (x / width) * 140);
      const bgG = Math.round(90 + (y / height) * 110);
      const bgB = Math.round(170 - (x / width) * 50);

      gtData[p4] = bgR;
      gtData[p4 + 1] = bgG;
      gtData[p4 + 2] = bgB;
      gtData[p4 + 3] = 255;

      const dist = Math.hypot(x - 28, y - 28);
      if (dist <= 7) {
        srcData[p4] = 20;
        srcData[p4 + 1] = 20;
        srcData[p4 + 2] = 24;
        srcData[p4 + 3] = 255;
        mask[idx] = 255;
      } else {
        srcData[p4] = bgR;
        srcData[p4 + 1] = bgG;
        srcData[p4 + 2] = bgB;
        srcData[p4 + 3] = 255;
      }
    }
  }

  return {
    corrupted: createCompatibleImageData(srcData, width, height),
    groundTruth: createCompatibleImageData(gtData, width, height),
    mask,
  };
}

describe('Object remover mask rasterization & multi-scale PatchMatch inpainting', () => {
  it('rasterizes brush, closed lasso polygon fill, and eraser strokes accurately', () => {
    const strokes: ObjectMaskStroke[] = [
      {
        id: 'brush-1',
        tool: 'brush',
        points: [
          { x: 0.2, y: 0.2 },
          { x: 0.35, y: 0.2 },
        ],
        brushSize: 0.08,
      },
      {
        id: 'lasso-1',
        tool: 'lasso',
        points: [
          { x: 0.5, y: 0.4 },
          { x: 0.85, y: 0.4 },
          { x: 0.85, y: 0.8 },
          { x: 0.5, y: 0.8 },
        ],
        brushSize: 0.04,
      },
      {
        id: 'eraser-1',
        tool: 'eraser',
        points: [{ x: 0.675, y: 0.6 }],
        brushSize: 0.09,
      },
    ];

    const mask = rasterizeObjectMask(100, 100, strokes);
    expect(hasActiveObjectMask(100, 100, strokes)).toBe(true);

    expect(mask[20 * 100 + 27]).toBeGreaterThan(0);
    expect(mask[0]).toBe(0);
    expect(mask[46 * 100 + 56]).toBeGreaterThan(0);
    expect(mask[60 * 100 + 67]).toBe(0);

    const canvas = document.createElement('canvas');
    renderObjectMaskOverlayToCanvas(canvas, 100, 100, strokes);
    const ctx = canvas.getContext('2d');
    const overlayData = ctx?.getImageData(0, 0, 100, 100).data;
    expect(overlayData).toBeDefined();
    if (overlayData) {
      const maskedPixelOffset = (46 * 100 + 56) * 4;
      expect(overlayData[maskedPixelOffset]).toBeGreaterThan(180);
      expect(overlayData[maskedPixelOffset + 3]).toBeGreaterThan(0);
      const clearedPixelOffset = (60 * 100 + 67) * 4;
      expect(overlayData[clearedPixelOffset + 3]).toBe(0);
    }
  });

  it('replaces foreground object in textured background while preserving unmasked pixels', () => {
    const { corrupted, groundTruth, mask } = createTexturedBackgroundWithObject(64, 64);
    const progressEvents: number[] = [];

    const out = inpaintImageData(corrupted, mask, {
      seed: 42,
      onProgress: (p) => progressEvents.push(p),
    });

    expect(progressEvents.length).toBeGreaterThan(0);
    expect(progressEvents[progressEvents.length - 1]).toBe(1);

    let maxUnmaskedDiff = 0;
    let totalMaskedOrigErr = 0;
    let totalMaskedOutErr = 0;
    let maskedCount = 0;

    for (let i = 0; i < mask.length; i++) {
      const p4 = i * 4;
      if (mask[i] === 0) {
        const diff =
          Math.abs(out.data[p4] - corrupted.data[p4]) +
          Math.abs(out.data[p4 + 1] - corrupted.data[p4 + 1]) +
          Math.abs(out.data[p4 + 2] - corrupted.data[p4 + 2]);
        if (diff > maxUnmaskedDiff) maxUnmaskedDiff = diff;
      } else {
        maskedCount++;
        totalMaskedOrigErr +=
          Math.abs(corrupted.data[p4] - groundTruth.data[p4]) +
          Math.abs(corrupted.data[p4 + 1] - groundTruth.data[p4 + 1]) +
          Math.abs(corrupted.data[p4 + 2] - groundTruth.data[p4 + 2]);
        totalMaskedOutErr +=
          Math.abs(out.data[p4] - groundTruth.data[p4]) +
          Math.abs(out.data[p4 + 1] - groundTruth.data[p4 + 1]) +
          Math.abs(out.data[p4 + 2] - groundTruth.data[p4 + 2]);
      }
    }

    expect(maxUnmaskedDiff).toBe(0);

    const meanOrigErr = totalMaskedOrigErr / (maskedCount * 3);
    const meanOutErr = totalMaskedOutErr / (maskedCount * 3);
    expect(meanOrigErr).toBeGreaterThan(70);
    expect(meanOutErr).toBeLessThan(20);
  });

  it('blends boundary smoothly across a gradient background', () => {
    const { corrupted, groundTruth, mask } = createGradientWithObject(56, 56);
    const out = inpaintImageData(corrupted, mask, { seed: 7 });

    const outsideIdx = (28 * 56 + 20) * 4;
    const edgeIdx = (28 * 56 + 21) * 4;
    const innerIdx = (28 * 56 + 22) * 4;

    const stepEdge = Math.abs(out.data[edgeIdx] - out.data[outsideIdx]);
    const stepInner = Math.abs(out.data[innerIdx] - out.data[edgeIdx]);
    expect(stepEdge).toBeLessThan(18);
    expect(stepInner).toBeLessThan(18);

    const centerIdx = (28 * 56 + 28) * 4;
    expect(Math.abs(out.data[centerIdx] - groundTruth.data[centerIdx])).toBeLessThan(22);
  });

  it('respects cancellation cleanly in inpaintImageData and runInpaintPass', async () => {
    const { corrupted, mask } = createTexturedBackgroundWithObject(48, 48);

    const cancelledSync = inpaintImageData(corrupted, mask, {
      isCancelled: () => true,
    });
    expect(Array.from(cancelledSync.data)).toEqual(Array.from(corrupted.data));

    const handleCancel = runInpaintPass(corrupted, mask, { passIndex: 1 });
    handleCancel.cancel();
    const cancelledRes = await handleCancel.promise;
    expect(cancelledRes.cancelled).toBe(true);
    expect(cancelledRes.imageData).toBeNull();

    const pass1Handle = runInpaintPass(corrupted, mask, { passIndex: 1 });
    const pass1 = await pass1Handle.promise;
    expect(pass1.cancelled).toBe(false);
    expect(pass1.passIndex).toBe(1);
    expect(pass1.imageData).not.toBeNull();

    if (pass1.imageData) {
      const pass2Handle = runInpaintPass(pass1.imageData, mask, { passIndex: 2 });
      const pass2 = await pass2Handle.promise;
      expect(pass2.cancelled).toBe(false);
      expect(pass2.passIndex).toBe(2);
      expect(pass2.imageData).not.toBeNull();
    }
  });

  it('renders ObjectRemoverPanel controls, progress bar, and callbacks', async () => {
    const user = userEvent.setup();
    const onSelectTool = vi.fn();
    const onRemoveObject = vi.fn();
    const onCancel = vi.fn();
    const onClearMask = vi.fn();
    const onResetRemovedLayer = vi.fn();

    const { rerender } = render(
      createElement(ObjectRemoverPanel, {
        activeTool: 'brush',
        onSelectTool,
        brushSize: 0.04,
        onChangeBrushSize: vi.fn(),
        strokesCount: 2,
        passCount: 1,
        hasRemovedLayer: true,
        isProcessing: false,
        progress: 0,
        onClearMask,
        onRemoveObject,
        onCancel,
        onResetRemovedLayer,
      })
    );

    expect(screen.getByTestId('panel-remover')).toBeInTheDocument();
    expect(screen.getByTestId('remover-pass-count')).toHaveTextContent('Pass 1');

    await user.click(screen.getByTestId('remover-tool-lasso'));
    expect(onSelectTool).toHaveBeenCalledWith('lasso');

    await user.click(screen.getByTestId('remover-apply-btn'));
    expect(onRemoveObject).toHaveBeenCalledTimes(1);

    await user.click(screen.getByTestId('remover-clear-mask-btn'));
    expect(onClearMask).toHaveBeenCalledTimes(1);

    await user.click(screen.getByTestId('remover-reset-btn'));
    expect(onResetRemovedLayer).toHaveBeenCalledTimes(1);

    rerender(
      createElement(ObjectRemoverPanel, {
        activeTool: 'brush',
        onSelectTool,
        brushSize: 0.04,
        onChangeBrushSize: vi.fn(),
        strokesCount: 2,
        passCount: 1,
        hasRemovedLayer: true,
        isProcessing: true,
        progress: 0.45,
        onClearMask,
        onRemoveObject,
        onCancel,
        onResetRemovedLayer,
      })
    );

    expect(screen.getByTestId('remover-progress')).toHaveTextContent('45%');
    expect(screen.getByTestId('remover-progress-bar')).toHaveAttribute('aria-valuenow', '45');
    await user.click(screen.getByTestId('remover-cancel-btn'));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});

describe('Round 1 -> Round 2 projectStore migration', () => {
  beforeEach(async () => {
    localStorage.clear();
    await clearAllProjects();
  });

  it('normalizes legacy Round 1 saved PhotoProjects on load and persists Round 2 edits', async () => {
    // Simulate a legacy Round 1 PhotoProject stored in localStorage without Round 2 fields
    const legacyRound1Project = {
      id: 'legacy_r1_photo',
      kind: 'photo',
      name: 'Legacy Portrait',
      createdAt: 1000,
      updatedAt: 2000,
      thumbnailDataUrl: 'data:image/png;base64,thumb',
      sourceImageDataUrl: 'data:image/png;base64,src',
      editState: {
        filterId: 'golden-hour',
        filterIntensity: 70,
        portrait: { ...createDefaultPortraitEffects(), skinSmooth: 55 },
        adjustments: { ...createDefaultAdjustments(), exposure: 14 },
        crop: createDefaultCrop(),
        landmarks: null,
      },
    };
    localStorage.setItem('lfs_projects_v1', JSON.stringify([legacyRound1Project]));

    const listed = await listProjects();
    expect(listed).toHaveLength(1);
    const loaded = await getProject('legacy_r1_photo');
    expect(loaded).not.toBeNull();
    expect(loaded?.kind).toBe('photo');

    if (loaded?.kind === 'photo') {
      expect(loaded.editState.filterId).toBe('golden-hour');
      expect(loaded.editState.filterIntensity).toBe(70);
      expect(loaded.editState.portrait.skinSmooth).toBe(55);
      expect(loaded.editState.adjustments.exposure).toBe(14);
      // Round 2 fields populated seamlessly
      expect(loaded.editState.retouch.teethWhiten).toBe(0);
      expect(loaded.editState.healStrokes).toEqual([]);
      expect(loaded.editState.liquify.cols).toBe(48);
      expect(loaded.editState.liquify.rows).toBe(48);
      expect(loaded.editState.hair.colorId).toBe('natural');
      expect(loaded.editState.objectRemoval.passCount).toBe(0);
    }

    // Round 2 project saves and reloads cleanly with objectRemoval + retouch + hair
    const r2Project: PhotoProject = {
      id: 'r2_photo',
      kind: 'photo',
      name: 'Round 2 Portrait',
      createdAt: 3000,
      updatedAt: 3000,
      thumbnailDataUrl: 'data:image/png;base64,thumb2',
      sourceImageDataUrl: 'data:image/png;base64,src2',
      editState: {
        ...createDefaultPhotoEditState(),
        retouch: {
          ...createDefaultPhotoEditState().retouch,
          teethWhiten: 42,
        },
        objectRemoval: {
          strokes: [],
          inpaintedLayerDataUrl: 'data:image/png;base64,inpainted',
          passCount: 2,
        },
      },
    };

    await saveProject(r2Project);
    const reloadedR2 = await getProject('r2_photo');
    expect(reloadedR2?.kind).toBe('photo');
    if (reloadedR2?.kind === 'photo') {
      expect(reloadedR2.editState.retouch.teethWhiten).toBe(42);
      expect(reloadedR2.editState.objectRemoval.passCount).toBe(2);
      expect(reloadedR2.editState.objectRemoval.inpaintedLayerDataUrl).toBe(
        'data:image/png;base64,inpainted'
      );
    }
  });
});
