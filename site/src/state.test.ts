import { describe, expect, it } from "vitest";
import contract from "./test-fixtures/layers-v1.json";
import { effectiveMode, pickSelection, selectionFits, type View } from "./state";
import type { Layer, LayersFile } from "./types";

const layers = (contract as unknown as LayersFile).layers as Layer[];
const byId = (id: string) => layers.find((l) => l.id === id)!;

describe("state", () => {
  it("test_area_only_layer_switches_mode", () => {
    const view: View = {
      lang: "nl",
      layer: "p_solar",
      mode: "hexes",
      selected: null,
      z: 8,
      lat: 52.1,
      lon: 5.1,
    };
    expect(effectiveMode(view, byId("p_solar"))).toBe("areas");
    // the user's choice is kept, only the effective mode changes
    expect(view.mode).toBe("hexes");
    const back = { ...view, layer: "density" };
    expect(effectiveMode(back, byId("density"))).toBe("hexes");
    // an explicit areas choice stays areas on a hex-capable layer
    expect(effectiveMode({ ...back, mode: "areas" }, byId("density"))).toBe("areas");
  });
});

describe("selectionFits", () => {
  const withGm = byId("density");
  const withoutGm: Layer = { ...withGm, levels: ["h81", "h9", "h1", "wk", "bu"] };
  it("accepts an area over hexagons when the layer has its level", () => {
    expect(selectionFits("gm", "hexes", withGm)).toBe(true);
    expect(selectionFits("bu", "hexes", withGm)).toBe(true);
    expect(selectionFits("h1", "hexes", withGm)).toBe(true);
  });
  it("rejects an area whose level the layer lacks", () => {
    expect(selectionFits("gm", "hexes", withoutGm)).toBe(false);
    expect(selectionFits("gm", "areas", withoutGm)).toBe(false);
  });
  it("keeps hexes out of areas mode", () => {
    expect(selectionFits("h1", "areas", withGm)).toBe(false);
    expect(selectionFits("gm", "areas", withGm)).toBe(true);
  });
});

describe("pickSelection", () => {
  const withGm = byId("density");
  const withoutGm: Layer = { ...withGm, levels: ["h81", "h9", "h1", "wk", "bu"] };
  it("selects an area pick that fits the drawn mode and layer", () => {
    expect(pickSelection({ level: "gm", id: "GM0344" }, "hexes", withGm)).toEqual({ level: "gm", id: "GM0344" });
    expect(pickSelection({ level: "bu", id: "BU1" }, "areas", withGm)).toEqual({ level: "bu", id: "BU1" });
  });
  it("clears the selection for a fit-only pick", () => {
    // a woonplaats, and an area whose level the layer lacks: a new place, so no stale area stays selected
    expect(pickSelection({ level: "wp", id: "WP1993" }, "hexes", withGm)).toBeNull();
    expect(pickSelection({ level: "wp", id: "WP1993" }, "areas", withGm)).toBeNull();
    expect(pickSelection({ level: "gm", id: "GM0344" }, "hexes", withoutGm)).toBeNull();
  });
});

describe("store", () => {
  it("notifies on change only and runs nested sets after the current dispatch", async () => {
    const { createStore } = await import("./state");
    const s = createStore({ lang: "nl", layer: "density", mode: "hexes", selected: null, z: 7, lat: 52, lon: 5 });
    const seen: string[] = [];
    s.subscribe((v) => {
      seen.push(`a:${v.layer}`);
      if (v.layer === "p_solar") s.set({ selected: null, mode: "areas" });
    });
    s.subscribe((v) => seen.push(`b:${v.layer}:${v.mode}`));
    s.set({ layer: "density" }); // no change
    s.set({ layer: "p_solar" });
    expect(seen).toEqual(["a:p_solar", "b:p_solar:hexes", "a:p_solar", "b:p_solar:areas"]);
  });
});
