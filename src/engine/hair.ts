import type {
  FaceLandmarks,
  HairColorPresetId,
  HairMaskStroke,
  HairStudioState,
  Point2D,
} from '../types/studio';
import {
  clamp01,
  clampByte,
  cloneImageData,
  createCompatibleImageData,
  smoothstep,
} from './adjustments';
import { computeSkinMask, detectFaceLandmarksFromImageData } from './faceDetect';
import { applyWarpMeshToImageData, createWarpMesh } from './liquify';

export interface HairColorPreset {
  id: HairColorPresetId;
  name: string;
  swatchHex: string;
  rgb: [number, number, number];
  luminanceBias: number;
  chromaStrength: number;
}

export const HAIR_COLOR_PRESETS: HairColorPreset[] = [
  {
    id: 'natural',
    name: 'Natural',
    swatchHex: '#4b3b32',
    rgb: [75, 59, 50],
    luminanceBias: 0,
    chromaStrength: 0,
  },
  {
    id: 'blonde',
    name: 'Blonde',
    swatchHex: '#d8ad5e',
    rgb: [216, 173, 94],
    luminanceBias: 0.22,
    chromaStrength: 0.86,
  },
  {
    id: 'brunette',
    name: 'Brunette',
    swatchHex: '#7c4728',
    rgb: [124, 71, 40],
    luminanceBias: -0.02,
    chromaStrength: 0.86,
  },
  {
    id: 'espresso',
    name: 'Espresso',
    swatchHex: '#3c261b',
    rgb: [60, 38, 27],
    luminanceBias: -0.18,
    chromaStrength: 0.82,
  },
  {
    id: 'jet-black',
    name: 'Jet Black',
    swatchHex: '#181920',
    rgb: [24, 25, 32],
    luminanceBias: -0.3,
    chromaStrength: 0.88,
  },
  {
    id: 'auburn',
    name: 'Auburn',
    swatchHex: '#b84b26',
    rgb: [184, 75, 38],
    luminanceBias: 0.14,
    chromaStrength: 0.94,
  },
  {
    id: 'silver',
    name: 'Silver',
    swatchHex: '#a9b1bc',
    rgb: [169, 177, 188],
    luminanceBias: 0.16,
    chromaStrength: 0.86,
  },
  {
    id: 'rose-pastel',
    name: 'Rose Pastel',
    swatchHex: '#e28ea8',
    rgb: [226, 142, 168],
    luminanceBias: 0.2,
    chromaStrength: 0.9,
  },
];

export function getHairColorRgb(colorId: HairColorPresetId): [number, number, number] {
  const preset = HAIR_COLOR_PRESETS.find((p) => p.id === colorId) ?? HAIR_COLOR_PRESETS[0];
  return preset.rgb;
}

export function hasActiveHairStudio(hair: HairStudioState): boolean {
  return (
    (hair.colorId !== 'natural' && hair.intensity > 0) ||
    hair.shine > 0 ||
    hair.volume > 0 ||
    hair.flyawaySmooth > 0
  );
}

function closestPointOnSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): Point2D {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  if (lenSq <= 1e-12) {
    return { x: ax, y: ay };
  }
  const t = clamp01(((px - ax) * abx + (py - ay) * aby) / lenSq);
  return { x: ax + abx * t, y: ay + aby * t };
}

function normalizeStrokeRadius(brushSize: number, minDim = 500): number {
  if (!Number.isFinite(brushSize) || brushSize <= 0) {
    return 0.04;
  }
  if (brushSize > 1) {
    return Math.min(0.4, Math.max(0.01, brushSize / Math.max(1, minDim)));
  }
  return Math.min(0.45, Math.max(0.005, brushSize));
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) * 0.5;

  if (max === min) {
    return [0, 0, l];
  }
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) {
    h = (gn - bn) / d + (gn < bn ? 6 : 0);
  } else if (max === gn) {
    h = (bn - rn) / d + 2;
  } else {
    h = (rn - gn) / d + 4;
  }
  return [h / 6, s, l];
}

