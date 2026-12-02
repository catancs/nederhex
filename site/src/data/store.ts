import { sparseApplies } from "../layers";
import type { Layer } from "../types";
import { decodeBitset, decodeIds, decodeValues, type ValueType } from "./decode";
import { assembleCollection, buildHexCollection, type HexCollection, HEX_KM2 } from "./hexgeom";
import { hexTile, prepareHexLevel, type HexLevelGeom } from "./hextiles";

/**
 * Client for the export v2 split data (plan Task 1 format): `data/current.json`
 * points at an immutable hash dir whose `index.json` lists, per level, the id
 * list, the sparse bitset and one value file per layer. Every path in the
 * index is resolved against that hash dir, never the site root, so a new
 * deploy never mixes files of two versions.
 *
 * Every file is fetched at most once (in-flight requests are shared, results
 * cached; a failed request is forgotten so the next call retries). Hex
 * polygons are built in a module worker when `Worker` exists, else on the
 * main thread (tests, or a worker that fails).
 */

export interface LayerFile {
  file: string;
  offset: number;
  step: number;
  /** Element type of the file; absent = "u16". */
  type?: ValueType;
}
export interface LevelIndex {
  count: number;
  ids: string;
  sparse: string | null;
  layers: Record<string, LayerFile>;
}
export interface Index {
  version: string;
  levels: Record<string, LevelIndex>;
  names: string;
  tiles: { url: string; minzoom: number; maxzoom: number; layers: Record<string, [number, number]> };
  /** Per-layer statistics, a template with `{layer}` (export v2 follow-up); stats.json holds all layers. */
  stats?: string;
}
/**
 * names.json, kept loose: the exporter may choose a more compact shape (documented in index.json).
 * Admin rows [name, gm_index, wk_index, bu_index] with the own-level slot null; hex rows [gm_index, wk_index, bu_index].
 */
export type Names = Record<string, (string | number | null)[][]>;
/** Hex levels: Int16 (q, r) pairs; admin levels: CBS codes. Index = position. */
export type LevelIds = Int16Array | string[];

/** Feature state for MapLibre: k 0 = value, 1 = no data (hatched), 2 = sparse. */
export interface FeatureStateValue {
  v: number | null;
  k: 0 | 1 | 2;
}

/**
 * Kind of a feature from its decoded value (NaN or null = no value) and its
 * sparse flag. Pass `sparse` true only where `sparseApplies(layer, level)`;
 * a real value always wins over the flag (as `sparseFilter` on the map).
 */
export function stateFor(value: number | null | undefined, sparse: boolean): FeatureStateValue {
  if (value !== null && value !== undefined && !Number.isNaN(value)) return { v: value, k: 0 };
  return { v: null, k: sparse ? 2 : 1 };
}

/**
 * Applies only the latest request's result. Each `run` supersedes the
 * previous ones: a result (or failure) that lands after a newer `run` started
 * is dropped. Use one guard per thing being coloured (e.g. per level source).
 * Resolves true when applied, false when stale; rethrows a current failure.
 */
export class LatestOnly {
  private gen = 0;
  async run<T>(p: Promise<T>, apply: (v: T) => void): Promise<boolean> {
    const g = ++this.gen;
    let v: T;
    try {
      v = await p;
    } catch (err) {
      if (g !== this.gen) return false;
      throw err;
    }
    if (g !== this.gen) return false;
    apply(v);
    return true;
  }
  /** Drop whatever is in flight. */
  cancel(): void {
    this.gen++;
  }
}

/** The part of a Worker the store uses (injectable for tests). */
export interface WorkerLike {
  onmessage: ((e: MessageEvent) => void) | null;
  onerror: ((e: unknown) => void) | null;
  postMessage(msg: unknown, transfer?: Transferable[]): void;
  terminate(): void;
}

export interface PrefetchOptions {
  /** Hex levels whose polygons are prepared for tiling (default: every hex level in `levels`). */
  geometry?: string[];
  /** Levels that also get the layers after the first (default: every level in `levels`). */
  others?: string[];
}

export interface StoreOptions {
  fetch?: typeof fetch;
  /** Worker factory; null forces the main-thread build. Default: the hexgeom module worker when `Worker` exists. */
  createWorker?: (() => WorkerLike) | null;
  /** Schedules a callback at idle time, returns a cancel function. Default: requestIdleCallback, else setTimeout. */
  idle?: (cb: () => void) => () => void;
}

