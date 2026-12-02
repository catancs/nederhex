import { describe, expect, it } from "vitest";
import { createAdminTiles } from "./adminTiles";

const TEMPLATE = "tiles/{z}/{x}/{y}.pbf";
const url = (p: string) => `/data/v/${p}`;

/** fetch over a tiny tile set; `list` decides how files.txt answers per call. */
function fakeFetch(list: (n: number) => number) {
  const calls: string[] = [];
  let listCalls = 0;
  const tiles: Record<string, string> = { "/data/v/tiles/9/1/2.pbf": "a", "/data/v/tiles/9/1/3.pbf": "b" };
  const fn = async (input: RequestInfo | URL): Promise<Response> => {
    const u = String(input);
    calls.push(u);
    if (u.endsWith("files.txt")) {
      const status = list(++listCalls);
      return status === 200 ? new Response("index.json\ntiles/9/1/2.pbf\ntiles/9/1/3.pbf\n") : new Response("x", { status });
    }
    return tiles[u] ? new Response(tiles[u]) : new Response("not found", { status: 404 });
  };
  return { fetch: fn as typeof fetch, calls };
}
const text = (b: ArrayBuffer) => new TextDecoder().decode(b);

describe("admin tiles", () => {
  it("a failed files.txt is retried with backoff, and tiles load directly meanwhile (404 = empty)", async () => {
    let now = 0;
    const f = fakeFetch((n) => (n === 1 ? 503 : 200));
    const t = createAdminTiles({ fetch: f.fetch, url, template: TEMPLATE, now: () => now, backoffMs: 1000 });
    // the list failed: tiles are still drawn, fetched directly; a missing one is an empty tile, not an error
    expect(text(await t.load(9, 1, 2))).toBe("a");
    expect((await t.load(9, 5, 5)).byteLength).toBe(0);
    expect(f.calls.filter((u) => u.endsWith("files.txt")).length).toBe(1);
    // inside the backoff window: no new list request
    now = 500;
    await t.load(9, 1, 3);
    expect(f.calls.filter((u) => u.endsWith("files.txt")).length).toBe(1);
    // after it: the next tile retries the list, which now answers; unlisted tiles are not requested
    now = 1500;
    expect(text(await t.load(9, 1, 3))).toBe("b");
    expect(f.calls.filter((u) => u.endsWith("files.txt")).length).toBe(2);
    const before = f.calls.length;
    expect((await t.load(9, 7, 7)).byteLength).toBe(0);
    expect(f.calls.length).toBe(before);
  });

  it("gives up on the list after a bounded number of tries and keeps loading tiles directly", async () => {
    let now = 0;
    const f = fakeFetch(() => 404);
    const t = createAdminTiles({ fetch: f.fetch, url, template: TEMPLATE, now: () => now, backoffMs: 100, maxTries: 3 });
    for (let i = 0; i < 10; i++) {
      now += 10_000;
      expect(text(await t.load(9, 1, 2))).toBe("a");
    }
    expect(f.calls.filter((u) => u.endsWith("files.txt")).length).toBe(3);
  });

  it("one files.txt request is shared by concurrent tiles", async () => {
    const f = fakeFetch(() => 200);
    const t = createAdminTiles({ fetch: f.fetch, url, template: TEMPLATE });
    await Promise.all([t.load(9, 1, 2), t.load(9, 1, 3), t.load(9, 2, 2)]);
    expect(f.calls.filter((u) => u.endsWith("files.txt")).length).toBe(1);
    expect(f.calls.some((u) => u.endsWith("tiles/9/2/2.pbf"))).toBe(false);
  });

  it("a files.txt that never answers times out and tiles load directly, like on a failure", async () => {
    let now = 0;
    const calls: string[] = [];
    let aborted = 0;
    const fn = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const u = String(input);
      calls.push(u);
      if (u.endsWith("files.txt")) {
        // the first request hangs (until aborted), the next one answers
        if (calls.filter((c) => c.endsWith("files.txt")).length === 1) {
          return new Promise((_, reject) =>
            init?.signal?.addEventListener("abort", () => {
              aborted++;
              reject(new DOMException("aborted", "AbortError"));
            }),
          );
        }
        return Promise.resolve(new Response("tiles/9/1/2.pbf\n"));
      }
      return Promise.resolve(u.endsWith("tiles/9/1/2.pbf") ? new Response("a") : new Response("not found", { status: 404 }));
    };
    const t = createAdminTiles({ fetch: fn as typeof fetch, url, template: TEMPLATE, now: () => now, backoffMs: 1000, timeoutMs: 20 });
    // the tile waits for the list only until the deadline, then is fetched directly
    expect(text(await t.load(9, 1, 2))).toBe("a");
    expect(aborted).toBe(1);
    expect(calls.some((u) => u.endsWith("tiles/9/1/2.pbf"))).toBe(true);
    // the timed-out list is retried after the backoff, like a failed one
    now = 1500;
    await t.load(9, 1, 2);
    expect(calls.filter((u) => u.endsWith("files.txt")).length).toBe(2);
    const before = calls.length;
    expect((await t.load(9, 7, 7)).byteLength).toBe(0);
    expect(calls.length).toBe(before);
  });

  it("a files.txt whose body stalls also times out", async () => {
    const stalledBody = () =>
      new Response(new ReadableStream({ start() {} }));
    const fn = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const u = String(input);
      if (u.endsWith("files.txt")) {
        const res = stalledBody();
        // a real fetch errors the body when its signal aborts
        const text = () =>
          new Promise<string>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
        return Promise.resolve(Object.assign(res, { text }));
      }
      return Promise.resolve(new Response("a"));
    };
    const t = createAdminTiles({ fetch: fn as typeof fetch, url, template: TEMPLATE, timeoutMs: 20 });
    expect(text(await t.load(9, 1, 2))).toBe("a");
  });

  it("server errors other than 404 still fail the tile", async () => {
    const t = createAdminTiles({
      fetch: (async (u: string) => (String(u).endsWith("files.txt") ? new Response("x", { status: 500 }) : new Response("x", { status: 502 }))) as unknown as typeof fetch,
      url,
      template: TEMPLATE,
    });
    await expect(t.load(9, 1, 2)).rejects.toThrow(/502/);
  });
});
