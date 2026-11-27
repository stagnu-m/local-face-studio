import type { HealStroke } from '../types/studio';
import {
  clamp01,
  clampByte,
  cloneImageData,
  createCompatibleImageData,
  smoothstep,
} from './adjustments';
import { resolveBrushRadiusPx } from './portrait';

export function hasActiveHealStrokes(strokes: HealStroke[]): boolean {
  return strokes.some((stroke) => stroke.points.length > 0);
}

function distToSegmentSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  if (lenSq <= 1e-6) {
    const dx = px - ax;
    const dy = py - ay;
    return dx * dx + dy * dy;
  }
  const t = clamp01(((px - ax) * abx + (py - ay) * aby) / lenSq);
  const cx = ax + abx * t;
  const cy = ay + aby * t;
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy;
}

interface CandidateShift {
  dx: number;
  dy: number;
}

function buildCandidateShifts(
  radiusPx: number,
  pts: Array<{ x: number; y: number }>,
  bw: number,
  bh: number
): CandidateShift[] {
  const shifts: CandidateShift[] = [];
  const seen = new Set<string>();
  const addShift = (dx: number, dy: number) => {
    const rdx = Math.round(dx);
    const rdy = Math.round(dy);
    if (rdx === 0 && rdy === 0) return;
    const key = `${rdx},${rdy}`;
    if (!seen.has(key)) {
      seen.add(key);
      shifts.push({ dx: rdx, dy: rdy });
    }
  };

  if (pts.length >= 2) {
    const first = pts[0];
    const last = pts[pts.length - 1];
    const vx = last.x - first.x;
    const vy = last.y - first.y;
    const len = Math.hypot(vx, vy);
    if (len > 1) {
      const nx = -vy / len;
      const ny = vx / len;
      for (const mult of [1.4, 2.1, 2.9]) {
        const dist = radiusPx * mult + 2;
        addShift(nx * dist, ny * dist);
        addShift(-nx * dist, -ny * dist);
      }
    }
  }

  const ringMults = [1.45, 2.2, 3.1];
  const angleCount = 16;
  for (const mult of ringMults) {
    const dist = radiusPx * mult + 2;
    for (let a = 0; a < angleCount; a++) {
      const theta = (a / angleCount) * Math.PI * 2;
      addShift(Math.cos(theta) * dist, Math.sin(theta) * dist);
    }
  }

  addShift(bw * 0.65 + 2, 0);
  addShift(-(bw * 0.65 + 2), 0);
  addShift(0, bh * 0.65 + 2);
  addShift(0, -(bh * 0.65 + 2));

  return shifts;
}

