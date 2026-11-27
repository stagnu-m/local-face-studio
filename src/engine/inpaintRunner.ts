import { createCompatibleImageData } from './adjustments';
import { inpaintImageData } from './inpaint';
import type { InpaintWorkerResponse } from './inpaint.worker';
import InpaintWorker from './inpaint.worker?worker&inline';

export interface InpaintPassOptions {
  passIndex?: number;
  seed?: number;
  onProgress?: (progress: number) => void;
}

export interface InpaintPassResult {
  cancelled: boolean;
  imageData: ImageData | null;
  passIndex: number;
  elapsedMs: number;
}

export interface InpaintTaskHandle {
  promise: Promise<InpaintPassResult>;
  cancel: () => void;
}

let nextJobId = 1;

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function runFallbackAsync(
  source: ImageData,
  mask: Uint8Array,
  passIndex: number,
  seed: number,
  onProgress?: (progress: number) => void
): InpaintTaskHandle {
  let cancelled = false;
  let settled = false;
  let timerId: ReturnType<typeof setTimeout> | null = null;
  let resolvePromise: ((value: InpaintPassResult) => void) | null = null;
  const started = nowMs();

  const promise = new Promise<InpaintPassResult>((resolve) => {
    resolvePromise = resolve;
    onProgress?.(0.05);

    timerId = setTimeout(() => {
      timerId = null;
      if (cancelled) {
        if (!settled) {
          settled = true;
          resolve({
            cancelled: true,
            imageData: null,
            passIndex,
            elapsedMs: nowMs() - started,
          });
        }
        return;
      }

      const result = inpaintImageData(source, mask, {
        seed,
        isCancelled: () => cancelled,
        onProgress: (p) => {
          if (!cancelled) {
            onProgress?.(p);
          }
        },
      });

      if (!settled) {
        settled = true;
        resolve({
          cancelled,
          imageData: cancelled ? null : result,
          passIndex,
          elapsedMs: nowMs() - started,
        });
      }
    }, 0);
  });

  return {
    promise,
    cancel: () => {
      cancelled = true;
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
      if (!settled && resolvePromise) {
        settled = true;
        resolvePromise({
          cancelled: true,
          imageData: null,
          passIndex,
          elapsedMs: nowMs() - started,
        });
      }
    },
  };
}

/**
 * Runs an offline multi-scale inpainting pass off the main thread via Vite's
 * inline Web Worker when available, falling back cleanly to chunked async
 * execution in environments without `Worker` (e.g., Vitest jsdom).
 */
export function runInpaintPass(
  source: ImageData,
  mask: Uint8Array,
  options?: InpaintPassOptions
): InpaintTaskHandle {
  const passIndex = Math.max(1, Math.round(options?.passIndex ?? 1));
  const seed = options?.seed ?? 1337 + (passIndex - 1) * 7919;

  if (typeof Worker === 'undefined') {
    return runFallbackAsync(source, mask, passIndex, seed, options?.onProgress);
  }

  const jobId = nextJobId++;
  const started = nowMs();
  let worker: Worker | null = null;
  let cancelled = false;
  let settled = false;
  let resolvePromise: ((value: InpaintPassResult) => void) | null = null;

  const finish = (res: InpaintPassResult) => {
    if (settled) return;
    settled = true;
    if (worker) {
      worker.terminate();
      worker = null;
    }
    resolvePromise?.(res);
  };

  const promise = new Promise<InpaintPassResult>((resolve) => {
    resolvePromise = resolve;

    try {
      worker = new InpaintWorker();
    } catch {
      const fallback = runFallbackAsync(source, mask, passIndex, seed, options?.onProgress);
      fallback.promise.then(resolve);
      return;
    }

    worker.onmessage = (event: MessageEvent<InpaintWorkerResponse>) => {
      const msg = event.data;
      if (msg.id !== jobId) return;

      if (msg.type === 'progress') {
        if (!cancelled) {
          options?.onProgress?.(msg.progress);
        }
        return;
      }

      if (msg.type === 'cancelled' || msg.type === 'error') {
        finish({
          cancelled: true,
          imageData: null,
          passIndex,
          elapsedMs: nowMs() - started,
        });
        return;
      }

      if (msg.type === 'done') {
        const result = createCompatibleImageData(
          new Uint8ClampedArray(msg.resultBuffer),
          msg.width,
          msg.height
        );
        options?.onProgress?.(1);
        finish({
          cancelled: false,
          imageData: result,
          passIndex,
          elapsedMs: nowMs() - started,
        });
      }
    };

    worker.onerror = () => {
      if (worker) {
        worker.terminate();
        worker = null;
      }
      if (cancelled) {
        finish({
          cancelled: true,
          imageData: null,
          passIndex,
          elapsedMs: nowMs() - started,
        });
        return;
      }
      const fallback = runFallbackAsync(source, mask, passIndex, seed, options?.onProgress);
      fallback.promise.then(finish);
    };

    const imageCopy = new Uint8ClampedArray(source.data);
    const maskCopy = new Uint8Array(mask);
    options?.onProgress?.(0.02);

    worker.postMessage(
      {
        type: 'run',
        id: jobId,
        width: source.width,
        height: source.height,
        imageBuffer: imageCopy.buffer,
        maskBuffer: maskCopy.buffer,
        seed,
      },
      [imageCopy.buffer, maskCopy.buffer]
    );
  });

  return {
    promise,
    cancel: () => {
      cancelled = true;
      if (worker) {
        try {
          worker.postMessage({ type: 'cancel', id: jobId });
        } catch {
          // Ignore postMessage failure before terminate
        }
        worker.terminate();
        worker = null;
      }
      finish({
        cancelled: true,
        imageData: null,
        passIndex,
        elapsedMs: nowMs() - started,
      });
    },
  };
}
