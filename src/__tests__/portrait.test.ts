import { describe, expect, it } from 'vitest';
import { createCompatibleImageData } from '../engine/adjustments';
import {
  computeSkinMask,
  detectFaceLandmarksFromImageData,
  detectFaceLandmarksWithFallback,
} from '../engine/faceDetect';
import {
  applyPortraitEffectsToImageData,
  hasActivePortraitEffects,
} from '../engine/portrait';
import { createDefaultPortraitEffects } from '../types/studio';

function createSyntheticPortrait(width = 80, height = 100): ImageData {
  const data = new Uint8ClampedArray(width * height * 4);

  for (let y = 0; y < height; y++) {
    const ny = y / height;
    for (let x = 0; x < width; x++) {
      const nx = x / width;
      const idx = (y * width + x) * 4;

      // Face oval centered at (0.5, 0.44)
      const faceDist = Math.hypot((nx - 0.5) / 0.22, (ny - 0.44) / 0.25);
      if (faceDist <= 1.0) {
        // Skin tone with slight high-frequency checker texture to test smoothing
        const texture = (x + y) % 2 === 0 ? 12 : -12;
        data[idx] = Math.min(255, Math.max(0, 214 + texture));
        data[idx + 1] = Math.min(255, Math.max(0, 162 + texture));
        data[idx + 2] = Math.min(255, Math.max(0, 134 + texture));

        // Dark eyes around (0.43, 0.39) and (0.57, 0.39)
        const dLeftEye = Math.hypot((nx - 0.43) / 0.035, (ny - 0.39) / 0.025);
        const dRightEye = Math.hypot((nx - 0.57) / 0.035, (ny - 0.39) / 0.025);
        if (dLeftEye < 1 || dRightEye < 1) {
          data[idx] = 42;
          data[idx + 1] = 34;
          data[idx + 2] = 32;
        }

        // Mouth band around (0.5, 0.56)
        const dMouth = Math.hypot((nx - 0.5) / 0.075, (ny - 0.56) / 0.022);
        if (dMouth < 1) {
          data[idx] = 175;
          data[idx + 1] = 88;
          data[idx + 2] = 88;
        }
      } else {
        // Textured cool background to verify bokeh & dim
        const bgStripe = (x % 4 < 2 ? 25 : -25);
        data[idx] = 56 + bgStripe;
        data[idx + 1] = 74 + bgStripe;
        data[idx + 2] = 112 + bgStripe;
      }
      data[idx + 3] = 255;
    }
  }

  return createCompatibleImageData(data, width, height);
}

