import { fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { EditorViewport } from '../components/EditorViewport';
import { SmoothSlider, formatSliderValue } from '../components/SmoothSlider';
import { createCompatibleImageData } from '../engine/adjustments';
import {
  MAX_BITMAP_SNAPSHOTS,
  countDistinctBitmapSnapshots,
  createHistory,
  pushHistory,
} from '../engine/history';
import { createPreviewScheduler } from '../engine/previewScheduler';
import {
  clampViewportTransform,
  computeDoubleTapZoom,
  computePinchTransform,
  imageBrushRadiusToScreen,
  imageToScreen,
  screenBrushRadiusToImage,
  screenToImage,
} from '../engine/viewport';
import { WebGLPreviewRenderer, releaseCanvas } from '../engine/webglRenderer';
import {
  createDefaultAdjustments,
  createDefaultPhotoEditState,
  createDefaultViewportTransform,
  normalizePhotoEditState,
  type PhotoEditState,
} from '../types/studio';

describe('Viewport coordinate math & zoom gestures', () => {
  const container = { width: 400, height: 500 };
  const image = { width: 800, height: 1000 };

  it('clamps zoom scale to [1.0, 8.0] and bounds pan offsets within image frame', () => {
    const tooSmall = clampViewportTransform(
      { scale: 0.4, offsetX: 120, offsetY: -90 },
      container,
      image
    );
    expect(tooSmall).toEqual({ scale: 1, offsetX: 0, offsetY: 0 });

    const tooLarge = clampViewportTransform(
      { scale: 12, offsetX: 5000, offsetY: -5000 },
      container,
      image
    );
    expect(tooLarge.scale).toBe(8);
    expect(tooLarge.offsetX).toBeCloseTo(1400, 3);
    expect(tooLarge.offsetY).toBeCloseTo(-1750, 3);
  });

  it('maps screen coordinates to normalized image points and back accurately across zoom/pan', () => {
    const transform = { scale: 2.5, offsetX: -45, offsetY: 60 };
    const imagePt = { x: 0.32, y: 0.71 };
    const screenPt = imageToScreen(imagePt, transform, container, image);
    const roundTrip = screenToImage(screenPt, transform, container, image);

    expect(roundTrip.x).toBeCloseTo(imagePt.x, 5);
    expect(roundTrip.y).toBeCloseTo(imagePt.y, 5);
  });

  it('computes pinch transform anchored on the pinch midpoint', () => {
    const start = { scale: 1, offsetX: 0, offsetY: 0 };
    const startMid = { x: 120, y: 150 };
    const currentMid = { x: 140, y: 165 };
    const anchorBefore = screenToImage(startMid, start, container, image);

    const next = computePinchTransform(
      start,
      startMid,
      currentMid,
      100,
      200,
      container,
      image
    );
    expect(next.scale).toBeCloseTo(2, 4);

    const anchorAfterScreen = imageToScreen(anchorBefore, next, container, image);
    expect(anchorAfterScreen.x).toBeCloseTo(currentMid.x, 1);
    expect(anchorAfterScreen.y).toBeCloseTo(currentMid.y, 1);
  });

  it('toggles double-tap zoom between 1.0x Fit and 2.5x anchored on tap', () => {
    const tapPt = { x: 150, y: 180 };
    const zoomed = computeDoubleTapZoom(
      createDefaultViewportTransform(),
      tapPt,
      container,
      image
    );
    expect(zoomed.scale).toBeCloseTo(2.5, 4);

    const reset = computeDoubleTapZoom(zoomed, tapPt, container, image);
    expect(reset).toEqual({ scale: 1, offsetX: 0, offsetY: 0 });
  });

  it('scales brush radius cleanly with viewport zoom and round-trips', () => {
    const t1 = { scale: 1, offsetX: 0, offsetY: 0 };
    const t4 = { scale: 4, offsetX: 0, offsetY: 0 };
    const r1 = imageBrushRadiusToScreen(0.05, t1, container, image);
    const r4 = imageBrushRadiusToScreen(0.05, t4, container, image);

    expect(r4).toBeCloseTo(r1 * 4, 4);
    expect(screenBrushRadiusToImage(r4, t4, container, image)).toBeCloseTo(0.05, 5);
  });
});

describe('rAF preview scheduler, 8-bit WebGL2 fallback & WKWebView memory hygiene', () => {
  it('coalesces rapid schedule calls to one render per animation frame with latest payload', () => {
    vi.useFakeTimers();
    const origRaf = globalThis.requestAnimationFrame;
    const origCancel = globalThis.cancelAnimationFrame;

    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) =>
      setTimeout(() => cb(performance.now()), 16) as unknown as number);
    globalThis.cancelAnimationFrame = ((id: number) => clearTimeout(id));

    try {
      const calls: number[] = [];
      const scheduler = createPreviewScheduler<number>((val) => {
        calls.push(val);
      });

      scheduler.schedule(10);
      scheduler.schedule(25);
      scheduler.schedule(42.5);
      expect(scheduler.isPending()).toBe(true);
      expect(calls).toEqual([]);

      vi.advanceTimersByTime(16);
      expect(calls).toEqual([42.5]);
      expect(scheduler.isPending()).toBe(false);

      scheduler.schedule(99);
      scheduler.cancel();
      vi.advanceTimersByTime(20);
      expect(calls).toEqual([42.5]);
    } finally {
      globalThis.requestAnimationFrame = origRaf;
      globalThis.cancelAnimationFrame = origCancel;
      vi.useRealTimers();
    }
  });

  it('falls back cleanly to Canvas2D in jsdom and shrinks released canvases', () => {
    const canvas = document.createElement('canvas');
    const renderer = new WebGLPreviewRenderer(canvas);
    expect(renderer.isWebGL2Active()).toBe(false);

    const src = createCompatibleImageData(new Uint8ClampedArray(8 * 8 * 4).fill(120), 8, 8);
    const adj = createDefaultAdjustments();
    adj.exposure = 35;

    const backend = renderer.render(src, {
      adjustments: adj,
      filterId: 'kodak-warm',
      filterIntensity: 75,
    });
    expect(backend).toBe('canvas2d');
    expect(canvas.width).toBe(8);
    expect(canvas.height).toBe(8);
    renderer.dispose();

    releaseCanvas(canvas);
    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);
  });

  it('caps retained bitmap snapshots in history while keeping Round 1 migration intact', () => {
    const base = createDefaultPhotoEditState();
    let history = createHistory<PhotoEditState>(base, 40, MAX_BITMAP_SNAPSHOTS);

    for (let i = 1; i <= 16; i++) {
      history = pushHistory(history, {
        ...base,
        objectRemoval: {
          strokes: [],
          inpaintedLayerDataUrl: `data:image/png;base64,layer-${i}`,
          passCount: i,
        },
      });
    }

    expect(history.past.length).toBe(16);
    expect(countDistinctBitmapSnapshots(history)).toBe(MAX_BITMAP_SNAPSHOTS);
    expect(history.present.objectRemoval.inpaintedLayerDataUrl).toBe(
      'data:image/png;base64,layer-16'
    );
    expect(history.past[0].objectRemoval.inpaintedLayerDataUrl).toBeNull();

    const normalized = normalizePhotoEditState({
      filterId: 'noir',
      filterIntensity: 90,
      portrait: base.portrait,
      adjustments: base.adjustments,
      crop: base.crop,
      landmarks: null,
    });
    expect(normalized.filterId).toBe('noir');
    expect(normalized.liquify.cols).toBe(48);
    expect(normalized.hair.colorId).toBe('natural');
    expect(normalized.retouch.refineStrokes).toEqual([]);
  });
});

