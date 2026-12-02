/**
 * Writes the tiny split-data test fixture in src/test-fixtures/v2/data/,
 * following the frozen export v2 format (plan Task 1): current.json, a hash
 * dir with index.json, hex id lists (Int16 LE q, r pairs), sparse bitsets
 * (bit i = byte i >> 3, mask 1 << (i & 7)), per-layer values (Uint16 LE,
 * 65535 = null; or Uint32 LE, null 4294967295, where the layer has
 * `type: "u32"`), admin id lists and names.json (admin rows: name, gm, wk,
 * bu index, own-level slot null). Levels also carry a card-only `homes`
 * entry. Bytes are written here with DataView, independently of the site's
 * decoders, so the tests check the decoders against the format rather than
 * against themselves.
 *
 * Run: node scripts/make-v2-fixture.ts   (the output is committed)
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../src/test-fixtures/v2/data");
const HASH = "abc1234567";
const dir = join(root, HASH);
rmSync(root, { recursive: true, force: true });

const put = (rel: string, data: string | Uint8Array) => {
  const p = join(dir, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, data);
};

const ids = (pairs: [number, number][]) => {
  const dv = new DataView(new ArrayBuffer(pairs.length * 4));
  pairs.forEach(([q, r], i) => {
    dv.setInt16(i * 4, q, true);
    dv.setInt16(i * 4 + 2, r, true);
  });
  return new Uint8Array(dv.buffer);
};

const codes = (cs: number[]) => {
  const dv = new DataView(new ArrayBuffer(cs.length * 2));
  cs.forEach((c, i) => dv.setUint16(i * 2, c, true));
  return new Uint8Array(dv.buffer);
};

const bitset = (n: number, set: number[]) => {
  const b = new Uint8Array(Math.ceil(n / 8));
  for (const i of set) b[i >> 3] |= 1 << (i & 7);
  return b;
};

const NULL = 65535;
const NULL32 = 4294967295;

const codes32 = (cs: number[]) => {
  const dv = new DataView(new ArrayBuffer(cs.length * 4));
  cs.forEach((c, i) => dv.setUint32(i * 4, c, true));
  return new Uint8Array(dv.buffer);
};

// h81: five hexes (one with a negative r), sparse bits 1 and 4.
const h81 = ids([
  [461, 95],
  [494, 99],
  [470, -1],
  [480, 100],
  [465, 97],
]);
put("hex/h81.ids.bin", h81);
put("hex/h81.sparse.bin", bitset(5, [1, 4]));
put("values/h81/density.bin", codes([100, NULL, 2500, 0, NULL]));
put("values/h81/elev_med.bin", codes([0, 150, NULL, 300, NULL]));
// homes: card-only field, decoded like any layer
put("values/h81/homes.bin", codes([40, NULL, 1200, 0, 3]));

// h9: ten hexes, sparse bits 0 and 9 (two bytes: 0x01, 0x02).
const h9pairs: [number, number][] = [];
for (let k = 0; k < 10; k++) h9pairs.push([1440 + k, 285 - k]);
put("hex/h9.ids.bin", ids(h9pairs));
put("hex/h9.sparse.bin", bitset(10, [0, 9]));
put("values/h9/density.bin", codes([NULL, 1, 2, 3, 4, 5, 6, 7, 8, NULL]));

// gm: three municipalities, no sparse bitset.
put("admin/gm.ids.json", JSON.stringify(["GM0363", "GM0344", "GM0518"]));
put("values/gm/density.bin", codes([5000, NULL, 6000]));
// pop at gm as u32 (counts above 65534)
put("values/gm/pop.bin", codes32([931298, NULL32, 70000]));
put("values/gm/homes.bin", codes([45000, 65534, NULL]));

// wk: two wijken; bu: three buurten (one with no income, one with few homes).
put("admin/wk.ids.json", JSON.stringify(["WK036300", "WK034400"]));
put("values/wk/density.bin", codes([5200, 3100]));
put("admin/bu.ids.json", JSON.stringify(["BU03630000", "BU03630001", "BU03440000"]));
put("values/bu/density.bin", codes([12000, 800, 4000]));
put("values/bu/pop.bin", codes([2450, 35, 1200]));
put("values/bu/homes.bin", codes([1500, 12, 600]));
// income: offset 0, step 0.1 (code 352 = 35.2); null for the small buurt
put("values/bu/income.bin", codes([352, NULL, 298]));
put("values/bu/elev_med.bin", codes([95, 102, 160])); // offset -10, step 0.1: -0.5, 0.2, 6.0
put("values/bu/p_0_15.bin", codes([125, NULL, 170])); // offset 0, step 0.1: 12.5, null, 17.0

put(
  "names.json",
  JSON.stringify({
    gm: [
      ["Amsterdam", null, null, null],
      ["Utrecht", null, null, null],
      ["'s-Gravenhage", null, null, null],
    ],
    wk: [
      ["Centrum", 0, null, null],
      ["Binnenstad", 1, null, null],
    ],
    bu: [
      ["Burgwallen-Oude Zijde", 0, 0, null],
      ["Haven", 0, 0, null],
      ["Domplein", 1, 1, null],
    ],
    h81: [
      [0, 0, 1],
      [1, null, null],
      [null, null, null],
      [2, null, null],
      [0, null, null],
    ],
  }),
);

const layer = (level: string, id: string, offset: number, step: number, type?: "u32") => ({
  file: `values/${level}/${id}.bin`,
  offset,
  step,
  ...(type ? { type } : {}),
});
put(
  "index.json",
  JSON.stringify(
    {
      version: HASH,
      levels: {
        h81: {
          count: 5,
          ids: "hex/h81.ids.bin",
          sparse: "hex/h81.sparse.bin",
          layers: {
            density: layer("h81", "density", 0, 1),
            elev_med: layer("h81", "elev_med", -10, 0.1),
            homes: layer("h81", "homes", 0, 1),
          },
        },
        h9: {
          count: 10,
          ids: "hex/h9.ids.bin",
          sparse: "hex/h9.sparse.bin",
          layers: { density: layer("h9", "density", 0.5, 0.25) },
        },
        wk: {
          count: 2,
          ids: "admin/wk.ids.json",
          sparse: null,
          layers: { density: layer("wk", "density", 0, 1) },
        },
        bu: {
          count: 3,
          ids: "admin/bu.ids.json",
          sparse: null,
          layers: {
            density: layer("bu", "density", 0, 1),
            pop: layer("bu", "pop", 0, 1),
            homes: layer("bu", "homes", 0, 1),
            income: layer("bu", "income", 0, 0.1),
            elev_med: layer("bu", "elev_med", -10, 0.1),
            p_0_15: layer("bu", "p_0_15", 0, 0.1),
          },
        },
        gm: {
          count: 3,
          ids: "admin/gm.ids.json",
          sparse: null,
          layers: {
            density: layer("gm", "density", 0, 1),
            pop: layer("gm", "pop", 0, 1, "u32"),
            homes: layer("gm", "homes", 0, 1),
          },
        },
      },
      names: "names.json",
      stats: "stats/{layer}.json",
      tiles: { url: "tiles/{z}/{x}/{y}.pbf", minzoom: 4, maxzoom: 13, layers: { gm: [4, 9], wk: [9, 12], bu: [11, 13] } },
    },
    null,
    2,
  ),
);

writeFileSync(join(root, "current.json"), JSON.stringify({ version: HASH, base: `data/${HASH}/` }));
console.log(`wrote ${root}`);