export interface Store {
  init(): Promise<Index>;
  /** URL of a path inside the hash dir (after init), e.g. the tile template. */
  url(path: string): string;
  ids(level: string): Promise<LevelIds>;
  values(level: string, layer: string): Promise<Float64Array>;
  /** Per-feature 0/1 sparse flags, or null for levels without a bitset. */
  sparse(level: string): Promise<Uint8Array | null>;
  names(): Promise<Names>;
  hexCollection(level: string): Promise<HexCollection>;
  /**
   * Fetches (and for hex levels builds polygons of) levels and layers at idle
   * time, one file at a time. Replaces the previous prefetch's queue; returns
   * a cancel function. Never aborts a request a foreground caller shares.
   */
  prefetch(levels: string[], layers: string[], opts?: PrefetchOptions): () => void;
  /** Gets a hex level ready for tiling (ids loaded, hexes projected in the worker). */
  prepareHex(level: string): Promise<void>;
  /** Mapbox Vector Tile bytes of a hex level's tile z/x/y (empty when no hex touches it). */
  hexTile(level: string, z: number, x: number, y: number): Promise<ArrayBuffer>;
  /** Step of a layer's value file at a level (quantisation), or 0 when unknown. */
  step(level: string, layer: string): number;
  /** Id of feature i (hex `{level}_{q}_{r}`, CBS code for areas) once `ids(level)` is loaded. */
  idAt(level: string, index: number): string | undefined;
  /** Called after each value file loads (also by prefetch); returns an unsubscribe function. */
  onValues(fn: (level: string, layer: string) => void): () => void;
  /** Index of a feature id in its level (needs `ids(level)` loaded), or -1. */
  indexOf(level: string, id: string): number;
  /** Loaded value: number, null for no value, undefined when the file is not loaded. */
  valueAt(level: string, layer: string, index: number): number | null | undefined;
  /** Sparse flag of a hex (bitset loaded), false for levels without one, undefined until loaded. */
  sparseAt(level: string, index: number): boolean | undefined;
  /** Feature state with the sparse rule of `layer` at `level`; undefined until values (and the bitset where needed) are loaded. */
  stateAt(level: string, layer: Layer, index: number): FeatureStateValue | undefined;
  /** How hex polygons are built: "worker" or "main" (after a fallback, or without Worker). */
  geometryMode(): "worker" | "main";
}

const defaultIdle = (cb: () => void): (() => void) => {
  const g = globalThis as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (h: number) => void };
  if (g.requestIdleCallback && g.cancelIdleCallback) {
    const h = g.requestIdleCallback(cb, { timeout: 2000 });
    return () => g.cancelIdleCallback!(h);
  }
  const t = setTimeout(cb, 50);
  return () => clearTimeout(t);
};

const defaultWorker = (): (() => WorkerLike) | null =>
  typeof Worker === "undefined"
    ? null
    : () => new Worker(new URL("./hexgeom.worker.ts", import.meta.url), { type: "module" }) as unknown as WorkerLike;

const hexKey = (q: number, r: number) => (q + 32768) * 65536 + (r + 32768);

