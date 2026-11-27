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
import { applyHairStudioToImageData, hasActiveHairStudio } from './hair';
import { applyWarpMeshToImageData, hasActiveWarp } from './liquify';
import {
  applyPortraitEffectsToImageData,
  applyRetouchToImageData,
  hasActivePortraitEffects,
  hasActiveRetouch,
} from './portrait';
import { applyHealStrokesToImageData, hasActiveHealStrokes } from './spotHeal';
import { releaseCanvas } from './webglRenderer';

export const INTERACTIVE_PREVIEW_MAX_DIMENSION = 1080;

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

export interface PipelineUpstreamOptions {
  inpaintedLayer?: ImageData | null;
  personMask?: Float32Array | null;
}

function fitInpaintedLayer(layer: ImageData, width: number, height: number): ImageData {
  if (layer.width === width && layer.height === height) {
    return cloneImageData(layer);
  }
  if (typeof document !== 'undefined') {
    const srcCanvas = document.createElement('canvas');
    srcCanvas.width = layer.width;
    srcCanvas.height = layer.height;
    const dstCanvas = document.createElement('canvas');
    dstCanvas.width = width;
    dstCanvas.height = height;
    try {
      const srcCtx = srcCanvas.getContext('2d');
      const dstCtx = dstCanvas.getContext('2d');
      if (srcCtx && dstCtx) {
        srcCtx.putImageData(layer, 0, 0);
        dstCtx.drawImage(srcCanvas, 0, 0, width, height);
        return dstCtx.getImageData(0, 0, width, height);
      }
    } finally {
      releaseCanvas(srcCanvas);
      releaseCanvas(dstCanvas);
    }
  }
  return cloneImageData(layer);
}

/**
 * Runs all spatial / semantic upstream stages before tonal adjustments & filters.
 * Stack order: Crop/Rotate -> Object Removal -> Spot/Line Heal -> Liquify Warp
 * -> Retouch Suite + Portrait Effects -> Hair Studio.
 */
export function processUpstreamPipeline(
  source: ImageData,
  editState: PhotoEditState,
  options?: PipelineUpstreamOptions
): ImageData {
  const identityCrop = isIdentityCrop(editState.crop);
  let working = applyCropToImageData(source, editState.crop);

  if (options?.inpaintedLayer) {
    working = fitInpaintedLayer(options.inpaintedLayer, working.width, working.height);
  }

  if (hasActiveHealStrokes(editState.healStrokes)) {
    working = applyHealStrokesToImageData(working, editState.healStrokes);
  }

  if (hasActiveWarp(editState.liquify)) {
    working = applyWarpMeshToImageData(working, editState.liquify);
  }

  const needsRetouch = hasActiveRetouch(editState.retouch);
  const needsPortrait = hasActivePortraitEffects(editState.portrait);
  const needsHair = hasActiveHairStudio(editState.hair);

  const landmarks =
    needsRetouch || needsPortrait || needsHair
      ? identityCrop && editState.landmarks
        ? editState.landmarks
        : detectFaceLandmarksFromImageData(working)
      : null;

  if (needsRetouch) {
    working = applyRetouchToImageData(working, editState.retouch, landmarks);
  }

  if (needsPortrait) {
    working = applyPortraitEffectsToImageData(working, editState.portrait, landmarks);
  }

  if (needsHair) {
    working = applyHairStudioToImageData(
      working,
      editState.hair,
      landmarks,
      options?.personMask
    );
  }

  return working;
}

/**
 * Deterministic non-destructive edit pipeline:
 * Crop/Rotate -> Object Removal -> Spot/Line Heal -> Liquify Warp ->
 * Retouch Suite + Portrait Effects -> Hair Studio -> Adjustments -> Filter Preset.
 */
export function processImageDataPipeline(
  source: ImageData,
  editState: PhotoEditState,
  options?: PipelineUpstreamOptions
): ImageData {
  let working = processUpstreamPipeline(source, editState, options);
  working = applyAdjustmentsToImageData(working, editState.adjustments);
  working = applyFilterToImageData(working, editState.filterId, editState.filterIntensity);
  return working;
}

export interface InteractivePipelineCache {
  getUpstreamBuffer: (
    source: ImageData,
    editState: PhotoEditState,
    options?: PipelineUpstreamOptions
  ) => ImageData;
  invalidate: () => void;
}

/**
 * Caches intermediate upstream stage buffers on the interactive 1080px buffer
 * so 60 FPS slider drags and interactive brush strokes skip redundant CPU loops.
 */
