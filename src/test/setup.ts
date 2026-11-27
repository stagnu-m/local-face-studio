import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

afterEach(() => {
  cleanup();
});

class PolyfillImageData {
  data: Uint8ClampedArray;
  width: number;
  height: number;

  constructor(dataOrWidth: Uint8ClampedArray | number, widthOrHeight: number, maybeHeight?: number) {
    if (typeof dataOrWidth === 'number') {
      this.width = Math.max(1, Math.floor(dataOrWidth));
      this.height = Math.max(1, Math.floor(widthOrHeight));
      this.data = new Uint8ClampedArray(this.width * this.height * 4);
    } else {
      this.data = dataOrWidth;
      this.width = Math.max(1, Math.floor(widthOrHeight));
      this.height = Math.max(
        1,
        Math.floor(maybeHeight ?? dataOrWidth.length / (4 * this.width))
      );
    }
  }
}

if (typeof globalThis.ImageData === 'undefined') {
  (globalThis as unknown as { ImageData: typeof PolyfillImageData }).ImageData = PolyfillImageData;
}

interface CanvasBackingStore {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

const canvasStores = new WeakMap<HTMLCanvasElement, CanvasBackingStore>();

function ensureStore(canvas: HTMLCanvasElement): CanvasBackingStore {
  const w = Math.max(1, canvas.width || 300);
  const h = Math.max(1, canvas.height || 150);
  let store = canvasStores.get(canvas);
  if (!store || store.width !== w || store.height !== h) {
    store = {
      width: w,
      height: h,
      data: new Uint8ClampedArray(w * h * 4),
    };
    canvasStores.set(canvas, store);
  }
  return store;
}

function parseColorToRgba(color: string | CanvasGradient | CanvasPattern): [number, number, number, number] {
  if (typeof color !== 'string') return [128, 128, 128, 255];
  const trimmed = color.trim().toLowerCase();
  if (trimmed === 'transparent') return [0, 0, 0, 0];
  if (trimmed.startsWith('#')) {
    const hex = trimmed.slice(1);
    if (hex.length === 3) {
      return [
        parseInt(hex[0] + hex[0], 16),
        parseInt(hex[1] + hex[1], 16),
        parseInt(hex[2] + hex[2], 16),
        255,
      ];
    }
    if (hex.length >= 6) {
      return [
        parseInt(hex.slice(0, 2), 16) || 0,
        parseInt(hex.slice(2, 4), 16) || 0,
        parseInt(hex.slice(4, 6), 16) || 0,
        hex.length === 8 ? parseInt(hex.slice(6, 8), 16) : 255,
      ];
    }
  }
  const rgbaMatch = trimmed.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/);
  if (rgbaMatch) {
    return [
      Math.max(0, Math.min(255, Number(rgbaMatch[1]))),
      Math.max(0, Math.min(255, Number(rgbaMatch[2]))),
      Math.max(0, Math.min(255, Number(rgbaMatch[3]))),
      rgbaMatch[4] !== undefined ? Math.round(Number(rgbaMatch[4]) * 255) : 255,
    ];
  }
  return [200, 160, 140, 255];
}

function createGradientMock() {
  return {
    addColorStop: vi.fn(),
  };
}

interface ClipRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

