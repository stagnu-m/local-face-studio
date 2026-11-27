import type { ObjectMaskStroke, Point2D } from '../types/studio';
import {
  clamp01,
  clampByte,
  cloneImageData,
  createCompatibleImageData,
  smoothstep,
} from './adjustments';

export interface InpaintOptions {
  onProgress?: (progress: number) => void;
  isCancelled?: () => boolean;
  seed?: number;
}

interface PyramidLevel {
  width: number;
  height: number;
  rgb: Float32Array;
  origRgb: Float32Array;
  mask: Uint8Array;
}

function createRng(seed: number): () => number {
  let state = (seed | 0) || 1337;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
}

/**
 * Resolves brushSize into pixel radius.
 * Values <= 1 are treated as normalized fraction of min(width, height).
 * Values > 1 are treated as explicit pixel radius.
 */
export function resolveObjectBrushRadiusPx(
  brushSize: number,
  width: number,
  height: number
): number {
  if (!Number.isFinite(brushSize) || brushSize <= 0) {
    return 1;
  }
  const minDim = Math.max(1, Math.min(width, height));
  const raw = brushSize <= 1 ? brushSize * minDim : brushSize;
  return Math.max(1, raw);
}

function paintCapsule(
  mask: Uint8Array,
  width: number,
  height: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  radius: number,
  value: number
): void {
  const r2 = radius * radius;
  const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - radius));
  const y0 = Math.max(0, Math.floor(Math.min(ay, by) - radius));
  const x1 = Math.min(width - 1, Math.ceil(Math.max(ax, bx) + radius));
  const y1 = Math.min(height - 1, Math.ceil(Math.max(ay, by) + radius));

  const abx = bx - ax;
  const aby = by - ay;
  const abLen2 = abx * abx + aby * aby;

  for (let y = y0; y <= y1; y++) {
    const py = y + 0.5;
    const rowOffset = y * width;
    for (let x = x0; x <= x1; x++) {
      const px = x + 0.5;
      let t = 0;
      if (abLen2 > 1e-6) {
        t = clamp01(((px - ax) * abx + (py - ay) * aby) / abLen2);
      }
      const cx = ax + abx * t;
      const cy = ay + aby * t;
      const dx = px - cx;
      const dy = py - cy;
      if (dx * dx + dy * dy <= r2) {
        mask[rowOffset + x] = value;
      }
    }
  }
}

function paintLassoPolygon(
  mask: Uint8Array,
  width: number,
  height: number,
  points: Point2D[],
  brushSize: number
): void {
  const polyX = new Float32Array(points.length);
  const polyY = new Float32Array(points.length);
  let minY = height;
  let maxY = 0;

  for (let i = 0; i < points.length; i++) {
    const px = clamp01(points[i].x) * width;
    const py = clamp01(points[i].y) * height;
    polyX[i] = px;
    polyY[i] = py;
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
  }

  const startY = Math.max(0, Math.floor(minY));
  const endY = Math.min(height - 1, Math.ceil(maxY));
  const nodes: number[] = [];

  for (let y = startY; y <= endY; y++) {
    const py = y + 0.5;
    nodes.length = 0;
    let j = points.length - 1;
    for (let i = 0; i < points.length; i++) {
      const yi = polyY[i];
      const yj = polyY[j];
      if ((yi <= py && yj > py) || (yj <= py && yi > py)) {
        const xHit = polyX[i] + ((py - yi) / (yj - yi)) * (polyX[j] - polyX[i]);
        nodes.push(xHit);
      }
      j = i;
    }

    nodes.sort((a, b) => a - b);
    const rowOffset = y * width;
    for (let k = 0; k + 1 < nodes.length; k += 2) {
      const xStart = Math.max(0, Math.floor(nodes[k]));
      const xEnd = Math.min(width - 1, Math.floor(nodes[k + 1]));
      for (let x = xStart; x <= xEnd; x++) {
        mask[rowOffset + x] = 255;
      }
    }
  }

  const edgeRadius = Math.max(
    0.75,
    Math.min(1.5, resolveObjectBrushRadiusPx(brushSize, width, height) * 0.25)
  );
  for (let i = 0; i < points.length; i++) {
    const next = (i + 1) % points.length;
    paintCapsule(
      mask,
      width,
      height,
      polyX[i],
      polyY[i],
      polyX[next],
      polyY[next],
      edgeRadius,
      255
    );
  }
}

/**
 * Rasterizes ordered brush, closed lasso, and eraser strokes into a binary mask
 * (`0` = keep valid background, `255` = masked object to remove).
 */
