import { describe, expect, it } from "vitest";
import fixture from "../test-fixtures/v2/hex-polygons.json";
import { hexCentre } from "../featureLookup";
import { buildHexCollection, hexPolygon } from "./hexgeom";

const parse = (id: string) => {
  const [level, q, r] = id.split("_");
  return { level, q: Number(q), r: Number(r) };
};

describe("hexgeom", () => {
  it("test_hex_polygon_matches_pipeline: rings equal pipeline hexgrid.polygons + pyproj within 1e-7 deg", () => {
    expect(fixture.hexes.length).toBe(5);
    for (const h of fixture.hexes) {
      const { level, q, r } = parse(h.id);
      const ring = hexPolygon(level, q, r);
      expect(ring.length, h.id).toBe(h.ring.length);
      ring.forEach(([lon, lat], k) => {
        expect(Math.abs(lon - h.ring[k][0]), `${h.id} v${k} lon`).toBeLessThan(1e-7);
        expect(Math.abs(lat - h.ring[k][1]), `${h.id} v${k} lat`).toBeLessThan(1e-7);
      });
      // closed ring: last vertex repeats the first exactly
      expect(ring[ring.length - 1]).toEqual(ring[0]);
    }
  });

  it("buildHexCollection: numeric id = index, rings from hexPolygon", () => {
    const ids = new Int16Array([461, 95, 470, -1]);
    const fc = buildHexCollection("h81", ids);
    expect(fc.type).toBe("FeatureCollection");
    expect(fc.features.length).toBe(2);
    expect(fc.features.map((f) => f.id)).toEqual([0, 1]);
    expect(fc.features[1].geometry.type).toBe("Polygon");
    expect(fc.features[1].geometry.coordinates[0]).toEqual(hexPolygon("h81", 470, -1));
  });

  it("re-exported EPSG:3035 inverse still serves featureLookup.hexCentre", () => {
    const c = hexCentre("h81_461_95")!;
    const ring = hexPolygon("h81", 461, 95).slice(0, 6);
    const mean = ring.reduce((a, p) => [a[0] + p[0] / 6, a[1] + p[1] / 6], [0, 0]);
    expect(Math.abs(mean[0] - c[0])).toBeLessThan(1e-3);
    expect(Math.abs(mean[1] - c[1])).toBeLessThan(1e-3);
  });
});
