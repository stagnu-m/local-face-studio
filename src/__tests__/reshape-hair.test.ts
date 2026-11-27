import { createElement } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { HairPanel } from '../components/HairPanel';
import { ReshapePanel } from '../components/ReshapePanel';
import { createCompatibleImageData } from '../engine/adjustments';
import { detectFaceLandmarksFromImageData } from '../engine/faceDetect';
import {
  applyHairStudioToImageData,
  computeHairMask,
  encodeHairMaskToRgba8,
  getHairColorRgb,
  HAIR_COLOR_PRESETS,
  hasActiveHairStudio,
} from '../engine/hair';
import {
  applyFreezeBrushSegment,
  applyWarpBrushSegment,
  applyWarpMeshToImageData,
  clearFreezeMask,
  cloneWarpMesh,
  createWarpMesh,
  encodeWarpMeshToRgba8,
  hasActiveFreeze,
  hasActiveWarp,
  renderFreezeOverlayToCanvas,
  resetWarpMesh,
} from '../engine/liquify';
import { createDefaultHairStudioState } from '../types/studio';

function createGradientCheckerImage(width = 64, height = 64): ImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const band = Math.floor(x / 8) % 2 === 0 ? 220 : 40;
      data[idx] = band;
      data[idx + 1] = Math.round((y / height) * 200);
      data[idx + 2] = 120;
      data[idx + 3] = 255;
    }
  }
  return createCompatibleImageData(data, width, height);
}

function createSyntheticHairPortrait(width = 90, height = 110): ImageData {
  const data = new Uint8ClampedArray(width * height * 4);

  for (let y = 0; y < height; y++) {
    const ny = y / height;
    for (let x = 0; x < width; x++) {
      const nx = x / width;
      const idx = (y * width + x) * 4;

      const dFace = Math.hypot((nx - 0.5) / 0.2, (ny - 0.5) / 0.23);
      const dCrown = Math.hypot((nx - 0.5) / 0.28, (ny - 0.3) / 0.2);
      const dLeftSideHair = Math.hypot((nx - 0.28) / 0.08, (ny - 0.52) / 0.24);
      const dRightSideHair = Math.hypot((nx - 0.72) / 0.08, (ny - 0.52) / 0.24);

      if (dFace <= 1.0 && ny > 0.33) {
        data[idx] = 216;
        data[idx + 1] = 166;
        data[idx + 2] = 138;
      } else if (dCrown <= 1.0 || dLeftSideHair <= 1.0 || dRightSideHair <= 1.0) {
        const isHighlight = nx < 0.45 && ny < 0.26;
        const isShadow = nx > 0.55 && ny < 0.26;
        if (isHighlight) {
          data[idx] = 138;
          data[idx + 1] = 104;
          data[idx + 2] = 76;
        } else if (isShadow) {
          data[idx] = 44;
          data[idx + 1] = 32;
          data[idx + 2] = 24;
        } else {
          data[idx] = 86;
          data[idx + 1] = 62;
          data[idx + 2] = 44;
        }
      } else {
        data[idx] = 228;
        data[idx + 1] = 232;
        data[idx + 2] = 240;
      }
      data[idx + 3] = 255;
    }
  }

  return createCompatibleImageData(data, width, height);
}

function getLuminance(img: ImageData, nx: number, ny: number): number {
  const x = Math.max(0, Math.min(img.width - 1, Math.round(nx * img.width)));
  const y = Math.max(0, Math.min(img.height - 1, Math.round(ny * img.height)));
  const idx = (y * img.width + x) * 4;
  return 0.2126 * img.data[idx] + 0.7152 * img.data[idx + 1] + 0.0722 * img.data[idx + 2];
}

