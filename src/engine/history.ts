export interface HistoryState<T> {
  past: T[];
  present: T;
  future: T[];
  maxEntries: number;
}

export function createHistory<T>(initial: T, maxEntries = 40): HistoryState<T> {
  return {
    past: [],
    present: initial,
    future: [],
    maxEntries: Math.max(1, maxEntries),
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
  return {
    past: trimmedPast,
    present: next,
    future: [],
    maxEntries: state.maxEntries,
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
  };
}

export function resetHistory<T>(state: HistoryState<T>, next: T): HistoryState<T> {
  return {
    past: [],
    present: next,
    future: [],
    maxEntries: state.maxEntries,
  };
}
