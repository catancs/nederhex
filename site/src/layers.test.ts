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

import { Color, createPropertyExpression, latest } from "@maplibre/maplibre-gl-style-spec";
import { classIndex, edgeColour, fillColour, fillColourAll, nodataOpacity, rangeOpacity, sparseColour, SPARSE_COLOUR, TRANSPARENT } from "./layers";

type Spec = Parameters<typeof createPropertyExpression>[1];
const paint = (kind: "fill" | "line", prop: string) => (latest as unknown as Record<string, Record<string, Spec>>)[`paint_${kind}`][prop];

/** Compiles an expression for a paint property like MapLibre does, failing the test on a parse error. */
function compile(expr: unknown, kind: "fill" | "line", prop: string) {
  const r = createPropertyExpression(expr as never, paint(kind, prop));
  if (r.result !== "success") throw new Error(JSON.stringify(r.value));
  return r.value;
}
const evalAt = (e: ReturnType<typeof compile>, state: Record<string, unknown>, zoom = 8) =>
  e.evaluate({ zoom }, { type: 1, properties: {}, geometry: [] } as never, state as never);
const same = (a: unknown, b: string) => expect(String(a)).toBe(String(Color.parse(b)));

describe("feature-state paint", () => {
  it("test_fill_expression_feature_state: colour from feature-state v where k == 0, transparent otherwise", () => {
    const density = byId("density");
    const e = compile(fillColour(density, "h1", stats), "fill", "fill-color");
    // feature-state only: no zoom dependence, so MapLibre never interpolates it between integer zooms
    expect(e.kind).toBe("source");
    const scale = scaleFor(density, "h1", stats);
    for (const v of [10, 300, 2500, 6000, 9000]) same(evalAt(e, { v, k: 0 }), colourFor(scale, v));
    same(evalAt(e, { v: null, k: 1 }), TRANSPARENT);
    same(evalAt(e, { v: null, k: 2 }), TRANSPARENT);
    same(evalAt(e, {}), TRANSPARENT); // values not loaded yet: nothing drawn
    // fixed classes (step expression) and the flat fallback compile too
    same(evalAt(compile(fillColour(byId("elev_med"), "h1", {}), "fill", "fill-color"), { v: 3, k: 0 }), colourFor(scaleFor(byId("elev_med"), "h1", {}), 3));
    same(evalAt(compile(fillColour(byId("pop"), "h1", stats), "fill", "fill-color"), { v: 3, k: 0 }), colourFor(scaleFor(byId("pop"), "h1", stats), 3));
  });

  it("one fill-color for every layer of a level: the branch picked by feature state l is that layer's own scale", () => {
    const ids = ["density", "elev_med", "pop"];
    const branches = ids.map((id, i) => ({ layer: byId(id), index: 10 + i, tol: i === 1 ? 0.05 : 0 }));
    const all = fillColourAll(branches, "h1", stats) as unknown as unknown[];
    // each branch is exactly the single-layer expression: same colours on the same GPU path
    const match = all[2] as unknown[];
    expect(match[0]).toBe("match");
    branches.forEach((b, i) => {
      expect(match[2 + 2 * i]).toBe(b.index);
      expect(match[3 + 2 * i]).toEqual(fillExpression(b.layer, "h1", stats, b.tol));
    });
    const e = compile(all, "fill", "fill-color");
    expect(e.kind).toBe("source");
    for (const [i, id] of ids.entries()) {
      const scale = scaleFor(byId(id), "h1", stats);
      for (const v of [3, 10, 300, 2500]) same(evalAt(e, { v, k: 0, l: 10 + i }), colourFor(scale, v, i === 1 ? 0.05 : 0));
    }
    same(evalAt(e, { v: 300, k: 1, l: 10 }), TRANSPARENT);
    same(evalAt(e, { v: 300, k: 0, l: 99 }), TRANSPARENT); // a layer without a branch draws nothing
    same(evalAt(e, { v: 300, k: 0 }), TRANSPARENT);
    same(evalAt(e, {}), TRANSPARENT);
    same(evalAt(compile(fillColourAll([], "h1", stats), "fill", "fill-color"), { v: 3, k: 0, l: 0 }), TRANSPARENT);
  });

  it("sparse colour, hatch opacity and hex edges follow the kind", () => {
    const sp = compile(sparseColour, "fill", "fill-color");
    same(evalAt(sp, { v: null, k: 2 }), SPARSE_COLOUR);
    same(evalAt(sp, { v: 5, k: 0 }), TRANSPARENT);
    same(evalAt(sp, { v: null, k: 1 }), TRANSPARENT);
    const hatch = compile(nodataOpacity, "fill", "fill-opacity");
    expect(evalAt(hatch, { v: null, k: 1 })).toBe(0.9);
    expect(evalAt(hatch, { v: null, k: 2 })).toBe(0);
    expect(evalAt(hatch, { v: 4, k: 0 })).toBe(0);
    expect(evalAt(hatch, {})).toBe(0);
    // pending: the old layer's hatch is hidden until the new values unset p
    expect(evalAt(hatch, { v: null, k: 1, p: true })).toBe(0);
    expect(evalAt(hatch, { v: null, k: 1, p: false })).toBe(0.9);
    const edge = compile(edgeColour, "line", "line-color");
    same(evalAt(edge, { v: 4, k: 0 }), "#f7f8f6");
    same(evalAt(edge, { v: null, k: 1 }), "#f7f8f6");
    same(evalAt(edge, {}), TRANSPARENT);
  });

  it("range outline from feature-state (legend hover), with the class tolerance", () => {
    const e = compile(rangeOpacity({ min: 10, max: 20 }, 0.05), "line", "line-opacity");
    expect(evalAt(e, { v: 9.9, k: 0 })).toBe(0);
    expect(evalAt(e, { v: 9.96, k: 0 })).toBe(1); // 10 minus float error
    expect(evalAt(e, { v: 15, k: 0 })).toBe(1);
    expect(evalAt(e, { v: 19.96, k: 0 })).toBe(0);
    expect(evalAt(e, { v: null, k: 1 })).toBe(0);
    // with a layer index, only places holding that layer's values are outlined
    const g = compile(rangeOpacity({ min: 10, max: 20 }, 0.05, 4), "line", "line-opacity");
    expect(evalAt(g, { v: 15, k: 0, l: 4 })).toBe(1);
    expect(evalAt(g, { v: 15, k: 0, l: 3 })).toBe(0);
    expect(evalAt(g, { v: 15, k: 0 })).toBe(0);
  });
});

