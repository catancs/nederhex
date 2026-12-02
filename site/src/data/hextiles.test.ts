import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { describe, expect, it } from "vitest";
import { hexPolygon } from "./hexgeom";
import { hexTile, prepareHexLevel, tileOf } from "./hextiles";

const ids = new Int16Array([461, 95, 494, 99, 470, 99, 471, 99]);
const level = prepareHexLevel("h81", ids);

const decode = (bytes: Uint8Array) => new VectorTile(new Pbf(bytes));

describe("hex vector tiles", () => {
  it("encodes the hexes that touch a tile as MVT polygons with id = index", () => {
    // the tile holding hex 2 (h81_470_99) at z9
    const [lon, lat] = hexPolygon("h81", 470, 99)[0];
    const [x, y] = tileOf(lon, lat, 9);
    const t = decode(hexTile(level, "h81", 9, x, y));
    const layer = t.layers.h81;
    expect(layer).toBeDefined();
    expect(layer.extent).toBe(4096);
    const got = new Set<number>();
    for (let i = 0; i < layer.length; i++) {
      const f = layer.feature(i);
      expect(f.type).toBe(3);
      expect(Object.keys(f.properties)).toEqual([]);
      got.add(Number(f.id));
    }
    expect(got.has(2)).toBe(true);
    expect(got.has(0)).toBe(false); // far away in Zeeland
  });

  it("geometry round-trips to the hex polygon within a tile unit", () => {
    const z = 8;
    const ring = hexPolygon("h81", 470, 99);
    const [x, y] = tileOf(ring[0][0], ring[0][1], z);
    const layer = decode(hexTile(level, "h81", z, x, y)).layers.h81;
    let found = false;
    for (let i = 0; i < layer.length; i++) {
      const f = layer.feature(i);
      if (Number(f.id) !== 2) continue;
      found = true;
      const gj = f.toGeoJSON(x, y, z) as unknown as { geometry: { type: string; coordinates: [number, number][][] } };
      expect(gj.geometry.type).toBe("Polygon");
      const pts = gj.geometry.coordinates[0];
      expect(pts.length).toBe(7);
      // every decoded vertex is one of the hex's vertices (order may be reversed for winding)
      const tol = 360 / 2 ** z / 4096; // one tile unit in degrees of longitude
      for (const [plon, plat] of pts) {
        const near = ring.some(([a, b]) => Math.abs(a - plon) < 2 * tol && Math.abs(b - plat) < 2 * tol);
        expect(near).toBe(true);
      }
    }
    expect(found).toBe(true);
  });

  it("exterior rings are clockwise in tile coordinates (MVT 2.1)", () => {
    const ring = hexPolygon("h81", 470, 99);
    const [x, y] = tileOf(ring[0][0], ring[0][1], 10);
    const layer = decode(hexTile(level, "h81", 10, x, y)).layers.h81;
    for (let i = 0; i < layer.length; i++) {
      const g = layer.feature(i).loadGeometry()[0];
      let area = 0;
      for (let k = 0; k < g.length - 1; k++) area += g[k].x * g[k + 1].y - g[k + 1].x * g[k].y;
      expect(area).toBeGreaterThan(0);
    }
  });

  it("an empty tile is an empty buffer", () => {
    expect(hexTile(level, "h81", 9, 0, 0).byteLength).toBe(0);
  });
});
