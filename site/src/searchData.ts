import type { SearchEntry } from "./search-normalise";

type Fetch = (url: string) => Promise<{ ok: boolean; json(): Promise<unknown> }>;

let pending: Promise<SearchEntry[] | null> | null = null;

/**
 * The search index (search.json, about 2.7 MB) is fetched once, lazily: on
 * the first search focus or when a shared selection needs checking. Callers
 * share one request; a failed request is not cached, so a later call retries.
 * Resolves to null when the file is missing or unreadable.
 */
export function loadSearch(url: string, fetchFn: Fetch = fetch): Promise<SearchEntry[] | null> {
  if (pending) return pending;
  const p = (async () => {
    try {
      const res = await fetchFn(url);
      if (!res.ok) return null;
      const data = await res.json();
      return Array.isArray(data) ? (data as SearchEntry[]) : null;
    } catch {
      return null;
    }
  })();
  pending = p;
  void p.then((entries) => {
    if (entries === null && pending === p) pending = null;
  });
  return p;
}

/** Test hook: forget the cached request. */
export function resetSearchCache(): void {
  pending = null;
}

type SelStore = {
  get(): { selected: { level: string; id: string } | null };
  set(patch: { selected: null }): void;
};

const idSets = new WeakMap<SearchEntry[], Set<string>>();

/**
 * Drop a selected admin id (gemeente, wijk, buurt) that the search index does
 * not know, once the index is in. Hex ids are accepted on format alone. Runs
 * after first paint; a selection changed in the meantime is left alone.
 */
export async function dropUnknownSelection(store: SelStore, load: () => Promise<SearchEntry[] | null>): Promise<void> {
  const sel = store.get().selected;
  if (!sel || sel.level.startsWith("h")) return;
  const entries = await load();
  if (!entries) return;
  let ids = idSets.get(entries);
  if (!ids) idSets.set(entries, (ids = new Set(entries.map((e) => String(e.id)))));
  const cur = store.get().selected;
  if (cur && cur.id === sel.id && cur.level === sel.level && !ids.has(cur.id)) store.set({ selected: null });
}

/**
 * Whether a selection needs the search index for its name: only an admin
 * place that arrived without its feature (a shared URL). A map click carries
 * the feature, so it never triggers the 2.7 MB download.
 */
export function selectionNeedsIndex(sel: { level: string; id: string; props: unknown } | null): boolean {
  return !!sel && !sel.level.startsWith("h") && sel.props === null;
}
