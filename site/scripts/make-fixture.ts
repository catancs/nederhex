/**
 * Builds the development fixture in site/fixture/public/ (never in
 * site/public/data, which holds the real pipeline outputs), in the export v2
 * split-data format the site reads: data/current.json pointing at a version
 * dir with index.json, hex id lists (real EPSG:3035 q, r around Utrecht),
 * sparse bitsets, one value file per level and layer, admin id lists,
 * names.json, geometry-only admin tiles (tiles/{z}/{x}/{y}.pbf, properties
 * `id` and `i`), stats.json plus stats/{layer}.json, layers.json (copied
 * from the repo root), search.json, manifest.json and files.txt. Values are
 * synthetic but plausible; some are null on purpose (hatched no-data, the
 * no-data reasons) and some outer hexes are `sparse` (very few residents).
 *
 * Run: pnpm fixture   (Node 22.6+ strips types natively); serve it with
 * pnpm dev:fixture. Needs tippecanoe on PATH.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { laeaToLonLat } from "../src/geo/laea.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const fixturePublic = resolve(here, "../fixture/public");
const dataRoot = join(fixturePublic, "data");
rmSync(dataRoot, { recursive: true, force: true });
const out = join(dataRoot, ".building");
mkdirSync(out, { recursive: true });
copyFileSync(resolve(here, "../public/favicon.svg"), join(fixturePublic, "favicon.svg"));

type Props = Record<string, string | number | boolean | null>;
type Feature = { type: "Feature"; properties: Props; geometry: { type: "Polygon"; coordinates: number[][][] } };

const contract = JSON.parse(readFileSync(join(root, "layers.json"), "utf8"));
// The fixture also carries the newer contract shapes so the site handles both:
// a per-family year (d_train) and official Leefbaarometer classes (lbm).
// Break values here are placeholders; the pipeline supplies the real ones.
for (const l of contract.layers) {
  if (l.id === "d_train") l.year = { hex: "2024", admin: "2025" };
  if (l.id === "lbm") {
    l.scale = "fixed";
    l.palette = "div";
    l.breaks = [3.6, 3.75, 3.88, 3.98, 4.08, 4.18, 4.28, 4.4];
    l.class_labels = [
      { nl: "Zeer onvoldoende", en: "Very poor" },
      { nl: "Ruim onvoldoende", en: "Poor" },
      { nl: "Onvoldoende", en: "Insufficient" },
      { nl: "Zwak", en: "Weak" },
      { nl: "Voldoende", en: "Adequate" },
      { nl: "Ruim voldoende", en: "More than adequate" },
      { nl: "Goed", en: "Good" },
      { nl: "Zeer goed", en: "Very good" },
      { nl: "Uitstekend", en: "Excellent" },
    ];
  }
}
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "layers.json"), JSON.stringify(contract, null, 2) + "\n");

// Local metric plane around Utrecht centraal (fixture only, not EPSG:3035).
const LAT0 = 52.09;
const LON0 = 5.11;
const M_PER_DEG_LAT = 111_320;
const M_PER_DEG_LON = 111_320 * Math.cos((LAT0 * Math.PI) / 180);
const toLonLat = (x: number, y: number) => [
  +(LON0 + x / M_PER_DEG_LON).toFixed(6),
  +(LAT0 + y / M_PER_DEG_LAT).toFixed(6),
];

// Deterministic pseudo random numbers.
let seed = 42;
const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const round = (v: number, d = 1) => +v.toFixed(d);

/** Plausible values for every contract field, driven by an urban intensity 0..1. */
function values(urban: number, areaKm2: number, opts: { hex: boolean }): Props {
  const density = round(150 + urban * urban * 6500 * (0.7 + 0.6 * rnd()), 0);
  const pop = Math.round(density * areaKm2 * (0.85 + 0.1 * rnd()));
  const hh = Math.round(pop / (2.6 - urban * 0.8));
  const p: Props = {
    pop,
    density,
    p_0_15: round(18 - urban * 6 + rnd() * 3),
    p_65plus: round(24 - urban * 10 + rnd() * 5),
    hh,
    hh_size: round(pop / Math.max(1, hh), 2),
    p_single: round(25 + urban * 30 + rnd() * 6),
    woz: round(330 + rnd() * 220 - urban * 40, 0),
    p_pre1945: round(5 + urban * 35 * rnd()),
    d_train: round(0.6 + (1 - urban) * 7 * rnd()),
    income: round(38 + rnd() * 14),
    p_low40: round(30 + urban * 14 + rnd() * 6),
    p_top20: round(16 + rnd() * 12),
    elev_med: round(-1.5 + rnd() * 4.5, 2),
    p_below_nap: round(rnd() * 70),
    lu_built: round(10 + urban * 70),
    lu_agri: round((1 - urban) * 60 + rnd() * 5),
    lu_nature: round(rnd() * 15),
    lbm: round(3.55 + urban * 0.2 + rnd() * 0.85, 2),
  };
  if (!opts.hex) {
    p.p_solar = round(20 + (1 - urban) * 15 + rnd() * 8);
    p.p_nogas = round(4 + rnd() * 10);
  }
  return p;
}