describe('Offline portrait detection & face effects', () => {
  it('detects skin mask and facial landmarks offline without native bridge', async () => {
    const portrait = createSyntheticPortrait(80, 100);
    const skinMask = computeSkinMask(portrait);

    // Center cheek pixel should have positive skin weight; top-left corner should be 0
    const cheekPixel = Math.floor(0.46 * 100) * 80 + Math.floor(0.42 * 80);
    expect(skinMask[cheekPixel]).toBeGreaterThan(0.3);
    expect(skinMask[0]).toBe(0);

    const landmarks = await detectFaceLandmarksWithFallback(portrait);
    expect(landmarks.source).toBe('heuristic');
    expect(landmarks.confidence).toBeGreaterThan(0.5);
    expect(landmarks.leftEye.x).toBeLessThan(landmarks.rightEye.x);
    expect(landmarks.mouth.y).toBeGreaterThan(landmarks.nose.y);
    expect(landmarks.jawContour.length).toBeGreaterThanOrEqual(5);

    // Non-skin monochrome fallback still returns canonical portrait geometry
    const gray = createCompatibleImageData(new Uint8ClampedArray(40 * 40 * 4).fill(128), 40, 40);
    const fallback = detectFaceLandmarksFromImageData(gray);
    expect(fallback.confidence).toBeLessThan(0.5);
    expect(fallback.bounds.width).toBeGreaterThan(0.2);
  });

  it('smooths skin texture while keeping background untouched', () => {
    const portrait = createSyntheticPortrait(80, 100);
    const landmarks = detectFaceLandmarksFromImageData(portrait);
    const effects = {
      ...createDefaultPortraitEffects(),
      skinSmooth: 85,
      blemishSoften: 60,
    };
    expect(hasActivePortraitEffects(effects)).toBe(true);

    const out = applyPortraitEffectsToImageData(portrait, effects, landmarks);

    // Measure adjacent pixel difference on cheek (nx=0.45, ny=0.47)
    const cy = Math.floor(0.47 * 100);
    const cx = Math.floor(0.45 * 80);
    const i1 = (cy * 80 + cx) * 4;
    const i2 = (cy * 80 + (cx + 1)) * 4;
    const origDiff = Math.abs(portrait.data[i1] - portrait.data[i2]);
    const smoothDiff = Math.abs(out.data[i1] - out.data[i2]);
    expect(smoothDiff).toBeLessThan(origDiff);

    // Top-left background pixel remains unchanged
    expect(out.data[0]).toBe(portrait.data[0]);
  });

  it('applies portrait glow, cheek blush, and eye brightening', () => {
    const portrait = createSyntheticPortrait(80, 100);
    const landmarks = detectFaceLandmarksFromImageData(portrait);
    const effects = {
      ...createDefaultPortraitEffects(),
      portraitGlow: 80,
      rosyBlush: 75,
      eyeBrighten: 80,
    };

    const out = applyPortraitEffectsToImageData(portrait, effects, landmarks);
    const noseIdx = (Math.floor(landmarks.nose.y * 100) * 80 + Math.floor(landmarks.nose.x * 80)) * 4;
    expect(out.data[noseIdx]).toBeGreaterThan(portrait.data[noseIdx]);

    const eyeIdx =
      (Math.floor(landmarks.leftEye.y * 100) * 80 + Math.floor(landmarks.leftEye.x * 80)) * 4;
    expect(out.data[eyeIdx] + out.data[eyeIdx + 1] + out.data[eyeIdx + 2]).toBeGreaterThan(
      portrait.data[eyeIdx] + portrait.data[eyeIdx + 1] + portrait.data[eyeIdx + 2]
    );
  });

  it('applies background bokeh blur and studio dim while preserving face center', () => {
    const portrait = createSyntheticPortrait(80, 100);
    const landmarks = detectFaceLandmarksFromImageData(portrait);
    const effects = {
      ...createDefaultPortraitEffects(),
      backgroundBlur: 90,
      backgroundDim: 80,
    };

    const out = applyPortraitEffectsToImageData(portrait, effects, landmarks);

    // Top-left corner (background) should be significantly dimmed and smoothed
    const origBg = portrait.data[0] + portrait.data[1] + portrait.data[2];
    const outBg = out.data[0] + out.data[1] + out.data[2];
    expect(outBg).toBeLessThan(origBg * 0.8);

    // Center of face remains bright
    const centerIdx = (44 * 80 + 40) * 4;
    expect(out.data[centerIdx]).toBe(portrait.data[centerIdx]);
  });

  it('applies playful smileLift, eyeEnlarge, and faceSlim warps non-destructively', () => {
    const portrait = createSyntheticPortrait(80, 100);
    const snapshot = new Uint8ClampedArray(portrait.data);
    const landmarks = detectFaceLandmarksFromImageData(portrait);
    const effects = {
      ...createDefaultPortraitEffects(),
      smileLift: 85,
      eyeEnlarge: 85,
      faceSlim: 85,
    };

    const out = applyPortraitEffectsToImageData(portrait, effects, landmarks);
    expect(Array.from(portrait.data)).toEqual(Array.from(snapshot));

    let changedPixels = 0;
    for (let i = 0; i < out.data.length; i += 4) {
      if (
        out.data[i] !== portrait.data[i] ||
        out.data[i + 1] !== portrait.data[i + 1] ||
        out.data[i + 2] !== portrait.data[i + 2]
      ) {
        changedPixels++;
      }
    }
    expect(changedPixels).toBeGreaterThan(20);
  });
});
