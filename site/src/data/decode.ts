/**
 * Decoders for the export v2 binary files (plan Task 1, frozen format).
 * All reads go through DataView, so any byte offset and any host endianness work.
 */

export type Bytes = ArrayBuffer | Uint8Array;

/** Value file element type (index.json layer `type`, absent = "u16"). */
export type ValueType = "u16" | "u32";

/** Codes meaning "no value" per element type. */
export const NULL_CODE = 65535;
export const NULL_CODE_U32 = 4294967295;

const view = (buf: Bytes): DataView =>
  buf instanceof Uint8Array ? new DataView(buf.buffer, buf.byteOffset, buf.byteLength) : new DataView(buf);

/** `hex/<level>.ids.bin`: Int16 LE (q, r) pairs; feature i is at [2i, 2i + 1]. */
export function decodeIds(buf: Bytes): Int16Array {
  const dv = view(buf);
  const out = new Int16Array(dv.byteLength >> 1);
  for (let i = 0; i < out.length; i++) out[i] = dv.getInt16(i * 2, true);
  return out;
}

/**
 * `values/<level>/<layer>.bin`: value = offset + code * step. Codes are
 * Uint16 LE (null 65535) or, for `type: "u32"`, Uint32 LE (null 4294967295).
 * Null decodes to NaN. Float64, not Float32: a Float32 value sitting exactly
 * on a class break (e.g. lbm 4.08, shares 0.7) rounds below it and would
 * land in the lower class.
 */
export function decodeValues(buf: Bytes, offset: number, step: number, type: ValueType = "u16"): Float64Array {
  const dv = view(buf);
  if (type === "u32") {
    const out = new Float64Array(dv.byteLength >> 2);
    for (let i = 0; i < out.length; i++) {
      const c = dv.getUint32(i * 4, true);
      out[i] = c === NULL_CODE_U32 ? NaN : offset + c * step;
    }
    return out;
  }
  if (type !== "u16") throw new Error(`unknown value type: ${String(type)}`);
  const out = new Float64Array(dv.byteLength >> 1);
  for (let i = 0; i < out.length; i++) {
    const c = dv.getUint16(i * 2, true);
    out[i] = c === NULL_CODE ? NaN : offset + c * step;
  }
  return out;
}

/** `hex/<level>.sparse.bin`: bit i in byte i >> 3 under mask 1 << (i & 7); one 0/1 per feature. */
export function decodeBitset(buf: Bytes, n: number): Uint8Array {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = ((bytes[i >> 3] ?? 0) >> (i & 7)) & 1;
  return out;
}