/** Fields from the CBS grid that are null in a sparse hex. */
const SPARSE_NULLED = ["pop", "density", "p_0_15", "p_65plus", "hh", "hh_size", "p_single", "woz", "p_pre1945", "d_train", "income", "p_low40", "p_top20"];

/** EPSG:3035 x, y of a lon/lat (Newton on the site's inverse; the fixture only needs metres). */
function lonLatToLaea(lon: number, lat: number): [number, number] {
  let x = 3_970_000;
  let y = 3_210_000;
  for (let k = 0; k < 30; k++) {
    const [lo, la] = laeaToLonLat(x, y);
    const h = 1;
    const [lx, ly] = laeaToLonLat(x + h, y);
    const [mx, my] = laeaToLonLat(x, y + h);
    const a = (lx - lo) / h, b = (mx - lo) / h, c = (ly - la) / h, d = (my - la) / h;
    const det = a * d - b * c;
    const ex = lon - lo, ey = lat - la;
    x += (d * ex - b * ey) / det;
    y += (-c * ex + a * ey) / det;
  }
  return [x, y];
}
const [UX, UY] = lonLatToLaea(LON0, LAT0);

type Hex = { q: number; r: number; props: Props; dq: number; dr: number };

// Flat-top axial hexes on the pipeline's grid (hexgrid.py): EPSG:3035, origin (0, 0),
// circumradius from the area; the `radius` rings around the hex holding Utrecht.
function hexLevel(areaKm2: number, radius: number): Hex[] {
  const a = Math.sqrt((2 * areaKm2 * 1e6) / (3 * Math.sqrt(3)));
  const q0 = Math.round(UX / (1.5 * a));
  const r0 = Math.round(UY / (Math.sqrt(3) * a) - q0 / 2);
  const out: Hex[] = [];
  for (let dq = -radius; dq <= radius; dq++) {
    for (let dr = Math.max(-radius, -dq - radius); dr <= Math.min(radius, -dq + radius); dr++) {
      const cx = a * 1.5 * dq;
      const cy = a * Math.sqrt(3) * (dr + dq / 2);
      const dist = Math.hypot(cx, cy) / 6000;
      const urban = Math.max(0, 1 - dist);
      const props: Props = { ...values(urban, areaKm2, { hex: true }) };
      props.homes = Math.round((props.hh as number) * 1.05);
      // outer rural hexes: some have fewer than 5 residents per 100 m square,
      // so every count from the CBS grid is suppressed (null) and `sparse` is set
      props.sparse = false;
      if (urban === 0 && (dq + 2 * dr) % 3 === 0) {
        for (const k of SPARSE_NULLED) props[k] = null;
        props.homes = null;
        props.sparse = true;
      }
      out.push({ q: q0 + dq, r: r0 + dr, props, dq, dr });
    }
  }
  return out;
}