function hueToRgb(p: number, q: number, t: number): number {
  let tt = t;
  if (tt < 0) tt += 1;
  if (tt > 1) tt -= 1;
  if (tt < 1 / 6) return p + (q - p) * 6 * tt;
  if (tt < 1 / 2) return q;
  if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
  return p;
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s <= 1e-5) {
    const v = clampByte(l * 255);
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    clampByte(hueToRgb(p, q, h + 1 / 3) * 255),
    clampByte(hueToRgb(p, q, h) * 255),
    clampByte(hueToRgb(p, q, h - 1 / 3) * 255),
  ];
}

/**
 * Safely decodes an offline Vision VNGeneratePersonSegmentationRequest mask data URL
 * into a Float32Array [0..1] of size (width * height), shrinking the temporary canvas
 * immediately after reading pixels to avoid WKWebView memory growth.
 */
export async function decodePersonMaskToFloat32(
  personMaskDataUrl: string | undefined,
  width: number,
  height: number
): Promise<Float32Array | null> {
  if (!personMaskDataUrl || width <= 0 || height <= 0) {
    return null;
  }
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return null;
  }

  let img: HTMLImageElement;
  try {
    img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode person mask'));
      el.src = personMaskDataUrl;
    });
  } catch {
    return null;
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, width, height);
    const { data } = ctx.getImageData(0, 0, width, height);
    const mask = new Float32Array(width * height);
    for (let p = 0; p < mask.length; p++) {
      const idx = p * 4;
      const lum = (0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2]) / 255;
      const alpha = data[idx + 3] / 255;
      mask[p] = clamp01(lum * alpha);
    }
    return mask;
  } catch {
    return null;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Computes an offline per-pixel hair mask [0..1] combining:
 * 1) Optional Vision person segmentation mask
 * 2) Landmark-anchored crown & side halo geometric prior
 * 3) Face oval & facial skin color exclusion
 * 4) Crown hair-color clustering vs outer background separation
 * 5) Gradient boundary edge refinement
 * 6) Manual HairMaskStroke ('add' | 'erase') overrides
 */
