import { describe, expect, it } from "vitest";
import { prefetchPlan, type Plan, type PrefetchItem } from "./prefetchPlan";

const ALL = ["h81", "h9", "h1", "gm", "wk", "bu"];
const layers = [
  { id: "pop", levels: ALL },
  { id: "density", levels: ALL },
  { id: "income", levels: ALL },
  { id: "p_solar", levels: ["gm", "wk", "bu"] },
];
const isHex = (l: string) => l.startsWith("h");
const show = (items: PrefetchItem[]) =>
  items.map((i) => (i.kind === "values" ? `${i.level}/${i.layer}` : `${i.kind}:${i.level}`));
const both = (p: Plan) => ({ levels: show(p.levels), layers: show(p.layers) });

describe("prefetchPlan", () => {
  it("other layers of the levels on screen in list order on one queue; the active layer elsewhere on the other", () => {
    const plan = both(
      prefetchPlan({
        layer: "density",
        layers,
        drawn: ["h81", "h9", "h1"],
        onScreen: ["h9", "h1"],
        adjacent: [],
        otherMode: ["gm", "wk", "bu"],
        isHex,
        hexMode: true,
      }),
    );
    expect(plan.layers).toEqual(["h9/pop", "h1/pop", "h9/income", "h1/income"]);
    expect(plan.levels).toEqual([
      "ids:h9",
      "sparse:h9",
      "h9/density",
      "prepare:h9",
      "ids:h1",
      "sparse:h1",
      "h1/density",
      "prepare:h1",
      // then the rest of the active layer, this mode first
      "ids:h81",
      "sparse:h81",
      "h81/density",
      "gm/density",
      "wk/density",
      "bu/density",
    ]);
  });

  it("adjacent levels: their active layer right after the levels on screen, their other layers after those on screen", () => {
    const plan = both(
      prefetchPlan({
        layer: "income",
        layers,
        drawn: ["gm", "wk", "bu"],
        onScreen: ["wk"],
        adjacent: ["gm", "bu"],
        otherMode: ["h81", "h9", "h1"],
        isHex,
        hexMode: false,
      }),
    );
    expect(plan.levels.slice(0, 3)).toEqual(["wk/income", "gm/income", "bu/income"]);
    // other mode last, no polygons outside hexes mode
    expect(plan.levels.slice(3)).toEqual(["ids:h81", "sparse:h81", "h81/income", "ids:h9", "sparse:h9", "h9/income", "ids:h1", "sparse:h1", "h1/income"]);
    expect(plan.layers).toEqual(["wk/pop", "wk/density", "wk/p_solar", "gm/pop", "bu/pop", "gm/density", "bu/density", "gm/p_solar", "bu/p_solar"]);
    const all = [...plan.levels, ...plan.layers];
    expect(all.some((s) => s.startsWith("prepare:"))).toBe(false);
    expect(new Set(all).size).toBe(all.length);
  });

  it("skips layers a level does not have", () => {
    const plan = both(
      prefetchPlan({
        layer: "pop",
        layers,
        drawn: ["h81", "h9", "h1"],
        onScreen: ["h81"],
        adjacent: ["h9"],
        otherMode: [],
        isHex,
        hexMode: true,
      }),
    );
    expect([...plan.levels, ...plan.layers].some((s) => s.includes("p_solar"))).toBe(false);
  });
});