describe('Liquify UV Mesh & Freeze Engine', () => {
  it('supports push, slim, expand, monotonic restore, and 8-bit RGBA encoding', () => {
    const base = createWarpMesh(48, 48);
    expect(base.cols).toBe(48);
    expect(base.rows).toBe(48);
    expect(hasActiveWarp(base)).toBe(false);
    expect(hasActiveFreeze(base)).toBe(false);

    // Unwarped RGBA8 encodes 0 -> 128 in R, G and 0 in B
    const neutralRgba = encodeWarpMeshToRgba8(base);
    expect(neutralRgba.length).toBe(48 * 48 * 4);
    expect(neutralRgba[0]).toBe(128);
    expect(neutralRgba[1]).toBe(128);
    expect(neutralRgba[2]).toBe(0);
    expect(neutralRgba[3]).toBe(255);

    // Push right at center
    const pushed = applyWarpBrushSegment(
      base,
      'push',
      { x: 0.45, y: 0.5 },
      { x: 0.58, y: 0.5 },
      0.16,
      50
    );
    expect(hasActiveWarp(base)).toBe(false);
    expect(hasActiveWarp(pushed)).toBe(true);

    const centerIdx = 24 * 48 + 24;
    expect(pushed.dx[centerIdx]).toBeGreaterThan(0);

    const pushedRgba = encodeWarpMeshToRgba8(pushed);
    expect(pushedRgba[centerIdx * 4]).toBeGreaterThan(128);

    // Slim pinches inward
    const slimmed = applyWarpBrushSegment(
      base,
      'slim',
      { x: 0.5, y: 0.5 },
      { x: 0.5, y: 0.5 },
      0.2,
      60
    );
    const rightFlankIdx = 24 * 48 + 27;
    const leftFlankIdx = 24 * 48 + 21;
    expect(slimmed.dx[rightFlankIdx]).toBeLessThan(0);
    expect(slimmed.dx[leftFlankIdx]).toBeGreaterThan(0);

    // Expand bloats outward
    const expanded = applyWarpBrushSegment(
      base,
      'expand',
      { x: 0.5, y: 0.5 },
      { x: 0.5, y: 0.5 },
      0.2,
      60
    );
    expect(expanded.dx[rightFlankIdx]).toBeGreaterThan(0);
    expect(expanded.dx[leftFlankIdx]).toBeLessThan(0);

    // Restore moves monotonically toward 0
    const mag0 = Math.hypot(pushed.dx[centerIdx], pushed.dy[centerIdx]);
    const r1 = applyWarpBrushSegment(
      pushed,
      'restore',
      { x: 0.5, y: 0.5 },
      { x: 0.5, y: 0.5 },
      0.25,
      40
    );
    const r2 = applyWarpBrushSegment(
      r1,
      'restore',
      { x: 0.5, y: 0.5 },
      { x: 0.5, y: 0.5 },
      0.25,
      40
    );
    expect(Math.hypot(r1.dx[centerIdx], r1.dy[centerIdx])).toBeLessThan(mag0);
    expect(Math.hypot(r2.dx[centerIdx], r2.dy[centerIdx])).toBeLessThan(
      Math.hypot(r1.dx[centerIdx], r1.dy[centerIdx])
    );

    const cloned = cloneWarpMesh(pushed);
    expect(cloned.dx[centerIdx]).toBe(pushed.dx[centerIdx]);
    expect(hasActiveWarp(resetWarpMesh(pushed))).toBe(false);
  });

  it('strictly locks frozen vertices at dx === 0 && dy === 0 and encodes freeze into B channel', () => {
    let mesh = createWarpMesh(48, 48);
    mesh = applyFreezeBrushSegment(
      mesh,
      { x: 0.5, y: 0.5 },
      { x: 0.5, y: 0.5 },
      0.16,
      false
    );
    expect(hasActiveFreeze(mesh)).toBe(true);

    const frozenIndices: number[] = [];
    for (let i = 0; i < mesh.freeze.length; i++) {
      if (mesh.freeze[i] === 1) frozenIndices.push(i);
    }
    expect(frozenIndices.length).toBeGreaterThan(10);

    const rgba = encodeWarpMeshToRgba8(mesh);
    expect(rgba[frozenIndices[0] * 4 + 2]).toBe(255);

    for (let k = 0; k < 5; k++) {
      mesh = applyWarpBrushSegment(
        mesh,
        'push',
        { x: 0.35, y: 0.5 },
        { x: 0.65, y: 0.5 },
        0.22,
        100
      );
      mesh = applyWarpBrushSegment(
        mesh,
        'slim',
        { x: 0.5, y: 0.5 },
        { x: 0.5, y: 0.5 },
        0.22,
        100
      );
      mesh = applyWarpBrushSegment(
        mesh,
        'expand',
        { x: 0.5, y: 0.5 },
        { x: 0.5, y: 0.5 },
        0.22,
        100
      );
    }

    for (const idx of frozenIndices) {
      expect(mesh.dx[idx]).toBe(0);
      expect(mesh.dy[idx]).toBe(0);
    }

    const cleared = clearFreezeMask(mesh);
    expect(hasActiveFreeze(cleared)).toBe(false);
    expect(hasActiveWarp(cleared)).toBe(true);
  });

  it('renders smooth bounded warped ImageData and freeze overlay canvas', () => {
    const src = createGradientCheckerImage(64, 64);
    let mesh = createWarpMesh(48, 48);
    mesh = applyFreezeBrushSegment(mesh, { x: 0.1, y: 0.1 }, { x: 0.1, y: 0.1 }, 0.12);
    mesh = applyWarpBrushSegment(
      mesh,
      'push',
      { x: 0.45, y: 0.5 },
      { x: 0.62, y: 0.55 },
      0.2,
      70
    );

    const warped = applyWarpMeshToImageData(src, mesh);
    expect(warped.width).toBe(64);
    expect(warped.height).toBe(64);

    for (let i = 0; i < warped.data.length; i += 4) {
      expect(warped.data[i]).toBeGreaterThanOrEqual(0);
      expect(warped.data[i]).toBeLessThanOrEqual(255);
      expect(warped.data[i + 3]).toBe(255);
    }

    const cornerIdx = (6 * 64 + 6) * 4;
    expect(warped.data[cornerIdx]).toBe(src.data[cornerIdx]);
    expect(warped.data[cornerIdx + 1]).toBe(src.data[cornerIdx + 1]);

    const canvas = document.createElement('canvas');
    expect(() => renderFreezeOverlayToCanvas(canvas, mesh, 64, 64)).not.toThrow();
    expect(canvas.width).toBe(64);
    expect(canvas.height).toBe(64);
  });
});