export function rasterizeObjectMask(
  width: number,
  height: number,
  strokes: ObjectMaskStroke[]
): Uint8Array {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const mask = new Uint8Array(w * h);

  for (const stroke of strokes) {
    if (!stroke.points || stroke.points.length === 0) {
      continue;
    }

    if (stroke.tool === 'lasso' && stroke.points.length >= 3) {
      paintLassoPolygon(mask, w, h, stroke.points, stroke.brushSize);
      continue;
    }

    const fillValue = stroke.tool === 'eraser' ? 0 : 255;
    const radius = resolveObjectBrushRadiusPx(stroke.brushSize, w, h);
    const pts = stroke.points;

    if (pts.length === 1) {
      const x0 = clamp01(pts[0].x) * w;
      const y0 = clamp01(pts[0].y) * h;
      paintCapsule(mask, w, h, x0, y0, x0, y0, radius, fillValue);
      continue;
    }

    for (let i = 0; i < pts.length - 1; i++) {
      const ax = clamp01(pts[i].x) * w;
      const ay = clamp01(pts[i].y) * h;
      const bx = clamp01(pts[i + 1].x) * w;
      const by = clamp01(pts[i + 1].y) * h;
      paintCapsule(mask, w, h, ax, ay, bx, by, radius, fillValue);
    }
  }

  return mask;
}

export function hasActiveObjectMask(
  width: number,
  height: number,
  strokes: ObjectMaskStroke[]
): boolean {
  if (strokes.length === 0) return false;
  const mask = rasterizeObjectMask(width, height, strokes);
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] > 0) return true;
  }
  return false;
}

/**
 * Renders a crisp semi-transparent ruby highlight overlay with bright rim edges
 * onto the provided canvas for interactive mask inspection.
 */
export function renderObjectMaskOverlayToCanvas(
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
  strokes: ObjectMaskStroke[]
): void {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  if (strokes.length === 0) {
    ctx.clearRect(0, 0, w, h);
    return;
  }

  const mask = rasterizeObjectMask(w, h, strokes);
  const imgData = ctx.createImageData(w, h);
  const out = imgData.data;

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const idx = row + x;
      if (mask[idx] === 0) continue;

      const isEdge =
        x === 0 ||
        x === w - 1 ||
        y === 0 ||
        y === h - 1 ||
        mask[idx - 1] === 0 ||
        mask[idx + 1] === 0 ||
        mask[idx - w] === 0 ||
        mask[idx + w] === 0;

      const p4 = idx * 4;
      if (isEdge) {
        out[p4] = 255;
        out[p4 + 1] = 104;
        out[p4 + 2] = 136;
        out[p4 + 3] = 224;
      } else {
        out[p4] = 232;
        out[p4 + 1] = 46;
        out[p4 + 2] = 88;
        out[p4 + 3] = 118;
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);
}

function buildPyramid(source: ImageData, rawMask: Uint8Array): PyramidLevel[] {
  const w0 = source.width;
  const h0 = source.height;
  const n0 = w0 * h0;

  const rgb0 = new Float32Array(n0 * 3);
  const orig0 = new Float32Array(n0 * 3);
  const mask0 = new Uint8Array(n0);

  for (let i = 0; i < n0; i++) {
    const p4 = i * 4;
    const p3 = i * 3;
    rgb0[p3] = source.data[p4];
    rgb0[p3 + 1] = source.data[p4 + 1];
    rgb0[p3 + 2] = source.data[p4 + 2];
    orig0[p3] = rgb0[p3];
    orig0[p3 + 1] = rgb0[p3 + 1];
    orig0[p3 + 2] = rgb0[p3 + 2];
    mask0[i] = i < rawMask.length && rawMask[i] > 0 ? 255 : 0;
  }

  const levels: PyramidLevel[] = [
    { width: w0, height: h0, rgb: rgb0, origRgb: orig0, mask: mask0 },
  ];

  let cur = levels[0];
  while (Math.min(cur.width, cur.height) >= 24 && levels.length < 5) {
    const nw = Math.floor(cur.width / 2);
    const nh = Math.floor(cur.height / 2);
    if (nw < 12 || nh < 12) break;

    const n = nw * nh;
    const nRgb = new Float32Array(n * 3);
    const nOrig = new Float32Array(n * 3);
    const nMask = new Uint8Array(n);

    for (let cy = 0; cy < nh; cy++) {
      const sy0 = cy * 2;
      const sy1 = Math.min(cur.height - 1, sy0 + 1);
      for (let cx = 0; cx < nw; cx++) {
        const sx0 = cx * 2;
        const sx1 = Math.min(cur.width - 1, sx0 + 1);

        let vCount = 0;
        let vr = 0;
        let vg = 0;
        let vb = 0;
        let aCount = 0;
        let ar = 0;
        let ag = 0;
        let ab = 0;

        for (let yy = sy0; yy <= sy1; yy++) {
          for (let xx = sx0; xx <= sx1; xx++) {
            const idx = yy * cur.width + xx;
            const p3 = idx * 3;
            const r = cur.origRgb[p3];
            const g = cur.origRgb[p3 + 1];
            const b = cur.origRgb[p3 + 2];
            ar += r;
            ag += g;
            ab += b;
            aCount++;
            if (cur.mask[idx] === 0) {
              vr += r;
              vg += g;
              vb += b;
              vCount++;
            }
          }
        }

        const dstIdx = cy * nw + cx;
        const d3 = dstIdx * 3;
        if (vCount > 0) {
          nMask[dstIdx] = 0;
          nRgb[d3] = vr / vCount;
          nRgb[d3 + 1] = vg / vCount;
          nRgb[d3 + 2] = vb / vCount;
        } else {
          nMask[dstIdx] = 255;
          nRgb[d3] = ar / aCount;
          nRgb[d3 + 1] = ag / aCount;
          nRgb[d3 + 2] = ab / aCount;
        }
        nOrig[d3] = nRgb[d3];
        nOrig[d3 + 1] = nRgb[d3 + 1];
        nOrig[d3 + 2] = nRgb[d3 + 2];
      }
    }

    cur = { width: nw, height: nh, rgb: nRgb, origRgb: nOrig, mask: nMask };
    levels.push(cur);
  }

  return levels;
}

