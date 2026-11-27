import type { FaceLandmarks, Point2D, PortraitEffectsState } from '../types/studio';
import {
  clamp01,
  clampByte,
  cloneImageData,
  createCompatibleImageData,
  smoothstep,
} from './adjustments';
import { computeSkinMask, detectFaceLandmarksFromImageData } from './faceDetect';

export function hasActivePortraitEffects(effects: PortraitEffectsState): boolean {
  return (
    effects.skinSmooth > 0 ||
    effects.blemishSoften > 0 ||
    effects.portraitGlow > 0 ||
    effects.rosyBlush > 0 ||
    effects.eyeBrighten > 0 ||
    effects.backgroundBlur > 0 ||
    effects.backgroundDim > 0 ||
    effects.smileLift > 0 ||
    effects.eyeEnlarge > 0 ||
    effects.faceSlim > 0
  );
}

function buildFeatureProtectionWeight(
  nx: number,
  ny: number,
  landmarks: FaceLandmarks
): number {
  const { bounds, leftEye, rightEye, mouth } = landmarks;
  const eyeRx = Math.max(0.03, bounds.width * 0.13);
  const eyeRy = Math.max(0.02, bounds.height * 0.08);
  const mouthRx = Math.max(0.04, bounds.width * 0.22);
  const mouthRy = Math.max(0.022, bounds.height * 0.09);

  const dLeft = Math.hypot((nx - leftEye.x) / eyeRx, (ny - leftEye.y) / eyeRy);
  const dRight = Math.hypot((nx - rightEye.x) / eyeRx, (ny - rightEye.y) / eyeRy);
  const dMouth = Math.hypot((nx - mouth.x) / mouthRx, (ny - mouth.y) / mouthRy);

  const protect = Math.max(
    1 - smoothstep(0.65, 1.2, dLeft),
    1 - smoothstep(0.65, 1.2, dRight),
    1 - smoothstep(0.7, 1.25, dMouth)
  );
  return clamp01(1 - protect);
}

function buildSubjectMask(
  width: number,
  height: number,
  landmarks: FaceLandmarks
): Float32Array {
  const mask = new Float32Array(width * height);
  const b = landmarks.bounds;
  const faceCx = b.x + b.width * 0.5;
  const faceCy = b.y + b.height * 0.48;
  const faceRx = Math.max(0.14, b.width * 0.62);
  const faceRy = Math.max(0.18, b.height * 0.64);

  const torsoCx = faceCx;
  const torsoCy = b.y + b.height * 1.28;
  const torsoRx = Math.max(0.22, b.width * 1.05);
  const torsoRy = Math.max(0.24, b.height * 0.72);

  for (let y = 0; y < height; y++) {
    const ny = y / height;
    for (let x = 0; x < width; x++) {
      const nx = x / width;
      const dFace = Math.hypot((nx - faceCx) / faceRx, (ny - faceCy) / faceRy);
      const dTorso = Math.hypot((nx - torsoCx) / torsoRx, (ny - torsoCy) / torsoRy);
      const faceVal = 1 - smoothstep(0.72, 1.18, dFace);
      const torsoVal = 1 - smoothstep(0.72, 1.22, dTorso);
      mask[y * width + x] = Math.max(faceVal, torsoVal);
    }
  }
  return mask;
}

