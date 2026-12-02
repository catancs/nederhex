import { createPropertyExpression, latest } from "@maplibre/maplibre-gl-style-spec";
import { describe, expect, it } from "vitest";
import { BANDS, crossfadeOpacity, hexLayerZoom, levelAt } from "./bands";

type Spec = Parameters<typeof createPropertyExpression>[1];
const spec = (latest as unknown as { paint_fill: Record<string, Spec> }).paint_fill["fill-opacity"];

function opacityAt(level: "h81" | "h9" | "h1", base: number, zoom: number): number {
  const e = crossfadeOpacity(level, base);
  if (typeof e === "number") return e;
  const r = createPropertyExpression(e as never, spec);
  if (r.result !== "success") throw new Error(JSON.stringify(r.value));
  // camera-only: evaluated at the exact zoom (a feature-dependent expression would be
  // interpolated between integer zooms by MapLibre and smear the fade over a whole zoom)
  expect(r.value.kind).toBe("camera");
  const { minzoom, maxzoom } = hexLayerZoom(level);
  if (zoom < minzoom || zoom >= maxzoom) return 0; // layer hidden outside its zoom range
  return r.value.evaluate({ zoom }) as number;
}

describe("hex level crossfade", () => {
  it("test_crossfade_opacity: adjacent hex levels overlap by 0.5 zoom around each band edge", () => {
    const b = 0.86;
    // h81 -> h9 at 7.5: the finer level fades in under the edge, the coarser fades out over it
    expect(opacityAt("h81", b, 7.0)).toBeCloseTo(b);
    expect(opacityAt("h81", b, 7.5)).toBeCloseTo(b);
    expect(opacityAt("h81", b, 7.625)).toBeCloseTo(b / 2);
    expect(opacityAt("h81", b, 7.75)).toBe(0);
    expect(opacityAt("h9", b, 7.2)).toBe(0);
    expect(opacityAt("h9", b, 7.25)).toBeCloseTo(0);
    expect(opacityAt("h9", b, 7.375)).toBeCloseTo(b / 2);
    expect(opacityAt("h9", b, 7.5)).toBeCloseTo(b);
    // h9 -> h1 at 10
    expect(opacityAt("h9", b, 10)).toBeCloseTo(b);
    expect(opacityAt("h9", b, 10.125)).toBeCloseTo(b / 2);
    expect(opacityAt("h9", b, 10.25)).toBe(0);
    expect(opacityAt("h1", b, 9.7)).toBe(0);
    expect(opacityAt("h1", b, 9.875)).toBeCloseTo(b / 2);
    expect(opacityAt("h1", b, 10)).toBeCloseTo(b);
    expect(opacityAt("h1", b, 13)).toBeCloseTo(b);
    // at every zoom some level is fully drawn, and the overlap is exactly 0.5 zoom
    for (let z = 5; z <= 14; z += 0.05) {
      const full = (["h81", "h9", "h1"] as const).some((l) => Math.abs(opacityAt(l, b, z) - b) < 1e-9);
      expect(full, `z${z.toFixed(2)}`).toBe(true);
    }
    expect(hexLayerZoom("h9")).toEqual({ minzoom: 7.25, maxzoom: 10.25 });
  });

  it("the coloured level for picking, legend and card keeps the sharp band edges", () => {
    expect(levelAt("hexes", 7.49)).toBe("h81");
    expect(levelAt("hexes", 7.5)).toBe("h9");
    expect(BANDS.h9).toEqual({ min: 7.5, max: 10 });
  });
});
