import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createStore } from "./data/store";
import { cardModel } from "./panel/card";
import { loadPlace, placeLayers, placeProps } from "./place";
import v2 from "./test-fixtures/layers-v2.json";
import type { LayersFile } from "./types";

const contract = v2 as unknown as LayersFile;
const layer = (id: string) => contract.layers.find((l) => l.id === id)!;
const FIXTURE = new URL("./test-fixtures/v2/", import.meta.url);

/** fetch over the v2 fixture, recording the URLs asked for. */
function fixtureFetch() {
  const calls: string[] = [];
  const fn = async (input: RequestInfo | URL): Promise<Response> => {
    const url = String(input);
    calls.push(url);
    try {
      return new Response(new Uint8Array(readFileSync(new URL(url.replace(/^\//, ""), FIXTURE))), { status: 200 });
    } catch {
      return new Response("not found", { status: 404 });
    }
  };
  return { fetch: fn as typeof fetch, calls };
}

describe("places from the value files", () => {
  it("test_offscreen_selection_from_value_files: a buurt never drawn on the map fills the card from the store", async () => {
    const f = fixtureFetch();
    const store = createStore("/", { fetch: f.fetch });
    // a shared link to a buurt: no map, no tiles, nothing loaded before
    const props = await loadPlace(store, contract, "bu", "BU03630001", "density");
    expect(props).not.toBeNull();
    expect(props!.id).toBe("BU03630001");
    expect(props!.name).toBe("Haven");
    expect(props!.wk_name).toBe("Centrum");
    expect(props!.gm_name).toBe("Amsterdam");
    expect(props!.density).toBe(800);
    expect(props!.pop).toBe(35);
    expect(props!.homes).toBe(12);
    expect(props!.elev_med).toBeCloseTo(0.2, 10);
    expect("income" in props!).toBe(false); // null: absent, like a property tippecanoe dropped
    expect(props!.sparse).toBe(false);
    // only values, ids and names were read: no tiles, no search index
    expect(f.calls.some((u) => u.includes("/tiles/") || u.includes("search.json"))).toBe(false);
    expect(f.calls.some((u) => u.endsWith("values/bu/density.bin"))).toBe(true);
    expect(f.calls.some((u) => u.endsWith("names.json"))).toBe(true);

    const card = cardModel({ contract, stats: {}, layer: layer("density"), level: "bu", id: "BU03630001", props, lang: "en" });
    expect(card.loading).toBe(false);
    expect(card.title).toBe("Haven");
    expect(card.parents).toBe("Centrum, Amsterdam");
    expect(card.value).toContain("800");
    expect(card.related.map((r) => r.label)).toContain("Residents");

    // the active layer's missing value gives the pipeline's no-data reason
    const inc = await loadPlace(store, contract, "bu", "BU03630001", "income");
    const m = cardModel({ contract, stats: {}, layer: layer("income"), level: "bu", id: "BU03630001", props: inc, lang: "en" });
    expect(m.value).toBeNull();
    expect(m.nodata?.kind).toBe("nodata");
    // and a share of persons in a buurt with 35 residents explains "fewer than 100 residents"
    const kids = await loadPlace(store, contract, "bu", "BU03630001", "p_0_15");
    const k = cardModel({ contract, stats: {}, layer: layer("p_0_15"), level: "bu", id: "BU03630001", props: kids, lang: "en" });
    expect(k.nodata?.text.toLowerCase()).toContain("fewer than 100 residents");
  });

  it("hexes get their places from names.json and their sparse flag from the bitset", async () => {
    const store = createStore("/", { fetch: fixtureFetch().fetch });
    const a = await loadPlace(store, contract, "h81", "h81_461_95", "density");
    expect(a).toMatchObject({ id: "h81_461_95", gm_name: "Amsterdam", wk_name: "Centrum", bu_name: "Haven", density: 100, sparse: false });
    const b = await loadPlace(store, contract, "h81", "h81_494_99", "density");
    expect(b).toMatchObject({ sparse: true });
    expect("density" in b!).toBe(false);
    const card = cardModel({ contract, stats: {}, layer: layer("density"), level: "h81", id: "h81_494_99", props: b, lang: "en" });
    expect(card.nodata?.kind).toBe("sparse");
  });

  it("unknown ids resolve to null; placeProps reads only what is loaded", async () => {
    const store = createStore("/", { fetch: fixtureFetch().fetch });
    expect(await loadPlace(store, contract, "bu", "BU99999999", "density")).toBeNull();
    expect(await loadPlace(store, contract, "h81", "h81_1_1", "density")).toBeNull();
    // synchronous view before names are in: values only, no names yet
    await store.values("gm", "density");
    await store.ids("gm");
    const p = placeProps(store, contract, null, "gm", store.indexOf("gm", "GM0518"), "GM0518");
    expect(p).toMatchObject({ id: "GM0518", density: 6000 });
    expect(p.name).toBeUndefined();
    // the card loads the active layer, the related figures and what the no-data reasons need
    expect(placeLayers(await store.init(), "bu", "p_0_15").sort()).toEqual(["density", "elev_med", "homes", "income", "p_0_15", "pop"]);
  });
});

const REAL = new URL("../public/", import.meta.url);
const realData = existsSync(new URL("data/current.json", REAL));

describe("real data (site/public/data)", () => {
  // replaces the PMTiles archive scan: off-screen places now resolve from ids, values and names
  it.skipIf(!realData)("finds off-screen places from the value files", async () => {
    const fetchReal = (async (input: RequestInfo | URL) => {
      try {
        return new Response(new Uint8Array(readFileSync(new URL(String(input).replace(/^\//, ""), REAL))), { status: 200 });
      } catch {
        return new Response("not found", { status: 404 });
      }
    }) as typeof fetch;
    const store = createStore("/", { fetch: fetchReal });
    const real = JSON.parse(readFileSync(new URL(`data/${(JSON.parse(readFileSync(new URL("data/current.json", REAL), "utf8")) as { version: string }).version}/layers.json`, REAL), "utf8")) as LayersFile;
    const gm = await loadPlace(store, real, "gm", "GM0796", "density");
    expect(gm?.id).toBe("GM0796");
    expect(gm?.name).toBe("'s-Hertogenbosch");
    expect(typeof gm?.density).toBe("number");
    const buIds = (await store.ids("bu")) as string[];
    const bu = buIds.find((c) => c.startsWith("BU0014"))!;
    const b = await loadPlace(store, real, "bu", bu, "density");
    expect(b?.id).toBe(bu);
    expect(b?.gm_name).toBe("Groningen");
    for (const id of ["h81_461_95", "h81_494_99", "h9_1442_287", "h1_4146_863", "h1_4328_726", "h1_4444_891"]) {
      const p = await loadPlace(store, real, id.split("_")[0], id, "elev_med");
      expect(p?.id, id).toBe(id);
      expect(typeof p?.gm_name, id).toBe("string");
    }
    expect(await loadPlace(store, real, "gm", "GM9999", "density")).toBeNull();
  });
});
