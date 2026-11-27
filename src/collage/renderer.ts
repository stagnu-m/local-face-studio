import { applyFilterToImageData } from '../engine/filters';
import type { CollageCellState, CollageSettings } from '../types/studio';
import {
  computeCellRects,
  computeCoverImagePlacement,
  getCollageCanvasDimensions,
} from './layouts';

export interface RenderCollageOptions {
  width?: number;
  height?: number;
  targetCanvas?: HTMLCanvasElement;
  selectedCellId?: string | null;
  showEmptySlots?: boolean;
}

const imageCache = new Map<string, HTMLImageElement>();

export function loadCollageImage(src: string): Promise<HTMLImageElement> {
  const cached = imageCache.get(src);
  if (cached && cached.complete && cached.naturalWidth > 0) {
    return Promise.resolve(cached);
  }
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      imageCache.set(src, img);
      resolve(img);
    };
    img.onerror = () => {
      reject(new Error('Failed to load collage cell image'));
    };
    img.src = src;
  });
}

export function traceRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
): void {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function renderFilteredCellImage(
  img: HTMLImageElement,
  cell: CollageCellState,
  targetW: number,
  targetH: number
): HTMLCanvasElement | HTMLImageElement {
  if (cell.filterId === 'original' || cell.filterIntensity <= 0) {
    return img;
  }
  if (typeof document === 'undefined') {
    return img;
  }
  const offscreen = document.createElement('canvas');
  const w = Math.max(1, Math.round(targetW));
  const h = Math.max(1, Math.round(targetH));
  offscreen.width = w;
  offscreen.height = h;
  const offCtx = offscreen.getContext('2d');
  if (!offCtx) {
    return img;
  }
  offCtx.drawImage(img, 0, 0, w, h);
  try {
    const imgData = offCtx.getImageData(0, 0, w, h);
    const filtered = applyFilterToImageData(imgData, cell.filterId, cell.filterIntensity);
    offCtx.putImageData(filtered, 0, 0);
    return offscreen;
  } catch {
    return img;
  }
}

export async function renderCollageToCanvas(
  settings: CollageSettings,
  options: RenderCollageOptions = {}
): Promise<HTMLCanvasElement> {
  const defaultDims = getCollageCanvasDimensions(settings.aspectRatio);
  const width = Math.max(1, Math.round(options.width ?? defaultDims.width));
  const height = Math.max(1, Math.round(options.height ?? defaultDims.height));

  const scaleFactor = width / defaultDims.width;
  const scaledSettings: CollageSettings = {
    ...settings,
    borderWidth: settings.borderWidth * scaleFactor,
    cellSpacing: settings.cellSpacing * scaleFactor,
    cornerRadius: settings.cornerRadius * scaleFactor,
  };

  const canvas = options.targetCanvas ?? document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return canvas;
  }

  // Fill background
  ctx.fillStyle = settings.backgroundColor || '#0f1115';
  ctx.fillRect(0, 0, width, height);

  const rects = computeCellRects(scaledSettings, width, height);
  const showEmpty = options.showEmptySlots ?? false;

  // Load images in parallel
  const loadedImages = await Promise.all(
    rects.map(async (rect, index) => {
      const cell = settings.cells[index];
      if (!cell?.imageDataUrl) {
        return null;
      }
      try {
        const img = await loadCollageImage(cell.imageDataUrl);
        return { rect, cell, img };
      } catch {
        return null;
      }
    })
  );

  for (let i = 0; i < rects.length; i++) {
    const rect = rects[i];
    const cell = settings.cells[i];
    const loaded = loadedImages[i];

    ctx.save();
    traceRoundedRectPath(ctx, rect.x, rect.y, rect.width, rect.height, rect.cornerRadius);
    ctx.clip();

    if (loaded) {
      const { img } = loaded;
      const imgW = img.naturalWidth || img.width || rect.width;
      const imgH = img.naturalHeight || img.height || rect.height;
      const placement = computeCoverImagePlacement(
        imgW,
        imgH,
        rect.width,
        rect.height,
        cell.scale,
        cell.offsetX,
        cell.offsetY
      );
      const drawable = renderFilteredCellImage(
        img,
        cell,
        Math.min(imgW, Math.max(64, Math.round(placement.drawWidth))),
        Math.min(imgH, Math.max(64, Math.round(placement.drawHeight)))
      );
      ctx.drawImage(
        drawable,
        rect.x + placement.drawX,
        rect.y + placement.drawY,
        placement.drawWidth,
        placement.drawHeight
      );
    } else if (showEmpty) {
      ctx.fillStyle = '#1b1f29';
      ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.lineWidth = Math.max(1, 2 * scaleFactor);
      ctx.stroke();

      // Draw subtle "+" glyph in center
      const cx = rect.x + rect.width / 2;
      const cy = rect.y + rect.height / 2;
      const arm = Math.min(rect.width, rect.height) * 0.12;
      ctx.beginPath();
      ctx.moveTo(cx - arm, cy);
      ctx.lineTo(cx + arm, cy);
      ctx.moveTo(cx, cy - arm);
      ctx.lineTo(cx, cy + arm);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.lineWidth = Math.max(1.5, 2.5 * scaleFactor);
      ctx.stroke();
    } else {
      ctx.fillStyle = '#181c24';
      ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
    }

    ctx.restore();

    if (options.selectedCellId && rect.cellId === options.selectedCellId) {
      ctx.save();
      traceRoundedRectPath(ctx, rect.x, rect.y, rect.width, rect.height, rect.cornerRadius);
      ctx.strokeStyle = '#ff6b4a';
      ctx.lineWidth = Math.max(2, 3 * scaleFactor);
      ctx.stroke();
      ctx.restore();
    }
  }

  return canvas;
}

export async function exportCollageDataUrl(
  settings: CollageSettings,
  mimeType: 'image/png' | 'image/jpeg' = 'image/png',
  quality = 0.94
): Promise<string> {
  const canvas = await renderCollageToCanvas(settings, { showEmptySlots: false });
  return canvas.toDataURL(mimeType, quality);
}

export async function renderCollageThumbnail(
  settings: CollageSettings,
  maxDimension = 320
): Promise<string> {
  const dims = getCollageCanvasDimensions(settings.aspectRatio, maxDimension);
  const canvas = await renderCollageToCanvas(settings, {
    width: dims.width,
    height: dims.height,
    showEmptySlots: false,
  });
  return canvas.toDataURL('image/jpeg', 0.82);
}
