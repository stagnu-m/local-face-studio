import { createElement, Fragment } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { HealPanel, MagnifierLoupe } from '../components/HealPanel';
import { RetouchPanel } from '../components/RetouchPanel';
import { createCompatibleImageData } from '../engine/adjustments';
import { detectFaceLandmarksFromImageData } from '../engine/faceDetect';
import { applyRetouchToImageData, hasActiveRetouch } from '../engine/portrait';
import { applyHealStrokesToImageData, hasActiveHealStrokes } from '../engine/spotHeal';
import { createDefaultRetouchState, type HealStroke } from '../types/studio';

function createRichSyntheticPortrait(width = 100, height = 120): ImageData {
  const data = new Uint8ClampedArray(width * height * 4);

  for (let y = 0; y < height; y++) {
    const ny = y / height;
    for (let x = 0; x < width; x++) {
      const nx = x / width;
      const idx = (y * width + x) * 4;

      const faceDist = Math.hypot((nx - 0.5) / 0.24, (ny - 0.46) / 0.27);
      if (faceDist <= 1.0) {
        const blotch = Math.sin(nx * 24) * 14 + Math.cos(ny * 20) * 10;
        const pore = (x + y) % 2 === 0 ? 7 : -7;
        let r = 212 + blotch + pore;
        let g = 162 + blotch * 0.8 + pore;
        let b = 132 + blotch * 0.7 + pore;

        const dShine = Math.hypot((nx - 0.5) / 0.06, (ny - 0.31) / 0.04);
        if (dShine < 1) {
          const s = (1 - dShine) * 48;
          r += s;
          g += s;
          b += s;
        }

        const dUnderEye = Math.hypot((nx - 0.42) / 0.05, (ny - 0.445) / 0.02);
        if (dUnderEye < 1) {
          r -= 45;
          g -= 44;
          b -= 36;
        }

        const creaseDist = Math.abs(ny - (0.48 + (0.45 - nx) * 1.4));
        if (nx > 0.4 && nx < 0.45 && creaseDist < 0.012) {
          r -= 50;
          g -= 46;
          b -= 42;
        }

        const dLeftEye = Math.hypot((nx - 0.42) / 0.045, (ny - 0.39) / 0.028);
        const dRightEye = Math.hypot((nx - 0.58) / 0.045, (ny - 0.39) / 0.028);
        if (dLeftEye < 1 || dRightEye < 1) {
          const dIrisL = Math.hypot((nx - 0.42) / 0.018, (ny - 0.39) / 0.018);
          const dIrisR = Math.hypot((nx - 0.58) / 0.018, (ny - 0.39) / 0.018);
          if (dIrisL < 1 || dIrisR < 1) {
            r = 55;
            g = 48;
            b = 44;
          } else {
            r = 210;
            g = 202;
            b = 188;
          }
        }

        const dMouth = Math.hypot((nx - 0.5) / 0.085, (ny - 0.58) / 0.032);
        const dTeeth = Math.hypot((nx - 0.5) / 0.055, (ny - 0.58) / 0.016);
        if (dTeeth < 1) {
          r = 216;
          g = 208;
          b = 158;
        } else if (dMouth < 1) {
          r = 184;
          g = 76;
          b = 80;
        }

        data[idx] = Math.min(255, Math.max(0, Math.round(r)));
        data[idx + 1] = Math.min(255, Math.max(0, Math.round(g)));
        data[idx + 2] = Math.min(255, Math.max(0, Math.round(b)));
      } else {
        data[idx] = 54;
        data[idx + 1] = 68;
        data[idx + 2] = 98;
      }
      data[idx + 3] = 255;
    }
  }

  return createCompatibleImageData(data, width, height);
}

function flatBoxBlur5x5(source: ImageData): ImageData {
  const { width, height, data } = source;
  const out = new Uint8ClampedArray(data.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let count = 0;
      for (let ky = -2; ky <= 2; ky++) {
        const sy = Math.max(0, Math.min(height - 1, y + ky));
        for (let kx = -2; kx <= 2; kx++) {
          const sx = Math.max(0, Math.min(width - 1, x + kx));
          const i = (sy * width + sx) * 4;
          sr += data[i];
          sg += data[i + 1];
          sb += data[i + 2];
          count++;
        }
      }
      const idx = (y * width + x) * 4;
      out[idx] = Math.round(sr / count);
      out[idx + 1] = Math.round(sg / count);
      out[idx + 2] = Math.round(sb / count);
      out[idx + 3] = data[idx + 3];
    }
  }
  return createCompatibleImageData(out, width, height);
}