// Admin: 2x2 gemeenten, each 2x2 wijken, each 2x2 buurten, around the centre.
const GM = [
  { id: "GM1904", name: "Stichtse Vecht" },
  { id: "GM0310", name: "De Bilt" },
  { id: "GM0344", name: "Utrecht" },
  { id: "GM0356", name: "Nieuwegein" },
];
const rect = (x0: number, y0: number, x1: number, y1: number) => [
  [toLonLat(x0, y0), toLonLat(x1, y0), toLonLat(x1, y1), toLonLat(x0, y1), toLonLat(x0, y0)],
];
const gm: Feature[] = [];
const wk: Feature[] = [];
const bu: Feature[] = [];
const S = 16000; // gemeente cell size in metres
GM.forEach((g, gi) => {
  const gx = (gi % 2) * S - S;
  const gy = (1 - Math.floor(gi / 2)) * S - S;
  const gmCode = g.id.slice(2);
  const urbanOf = (x: number, y: number) => Math.max(0, 1 - Math.hypot(x, y) / 14000);
  gm.push({
    type: "Feature",
    properties: { id: g.id, level: "gm", name: g.name, gm_id: g.id, gm_name: g.name, ...values(urbanOf(gx + S / 2, gy + S / 2), 64, { hex: false }) },
    geometry: { type: "Polygon", coordinates: rect(gx, gy, gx + S, gy + S) },
  });
  for (let w = 0; w < 4; w++) {
    const wx = gx + (w % 2) * (S / 2);
    const wy = gy + Math.floor(w / 2) * (S / 2);
    const wkId = `WK${gmCode}0${w + 1}`;
    const wkName = `${g.name} wijk ${w + 1}`;
    wk.push({
      type: "Feature",
      properties: { id: wkId, level: "wk", name: wkName, gm_id: g.id, gm_name: g.name, ...values(urbanOf(wx + S / 4, wy + S / 4), 16, { hex: false }) },
      geometry: { type: "Polygon", coordinates: rect(wx, wy, wx + S / 2, wy + S / 2) },
    });
    for (let b = 0; b < 4; b++) {
      const bx = wx + (b % 2) * (S / 4);
      const by = wy + Math.floor(b / 2) * (S / 4);
      const props: Props = {
        id: `BU${gmCode}0${w + 1}0${b + 1}`,
        level: "bu",
        name: `${g.name} buurt ${w + 1}.${b + 1}`,
        gm_id: g.id,
        gm_name: g.name,
        wk_id: wkId,
        wk_name: wkName,
        ...values(urbanOf(bx + S / 8, by + S / 8), 4, { hex: false }),
      };
      bu.push({ type: "Feature", properties: props, geometry: { type: "Polygon", coordinates: rect(bx, by, bx + S / 4, by + S / 4) } });
    }
  }
});

const hexes: Record<string, Hex[]> = {
  h81: hexLevel(81, 2),
  h9: hexLevel(9, 4),
  h1: hexLevel(1, 6),
};
const admin: Record<string, Feature[]> = { gm, wk, bu };
/** Every level's property rows in index order (the feature index of ids, values and names). */
const rows: Record<string, Props[]> = {
  ...Object.fromEntries(Object.entries(hexes).map(([l, hs]) => [l, hs.map((h) => h.props)])),
  ...Object.fromEntries(Object.entries(admin).map(([l, fs]) => [l, fs.map((f) => f.properties)])),
};

// Suppressed values: a few nulls per level (never zero), each with the cause
// the card explains (few residents, few homes, little elevation data).
for (const [lvl, ps] of Object.entries(rows)) {
  ps.forEach((p, i) => {
    if (!lvl.startsWith("h")) p.homes = Math.round((p.hh as number) * 1.05);
    if (i % 5 === 3) p.income = null;
    if (i % 7 === 2 && p.sparse !== true) {
      p.p_65plus = null;
      // a small buurt: the card explains the missing share by its 40-odd residents
      if (lvl === "bu") p.pop = 40 + (i % 50);
    }
    if (lvl === "bu" && i % 6 === 1) {
      p.p_solar = null;
      p.p_pre1945 = null;
      p.homes = 12;
    }
    if (i % 11 === 5) {
      p.elev_med = null;
      p.p_below_nap = null;
    }
  });
}

const put = (rel: string, data: string | Uint8Array) => {
  const f = join(out, rel);
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f, data);
};