describe('SmoothSlider & EditorViewport UI behavior', () => {
  it('formats float precision cleanly, supports decoupled live drag, and resets on double-click', () => {
    expect(formatSliderValue(65, '%')).toBe('65%');
    expect(formatSliderValue(65.5, '%')).toBe('65.5%');
    expect(formatSliderValue(-0, '')).toBe('0');

    const handleChange = vi.fn();
    const handleLive = vi.fn();
    const { rerender } = render(
      createElement(SmoothSlider, {
        label: 'Exposure',
        value: 24.5,
        min: -100,
        max: 100,
        step: 0.5,
        defaultValue: 0,
        unit: '',
        onChange: handleChange,
        onLiveChange: handleLive,
        testId: 'test-slider',
        valueTestId: 'test-slider-val',
      })
    );

    expect(screen.getByTestId('test-slider-val')).toHaveTextContent('24.5');
    const input = screen.getByTestId('test-slider');
    fireEvent.change(input, { target: { value: '30.5' } });
    expect(handleChange).toHaveBeenCalledWith(30.5);

    rerender(
      createElement(SmoothSlider, {
        label: 'Exposure',
        value: 30,
        min: -100,
        max: 100,
        step: 0.5,
        defaultValue: 0,
        unit: '%',
        onChange: handleChange,
        onLiveChange: handleLive,
        testId: 'test-slider',
        valueTestId: 'test-slider-val',
      })
    );
    expect(screen.getByTestId('test-slider-val')).toHaveTextContent('30%');

    const hitArea = input.parentElement!;
    fireEvent.doubleClick(hitArea);
    expect(handleChange).toHaveBeenLastCalledWith(0);
  });

  it('supports zoom controls, Fit reset, and scaled brush cursor + stroke mapping', () => {
    const onTransform = vi.fn();
    const onStrokeStart = vi.fn();

    render(
      createElement(EditorViewport, {
        imageWidth: 400,
        imageHeight: 500,
        transform: { scale: 2, offsetX: 0, offsetY: 0 },
        onTransformChange: onTransform,
        interactiveToolActive: true,
        showBrushCursor: true,
        brushSize: 0.05,
        onStrokeStart,
        children: createElement('canvas', { 'data-testid': 'inner-canvas' }),
      })
    );

    expect(screen.getByTestId('zoom-level-pill')).toHaveTextContent('200% (2.0x)');

    fireEvent.click(screen.getByTestId('zoom-in-btn'));
    expect(onTransform).toHaveBeenCalled();
    expect(onTransform.mock.calls[0][0].scale).toBeGreaterThan(2);

    fireEvent.click(screen.getByTestId('zoom-fit-btn'));
    expect(onTransform).toHaveBeenLastCalledWith({ scale: 1, offsetX: 0, offsetY: 0 });

    const stage = screen.getByTestId('zoomable-canvas-stage');
    fireEvent.pointerDown(stage, { pointerId: 1, clientX: 180, clientY: 220 });
    expect(onStrokeStart).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('brush-cursor-ring')).toBeInTheDocument();
  });
});