function assertValidImageData(img: ImageData): void {
  for (let i = 0; i < img.data.length; i++) {
    expect(Number.isFinite(img.data[i])).toBe(true);
    expect(img.data[i]).toBeGreaterThanOrEqual(0);
    expect(img.data[i]).toBeLessThanOrEqual(255);
  }
}

describe('Dedicated Retouch Suite (src/engine/portrait.ts)', () => {
  it('detects active retouch state and returns unmodified clone when inactive', () => {
    const def = createDefaultRetouchState();
    expect(hasActiveRetouch(def)).toBe(false);
    expect(hasActiveRetouch({ ...def, teethWhiten: 40 })).toBe(true);

    const portrait = createRichSyntheticPortrait(60, 72);
    const out = applyRetouchToImageData(portrait, def);
    expect(out.data).toEqual(portrait.data);
    expect(out).not.toBe(portrait);
  });

  it('frequency-separated skinSmooth smooths uneven tone while preserving fine detail better than a flat box blur', () => {
    const portrait = createRichSyntheticPortrait(100, 120);
    const snapshot = new Uint8ClampedArray(portrait.data);
    const landmarks = detectFaceLandmarksFromImageData(portrait);

    const retouched = applyRetouchToImageData(
      portrait,
      { ...createDefaultRetouchState(), skinSmooth: 80 },
      landmarks
    );
    const boxBlurred = flatBoxBlur5x5(portrait);

    assertValidImageData(retouched);
    expect(portrait.data).toEqual(snapshot);

    let origHf = 0;
    let retouchHf = 0;
    let boxHf = 0;
    let count = 0;
    for (let y = Math.floor(0.5 * 120); y < Math.floor(0.55 * 120); y++) {
      for (let x = Math.floor(0.35 * 100); x < Math.floor(0.45 * 100); x++) {
        const i1 = (y * 100 + x) * 4;
        const i2 = (y * 100 + x + 1) * 4;
        origHf += Math.abs(portrait.data[i1] - portrait.data[i2]);
        retouchHf += Math.abs(retouched.data[i1] - retouched.data[i2]);
        boxHf += Math.abs(boxBlurred.data[i1] - boxBlurred.data[i2]);
        count++;
      }
    }
    const avgOrigHf = origHf / count;
    const avgRetouchHf = retouchHf / count;
    const avgBoxHf = boxHf / count;

    expect(avgRetouchHf).toBeLessThan(avgOrigHf);
    expect(avgRetouchHf).toBeGreaterThan(avgBoxHf * 1.5);
    expect(retouched.data[0]).toBe(portrait.data[0]);
  });

  it('softens wrinkles & lifts under-eye shadows (including manual refineStrokes)', () => {
    const portrait = createRichSyntheticPortrait(100, 120);
    const landmarks = detectFaceLandmarksFromImageData(portrait);

    const out = applyRetouchToImageData(
      portrait,
      {
        ...createDefaultRetouchState(),
        wrinkleSoften: 85,
        underEyeLift: 85,
        refineStrokes: [
          {
            id: 'r1',
            target: 'wrinkles',
            points: [
              { x: 0.41, y: 0.5 },
              { x: 0.44, y: 0.54 },
            ],
            brushSize: 0.04,
          },
        ],
      },
      landmarks
    );
    assertValidImageData(out);

    const ueIdx = (Math.floor(0.445 * 120) * 100 + Math.floor(0.42 * 100)) * 4;
    const origUeLum = portrait.data[ueIdx] + portrait.data[ueIdx + 1] + portrait.data[ueIdx + 2];
    const outUeLum = out.data[ueIdx] + out.data[ueIdx + 1] + out.data[ueIdx + 2];
    expect(outUeLum).toBeGreaterThan(origUeLum);

    const creaseIdx = (Math.floor(0.522 * 120) * 100 + Math.floor(0.42 * 100)) * 4;
    expect(out.data[creaseIdx]).toBeGreaterThan(portrait.data[creaseIdx]);
  });

  it('whitens yellowish teeth & brightens sclera while protecting red lips', () => {
    const portrait = createRichSyntheticPortrait(100, 120);
    const landmarks = detectFaceLandmarksFromImageData(portrait);

    const out = applyRetouchToImageData(
      portrait,
      {
        ...createDefaultRetouchState(),
        teethWhiten: 90,
        eyeBrighten: 85,
        refineStrokes: [
          {
            id: 't1',
            target: 'teeth',
            points: [{ x: 0.5, y: 0.58 }],
            brushSize: 0.04,
          },
          {
            id: 'e1',
            target: 'eyes',
            points: [{ x: 0.44, y: 0.39 }],
            brushSize: 0.035,
          },
        ],
      },
      landmarks
    );
    assertValidImageData(out);

    const teethIdx = (Math.floor(0.58 * 120) * 100 + Math.floor(0.5 * 100)) * 4;
    const origYellow = portrait.data[teethIdx] - portrait.data[teethIdx + 2];
    const outYellow = out.data[teethIdx] - out.data[teethIdx + 2];
    expect(out.data[teethIdx + 2]).toBeGreaterThan(portrait.data[teethIdx + 2]);
    expect(outYellow).toBeLessThan(origYellow);

    const lipIdx = (Math.floor(0.58 * 120) * 100 + Math.floor(0.57 * 100)) * 4;
    expect(out.data[lipIdx] - out.data[lipIdx + 2]).toBeGreaterThan(80);

    const scleraIdx = (Math.floor(0.39 * 120) * 100 + Math.floor(0.445 * 100)) * 4;
    expect(out.data[scleraIdx + 2]).toBeGreaterThan(portrait.data[scleraIdx + 2]);
  });

  it('reduces specular forehead glare with matteDeShine and sculpts with softContour', () => {
    const portrait = createRichSyntheticPortrait(100, 120);
    const landmarks = detectFaceLandmarksFromImageData(portrait);

    const matteOut = applyRetouchToImageData(
      portrait,
      { ...createDefaultRetouchState(), matteDeShine: 90 },
      landmarks
    );
    assertValidImageData(matteOut);

    const shineIdx = (Math.floor(0.31 * 120) * 100 + Math.floor(0.5 * 100)) * 4;
    expect(matteOut.data[shineIdx]).toBeLessThan(portrait.data[shineIdx]);

    const contourOut = applyRetouchToImageData(
      portrait,
      { ...createDefaultRetouchState(), softContour: 85 },
      landmarks
    );
    assertValidImageData(contourOut);

    const jawX = Math.floor((landmarks.bounds.x + landmarks.bounds.width * 0.1) * 100);
    const jawY = Math.floor((landmarks.bounds.y + landmarks.bounds.height * 0.62) * 120);
    const jawIdx = (jawY * 100 + jawX) * 4;
    expect(contourOut.data[jawIdx]).toBeLessThanOrEqual(portrait.data[jawIdx]);
  });
});

