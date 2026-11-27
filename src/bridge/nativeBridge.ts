import type { FaceLandmarks } from '../types/studio';

export interface PickedImageResult {
  dataUrl: string;
  width: number;
  height: number;
  name?: string;
}

export interface SavePhotoResult {
  saved: boolean;
  platform: 'ios' | 'android' | 'web';
  message: string;
}

export interface NativePoint {
  x: number;
  y: number;
}

export interface NativeFaceLandmarksResult {
  boundingBox: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  leftEyeCenter?: NativePoint;
  rightEyeCenter?: NativePoint;
  noseTip?: NativePoint;
  mouthCenter?: NativePoint;
  leftMouthCorner?: NativePoint;
  rightMouthCorner?: NativePoint;
  jawContour?: NativePoint[];
  personMaskDataUrl?: string;
}

interface NativePendingCallback {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
}

interface WebkitMessageHandler {
  postMessage: (message: unknown) => void;
}

interface AndroidBridgeLike {
  pickPhoto?: (requestId: string) => void;
  captureCamera?: (requestId: string) => void;
  saveImage?: (requestId: string, dataUrl: string, filename: string) => void;
  detectFaceLandmarks?: (requestId: string, dataUrl: string) => void;
}

declare global {
  interface Window {
    webkit?: {
      messageHandlers?: {
        localFaceNative?: WebkitMessageHandler;
      };
    };
    LocalFaceNative?: AndroidBridgeLike;
    AndroidBridge?: AndroidBridgeLike;
    __localFaceNativeCallbacks?: Record<string, NativePendingCallback>;
    __localFaceResolve?: (requestId: string, payload: unknown) => void;
    __localFaceReject?: (requestId: string, errorMessage: string) => void;
  }
}

let requestCounter = 0;

function ensureGlobalCallbackBridge(): void {
  if (typeof window === 'undefined') return;
  if (!window.__localFaceNativeCallbacks) {
    window.__localFaceNativeCallbacks = {};
  }
  if (!window.__localFaceResolve) {
    window.__localFaceResolve = (requestId: string, payload: unknown) => {
      const pending = window.__localFaceNativeCallbacks?.[requestId];
      if (!pending) return;
      delete window.__localFaceNativeCallbacks?.[requestId];
      pending.resolve(payload);
    };
  }
  if (!window.__localFaceReject) {
    window.__localFaceReject = (requestId: string, errorMessage: string) => {
      const pending = window.__localFaceNativeCallbacks?.[requestId];
      if (!pending) return;
      delete window.__localFaceNativeCallbacks?.[requestId];
      pending.reject(new Error(errorMessage || 'Native bridge request failed'));
    };
  }
}

function createNativeRequest<T>(
  invoke: (requestId: string) => void,
  timeoutMs = 120000
): Promise<T> {
  ensureGlobalCallbackBridge();
  const requestId = `lfs_${Date.now()}_${++requestCounter}`;
  return new Promise<T>((resolve, reject) => {
    const callbacks = window.__localFaceNativeCallbacks!;
    const timer = setTimeout(() => {
      if (callbacks[requestId]) {
        delete callbacks[requestId];
        reject(new Error('Native bridge request timed out'));
      }
    }, timeoutMs);

    callbacks[requestId] = {
      resolve: (val: unknown) => {
        clearTimeout(timer);
        resolve(val as T);
      },
      reject: (err: Error) => {
        clearTimeout(timer);
        reject(err);
      },
    };

    try {
      invoke(requestId);
    } catch (err) {
      clearTimeout(timer);
      delete callbacks[requestId];
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

function getAndroidBridge(): AndroidBridgeLike | undefined {
  if (typeof window === 'undefined') return undefined;
  return window.LocalFaceNative ?? window.AndroidBridge;
}

export function getPlatform(): 'ios' | 'android' | 'web' {
  if (typeof window === 'undefined') return 'web';
  if (window.webkit?.messageHandlers?.localFaceNative) return 'ios';
  if (getAndroidBridge()) return 'android';
  return 'web';
}

function readImageDimensions(dataUrl: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      resolve({
        width: img.naturalWidth || img.width || 480,
        height: img.naturalHeight || img.height || 600,
      });
    };
    img.onerror = () => {
      resolve({ width: 480, height: 600 });
    };
    img.src = dataUrl;
  });
}

function pickViaFileInput(captureUser: boolean): Promise<PickedImageResult | null> {
  return new Promise((resolve) => {
    if (typeof document === 'undefined') {
      resolve(null);
      return;
    }
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    if (captureUser) {
      input.setAttribute('capture', 'user');
    }
    input.style.display = 'none';

    let settled = false;
    const cleanup = () => {
      if (input.parentNode) {
        input.parentNode.removeChild(input);
      }
    };

    input.addEventListener('change', () => {
      if (settled) return;
      settled = true;
      const file = input.files?.[0];
      if (!file) {
        cleanup();
        resolve(null);
        return;
      }
      const reader = new FileReader();
      reader.onload = async () => {
        const dataUrl = typeof reader.result === 'string' ? reader.result : '';
        if (!dataUrl) {
          cleanup();
          resolve(null);
          return;
        }
        const dims = await readImageDimensions(dataUrl);
        cleanup();
        resolve({
          dataUrl,
          width: dims.width,
          height: dims.height,
          name: file.name,
        });
      };
      reader.onerror = () => {
        cleanup();
        resolve(null);
      };
      reader.readAsDataURL(file);
    });

    input.addEventListener('cancel', () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(null);
    });

    document.body.appendChild(input);
    input.click();
  });
}