function computeDistanceAndRingOrder(
  mask: Uint8Array,
  width: number,
  height: number
): { distMap: Int32Array; ringOrder: Int32Array } {
  const n = width * height;
  const distMap = new Int32Array(n);
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;

  for (let i = 0; i < n; i++) {
    if (mask[i] === 0) {
      distMap[i] = 0;
      queue[tail++] = i;
    } else {
      distMap[i] = -1;
    }
  }

  const holeIndices: number[] = [];
  while (head < tail) {
    const idx = queue[head++];
    const d = distMap[idx];
    const x = idx % width;
    const y = (idx - x) / width;

    const neighbors = [
      x > 0 ? idx - 1 : -1,
      x < width - 1 ? idx + 1 : -1,
      y > 0 ? idx - width : -1,
      y < height - 1 ? idx + width : -1,
    ];

    for (let k = 0; k < 4; k++) {
      const nb = neighbors[k];
      if (nb >= 0 && distMap[nb] === -1) {
        distMap[nb] = d + 1;
        queue[tail++] = nb;
        holeIndices.push(nb);
      }
    }
  }

  return { distMap, ringOrder: Int32Array.from(holeIndices) };
}

function initializeHoleByDiffusion(
  rgb: Float32Array,
  mask: Uint8Array,
  distMap: Int32Array,
  ringOrder: Int32Array,
  width: number,
  height: number
): void {
  for (let i = 0; i < ringOrder.length; i++) {
    const idx = ringOrder[i];
    const d = distMap[idx];
    const x = idx % width;
    const y = (idx - x) / width;

    let sr = 0;
    let sg = 0;
    let sb = 0;
    let cnt = 0;

    for (let oy = -1; oy <= 1; oy++) {
      const ny = y + oy;
      if (ny < 0 || ny >= height) continue;
      for (let ox = -1; ox <= 1; ox++) {
        const nx = x + ox;
        if (nx < 0 || nx >= width || (ox === 0 && oy === 0)) continue;
        const nIdx = ny * width + nx;
        if (mask[nIdx] === 0 || distMap[nIdx] < d) {
          const p3 = nIdx * 3;
          sr += rgb[p3];
          sg += rgb[p3 + 1];
          sb += rgb[p3 + 2];
          cnt++;
        }
      }
    }

    if (cnt > 0) {
      const d3 = idx * 3;
      rgb[d3] = sr / cnt;
      rgb[d3 + 1] = sg / cnt;
      rgb[d3 + 2] = sb / cnt;
    }
  }

  for (let iter = 0; iter < 8; iter++) {
    for (let i = 0; i < ringOrder.length; i++) {
      const idx = ringOrder[i];
      const x = idx % width;
      const y = (idx - x) / width;
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let cnt = 0;

      if (x > 0) {
        const p3 = (idx - 1) * 3;
        sr += rgb[p3];
        sg += rgb[p3 + 1];
        sb += rgb[p3 + 2];
        cnt++;
      }
      if (x < width - 1) {
        const p3 = (idx + 1) * 3;
        sr += rgb[p3];
        sg += rgb[p3 + 1];
        sb += rgb[p3 + 2];
        cnt++;
      }
      if (y > 0) {
        const p3 = (idx - width) * 3;
        sr += rgb[p3];
        sg += rgb[p3 + 1];
        sb += rgb[p3 + 2];
        cnt++;
      }
      if (y < height - 1) {
        const p3 = (idx + width) * 3;
        sr += rgb[p3];
        sg += rgb[p3 + 1];
        sb += rgb[p3 + 2];
        cnt++;
      }

      if (cnt > 0) {
        const d3 = idx * 3;
        rgb[d3] = sr / cnt;
        rgb[d3 + 1] = sg / cnt;
        rgb[d3 + 2] = sb / cnt;
      }
    }
  }
}