export function computeHairMask(
  imageData: ImageData,
  landmarks?: FaceLandmarks | null,
  maskStrokes: HairMaskStroke[] = [],
  personMask?: Float32Array | null
): Float32Array {
  const { width, height, data } = imageData;
  const lm = landmarks ?? detectFaceLandmarksFromImageData(imageData);
  const skinMask = computeSkinMask(imageData);
  const mask = new Float32Array(width * height);
  const hasPersonMask = personMask != null && personMask.length === width * height;

  const b = lm.bounds;
  const cx = b.x + b.width * 0.5;
  const faceCy = b.y + b.height * 0.54;
  const faceRx = Math.max(0.1, b.width * 0.42);
  const faceRy = Math.max(0.12, b.height * 0.44);

  const crownCx = cx;
  const crownCy = b.y - b.height * 0.08;
  const crownRx = Math.max(0.18, b.width * 0.82);
  const crownRy = Math.max(0.22, b.height * 0.72);

  const drapeCy = b.y + b.height * 0.54;
  const drapeRx = Math.max(0.18, b.width * 0.86);
  const drapeRy = Math.max(0.24, b.height * 0.68);

  // Sample outer corner background color
  let bgR = 0;
  let bgG = 0;
  let bgB = 0;
  let bgCount = 0;
  const cornerW = Math.max(1, Math.floor(width * 0.08));
  const cornerH = Math.max(1, Math.floor(height * 0.08));
  for (let y = 0; y < cornerH; y++) {
    for (let x = 0; x < cornerW; x++) {
      for (const sx of [x, width - 1 - x]) {
        const idx = (y * width + sx) * 4;
        bgR += data[idx];
        bgG += data[idx + 1];
        bgB += data[idx + 2];
        bgCount++;
      }
    }
  }
  if (bgCount > 0) {
    bgR /= bgCount;
    bgG /= bgCount;
    bgB /= bgCount;
  }

  // Sample average facial skin color from interior cheek/face region
  let skinRefR = 0;
  let skinRefG = 0;
  let skinRefB = 0;
  let skinRefW = 0;
  const faceMinY = Math.max(0, Math.floor((faceCy - faceRy * 0.45) * height));
  const faceMaxY = Math.min(height, Math.ceil((faceCy + faceRy * 0.45) * height));
  const faceMinX = Math.max(0, Math.floor((cx - faceRx * 0.55) * width));
  const faceMaxX = Math.min(width, Math.ceil((cx + faceRx * 0.55) * width));
  for (let y = faceMinY; y < faceMaxY; y++) {
    for (let x = faceMinX; x < faceMaxX; x++) {
      const p = y * width + x;
      const sw = skinMask[p];
      if (sw > 0.25) {
        const idx = p * 4;
        skinRefR += data[idx] * sw;
        skinRefG += data[idx + 1] * sw;
        skinRefB += data[idx + 2] * sw;
        skinRefW += sw;
      }
    }
  }
  const hasSkinRef = skinRefW > 2;
  if (hasSkinRef) {
    skinRefR /= skinRefW;
    skinRefG /= skinRefW;
    skinRefB /= skinRefW;
  }

  // Sample crown seed region for hair color clustering (outside face interior)
  let seedR = 0;
  let seedG = 0;
  let seedB = 0;
  let seedW = 0;

  const seedMinY = Math.max(0, Math.floor((b.y - b.height * 0.65) * height));
  const seedMaxY = Math.min(height, Math.ceil((b.y + b.height * 0.14) * height));
  const seedMinX = Math.max(0, Math.floor((cx - b.width * 0.52) * width));
  const seedMaxX = Math.min(width, Math.ceil((cx + b.width * 0.52) * width));

  for (let y = seedMinY; y < seedMaxY; y++) {
    const ny = y / height;
    for (let x = seedMinX; x < seedMaxX; x++) {
      const nx = x / width;
      const p = y * width + x;
      const dFace = Math.hypot((nx - cx) / faceRx, (ny - faceCy) / faceRy);
      if (dFace < 0.9) continue;

      const idx = p * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const bv = data[idx + 2];
      const bgDist = Math.hypot(r - bgR, g - bgG, bv - bgB);
      const skinDiff = hasSkinRef
        ? smoothstep(14, 42, Math.hypot(r - skinRefR, g - skinRefG, bv - skinRefB))
        : 1;
      const personWeight = hasPersonMask ? 0.35 + 0.65 * personMask[p] : 1;
      const w = smoothstep(14, 48, bgDist) * (0.25 + 0.75 * skinDiff) * personWeight;
      if (w > 0.08) {
        seedR += r * w;
        seedG += g * w;
        seedB += bv * w;
        seedW += w;
      }
    }
  }

  const hasHairSeed = seedW > 4;
  if (hasHairSeed) {
    seedR /= seedW;
    seedG /= seedW;
    seedB /= seedW;
  }

  for (let y = 0; y < height; y++) {
    const ny = y / height;
    const yPrev = y > 0 ? y - 1 : 0;
    const yNext = y < height - 1 ? y + 1 : height - 1;
    for (let x = 0; x < width; x++) {
      const nx = x / width;
      const p = y * width + x;

      // Halo prior: crown cap + lower side drapes
      const dCrown = Math.hypot((nx - crownCx) / crownRx, (ny - crownCy) / crownRy);
      const crownPrior = 1 - smoothstep(0.58, 1.08, dCrown);

      const dDrape = Math.hypot((nx - crownCx) / drapeRx, (ny - drapeCy) / drapeRy);
      const sideBand = smoothstep(0.7, 1.05, Math.abs(nx - cx) / Math.max(0.08, faceRx));
      const drapePrior =
        ny > crownCy ? (1 - smoothstep(0.62, 1.08, dDrape)) * sideBand : 0;

      const haloPrior = Math.max(crownPrior, drapePrior);
      if (haloPrior <= 0.01) continue;

      const dFace = Math.hypot((nx - cx) / faceRx, (ny - faceCy) / faceRy);
      const outsideFace = smoothstep(0.78, 1.04, dFace);
      if (outsideFace <= 0.01) continue;

      const idx = p * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const bv = data[idx + 2];

      const skinRefRejection = hasSkinRef
        ? smoothstep(12, 36, Math.hypot(r - skinRefR, g - skinRefG, bv - skinRefB))
        : 1 - skinMask[p] * 0.65;
      const skinGate =
        dFace < 1.12
          ? clamp01(1 - skinMask[p] * 0.85) * (0.25 + 0.75 * skinRefRejection)
          : 0.35 + 0.65 * skinRefRejection;

      let colorScore = 0.65;
      if (hasHairSeed) {
        const hairDist = Math.hypot(r - seedR, g - seedG, bv - seedB);
        const bgDist = Math.hypot(r - bgR, g - bgG, bv - bgB);
        const seedMatch = Math.exp(-(hairDist * hairDist) / (2 * 72 * 72));
        const bgReject = smoothstep(10, 42, bgDist);
        colorScore = seedMatch * (0.2 + 0.8 * bgReject);
      }

      // Incorporate Vision person segmentation mask when available
      const personGate = hasPersonMask ? smoothstep(0.15, 0.75, personMask[p]) : 1;
      if (personGate <= 0.01) continue;

      // Gradient boundary edge refinement
      const xPrev = x > 0 ? x - 1 : 0;
      const xNext = x < width - 1 ? x + 1 : width - 1;
      const iL = (y * width + xPrev) * 4;
      const iR = (y * width + xNext) * 4;
      const iU = (yPrev * width + x) * 4;
      const iD = (yNext * width + x) * 4;
      const gx =
        Math.abs(data[iR] - data[iL]) +
        Math.abs(data[iR + 1] - data[iL + 1]) +
        Math.abs(data[iR + 2] - data[iL + 2]);
      const gy =
        Math.abs(data[iD] - data[iU]) +
        Math.abs(data[iD + 1] - data[iU + 1]) +
        Math.abs(data[iD + 2] - data[iU + 2]);
      const edgeNorm = clamp01((gx + gy) / 480);
      const edgeRefine = 1 - edgeNorm * (1 - colorScore) * 0.55;

      mask[p] = clamp01(
        haloPrior * outsideFace * skinGate * colorScore * personGate * edgeRefine
      );
    }
  }

  // Apply manual refine mask strokes ('add' | 'erase')
  const minDim = Math.min(width, height);
  for (const stroke of maskStrokes) {
    if (!stroke.points || stroke.points.length === 0) continue;
    const radius = normalizeStrokeRadius(stroke.brushSize, minDim);

    let minX = 1;
    let maxX = 0;
    let minY = 1;
    let maxY = 0;
    for (const pt of stroke.points) {
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.y > maxY) maxY = pt.y;
    }

    const px0 = Math.max(0, Math.floor((minX - radius) * width));
    const px1 = Math.min(width - 1, Math.ceil((maxX + radius) * width));
    const py0 = Math.max(0, Math.floor((minY - radius) * height));
    const py1 = Math.min(height - 1, Math.ceil((maxY + radius) * height));

    for (let y = py0; y <= py1; y++) {
      const ny = y / height;
      for (let x = px0; x <= px1; x++) {
        const nx = x / width;
        let minDist = Infinity;

        if (stroke.points.length === 1) {
          minDist = Math.hypot(nx - stroke.points[0].x, ny - stroke.points[0].y);
        } else {
          for (let s = 1; s < stroke.points.length; s++) {
            const a = stroke.points[s - 1];
            const bPt = stroke.points[s];
            const cp = closestPointOnSegment(nx, ny, a.x, a.y, bPt.x, bPt.y);
            const d = Math.hypot(nx - cp.x, ny - cp.y);
            if (d < minDist) minDist = d;
          }
        }

        if (minDist >= radius) continue;
        const t = minDist / radius;
        const falloff = t <= 0.55 ? 1 : 1 - smoothstep(0.55, 1.0, t);
        const p = y * width + x;

        if (stroke.mode === 'add') {
          mask[p] = clamp01(Math.max(mask[p], falloff));
        } else {
          mask[p] = clamp01(mask[p] * (1 - falloff));
        }
      }
    }
  }

  return mask;
}

