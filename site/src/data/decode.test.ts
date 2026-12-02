import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { classIndex } from "../layers";
import type { Layer } from "../types";
import { decodeBitset, decodeIds, decodeValues } from "./decode";

const fx = (rel: string) => readFileSync(new URL(`../test-fixtures/v2/data/abc1234567/${rel}`, import.meta.url));

describe("decode", () => {
  it("test_decode_roundtrip: ids, values and sparse bitsets of the v2 format fixtures", () => {
    const ids = decodeIds(fx("hex/h81.ids.bin"));
    expect(ids).toBeInstanceOf(Int16Array);
    expect(Array.from(ids)).toEqual([461, 95, 494, 99, 470, -1, 480, 100, 465, 97]);

    const density = decodeValues(fx("values/h81/density.bin"), 0, 1);
    expect(density).toBeInstanceOf(Float64Array);
    expect(Array.from(density)).toEqual([100, NaN, 2500, 0, NaN]);

    const elev = decodeValues(fx("values/h81/elev_med.bin"), -10, 0.1);
    expect(elev[0]).toBeCloseTo(-10, 5);
    expect(elev[1]).toBeCloseTo(5, 5);
    expect(elev[2]).toBeNaN();
    expect(elev[3]).toBeCloseTo(20, 5);
    expect(elev[4]).toBeNaN();

    const h9 = decodeValues(fx("values/h9/density.bin"), 0.5, 0.25);
    expect(h9[0]).toBeNaN();
    expect(h9[4]).toBeCloseTo(1.5, 6);
    expect(h9[9]).toBeNaN();

    // u32 layer (index.json `type: "u32"`): Uint32 LE, null 4294967295
    expect(Array.from(decodeValues(fx("values/gm/pop.bin"), 0, 1, "u32"))).toEqual([931298, NaN, 70000]);
    // card-only `homes` entry decodes like any layer; 65534 is a real code, only 65535 is null
    expect(Array.from(decodeValues(fx("values/gm/homes.bin"), 0, 1))).toEqual([45000, 65534, NaN]);
    expect(Array.from(decodeValues(fx("values/h81/homes.bin"), 0, 1, "u16"))).toEqual([40, NaN, 1200, 0, 3]);
    expect(() => decodeValues(fx("values/gm/homes.bin"), 0, 1, "f8" as never)).toThrow(/f8/);

    // bit i lives in byte i >> 3 under mask 1 << (i & 7) (LSB first)
    expect(Array.from(decodeBitset(fx("hex/h81.sparse.bin"), 5))).toEqual([0, 1, 0, 0, 1]);
    expect(Array.from(decodeBitset(fx("hex/h9.sparse.bin"), 10))).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
  });

  it("decodes views at odd byte offsets", () => {
    const raw = fx("hex/h81.ids.bin");
    const shifted = new Uint8Array(raw.length + 1);
    shifted.set(raw, 1);
    const view = shifted.subarray(1);
    expect(Array.from(decodeIds(view)).slice(0, 6)).toEqual([461, 95, 494, 99, 470, -1]);
    const vals = fx("values/h81/density.bin");
    const s2 = new Uint8Array(vals.length + 1);
    s2.set(vals, 1);
    expect(Array.from(decodeValues(s2.subarray(1), 0, 1))).toEqual([100, NaN, 2500, 0, NaN]);
    expect(Array.from(decodeValues(new Uint8Array(vals).buffer, 0, 1))).toEqual([100, NaN, 2500, 0, NaN]);
  });

  it("values on a class break stay in the upper class (no Float32 rounding)", () => {
    const lbm = { id: "lbm", breaks: [3.6, 3.75, 3.88, 3.98, 4.08, 4.18, 4.28, 4.4] } as unknown as Layer;
    const share = { id: "p_x", breaks: [0.3, 0.7] } as unknown as Layer;
    const u16 = (cs: number[]) => {
      const dv = new DataView(new ArrayBuffer(cs.length * 2));
      cs.forEach((c, i) => dv.setUint16(i * 2, c, true));
      return dv.buffer;
    };
    // lbm step 0.01, offset 0: codes 360, 408, 418 decode to the breaks 3.6, 4.08, 4.18
    const v = decodeValues(u16([360, 408, 418]), 0, 0.01);
    expect([classIndex(lbm, v[0]), classIndex(lbm, v[1]), classIndex(lbm, v[2])]).toEqual([1, 5, 6]);
    // a share of 0.7 (step 0.001) sits on its break
    expect(classIndex(share, decodeValues(u16([700]), 0, 0.001)[0])).toBe(2);
  });
});
