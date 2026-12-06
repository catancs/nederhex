import { describe, expect, it } from "vitest";
import contract from "./test-fixtures/layers-v1.json";
import { DEFAULT_CENTRE, formatHash, parseHash, selectionKnown } from "./urlstate";
import type { View } from "./state";
import type { Layer, LayersFile } from "./types";

const layers = (contract as unknown as LayersFile).layers as Layer[];

describe("urlstate", () => {
  it("test_parse_hash_fallbacks", () => {
    const v = parseHash("#xx/nolayer/foo/bu/BU99999999/99/0/0", layers, "en-GB");
    expect(v.lang).toBe("en");
    expect(v.layer).toBe("density");
    expect(v.mode).toBe("hexes");
    // a well-formed area code stands over hexagons; an unknown one is dropped once the data says so (main.ts)
    expect(v.selected).toEqual({ level: "bu", id: "BU99999999" });
    expect(v.z).toBe(14);
    expect(v.lat).toBe(DEFAULT_CENTRE.lat);
    expect(v.lon).toBe(DEFAULT_CENTRE.lon);

    // Dutch browser picks nl; low zoom clamps to 5
    const nl = parseHash("#xx/nolayer/foo/-/-/1/52/5", layers, "nl-NL");
    expect(nl.lang).toBe("nl");
    expect(nl.z).toBe(5);
    expect(nl.lat).toBe(52);
    expect(nl.lon).toBe(5);

    // empty, garbage and truncated hashes give the default view
    for (const h of ["", "#", "#////////", "#nl/%%%", "#en/density"]) {
      const d = parseHash(h, layers, "nl");
      expect(d.layer).toBe("density");
      expect(d.mode).toBe("hexes");
      expect(d.selected).toBeNull();
      expect(Number.isFinite(d.z) && Number.isFinite(d.lat) && Number.isFinite(d.lon)).toBe(true);
    }

    // a malformed id is dropped
    expect(parseHash("#nl/density/hexes/h1/<script>/9/52/5", layers, "nl").selected).toBeNull();
  });

  it("selection ids follow the pipeline formats", () => {
    const sel = (h: string) => parseHash(h, layers, "nl").selected;
    // hex ids are {level}_{q}_{r}; q and r may be negative; the prefix must match the level
    expect(sel("#nl/density/hexes/h1/h1_1433_-276/9/52/5")).toEqual({ level: "h1", id: "h1_1433_-276" });
    expect(sel("#nl/density/hexes/h81/h81_-3_-7/9/52/5")).toEqual({ level: "h81", id: "h81_-3_-7" });
    expect(sel("#nl/density/hexes/h1/h9_1433_-276/9/52/5")).toBeNull();
    expect(sel("#nl/density/hexes/h1/1433_-276/9/52/5")).toBeNull();
    // admin ids are CBS codes; Amsterdam-style codes carry letters
    expect(sel("#nl/density/areas/gm/GM0363/9/52/5")).toEqual({ level: "gm", id: "GM0363" });
    expect(sel("#nl/density/areas/wk/WK0363AF/9/52/5")).toEqual({ level: "wk", id: "WK0363AF" });
    expect(sel("#nl/density/areas/bu/BU0363AF02/9/52/5")).toEqual({ level: "bu", id: "BU0363AF02" });
    expect(sel("#nl/density/areas/bu/BU036/9/52/5")).toBeNull();
    expect(sel("#nl/density/areas/bu/GM0363/9/52/5")).toBeNull();
  });

  it("a known-id list only rejects admin ids it does not contain, never hexes", () => {
    const ids = new Set(["GM0363", "BU03630000"]);
    expect(selectionKnown({ level: "bu", id: "BU03630000" }, ids)).toBe(true);
    expect(selectionKnown({ level: "bu", id: "BU99999999" }, ids)).toBe(false);
    expect(selectionKnown({ level: "h1", id: "h1_1_2" }, ids)).toBe(true);
    // without search.json nothing is rejected (no dependence on loaded tiles)
    expect(selectionKnown({ level: "bu", id: "BU99999999" }, null)).toBe(true);
  });

  it("an area selected over hexagons survives a shared link", () => {
    const hash = "#en/income/hexes/gm/GM0344/8/52.09/5.12";
    const v = parseHash(hash, layers, "nl");
    expect(v.mode).toBe("hexes");
    expect(v.selected).toEqual({ level: "gm", id: "GM0344" });
    expect(formatHash(v)).toBe(hash);
  });

  it("test_hash_roundtrip", () => {
    const views: View[] = [
      { lang: "en", layer: "income", mode: "areas", selected: { level: "bu", id: "BU03630000" }, z: 12.25, lat: 52.3702, lon: 4.8952 },
      { lang: "nl", layer: "elev_med", mode: "hexes", selected: { level: "h1", id: "h1_1433_-276" }, z: 10.5, lat: 51.9851, lon: 5.8987 },
      { lang: "nl", layer: "density", mode: "hexes", selected: null, z: 7, lat: 52.15, lon: 5.3 },
      { lang: "en", layer: "p_solar", mode: "hexes", selected: { level: "gm", id: "GM0344" }, z: 8, lat: 52.09, lon: 5.12 },
      { lang: "en", layer: "income", mode: "hexes", selected: { level: "wk", id: "WK034406" }, z: 10.2, lat: 52.09, lon: 5.12 },
    ];
    for (const v of views) {
      expect(parseHash(formatHash(v), layers, "nl")).toEqual(v);
    }
  });
});
