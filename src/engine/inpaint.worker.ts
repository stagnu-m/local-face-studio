import { createCompatibleImageData } from './adjustments';
import { inpaintImageData } from './inpaint';

export interface InpaintWorkerRunMessage {
  type: 'run';
  id: number;
  width: number;
  height: number;
  imageBuffer: ArrayBuffer;
  maskBuffer: ArrayBuffer;
  seed?: number;
}

export interface InpaintWorkerCancelMessage {
  type: 'cancel';
  id: number;
}

export type InpaintWorkerRequest = InpaintWorkerRunMessage | InpaintWorkerCancelMessage;

export interface InpaintWorkerProgressResponse {
  type: 'progress';
  id: number;
  progress: number;
}

export interface InpaintWorkerDoneResponse {
  type: 'done';
  id: number;
  width: number;
  height: number;
  resultBuffer: ArrayBuffer;
}

export interface InpaintWorkerCancelledResponse {
  type: 'cancelled';
  id: number;
}

export interface InpaintWorkerErrorResponse {
  type: 'error';
  id: number;
  message: string;
}

export type InpaintWorkerResponse =
  | InpaintWorkerProgressResponse
  | InpaintWorkerDoneResponse
  | InpaintWorkerCancelledResponse
  | InpaintWorkerErrorResponse;

const cancelledIds = new Set<number>();

interface WorkerScopeLike {
  onmessage: ((event: MessageEvent<InpaintWorkerRequest>) => void) | null;
  postMessage: (message: InpaintWorkerResponse, transfer?: Transferable[]) => void;
}

const workerScope = self as unknown as WorkerScopeLike;

workerScope.onmessage = (event: MessageEvent<InpaintWorkerRequest>) => {
  const msg = event.data;
  if (msg.type === 'cancel') {
    cancelledIds.add(msg.id);
    return;
  }

  if (msg.type !== 'run') return;

  const { id, width, height, imageBuffer, maskBuffer, seed } = msg;
  try {
    const sourceData = new Uint8ClampedArray(imageBuffer);
    const mask = new Uint8Array(maskBuffer);
    const source = createCompatibleImageData(sourceData, width, height);

    let lastSentProgress = -1;
    const result = inpaintImageData(source, mask, {
      seed,
      isCancelled: () => cancelledIds.has(id),
      onProgress: (p) => {
        if (p - lastSentProgress >= 0.02 || p >= 1) {
          lastSentProgress = p;
          workerScope.postMessage({ type: 'progress', id, progress: p });
        }
      },
    });

    if (cancelledIds.has(id)) {
      cancelledIds.delete(id);
      workerScope.postMessage({ type: 'cancelled', id });
      return;
    }

    const outCopy = new Uint8ClampedArray(result.data);
    workerScope.postMessage(
      {
        type: 'done',
        id,
        width: result.width,
        height: result.height,
        resultBuffer: outCopy.buffer,
      },
      [outCopy.buffer]
    );
  } catch (err) {
    cancelledIds.delete(id);
    workerScope.postMessage({
      type: 'error',
      id,
      message: err instanceof Error ? err.message : 'Inpaint worker failed',
    });
  }
};