function separableBoxBlur(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  radius: number
): Uint8ClampedArray {
  const r = Math.max(1, Math.round(radius));
  const temp = new Uint8ClampedArray(data.length);
  const out = new Uint8ClampedArray(data.length);

  // Horizontal pass using sliding window
  for (let y = 0; y < height; y++) {
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    const rowOffset = y * width * 4;
    const windowSize = r * 2 + 1;

    for (let k = -r; k <= r; k++) {
      const sx = k < 0 ? 0 : k >= width ? width - 1 : k;
      const idx = rowOffset + sx * 4;
      sumR += data[idx];
      sumG += data[idx + 1];
      sumB += data[idx + 2];
    }

    for (let x = 0; x < width; x++) {
      const outIdx = rowOffset + x * 4;
      temp[outIdx] = Math.round(sumR / windowSize);
      temp[outIdx + 1] = Math.round(sumG / windowSize);
      temp[outIdx + 2] = Math.round(sumB / windowSize);
      temp[outIdx + 3] = data[outIdx + 3];

      const removeX = Math.max(0, x - r);
      const addX = Math.min(width - 1, x + r + 1);
      const rIdx = rowOffset + removeX * 4;
      const aIdx = rowOffset + addX * 4;
      sumR += data[aIdx] - data[rIdx];
      sumG += data[aIdx + 1] - data[rIdx + 1];
      sumB += data[aIdx + 2] - data[rIdx + 2];
    }
  }

  // Vertical pass using sliding window
  for (let x = 0; x < width; x++) {
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    const colOffset = x * 4;
    const windowSize = r * 2 + 1;

    for (let k = -r; k <= r; k++) {
      const sy = k < 0 ? 0 : k >= height ? height - 1 : k;
      const idx = sy * width * 4 + colOffset;
      sumR += temp[idx];
      sumG += temp[idx + 1];
      sumB += temp[idx + 2];
    }

    for (let y = 0; y < height; y++) {
      const outIdx = y * width * 4 + colOffset;
      out[outIdx] = Math.round(sumR / windowSize);
      out[outIdx + 1] = Math.round(sumG / windowSize);
      out[outIdx + 2] = Math.round(sumB / windowSize);
      out[outIdx + 3] = temp[outIdx + 3];

      const removeY = Math.max(0, y - r);
      const addY = Math.min(height - 1, y + r + 1);
      const rIdx = removeY * width * 4 + colOffset;
      const aIdx = addY * width * 4 + colOffset;
      sumR += temp[aIdx] - temp[rIdx];
      sumG += temp[aIdx + 1] - temp[rIdx + 1];
      sumB += temp[aIdx + 2] - temp[rIdx + 2];
    }
  }

  return out;
}

function applyEdgePreservingSkinSmooth(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  landmarks: FaceLandmarks,
  skinSmooth: number,
  blemishSoften: number
): void {
  const smoothAmt = clamp01(skinSmooth / 100);
  const softenAmt = clamp01(blemishSoften / 100);
  if (smoothAmt <= 0 && softenAmt <= 0) return;

  const skinProb = computeSkinMask(createCompatibleImageData(buf, width, height));
  const b = landmarks.bounds;
  const faceCx = b.x + b.width * 0.5;
  const faceCy = b.y + b.height * 0.5;
  const faceRx = Math.max(0.12, b.width * 0.58);
  const faceRy = Math.max(0.15, b.height * 0.62);

  const radius = smoothAmt > 0.5 ? 3 : 2;
  const rangeSigma = 22 + smoothAmt * 26;
  const invTwoSigma2 = 1 / (2 * rangeSigma * rangeSigma);
  const copy = new Uint8ClampedArray(buf);

  // Compute fast blurred reference for blemish/high-frequency softening
  const fineBlur = softenAmt > 0 ? separableBoxBlur(copy, width, height, 2) : null;

  for (let y = 0; y < height; y++) {
    const ny = y / height;
    for (let x = 0; x < width; x++) {
      const nx = x / width;
      const dFace = Math.hypot((nx - faceCx) / faceRx, (ny - faceCy) / faceRy);
      if (dFace > 1.25) continue;

      const p = y * width + x;
      const faceWeight = 1 - smoothstep(0.85, 1.25, dFace);
      const featureProtect = buildFeatureProtectionWeight(nx, ny, landmarks);
      // Blend detected skin weight with gentle interior face weight for synthetic robustness
      const skinWeight = Math.max(skinProb[p], faceWeight * 0.35) * faceWeight * featureProtect;
      if (skinWeight <= 0.04) continue;

      const idx = p * 4;
      const cr = copy[idx];
      const cg = copy[idx + 1];
      const cb = copy[idx + 2];

      let targetR = cr;
      let targetG = cg;
      let targetB = cb;

      if (smoothAmt > 0) {
        let wSum = 0;
        let accR = 0;
        let accG = 0;
        let accB = 0;

        for (let ky = -radius; ky <= radius; ky += 1) {
          const sy = y + ky;
          if (sy < 0 || sy >= height) continue;
          for (let kx = -radius; kx <= radius; kx += 1) {
            const sx = x + kx;
            if (sx < 0 || sx >= width) continue;
            const sIdx = (sy * width + sx) * 4;
            const dr = copy[sIdx] - cr;
            const dg = copy[sIdx + 1] - cg;
            const db = copy[sIdx + 2] - cb;
            const colorDist2 = dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11;
            const w = Math.exp(-colorDist2 * invTwoSigma2);
            wSum += w;
            accR += copy[sIdx] * w;
            accG += copy[sIdx + 1] * w;
            accB += copy[sIdx + 2] * w;
          }
        }

        if (wSum > 0) {
          const bilatR = accR / wSum;
          const bilatG = accG / wSum;
          const bilatB = accB / wSum;
          const blend = smoothAmt * 0.85 * skinWeight;
          targetR = cr + (bilatR - cr) * blend;
          targetG = cg + (bilatG - cg) * blend;
          targetB = cb + (bilatB - cb) * blend;
        }
      }

      if (softenAmt > 0 && fineBlur) {
        const diffR = fineBlur[idx] - targetR;
        const diffG = fineBlur[idx + 1] - targetG;
        const diffB = fineBlur[idx + 2] - targetB;
        const softBlend = softenAmt * 0.65 * skinWeight;
        targetR += diffR * softBlend;
        targetG += diffG * softBlend;
        targetB += diffB * softBlend;
      }

      buf[idx] = clampByte(targetR);
      buf[idx + 1] = clampByte(targetG);
      buf[idx + 2] = clampByte(targetB);
    }
  }
}