export function createInteractivePipelineCache(): InteractivePipelineCache {
  let lastSource: ImageData | null = null;
  let lastCrop: CropState | null = null;
  let cachedCropped: ImageData | null = null;

  let lastObjBase: ImageData | null = null;
  let lastInpaintedLayer: ImageData | null = null;
  let cachedAfterObject: ImageData | null = null;

  let lastHealBase: ImageData | null = null;
  let lastHealStrokes: PhotoEditState['healStrokes'] | null = null;
  let cachedAfterHeal: ImageData | null = null;

  let lastWarpBase: ImageData | null = null;
  let lastLiquify: PhotoEditState['liquify'] | null = null;
  let cachedAfterWarp: ImageData | null = null;

  let lastFaceBase: ImageData | null = null;
  let lastLandmarks: PhotoEditState['landmarks'] = null;
  let lastRetouch: PhotoEditState['retouch'] | null = null;
  let lastPortrait: PhotoEditState['portrait'] | null = null;
  let cachedAfterFace: ImageData | null = null;

  let lastHairBase: ImageData | null = null;
  let lastHair: PhotoEditState['hair'] | null = null;
  let lastHairLandmarks: PhotoEditState['landmarks'] = null;
  let lastPersonMask: Float32Array | null = null;
  let cachedAfterHair: ImageData | null = null;

  return {
    getUpstreamBuffer(
      source: ImageData,
      editState: PhotoEditState,
      options?: PipelineUpstreamOptions
    ): ImageData {
      if (lastSource !== source || lastCrop !== editState.crop || !cachedCropped) {
        cachedCropped = applyCropToImageData(source, editState.crop);
        lastSource = source;
        lastCrop = editState.crop;
        cachedAfterObject = null;
      }

      const inpainted = options?.inpaintedLayer ?? null;
      if (
        cachedAfterObject === null ||
        lastObjBase !== cachedCropped ||
        lastInpaintedLayer !== inpainted
      ) {
        cachedAfterObject = inpainted
          ? fitInpaintedLayer(inpainted, cachedCropped.width, cachedCropped.height)
          : cachedCropped;
        lastObjBase = cachedCropped;
        lastInpaintedLayer = inpainted;
        cachedAfterHeal = null;
      }

      if (
        cachedAfterHeal === null ||
        lastHealBase !== cachedAfterObject ||
        lastHealStrokes !== editState.healStrokes
      ) {
        cachedAfterHeal = hasActiveHealStrokes(editState.healStrokes)
          ? applyHealStrokesToImageData(cachedAfterObject, editState.healStrokes)
          : cachedAfterObject;
        lastHealBase = cachedAfterObject;
        lastHealStrokes = editState.healStrokes;
        cachedAfterWarp = null;
      }

      if (
        cachedAfterWarp === null ||
        lastWarpBase !== cachedAfterHeal ||
        lastLiquify !== editState.liquify
      ) {
        cachedAfterWarp = hasActiveWarp(editState.liquify)
          ? applyWarpMeshToImageData(cachedAfterHeal, editState.liquify)
          : cachedAfterHeal;
        lastWarpBase = cachedAfterHeal;
        lastLiquify = editState.liquify;
        cachedAfterFace = null;
      }

      const identityCrop = isIdentityCrop(editState.crop);
      const needsRetouch = hasActiveRetouch(editState.retouch);
      const needsPortrait = hasActivePortraitEffects(editState.portrait);
      const needsHair = hasActiveHairStudio(editState.hair);

      const getLandmarks = () =>
        identityCrop && editState.landmarks
          ? editState.landmarks
          : detectFaceLandmarksFromImageData(cachedAfterWarp!);

      if (
        cachedAfterFace === null ||
        lastFaceBase !== cachedAfterWarp ||
        lastLandmarks !== editState.landmarks ||
        lastRetouch !== editState.retouch ||
        lastPortrait !== editState.portrait
      ) {
        let faceWorking = cachedAfterWarp;
        if (needsRetouch || needsPortrait) {
          const lm = getLandmarks();
          if (needsRetouch) {
            faceWorking = applyRetouchToImageData(faceWorking, editState.retouch, lm);
          }
          if (needsPortrait) {
            faceWorking = applyPortraitEffectsToImageData(
              faceWorking,
              editState.portrait,
              lm
            );
          }
        }
        cachedAfterFace = faceWorking;
        lastFaceBase = cachedAfterWarp;
        lastLandmarks = editState.landmarks;
        lastRetouch = editState.retouch;
        lastPortrait = editState.portrait;
        cachedAfterHair = null;
      }

      const personMask = options?.personMask ?? null;
      if (
        cachedAfterHair === null ||
        lastHairBase !== cachedAfterFace ||
        lastHair !== editState.hair ||
        lastHairLandmarks !== editState.landmarks ||
        lastPersonMask !== personMask
      ) {
        cachedAfterHair = needsHair
          ? applyHairStudioToImageData(
              cachedAfterFace,
              editState.hair,
              getLandmarks(),
              personMask
            )
          : cachedAfterFace;
        lastHairBase = cachedAfterFace;
        lastHair = editState.hair;
        lastHairLandmarks = editState.landmarks;
        lastPersonMask = personMask;
      }

      return cachedAfterHair;
    },
    invalidate(): void {
      lastSource = null;
      cachedCropped = null;
      cachedAfterObject = null;
      cachedAfterHeal = null;
      cachedAfterWarp = null;
      cachedAfterFace = null;
      cachedAfterHair = null;
    },
  };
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
  options?: {
    maxDimension?: number;
    bypassEdits?: boolean;
    inpaintedLayer?: ImageData | null;
    personMask?: Float32Array | null;
  }
): HTMLCanvasElement {
  const canvas = targetCanvas ?? document.createElement('canvas');
  const sourceData =
    'data' in source
      ? source
      : extractImageDataFromSource(source, options?.maxDimension);

  const outputData = options?.bypassEdits
    ? cloneImageData(sourceData)
    : processImageDataPipeline(sourceData, editState, {
        inpaintedLayer: options?.inpaintedLayer,
        personMask: options?.personMask,
      });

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
