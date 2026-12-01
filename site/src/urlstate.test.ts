import { describe, expect, it } from "vitest";
import contract from "../../layers.json";
import { DEFAULT_CENTRE, formatHash, parseHash } from "./urlstate";
import type { View } from "./state";
import type { Layer, LayersFile } from "./types";

const layers = (contract as unknown as LayersFile).layers as Layer[];

describe("urlstate", () => {
  it("test_parse_hash_fallbacks", () => {
    const v = parseHash("#xx/nolayer/foo/bu/BU99999999/99/0/0", layers, "en-GB");
    expect(v.lang).toBe("en");
    expect(v.layer).toBe("density");
    expect(v.mode).toBe("hexes");
    expect(v.selected).toBeNull();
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

  it("test_hash_roundtrip", () => {
    const views: View[] = [
      { lang: "en", layer: "income", mode: "areas", selected: { level: "bu", id: "BU03630000" }, z: 12.25, lat: 52.3702, lon: 4.8952 },
      { lang: "nl", layer: "elev_med", mode: "hexes", selected: { level: "h1", id: "-12_34" }, z: 10.5, lat: 51.9851, lon: 5.8987 },
      { lang: "nl", layer: "density", mode: "hexes", selected: null, z: 7, lat: 52.15, lon: 5.3 },
      { lang: "en", layer: "p_solar", mode: "hexes", selected: { level: "gm", id: "GM0344" }, z: 8, lat: 52.09, lon: 5.12 },
    ];
    for (const v of views) {
      expect(parseHash(formatHash(v), layers, "nl")).toEqual(v);
    }
  });
});