describe('Manual Spot & Stroke Heal Engine (src/engine/spotHeal.ts)', () => {
  function createTexturedSkinWithBlemish(width = 80, height = 80): ImageData {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        const grain = (x + y) % 2 === 0 ? 6 : -6;
        let r = 206 + grain;
        let g = 158 + grain;
        let b = 128 + grain;

        const dSpot = Math.hypot(x - 40, y - 40);
        if (dSpot <= 4.5) {
          r = 95;
          g = 52;
          b = 48;
        }

        if (Math.abs(y - 22) <= 1 && x >= 24 && x <= 56) {
          r = 72;
          g = 54;
          b = 48;
        }

        data[idx] = r;
        data[idx + 1] = g;
        data[idx + 2] = b;
        data[idx + 3] = 255;
      }
    }
    return createCompatibleImageData(data, width, height);
  }

  it('spot heal replaces a synthetic dark blemish with matching skin tone and preserves grain', () => {
    expect(hasActiveHealStrokes([])).toBe(false);

    const img = createTexturedSkinWithBlemish(80, 80);
    const strokes: HealStroke[] = [
      {
        id: 'spot-1',
        mode: 'spot',
        points: [{ x: 40 / 79, y: 40 / 79 }],
        brushSize: 0.08,
        feather: 0.45,
      },
    ];
    expect(hasActiveHealStrokes(strokes)).toBe(true);

    const healed = applyHealStrokesToImageData(img, strokes);
    assertValidImageData(healed);

    const centerIdx = (40 * 80 + 40) * 4;
    expect(healed.data[centerIdx]).toBeGreaterThan(185);
    expect(healed.data[centerIdx + 1]).toBeGreaterThan(140);

    const adjIdx = (40 * 80 + 41) * 4;
    expect(Math.abs(healed.data[centerIdx] - healed.data[adjIdx])).toBeGreaterThan(2);

    const cornerIdx = (2 * 80 + 2) * 4;
    expect(healed.data[cornerIdx]).toBe(img.data[cornerIdx]);
    expect(healed.data[cornerIdx + 1]).toBe(img.data[cornerIdx + 1]);
    expect(healed.data[cornerIdx + 2]).toBe(img.data[cornerIdx + 2]);
  });

  it('stroke/line heal removes a dark wrinkle/hair line while leaving distant pixels unchanged', () => {
    const img = createTexturedSkinWithBlemish(80, 80);
    const strokes: HealStroke[] = [
      {
        id: 'line-1',
        mode: 'stroke',
        points: [
          { x: 24 / 79, y: 22 / 79 },
          { x: 40 / 79, y: 22 / 79 },
          { x: 56 / 79, y: 22 / 79 },
        ],
        brushSize: 0.055,
        feather: 0.5,
      },
    ];

    const healed = applyHealStrokesToImageData(img, strokes);
    assertValidImageData(healed);

    for (const px of [28, 40, 52]) {
      const idx = (22 * 80 + px) * 4;
      expect(healed.data[idx]).toBeGreaterThan(185);
      expect(healed.data[idx + 1]).toBeGreaterThan(140);
    }

    const distIdx = (70 * 80 + 70) * 4;
    expect(healed.data[distIdx]).toBe(img.data[distIdx]);
  });
});