// Hex id lists (Int16 LE q, r) and sparse bitsets (bit i = byte i >> 3, mask 1 << (i & 7)).
for (const [lvl, hs] of Object.entries(hexes)) {
  const dv = new DataView(new ArrayBuffer(hs.length * 4));
  hs.forEach((h, i) => {
    dv.setInt16(i * 4, h.q, true);
    dv.setInt16(i * 4 + 2, h.r, true);
  });
  put(`hex/${lvl}.ids.bin`, new Uint8Array(dv.buffer));
  const bits = new Uint8Array(Math.ceil(hs.length / 8));
  hs.forEach((h, i) => {
    if (h.props.sparse === true) bits[i >> 3] |= 1 << (i & 7);
  });
  put(`hex/${lvl}.sparse.bin`, bits);
}
for (const [lvl, fs] of Object.entries(admin)) put(`admin/${lvl}.ids.json`, JSON.stringify(fs.map((f) => f.properties.id)));

// Value files: quantised on the field's display resolution (Uint16, or Uint32 for big counts).
const RESOLUTION: Record<string, number> = { pop: 1, density: 1, hh: 1, homes: 1, woz: 1, hh_size: 0.01, elev_med: 0.01, lbm: 0.01 };
type LayerFile = { file: string; offset: number; step: number; type?: "u32" };
const levelLayers: Record<string, Record<string, LayerFile>> = {};
const fields = [...(contract.layers as { field: string }[]).map((l) => l.field), "homes"];
for (const [lvl, ps] of Object.entries(rows)) {
  levelLayers[lvl] = {};
  for (const field of fields) {
    const vals = ps.map((p) => p[field]);
    if (!vals.some((v) => typeof v === "number")) continue;
    const step = RESOLUTION[field] ?? 0.1;
    const nums = vals.filter((v): v is number => typeof v === "number");
    const offset = Math.floor(Math.min(...nums) / step) * step;
    const codes = vals.map((v) => (typeof v === "number" ? Math.round((v - offset) / step) : null));
    const u32 = codes.some((c) => c !== null && c > 65534);
    const size = u32 ? 4 : 2;
    const dv = new DataView(new ArrayBuffer(codes.length * size));
    codes.forEach((c, i) => {
      if (u32) dv.setUint32(i * 4, c ?? 4294967295, true);
      else dv.setUint16(i * 2, c ?? 65535, true);
    });
    const file = `values/${lvl}/${field}.bin`;
    put(file, new Uint8Array(dv.buffer));
    levelLayers[lvl][field] = { file, offset, step, ...(u32 ? { type: "u32" as const } : {}) };
  }
}

// names.json: admin rows [name, gm, wk, bu] (own-level slot null), hex rows [gm, wk, bu].
const indexIn = (lvl: string, id: unknown) => admin[lvl].findIndex((f) => f.properties.id === id);
const names: Record<string, (string | number | null)[][]> = {
  gm: gm.map((f) => [f.properties.name as string, null, null, null]),
  wk: wk.map((f) => [f.properties.name as string, indexIn("gm", f.properties.gm_id), null, null]),
  bu: bu.map((f) => [f.properties.name as string, indexIn("gm", f.properties.gm_id), indexIn("wk", f.properties.wk_id), null]),
};
const UTRECHT = indexIn("gm", "GM0344");
for (const [lvl, hs] of Object.entries(hexes)) {
  names[lvl] = hs.map((h) => {
    const w = ((h.dq % 4) + 4) % 4;
    const b = ((h.dr % 4) + 4) % 4;
    return [UTRECHT, indexIn("wk", `WK03440${w + 1}`), indexIn("bu", `BU03440${w + 1}0${b + 1}`)];
  });
}
put("names.json", JSON.stringify(names));

