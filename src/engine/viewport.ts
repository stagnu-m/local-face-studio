import type { Point2D, ViewportTransform } from '../types/studio';

export const MIN_VIEWPORT_SCALE = 1;
export const MAX_VIEWPORT_SCALE = 8;
export const DEFAULT_DOUBLE_TAP_SCALE = 2.5;

export interface ViewportSize {
  width: number;
  height: number;
}

export interface FitRect {
  left: number;
  top: number;
  width: number;
  height: number;
  fitScale: number;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return value < min ? min : value > max ? max : value;
}

/**
 * Computes the fitted image rectangle inside a viewport container at 1.0x zoom
 * (equivalent to CSS `object-fit: contain` centered in the container).
 */
export function computeFitRect(
  containerSize: ViewportSize,
  imageSize: ViewportSize
): FitRect {
  const cw = Math.max(1, containerSize.width);
  const ch = Math.max(1, containerSize.height);
  const iw = Math.max(1, imageSize.width);
  const ih = Math.max(1, imageSize.height);

  const fitScale = Math.min(cw / iw, ch / ih);
  const width = iw * fitScale;
  const height = ih * fitScale;
  const left = (cw - width) * 0.5;
  const top = (ch - height) * 0.5;

  return { left, top, width, height, fitScale };
}

/**
 * Clamps zoom scale to [1.0, 8.0] and constrains pan offsets so the zoomed
 * image remains within the viewport bounds without drifting off-screen.
 */
export function clampViewportTransform(
  transform: ViewportTransform,
  containerSize?: ViewportSize,
  imageSize?: ViewportSize
): ViewportTransform {
  const scale = clamp(transform.scale, MIN_VIEWPORT_SCALE, MAX_VIEWPORT_SCALE);

  if (scale <= MIN_VIEWPORT_SCALE + 0.0005) {
    return { scale: MIN_VIEWPORT_SCALE, offsetX: 0, offsetY: 0 };
  }

  let offsetX = Number.isFinite(transform.offsetX) ? transform.offsetX : 0;
  let offsetY = Number.isFinite(transform.offsetY) ? transform.offsetY : 0;

  if (containerSize && imageSize) {
    const cw = Math.max(1, containerSize.width);
    const ch = Math.max(1, containerSize.height);
    const fit = computeFitRect(containerSize, imageSize);
    const scaledW = fit.width * scale;
    const scaledH = fit.height * scale;

    const maxOffsetX = Math.max(0, (scaledW - cw) * 0.5);
    const maxOffsetY = Math.max(0, (scaledH - ch) * 0.5);

    offsetX = clamp(offsetX, -maxOffsetX, maxOffsetX);
    offsetY = clamp(offsetY, -maxOffsetY, maxOffsetY);
  }

  return { scale, offsetX, offsetY };
}

/**
 * Maps a container-relative CSS pixel coordinate to normalized [0..1] image
 * coordinates under the given viewport transform.
 */
export function screenToImagePoint(
  screenPoint: Point2D,
  transform: ViewportTransform,
  containerSize: ViewportSize,
  imageSize: ViewportSize,
  clampToImage = true
): Point2D {
  const fit = computeFitRect(containerSize, imageSize);
  const cx = containerSize.width * 0.5;
  const cy = containerSize.height * 0.5;
  const scale = Math.max(MIN_VIEWPORT_SCALE, transform.scale);

  const rawX = 0.5 + (screenPoint.x - cx - transform.offsetX) / (fit.width * scale);
  const rawY = 0.5 + (screenPoint.y - cy - transform.offsetY) / (fit.height * scale);

  if (!clampToImage) {
    return { x: rawX, y: rawY };
  }
  return {
    x: clamp(rawX, 0, 1),
    y: clamp(rawY, 0, 1),
  };
}

/**
 * Alias for screenToImagePoint.
 */
export const screenToImage = screenToImagePoint;

/**
 * Maps a normalized [0..1] image point to container-relative CSS pixel
 * coordinates under the given viewport transform.
 */
export function imageToScreenPoint(
  imagePoint: Point2D,
  transform: ViewportTransform,
  containerSize: ViewportSize,
  imageSize: ViewportSize
): Point2D {
  const fit = computeFitRect(containerSize, imageSize);
  const cx = containerSize.width * 0.5;
  const cy = containerSize.height * 0.5;
  const scale = Math.max(MIN_VIEWPORT_SCALE, transform.scale);

  return {
    x: cx + transform.offsetX + (imagePoint.x - 0.5) * fit.width * scale,
    y: cy + transform.offsetY + (imagePoint.y - 0.5) * fit.height * scale,
  };
}

/**
 * Alias for imageToScreenPoint.
 */
export const imageToScreen = imageToScreenPoint;