export async function pickFromLibrary(): Promise<PickedImageResult | null> {
  const platform = getPlatform();
  if (platform === 'ios') {
    const res = await createNativeRequest<PickedImageResult | null>((requestId) => {
      window.webkit!.messageHandlers!.localFaceNative!.postMessage({
        requestId,
        action: 'pickPhoto',
      });
    });
    if (!res || !res.dataUrl) return null;
    if (!res.width || !res.height) {
      const dims = await readImageDimensions(res.dataUrl);
      return { ...res, width: dims.width, height: dims.height };
    }
    return res;
  }

  if (platform === 'android') {
    const bridge = getAndroidBridge();
    if (bridge?.pickPhoto) {
      const res = await createNativeRequest<PickedImageResult | null>((requestId) => {
        bridge.pickPhoto!(requestId);
      });
      if (!res || !res.dataUrl) return null;
      return res;
    }
  }

  return pickViaFileInput(false);
}

export async function captureFromCamera(): Promise<PickedImageResult | null> {
  const platform = getPlatform();
  if (platform === 'ios') {
    const res = await createNativeRequest<PickedImageResult | null>((requestId) => {
      window.webkit!.messageHandlers!.localFaceNative!.postMessage({
        requestId,
        action: 'captureCamera',
      });
    });
    if (!res || !res.dataUrl) return null;
    if (!res.width || !res.height) {
      const dims = await readImageDimensions(res.dataUrl);
      return { ...res, width: dims.width, height: dims.height };
    }
    return res;
  }

  if (platform === 'android') {
    const bridge = getAndroidBridge();
    if (bridge?.captureCamera) {
      const res = await createNativeRequest<PickedImageResult | null>((requestId) => {
        bridge.captureCamera!(requestId);
      });
      if (!res || !res.dataUrl) return null;
      return res;
    }
  }

  return pickViaFileInput(true);
}

export async function saveToPhotoLibrary(
  dataUrl: string,
  filename = `local-face-studio-${Date.now()}.png`
): Promise<SavePhotoResult> {
  const platform = getPlatform();
  if (platform === 'ios') {
    return createNativeRequest<SavePhotoResult>((requestId) => {
      window.webkit!.messageHandlers!.localFaceNative!.postMessage({
        requestId,
        action: 'saveImage',
        dataUrl,
        filename,
      });
    });
  }

  if (platform === 'android') {
    const bridge = getAndroidBridge();
    if (bridge?.saveImage) {
      return createNativeRequest<SavePhotoResult>((requestId) => {
        bridge.saveImage!(requestId, dataUrl, filename);
      });
    }
  }

  if (typeof document !== 'undefined') {
    const anchor = document.createElement('a');
    anchor.href = dataUrl;
    anchor.download = filename;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  }
  return {
    saved: true,
    platform: 'web',
    message: `Saved ${filename} locally`,
  };
}

export async function detectFaceLandmarksNative(
  dataUrl: string
): Promise<NativeFaceLandmarksResult | null> {
  const platform = getPlatform();
  if (platform === 'ios') {
    try {
      return await createNativeRequest<NativeFaceLandmarksResult | null>(
        (requestId) => {
          window.webkit!.messageHandlers!.localFaceNative!.postMessage({
            requestId,
            action: 'detectFaceLandmarks',
            dataUrl,
          });
        },
        15000
      );
    } catch {
      return null;
    }
  }

  if (platform === 'android') {
    const bridge = getAndroidBridge();
    if (bridge?.detectFaceLandmarks) {
      try {
        return await createNativeRequest<NativeFaceLandmarksResult | null>(
          (requestId) => {
            bridge.detectFaceLandmarks!(requestId, dataUrl);
          },
          15000
        );
      } catch {
        return null;
      }
    }
  }

  return null;
}

export async function pickPhoto(): Promise<string | null> {
  const res = await pickFromLibrary();
  return res?.dataUrl ?? null;
}

export async function capturePhoto(): Promise<string | null> {
  const res = await captureFromCamera();
  return res?.dataUrl ?? null;
}

export async function saveImage(dataUrl: string, filename?: string): Promise<boolean> {
  const res = await saveToPhotoLibrary(dataUrl, filename);
  return res.saved;
}

export async function detectFaceLandmarks(dataUrl: string): Promise<FaceLandmarks | null> {
  const native = await detectFaceLandmarksNative(dataUrl);
  if (!native) return null;
  const b = native.boundingBox;
  const leftEye = native.leftEyeCenter ?? { x: b.x + b.width * 0.34, y: b.y + b.height * 0.38 };
  const rightEye = native.rightEyeCenter ?? { x: b.x + b.width * 0.66, y: b.y + b.height * 0.38 };
  const nose = native.noseTip ?? { x: b.x + b.width * 0.5, y: b.y + b.height * 0.54 };
  const mouth = native.mouthCenter ?? { x: b.x + b.width * 0.5, y: b.y + b.height * 0.74 };
  const leftMouthCorner = native.leftMouthCorner ?? { x: mouth.x - b.width * 0.14, y: mouth.y };
  const rightMouthCorner = native.rightMouthCorner ?? { x: mouth.x + b.width * 0.14, y: mouth.y };
  return {
    source: 'vision',
    confidence: 0.96,
    bounds: b,
    leftEye,
    rightEye,
    nose,
    mouth,
    leftMouthCorner,
    rightMouthCorner,
    leftCheek: { x: b.x + b.width * 0.27, y: b.y + b.height * 0.58 },
    rightCheek: { x: b.x + b.width * 0.73, y: b.y + b.height * 0.58 },
    jawContour: native.jawContour ?? [],
    personMaskDataUrl: native.personMaskDataUrl,
  };
}

export const nativeBridge = {
  getPlatform,
  pickFromLibrary,
  captureFromCamera,
  saveToPhotoLibrary,
  detectFaceLandmarksNative,
  pickPhoto,
  capturePhoto,
  saveImage,
  detectFaceLandmarks,
};