/**
 * Encodes a Float32Array [0..1] hair mask into an 8-bit RGBA texture buffer
 * for WebGL2 GPU hair tinting & shine preview.
 */
export function encodeHairMaskToRgba8(
  mask: Float32Array,
  width: number,
  height: number
): Uint8Array {
  const len = Math.max(0, width * height);
  const rgba = new Uint8Array(len * 4);
  for (let i = 0; i < len; i++) {
    const m = Math.max(0, Math.min(255, Math.round(clamp01(mask[i] ?? 0) * 255)));
    const idx = i * 4;
    rgba[idx] = m;
    rgba[idx + 1] = m;
    rgba[idx + 2] = m;
    rgba[idx + 3] = 255;
  }
  return rgba;
}

/**
 * Builds a localized liquify WarpMeshState restricted to the hair mask for subtle
 * crown & side hair volume expansion while keeping facial features anchored.
 */
function buildHairVolumeMesh(
  hairMask: Float32Array,
  width: number,
  height: number,
  landmarks: FaceLandmarks,
  volume: number
) {
  const mesh = createWarpMesh(48, 48);
  const volAmt = clamp01(volume / 100);
  if (volAmt <= 0) return mesh;

  const b = landmarks.bounds;
  const cx = b.x + b.width * 0.5;
  const crownY = b.y + b.height * 0.22;
  const faceRx = Math.max(0.1, b.width * 0.42);
  const faceCy = b.y + b.height * 0.55;
  const faceRy = Math.max(0.12, b.height * 0.44);

  const { cols, rows } = mesh;
  const colDenom = Math.max(1, cols - 1);
  const rowDenom = Math.max(1, rows - 1);

  for (let r = 0; r < rows; r++) {
    const vy = r / rowDenom;
    const py = Math.min(height - 1, Math.max(0, Math.round(vy * (height - 1))));
    const pyDown = Math.min(height - 1, py + Math.max(1, Math.round(height * 0.03)));
    for (let c = 0; c < cols; c++) {
      const vx = c / colDenom;
      const px = Math.min(width - 1, Math.max(0, Math.round(vx * (width - 1))));

      const dFace = Math.hypot((vx - cx) / faceRx, (vy - faceCy) / faceRy);
      const faceProtect = smoothstep(0.75, 1.08, dFace);
      const localMask =
        Math.max(hairMask[py * width + px], hairMask[pyDown * width + px] * 0.65) *
        faceProtect;

      if (localMask <= 0.02 || vy >= b.y + b.height * 0.72) continue;

      const dxCrown = vx - cx;
      const dyCrown = vy - crownY;
      const dist = Math.hypot(dxCrown, dyCrown);
      if (dist <= 1e-4) continue;

      const crownWeight = 1 - smoothstep(0.08, b.width * 1.15, dist);
      const push = volAmt * crownWeight * localMask * 0.075;
      const idx = r * cols + c;
      mesh.dx[idx] = (dxCrown / dist) * push;
      mesh.dy[idx] = (dyCrown / dist) * push * 1.15;
    }
  }

  return mesh;
}

