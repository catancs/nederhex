import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Layer } from "../types";
import { buildHexCollection, buildHexRings } from "./hexgeom";
import { createStore, LatestOnly, stateFor, type WorkerLike } from "./store";

const FIXTURE = new URL("../test-fixtures/v2/", import.meta.url);

type Call = { url: string; resolve: () => void; reject: (e: unknown) => void };

/** fetch over the v2 fixture; `hold` keeps matching requests pending until released. */
function fixtureFetch(hold: (url: string) => boolean = () => false) {
  const calls: string[] = [];
  const held: Call[] = [];
  const fn = (input: RequestInfo | URL): Promise<Response> => {
    const url = String(input);
    calls.push(url);
    const respond = () => {
      const rel = url.replace(/^\//, "");
      let body: Uint8Array;
      try {
        body = readFileSync(new URL(rel, FIXTURE));
      } catch {
        return new Response("not found", { status: 404 });
      }
      return new Response(new Uint8Array(body), { status: 200 });
    };
    if (!hold(url)) return Promise.resolve(respond());
    return new Promise<Response>((resolve, reject) => {
      held.push({ url, resolve: () => resolve(respond()), reject });
    });
  };
  return { fetch: fn as typeof fetch, calls, held };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

const layer = (id: string, source: string): Layer =>
  ({ id, field: id, source, levels: ["h81", "h9", "h1", "gm", "wk", "bu"] }) as unknown as Layer;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("store", () => {
  it("init resolves index paths against the hash dir from current.json", async () => {
    const f = fixtureFetch();
    const store = createStore("/", { fetch: f.fetch });
    const index = await store.init();
    expect(index.version).toBe("abc1234567");
    expect(f.calls).toEqual(["/data/current.json", "/data/abc1234567/index.json"]);
    expect(store.url("tiles/{z}/{x}/{y}.pbf")).toBe("/data/abc1234567/tiles/{z}/{x}/{y}.pbf");
  });

  it("ids, values, sparse, names, indexOf and valueAt", async () => {
    const store = createStore("/", { fetch: fixtureFetch().fetch });
    const ids = await store.ids("h81");
    expect(Array.from(ids as Int16Array).slice(0, 4)).toEqual([461, 95, 494, 99]);
    expect(await store.ids("gm")).toEqual(["GM0363", "GM0344", "GM0518"]);
    expect(store.indexOf("h81", "h81_470_-1")).toBe(2);
    expect(store.indexOf("h81", "h81_1_1")).toBe(-1);
    expect(store.indexOf("h81", "h9_470_-1")).toBe(-1);
    expect(store.indexOf("gm", "GM0518")).toBe(2);
    expect(store.indexOf("wk", "WK036300")).toBe(-1);
    expect(Array.from((await store.sparse("h81"))!)).toEqual([0, 1, 0, 0, 1]);
    expect(await store.sparse("gm")).toBeNull();
    expect(store.valueAt("h81", "density", 0)).toBeUndefined(); // not loaded yet
    await store.values("h81", "density");
    expect(store.valueAt("h81", "density", 0)).toBe(100);
    expect(store.valueAt("h81", "density", 1)).toBeNull();
    expect(store.valueAt("h81", "density", 99)).toBeNull();
    // u32 layer and the card-only homes entry go through the index like any layer
    expect(Array.from(await store.values("gm", "pop"))).toEqual([931298, NaN, 70000]);
    await store.values("gm", "homes");
    expect(store.valueAt("gm", "homes", 1)).toBe(65534);
    expect(store.valueAt("gm", "homes", 2)).toBeNull();
    const names = await store.names();
    expect(names.gm[0]).toEqual(["Amsterdam", null, null, null]); // own-level slot null
    expect(names.gm[2][0]).toBe("'s-Gravenhage");
    await expect(store.values("h81", "nope")).rejects.toThrow(/nope/);
  });

  it("test_state_kinds: value, nodata and sparse, the sparse rule only where sparseApplies", async () => {
    const cbs = layer("density", "cbs");
    const ahn = layer("elev_med", "ahn");
    // pure rule
    expect(stateFor(12, false)).toEqual({ v: 12, k: 0 });
    expect(stateFor(12, true)).toEqual({ v: 12, k: 0 }); // a value wins over the sparse flag
    expect(stateFor(NaN, false)).toEqual({ v: null, k: 1 });
    expect(stateFor(null, false)).toEqual({ v: null, k: 1 });
    expect(stateFor(NaN, true)).toEqual({ v: null, k: 2 });

    const store = createStore("/", { fetch: fixtureFetch().fetch });
    await store.values("h81", "density");
    await store.values("h81", "elev_med");
    await store.values("gm", "density");
    await store.sparse("h81");
    // h81 density (cbs): [100, null+sparse, 2500, 0, null+sparse]
    expect([0, 1, 2, 3, 4].map((i) => store.stateAt("h81", cbs, i))).toEqual([
      { v: 100, k: 0 },
      { v: null, k: 2 },
      { v: 2500, k: 0 },
      { v: 0, k: 0 },
      { v: null, k: 2 },
    ]);
    // h81 elev_med (ahn): sparse bit set on 1 and 4 but the rule does not apply
    const elev = [0, 1, 2, 3, 4].map((i) => store.stateAt("h81", ahn, i)!);
    expect(elev.map((s) => s.k)).toEqual([0, 0, 1, 0, 1]);
    expect(elev[1].v).toBeCloseTo(5, 5);
    // admin level: never sparse
    expect([0, 1, 2].map((i) => store.stateAt("gm", cbs, i))).toEqual([
      { v: 5000, k: 0 },
      { v: null, k: 1 },
      { v: 6000, k: 0 },
    ]);
  });

  it("test_layer_switch_race: A resolving after a switch to B is never applied", async () => {
    const f = fixtureFetch((u) => u.includes("/values/"));
    const store = createStore("/", { fetch: f.fetch });
    await store.init();
    const guard = new LatestOnly();
    const applied: string[] = [];
    const show = (name: string) =>
      guard.run(store.values("h81", name), (vals) => applied.push(`${name}:${vals[0]}`));

    const a = show("density");
    await flush();
    const b = show("elev_med");
    await flush();
    const heldA = f.held.find((c) => c.url.endsWith("density.bin"))!;
    const heldB = f.held.find((c) => c.url.endsWith("elev_med.bin"))!;
    heldB.resolve();
    expect(await b).toBe(true);
    heldA.resolve(); // stale A lands last
    expect(await a).toBe(false);
    expect(applied).toEqual(["elev_med:-10"]);

    // and the other order: A lands first but B was already requested
    const c = show("density"); // cached now: resolves immediately
    const d = show("elev_med");
    expect(await c).toBe(false);
    expect(await d).toBe(true);
    expect(applied).toEqual(["elev_med:-10", "elev_med:-10"]);

    // a failing stale request neither applies nor throws into the consumer
    const f2 = fixtureFetch((u) => u.includes("/values/"));
    const s2 = createStore("/", { fetch: f2.fetch });
    await s2.init();
    const g2 = new LatestOnly();
    const got: string[] = [];
    const x = g2.run(s2.values("h81", "density"), () => got.push("A"));
    await flush();
    const y = g2.run(s2.values("h81", "elev_med"), () => got.push("B"));
    await flush();
    f2.held.find((c) => c.url.endsWith("density.bin"))!.reject(new Error("offline"));
    f2.held.find((c) => c.url.endsWith("elev_med.bin"))!.resolve();
    expect(await x).toBe(false);
    expect(await y).toBe(true);
    expect(got).toEqual(["B"]);
  });

  it("test_request_dedup: one fetch per file, retried after a failure", async () => {
    const f = fixtureFetch((u) => u.includes("/values/"));
    const store = createStore("/", { fetch: f.fetch });
    const [i1, i2] = await Promise.all([store.init(), store.init()]);
    expect(i1).toBe(i2);
    const p1 = store.values("h81", "density");
    const p2 = store.values("h81", "density");
    await flush();
    await flush();
    expect(f.calls.filter((u) => u.endsWith("h81/density.bin")).length).toBe(1);
    f.held[0].reject(new Error("offline"));
    await expect(p1).rejects.toThrow("offline");
    await expect(p2).rejects.toThrow("offline");
    // a failed request is not cached: the next call fetches again
    const p3 = store.values("h81", "density");
    await flush();
    await flush();
    expect(f.calls.filter((u) => u.endsWith("h81/density.bin")).length).toBe(2);
    f.held[1].resolve();
    const v3 = await p3;
    expect(await store.values("h81", "density")).toBe(v3); // cached afterwards
    expect(f.calls.filter((u) => u.endsWith("h81/density.bin")).length).toBe(2);

    // ids and hex collections are shared too
    const [c1, c2] = await Promise.all([store.hexCollection("h81"), store.hexCollection("h81")]);
    expect(c1).toBe(c2);
    expect(f.calls.filter((u) => u.endsWith("h81.ids.bin")).length).toBe(1);
    expect(f.calls.filter((u) => u.endsWith("index.json")).length).toBe(1);
  });

  it("test_geometry_in_worker: the worker builds polygons when Worker exists, main thread otherwise", async () => {
    // 1. no Worker global (vitest/node): main-thread build
    expect(typeof globalThis.Worker).toBe("undefined");
    const plain = createStore("/", { fetch: fixtureFetch().fetch });
    const main = await plain.hexCollection("h81");
    expect(plain.geometryMode()).toBe("main");
    const ids = (await plain.ids("h81")) as Int16Array;
    expect(main).toEqual(buildHexCollection("h81", ids));

    // 2. a Worker global: the store spawns the module worker and builds there
    const made: { url: string; opts: unknown; posted: unknown[] }[] = [];
    class FakeWorker implements WorkerLike {
      onmessage: ((e: MessageEvent) => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      posted: unknown[] = [];
      constructor(url: URL | string, opts?: unknown) {
        made.push({ url: String(url), opts, posted: this.posted });
      }
      postMessage(msg: { id: number; level: string; ids: Int16Array }) {
        this.posted.push(msg);
        const coords = buildHexRings(msg.level, msg.ids);
        setTimeout(() => this.onmessage?.({ data: { id: msg.id, coords } } as MessageEvent), 0);
      }
      terminate() {}
    }
    vi.stubGlobal("Worker", FakeWorker);
    const store = createStore("/", { fetch: fixtureFetch().fetch });
    const viaWorker = await store.hexCollection("h81");
    expect(store.geometryMode()).toBe("worker");
    expect(made.length).toBe(1);
    expect(made[0].url).toMatch(/hexgeom\.worker\.ts$/);
    expect(made[0].opts).toEqual({ type: "module" });
    expect(made[0].posted.length).toBe(1);
    expect((made[0].posted[0] as { level: string }).level).toBe("h81");
    expect(viaWorker).toEqual(main);
    // one worker serves every level
    await store.hexCollection("h9");
    expect(made.length).toBe(1);
    expect(made[0].posted.length).toBe(2);

    // 3. a worker that fails falls back to the main thread
    class BrokenWorker extends FakeWorker {
      override postMessage() {
        setTimeout(() => this.onerror?.(new Error("boom")), 0);
      }
    }
    vi.stubGlobal("Worker", BrokenWorker);
    const s3 = createStore("/", { fetch: fixtureFetch().fetch });
    expect(await s3.hexCollection("h81")).toEqual(main);
    expect(s3.geometryMode()).toBe("main");
  });

  it("prefetch runs at idle, low priority, and can be cancelled", async () => {
    const idle: (() => void)[] = [];
    const f = fixtureFetch();
    const store = createStore("/", {
      fetch: f.fetch,
      idle: (cb) => {
        idle.push(cb);
        return () => {
          const i = idle.indexOf(cb);
          if (i >= 0) idle.splice(i, 1);
        };
      },
    });
    await store.init();
    const cancel = store.prefetch([
      [
        { kind: "ids", level: "h9" },
        { kind: "values", level: "gm", layer: "density" },
      ],
      [
        { kind: "values", level: "h9", layer: "density" },
        { kind: "values", level: "h9", layer: "elev_med" },
        { kind: "values", level: "gm", layer: "elev_med" },
      ],
    ]);
    await flush();
    expect(f.calls.length).toBe(2); // nothing fetched before idle time
    expect(idle.length).toBe(2); // two files at a time
    idle.shift()!();
    idle.shift()!();
    await flush();
    // one lane per queue: the head of each starts first
    expect(f.calls.slice(2, 4).map((u) => u.replace(/^.*\/(hex|values)\//, "$1/"))).toEqual(["hex/h9.ids.bin", "values/h9/density.bin"]);
    while (idle.length) {
      idle.shift()!();
      await flush();
      await flush();
    }
    // h9 has no elev_med layer: skipped
    expect(f.calls.some((u) => u.endsWith("values/h9/density.bin"))).toBe(true);
    expect(f.calls.some((u) => u.endsWith("values/gm/density.bin"))).toBe(true);
    expect(f.calls.some((u) => u.includes("elev_med"))).toBe(false);
    expect(store.valueAt("gm", "density", 0)).toBe(5000);
    cancel();

    const f2 = fixtureFetch();
    const idle2: (() => void)[] = [];
    const s2 = createStore("/", { fetch: f2.fetch, idle: (cb) => (idle2.push(cb), () => idle2.splice(idle2.indexOf(cb), 1)) });
    await s2.init();
    const cancel2 = s2.prefetch([[{ kind: "values", level: "h81", layer: "density" }]]);
    cancel2();
    while (idle2.length) {
      idle2.shift()!();
      await flush();
    }
    expect(f2.calls.length).toBe(2);
  });

  it("abortPrefetch aborts the prefetch's own value requests, never one a foreground caller shares", async () => {
    const signals = new Map<string, AbortSignal | undefined>();
    const f = fixtureFetch((u) => u.includes("/values/"));
    const fetchWithSignal = ((input: RequestInfo | URL, init?: RequestInit) => {
      const signal = init?.signal ?? undefined;
      signals.set(String(input).replace(/^.*\/values\//, ""), signal);
      return new Promise<Response>((resolve, reject) => {
        f.fetch(input, init).then(resolve, reject);
        signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      });
    }) as typeof fetch;
    const idle: (() => void)[] = [];
    const store = createStore("/", { fetch: fetchWithSignal, idle: (cb) => (idle.push(cb), () => idle.splice(idle.indexOf(cb), 1)) });
    await store.init();
    store.prefetch([[{ kind: "values", level: "h9", layer: "density" }], [{ kind: "values", level: "gm", layer: "density" }]]);
    await flush();
    while (idle.length) idle.shift()!();
    await flush();
    await flush();
    expect(f.held.map((c) => c.url.replace(/^.*\/values\//, ""))).toEqual(["h9/density.bin", "gm/density.bin"]);
    // the screen now needs gm: it joins the prefetch's request
    const fg = store.values("gm", "density");
    store.abortPrefetch();
    expect(signals.get("h9/density.bin")?.aborted).toBe(true);
    expect(signals.get("gm/density.bin")?.aborted).toBe(false);
    for (const c of f.held.splice(0)) c.resolve();
    await expect(fg).resolves.toBeInstanceOf(Float64Array);
    // the aborted file is requested again on the next call
    const before = f.calls.length;
    const again = store.values("h9", "density");
    await flush();
    await flush();
    expect(f.calls.length).toBe(before + 1);
    for (const c of f.held.splice(0)) c.resolve();
    await expect(again).resolves.toBeInstanceOf(Float64Array);
  });

  it("a request that does not answer in time is aborted and fails, so the caller can retry", async () => {
    const f = fixtureFetch((u) => u.includes("/values/"));
    let aborted = 0;
    const stalling = ((input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((resolve, reject) => {
        f.fetch(input, init).then(resolve, reject);
        init?.signal?.addEventListener("abort", () => {
          aborted++;
          reject(new DOMException("aborted", "AbortError"));
        });
      })) as typeof fetch;
    const store = createStore("/", { fetch: stalling, timeoutMs: 30 });
    await store.init();
    await expect(store.values("h9", "density")).rejects.toThrow();
    expect(aborted).toBe(1);
    // the failed file is not cached: the next call asks again and succeeds once the server answers
    const again = store.values("h9", "density");
    await flush();
    await flush();
    for (const c of f.held.splice(0)) if (c.url.endsWith("h9/density.bin")) c.resolve();
    await expect(again).resolves.toBeInstanceOf(Float64Array);
  });

  it("json() reads a file of the hash dir under the same deadline as the data files", async () => {
    const f = fixtureFetch((u) => u.endsWith("layers.json"));
    let aborted = 0;
    const stalling = ((input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((resolve, reject) => {
        f.fetch(input, init).then(resolve, reject);
        init?.signal?.addEventListener("abort", () => {
          aborted++;
          reject(new DOMException("aborted", "AbortError"));
        });
      })) as typeof fetch;
    const store = createStore("/", { fetch: stalling, timeoutMs: 30 });
    const idx = await store.init();
    await expect(store.json("layers.json")).rejects.toThrow();
    expect(aborted).toBe(1);
    // an answered file parses; a missing one rejects instead of parsing an error page
    expect(await store.json<{ version: string }>("index.json")).toEqual(idx);
    await expect(store.json("nope.json")).rejects.toThrow(/404/);
  });

  it("a geometry worker that never answers is dropped and the level is built on the main thread", async () => {
    const plain = createStore("/", { fetch: fixtureFetch().fetch });
    const [x, y] = [65, 42];
    const main = new Uint8Array(await plain.hexTile("h81", 7, x, y));
    let posted = 0;
    let terminated = 0;
    class SilentWorker implements WorkerLike {
      onmessage: ((e: MessageEvent) => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      postMessage() {
        posted++;
      }
      terminate() {
        terminated++;
      }
    }
    const store = createStore("/", { fetch: fixtureFetch().fetch, createWorker: () => new SilentWorker(), workerTimeoutMs: 30 });
    const tile = new Uint8Array(await store.hexTile("h81", 7, x, y));
    expect(posted).toBe(1);
    expect(terminated).toBe(1);
    expect(store.geometryMode()).toBe("main");
    expect(Array.from(tile)).toEqual(Array.from(main));
    // later requests go straight to the main thread
    await store.prepareHex("h9");
    expect(posted).toBe(1);
  });

  it("a worker that keeps answering is not dropped while a long queue waits", async () => {
    let terminated = 0;
    class SlowWorker implements WorkerLike {
      onmessage: ((e: MessageEvent) => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      private queue: number[] = [];
      postMessage(msg: { id: number }) {
        this.queue.push(msg.id);
        if (this.queue.length === 1) this.next();
      }
      private next() {
        // each answer takes 20 ms, the deadline is 50 ms, 5 requests take 100 ms in all
        setTimeout(() => {
          const id = this.queue.shift()!;
          this.onmessage?.({ data: { id, ok: true, tile: new ArrayBuffer(0) } } as MessageEvent);
          if (this.queue.length) this.next();
        }, 20);
      }
      terminate() {
        terminated++;
      }
    }
    const store = createStore("/", { fetch: fixtureFetch().fetch, createWorker: () => new SlowWorker(), workerTimeoutMs: 50 });
    await store.prepareHex("h81");
    await Promise.all([1, 2, 3, 4, 5].map((i) => store.hexTile("h81", 7, 60 + i, 42)));
    expect(terminated).toBe(0);
    expect(store.geometryMode()).toBe("worker");
  });

  it("hex tiles: built in the worker when there is one, on the main thread otherwise, same bytes", async () => {
    const { hexTile: encode, prepareHexLevel, tileOf } = await import("./hextiles");
    const { hexPolygon } = await import("./hexgeom");
    const [lon, lat] = hexPolygon("h81", 470, -1)[0];
    const [x, y] = tileOf(lon, lat, 7);
    const plain = createStore("/", { fetch: fixtureFetch().fetch });
    const main = new Uint8Array(await plain.hexTile("h81", 7, x, y));
    expect(main.byteLength).toBeGreaterThan(0);
    expect(plain.geometryMode()).toBe("main");
    const geoms = new Map<string, ReturnType<typeof prepareHexLevel>>();
    const posted: string[] = [];
    class TileWorker implements WorkerLike {
      onmessage: ((e: MessageEvent) => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      postMessage(msg: { id: number; type?: string; level: string; ids: Int16Array; z: number; x: number; y: number }) {
        posted.push(msg.type ?? "rings");
        let data: Record<string, unknown>;
        if (msg.type === "prepare") {
          geoms.set(msg.level, prepareHexLevel(msg.level, msg.ids));
          data = { id: msg.id, ok: true };
        } else data = { id: msg.id, tile: encode(geoms.get(msg.level)!, msg.level, msg.z, msg.x, msg.y).buffer };
        setTimeout(() => this.onmessage?.({ data } as MessageEvent), 0);
      }
      terminate() {}
    }
    const viaWorker = createStore("/", { fetch: fixtureFetch().fetch, createWorker: () => new TileWorker() });
    const a = new Uint8Array(await viaWorker.hexTile("h81", 7, x, y));
    await viaWorker.hexTile("h81", 7, x + 1, y);
    expect(viaWorker.geometryMode()).toBe("worker");
    expect(posted).toEqual(["prepare", "tile", "tile"]); // the level is prepared once
    expect(Array.from(a)).toEqual(Array.from(main));
  });
});
