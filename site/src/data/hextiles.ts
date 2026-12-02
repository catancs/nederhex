import { buildHexRings, RING_STRIDE } from "./hexgeom";

/**
 * Hexagon vector tiles built on demand (in the geometry worker). The map
 * draws hex levels from a vector source whose tiles come from a MapLibre
 * protocol (`nxhex://<level>/{z}/{x}/{y}`) answered with these bytes, so the
 * main thread never holds or serialises the hex polygons: it only relays an
 * ArrayBuffer per tile. Each tile is a Mapbox Vector Tile with one layer named
 * after the level; features carry only an id (= index in the level's id
 * list, the key of the values and of MapLibre feature state) and one polygon.
 */

/** A level's hexes in Web Mercator world units (0..1), ready for tiling. */
export interface HexLevelGeom {
  n: number;
  /** 6 vertices x (x, y) per hex. */
  merc: Float64Array;
  /** [minx, miny, maxx, maxy] per hex. */
  bbox: Float64Array;
}

const EXTENT = 4096;
/** Hexes this far outside the tile (in tile units) are still written, so seams never show. */
const BUFFER = 128;

const mercX = (lon: number) => (lon + 180) / 360;
const mercY = (lat: number) => {
  const s = Math.sin((lat * Math.PI) / 180);
  return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
};

/** Web Mercator tile [x, y] holding a point at zoom z. */
export function tileOf(lon: number, lat: number, z: number): [number, number] {
  const n = 2 ** z;
  return [Math.floor(mercX(lon) * n), Math.floor(mercY(lat) * n)];
}

export function prepareHexLevel(level: string, ids: Int16Array): HexLevelGeom {
  const rings = buildHexRings(level, ids);
  const n = ids.length >> 1;
  const merc = new Float64Array(n * 12);
  const bbox = new Float64Array(n * 4);
  for (let i = 0; i < n; i++) {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let k = 0; k < 6; k++) {
      const x = mercX(rings[i * RING_STRIDE + 2 * k]);
      const y = mercY(rings[i * RING_STRIDE + 2 * k + 1]);
      merc[i * 12 + 2 * k] = x;
      merc[i * 12 + 2 * k + 1] = y;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    bbox[i * 4] = x0;
    bbox[i * 4 + 1] = y0;
    bbox[i * 4 + 2] = x1;
    bbox[i * 4 + 3] = y1;
  }
  return { n, merc, bbox };
}

/** Minimal protobuf writer (varints and length-delimited fields). */
class Writer {
  buf = new Uint8Array(256);
  pos = 0;
  private room(n: number) {
    if (this.pos + n <= this.buf.length) return;
    const next = new Uint8Array(Math.max(this.buf.length * 2, this.pos + n));
    next.set(this.buf.subarray(0, this.pos));
    this.buf = next;
  }
  varint(v: number) {
    this.room(10);
    while (v > 127) {
      this.buf[this.pos++] = (v & 127) | 128;
      v = Math.floor(v / 128);
    }
    this.buf[this.pos++] = v;
  }
  bytes(field: number, b: Uint8Array) {
    this.varint((field << 3) | 2);
    this.varint(b.length);
    this.room(b.length);
    this.buf.set(b, this.pos);
    this.pos += b.length;
  }
  done(): Uint8Array {
    return this.buf.slice(0, this.pos);
  }
}

const zigzag = (v: number) => (v << 1) ^ (v >> 31);

/** MVT bytes of the hexes touching tile z/x/y (with a buffer); empty buffer when none. */
export function hexTile(geom: HexLevelGeom, layerName: string, z: number, x: number, y: number): Uint8Array {
  const n2 = 2 ** z;
  const pad = BUFFER / EXTENT;
  const tx0 = (x - pad) / n2;
  const ty0 = (y - pad) / n2;
  const tx1 = (x + 1 + pad) / n2;
  const ty1 = (y + 1 + pad) / n2;
  const { bbox, merc } = geom;
  const layer = new Writer();
  layer.varint((15 << 3) | 0);
  layer.varint(2); // version
  layer.bytes(1, new TextEncoder().encode(layerName));
  const px = new Int32Array(6);
  const py = new Int32Array(6);
  let count = 0;
  const feature = new Writer();
  const geometry = new Writer();
  for (let i = 0; i < geom.n; i++) {
    const o = i * 4;
    if (bbox[o] > tx1 || bbox[o + 2] < tx0 || bbox[o + 1] > ty1 || bbox[o + 3] < ty0) continue;
    let area = 0;
    for (let k = 0; k < 6; k++) {
      px[k] = Math.round((merc[i * 12 + 2 * k] * n2 - x) * EXTENT);
      py[k] = Math.round((merc[i * 12 + 2 * k + 1] * n2 - y) * EXTENT);
    }
    for (let k = 0; k < 6; k++) {
      const j = (k + 1) % 6;
      area += px[k] * py[j] - px[j] * py[k];
    }
    // exterior rings are clockwise in tile coordinates (positive area, y down)
    const order = area >= 0 ? [0, 1, 2, 3, 4, 5] : [0, 5, 4, 3, 2, 1];
    geometry.pos = 0;
    let cx = 0;
    let cy = 0;
    order.forEach((k, step) => {
      if (step === 0) geometry.varint((1 & 7) | (1 << 3)); // MoveTo, 1 point
      if (step === 1) geometry.varint((2 & 7) | (5 << 3)); // LineTo, 5 points
      geometry.varint(zigzag(px[k] - cx));
      geometry.varint(zigzag(py[k] - cy));
      cx = px[k];
      cy = py[k];
    });
    geometry.varint((7 & 7) | (1 << 3)); // ClosePath
    feature.pos = 0;
    feature.varint((1 << 3) | 0);
    feature.varint(i); // id
    feature.varint((3 << 3) | 0);
    feature.varint(3); // POLYGON
    feature.bytes(4, geometry.done());
    layer.bytes(2, feature.done());
    count++;
  }
  if (count === 0) return new Uint8Array(0);
  layer.varint((5 << 3) | 0);
  layer.varint(EXTENT);
  const tile = new Writer();
  tile.bytes(3, layer.done());
  return tile.done();
}