function createMockContext2D(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  let fillStyle: string | CanvasGradient | CanvasPattern = '#000000';
  let strokeStyle: string | CanvasGradient | CanvasPattern = '#000000';
  let globalAlpha = 1;
  let globalCompositeOperation: GlobalCompositeOperation = 'source-over';
  let lineWidth = 1;
  let font = '14px sans-serif';
  let textAlign: CanvasTextAlign = 'start';
  let textBaseline: CanvasTextBaseline = 'alphabetic';
  let filter = 'none';
  let imageSmoothingEnabled = true;
  let activeClip: ClipRect | null = null;
  let pathBounds: ClipRect | null = null;

  const trackPoint = (px: number, py: number) => {
    if (!pathBounds) {
      pathBounds = { x0: px, y0: py, x1: px, y1: py };
    } else {
      pathBounds.x0 = Math.min(pathBounds.x0, px);
      pathBounds.y0 = Math.min(pathBounds.y0, py);
      pathBounds.x1 = Math.max(pathBounds.x1, px);
      pathBounds.y1 = Math.max(pathBounds.y1, py);
    }
  };

  const intersectClip = (x0: number, y0: number, x1: number, y1: number): ClipRect => {
    if (!activeClip) return { x0, y0, x1, y1 };
    return {
      x0: Math.max(x0, activeClip.x0),
      y0: Math.max(y0, activeClip.y0),
      x1: Math.min(x1, activeClip.x1),
      y1: Math.min(y1, activeClip.y1),
    };
  };

  const stateStack: Array<{
    fillStyle: string | CanvasGradient | CanvasPattern;
    strokeStyle: string | CanvasGradient | CanvasPattern;
    globalAlpha: number;
    globalCompositeOperation: GlobalCompositeOperation;
    lineWidth: number;
    filter: string;
    activeClip: ClipRect | null;
  }> = [];

  const ctx = {
    canvas,
    get fillStyle() {
      return fillStyle;
    },
    set fillStyle(val: string | CanvasGradient | CanvasPattern) {
      fillStyle = val;
    },
    get strokeStyle() {
      return strokeStyle;
    },
    set strokeStyle(val: string | CanvasGradient | CanvasPattern) {
      strokeStyle = val;
    },
    get globalAlpha() {
      return globalAlpha;
    },
    set globalAlpha(val: number) {
      globalAlpha = val;
    },
    get globalCompositeOperation() {
      return globalCompositeOperation;
    },
    set globalCompositeOperation(val: GlobalCompositeOperation) {
      globalCompositeOperation = val;
    },
    get lineWidth() {
      return lineWidth;
    },
    set lineWidth(val: number) {
      lineWidth = val;
    },
    get font() {
      return font;
    },
    set font(val: string) {
      font = val;
    },
    get textAlign() {
      return textAlign;
    },
    set textAlign(val: CanvasTextAlign) {
      textAlign = val;
    },
    get textBaseline() {
      return textBaseline;
    },
    set textBaseline(val: CanvasTextBaseline) {
      textBaseline = val;
    },
    get filter() {
      return filter;
    },
    set filter(val: string) {
      filter = val;
    },
    get imageSmoothingEnabled() {
      return imageSmoothingEnabled;
    },
    set imageSmoothingEnabled(val: boolean) {
      imageSmoothingEnabled = val;
    },
    save: () => {
      stateStack.push({
        fillStyle,
        strokeStyle,
        globalAlpha,
        globalCompositeOperation,
        lineWidth,
        filter,
        activeClip: activeClip ? { ...activeClip } : null,
      });
    },
    restore: () => {
      const prev = stateStack.pop();
      if (prev) {
        fillStyle = prev.fillStyle;
        strokeStyle = prev.strokeStyle;
        globalAlpha = prev.globalAlpha;
        globalCompositeOperation = prev.globalCompositeOperation;
        lineWidth = prev.lineWidth;
        filter = prev.filter;
        activeClip = prev.activeClip;
      }
    },
    scale: vi.fn(),
    rotate: vi.fn(),
    translate: vi.fn(),
    transform: vi.fn(),
    setTransform: vi.fn(),
    resetTransform: vi.fn(),
    beginPath: () => {
      pathBounds = null;
    },
    closePath: vi.fn(),
    moveTo: (x: number, y: number) => trackPoint(x, y),
    lineTo: (x: number, y: number) => trackPoint(x, y),
    quadraticCurveTo: (cpx: number, cpy: number, x: number, y: number) => {
      trackPoint(cpx, cpy);
      trackPoint(x, y);
    },
    bezierCurveTo: vi.fn(),
    arc: vi.fn(),
    arcTo: vi.fn(),
    ellipse: vi.fn(),
    rect: (x: number, y: number, w: number, h: number) => {
      trackPoint(x, y);
      trackPoint(x + w, y + h);
    },
    roundRect: (x: number, y: number, w: number, h: number) => {
      trackPoint(x, y);
      trackPoint(x + w, y + h);
    },
    clip: () => {
      if (pathBounds) {
        activeClip = intersectClip(pathBounds.x0, pathBounds.y0, pathBounds.x1, pathBounds.y1);
      }
    },
    fill: vi.fn(),
    stroke: vi.fn(),
    setLineDash: vi.fn(),
    getLineDash: () => [],
    fillText: vi.fn(),
    strokeText: vi.fn(),
    measureText: (text: string) => ({ width: text.length * 8 }),
    createLinearGradient: () => createGradientMock(),
    createRadialGradient: () => createGradientMock(),
    createPattern: () => null,
    clearRect: (x: number, y: number, w: number, h: number) => {
      const store = ensureStore(canvas);
      const x0 = Math.max(0, Math.floor(x));
      const y0 = Math.max(0, Math.floor(y));
      const x1 = Math.min(store.width, Math.ceil(x + w));
      const y1 = Math.min(store.height, Math.ceil(y + h));
      for (let py = y0; py < y1; py++) {
        for (let px = x0; px < x1; px++) {
          const idx = (py * store.width + px) * 4;
          store.data[idx] = 0;
          store.data[idx + 1] = 0;
          store.data[idx + 2] = 0;
          store.data[idx + 3] = 0;
        }
      }
    },
    fillRect: (x: number, y: number, w: number, h: number) => {
      const store = ensureStore(canvas);
      const [r, g, b, a] = parseColorToRgba(fillStyle);
      const bounds = intersectClip(
        Math.max(0, Math.floor(x)),
        Math.max(0, Math.floor(y)),
        Math.min(store.width, Math.ceil(x + w)),
        Math.min(store.height, Math.ceil(y + h))
      );
      const x0 = Math.max(0, Math.floor(bounds.x0));
      const y0 = Math.max(0, Math.floor(bounds.y0));
      const x1 = Math.min(store.width, Math.ceil(bounds.x1));
      const y1 = Math.min(store.height, Math.ceil(bounds.y1));
      const alpha = Math.round(a * globalAlpha);
      for (let py = y0; py < y1; py++) {
        for (let px = x0; px < x1; px++) {
          const idx = (py * store.width + px) * 4;
          store.data[idx] = r;
          store.data[idx + 1] = g;
          store.data[idx + 2] = b;
          store.data[idx + 3] = alpha;
        }
      }
    },
    strokeRect: vi.fn(),
    createImageData: (wOrData: number | ImageData, h?: number) => {
      if (typeof wOrData === 'number') {
        return new ImageData(Math.max(1, wOrData), Math.max(1, h ?? 1));
      }
      return new ImageData(new Uint8ClampedArray(wOrData.data), wOrData.width, wOrData.height);
    },
    getImageData: (sx: number, sy: number, sw: number, sh: number) => {
      const store = ensureStore(canvas);
      const w = Math.max(1, Math.floor(sw));
      const h = Math.max(1, Math.floor(sh));
      const out = new Uint8ClampedArray(w * h * 4);
      const startX = Math.floor(sx);
      const startY = Math.floor(sy);
      for (let py = 0; py < h; py++) {
        const srcY = startY + py;
        if (srcY < 0 || srcY >= store.height) continue;
        for (let px = 0; px < w; px++) {
          const srcX = startX + px;
          if (srcX < 0 || srcX >= store.width) continue;
          const srcIdx = (srcY * store.width + srcX) * 4;
          const dstIdx = (py * w + px) * 4;
          out[dstIdx] = store.data[srcIdx];
          out[dstIdx + 1] = store.data[srcIdx + 1];
          out[dstIdx + 2] = store.data[srcIdx + 2];
          out[dstIdx + 3] = store.data[srcIdx + 3];
        }
      }
      return new ImageData(out, w, h);
    },
    putImageData: (imageData: ImageData, dx: number, dy: number) => {
      const store = ensureStore(canvas);
      const startX = Math.floor(dx);
      const startY = Math.floor(dy);
      for (let py = 0; py < imageData.height; py++) {
        const dstY = startY + py;
        if (dstY < 0 || dstY >= store.height) continue;
        for (let px = 0; px < imageData.width; px++) {
          const dstX = startX + px;
          if (dstX < 0 || dstX >= store.width) continue;
          const srcIdx = (py * imageData.width + px) * 4;
          const dstIdx = (dstY * store.width + dstX) * 4;
          store.data[dstIdx] = imageData.data[srcIdx];
          store.data[dstIdx + 1] = imageData.data[srcIdx + 1];
          store.data[dstIdx + 2] = imageData.data[srcIdx + 2];
          store.data[dstIdx + 3] = imageData.data[srcIdx + 3];
        }
      }
    },
    drawImage: (source: CanvasImageSource, ...args: number[]) => {
      const store = ensureStore(canvas);
      let dx = 0;
      let dy = 0;
      let dw = store.width;
      let dh = store.height;
      if (args.length === 2) {
        [dx, dy] = args;
      } else if (args.length === 4) {
        [dx, dy, dw, dh] = args;
      } else if (args.length >= 8) {
        dx = args[4];
        dy = args[5];
        dw = args[6];
        dh = args[7];
      }

      const bounds = intersectClip(
        Math.max(0, Math.floor(dx)),
        Math.max(0, Math.floor(dy)),
        Math.min(store.width, Math.ceil(dx + dw)),
        Math.min(store.height, Math.ceil(dy + dh))
      );
      const x0 = Math.max(0, Math.floor(bounds.x0));
      const y0 = Math.max(0, Math.floor(bounds.y0));
      const x1 = Math.min(store.width, Math.ceil(bounds.x1));
      const y1 = Math.min(store.height, Math.ceil(bounds.y1));

      if (typeof HTMLCanvasElement !== 'undefined' && source instanceof HTMLCanvasElement) {
        const srcStore = ensureStore(source);
        for (let py = y0; py < y1; py++) {
          const srcY = Math.min(
            srcStore.height - 1,
            Math.max(0, Math.floor(((py - dy) / Math.max(1, dh)) * srcStore.height))
          );
          for (let px = x0; px < x1; px++) {
            const srcX = Math.min(
              srcStore.width - 1,
              Math.max(0, Math.floor(((px - dx) / Math.max(1, dw)) * srcStore.width))
            );
            const sIdx = (srcY * srcStore.width + srcX) * 4;
            const dIdx = (py * store.width + px) * 4;
            store.data[dIdx] = srcStore.data[sIdx];
            store.data[dIdx + 1] = srcStore.data[sIdx + 1];
            store.data[dIdx + 2] = srcStore.data[sIdx + 2];
            store.data[dIdx + 3] = Math.round(srcStore.data[sIdx + 3] * globalAlpha);
          }
        }
        return;
      }

      // Synthetic portrait-like pixel fill when drawing an HTMLImageElement in jsdom
      for (let py = y0; py < y1; py++) {
        const ny = (py - dy) / Math.max(1, dh);
        for (let px = x0; px < x1; px++) {
          const nx = (px - dx) / Math.max(1, dw);
          const distCenter = Math.hypot((nx - 0.5) / 0.24, (ny - 0.44) / 0.28);
          const isFace = distCenter <= 1.0;
          const idx = (py * store.width + px) * 4;
          if (isFace) {
            store.data[idx] = 216;
            store.data[idx + 1] = 166;
            store.data[idx + 2] = 136;
          } else {
            store.data[idx] = 44;
            store.data[idx + 1] = 56;
            store.data[idx + 2] = 82;
          }
          store.data[idx + 3] = Math.round(255 * globalAlpha);
        }
      }
    },
  };

  return ctx as unknown as CanvasRenderingContext2D;
}

