import type { Point2D, ReshapeMode, WarpMeshState } from '../types/studio';
import {
  clamp01,
  cloneImageData,
  createCompatibleImageData,
  smoothstep,
} from './adjustments';

export const DEFAULT_WARP_COLS = 48;
export const DEFAULT_WARP_ROWS = 48;
export const MAX_WARP_DISPLACEMENT = 0.25;

function normalizeBrushRadius(brushSize: number): number {
  if (!Number.isFinite(brushSize) || brushSize <= 0) {
    return 0.06;
  }
  if (brushSize > 1) {
    return Math.min(0.45, Math.max(0.015, brushSize / 500));
  }
  return Math.min(0.45, Math.max(0.005, brushSize));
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
  return {
    x: ax + abx * t,
    y: ay + aby * t,
  };
}

function clampDisplacementPair(dx: number, dy: number): Point2D {
  const mag = Math.hypot(dx, dy);
  if (mag <= MAX_WARP_DISPLACEMENT) {
    return { x: dx, y: dy };
  }
  const scale = MAX_WARP_DISPLACEMENT / mag;
  return { x: dx * scale, y: dy * scale };
}

function sampleRgbaBilinear(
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

export function createWarpMesh(
  cols = DEFAULT_WARP_COLS,
  rows = DEFAULT_WARP_ROWS
): WarpMeshState {
  const safeCols = Math.max(2, Math.round(cols));
  const safeRows = Math.max(2, Math.round(rows));
  const len = safeCols * safeRows;
  return {
    cols: safeCols,
    rows: safeRows,
    dx: new Array<number>(len).fill(0),
    dy: new Array<number>(len).fill(0),
    freeze: new Array<number>(len).fill(0),
  };
}

export function cloneWarpMesh(mesh: WarpMeshState): WarpMeshState {
  return {
    cols: mesh.cols,
    rows: mesh.rows,
    dx: mesh.dx.slice(),
    dy: mesh.dy.slice(),
    freeze: mesh.freeze.slice(),
  };
}

export function hasActiveWarp(mesh: WarpMeshState): boolean {
  for (let i = 0; i < mesh.dx.length; i++) {
    if (Math.abs(mesh.dx[i]) > 1e-6 || Math.abs(mesh.dy[i]) > 1e-6) {
      return true;
    }
  }
  return false;
}

export function hasActiveFreeze(mesh: WarpMeshState): boolean {
  for (let i = 0; i < mesh.freeze.length; i++) {
    if (mesh.freeze[i] > 1e-6) {
      return true;
    }
  }
  return false;
}

export function resetWarpMesh(mesh: WarpMeshState): WarpMeshState {
  const len = mesh.cols * mesh.rows;
  return {
    cols: mesh.cols,
    rows: mesh.rows,
    dx: new Array<number>(len).fill(0),
    dy: new Array<number>(len).fill(0),
    freeze: mesh.freeze.slice(),
  };
}

export function clearFreezeMask(mesh: WarpMeshState): WarpMeshState {
  const len = mesh.cols * mesh.rows;
  return {
    cols: mesh.cols,
    rows: mesh.rows,
    dx: mesh.dx.slice(),
    dy: mesh.dy.slice(),
    freeze: new Array<number>(len).fill(0),
  };
}

/**
 * Paints or erases the protection freeze mask along a normalized [0..1] brush segment.
 */
export function applyFreezeBrushSegment(
  mesh: WarpMeshState,
  from: Point2D,
  to: Point2D,
  brushSize: number,
  unfreeze = false
): WarpMeshState {
  const next = cloneWarpMesh(mesh);
  const radius = normalizeBrushRadius(brushSize);
  const { cols, rows } = next;
  const colDenom = Math.max(1, cols - 1);
  const rowDenom = Math.max(1, rows - 1);

  for (let r = 0; r < rows; r++) {
    const vy = r / rowDenom;
    for (let c = 0; c < cols; c++) {
      const vx = c / colDenom;
      const closest = closestPointOnSegment(vx, vy, from.x, from.y, to.x, to.y);
      const dist = Math.hypot(vx - closest.x, vy - closest.y);
      if (dist >= radius) continue;

      const t = dist / radius;
      const weight = t <= 0.65 ? 1 : 1 - smoothstep(0.65, 1.0, t);
      const idx = r * cols + c;

      if (unfreeze) {
        next.freeze[idx] = clamp01(Math.min(next.freeze[idx], 1 - weight));
      } else {
        next.freeze[idx] = clamp01(Math.max(next.freeze[idx], weight));
      }
    }
  }

  return next;
}

/**
 * Applies a liquify/reshape brush segment in normalized UV coordinates [0..1].
 * Applied displacement is strictly multiplied by (1 - freeze[idx]) so frozen
 * walls, floors, and doorframes never distort.
 */
export function applyWarpBrushSegment(
  mesh: WarpMeshState,
  mode: ReshapeMode,
  from: Point2D,
  to: Point2D,
  brushSize: number,
  strength = 20
): WarpMeshState {
  if (mode === 'freeze') {
    return applyFreezeBrushSegment(mesh, from, to, brushSize, false);
  }

  const str = clamp01(strength / 100);
  if (str <= 0) {
    return cloneWarpMesh(mesh);
  }

  const next = cloneWarpMesh(mesh);
  const radius = normalizeBrushRadius(brushSize);
  const { cols, rows } = next;
  const colDenom = Math.max(1, cols - 1);
  const rowDenom = Math.max(1, rows - 1);

  const moveX = to.x - from.x;
  const moveY = to.y - from.y;
  const pushGain = 0.05 + str * 0.7;
  const radialGain = 0.04 + str * 0.28;
  const restoreGain = 0.08 + str * 0.62;

  for (let r = 0; r < rows; r++) {
    const vy = r / rowDenom;
    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      const protect = 1 - clamp01(next.freeze[idx]);
      if (protect <= 0) continue;

      const vx = c / colDenom;
      const closest = closestPointOnSegment(vx, vy, from.x, from.y, to.x, to.y);
      const dist = Math.hypot(vx - closest.x, vy - closest.y);
      if (dist >= radius) continue;

      const t = dist / radius;
      const falloff = (1 - t * t) * (1 - t * t);
      const w = falloff * protect;
      if (w <= 0) continue;

      if (mode === 'push') {
        const clamped = clampDisplacementPair(
          next.dx[idx] + moveX * pushGain * w,
          next.dy[idx] + moveY * pushGain * w
        );
        next.dx[idx] = clamped.x;
        next.dy[idx] = clamped.y;
      } else if (mode === 'slim') {
        const deltaX = (closest.x - vx) * radialGain * w;
        const deltaY = (closest.y - vy) * radialGain * w;
        const clamped = clampDisplacementPair(
          next.dx[idx] + deltaX,
          next.dy[idx] + deltaY
        );
        next.dx[idx] = clamped.x;
        next.dy[idx] = clamped.y;
      } else if (mode === 'expand') {
        const deltaX = (vx - closest.x) * radialGain * w;
        const deltaY = (vy - closest.y) * radialGain * w;
        const clamped = clampDisplacementPair(
          next.dx[idx] + deltaX,
          next.dy[idx] + deltaY
        );
        next.dx[idx] = clamped.x;
        next.dy[idx] = clamped.y;
      } else if (mode === 'restore') {
        const alpha = clamp01(restoreGain * w);
        const ndx = next.dx[idx] * (1 - alpha);
        const ndy = next.dy[idx] * (1 - alpha);
        next.dx[idx] = Math.abs(ndx) < 1e-6 ? 0 : ndx;
        next.dy[idx] = Math.abs(ndy) < 1e-6 ? 0 : ndy;
      }
    }
  }

  return next;
}