describe("class tolerance (quantised values carry float error)", () => {
  const lbm = (v2 as unknown as LayersFile).layers.find((l) => l.id === "lbm")!;
  const step = 0.001;
  // value = offset + code * step lands just under the 4.28 break in doubles
  const offset = 3.3;
  const code = 980;
  const onBreak = offset + code * step;

  it("a value exactly on a break gets the upper class as before", () => {
    expect(onBreak).toBeLessThan(4.28); // the float error this guards against
    const exact = classIndex(lbm, 4.28);
    expect(classIndex(lbm, onBreak, step / 2)).toBe(exact);
    expect(classIndex(lbm, onBreak)).toBe(exact - 1); // without tolerance it would drop a class
    // a real value one step below stays in the lower class
    expect(classIndex(lbm, 4.279, step / 2)).toBe(exact - 1);
    const scale = scaleFor(lbm, "bu", {});
    expect(colourFor(scale, onBreak, step / 2)).toBe(colourFor(scale, 4.28));
    expect(colourFor(scale, onBreak)).not.toBe(colourFor(scale, 4.28));
    expect(classLabelFor(lbm, onBreak, "en", step / 2)).toBe(classLabelFor(lbm, 4.28, "en"));
    // the map's step expression agrees
    const e = compile(fillColour(lbm, "bu", {}, step / 2), "fill", "fill-color");
    same(evalAt(e, { v: onBreak, k: 0 }), colourFor(scale, 4.28));
    same(evalAt(e, { v: 4.279, k: 0 }), colourFor(scale, 4.279));
  });
});