function applyPortraitLightingAndFeatures(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  landmarks: FaceLandmarks,
  effects: PortraitEffectsState
): void {
  const glowAmt = clamp01(effects.portraitGlow / 100);
  const blushAmt = clamp01(effects.rosyBlush / 100);
  const eyeBrightAmt = clamp01(effects.eyeBrighten / 100);
  if (glowAmt <= 0 && blushAmt <= 0 && eyeBrightAmt <= 0) return;

  const b = landmarks.bounds;
  const faceCx = b.x + b.width * 0.5;
  const faceCy = b.y + b.height * 0.45;
  const glowRx = Math.max(0.18, b.width * 0.72);
  const glowRy = Math.max(0.2, b.height * 0.74);

  const blushRx = Math.max(0.04, b.width * 0.16);
  const blushRy = Math.max(0.03, b.height * 0.11);

  const eyeRx = Math.max(0.03, b.width * 0.13);
  const eyeRy = Math.max(0.02, b.height * 0.085);
  const mouthRx = Math.max(0.04, b.width * 0.2);
  const mouthRy = Math.max(0.022, b.height * 0.085);

  for (let y = 0; y < height; y++) {
    const ny = y / height;
    for (let x = 0; x < width; x++) {
      const nx = x / width;
      const idx = (y * width + x) * 4;
      let r = buf[idx];
      let g = buf[idx + 1];
      let bv = buf[idx + 2];

      if (glowAmt > 0) {
        const dGlow = Math.hypot((nx - faceCx) / glowRx, (ny - faceCy) / glowRy);
        const w = (1 - smoothstep(0.1, 1.15, dGlow)) * glowAmt;
        if (w > 0) {
          const mul = 1 + w * 0.18;
          r = r * mul + w * 11;
          g = g * mul + w * 8;
          bv = bv * mul + w * 4;
        }
      }

      if (blushAmt > 0) {
        const dL = Math.hypot(
          (nx - landmarks.leftCheek.x) / blushRx,
          (ny - landmarks.leftCheek.y) / blushRy
        );
        const dR = Math.hypot(
          (nx - landmarks.rightCheek.x) / blushRx,
          (ny - landmarks.rightCheek.y) / blushRy
        );
        const w = Math.max(1 - smoothstep(0.0, 1.0, dL), 1 - smoothstep(0.0, 1.0, dR)) * blushAmt;
        if (w > 0) {
          const tint = w * 0.28;
          r = r + (228 - r) * tint;
          g = g + (116 - g) * (tint * 0.6);
          bv = bv + (120 - bv) * (tint * 0.55);
        }
      }

      if (eyeBrightAmt > 0) {
        const dEyeL = Math.hypot(
          (nx - landmarks.leftEye.x) / eyeRx,
          (ny - landmarks.leftEye.y) / eyeRy
        );
        const dEyeR = Math.hypot(
          (nx - landmarks.rightEye.x) / eyeRx,
          (ny - landmarks.rightEye.y) / eyeRy
        );
        const dMouth = Math.hypot(
          (nx - landmarks.mouth.x) / mouthRx,
          (ny - landmarks.mouth.y) / mouthRy
        );
        const w =
          Math.max(
            1 - smoothstep(0.15, 1.0, dEyeL),
            1 - smoothstep(0.15, 1.0, dEyeR),
            (1 - smoothstep(0.15, 1.0, dMouth)) * 0.65
          ) * eyeBrightAmt;
        if (w > 0) {
          const lift = w * 24;
          const contrast = 1 + w * 0.14;
          r = (r - 127.5) * contrast + 127.5 + lift;
          g = (g - 127.5) * contrast + 127.5 + lift;
          bv = (bv - 127.5) * contrast + 127.5 + lift * 1.04;
        }
      }

      buf[idx] = clampByte(r);
      buf[idx + 1] = clampByte(g);
      buf[idx + 2] = clampByte(bv);
    }
  }
}