/**
 * Encodes WarpMeshState into an 8-bit RGBA texture buffer for WebGL2 GPU preview:
 * - R: dx clamped to [-0.25, 0.25] mapped linearly to [0, 255] (0 -> 128)
 * - G: dy clamped to [-0.25, 0.25] mapped linearly to [0, 255] (0 -> 128)
 * - B: freeze [0..1] mapped to [0, 255]
 * - A: 255
 */
export function encodeWarpMeshToRgba8(mesh: WarpMeshState): Uint8Array {
  const len = mesh.cols * mesh.rows;
  const rgba = new Uint8Array(len * 4);
  const invSpan = 1 / (2 * MAX_WARP_DISPLACEMENT);

  for (let i = 0; i < len; i++) {
    const dx = Math.max(
      -MAX_WARP_DISPLACEMENT,
      Math.min(MAX_WARP_DISPLACEMENT, mesh.dx[i] ?? 0)
    );
    const dy = Math.max(
      -MAX_WARP_DISPLACEMENT,
      Math.min(MAX_WARP_DISPLACEMENT, mesh.dy[i] ?? 0)
    );
    const frz = clamp01(mesh.freeze[i] ?? 0);

    const outIdx = i * 4;
    rgba[outIdx] = Math.max(0, Math.min(255, Math.round((dx + MAX_WARP_DISPLACEMENT) * invSpan * 255)));
    rgba[outIdx + 1] = Math.max(0, Math.min(255, Math.round((dy + MAX_WARP_DISPLACEMENT) * invSpan * 255)));
    rgba[outIdx + 2] = Math.max(0, Math.min(255, Math.round(frz * 255)));
    rgba[outIdx + 3] = 255;
  }

  return rgba;
}