/**
 * Computes the next clamped ViewportTransform from a two-finger pinch/pan gesture,
 * anchoring the image point under `startMidpoint` so it tracks `currentMidpoint`.
 */
export function computePinchTransform(
  startTransform: ViewportTransform,
  startMidpoint: Point2D,
  currentMidpoint: Point2D,
  startDistance: number,
  currentDistance: number,
  containerSize: ViewportSize,
  imageSize: ViewportSize
): ViewportTransform {
  const fit = computeFitRect(containerSize, imageSize);
  const cx = containerSize.width * 0.5;
  const cy = containerSize.height * 0.5;

  const safeStartDist = Math.max(1, startDistance);
  const safeCurrentDist = Math.max(1, currentDistance);
  const nextScale = clamp(
    startTransform.scale * (safeCurrentDist / safeStartDist),
    MIN_VIEWPORT_SCALE,
    MAX_VIEWPORT_SCALE
  );

  const anchorImage = screenToImagePoint(
    startMidpoint,
    startTransform,
    containerSize,
    imageSize,
    false
  );

  const nextOffsetX =
    currentMidpoint.x - cx - (anchorImage.x - 0.5) * fit.width * nextScale;
  const nextOffsetY =
    currentMidpoint.y - cy - (anchorImage.y - 0.5) * fit.height * nextScale;

  return clampViewportTransform(
    {
      scale: nextScale,
      offsetX: nextOffsetX,
      offsetY: nextOffsetY,
    },
    containerSize,
    imageSize
  );
}

/**
 * Toggles between Fit (1.0x) and zoomed-in (default 2.5x) anchored on `tapPoint`.
 */
export function computeDoubleTapZoom(
  currentTransform: ViewportTransform,
  tapPoint: Point2D,
  containerSize: ViewportSize,
  imageSize: ViewportSize,
  zoomScale = DEFAULT_DOUBLE_TAP_SCALE
): ViewportTransform {
  if (currentTransform.scale > MIN_VIEWPORT_SCALE + 0.05) {
    return { scale: MIN_VIEWPORT_SCALE, offsetX: 0, offsetY: 0 };
  }

  const targetScale = clamp(zoomScale, MIN_VIEWPORT_SCALE, MAX_VIEWPORT_SCALE);
  const fit = computeFitRect(containerSize, imageSize);
  const cx = containerSize.width * 0.5;
  const cy = containerSize.height * 0.5;
  const anchorImage = screenToImagePoint(
    tapPoint,
    currentTransform,
    containerSize,
    imageSize,
    true
  );

  const offsetX = tapPoint.x - cx - (anchorImage.x - 0.5) * fit.width * targetScale;
  const offsetY = tapPoint.y - cy - (anchorImage.y - 0.5) * fit.height * targetScale;

  return clampViewportTransform(
    { scale: targetScale, offsetX, offsetY },
    containerSize,
    imageSize
  );
}

/**
 * Converts a normalized brush radius (fraction of image short edge) into CSS
 * screen pixels under the active viewport zoom.
 */
export function imageBrushRadiusToScreen(
  normalizedRadius: number,
  transform: ViewportTransform,
  containerSize: ViewportSize,
  imageSize: ViewportSize
): number {
  const fit = computeFitRect(containerSize, imageSize);
  const fitMinDim = Math.min(fit.width, fit.height);
  return Math.max(
    1,
    normalizedRadius * fitMinDim * Math.max(MIN_VIEWPORT_SCALE, transform.scale)
  );
}

/**
 * Converts a CSS screen pixel brush radius back into a normalized brush radius
 * (fraction of image short edge).
 */
export function screenBrushRadiusToImage(
  screenRadiusPx: number,
  transform: ViewportTransform,
  containerSize: ViewportSize,
  imageSize: ViewportSize
): number {
  const fit = computeFitRect(containerSize, imageSize);
  const fitMinDim = Math.max(1, Math.min(fit.width, fit.height));
  return Math.max(
    0.001,
    screenRadiusPx / (fitMinDim * Math.max(MIN_VIEWPORT_SCALE, transform.scale))
  );
}

/**
 * Zooms by a multiplicative factor anchored at the viewport center.
 */
export function stepViewportZoom(
  currentTransform: ViewportTransform,
  factor: number,
  containerSize?: ViewportSize,
  imageSize?: ViewportSize
): ViewportTransform {
  const nextScale = clamp(
    currentTransform.scale * factor,
    MIN_VIEWPORT_SCALE,
    MAX_VIEWPORT_SCALE
  );
  const ratio = nextScale / Math.max(MIN_VIEWPORT_SCALE, currentTransform.scale);
  return clampViewportTransform(
    {
      scale: nextScale,
      offsetX: currentTransform.offsetX * ratio,
      offsetY: currentTransform.offsetY * ratio,
    },
    containerSize,
    imageSize
  );
}