function upsampleLevel(coarse: PyramidLevel, fine: PyramidLevel): void {
  const cw = coarse.width;
  const ch = coarse.height;
  const fw = fine.width;
  const fh = fine.height;

  for (let y = 0; y < fh; y++) {
    const sy = Math.min(ch - 1, Math.max(0, (y + 0.5) * 0.5 - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(ch - 1, y0 + 1);
    const fy = sy - y0;

    for (let x = 0; x < fw; x++) {
      const idx = y * fw + x;
      const f3 = idx * 3;
      if (fine.mask[idx] === 0) {
        fine.rgb[f3] = fine.origRgb[f3];
        fine.rgb[f3 + 1] = fine.origRgb[f3 + 1];
        fine.rgb[f3 + 2] = fine.origRgb[f3 + 2];
        continue;
      }

      const sx = Math.min(cw - 1, Math.max(0, (x + 0.5) * 0.5 - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(cw - 1, x0 + 1);
      const fx = sx - x0;

      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const i00 = (y0 * cw + x0) * 3;
      const i10 = (y0 * cw + x1) * 3;
      const i01 = (y1 * cw + x0) * 3;
      const i11 = (y1 * cw + x1) * 3;

      fine.rgb[f3] =
        coarse.rgb[i00] * w00 +
        coarse.rgb[i10] * w10 +
        coarse.rgb[i01] * w01 +
        coarse.rgb[i11] * w11;
      fine.rgb[f3 + 1] =
        coarse.rgb[i00 + 1] * w00 +
        coarse.rgb[i10 + 1] * w10 +
        coarse.rgb[i01 + 1] * w01 +
        coarse.rgb[i11 + 1] * w11;
      fine.rgb[f3 + 2] =
        coarse.rgb[i00 + 2] * w00 +
        coarse.rgb[i10 + 2] * w10 +
        coarse.rgb[i01 + 2] * w01 +
        coarse.rgb[i11 + 2] * w11;
    }
  }
}

function buildValidPatchTable(
  mask: Uint8Array,
  width: number,
  height: number,
  maxRadius: number
): { halfPatch: number; validPatch: Uint8Array; validList: Int32Array } {
  const stride = width + 1;
  const psum = new Int32Array(stride * (height + 1));
  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    const maskRow = y * width;
    const prevRow = y * stride;
    const curRow = (y + 1) * stride;
    for (let x = 0; x < width; x++) {
      rowSum += mask[maskRow + x] > 0 ? 1 : 0;
      psum[curRow + x + 1] = psum[prevRow + x + 1] + rowSum;
    }
  }

  for (let r = maxRadius; r >= 0; r--) {
    const validPatch = new Uint8Array(width * height);
    const list: number[] = [];

    for (let y = r; y < height - r; y++) {
      const y0 = y - r;
      const y1 = y + r + 1;
      const r0 = y0 * stride;
      const r1 = y1 * stride;
      for (let x = r; x < width - r; x++) {
        const x0 = x - r;
        const x1 = x + r + 1;
        const maskedCount = psum[r1 + x1] - psum[r0 + x1] - psum[r1 + x0] + psum[r0 + x0];
        if (maskedCount === 0) {
          const idx = y * width + x;
          validPatch[idx] = 1;
          list.push(idx);
        }
      }
    }

    if (list.length > 0 || r === 0) {
      return {
        halfPatch: r,
        validPatch,
        validList: Int32Array.from(list),
      };
    }
  }

  return {
    halfPatch: 0,
    validPatch: new Uint8Array(width * height),
    validList: new Int32Array(0),
  };
}

function computePatchCost(
  rgb: Float32Array,
  origRgb: Float32Array,
  mask: Uint8Array,
  width: number,
  height: number,
  px: number,
  py: number,
  sx: number,
  sy: number,
  halfPatch: number,
  bestCost: number
): number {
  let cost = 0;
  let weightSum = 0;

  for (let oy = -halfPatch; oy <= halfPatch; oy++) {
    const qy = py + oy;
    if (qy < 0 || qy >= height) continue;
    const ty = sy + oy;
    const qRow = qy * width;
    const tRow = ty * width;

    for (let ox = -halfPatch; ox <= halfPatch; ox++) {
      const qx = px + ox;
      if (qx < 0 || qx >= width) continue;
      const tx = sx + ox;

      const qIdx = qRow + qx;
      const tIdx = tRow + tx;
      const w = mask[qIdx] === 0 ? 1.8 : 1.0;

      const q3 = qIdx * 3;
      const t3 = tIdx * 3;
      const dr = rgb[q3] - origRgb[t3];
      const dg = rgb[q3 + 1] - origRgb[t3 + 1];
      const db = rgb[q3 + 2] - origRgb[t3 + 2];

      cost += (dr * dr + dg * dg + db * db) * w;
      weightSum += w;
    }

    if (weightSum > 0 && cost / weightSum >= bestCost) {
      return bestCost + 1;
    }
  }

  return weightSum > 0 ? cost / weightSum : 1e9;
}

function reconstructHoleByPatchVoting(
  rgb: Float32Array,
  origRgb: Float32Array,
  mask: Uint8Array,
  ringOrder: Int32Array,
  nnx: Int32Array,
  nny: Int32Array,
  nnCost: Float32Array,
  width: number,
  height: number,
  halfPatch: number
): void {
  const n = width * height;
  const accR = new Float32Array(n);
  const accG = new Float32Array(n);
  const accB = new Float32Array(n);
  const accW = new Float32Array(n);

  const sigma2 = Math.max(1, halfPatch * halfPatch * 0.9);

  for (let i = 0; i < ringOrder.length; i++) {
    const qIdx = ringOrder[i];
    const qx = qIdx % width;
    const qy = (qIdx - qx) / width;
    const sx = nnx[qIdx];
    const sy = nny[qIdx];
    if (sx < 0 || sy < 0) continue;

    const simW = 1 / (1 + nnCost[qIdx] * 0.0008);

    for (let oy = -halfPatch; oy <= halfPatch; oy++) {
      const py = qy + oy;
      if (py < 0 || py >= height) continue;
      const ty = sy + oy;
      if (ty < 0 || ty >= height) continue;

      for (let ox = -halfPatch; ox <= halfPatch; ox++) {
        const px = qx + ox;
        if (px < 0 || px >= width) continue;
        const pIdx = py * width + px;
        if (mask[pIdx] === 0) continue;

        const tx = sx + ox;
        if (tx < 0 || tx >= width) continue;
        const t3 = (ty * width + tx) * 3;
        const spatialW = Math.exp(-(ox * ox + oy * oy) / (2 * sigma2));
        const w = simW * spatialW;

        accR[pIdx] += origRgb[t3] * w;
        accG[pIdx] += origRgb[t3 + 1] * w;
        accB[pIdx] += origRgb[t3 + 2] * w;
        accW[pIdx] += w;
      }
    }
  }

  for (let i = 0; i < ringOrder.length; i++) {
    const idx = ringOrder[i];
    const w = accW[idx];
    if (w > 1e-6) {
      const p3 = idx * 3;
      rgb[p3] = accR[idx] / w;
      rgb[p3 + 1] = accG[idx] / w;
      rgb[p3 + 2] = accB[idx] / w;
    }
  }
}

function applySeamlessBoundaryContinuity(
  rgb: Float32Array,
  origRgb: Float32Array,
  mask: Uint8Array,
  distMap: Int32Array,
  ringOrder: Int32Array,
  width: number,
  height: number
): void {
  const n = width * height;
  const offR = new Float32Array(n);
  const offG = new Float32Array(n);
  const offB = new Float32Array(n);
  const isAnchor = new Uint8Array(n);

  for (let i = 0; i < ringOrder.length; i++) {
    const idx = ringOrder[i];
    if (distMap[idx] !== 1) break;
    const x = idx % width;
    const y = (idx - x) / width;

    let vr = 0;
    let vg = 0;
    let vb = 0;
    let vCnt = 0;

    for (let oy = -1; oy <= 1; oy++) {
      const ny = y + oy;
      if (ny < 0 || ny >= height) continue;
      for (let ox = -1; ox <= 1; ox++) {
        const nx = x + ox;
        if (nx < 0 || nx >= width) continue;
        const nIdx = ny * width + nx;
        if (mask[nIdx] === 0) {
          const n3 = nIdx * 3;
          vr += origRgb[n3];
          vg += origRgb[n3 + 1];
          vb += origRgb[n3 + 2];
          vCnt++;
        }
      }
    }

    if (vCnt > 0) {
      const p3 = idx * 3;
      const dr = Math.max(-42, Math.min(42, vr / vCnt - rgb[p3]));
      const dg = Math.max(-42, Math.min(42, vg / vCnt - rgb[p3 + 1]));
      const db = Math.max(-42, Math.min(42, vb / vCnt - rgb[p3 + 2]));
      offR[idx] = dr * 0.72;
      offG[idx] = dg * 0.72;
      offB[idx] = db * 0.72;
      isAnchor[idx] = 1;
    }
  }

  for (let iter = 0; iter < 10; iter++) {
    for (let i = 0; i < ringOrder.length; i++) {
      const idx = ringOrder[i];
      if (isAnchor[idx] === 1 && iter < 4) continue;
      const x = idx % width;
      const y = (idx - x) / width;

      let sr = 0;
      let sg = 0;
      let sb = 0;
      let cnt = 0;

      if (x > 0 && mask[idx - 1] > 0) {
        sr += offR[idx - 1];
        sg += offG[idx - 1];
        sb += offB[idx - 1];
        cnt++;
      }
      if (x < width - 1 && mask[idx + 1] > 0) {
        sr += offR[idx + 1];
        sg += offG[idx + 1];
        sb += offB[idx + 1];
        cnt++;
      }
      if (y > 0 && mask[idx - width] > 0) {
        sr += offR[idx - width];
        sg += offG[idx - width];
        sb += offB[idx - width];
        cnt++;
      }
      if (y < height - 1 && mask[idx + width] > 0) {
        sr += offR[idx + width];
        sg += offG[idx + width];
        sb += offB[idx + width];
        cnt++;
      }

      if (cnt > 0) {
        const decay = 0.94;
        const blend = isAnchor[idx] === 1 ? 0.35 : 1.0;
        offR[idx] = offR[idx] * (1 - blend) + (sr / cnt) * decay * blend;
        offG[idx] = offG[idx] * (1 - blend) + (sg / cnt) * decay * blend;
        offB[idx] = offB[idx] * (1 - blend) + (sb / cnt) * decay * blend;
      }
    }
  }

  for (let i = 0; i < ringOrder.length; i++) {
    const idx = ringOrder[i];
    const p3 = idx * 3;
    const d = distMap[idx];
    if (d <= 2) {
      const x = idx % width;
      const y = (idx - x) / width;
      let vr = 0;
      let vg = 0;
      let vb = 0;
      let vCnt = 0;
      for (let oy = -1; oy <= 1; oy++) {
        const ny = y + oy;
        if (ny < 0 || ny >= height) continue;
        for (let ox = -1; ox <= 1; ox++) {
          const nx = x + ox;
          if (nx < 0 || nx >= width) continue;
          const nIdx = ny * width + nx;
          if (mask[nIdx] === 0) {
            const n3 = nIdx * 3;
            vr += origRgb[n3];
            vg += origRgb[n3 + 1];
            vb += origRgb[n3 + 2];
            vCnt++;
          }
        }
      }
      const synthR = rgb[p3] + offR[idx];
      const synthG = rgb[p3 + 1] + offG[idx];
      const synthB = rgb[p3 + 2] + offB[idx];
      if (vCnt > 0) {
        const feather = 1 - smoothstep(0.5, 2.5, d) * 0.8;
        const edgeWeight = 0.25 * feather;
        rgb[p3] = synthR * (1 - edgeWeight) + (vr / vCnt) * edgeWeight;
        rgb[p3 + 1] = synthG * (1 - edgeWeight) + (vg / vCnt) * edgeWeight;
        rgb[p3 + 2] = synthB * (1 - edgeWeight) + (vb / vCnt) * edgeWeight;
      } else {
        rgb[p3] = synthR;
        rgb[p3 + 1] = synthG;
        rgb[p3 + 2] = synthB;
      }
    } else {
      rgb[p3] += offR[idx];
      rgb[p3 + 1] += offG[idx];
      rgb[p3 + 2] += offB[idx];
    }
  }
}

/**
 * Offline multi-scale PatchMatch / Criminisi exemplar-based inpainting with
 * boundary-ring priority ordering, valid-only sampling (`mask === 0`), and
 * distance-field feathered seamless boundary blending.
 */
export function inpaintImageData(
  source: ImageData,
  mask: Uint8Array,
  options?: InpaintOptions
): ImageData {
  if (options?.isCancelled?.()) {
    return cloneImageData(source);
  }

  const { width, height } = source;
  const totalPixels = width * height;
  let holeCount = 0;
  for (let i = 0; i < totalPixels && i < mask.length; i++) {
    if (mask[i] > 0) holeCount++;
  }

  if (holeCount === 0 || holeCount >= totalPixels) {
    options?.onProgress?.(1);
    return cloneImageData(source);
  }

  const rng = createRng(options?.seed ?? 1337);
  const levels = buildPyramid(source, mask);
  const numLevels = levels.length;

  let prevNnx: Int32Array | null = null;
  let prevNny: Int32Array | null = null;
  let prevW = 0;
  let prevH = 0;

  for (let lvl = numLevels - 1; lvl >= 0; lvl--) {
    if (options?.isCancelled?.()) {
      return cloneImageData(source);
    }

    const level = levels[lvl];
    const w = level.width;
    const h = level.height;

    if (lvl < numLevels - 1) {
      upsampleLevel(levels[lvl + 1], level);
    }

    const { distMap, ringOrder } = computeDistanceAndRingOrder(level.mask, w, h);
    if (ringOrder.length === 0) {
      prevNnx = null;
      prevNny = null;
      continue;
    }

    if (lvl === numLevels - 1) {
      initializeHoleByDiffusion(level.rgb, level.mask, distMap, ringOrder, w, h);
    }

    const targetHalfPatch = lvl === 0 ? 3 : 2;
    const { halfPatch, validPatch, validList } = buildValidPatchTable(
      level.mask,
      w,
      h,
      targetHalfPatch
    );

    if (validList.length === 0) {
      prevNnx = null;
      prevNny = null;
      continue;
    }

    const n = w * h;
    const nnx = new Int32Array(n).fill(-1);
    const nny = new Int32Array(n).fill(-1);
    const nnCost = new Float32Array(n).fill(1e9);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (level.mask[idx] === 0) {
          nnx[idx] = x;
          nny[idx] = y;
          nnCost[idx] = 0;
        }
      }
    }

    const initSamples = Math.min(8, validList.length);
    for (let i = 0; i < ringOrder.length; i++) {
      const idx = ringOrder[i];
      const px = idx % w;
      const py = (idx - px) / w;
      let bestX = -1;
      let bestY = -1;
      let bestC = 1e9;

      if (prevNnx && prevNny && prevW > 0 && prevH > 0) {
        const cx = Math.min(prevW - 1, Math.floor(px * 0.5));
        const cy = Math.min(prevH - 1, Math.floor(py * 0.5));
        const cIdx = cy * prevW + cx;
        if (prevNnx[cIdx] >= 0 && prevNny[cIdx] >= 0) {
          const sx = Math.min(w - 1, Math.max(0, prevNnx[cIdx] * 2));
          const sy = Math.min(h - 1, Math.max(0, prevNny[cIdx] * 2));
          if (validPatch[sy * w + sx] === 1) {
            bestX = sx;
            bestY = sy;
            bestC = computePatchCost(
              level.rgb,
              level.origRgb,
              level.mask,
              w,
              h,
              px,
              py,
              sx,
              sy,
              halfPatch,
              bestC
            );
          }
        }
      }

      for (let s = 0; s < initSamples; s++) {
        const candIdx = validList[Math.floor(rng() * validList.length)];
        const sx = candIdx % w;
        const sy = (candIdx - sx) / w;
        const cost = computePatchCost(
          level.rgb,
          level.origRgb,
          level.mask,
          w,
          h,
          px,
          py,
          sx,
          sy,
          halfPatch,
          bestC
        );
        if (cost < bestC) {
          bestC = cost;
          bestX = sx;
          bestY = sy;
        }
      }

      nnx[idx] = bestX;
      nny[idx] = bestY;
      nnCost[idx] = bestC;
    }

    const baseIters = lvl === 0 ? (ringOrder.length > 80000 ? 2 : 3) : 4;
    const maxSearchRadius = Math.max(4, Math.max(w, h) * 0.5);

    const levelProgressStart = (numLevels - 1 - lvl) / numLevels;
    const levelProgressSpan = 1 / numLevels;

    for (let iter = 0; iter < baseIters; iter++) {
      const forward = iter % 2 === 0;
      const dir = forward ? 1 : -1;
      const start = forward ? 0 : ringOrder.length - 1;
      const end = forward ? ringOrder.length : -1;

      for (let i = start; i !== end; i += dir) {
        if ((i & 255) === 0 && options?.isCancelled?.()) {
          return cloneImageData(source);
        }

        const idx = ringOrder[i];
        const px = idx % w;
        const py = (idx - px) / w;
        let bestX = nnx[idx];
        let bestY = nny[idx];
        let bestC = nnCost[idx];

        const nbx = px - dir;
        if (nbx >= 0 && nbx < w) {
          const nbIdx = py * w + nbx;
          if (level.mask[nbIdx] > 0 && nnx[nbIdx] >= 0) {
            const sx = nnx[nbIdx] + dir;
            const sy = nny[nbIdx];
            if (sx >= 0 && sx < w && validPatch[sy * w + sx] === 1) {
              const cost = computePatchCost(
                level.rgb,
                level.origRgb,
                level.mask,
                w,
                h,
                px,
                py,
                sx,
                sy,
                halfPatch,
                bestC
              );
              if (cost < bestC) {
                bestC = cost;
                bestX = sx;
                bestY = sy;
              }
            }
          }
        }

        const nby = py - dir;
        if (nby >= 0 && nby < h) {
          const nbIdx = nby * w + px;
          if (level.mask[nbIdx] > 0 && nnx[nbIdx] >= 0) {
            const sx = nnx[nbIdx];
            const sy = nny[nbIdx] + dir;
            if (sy >= 0 && sy < h && validPatch[sy * w + sx] === 1) {
              const cost = computePatchCost(
                level.rgb,
                level.origRgb,
                level.mask,
                w,
                h,
                px,
                py,
                sx,
                sy,
                halfPatch,
                bestC
              );
              if (cost < bestC) {
                bestC = cost;
                bestX = sx;
                bestY = sy;
              }
            }
          }
        }

        if (bestX >= 0 && bestY >= 0) {
          let rad = maxSearchRadius;
          while (rad >= 1) {
            const sx = Math.round(bestX + (rng() * 2 - 1) * rad);
            const sy = Math.round(bestY + (rng() * 2 - 1) * rad);
            if (sx >= 0 && sx < w && sy >= 0 && sy < h && validPatch[sy * w + sx] === 1) {
              const cost = computePatchCost(
                level.rgb,
                level.origRgb,
                level.mask,
                w,
                h,
                px,
                py,
                sx,
                sy,
                halfPatch,
                bestC
              );
              if (cost < bestC) {
                bestC = cost;
                bestX = sx;
                bestY = sy;
              }
            }
            rad *= 0.5;
          }
        }

        const randIdx = validList[Math.floor(rng() * validList.length)];
        const rx = randIdx % w;
        const ry = (randIdx - rx) / w;
        const randCost = computePatchCost(
          level.rgb,
          level.origRgb,
          level.mask,
          w,
          h,
          px,
          py,
          rx,
          ry,
          halfPatch,
          bestC
        );
        if (randCost < bestC) {
          bestC = randCost;
          bestX = rx;
          bestY = ry;
        }

        nnx[idx] = bestX;
        nny[idx] = bestY;
        nnCost[idx] = bestC;
      }

      reconstructHoleByPatchVoting(
        level.rgb,
        level.origRgb,
        level.mask,
        ringOrder,
        nnx,
        nny,
        nnCost,
        w,
        h,
        halfPatch
      );

      options?.onProgress?.(
        clamp01(levelProgressStart + ((iter + 1) / baseIters) * levelProgressSpan * 0.95)
      );
    }

    if (lvl === 0) {
      applySeamlessBoundaryContinuity(
        level.rgb,
        level.origRgb,
        level.mask,
        distMap,
        ringOrder,
        w,
        h
      );
    }

    prevNnx = nnx;
    prevNny = nny;
    prevW = w;
    prevH = h;
  }

  if (options?.isCancelled?.()) {
    return cloneImageData(source);
  }

  const finest = levels[0];
  const out = new Uint8ClampedArray(source.data.length);
  for (let i = 0; i < totalPixels; i++) {
    const p4 = i * 4;
    if (finest.mask[i] === 0) {
      out[p4] = source.data[p4];
      out[p4 + 1] = source.data[p4 + 1];
      out[p4 + 2] = source.data[p4 + 2];
      out[p4 + 3] = source.data[p4 + 3];
    } else {
      const p3 = i * 3;
      out[p4] = clampByte(finest.rgb[p3]);
      out[p4 + 1] = clampByte(finest.rgb[p3 + 1]);
      out[p4 + 2] = clampByte(finest.rgb[p3 + 2]);
      out[p4 + 3] = source.data[p4 + 3];
    }
  }

  options?.onProgress?.(1);
  return createCompatibleImageData(out, width, height);
}