function applyBackgroundDepth(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  landmarks: FaceLandmarks,
  backgroundBlur: number,
  backgroundDim: number
): void {
  const blurAmt = clamp01(backgroundBlur / 100);
  const dimAmt = clamp01(backgroundDim / 100);
  if (blurAmt <= 0 && dimAmt <= 0) return;

  const subjectMask = buildSubjectMask(width, height, landmarks);
  const blurred = blurAmt > 0 ? separableBoxBlur(buf, width, height, 2 + blurAmt * 8) : null;

  for (let p = 0; p < width * height; p++) {
    const bgWeight = 1 - subjectMask[p];
    if (bgWeight <= 0.01) continue;

    const idx = p * 4;
    let r = buf[idx];
    let g = buf[idx + 1];
    let b = buf[idx + 2];

    if (blurred && blurAmt > 0) {
      const k = bgWeight * blurAmt;
      r = r + (blurred[idx] - r) * k;
      g = g + (blurred[idx + 1] - g) * k;
      b = b + (blurred[idx + 2] - b) * k;
    }

    if (dimAmt > 0) {
      const dimMul = 1 - bgWeight * dimAmt * 0.56;
      r *= dimMul;
      g *= dimMul;
      b *= dimMul;
    }

    buf[idx] = clampByte(r);
    buf[idx + 1] = clampByte(g);
    buf[idx + 2] = clampByte(b);
  }
}

function sampleBilinear(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  sx: number,
  sy: number,
  out: Uint8ClampedArray,
  outIdx: number
): void {
  const cx = sx < 0 ? 0 : sx > width - 1 ? width - 1 : sx;
  const cy = sy < 0 ? 0 : sy > height - 1 ? height - 1 : sy;

  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = x0 < width - 1 ? x0 + 1 : x0;
  const y1 = y0 < height - 1 ? y0 + 1 : y0;

  const fx = cx - x0;
  const fy = cy - y0;
  const w00 = (1 - fx) * (1 - fy);
  const w10 = fx * (1 - fy);
  const w01 = (1 - fx) * fy;
  const w11 = fx * fy;

  const i00 = (y0 * width + x0) * 4;
  const i10 = (y0 * width + x1) * 4;
  const i01 = (y1 * width + x0) * 4;
  const i11 = (y1 * width + x1) * 4;

  for (let c = 0; c < 4; c++) {
    out[outIdx + c] = Math.round(
      src[i00 + c] * w00 +
        src[i10 + c] * w10 +
        src[i01 + c] * w01 +
        src[i11 + c] * w11
    );
  }
}