function applyFlyawaySmoothPass(
  buf: Uint8ClampedArray,
  hairMask: Float32Array,
  width: number,
  height: number,
  flyawaySmooth: number
): void {
  const amt = clamp01(flyawaySmooth / 100);
  if (amt <= 0) return;

  const copy = new Uint8ClampedArray(buf);
  const radius = amt > 0.55 ? 2 : 1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      const m = hairMask[p];
      if (m <= 0.04) continue;

      const edgeBand = m < 0.72 ? 1.0 : 0.45;
      const blend = amt * 0.72 * edgeBand * smoothstep(0.04, 0.35, m);
      if (blend <= 0.01) continue;

      const idx = p * 4;
      const cr = copy[idx];
      const cg = copy[idx + 1];
      const cb = copy[idx + 2];

      let wSum = 0;
      let accR = 0;
      let accG = 0;
      let accB = 0;

      for (let ky = -radius; ky <= radius; ky++) {
        const sy = y + ky;
        if (sy < 0 || sy >= height) continue;
        for (let kx = -radius; kx <= radius; kx++) {
          const sx = x + kx;
          if (sx < 0 || sx >= width) continue;
          const sIdx = (sy * width + sx) * 4;
          const dr = copy[sIdx] - cr;
          const dg = copy[sIdx + 1] - cg;
          const db = copy[sIdx + 2] - cb;
          const d2 = dr * dr + dg * dg + db * db;
          const w = Math.exp(-d2 / (2 * 38 * 38));
          wSum += w;
          accR += copy[sIdx] * w;
          accG += copy[sIdx + 1] * w;
          accB += copy[sIdx + 2] * w;
        }
      }

      if (wSum > 0) {
        buf[idx] = clampByte(cr + (accR / wSum - cr) * blend);
        buf[idx + 1] = clampByte(cg + (accG / wSum - cg) * blend);
        buf[idx + 2] = clampByte(cb + (accB / wSum - cb) * blend);
      }
    }
  }
}

