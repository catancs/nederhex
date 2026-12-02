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

  it("server errors other than 404 still fail the tile", async () => {
    const t = createAdminTiles({
      fetch: (async (u: string) => (String(u).endsWith("files.txt") ? new Response("x", { status: 500 }) : new Response("x", { status: 502 }))) as unknown as typeof fetch,
      url,
      template: TEMPLATE,
    });
    await expect(t.load(9, 1, 2)).rejects.toThrow(/502/);
  });
});
