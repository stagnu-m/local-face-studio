import { nativeBridge } from '../bridge/nativeBridge';
import type { FaceLandmarks, NormalizedRect, Point2D } from '../types/studio';
import { clamp01 } from './adjustments';

/**
 * Computes an offline per-pixel skin-tone weight [0..1] using YCbCr chrominance
 * clustering across diverse skin tones.
 */
export function computeSkinMask(imageData: ImageData): Float32Array {
  const { width, height, data } = imageData;
  const mask = new Float32Array(width * height);

  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];

    if (r < 40 || r <= g || r <= b || r - Math.min(g, b) < 10) {
      continue;
    }

    const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
    const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;

    if (cb >= 74 && cb <= 132 && cr >= 132 && cr <= 180) {
      const cbCenter = 1 - Math.abs(cb - 104) / 30;
      const crCenter = 1 - Math.abs(cr - 154) / 26;
      mask[p] = clamp01(Math.min(cbCenter, crCenter) * 1.25);
    }
  }

  return mask;
}

function buildJawContour(bounds: NormalizedRect): Point2D[] {
  const cx = bounds.x + bounds.width * 0.5;
  const topY = bounds.y + bounds.height * 0.36;
  const chinY = bounds.y + bounds.height * 0.98;
  const rx = bounds.width * 0.48;
  const pts: Point2D[] = [];
  const steps = 9;
  for (let i = 0; i < steps; i++) {
    const t = i / (steps - 1); // 0 (left) -> 1 (right)
    const angle = Math.PI * (1 - t); // pi -> 0
    const x = cx + Math.cos(angle) * rx;
    const y = topY + Math.sin(angle) * (chinY - topY);
    pts.push({ x: clamp01(x), y: clamp01(y) });
  }
  return pts;
}

/**
 * Pure-JS offline face-region & landmark detector combining skin-chrominance
 * clustering with facial anthropometric proportions.
 */
export function detectFaceLandmarksFromImageData(imageData: ImageData): FaceLandmarks {
  const { width, height } = imageData;
  const skinMask = computeSkinMask(imageData);

  // Focus skin clustering on upper-center portrait region to avoid hands/background clutter
  const minSearchX = Math.floor(width * 0.12);
  const maxSearchX = Math.ceil(width * 0.88);
  const minSearchY = Math.floor(height * 0.08);
  const maxSearchY = Math.ceil(height * 0.78);

  let weightSum = 0;
  let sumX = 0;
  let sumY = 0;

  for (let y = minSearchY; y < maxSearchY; y++) {
    for (let x = minSearchX; x < maxSearchX; x++) {
      const w = skinMask[y * width + x];
      if (w > 0.25) {
        weightSum += w;
        sumX += x * w;
        sumY += y * w;
      }
    }
  }

  const totalPixels = Math.max(1, width * height);
  const skinRatio = weightSum / totalPixels;

  let bounds: NormalizedRect;
  let confidence: number;

  if (skinRatio > 0.025) {
    const cx = sumX / weightSum / width;
    const cy = sumY / weightSum / height;

    // Measure spread (std dev) around weighted centroid
    let varX = 0;
    let varY = 0;
    for (let y = minSearchY; y < maxSearchY; y++) {
      for (let x = minSearchX; x < maxSearchX; x++) {
        const w = skinMask[y * width + x];
        if (w > 0.25) {
          const dx = x / width - cx;
          const dy = y / height - cy;
          varX += dx * dx * w;
          varY += dy * dy * w;
        }
      }
    }
    const stdX = Math.sqrt(varX / weightSum);
    const stdY = Math.sqrt(varY / weightSum);

    const bw = Math.min(0.66, Math.max(0.28, stdX * 3.5));
    const bh = Math.min(0.7, Math.max(0.34, stdY * 3.4));
    const bx = clamp01(cx - bw * 0.5);
    const by = clamp01(cy - bh * 0.48);

    bounds = {
      x: bx,
      y: by,
      width: Math.min(bw, 1 - bx),
      height: Math.min(bh, 1 - by),
    };
    confidence = clamp01(0.55 + Math.min(0.4, skinRatio * 2.5));
  } else {
    // Canonical portrait fallback when image is synthetic or non-skin-toned
    bounds = {
      x: 0.29,
      y: 0.21,
      width: 0.42,
      height: 0.48,
    };
    confidence = 0.4;
  }

  const cx = bounds.x + bounds.width * 0.5;
  const mouthY = bounds.y + bounds.height * 0.75;

  return {
    source: 'heuristic',
    confidence,
    bounds,
    leftEye: {
      x: clamp01(bounds.x + bounds.width * 0.34),
      y: clamp01(bounds.y + bounds.height * 0.39),
    },
    rightEye: {
      x: clamp01(bounds.x + bounds.width * 0.66),
      y: clamp01(bounds.y + bounds.height * 0.39),
    },
    nose: {
      x: clamp01(cx),
      y: clamp01(bounds.y + bounds.height * 0.56),
    },
    mouth: {
      x: clamp01(cx),
      y: clamp01(mouthY),
    },
    leftMouthCorner: {
      x: clamp01(cx - bounds.width * 0.16),
      y: clamp01(mouthY),
    },
    rightMouthCorner: {
      x: clamp01(cx + bounds.width * 0.16),
      y: clamp01(mouthY),
    },
    leftCheek: {
      x: clamp01(bounds.x + bounds.width * 0.26),
      y: clamp01(bounds.y + bounds.height * 0.58),
    },
    rightCheek: {
      x: clamp01(bounds.x + bounds.width * 0.74),
      y: clamp01(bounds.y + bounds.height * 0.58),
    },
    jawContour: buildJawContour(bounds),
  };
}

export async function detectFaceLandmarksWithFallback(
  imageData: ImageData,
  dataUrl?: string
): Promise<FaceLandmarks> {
  if (dataUrl) {
    const native = await nativeBridge.detectFaceLandmarks(dataUrl);
    if (native) {
      return native;
    }
  }
  return detectFaceLandmarksFromImageData(imageData);
}
