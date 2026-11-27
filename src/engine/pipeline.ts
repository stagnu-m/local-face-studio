import type {
  CropAspectPreset,
  CropState,
  NormalizedRect,
  PhotoEditState,
} from '../types/studio';
import {
  applyAdjustmentsToImageData,
  clamp01,
  cloneImageData,
  createCompatibleImageData,
} from './adjustments';
import { detectFaceLandmarksFromImageData } from './faceDetect';
import { applyFilterToImageData } from './filters';
import { applyPortraitEffectsToImageData, hasActivePortraitEffects } from './portrait';

export function getAspectRatioNumeric(
  aspect: CropAspectPreset,
  sourceWidth: number,
  sourceHeight: number
): number | null {
  switch (aspect) {
    case 'free':
      return null;
    case 'original':
      return sourceWidth > 0 && sourceHeight > 0 ? sourceWidth / sourceHeight : 1;
    case '1:1':
      return 1;
    case '4:5':
      return 4 / 5;
    case '3:4':
      return 3 / 4;
    case '16:9':
      return 16 / 9;
    case '9:16':
      return 9 / 16;
  }
}

export function computeCenteredAspectCrop(
  aspect: CropAspectPreset,
  sourceWidth: number,
  sourceHeight: number
): NormalizedRect {
  const targetRatio = getAspectRatioNumeric(aspect, sourceWidth, sourceHeight);
  if (!targetRatio || sourceWidth <= 0 || sourceHeight <= 0) {
    return { x: 0, y: 0, width: 1, height: 1 };
  }
  const srcRatio = sourceWidth / sourceHeight;
  if (Math.abs(srcRatio - targetRatio) < 0.001) {
    return { x: 0, y: 0, width: 1, height: 1 };
  }
  if (srcRatio > targetRatio) {
    const normW = targetRatio / srcRatio;
    return {
      x: (1 - normW) * 0.5,
      y: 0,
      width: normW,
      height: 1,
    };
  }
  const normH = srcRatio / targetRatio;
  return {
    x: 0,
    y: (1 - normH) * 0.5,
    width: 1,
    height: normH,
  };
}

export function isIdentityCrop(crop: CropState): boolean {
  return (
    crop.rotation === 0 &&
    !crop.flipHorizontal &&
    !crop.flipVertical &&
    Math.abs(crop.straighten) < 0.01 &&
    Math.abs(crop.rect.x) < 0.001 &&
    Math.abs(crop.rect.y) < 0.001 &&
    Math.abs(crop.rect.width - 1) < 0.001 &&
    Math.abs(crop.rect.height - 1) < 0.001
  );
}

function sampleRgbaBilinear(
  data: Uint8ClampedArray,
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
      data[i00 + c] * w00 +
        data[i10 + c] * w10 +
        data[i01 + c] * w01 +
        data[i11 + c] * w11
    );
  }
}

