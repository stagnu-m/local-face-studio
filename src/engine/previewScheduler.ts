export interface PreviewScheduler<T> {
  schedule: (payload: T) => void;
  flush: () => void;
  cancel: () => void;
  isPending: () => boolean;
}

/**
 * Coalesces rapid preview updates (e.g., 120Hz pointer drags) so at most
 * one render runs per animation frame with the latest payload.
 */
export function createPreviewScheduler<T>(
  renderFn: (payload: T) => void
): PreviewScheduler<T> {
  let rafId: number | null = null;
  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  let hasPending = false;
  let latestPayload: T | undefined;

  const clearScheduled = (): void => {
    if (rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
      timeoutId = null;
    }
  };

  const execute = (): void => {
    rafId = null;
    timeoutId = null;
    if (!hasPending) return;
    const payload = latestPayload as T;
    hasPending = false;
    latestPayload = undefined;
    renderFn(payload);
  };

  return {
    schedule(payload: T): void {
      latestPayload = payload;
      hasPending = true;
      if (rafId !== null || timeoutId !== null) {
        return;
      }
      if (typeof requestAnimationFrame === 'function') {
        rafId = requestAnimationFrame(execute);
      } else {
        timeoutId = setTimeout(execute, 16);
      }
    },
    flush(): void {
      if (!hasPending) return;
      clearScheduled();
      execute();
    },
    cancel(): void {
      clearScheduled();
      hasPending = false;
      latestPayload = undefined;
    },
    isPending(): boolean {
      return hasPending;
    },
  };
}