function applyExpressionAndWarp(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  landmarks: FaceLandmarks,
  effects: PortraitEffectsState
): Uint8ClampedArray {
  const smileAmt = clamp01(effects.smileLift / 100);
  const eyeAmt = clamp01(effects.eyeEnlarge / 100);
  const slimAmt = clamp01(effects.faceSlim / 100);
  if (smileAmt <= 0 && eyeAmt <= 0 && slimAmt <= 0) {
    return buf;
  }

  const out = new Uint8ClampedArray(buf.length);
  const b = landmarks.bounds;

  const eyeRadiusX = Math.max(12, b.width * 0.14 * width);
  const eyeRadiusY = Math.max(10, b.height * 0.1 * height);
  const eyeL: Point2D = { x: landmarks.leftEye.x * width, y: landmarks.leftEye.y * height };
  const eyeR: Point2D = { x: landmarks.rightEye.x * width, y: landmarks.rightEye.y * height };

  const mouthL: Point2D = {
    x: landmarks.leftMouthCorner.x * width,
    y: landmarks.leftMouthCorner.y * height,
  };
  const mouthR: Point2D = {
    x: landmarks.rightMouthCorner.x * width,
    y: landmarks.rightMouthCorner.y * height,
  };
  const smileRadius = Math.max(16, b.width * 0.16 * width);
  const smileLiftPx = smileAmt * Math.max(6, b.height * 0.045 * height);

  const jawCenterX = (b.x + b.width * 0.5) * width;
  const jawY = (b.y + b.height * 0.68) * height;
  const jawRadiusX = Math.max(20, b.width * 0.3 * width);
  const jawRadiusY = Math.max(24, b.height * 0.28 * height);
  const slimPullPx = slimAmt * Math.max(5, b.width * 0.045 * width);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sx = x;
      let sy = y;

      // 1. Eye enlarge (local radial magnification)
      if (eyeAmt > 0) {
        for (const eye of [eyeL, eyeR]) {
          const dx = x - eye.x;
          const dy = y - eye.y;
          const dist = Math.hypot(dx / eyeRadiusX, dy / eyeRadiusY);
          if (dist < 1) {
            const factor = (1 - dist * dist) * eyeAmt * 0.28;
            sx -= dx * factor;
            sy -= dy * factor;
          }
        }
      }

      // 2. Smile lift (pulls pixels slightly from below near outer mouth corners)
      if (smileAmt > 0) {
        for (const corner of [mouthL, mouthR]) {
          const dist = Math.hypot(x - corner.x, y - corner.y);
          if (dist < smileRadius) {
            const k = 1 - smoothstep(0, smileRadius, dist);
            sy += k * smileLiftPx;
            sx += (corner.x - x) * k * smileAmt * 0.08;
          }
        }
      }

      // 3. Face slim (pulls jawline flanks slightly inward by sampling outward)
      if (slimAmt > 0) {
        const dy = (y - jawY) / jawRadiusY;
        const dxCenter = x - jawCenterX;
        const absDx = Math.abs(dxCenter);
        if (Math.abs(dy) < 1 && absDx > jawRadiusX * 0.35 && absDx < jawRadiusX * 1.45) {
          const yWeight = 1 - smoothstep(0, 1, Math.abs(dy));
          const xRing =
            1 - smoothstep(0, jawRadiusX * 0.55, Math.abs(absDx - jawRadiusX * 0.95));
          const pull = yWeight * xRing * slimPullPx;
          sx += dxCenter >= 0 ? pull : -pull;
        }
      }

      const outIdx = (y * width + x) * 4;
      if (sx === x && sy === y) {
        out[outIdx] = buf[outIdx];
        out[outIdx + 1] = buf[outIdx + 1];
        out[outIdx + 2] = buf[outIdx + 2];
        out[outIdx + 3] = buf[outIdx + 3];
      } else {
        sampleBilinear(buf, width, height, sx, sy, out, outIdx);
      }
    }
  }

  return out;
}

export function applyPortraitEffectsToImageData(
  source: ImageData,
  effects: PortraitEffectsState,
  providedLandmarks?: FaceLandmarks | null
): ImageData {
  if (!hasActivePortraitEffects(effects)) {
    return cloneImageData(source);
  }

  const landmarks = providedLandmarks ?? detectFaceLandmarksFromImageData(source);
  const { width, height } = source;
  let working: Uint8ClampedArray = new Uint8ClampedArray(source.data);

  // 1. Facial expression / contour warps first so skin & lighting track the warped geometry
  working = applyExpressionAndWarp(working, width, height, landmarks, effects);

  // 2. Edge-preserving skin smoothing & blemish texture softening
  applyEdgePreservingSkinSmooth(
    working,
    width,
    height,
    landmarks,
    effects.skinSmooth,
    effects.blemishSoften
  );

  // 3. Portrait glow, rosy cheek blush, eye & smile brightening
  applyPortraitLightingAndFeatures(working, width, height, landmarks, effects);

  // 4. Depth bokeh blur & studio backdrop dim outside subject mask
  applyBackgroundDepth(
    working,
    width,
    height,
    landmarks,
    effects.backgroundBlur,
    effects.backgroundDim
  );

  return createCompatibleImageData(working, width, height);
}
