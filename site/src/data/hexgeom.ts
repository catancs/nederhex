import { laeaToLonLat, lonLatToLaea } from "../geo/laea";

/**
 * Hexagon polygons from axial (q, r), matching pipeline/nederhex/hexgrid.py:
 * flat-top axial grid in EPSG:3035 with origin (0, 0), circumradius s from the
 * level's area, centre x = 1.5 s q, y = sqrt(3) s (r + q / 2), vertices at
 * 0, 60, ..., 300 degrees from the centre, ring closed by repeating the first.
 * Pure (no DOM, no MapLibre) so the worker can import it.
 */

/** Hex area per level in km² (pipeline config.LEVELS_HEX). */
export const HEX_KM2: Record<string, number> = { h81: 81, h9: 9, h1: 1 };

/** Circumradius in metres of a level's hexes (hexgrid.hex_size_for_area). */
export function hexSize(level: string): number {
  const km2 = HEX_KM2[level];
  if (km2 === undefined) throw new Error(`not a hex level: ${level}`);
  return Math.sqrt((2 * km2 * 1e6) / (3 * Math.sqrt(3)));
}

const SQRT3 = Math.sqrt(3);
const COS = [0, 1, 2, 3, 4, 5].map((k) => Math.cos((k * 60 * Math.PI) / 180));
const SIN = [0, 1, 2, 3, 4, 5].map((k) => Math.sin((k * 60 * Math.PI) / 180));

/** Centre [lon, lat] of a hex id `{level}_{q}_{r}` (pipeline hexgrid.centers), or null. */
export function hexCentre(id: string): [number, number] | null {
  const m = /^(h81|h9|h1)_(-?\d+)_(-?\d+)$/.exec(id);
  if (!m) return null;
  const s = hexSize(m[1]);
  const q = Number(m[2]);
  const r = Number(m[3]);
  return laeaToLonLat(1.5 * s * q, SQRT3 * s * (r + q / 2));
}

/**
 * Indices of the hexes of a level (ids as Int16 (q, r) pairs) whose polygon
 * may touch a [west, south, east, north] lon/lat box: the box is projected to
 * EPSG:3035 (corners and edge midpoints), widened by one circumradius, and
 * each hex centre is tested there. Cheap (no per-hex projection), and errs
 * on the side of including a hex.
 */
export function hexesInBox(level: string, ids: Int16Array, box: [number, number, number, number]): number[] {
  const [w, s, e, n] = box;
  const mx = (w + e) / 2;
  const my = (s + n) / 2;
  const pts = [
    [w, s], [e, s], [w, n], [e, n],
    [mx, s], [mx, n], [w, my], [e, my],
  ].map(([lon, lat]) => lonLatToLaea(lon, lat));
  const size = hexSize(level);
  const pad = size * 1.05;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) {
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  x0 -= pad;
  y0 -= pad;
  x1 += pad;
  y1 += pad;
  const out: number[] = [];
  const kx = 1.5 * size;
  const ky = SQRT3 * size;
  for (let i = 0, k = ids.length >> 1; i < k; i++) {
    const q = ids[2 * i];
    const cx = kx * q;
    if (cx < x0 || cx > x1) continue;
    const cy = ky * (ids[2 * i + 1] + q / 2);
    if (cy >= y0 && cy <= y1) out.push(i);
  }
  return out;
}

/** Number of doubles per hex in a ring buffer: 7 vertices (closed) x 2. */
export const RING_STRIDE = 14;

/** Closed lon/lat ring (7 vertices) of hex (q, r) of a level. */
export function hexPolygon(level: string, q: number, r: number): [number, number][] {
  const out = new Float64Array(RING_STRIDE);
  writeRing(out, 0, hexSize(level), q, r);
  const ring: [number, number][] = [];
  for (let k = 0; k < 7; k++) ring.push([out[2 * k], out[2 * k + 1]]);
  return ring;
}

function writeRing(out: Float64Array, at: number, s: number, q: number, r: number): void {
  const cx = 1.5 * s * q;
  const cy = SQRT3 * s * (r + q / 2);
  for (let k = 0; k < 6; k++) {
    const [lon, lat] = laeaToLonLat(cx + s * COS[k], cy + s * SIN[k]);
    out[at + 2 * k] = lon;
    out[at + 2 * k + 1] = lat;
  }
  out[at + 12] = out[at];
  out[at + 13] = out[at + 1];
}

/**
 * The heavy part (projection), run in the worker: one closed ring per hex,
 * RING_STRIDE doubles each, for ids as Int16 (q, r) pairs.
 */
export function buildHexRings(level: string, ids: Int16Array): Float64Array {
  const n = ids.length >> 1;
  const s = hexSize(level);
  const out = new Float64Array(n * RING_STRIDE);
  for (let i = 0; i < n; i++) writeRing(out, i * RING_STRIDE, s, ids[2 * i], ids[2 * i + 1]);
  return out;
}

export interface HexFeature {
  type: "Feature";
  id: number;
  properties: Record<string, never>;
  geometry: { type: "Polygon"; coordinates: [number, number][][] };
}
export interface HexCollection {
  type: "FeatureCollection";
  features: HexFeature[];
}

/** GeoJSON from a ring buffer; feature `id` = index in the level's id list. */
export function assembleCollection(rings: Float64Array): HexCollection {
  const n = rings.length / RING_STRIDE;
  const features: HexFeature[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const at = i * RING_STRIDE;
    const ring: [number, number][] = new Array(7);
    for (let k = 0; k < 7; k++) ring[k] = [rings[at + 2 * k], rings[at + 2 * k + 1]];
    features[i] = { type: "Feature", id: i, properties: {}, geometry: { type: "Polygon", coordinates: [ring] } };
  }
  return { type: "FeatureCollection", features };
}

/** Hex polygons for a level's ids (Int16 q, r pairs), feature `id` = index. */
export function buildHexCollection(level: string, ids: Int16Array): HexCollection {
  return assembleCollection(buildHexRings(level, ids));
}