export function createStore(baseUrl: string, opts: StoreOptions = {}): Store {
  const doFetch = opts.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  const idle = opts.idle ?? defaultIdle;
  const root = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;

  const inflight = new Map<string, Promise<unknown>>();
  const memo = <T>(key: string, fn: () => Promise<T>): Promise<T> => {
    const hit = inflight.get(key);
    if (hit) return hit as Promise<T>;
    const p = fn();
    inflight.set(key, p);
    p.catch(() => {
      if (inflight.get(key) === p) inflight.delete(key);
    });
    return p;
  };

  let hashBase: string | null = null;
  let index: Index | null = null;
  const loadedIds = new Map<string, LevelIds>();
  const lookups = new Map<string, Map<string | number, number>>();
  const loadedValues = new Map<string, Float64Array>();
  const valueListeners = new Set<(level: string, layer: string) => void>();
  const loadedSparse = new Map<string, Uint8Array | null>();

  const get = async (url: string): Promise<Response> => {
    const res = await doFetch(url);
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    return res;
  };

  const init = (): Promise<Index> =>
    memo("init", async () => {
      const current = (await (await get(`${root}data/current.json`)).json()) as { version: string; base: string };
      const base = `${root}${current.base.replace(/^\//, "")}`;
      const idx = (await (await get(`${base}index.json`)).json()) as Index;
      hashBase = base.endsWith("/") ? base : `${base}/`;
      index = idx;
      return idx;
    });

  const url = (path: string): string => {
    if (hashBase === null) throw new Error("store: init() first");
    return `${hashBase}${path}`;
  };

  const level$ = async (level: string): Promise<LevelIndex> => {
    const idx = await init();
    const l = idx.levels[level];
    if (!l) throw new Error(`store: no level ${level}`);
    return l;
  };

  const ids = (level: string): Promise<LevelIds> =>
    memo(`ids:${level}`, async () => {
      const l = await level$(level);
      const res = await get(url(l.ids));
      const out: LevelIds = l.ids.endsWith(".json")
        ? ((await res.json()) as string[])
        : decodeIds(await res.arrayBuffer());
      loadedIds.set(level, out);
      return out;
    });

  const values = (level: string, layer: string): Promise<Float64Array> =>
    memo(`values:${level}:${layer}`, async () => {
      const l = await level$(level);
      const f = l.layers[layer];
      if (!f) throw new Error(`store: no layer ${layer} at ${level}`);
      const out = decodeValues(await (await get(url(f.file))).arrayBuffer(), f.offset, f.step, f.type ?? "u16");
      loadedValues.set(`${level}:${layer}`, out);
      for (const fn of valueListeners) fn(level, layer);
      return out;
    });

  const sparse = (level: string): Promise<Uint8Array | null> =>
    memo(`sparse:${level}`, async () => {
      const l = await level$(level);
      const out = l.sparse ? decodeBitset(await (await get(url(l.sparse))).arrayBuffer(), l.count) : null;
      loadedSparse.set(level, out);
      return out;
    });

  const names = (): Promise<Names> =>
    memo("names", async () => {
      const idx = await init();
      return (await (await get(url(idx.names))).json()) as Names;
    });

  // geometry: one lazily created worker for all levels, main-thread fallback
  let factory: (() => WorkerLike) | null | undefined = opts.createWorker;
  let worker: WorkerLike | null = null;
  let mode: "worker" | "main" = "main";
  let seq = 0;
  /** In-flight worker requests: `done` takes the reply, `fallback` answers on the main thread. */
  const pending = new Map<number, { done: (data: Record<string, unknown>) => void; fallback: () => void }>();
  const mainGeoms = new Map<string, HexLevelGeom>();
  const mainGeom = async (level: string): Promise<HexLevelGeom> => {
    let g = mainGeoms.get(level);
    if (!g) mainGeoms.set(level, (g = prepareHexLevel(level, (await ids(level)) as Int16Array)));
    return g;
  };

  const dropWorker = () => {
    const w = worker;
    worker = null;
    factory = null;
    mode = "main";
    try {
      w?.terminate();
    } catch {
      // already gone
    }
    for (const [id, p] of pending) {
      pending.delete(id);
      p.fallback();
    }
  };

  const ensureWorker = (): WorkerLike | null => {
    if (worker) return worker;
    if (factory === undefined) factory = defaultWorker();
    if (!factory) return null;
    try {
      worker = factory();
    } catch {
      factory = null;
      return null;
    }
    worker.onmessage = (e: MessageEvent) => {
      const data = e.data as Record<string, unknown> & { id: number; error?: string };
      const p = pending.get(data.id);
      if (!p) return;
      pending.delete(data.id);
      if (data.error) p.fallback();
      else p.done(data);
    };
    worker.onerror = () => dropWorker();
    return worker;
  };

  /** Sends a request to the worker, or answers on the main thread without one (or when it fails). */
  const ask = <T>(msg: Record<string, unknown>, transfer: Transferable[], done: (d: Record<string, unknown>) => T, fallback: () => T | Promise<T>): Promise<T> => {
    const w = ensureWorker();
    if (!w) {
      mode = "main";
      return Promise.resolve(fallback());
    }
    mode = "worker";
    return new Promise<T>((resolve, reject) => {
      const id = ++seq;
      const viaMain = () => {
        Promise.resolve()
          .then(fallback)
          .then(resolve, reject);
      };
      pending.set(id, { done: (d) => resolve(done(d)), fallback: viaMain });
      try {
        w.postMessage({ ...msg, id }, transfer);
      } catch {
        dropWorker();
      }
    });
  };

  const hexCollection = (level: string): Promise<HexCollection> =>
    memo(`hex:${level}`, async () => {
      if (HEX_KM2[level] === undefined) throw new Error(`store: ${level} is not a hex level`);
      const qr = (await ids(level)) as Int16Array;
      const copy = qr.slice();
      return ask(
        { level, ids: copy },
        [],
        (d) => assembleCollection(d.coords as Float64Array),
        () => buildHexCollection(level, qr),
      );
    });

  /** Hexes of a level ready for tiling (in the worker, or on the main thread). */
  const prepareHex = (level: string): Promise<void> =>
    memo(`prep:${level}`, async () => {
      if (HEX_KM2[level] === undefined) throw new Error(`store: ${level} is not a hex level`);
      const qr = (await ids(level)) as Int16Array;
      await ask(
        { type: "prepare", level, ids: qr.slice() },
        [],
        () => undefined,
        async () => {
          await mainGeom(level);
        },
      );
    });

  const hexTileBytes = async (level: string, z: number, x: number, y: number): Promise<ArrayBuffer> => {
    await prepareHex(level);
    const onMain = async () => hexTile(await mainGeom(level), level, z, x, y).buffer as ArrayBuffer;
    if (mode === "main" || !worker) return onMain();
    return ask({ type: "tile", level, z, x, y }, [], (d) => d.tile as ArrayBuffer, onMain);
  };

  // prefetch: one sequential idle-time queue, replaced by each call
  let cancelCurrent: (() => void) | null = null;
  const prefetch = (levels: string[], layers: string[], popts: PrefetchOptions = {}): (() => void) => {
    cancelCurrent?.();
    let cancelled = false;
    let cancelIdle: (() => void) | null = null;
    const cancel = () => {
      cancelled = true;
      cancelIdle?.();
      cancelIdle = null;
      if (cancelCurrent === cancel) cancelCurrent = null;
    };
    cancelCurrent = cancel;

    const plan = (idx: Index): (() => Promise<unknown>)[] => {
      const tasks: (() => Promise<unknown>)[] = [];
      const present = levels.filter((l) => idx.levels[l]);
      const [first, ...rest] = layers;
      for (const l of present) {
        // admin id lists are only needed to resolve a selection, loaded then
        if (HEX_KM2[l] !== undefined) tasks.push(() => ids(l));
        if (idx.levels[l].sparse) tasks.push(() => sparse(l));
        if (first !== undefined && idx.levels[l].layers[first]) tasks.push(() => values(l, first));
        const geometry = popts.geometry ?? levels;
        if (HEX_KM2[l] !== undefined && geometry.includes(l)) tasks.push(() => prepareHex(l));
      }
      const others = present.filter((l) => (popts.others ?? levels).includes(l));
      for (const layer of rest)
        for (const l of others) if (idx.levels[l].layers[layer]) tasks.push(() => values(l, layer));
      return tasks;
    };

    const step = (tasks: (() => Promise<unknown>)[]) => {
      if (cancelled || tasks.length === 0) return;
      cancelIdle = idle(() => {
        cancelIdle = null;
        if (cancelled) return;
        const task = tasks.shift()!;
        task()
          .catch(() => undefined)
          .then(() => step(tasks));
      });
    };

    init()
      .then((idx) => step(plan(idx)))
      .catch(() => undefined);
    return cancel;
  };

  const lookupFor = (level: string): Map<string | number, number> | null => {
    const cached = lookups.get(level);
    if (cached) return cached;
    const list = loadedIds.get(level);
    if (!list) return null;
    const m = new Map<string | number, number>();
    if (Array.isArray(list)) list.forEach((code, i) => m.set(code, i));
    else for (let i = 0; i < list.length >> 1; i++) m.set(hexKey(list[2 * i], list[2 * i + 1]), i);
    lookups.set(level, m);
    return m;
  };

  const indexOf = (level: string, id: string): number => {
    const m = lookupFor(level);
    if (!m) return -1;
    if (HEX_KM2[level] !== undefined) {
      const hit = /^([a-z0-9]+)_(-?\d+)_(-?\d+)$/.exec(id);
      if (!hit || hit[1] !== level) return -1;
      return m.get(hexKey(Number(hit[2]), Number(hit[3]))) ?? -1;
    }
    return m.get(id) ?? -1;
  };

  const valueAt = (level: string, layer: string, i: number): number | null | undefined => {
    const vals = loadedValues.get(`${level}:${layer}`);
    if (!vals) return undefined;
    const v = vals[i];
    return v === undefined || Number.isNaN(v) ? null : v;
  };

  const stateAt = (level: string, layer: Layer, i: number): FeatureStateValue | undefined => {
    const v = valueAt(level, layer.id, i);
    if (v === undefined) return undefined;
    if (v !== null || !sparseApplies(layer, level)) return stateFor(v, false);
    if (!loadedSparse.has(level)) return undefined;
    return stateFor(v, loadedSparse.get(level)?.[i] === 1);
  };

  return {
    init,
    url,
    ids,
    values,
    sparse,
    names,
    hexCollection,
    prefetch,
    indexOf,
    valueAt,
    stateAt,
    geometryMode: () => mode,
    onValues: (fn) => {
      valueListeners.add(fn);
      return () => valueListeners.delete(fn);
    },
    idAt: (level, i) => {
      const list = loadedIds.get(level);
      if (!list || i < 0) return undefined;
      if (Array.isArray(list)) return list[i];
      return 2 * i + 1 < list.length ? `${level}_${list[2 * i]}_${list[2 * i + 1]}` : undefined;
    },
    sparseAt: (level, i) => (loadedSparse.has(level) ? loadedSparse.get(level)?.[i] === 1 : undefined),
    prepareHex,
    hexTile: hexTileBytes,
    step: (level, layer) => index?.levels[level]?.layers[layer]?.step ?? 0,
  };
}
