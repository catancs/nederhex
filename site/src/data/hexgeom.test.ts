import { describe, expect, it } from "vitest";
import fixture from "../test-fixtures/v2/hex-polygons.json";
import { buildHexCollection, hexCentre, hexesInBox, hexPolygon } from "./hexgeom";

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

describe("hexesInBox", () => {
  // a block of h1 hexes around Utrecht, from the centre's axial position
  const s = Math.sqrt((2 * 1e6) / (3 * Math.sqrt(3)));
  const ids: number[] = [];
  const q0 = Math.round(3_988_000 / (1.5 * s));
  const r0 = Math.round(3_250_000 / (Math.sqrt(3) * s) - q0 / 2);
  for (let dq = -60; dq <= 60; dq++) for (let dr = -60; dr <= 60; dr++) ids.push(q0 + dq, r0 + dr);
  const arr = Int16Array.from(ids);

  it("includes every hex with a vertex in the box and leaves far hexes out", () => {
    const n = arr.length >> 1;
    const ring0 = hexPolygon("h1", arr[0], arr[1]);
    const ringN = hexPolygon("h1", arr[2 * (n - 1)], arr[2 * (n - 1) + 1]);
    // a box in the middle of the block
    const lons = [...ring0, ...ringN].map((p) => p[0]);
    const lats = [...ring0, ...ringN].map((p) => p[1]);
    const midLon = (Math.min(...lons) + Math.max(...lons)) / 2;
    const midLat = (Math.min(...lats) + Math.max(...lats)) / 2;
    const box: [number, number, number, number] = [midLon - 0.05, midLat - 0.03, midLon + 0.05, midLat + 0.03];
    const got = new Set(hexesInBox("h1", arr, box));
    expect(got.size).toBeGreaterThan(50);
    expect(got.size).toBeLessThan(n / 4);
    let touching = 0;
    for (let i = 0; i < n; i++) {
      const ring = hexPolygon("h1", arr[2 * i], arr[2 * i + 1]);
      const inside = ring.some(([lon, lat]) => lon >= box[0] && lon <= box[2] && lat >= box[1] && lat <= box[3]);
      if (inside) {
        touching++;
        expect(got.has(i), `hex ${i}`).toBe(true);
      }
      const far = ring.every(([lon, lat]) => lon < box[0] - 0.03 || lon > box[2] + 0.03 || lat < box[1] - 0.02 || lat > box[3] + 0.02);
      if (far) expect(got.has(i), `far hex ${i}`).toBe(false);
    }
    expect(touching).toBeGreaterThan(50);
  });
});