/**
 * Applies the 100% offline Hair Studio pipeline:
 * 1) Hair segmentation (with optional Vision personMask + manual refine strokes)
 * 2) Localized crown/side volume boost (reusing liquify warp mesh restricted to hair mask)
 * 3) Flyaway strand smoothing
 * 4) Luminance-preserving hair color tinting + specular shine
 */
export function applyHairStudioToImageData(
  source: ImageData,
  hair: HairStudioState,
  providedLandmarks?: FaceLandmarks | null,
  personMask?: Float32Array | null
): ImageData {
  if (!hasActiveHairStudio(hair)) {
    return cloneImageData(source);
  }

  const { width, height } = source;
  const landmarks = providedLandmarks ?? detectFaceLandmarksFromImageData(source);
  const initialMask = computeHairMask(source, landmarks, hair.maskStrokes, personMask);

  let workingData = source;
  let hairMask = initialMask;

  if (hair.volume > 0) {
    const volMesh = buildHairVolumeMesh(
      initialMask,
      width,
      height,
      landmarks,
      hair.volume
    );
    workingData = applyWarpMeshToImageData(source, volMesh);
    hairMask = computeHairMask(workingData, landmarks, hair.maskStrokes, personMask);
  }

  const working = new Uint8ClampedArray(workingData.data);

  if (hair.flyawaySmooth > 0) {
    applyFlyawaySmoothPass(working, hairMask, width, height, hair.flyawaySmooth);
  }

  const preset =
    HAIR_COLOR_PRESETS.find((p) => p.id === hair.colorId) ?? HAIR_COLOR_PRESETS[0];
  const colorAmt =
    hair.colorId !== 'natural' ? clamp01(hair.intensity / 100) : 0;
  const shineAmt = clamp01(hair.shine / 100);

  if (colorAmt > 0 || shineAmt > 0) {
    const [targetH, targetS] = rgbToHsl(preset.rgb[0], preset.rgb[1], preset.rgb[2]);
    const b = landmarks.bounds;
    const crownBandY = b.y + b.height * 0.08;
    const crownBandSpan = Math.max(0.08, b.height * 0.24);

    for (let y = 0; y < height; y++) {
      const ny = y / height;
      const archGloss =
        shineAmt > 0
          ? Math.exp(-Math.pow((ny - crownBandY) / crownBandSpan, 2))
          : 0;

      for (let x = 0; x < width; x++) {
        const p = y * width + x;
        const m = hairMask[p];
        if (m <= 0.02) continue;

        const idx = p * 4;
        let r = working[idx];
        let g = working[idx + 1];
        let bv = working[idx + 2];

        const [origH, origS, origL] = rgbToHsl(r, g, bv);

        // Strictly monotonic luminance mapping preserves highlight > shadow ordering
        let nextL = origL;
        if (colorAmt > 0 && Math.abs(preset.luminanceBias) > 1e-4) {
          const gamma = Math.pow(2, -preset.luminanceBias * colorAmt * 1.45);
          const curvedL = clamp01(Math.pow(clamp01(origL), gamma));
          nextL = origL + (curvedL - origL) * m;
        }

        if (shineAmt > 0) {
          const spec = smoothstep(0.18, 0.88, nextL) * (0.45 + 0.55 * archGloss);
          const glossDelta = shineAmt * m * (0.04 + 0.16 * spec);
          nextL = clamp01(nextL + glossDelta * (1 - nextL * 0.35));
        }

        if (colorAmt > 0) {
          const blend = colorAmt * preset.chromaStrength;
          const nextS = origS + (targetS - origS) * blend;
          let dh = targetH - origH;
          if (dh > 0.5) dh -= 1;
          if (dh < -0.5) dh += 1;
          const nextH = (origH + dh * blend + 1) % 1;
          const [cr, cg, cb] = hslToRgb(nextH, clamp01(nextS), nextL);
          r = r + (cr - r) * m;
          g = g + (cg - g) * m;
          bv = bv + (cb - bv) * m;
        } else if (shineAmt > 0) {
          const [sr, sg, sb] = hslToRgb(origH, origS, nextL);
          r = sr;
          g = sg;
          bv = sb;
        }

        working[idx] = clampByte(r);
        working[idx + 1] = clampByte(g);
        working[idx + 2] = clampByte(bv);
      }
    }
  }

  return createCompatibleImageData(working, width, height);
}