// Admin tiles: geometry only (`id`, `i`), one directory of z/x/y.pbf, uncompressed.
const tmp = mkdtempSync(join(tmpdir(), "nederhex-fixture-"));
const TILE_ZOOMS: Record<string, [number, number]> = { gm: [4, 9], wk: [9, 12], bu: [11, 13] };
try {
  const args = ["-e", join(out, "tiles"), "--force", "-Z4", "-z13", "-r1", "--no-feature-limit", "--no-tile-size-limit", "--no-tile-compression", "--quiet"];
  for (const [lvl, fs] of Object.entries(admin)) {
    const file = join(tmp, `${lvl}.geojson`);
    const feats = fs.map((f, i) => ({ type: "Feature", properties: { id: f.properties.id, i }, geometry: f.geometry }));
    writeFileSync(file, JSON.stringify({ type: "FeatureCollection", features: feats }));
    const [minzoom, maxzoom] = TILE_ZOOMS[lvl];
    args.push("-L", JSON.stringify({ file, layer: lvl, minzoom, maxzoom }));
  }
  execFileSync("tippecanoe", args, { stdio: "inherit" });
  rmSync(join(out, "tiles", "metadata.json"), { force: true });
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

// stats.json in the Task 11 format.
function quantile(sorted: number[], q: number): number {
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}
const stats: Record<string, Record<string, unknown>> = {};
for (const layer of contract.layers as { id: string; field: string; levels: string[] }[]) {
  stats[layer.id] = {};
  for (const lvl of layer.levels) {
    const ps = rows[lvl];
    const vals = ps
      .filter((p) => p.sparse !== true)
      .map((p) => p[layer.field])
      .filter((v): v is number => typeof v === "number")
      .sort((a, b) => a - b);
    if (vals.length === 0) continue;
    const p2 = round(quantile(vals, 0.02), 3);
    const p98 = round(quantile(vals, 0.98), 3);
    const n = 30; // as the real export
    const bins = Array.from({ length: n + 1 }, (_, i) => round(p2 + ((p98 - p2) * i) / n, 3));
    const counts = Array(n).fill(0);
    for (const v of vals) counts[Math.min(n - 1, Math.max(0, Math.floor(((v - p2) / (p98 - p2 || 1)) * n)))]++;
    const entry: Record<string, unknown> = {
      p2,
      p98,
      nl: round(vals.reduce((a, b) => a + b, 0) / vals.length, 3),
      bins,
      counts,
    };
    if (lvl.startsWith("h")) entry.sparse_count = ps.filter((p) => p.sparse === true).length;
    if (lvl === "gm") {
      const ranked = ps
        .filter((p) => typeof p[layer.field] === "number" && (p.pop as number) >= 10_000)
        .map((p) => ({ id: p.id as string, name: p.name as string, value: p[layer.field] as number }))
        .sort((a, b) => b.value - a.value);
      entry.top = ranked.slice(0, 3);
      entry.bottom = ranked.slice(-3).reverse();
    }
    stats[layer.id][lvl] = entry;
  }
}
put("stats.json", JSON.stringify(stats));
for (const [id, entry] of Object.entries(stats)) put(`stats/${id}.json`, JSON.stringify(entry));

// search.json: every fixture gm/wk/bu (so shared-link validation knows them),
// plus woonplaatsen, including the alias cases from the search tests.
function bboxOf(f: Feature): [number, number, number, number] {
  const ring = f.geometry.coordinates[0];
  const xs = ring.map((c) => c[0]);
  const ys = ring.map((c) => c[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map((v) => +v.toFixed(4)) as [number, number, number, number];
}
const search: Record<string, unknown>[] = [];
for (const lvl of ["gm", "wk", "bu"]) {
  for (const f of admin[lvl]) {
    const p = f.properties;
    search.push({ id: p.id, level: lvl, name: p.name, alt: [], bbox: bboxOf(f), gm_name: lvl === "gm" ? null : p.gm_name });
  }
}
search.push(
  { id: "WP3295", level: "wp", name: "Utrecht", alt: [], bbox: [5.0, 52.03, 5.2, 52.14], gm_name: "Utrecht" },
  { id: "WP1088", level: "wp", name: "Maarssen", alt: [], bbox: [4.98, 52.11, 5.1, 52.17], gm_name: "Stichtse Vecht" },
  { id: "WP1317", level: "wp", name: "Bilthoven", alt: [], bbox: [5.17, 52.11, 5.24, 52.15], gm_name: "De Bilt" },
  { id: "WP1047", level: "wp", name: "'s-Gravenhage", alt: ["Den Haag", "The Hague", "Hague"], bbox: [4.19, 52.0, 4.43, 52.13], gm_name: "'s-Gravenhage" },
  { id: "WP1386", level: "wp", name: "'s-Hertogenbosch", alt: ["Den Bosch", "Hertogenbosch", "Bois-le-Duc"], bbox: [5.23, 51.65, 5.4, 51.75], gm_name: "'s-Hertogenbosch" },
  { id: "WP2510", level: "wp", name: "Sneek", alt: [], bbox: [5.6, 52.99, 5.7, 53.06], gm_name: "S\u00fadwest-Frysl\u00e2n" },
);
put("search.json", JSON.stringify(search));

// manifest.json in the export format (titles, licences and years as the pipeline writes them).
const manifest = [
  ["cbs_gebiedsindelingen_2025", "CBS Gebiedsindelingen 2025 (PDOK)", "https://service.pdok.nl/cbs/gebiedsindelingen/2025/wfs/v1_0", "CC BY 4.0", "2025", 412_000_000],
  ["cbs_86165NED", "CBS Kerncijfers wijken en buurten 2025 (86165NED)", "https://opendata.cbs.nl/ODataApi/odata/86165NED", "CC BY 4.0", "2025", 61_000_000],
  ["cbs_85618NED", "CBS Kerncijfers wijken en buurten 2023 (85618NED)", "https://opendata.cbs.nl/ODataApi/odata/85618NED", "CC BY 4.0", "2023", 58_000_000],
  ["cbs_vk100_2025_v1", "CBS Vierkantstatistieken 100 m 2025 (v1)", "https://www.cbs.nl/nl-nl/dossier/nederland-regionaal/geografische-data/kaart-van-100-meter-bij-100-meter-met-statistieken", "CC BY 4.0", "2025", 380_000_000],
  ["cbs_vk500_2023_vol", "CBS Vierkantstatistieken 500 m 2023 (final)", "https://www.cbs.nl/nl-nl/dossier/nederland-regionaal/geografische-data/kaart-van-500-meter-bij-500-meter-met-statistieken", "CC BY 4.0", "2023", 95_000_000],
  ["nbbg2022", "CBS Bestand Bodemgebruik 2022", "https://www.cbs.nl/nl-nl/dossier/nederland-regionaal/geografische-data/natuur-en-milieu/bestand-bodemgebruik", "CC BY 4.0", "2022", 820_000_000],
  ["lbm_2024", "Leefbaarometer 2024 (BZK)", "https://www.leefbaarometer.nl", "CC0 1.0", "2024", 34_000_000],
  ["ahn4_dtm5", "AHN4 DTM 5 m (Actueel Hoogtebestand Nederland)", "https://www.ahn.nl", "CC0 1.0", "2020-2022", 4_400_000_000],
].map(([source_id, title, url, licence, year, size]) => ({
  source_id,
  title,
  url,
  retrieved: "2026-12-01T10:00:00Z",
  sha256: "0".repeat(64),
  size,
  licence,
  year,
}));
put("manifest.json", JSON.stringify(manifest, null, 2) + "\n");

// index.json, files.txt, then the version dir named by a hash of its contents.
const index = {
  version: "",
  levels: Object.fromEntries(
    Object.entries(rows).map(([lvl, ps]) => [
      lvl,
      {
        count: ps.length,
        ids: lvl.startsWith("h") ? `hex/${lvl}.ids.bin` : `admin/${lvl}.ids.json`,
        sparse: lvl.startsWith("h") ? `hex/${lvl}.sparse.bin` : null,
        layers: levelLayers[lvl],
      },
    ]),
  ),
  names: "names.json",
  stats: "stats/{layer}.json",
  tiles: { url: "tiles/{z}/{x}/{y}.pbf", minzoom: 4, maxzoom: 13, layers: TILE_ZOOMS },
};
const walk = (d: string): string[] =>
  readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [relative(out, join(d, n))]));
const listed = [...walk(out), "index.json", "files.txt"].sort();
put("files.txt", listed.join("\n") + "\n");
const hash = createHash("sha256");
for (const f of listed.filter((f) => f !== "index.json")) hash.update(f).update(readFileSync(join(out, f)));
hash.update(JSON.stringify(index));
const version = hash.digest("hex").slice(0, 10);
put("index.json", JSON.stringify({ ...index, version }, null, 2));
renameSync(out, join(dataRoot, version));
writeFileSync(join(dataRoot, "current.json"), JSON.stringify({ version, base: `data/${version}/` }));
console.log(`fixture written to ${join(dataRoot, version)}: ${Object.entries(rows).map(([k, v]) => `${k}=${v.length}`).join(" ")}`);