function applySingleHealStroke(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  stroke: HealStroke
): void {
  if (stroke.points.length === 0) return;

  const radiusPx = resolveBrushRadiusPx(stroke.brushSize, width, height);
  const feather =
    stroke.feather > 1 ? clamp01(stroke.feather / 100) : clamp01(stroke.feather);
  const rawPts = stroke.mode === 'spot' ? [stroke.points[0]] : stroke.points;
  const pts = rawPts.map((pt) => ({
    x: clamp01(pt.x) * (width - 1),
    y: clamp01(pt.y) * (height - 1),
  }));

  let minX = width - 1;
  let maxX = 0;
  let minY = height - 1;
  let maxY = 0;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }

  const pad = Math.ceil(radiusPx + 3);
  const x0 = Math.max(0, Math.floor(minX) - pad);
  const x1 = Math.min(width - 1, Math.ceil(maxX) + pad);
  const y0 = Math.max(0, Math.floor(minY) - pad);
  const y1 = Math.min(height - 1, Math.ceil(maxY) + pad);
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  if (bw <= 1 || bh <= 1) return;

  const alphaGrid = new Float32Array(bw * bh);
  // Higher feather = wider soft falloff; feather = 0 -> crisp edge
  const featherStart = 0.9 - feather * 0.72;
  const innerR = radiusPx * featherStart;

  const targetCoords: Array<{ x: number; y: number; gx: number; gy: number }> = [];

  for (let gy = 0; gy < bh; gy++) {
    const y = y0 + gy;
    for (let gx = 0; gx < bw; gx++) {
      const x = x0 + gx;
      let minDistSq = Infinity;
      if (pts.length === 1) {
        const dx = x - pts[0].x;
        const dy = y - pts[0].y;
        minDistSq = dx * dx + dy * dy;
      } else {
        for (let i = 0; i < pts.length - 1; i++) {
          const d2 = distToSegmentSq(x, y, pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y);
          if (d2 < minDistSq) minDistSq = d2;
        }
      }

      const dist = Math.sqrt(minDistSq);
      if (dist <= radiusPx) {
        const a = dist <= innerR ? 1 : 1 - smoothstep(innerR, radiusPx, dist);
        if (a > 0.005) {
          alphaGrid[gy * bw + gx] = a;
          if (a > 0.2) {
            targetCoords.push({ x, y, gx, gy });
          }
        }
      }
    }
  }

  if (targetCoords.length === 0) return;

  const isRing = new Uint8Array(bw * bh);
  const ringCoords: Array<{ x: number; y: number; gx: number; gy: number }> = [];
  for (let gy = 0; gy < bh; gy++) {
    for (let gx = 0; gx < bw; gx++) {
      const gIdx = gy * bw + gx;
      if (alphaGrid[gIdx] > 0.01) continue;
      const hasMaskedNeighbor =
        (gx > 0 && alphaGrid[gIdx - 1] > 0.04) ||
        (gx + 1 < bw && alphaGrid[gIdx + 1] > 0.04) ||
        (gy > 0 && alphaGrid[gIdx - bw] > 0.04) ||
        (gy + 1 < bh && alphaGrid[gIdx + bw] > 0.04);
      if (hasMaskedNeighbor) {
        isRing[gIdx] = 1;
        ringCoords.push({ x: x0 + gx, y: y0 + gy, gx, gy });
      }
    }
  }

  if (ringCoords.length === 0) return;

  const ringStep = Math.max(1, Math.floor(ringCoords.length / 36));
  const sampleRing = ringCoords.filter((_, i) => i % ringStep === 0);
  const targetStep = Math.max(1, Math.floor(targetCoords.length / 32));
  const sampleTarget = targetCoords.filter((_, i) => i % targetStep === 0);

  const isMaskedAt = (px: number, py: number): boolean => {
    if (px < x0 || px > x1 || py < y0 || py > y1) return false;
    return alphaGrid[(py - y0) * bw + (px - x0)] > 0.05;
  };

  const candidates = buildCandidateShifts(radiusPx, pts, bw, bh);
  let bestDx = Math.round(radiusPx * 2 + 2);
  let bestDy = 0;
  let bestCost = Infinity;

  for (const cand of candidates) {
    let invalidTargets = 0;
    for (const t of sampleTarget) {
      const sx = t.x + cand.dx;
      const sy = t.y + cand.dy;
      if (sx < 0 || sx >= width || sy < 0 || sy >= height || isMaskedAt(sx, sy)) {
        invalidTargets++;
      }
    }
    const overlapRatio = invalidTargets / sampleTarget.length;
    if (overlapRatio > 0.35) continue;

    let boundaryCost = overlapRatio * 4000;
    let validRing = 0;
    for (const r of sampleRing) {
      const sx = r.x + cand.dx;
      const sy = r.y + cand.dy;
      if (sx < 0 || sx >= width || sy < 0 || sy >= height || isMaskedAt(sx, sy)) {
        boundaryCost += 600;
        continue;
      }
      const rIdx = (r.y * width + r.x) * 4;
      const sIdx = (sy * width + sx) * 4;
      const dr = buf[rIdx] - buf[sIdx];
      const dg = buf[rIdx + 1] - buf[sIdx + 1];
      const db = buf[rIdx + 2] - buf[sIdx + 2];
      boundaryCost += dr * dr + dg * dg + db * db;

      const nx = Math.min(width - 1, r.x + 1);
      const snx = Math.min(width - 1, sx + 1);
      const rnIdx = (r.y * width + nx) * 4;
      const snIdx = (sy * width + snx) * 4;
      const gdr = (buf[rnIdx] - buf[rIdx]) - (buf[snIdx] - buf[sIdx]);
      const gdg = (buf[rnIdx + 1] - buf[rIdx + 1]) - (buf[snIdx + 1] - buf[sIdx + 1]);
      const gdb = (buf[rnIdx + 2] - buf[rIdx + 2]) - (buf[snIdx + 2] - buf[sIdx + 2]);
      boundaryCost += (gdr * gdr + gdg * gdg + gdb * gdb) * 0.4;
      validRing++;
    }

    if (validRing === 0) continue;
    const avgCost = boundaryCost / validRing + 0.015 * (cand.dx * cand.dx + cand.dy * cand.dy);
    if (avgCost < bestCost) {
      bestCost = avgCost;
      bestDx = cand.dx;
      bestDy = cand.dy;
    }
  }

  const normLen = Math.max(1, Math.hypot(bestDx, bestDy));
  const stepX = bestDx / normLen;
  const stepY = bestDy / normLen;
  const resolveDonor = (px: number, py: number): { sx: number; sy: number } => {
    const sx = Math.max(0, Math.min(width - 1, px + bestDx));
    const sy = Math.max(0, Math.min(height - 1, py + bestDy));
    if (!isMaskedAt(sx, sy)) return { sx, sy };

    for (let k = 1; k <= 4; k++) {
      const mul = Math.max(2, Math.round(radiusPx * 0.7 * k));
      const tx = Math.max(0, Math.min(width - 1, Math.round(px + bestDx + stepX * mul)));
      const ty = Math.max(0, Math.min(height - 1, Math.round(py + bestDy + stepY * mul)));
      if (!isMaskedAt(tx, ty)) return { sx: tx, sy: ty };

      const ox = Math.max(0, Math.min(width - 1, Math.round(px - bestDx - stepX * mul)));
      const oy = Math.max(0, Math.min(height - 1, Math.round(py - bestDy - stepY * mul)));
      if (!isMaskedAt(ox, oy)) return { sx: ox, sy: oy };
    }

    const fallback = ringCoords[0];
    return { sx: fallback.x, sy: fallback.y };
  };

  const len = bw * bh;
  const resR = new Float32Array(len);
  const resG = new Float32Array(len);
  const resB = new Float32Array(len);

  let ringSumR = 0;
  let ringSumG = 0;
  let ringSumB = 0;

  for (const r of ringCoords) {
    const gIdx = r.gy * bw + r.gx;
    const { sx, sy } = resolveDonor(r.x, r.y);
    const rIdx = (r.y * width + r.x) * 4;
    const sIdx = (sy * width + sx) * 4;
    const dr = buf[rIdx] - buf[sIdx];
    const dg = buf[rIdx + 1] - buf[sIdx + 1];
    const db = buf[rIdx + 2] - buf[sIdx + 2];
    resR[gIdx] = dr;
    resG[gIdx] = dg;
    resB[gIdx] = db;
    ringSumR += dr;
    ringSumG += dg;
    ringSumB += db;
  }

  const meanResR = ringSumR / ringCoords.length;
  const meanResG = ringSumG / ringCoords.length;
  const meanResB = ringSumB / ringCoords.length;

  for (let i = 0; i < len; i++) {
    if (alphaGrid[i] > 0) {
      resR[i] = meanResR;
      resG[i] = meanResG;
      resB[i] = meanResB;
    }
  }

  const iterations = len <= 20000 ? 20 : 10;
  for (let iter = 0; iter < iterations; iter++) {
    for (let gy = 0; gy < bh; gy++) {
      const up = gy > 0 ? -bw : 0;
      const dn = gy + 1 < bh ? bw : 0;
      for (let gx = 0; gx < bw; gx++) {
        const i = gy * bw + gx;
        if (alphaGrid[i] <= 0 || isRing[i]) continue;
        const lf = gx > 0 ? -1 : 0;
        const rt = gx + 1 < bw ? 1 : 0;
        resR[i] = (resR[i + lf] + resR[i + rt] + resR[i + up] + resR[i + dn]) * 0.25;
        resG[i] = (resG[i + lf] + resG[i + rt] + resG[i + up] + resG[i + dn]) * 0.25;
        resB[i] = (resB[i + lf] + resB[i + rt] + resB[i + up] + resB[i + dn]) * 0.25;
      }
    }
  }

  const snapshot = new Uint8ClampedArray(buf);
  for (let gy = 0; gy < bh; gy++) {
    const y = y0 + gy;
    for (let gx = 0; gx < bw; gx++) {
      const gIdx = gy * bw + gx;
      const alpha = alphaGrid[gIdx];
      if (alpha <= 0) continue;

      const x = x0 + gx;
      const { sx, sy } = resolveDonor(x, y);
      const dstIdx = (y * width + x) * 4;
      const srcIdx = (sy * width + sx) * 4;

      const healedR = clampByte(snapshot[srcIdx] + resR[gIdx]);
      const healedG = clampByte(snapshot[srcIdx + 1] + resG[gIdx]);
      const healedB = clampByte(snapshot[srcIdx + 2] + resB[gIdx]);

      buf[dstIdx] = clampByte(snapshot[dstIdx] * (1 - alpha) + healedR * alpha);
      buf[dstIdx + 1] = clampByte(snapshot[dstIdx + 1] * (1 - alpha) + healedG * alpha);
      buf[dstIdx + 2] = clampByte(snapshot[dstIdx + 2] * (1 - alpha) + healedB * alpha);
    }
  }
}

export function applyHealStrokesToImageData(
  source: ImageData,
  strokes: HealStroke[]
): ImageData {
  if (!hasActiveHealStrokes(strokes) || source.width <= 0 || source.height <= 0) {
    return cloneImageData(source);
  }

  const working = new Uint8ClampedArray(source.data);
  for (const stroke of strokes) {
    applySingleHealStroke(working, source.width, source.height, stroke);
  }
  return createCompatibleImageData(working, source.width, source.height);
}