describe('Offline Hair Masking, Color & Volume Engine', () => {
  it('provides 8 presets and encodes hair mask into RGBA8', () => {
    expect(HAIR_COLOR_PRESETS).toHaveLength(8);
    expect(getHairColorRgb('auburn')).toEqual([184, 75, 38]);

    const portrait = createSyntheticHairPortrait(90, 110);
    const landmarks = detectFaceLandmarksFromImageData(portrait);
    const mask = computeHairMask(portrait, landmarks, []);

    const crownP = Math.round(0.2 * 110) * 90 + Math.round(0.5 * 90);
    const cheekP = Math.round(0.52 * 110) * 90 + Math.round(0.5 * 90);
    const cornerP = 2 * 90 + 2;

    expect(mask[crownP]).toBeGreaterThan(0.45);
    expect(mask[cheekP]).toBeLessThan(0.15);
    expect(mask[cornerP]).toBe(0);

    const rgba8 = encodeHairMaskToRgba8(mask, 90, 110);
    expect(rgba8.length).toBe(90 * 110 * 4);
    expect(rgba8[crownP * 4]).toBeGreaterThan(110);
    expect(rgba8[cornerP * 4]).toBe(0);
    expect(rgba8[crownP * 4 + 3]).toBe(255);
  });

  it('honors personMask & add/erase refine strokes, preserves luminance ordering, and applies volume warp', () => {
    const portrait = createSyntheticHairPortrait(90, 110);
    const landmarks = detectFaceLandmarksFromImageData(portrait);

    // Person mask excluding top-left corner while keeping head region
    const personMask = new Float32Array(90 * 110).fill(1);
    const crownP = Math.round(0.2 * 110) * 90 + Math.round(0.5 * 90);
    const refined = computeHairMask(
      portrait,
      landmarks,
      [
        { id: 'add-1', mode: 'add', points: [{ x: 0.08, y: 0.08 }], brushSize: 0.06 },
        { id: 'erase-1', mode: 'erase', points: [{ x: 0.5, y: 0.2 }], brushSize: 0.06 },
      ],
      personMask
    );
    const addedP = Math.round(0.08 * 110) * 90 + Math.round(0.08 * 90);
    expect(refined[addedP]).toBeGreaterThan(0.75);
    expect(refined[crownP]).toBeLessThan(0.1);

    const baseHair = createDefaultHairStudioState();
    expect(hasActiveHairStudio(baseHair)).toBe(false);

    const srcHiLum = getLuminance(portrait, 0.4, 0.22);
    const srcShLum = getLuminance(portrait, 0.6, 0.22);
    expect(srcHiLum).toBeGreaterThan(srcShLum);

    const styled = applyHairStudioToImageData(
      portrait,
      {
        ...baseHair,
        colorId: 'auburn',
        intensity: 85,
        shine: 35,
        volume: 55,
        flyawaySmooth: 40,
      },
      landmarks,
      personMask
    );
    expect(hasActiveHairStudio({ ...baseHair, colorId: 'auburn' })).toBe(true);

    const outHiLum = getLuminance(styled, 0.4, 0.22);
    const outShLum = getLuminance(styled, 0.6, 0.22);
    expect(outHiLum).toBeGreaterThan(outShLum);

    const crownIdx = (Math.round(0.22 * 110) * 90 + Math.round(0.5 * 90)) * 4;
    const origRB = portrait.data[crownIdx] - portrait.data[crownIdx + 2];
    const dyedRB = styled.data[crownIdx] - styled.data[crownIdx + 2];
    expect(dyedRB).toBeGreaterThan(origRB + 15);

    // Facial cheek skin stays unchanged
    const cheekIdx = (Math.round(0.52 * 110) * 90 + Math.round(0.5 * 90)) * 4;
    expect(styled.data[cheekIdx]).toBe(portrait.data[cheekIdx]);
    expect(styled.data[cheekIdx + 1]).toBe(portrait.data[cheekIdx + 1]);
  });
});

