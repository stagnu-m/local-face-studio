import type { AdjustmentsState } from '../types/studio';

export function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0 || 1));
  return t * t * (3 - 2 * t);
}

export function createCompatibleImageData(
  data: Uint8ClampedArray,
  width: number,
  height: number
): ImageData {
  if (typeof ImageData !== 'undefined') {
    try {
      return new ImageData(new Uint8ClampedArray(data), width, height);
    } catch {
      // Fallback for mocked environments
    }
  }
  return {
    data: new Uint8ClampedArray(data),
    width,
    height,
    colorSpace: 'srgb',
  } as ImageData;
}

export function cloneImageData(src: ImageData): ImageData {
  return createCompatibleImageData(src.data, src.width, src.height);
}

export function hasActiveAdjustments(adj: AdjustmentsState): boolean {
  return (
    adj.exposure !== 0 ||
    adj.contrast !== 0 ||
    adj.saturation !== 0 ||
    adj.warmth !== 0 ||
    adj.highlights !== 0 ||
    adj.shadows !== 0 ||
    adj.sharpen !== 0 ||
    adj.vignette !== 0 ||
    adj.fade !== 0
  );
}

export function applyAdjustmentsToImageData(
  source: ImageData,
  adj: AdjustmentsState
): ImageData {
  const { width, height, data } = source;
  if (!hasActiveAdjustments(adj)) {
    return cloneImageData(source);
  }

  const out = new Uint8ClampedArray(data.length);

  const exposureMul = Math.pow(2, (adj.exposure / 100) * 1.15);
  const contrastFactor =
    adj.contrast >= 0
      ? 1 + (adj.contrast / 100) * 0.9
      : 1 / (1 + (-adj.contrast / 100) * 0.85);
  const satFactor = 1 + adj.saturation / 100;
  const warmthShift = (adj.warmth / 100) * 34;
  const highlightAmt = (adj.highlights / 100) * 58;
  const shadowAmt = (adj.shadows / 100) * 58;
  const fadeAmt = clamp01(adj.fade / 100);
  const blackFloor = fadeAmt * 34;
  const highlightCompress = 1 - fadeAmt * 0.14;
  const vignetteStrength = clamp01(adj.vignette / 100) * 0.72;

  const halfW = width * 0.5 || 1;
  const halfH = height * 0.5 || 1;

  for (let y = 0; y < height; y++) {
    const ny = (y - halfH) / halfH;
    const ny2 = ny * ny;
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      let r = data[idx];
      let g = data[idx + 1];
      let b = data[idx + 2];
      const a = data[idx + 3];

      // 1. Exposure
      if (adj.exposure !== 0) {
        r *= exposureMul;
        g *= exposureMul;
        b *= exposureMul;
      }

      // 2. Highlights & Shadows
      if (adj.highlights !== 0 || adj.shadows !== 0) {
        const lum = clamp01((0.299 * r + 0.587 * g + 0.114 * b) / 255);
        if (adj.highlights !== 0) {
          const hw = smoothstep(0.45, 1.0, lum);
          const delta = highlightAmt * hw;
          r += delta;
          g += delta;
          b += delta;
        }
        if (adj.shadows !== 0) {
          const sw = 1 - smoothstep(0.0, 0.55, lum);
          const delta = shadowAmt * sw;
          r += delta;
          g += delta;
          b += delta;
        }
      }

      // 3. Contrast around mid-gray
      if (adj.contrast !== 0) {
        r = (r - 127.5) * contrastFactor + 127.5;
        g = (g - 127.5) * contrastFactor + 127.5;
        b = (b - 127.5) * contrastFactor + 127.5;
      }

      // 4. Warmth (temperature)
      if (adj.warmth !== 0) {
        r += warmthShift;
        g += warmthShift * 0.15;
        b -= warmthShift;
      }

      // 5. Saturation (luminance-preserving)
      if (adj.saturation !== 0) {
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        r = lum + (r - lum) * satFactor;
        g = lum + (g - lum) * satFactor;
        b = lum + (b - lum) * satFactor;
      }

      // 6. Matte Fade (lifted blacks)
      if (fadeAmt > 0) {
        r = blackFloor + r * highlightCompress;
        g = blackFloor + g * highlightCompress;
        b = blackFloor + b * highlightCompress;
      }

      // 7. Vignette
      if (vignetteStrength > 0) {
        const nx = (x - halfW) / halfW;
        const dist = Math.sqrt(nx * nx + ny2);
        const vig = 1 - smoothstep(0.42, 1.38, dist) * vignetteStrength;
        r *= vig;
        g *= vig;
        b *= vig;
      }

      out[idx] = clampByte(r);
      out[idx + 1] = clampByte(g);
      out[idx + 2] = clampByte(b);
      out[idx + 3] = a;
    }
  }

  // 8. Sharpen (3x3 unsharp mask pass)
  if (adj.sharpen > 0 && width >= 3 && height >= 3) {
    const amount = (adj.sharpen / 100) * 1.15;
    const base = new Uint8ClampedArray(out);
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const idx = (y * width + x) * 4;
        const top = idx - width * 4;
        const bot = idx + width * 4;
        const left = idx - 4;
        const right = idx + 4;
        for (let c = 0; c < 3; c++) {
          const center = base[idx + c];
          const blur =
            (base[top + c] + base[bot + c] + base[left + c] + base[right + c]) * 0.25;
          out[idx + c] = clampByte(center + (center - blur) * amount);
        }
      }
    }
  }

  return createCompatibleImageData(out, width, height);
}
