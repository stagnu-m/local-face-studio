export const MAX_BITMAP_SNAPSHOTS = 12;

export interface HistoryState<T> {
  past: T[];
  present: T;
  future: T[];
  maxEntries: number;
  maxBitmapSnapshots?: number;
}

interface BitmapSnapshotCarrier {
  objectRemoval?: {
    inpaintedLayerDataUrl?: string | null;
  };
}

function getBitmapSnapshotUrl(entry: unknown): string | null {
  if (!entry || typeof entry !== 'object') return null;
  const candidate = entry as BitmapSnapshotCarrier;
  const url = candidate.objectRemoval?.inpaintedLayerDataUrl;
  return typeof url === 'string' && url.length > 0 ? url : null;
}

function stripBitmapSnapshot<T>(entry: T): T {
  if (!entry || typeof entry !== 'object') return entry;
  const candidate = entry as BitmapSnapshotCarrier & Record<string, unknown>;
  if (!candidate.objectRemoval?.inpaintedLayerDataUrl) return entry;
  return {
    ...candidate,
    objectRemoval: {
      ...candidate.objectRemoval,
      inpaintedLayerDataUrl: null,
    },
  } as unknown as T;
}

/**
 * Counts distinct non-null bitmap snapshots (`objectRemoval.inpaintedLayerDataUrl`)
 * currently retained across past + present + future history entries.
 */
export function countDistinctBitmapSnapshots<T>(state: HistoryState<T>): number {
  const seen = new Set<string>();
  for (const item of [...state.past, state.present, ...state.future]) {
    const url = getBitmapSnapshotUrl(item);
    if (url) seen.add(url);
  }
  return seen.size;
}

function enforceBitmapSnapshotCap<T>(
  past: T[],
  present: T,
  cap: number
): T[] {
  const seen = new Set<string>();
  const presentUrl = getBitmapSnapshotUrl(present);
  if (presentUrl) {
    seen.add(presentUrl);
  }

  const result = new Array<T>(past.length);
  for (let i = past.length - 1; i >= 0; i--) {
    const item = past[i];
    const url = getBitmapSnapshotUrl(item);
    if (!url) {
      result[i] = item;
      continue;
    }
    if (seen.has(url) || seen.size < cap) {
      seen.add(url);
      result[i] = item;
    } else {
      result[i] = stripBitmapSnapshot(item);
    }
  }
  return result;
}

export function createHistory<T>(
  initial: T,
  maxEntries = 40,
  maxBitmapSnapshots = MAX_BITMAP_SNAPSHOTS
): HistoryState<T> {
  return {
    past: [],
    present: initial,
    future: [],
    maxEntries: Math.max(1, maxEntries),
    maxBitmapSnapshots: Math.max(1, maxBitmapSnapshots),
  };
}

export function canUndo<T>(state: HistoryState<T>): boolean {
  return state.past.length > 0;
}

export function canRedo<T>(state: HistoryState<T>): boolean {
  return state.future.length > 0;
}

export function pushHistory<T>(state: HistoryState<T>, next: T): HistoryState<T> {
  if (Object.is(state.present, next)) {
    return state;
  }
  const nextPast = [...state.past, state.present];
  const trimmedPast =
    nextPast.length > state.maxEntries
      ? nextPast.slice(nextPast.length - state.maxEntries)
      : nextPast;
  const bitmapCap = state.maxBitmapSnapshots ?? MAX_BITMAP_SNAPSHOTS;
  const cappedPast = enforceBitmapSnapshotCap(trimmedPast, next, bitmapCap);

  return {
    past: cappedPast,
    present: next,
    future: [],
    maxEntries: state.maxEntries,
    maxBitmapSnapshots: bitmapCap,
  };
}

export function undoHistory<T>(state: HistoryState<T>): HistoryState<T> {
  if (state.past.length === 0) {
    return state;
  }
  const previous = state.past[state.past.length - 1];
  const nextPast = state.past.slice(0, state.past.length - 1);
  return {
    past: nextPast,
    present: previous,
    future: [state.present, ...state.future],
    maxEntries: state.maxEntries,
    maxBitmapSnapshots: state.maxBitmapSnapshots,
  };
}

export function redoHistory<T>(state: HistoryState<T>): HistoryState<T> {
  if (state.future.length === 0) {
    return state;
  }
  const next = state.future[0];
  const nextFuture = state.future.slice(1);
  return {
    past: [...state.past, state.present],
    present: next,
    future: nextFuture,
    maxEntries: state.maxEntries,
    maxBitmapSnapshots: state.maxBitmapSnapshots,
  };
}

export function resetHistory<T>(state: HistoryState<T>, next: T): HistoryState<T> {
  return {
    past: [],
    present: next,
    future: [],
    maxEntries: state.maxEntries,
    maxBitmapSnapshots: state.maxBitmapSnapshots,
  };
}
