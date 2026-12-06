/**
 * What the search box knows while search.json is not in: the query Enter was
 * pressed for (picked once the index arrives) and whether the last load failed.
 */
export type LoadState = { pending: string | null; failed: boolean };

export const initialLoad: LoadState = { pending: null, failed: false };

/** Line shown in place of results while there is no index: "loading", "failed" or none. */
export function waitingLine(s: LoadState, q: string): "loading" | "failed" | null {
  if (!q.trim()) return null;
  if (s.pending !== null && s.pending === q) return "loading";
  return s.failed ? "failed" : null;
}

/** Enter with text and no index: remember the query and (re)load the index. */
export function enter(_s: LoadState, q: string): { state: LoadState; retry: boolean } {
  return { state: { pending: q, failed: false }, retry: true };
}

/** The user typed: an Enter pressed earlier no longer applies. */
export function typed(s: LoadState): LoadState {
  return { ...s, pending: null };
}

/** The index failed to load: nothing is pending any more. */
export function failed(_s: LoadState): LoadState {
  return { pending: null, failed: true };
}

/** The index arrived: pick the top hit when Enter was pressed for the query still in the box. */
export function loaded(s: LoadState, q: string): { state: LoadState; pick: boolean } {
  return { state: initialLoad, pick: s.pending !== null && s.pending === q };
}
