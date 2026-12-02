import { describe, expect, it } from "vitest";
import fixture from "../test-fixtures/v2/hex-polygons.json";
import { buildHexCollection, hexCentre, hexPolygon } from "./hexgeom";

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

  it("hexCentre is the centre of hexPolygon", () => {
    const c = hexCentre("h81_461_95")!;
    const ring = hexPolygon("h81", 461, 95).slice(0, 6);
    const mean = ring.reduce((a, p) => [a[0] + p[0] / 6, a[1] + p[1] / 6], [0, 0]);
    expect(Math.abs(mean[0] - c[0])).toBeLessThan(1e-3);
    expect(Math.abs(mean[1] - c[1])).toBeLessThan(1e-3);
  });

  it("hexCentre matches pyproj for EPSG:3035 hex centres", () => {
    // pyproj EPSG:3035 -> EPSG:4326 of pipeline hexgrid.centers for these ids
    const CENTRES: [string, number, number][] = [
      ["h81_461_95", 3.40166, 51.255504],
      ["h81_494_99", 7.253532, 53.192883],
      ["h9_1442_287", 5.67206, 52.276119],
      ["h1_4146_863", 3.352745, 51.315717],
      ["h1_4328_726", 5.819965, 50.985434],
      ["h1_4444_891", 7.226325, 53.182599],
    ];
    for (const [id, lon, lat] of CENTRES) {
      const c = hexCentre(id)!;
      expect(c[0], id).toBeCloseTo(lon, 5);
      expect(c[1], id).toBeCloseTo(lat, 5);
    }
    expect(hexCentre("gm_1_2")).toBeNull();
  });
});