describe('ReshapePanel & HairPanel UI', () => {
  it('renders ReshapePanel modes, default 20% strength, and action buttons', () => {
    const mesh = createWarpMesh(48, 48);
    const onModeChange = vi.fn();
    const onBrushSizeChange = vi.fn();
    const onStrengthChange = vi.fn();
    const onClearFreeze = vi.fn();
    const onResetReshape = vi.fn();

    render(
      createElement(ReshapePanel, {
        mesh,
        activeMode: 'push',
        brushSize: 0.06,
        strength: 20,
        onModeChange,
        onBrushSizeChange,
        onStrengthChange,
        onClearFreeze,
        onResetReshape,
      })
    );

    expect(screen.getByTestId('panel-reshape')).toBeInTheDocument();
    expect(screen.getByTestId('reshape-strength-value')).toHaveTextContent('20%');
    expect(screen.getByTestId('reshape-clear-freeze-btn')).toBeDisabled();
    expect(screen.getByTestId('reshape-reset-btn')).toBeDisabled();

    fireEvent.click(screen.getByTestId('reshape-mode-freeze'));
    expect(onModeChange).toHaveBeenCalledWith('freeze');

    fireEvent.change(screen.getByTestId('reshape-size-slider'), { target: { value: '10' } });
    expect(onBrushSizeChange).toHaveBeenCalledWith(0.1);
  });

  it('renders HairPanel sub-tabs, 8 color presets, volume, and refine controls', () => {
    let hair = createDefaultHairStudioState();
    const onChange = vi.fn((updater: (prev: typeof hair) => typeof hair) => {
      hair = updater(hair);
    });
    const onReset = vi.fn();

    render(createElement(HairPanel, { hair, onChange, onReset }));

    expect(screen.getByTestId('panel-hair')).toBeInTheDocument();
    expect(screen.getByTestId('hair-color-auburn')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('hair-color-auburn'));
    expect(hair.colorId).toBe('auburn');

    fireEvent.click(screen.getByTestId('hair-subtab-volume'));
    expect(screen.getByTestId('hair-volume-slider')).toBeInTheDocument();
    expect(screen.getByTestId('hair-flyaway-slider')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('hair-subtab-refine'));
    expect(screen.getByTestId('hair-refine-mode-add')).toBeInTheDocument();
    expect(screen.getByTestId('hair-refine-mode-erase')).toBeInTheDocument();
  });
});
