import { buildHexRings } from "./hexgeom";
import { hexTile, prepareHexLevel, type HexLevelGeom } from "./hextiles";

/**
 * Hex geometry worker. Requests:
 * - { id, level, ids: Int16Array } (q, r pairs): reply { id, coords: Float64Array }
 *   (closed rings, RING_STRIDE doubles per hex, transferred), for hexgeom.assembleCollection;
 * - { id, type: "prepare", level, ids }: keeps the level's hexes for tiling; reply { id, ok: true };
 * - { id, type: "tile", level, z, x, y }: reply { id, tile: ArrayBuffer } (MVT, transferred;
 *   empty when no hex touches the tile), after a "prepare" of that level.
 * Failures reply { id, error }.
 */
type Req =
  | { id: number; type?: undefined; level: string; ids: Int16Array }
  | { id: number; type: "prepare"; level: string; ids: Int16Array }
  | { id: number; type: "tile"; level: string; z: number; x: number; y: number };

const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<Req>) => void) | null;
  postMessage(msg: unknown, transfer?: Transferable[]): void;
};

const levels = new Map<string, HexLevelGeom>();

ctx.onmessage = (e: MessageEvent<Req>) => {
  const msg = e.data;
  try {
    if (msg.type === "prepare") {
      if (!levels.has(msg.level)) levels.set(msg.level, prepareHexLevel(msg.level, msg.ids));
      ctx.postMessage({ id: msg.id, ok: true });
    } else if (msg.type === "tile") {
      const geom = levels.get(msg.level);
      if (!geom) throw new Error(`level ${msg.level} not prepared`);
      const tile = hexTile(geom, msg.level, msg.z, msg.x, msg.y).buffer as ArrayBuffer;
      ctx.postMessage({ id: msg.id, tile }, [tile]);
    } else {
      const coords = buildHexRings(msg.level, msg.ids);
      ctx.postMessage({ id: msg.id, coords }, [coords.buffer]);
    }
  } catch (err) {
    ctx.postMessage({ id: msg.id, error: String(err) });
  }
};