if (typeof HTMLCanvasElement !== 'undefined') {
  HTMLCanvasElement.prototype.getContext = function (
    this: HTMLCanvasElement,
    contextId: string
  ): CanvasRenderingContext2D | null {
    if (contextId !== '2d') return null;
    return createMockContext2D(this);
  } as unknown as typeof HTMLCanvasElement.prototype.getContext;

  HTMLCanvasElement.prototype.toDataURL = function (
    this: HTMLCanvasElement,
    type = 'image/png'
  ): string {
    const store = ensureStore(this);
    const mime = type === 'image/jpeg' ? 'image/jpeg' : 'image/png';
    const checksum = `${store.width}x${store.height}:${store.data[0] ?? 0}-${store.data[1] ?? 0}-${store.data[2] ?? 0}`;
    return `data:${mime};base64,${btoa(checksum)}`;
  };

  HTMLCanvasElement.prototype.toBlob = function (
    this: HTMLCanvasElement,
    callback: BlobCallback,
    type = 'image/png'
  ): void {
    const blob = new Blob(['mock-canvas-image'], { type });
    queueMicrotask(() => callback(blob));
  };
}

if (typeof HTMLImageElement !== 'undefined') {
  const srcDescriptor = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
  Object.defineProperty(HTMLImageElement.prototype, 'src', {
    configurable: true,
    get() {
      return srcDescriptor?.get ? srcDescriptor.get.call(this) : '';
    },
    set(value: string) {
      if (srcDescriptor?.set) {
        srcDescriptor.set.call(this, value);
      }
      if (!value) return;
      Object.defineProperty(this, 'naturalWidth', { configurable: true, value: 480 });
      Object.defineProperty(this, 'naturalHeight', { configurable: true, value: 600 });
      Object.defineProperty(this, 'width', { configurable: true, value: 480 });
      Object.defineProperty(this, 'height', { configurable: true, value: 600 });
      Object.defineProperty(this, 'complete', { configurable: true, value: true });
      queueMicrotask(() => {
        if (typeof this.onload === 'function') {
          this.onload(new Event('load'));
        }
        this.dispatchEvent(new Event('load'));
      });
    },
  });
}

if (typeof URL !== 'undefined') {
  if (!URL.createObjectURL) {
    URL.createObjectURL = () => 'blob:local-face-studio-mock';
  }
  if (!URL.revokeObjectURL) {
    URL.revokeObjectURL = () => {};
  }
}

if (typeof window !== 'undefined' && !window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }) as unknown as MediaQueryList;
}
