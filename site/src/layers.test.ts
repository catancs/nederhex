import { describe, expect, it } from "vitest";
import contract from "./test-fixtures/layers-v1.json";
import v2 from "./test-fixtures/layers-v2.json";
import { colourFor, fillExpression, scaleFor } from "./layers";
import { levelAt } from "./bands";
import type { Layer, LayersFile, Stats } from "./types";

const layers = (contract as unknown as LayersFile).layers as Layer[];
const byId = (id: string) => layers.find((l) => l.id === id)!;
const stats: Stats = {
  density: { h1: { p2: 10, p98: 6000, nl: 520, bins: [], counts: [] } },
  lbm: { gm: { p2: 3.8, p98: 4.4, nl: 4.1, bins: [], counts: [] } },
  pop: { h1: { p2: 5, p98: 5, nl: 5, bins: [], counts: [] } },
};

describe("layers", () => {
  it("quantile layers stretch p2 to p98 with ascending stops", () => {
    const e = fillExpression(byId("density"), "h1", stats) as unknown[];
    expect(e[0]).toBe("interpolate");
    const stops = e.slice(3).filter((_, i) => i % 2 === 0) as number[];
    expect(stops[0]).toBe(10);
    expect(stops[stops.length - 1]).toBe(6000);
    for (let i = 1; i < stops.length; i++) expect(stops[i]).toBeGreaterThan(stops[i - 1]);
  });

  it("elevation uses fixed breaks diverging at NAP 0", () => {
    const s = scaleFor(byId("elev_med"), "h1", {});
    expect(s.kind).toBe("classes");
    if (s.kind !== "classes") return;
    expect(s.stops.map((x) => x.value)).toEqual(byId("elev_med").breaks);
    // below -1 m is blue-ish, above 0 is not
    const blue = colourFor(s, -3);
    const land = colourFor(s, 3);
    expect(parseInt(blue.slice(5, 7), 16)).toBeGreaterThan(parseInt(blue.slice(1, 3), 16));
    expect(parseInt(land.slice(1, 3), 16)).toBeGreaterThan(parseInt(land.slice(5, 7), 16));
    expect((fillExpression(byId("elev_med"), "h1", {}) as unknown[])[0]).toBe("step");
  });

  it("fixed layer without breaks (lbm) falls back to the stats stretch", () => {
    // v1 fixture: lbm is `fixed` but has no breaks yet
    expect(byId("lbm").breaks ?? null).toBeNull();
    expect(scaleFor(byId("lbm"), "gm", stats).kind).toBe("ramp");
    expect(scaleFor(byId("lbm"), "bu", stats).kind).toBe("flat");
  });

  it("fixed layer with breaks (lbm v2) uses classes whatever the stats say", () => {
    const lbm = (v2 as unknown as LayersFile).layers.find((l) => l.id === "lbm")!;
    expect(lbm.breaks!.length).toBeGreaterThan(0);
    expect(scaleFor(lbm, "gm", stats).kind).toBe("classes");
    expect(scaleFor(lbm, "bu", {}).kind).toBe("classes");
  });

  it("degenerate or missing stats never produce an invalid interpolate", () => {
    expect((fillExpression(byId("pop"), "h1", stats) as unknown[])[0]).toBe("literal");
    expect((fillExpression(byId("p_solar"), "bu", {}) as unknown[])[0]).toBe("literal");
  });

  it("zoom bands pick the right level", () => {
    expect(levelAt("hexes", 6)).toBe("h81");
    expect(levelAt("hexes", 8)).toBe("h9");
    expect(levelAt("hexes", 12)).toBe("h1");
    expect(levelAt("areas", 8)).toBe("gm");
    expect(levelAt("areas", 10)).toBe("wk");
    expect(levelAt("areas", 13)).toBe("bu");
  });
});

import fixture from "./test-fixtures/layers-v2.json";
import { classLabelFor, yearFor } from "./layers";
import { SCORE } from "./palette";

describe("contract shapes in the fixture", () => {
  const fl = (fixture as unknown as LayersFile).layers as Layer[];
  const f = (id: string) => fl.find((l) => l.id === id)!;

  it("per-family year follows the level on screen", () => {
    expect(yearFor(f("d_train"), "h1")).toBe("2024");
    expect(yearFor(f("d_train"), "bu")).toBe("2025");
    expect(yearFor(f("pop"), "h1")).toBe("2025");
    expect(yearFor(byId("elev_med"), "gm")).toBe("2020-2022");
  });

  it("Leefbaarometer uses official classes with labels, diverging around the middle", () => {
    const lbm = f("lbm");
    const s = scaleFor(lbm, "bu", {});
    expect(s.kind).toBe("classes");
    expect(lbm.class_labels!.length).toBe(lbm.breaks!.length + 1);
    expect(classLabelFor(lbm, 1, "nl")).toBe("Zeer onvoldoende");
    expect(classLabelFor(lbm, 9, "en")).toBe("Excellent");
    expect(classLabelFor(byId("density"), 100, "en")).toBeNull();
    if (s.kind !== "classes") return;
    // plum-to-green score palette, not the water blues of elevation
    expect(s.base).toBe(SCORE[0]);
  });
});
