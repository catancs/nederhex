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
