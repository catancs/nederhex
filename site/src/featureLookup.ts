import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";

/**
 * Reading one place's properties straight from the tile archive, for a
 * shared link whose selected place is not on screen (the map positioned
 * elsewhere, or at a zoom where that level is not drawn). MapLibre only
 * exposes features of tiles it has loaded for the current view.
 */

/** Lowest zoom at which each source-layer is in the archive (pipeline export.ZOOMS). */
export const TILE_MINZOOM: Record<string, number> = { h81: 4, h9: 7, h1: 9, gm: 4, wk: 8, bu: 11 };

/** Hex area per level in km² (pipeline config.LEVELS_HEX). */
const HEX_KM2: Record<string, number> = { h81: 81, h9: 9, h1: 1 };

// EPSG:3035 (ETRS89 LAEA Europe) on GRS80; EPSG Guidance Note 7-2, 1.3.11.
const A = 6378137;
const F = 1 / 298.257222101;
const E2 = 2 * F - F * F;
const E = Math.sqrt(E2);
const LAT0 = (52 * Math.PI) / 180;
const LON0 = (10 * Math.PI) / 180;
const FE = 4321000;
const FN = 3210000;
const qOf = (phi: number) => {
  const s = Math.sin(phi);
  return (1 - E2) * (s / (1 - E2 * s * s) - (1 / (2 * E)) * Math.log((1 - E * s) / (1 + E * s)));
};
const QP = qOf(Math.PI / 2);
const BETA0 = Math.asin(qOf(LAT0) / QP);
const RQ = A * Math.sqrt(QP / 2);
const D = (A * Math.cos(LAT0)) / Math.sqrt(1 - E2 * Math.sin(LAT0) ** 2) / (RQ * Math.cos(BETA0));

/** EPSG:3035 easting/northing (metres) to [lon, lat] in degrees. */
export function laeaToLonLat(x: number, y: number): [number, number] {
  const dx = x - FE;
  const dy = y - FN;
  const rho = Math.hypot(dx / D, D * dy);
  if (rho === 0) return [(LON0 * 180) / Math.PI, (LAT0 * 180) / Math.PI];
  const c = 2 * Math.asin(rho / (2 * RQ));
  const beta = Math.asin(Math.cos(c) * Math.sin(BETA0) + (D * dy * Math.sin(c) * Math.cos(BETA0)) / rho);
  const lon = LON0 + Math.atan2(dx * Math.sin(c), D * rho * Math.cos(BETA0) * Math.cos(c) - D * D * dy * Math.sin(BETA0) * Math.sin(c));
  const e4 = E2 * E2;
  const e6 = e4 * E2;
  const lat =
    beta +
    (E2 / 3 + (31 * e4) / 180 + (517 * e6) / 5040) * Math.sin(2 * beta) +
    ((23 * e4) / 360 + (251 * e6) / 3780) * Math.sin(4 * beta) +
    ((761 * e6) / 45360) * Math.sin(6 * beta);
  return [(lon * 180) / Math.PI, (lat * 180) / Math.PI];
}

/** Centre [lon, lat] of a hex id `{level}_{q}_{r}` (pipeline hexgrid.centers), or null. */
export function hexCentre(id: string): [number, number] | null {
  const m = /^(h81|h9|h1)_(-?\d+)_(-?\d+)$/.exec(id);
  if (!m) return null;
  const s = Math.sqrt((2 * HEX_KM2[m[1]] * 1e6) / (3 * Math.sqrt(3)));
  const q = Number(m[2]);
  const r = Number(m[3]);
  return laeaToLonLat(1.5 * s * q, Math.sqrt(3) * s * (r + q / 2));
}

/** Web Mercator tile [x, y] holding a point at zoom z. */
export function tileAt(lon: number, lat: number, z: number): [number, number] {
  const n = 2 ** z;
  const s = Math.sin((lat * Math.PI) / 180);
  const x = Math.floor(((lon + 180) / 360) * n);
  const y = Math.floor((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n);
  return [Math.min(n - 1, Math.max(0, x)), Math.min(n - 1, Math.max(0, y))];
}

/** Tiles to try for a place: the one at its centre first, then those at its bbox corners. */
export function candidateTiles(
  level: string,
  id: string,
  bbox?: [number, number, number, number] | null,
): [number, number, number][] {
  const z = TILE_MINZOOM[level];
  if (z === undefined) return [];
  const pts: [number, number][] = [];
  const hc = hexCentre(id);
  if (hc) pts.push(hc);
  if (bbox) {
    const [w, s, e, n] = bbox;
    pts.push([(w + e) / 2, (s + n) / 2], [w, s], [e, s], [w, n], [e, n]);
  }
  const seen = new Set<string>();
  const out: [number, number, number][] = [];
  for (const [lon, lat] of pts) {
    const [x, y] = tileAt(lon, lat, z);
    const k = `${x}/${y}`;
    if (!seen.has(k)) {
      seen.add(k);
      out.push([z, x, y]);
    }
  }
  return out;
}

/** Properties of the feature `id` in source-layer `level` of a decoded MVT, or null. */
export function findInTile(data: ArrayBuffer | Uint8Array, level: string, id: string): Record<string, unknown> | null {
  const tile = new VectorTile(new Pbf(data instanceof Uint8Array ? data : new Uint8Array(data)));
  const layer = tile.layers[level];
  if (!layer) return null;
  for (let i = 0; i < layer.length; i++) {
    const props = layer.feature(i).properties;
    if (String(props.id) === id) return props;
  }
  return null;
}

/** Look a place up through a tile getter (PMTiles.getZxy). */
export async function lookupFeature(
  getZxy: (z: number, x: number, y: number) => Promise<{ data: ArrayBuffer } | undefined>,
  level: string,
  id: string,
  bbox?: [number, number, number, number] | null,
): Promise<Record<string, unknown> | null> {
  for (const [z, x, y] of candidateTiles(level, id, bbox)) {
    try {
      const res = await getZxy(z, x, y);
      if (!res) continue;
      const props = findInTile(res.data, level, id);
      if (props) return props;
    } catch {
      // a missing or unreadable tile: try the next candidate
    }
  }
  return null;
}

/**
 * Bounded retries for off-screen lookups: at most `max` attempts per place,
 * one in flight at a time. After the last failure the caller shows a neutral
 * "zoom in" state instead of an endless spinner.
 */
export class LookupAttempts {
  private tries = new Map<string, number>();
  private busy = new Set<string>();
  private ok = new Set<string>();
  constructor(private readonly max = 3) {}
  /** True (and counts an attempt) when another attempt may start now. */
  begin(key: string): boolean {
    if (this.busy.has(key) || this.ok.has(key) || this.exhausted(key)) return false;
    this.busy.add(key);
    this.tries.set(key, (this.tries.get(key) ?? 0) + 1);
    return true;
  }
  fail(key: string): void {
    this.busy.delete(key);
  }
  done(key: string): void {
    this.busy.delete(key);
    this.ok.add(key);
  }
  exhausted(key: string): boolean {
    return !this.busy.has(key) && (this.tries.get(key) ?? 0) >= this.max;
  }
}
