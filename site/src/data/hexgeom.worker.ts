import { buildHexRings } from "./hexgeom";

/**
 * Hex geometry worker. Request: { id, level, ids: Int16Array } (q, r pairs).
 * Reply: { id, coords: Float64Array } (closed rings, RING_STRIDE doubles per
 * hex, transferred) or { id, error }. The main thread wraps the rings into
 * GeoJSON with hexgeom.assembleCollection.
 */
type Req = { id: number; level: string; ids: Int16Array };

const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<Req>) => void) | null;
  postMessage(msg: unknown, transfer?: Transferable[]): void;
};

ctx.onmessage = (e: MessageEvent<Req>) => {
  const { id, level, ids } = e.data;
  try {
    const coords = buildHexRings(level, ids);
    ctx.postMessage({ id, coords }, [coords.buffer]);
  } catch (err) {
    ctx.postMessage({ id, error: String(err) });
  }
};