export function applyCropToImageData(source: ImageData, crop: CropState): ImageData {
  if (isIdentityCrop(crop)) {
    return cloneImageData(source);
  }

  const { width: srcW, height: srcH, data: srcData } = source;
  const swapDims = crop.rotation === 90 || crop.rotation === 270;
  const rotW = swapDims ? srcH : srcW;
  const rotH = swapDims ? srcW : srcH;

  // Step 1: Rotate + Flip into oriented buffer
  const oriented = new Uint8ClampedArray(rotW * rotH * 4);
  for (let y = 0; y < rotH; y++) {
    for (let x = 0; x < rotW; x++) {
      const fx = crop.flipHorizontal ? rotW - 1 - x : x;
      const fy = crop.flipVertical ? rotH - 1 - y : y;
      let sx = fx;
      let sy = fy;
      if (crop.rotation === 90) {
        sx = fy;
        sy = srcH - 1 - fx;
      } else if (crop.rotation === 180) {
        sx = srcW - 1 - fx;
        sy = srcH - 1 - fy;
      } else if (crop.rotation === 270) {
        sx = srcW - 1 - fy;
        sy = fx;
      }
      const sIdx = (sy * srcW + sx) * 4;
      const dIdx = (y * rotW + x) * 4;
      oriented[dIdx] = srcData[sIdx];
      oriented[dIdx + 1] = srcData[sIdx + 1];
      oriented[dIdx + 2] = srcData[sIdx + 2];
      oriented[dIdx + 3] = srcData[sIdx + 3];
    }
  }

  // Step 2: Straighten around oriented center (with slight auto-zoom to avoid black corners)
  let straightened = oriented;
  if (Math.abs(crop.straighten) >= 0.01) {
    const rad = (crop.straighten * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const absCos = Math.abs(cos);
    const absSin = Math.abs(sin);
    const scale = Math.max(
      (rotW * absCos + rotH * absSin) / Math.max(1, rotW),
      (rotW * absSin + rotH * absCos) / Math.max(1, rotH)
    );
    const invScale = 1 / Math.max(1, scale);
    const cx = (rotW - 1) * 0.5;
    const cy = (rotH - 1) * 0.5;
    straightened = new Uint8ClampedArray(rotW * rotH * 4);
    for (let y = 0; y < rotH; y++) {
      for (let x = 0; x < rotW; x++) {
        const dx = (x - cx) * invScale;
        const dy = (y - cy) * invScale;
        const sx = cx + dx * cos + dy * sin;
        const sy = cy - dx * sin + dy * cos;
        sampleRgbaBilinear(oriented, rotW, rotH, sx, sy, straightened, (y * rotW + x) * 4);
      }
    }
  }

  // Step 3: Normalized crop rect
  const rx = clamp01(crop.rect.x);
  const ry = clamp01(crop.rect.y);
  const rw = Math.max(0.05, Math.min(1 - rx, crop.rect.width));
  const rh = Math.max(0.05, Math.min(1 - ry, crop.rect.height));

  const cropX = Math.floor(rx * rotW);
  const cropY = Math.floor(ry * rotH);
  const cropW = Math.max(1, Math.min(rotW - cropX, Math.round(rw * rotW)));
  const cropH = Math.max(1, Math.min(rotH - cropY, Math.round(rh * rotH)));

  if (cropX === 0 && cropY === 0 && cropW === rotW && cropH === rotH) {
    return createCompatibleImageData(straightened, rotW, rotH);
  }

  const cropped = new Uint8ClampedArray(cropW * cropH * 4);
  for (let y = 0; y < cropH; y++) {
    const srcStart = ((cropY + y) * rotW + cropX) * 4;
    const dstStart = y * cropW * 4;
    cropped.set(straightened.subarray(srcStart, srcStart + cropW * 4), dstStart);
  }

  return createCompatibleImageData(cropped, cropW, cropH);
}

/**
 * Deterministic non-destructive edit pipeline:
 * Crop/Rotate -> Portrait Effects -> Adjustments -> Filter Preset Blend.
 */
export function processImageDataPipeline(
  source: ImageData,
  editState: PhotoEditState
): ImageData {
  const identityCrop = isIdentityCrop(editState.crop);
  let working = applyCropToImageData(source, editState.crop);

  if (hasActivePortraitEffects(editState.portrait)) {
    const landmarks =
      identityCrop && editState.landmarks
        ? editState.landmarks
        : detectFaceLandmarksFromImageData(working);
    working = applyPortraitEffectsToImageData(working, editState.portrait, landmarks);
  }

  working = applyAdjustmentsToImageData(working, editState.adjustments);
  working = applyFilterToImageData(working, editState.filterId, editState.filterIntensity);

  return working;
}

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load image'));
    img.src = src;
  });
}

export function extractImageDataFromSource(
  source: HTMLImageElement | HTMLCanvasElement,
  maxDimension?: number
): ImageData {
  const rawW =
    source instanceof HTMLImageElement ? source.naturalWidth || source.width : source.width;
  const rawH =
    source instanceof HTMLImageElement ? source.naturalHeight || source.height : source.height;
  const w = Math.max(1, rawW);
  const h = Math.max(1, rawH);

  let targetW = w;
  let targetH = h;
  if (maxDimension && Math.max(w, h) > maxDimension) {
    const ratio = maxDimension / Math.max(w, h);
    targetW = Math.max(1, Math.round(w * ratio));
    targetH = Math.max(1, Math.round(h * ratio));
  }

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return createCompatibleImageData(new Uint8ClampedArray(targetW * targetH * 4), targetW, targetH);
  }
  ctx.drawImage(source, 0, 0, targetW, targetH);
  return ctx.getImageData(0, 0, targetW, targetH);
}

export function renderEditPipelineToCanvas(
  source: HTMLImageElement | HTMLCanvasElement | ImageData,
  editState: PhotoEditState,
  targetCanvas?: HTMLCanvasElement,
  options?: { maxDimension?: number; bypassEdits?: boolean }
): HTMLCanvasElement {
  const canvas = targetCanvas ?? document.createElement('canvas');
  const sourceData =
    'data' in source
      ? source
      : extractImageDataFromSource(source, options?.maxDimension);

  const outputData = options?.bypassEdits
    ? cloneImageData(sourceData)
    : processImageDataPipeline(sourceData, editState);

  canvas.width = outputData.width;
  canvas.height = outputData.height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.putImageData(outputData, 0, 0);
  }
  return canvas;
}

export function exportCanvasToDataUrl(
  canvas: HTMLCanvasElement,
  mimeType: 'image/png' | 'image/jpeg' = 'image/png',
  quality = 0.92
): string {
  return canvas.toDataURL(mimeType, quality);
}

export function createThumbnailDataUrl(canvas: HTMLCanvasElement, maxSize = 280): string {
  const scale = Math.min(1, maxSize / Math.max(1, canvas.width, canvas.height));
  const thumbW = Math.max(1, Math.round(canvas.width * scale));
  const thumbH = Math.max(1, Math.round(canvas.height * scale));
  const thumb = document.createElement('canvas');
  thumb.width = thumbW;
  thumb.height = thumbH;
  const ctx = thumb.getContext('2d');
  if (ctx) {
    ctx.drawImage(canvas, 0, 0, thumbW, thumbH);
  }
  return thumb.toDataURL('image/jpeg', 0.82);
}