export function sampleWarpMeshDisplacement(
  mesh: WarpMeshState,
  u: number,
  v: number
): Point2D {
  const { cols, rows, dx, dy } = mesh;
  const cu = clamp01(u) * (cols - 1);
  const cv = clamp01(v) * (rows - 1);

  const c0 = Math.floor(cu);
  const r0 = Math.floor(cv);
  const c1 = c0 < cols - 1 ? c0 + 1 : c0;
  const r1 = r0 < rows - 1 ? r0 + 1 : r0;

  const fx = cu - c0;
  const fy = cv - r0;
  const w00 = (1 - fx) * (1 - fy);
  const w10 = fx * (1 - fy);
  const w01 = (1 - fx) * fy;
  const w11 = fx * fy;

  const i00 = r0 * cols + c0;
  const i10 = r0 * cols + c1;
  const i01 = r1 * cols + c0;
  const i11 = r1 * cols + c1;

  return {
    x: dx[i00] * w00 + dx[i10] * w10 + dx[i01] * w01 + dx[i11] * w11,
    y: dy[i00] * w00 + dy[i10] * w10 + dy[i01] * w01 + dy[i11] * w11,
  };
}

export function applyWarpMeshToImageData(
  source: ImageData,
  mesh: WarpMeshState
): ImageData {
  if (!hasActiveWarp(mesh)) {
    return cloneImageData(source);
  }

  const { width, height, data } = source;
  const out = new Uint8ClampedArray(data.length);
  const { cols, rows, dx, dy } = mesh;
  const xDenom = Math.max(1, width - 1);
  const yDenom = Math.max(1, height - 1);

  for (let y = 0; y < height; y++) {
    const v = (y / yDenom) * (rows - 1);
    const r0 = Math.floor(v);
    const r1 = r0 < rows - 1 ? r0 + 1 : r0;
    const fy = v - r0;
    const row0Offset = r0 * cols;
    const row1Offset = r1 * cols;

    for (let x = 0; x < width; x++) {
      const u = (x / xDenom) * (cols - 1);
      const c0 = Math.floor(u);
      const c1 = c0 < cols - 1 ? c0 + 1 : c0;
      const fx = u - c0;

      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const i00 = row0Offset + c0;
      const i10 = row0Offset + c1;
      const i01 = row1Offset + c0;
      const i11 = row1Offset + c1;

      const dispX = dx[i00] * w00 + dx[i10] * w10 + dx[i01] * w01 + dx[i11] * w11;
      const dispY = dy[i00] * w00 + dy[i10] * w10 + dy[i01] * w01 + dy[i11] * w11;

      const outIdx = (y * width + x) * 4;
      if (Math.abs(dispX) < 1e-6 && Math.abs(dispY) < 1e-6) {
        out[outIdx] = data[outIdx];
        out[outIdx + 1] = data[outIdx + 1];
        out[outIdx + 2] = data[outIdx + 2];
        out[outIdx + 3] = data[outIdx + 3];
      } else {
        const sx = x - dispX * width;
        const sy = y - dispY * height;
        sampleRgbaBilinear(data, width, height, sx, sy, out, outIdx);
      }
    }
  }

  return createCompatibleImageData(out, width, height);
}

/**
 * Renders the semi-transparent cyan/blue freeze protection mask onto an overlay canvas.
 */
export function renderFreezeOverlayToCanvas(
  canvas: HTMLCanvasElement,
  mesh: WarpMeshState,
  width: number,
  height: number
): void {
  const safeW = Math.max(1, Math.round(width));
  const safeH = Math.max(1, Math.round(height));
  canvas.width = safeW;
  canvas.height = safeH;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.clearRect(0, 0, safeW, safeH);
  if (!hasActiveFreeze(mesh)) return;

  const overlay = ctx.createImageData(safeW, safeH);
  const buf = overlay.data;
  const { cols, rows, freeze } = mesh;
  const xDenom = Math.max(1, safeW - 1);
  const yDenom = Math.max(1, safeH - 1);

  for (let y = 0; y < safeH; y++) {
    const v = (y / yDenom) * (rows - 1);
    const r0 = Math.floor(v);
    const r1 = r0 < rows - 1 ? r0 + 1 : r0;
    const fy = v - r0;
    const row0 = r0 * cols;
    const row1 = r1 * cols;

    for (let x = 0; x < safeW; x++) {
      const u = (x / xDenom) * (cols - 1);
      const c0 = Math.floor(u);
      const c1 = c0 < cols - 1 ? c0 + 1 : c0;
      const fx = u - c0;

      const fVal =
        freeze[row0 + c0] * (1 - fx) * (1 - fy) +
        freeze[row0 + c1] * fx * (1 - fy) +
        freeze[row1 + c0] * (1 - fx) * fy +
        freeze[row1 + c1] * fx * fy;

      if (fVal > 0.02) {
        const idx = (y * safeW + x) * 4;
        buf[idx] = 56;
        buf[idx + 1] = 189;
        buf[idx + 2] = 248;
        buf[idx + 3] = Math.round(clamp01(fVal) * 115);
      }
    }
  }

  ctx.putImageData(overlay, 0, 0);
}