describe('RetouchPanel, HealPanel, and MagnifierLoupe UI', () => {
  it('renders RetouchPanel controls, tool switches, refine toggles, and reset', () => {
    const onChange = vi.fn();
    const onReset = vi.fn();
    const onSelectRefineTarget = vi.fn();

    render(
      createElement(RetouchPanel, {
        value: createDefaultRetouchState(),
        onChange,
        onSelectRefineTarget,
        onReset,
      })
    );

    expect(screen.getByTestId('panel-retouch')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('retouch-tool-teethWhiten'));
    fireEvent.change(screen.getByTestId('retouch-slider'), { target: { value: '65' } });
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ teethWhiten: 65 })
    );

    fireEvent.click(screen.getByTestId('retouch-refine-teeth'));
    expect(onSelectRefineTarget).toHaveBeenCalledWith('teeth');

    fireEvent.click(screen.getByTestId('retouch-reset-btn'));
    expect(onReset).toHaveBeenCalled();
  });

  it('renders HealPanel and MagnifierLoupe with scaled brush ring', () => {
    const onChangeMode = vi.fn();
    const onUndoStroke = vi.fn();
    const onClearAll = vi.fn();
    const strokes: HealStroke[] = [
      { id: '1', mode: 'spot', points: [{ x: 0.5, y: 0.5 }], brushSize: 0.04, feather: 0.45 },
    ];

    render(
      createElement(
        Fragment,
        null,
        createElement(HealPanel, {
          mode: 'spot',
          onChangeMode,
          brushSize: 0.04,
          onChangeBrushSize: vi.fn(),
          feather: 0.45,
          onChangeFeather: vi.fn(),
          strokes,
          onUndoStroke,
          onClearAll,
        }),
        createElement(MagnifierLoupe, {
          active: true,
          pointer: { x: 0.5, y: 0.5 },
          sourceCanvas: null,
          brushSize: 0.04,
        })
      )
    );

    expect(screen.getByTestId('panel-heal')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('heal-mode-stroke'));
    expect(onChangeMode).toHaveBeenCalledWith('stroke');

    fireEvent.click(screen.getByTestId('heal-undo-btn'));
    expect(onUndoStroke).toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('heal-clear-btn'));
    expect(onClearAll).toHaveBeenCalled();

    expect(screen.getByTestId('heal-magnifier-loupe')).toBeInTheDocument();
    expect(screen.getByTestId('heal-loupe-canvas')).toBeInTheDocument();
    expect(screen.getByTestId('heal-loupe-brush-ring')).toBeInTheDocument();
  });
});
