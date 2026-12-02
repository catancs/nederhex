import { describe, expect, it } from "vitest";
import contract from "./test-fixtures/layers-v1.json";
import { effectiveMode, type View } from "./state";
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
