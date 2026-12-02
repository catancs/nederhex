/**
 * Admin area tiles (static geometry-only `tiles/{z}/{x}/{y}.pbf` in the data
 * version dir). Tiles over sea or outside a level's zooms were never written,
 * so with the version's files.txt in hand only listed tiles are requested
 * (no 404s in the console). files.txt is a convenience, not a dependency:
 * while it is unavailable (one shared request, retried with backoff on later
 * tiles, given up after `maxTries`; a request that has not answered after
 * `timeoutMs` counts as failed) tiles are fetched directly and a 404 counts
 * as an empty tile, so areas never go blank.
 */
export interface AdminTilesOptions {
  fetch?: typeof fetch;
  /** URL of a path in the data version dir. */
  url(path: string): string;
  /** Tile path template, e.g. `tiles/{z}/{x}/{y}.pbf`. */
  template: string;
  now?: () => number;
  backoffMs?: number;
  maxTries?: number;
  /** files.txt that has not answered (body included) after this many ms is aborted and counts as failed. Default 10000. */
  timeoutMs?: number;
}

export function createAdminTiles(opts: AdminTilesOptions) {
  const doFetch = opts.fetch ?? ((i: RequestInfo | URL, init?: RequestInit) => fetch(i, init));
  const now = opts.now ?? (() => Date.now());
  const backoff = opts.backoffMs ?? 2000;
  const maxTries = opts.maxTries ?? 3;
  const timeoutMs = opts.timeoutMs ?? 10000;
  let list: Promise<Set<string> | null> | null = null;
  let tries = 0;
  let retryAt = 0;

  /** The tile list, or null while it is unavailable (failed, waiting for the backoff, or given up). */
  function tileList(): Promise<Set<string> | null> {
    if (list) return list;
    if (tries >= maxTries || now() < retryAt) return Promise.resolve(null);
    tries++;
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    const p: Promise<Set<string> | null> = doFetch(opts.url("files.txt"), { signal: ac.signal })
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`files.txt: HTTP ${r.status}`))))
      .then((text) => new Set(text.split("\n").filter((l) => l.startsWith("tiles/"))))
      .finally(() => clearTimeout(timer))
      .catch(() => {
        // forget the failure: a later tile retries after the backoff (doubling per try)
        if (list === p) list = null;
        retryAt = now() + backoff * 2 ** (tries - 1);
        return null;
      });
    list = p;
    return p;
  }

  async function load(z: number, x: number, y: number, signal?: AbortSignal): Promise<ArrayBuffer> {
    const path = opts.template.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y));
    const listed = await tileList();
    if (listed && !listed.has(path)) return new ArrayBuffer(0);
    const res = await doFetch(opts.url(path), { signal });
    if (res.status === 404) return new ArrayBuffer(0); // never written: an empty tile
    if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
    return res.arrayBuffer();
  }

  return { load };
}
