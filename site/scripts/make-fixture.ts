/**
 * Builds the development fixture in site/fixture/public/ (never in
 * site/public/data, which holds the real pipeline outputs): layers.json
 * (copied from the repo root), a small nederhex.pmtiles around Utrecht with
 * source-layers h81, h9, h1, gm, wk, bu, and matching stats.json,
 * search.json and manifest.json. Values are synthetic but plausible; some are
 * null on purpose (hatched no-data, the no-data reasons) and some outer hexes
 * are `sparse` (very few residents).
 *
 * Run: pnpm fixture   (Node 22.6+ strips types natively); serve it with
 * pnpm dev:fixture. Needs tippecanoe on PATH.
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const fixturePublic = resolve(here, "../fixture/public");
const out = join(fixturePublic, "data");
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

// Flat-top hexagons, size from area: A = 3 * sqrt(3) / 2 * a^2.
function hexLevel(level: string, areaKm2: number, radius: number): Feature[] {
  const a = Math.sqrt((2 * areaKm2 * 1e6) / (3 * Math.sqrt(3)));
  const feats: Feature[] = [];
  for (let q = -radius; q <= radius; q++) {
    for (let r = Math.max(-radius, -q - radius); r <= Math.min(radius, -q + radius); r++) {
      const cx = a * 1.5 * q;
      const cy = a * Math.sqrt(3) * (r + q / 2);
      const ring = Array.from({ length: 7 }, (_, i) => {
        const ang = (Math.PI / 3) * (i % 6);
        return toLonLat(cx + a * Math.cos(ang), cy + a * Math.sin(ang));
      });
      const dist = Math.hypot(cx, cy) / 6000;
      const urban = Math.max(0, 1 - dist);
      const props: Props = { id: `${level}_${q}_${r}`, level, name: null, ...values(urban, areaKm2, { hex: true }) };
      props.land_km2 = round(areaKm2 * (0.9 + 0.1 * rnd()), 2);
      props.homes = Math.round((props.hh as number) * 1.05);
      props.elev_valid = round(0.4 + 0.6 * rnd(), 2);
      props.gm_id = "GM0344";
      props.gm_name = "Utrecht";
      props.wk_id = `WK03440${1 + (((q % 4) + 4) % 4)}`;
      props.wk_name = `Utrecht wijk ${1 + (((q % 4) + 4) % 4)}`;
      props.bu_name = `Utrecht buurt ${1 + (((q % 4) + 4) % 4)}.${1 + (((r % 4) + 4) % 4)}`;
      // outer rural hexes: some have fewer than 5 residents per 100 m square,
      // so every count from the CBS grid is suppressed (null) and `sparse` is set
      props.sparse = false;
      if (urban === 0 && (q + 2 * r) % 3 === 0) {
        for (const k of SPARSE_NULLED) props[k] = null;
        props.homes = null;
        props.sparse = true;
      }
      feats.push({ type: "Feature", properties: props, geometry: { type: "Polygon", coordinates: [ring] } });
    }
  }
  return feats;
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

const levels: Record<string, Feature[]> = {
  h81: hexLevel("h81", 81, 2),
  h9: hexLevel("h9", 9, 4),
  h1: hexLevel("h1", 1, 6),
  gm,
  wk,
  bu,
};

// Suppressed values: a few nulls per level (never zero), each with the cause
// the card explains (few residents, few homes, little elevation data).
for (const [lvl, feats] of Object.entries(levels)) {
  feats.forEach((f, i) => {
    const p = f.properties;
    if (lvl !== "h81" && lvl !== "h9" && lvl !== "h1") p.homes = Math.round((p.hh as number) * 1.05);
    if (p.elev_valid === undefined) p.elev_valid = round(0.4 + 0.6 * rnd(), 2);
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
      p.elev_valid = 0.1;
    }
  });
}

// Zoom ranges per source-layer, one zoom beyond each style band for overlap.
const ZOOMS: Record<string, [number, number]> = {
  h81: [4, 8],
  h9: [7, 11],
  h1: [9, 14],
  gm: [4, 10],
  wk: [8, 12],
  bu: [11, 14],
};

const tmp = mkdtempSync(join(tmpdir(), "nederhex-fixture-"));
try {
  const args = ["-o", join(out, "nederhex.pmtiles"), "--force", "-Z4", "-z14", "-r1", "--no-feature-limit", "--no-tile-size-limit", "--quiet"];
  for (const [lvl, feats] of Object.entries(levels)) {
    const file = join(tmp, `${lvl}.geojson`);
    writeFileSync(file, JSON.stringify({ type: "FeatureCollection", features: feats }));
    const [minzoom, maxzoom] = ZOOMS[lvl];
    args.push("-L", JSON.stringify({ file, layer: lvl, minzoom, maxzoom }));
  }
  execFileSync("tippecanoe", args, { stdio: "inherit" });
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
    const feats = levels[lvl];
    const vals = feats
      .filter((f) => f.properties.sparse !== true)
      .map((f) => f.properties[layer.field])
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
    if (lvl.startsWith("h")) entry.sparse_count = feats.filter((f) => f.properties.sparse === true).length;
    if (lvl === "gm") {
      const ranked = feats
        .filter((f) => typeof f.properties[layer.field] === "number" && (f.properties.pop as number) >= 10_000)
        .map((f) => ({ id: f.properties.id as string, name: f.properties.name as string, value: f.properties[layer.field] as number }))
        .sort((a, b) => b.value - a.value);
      entry.top = ranked.slice(0, 3);
      entry.bottom = ranked.slice(-3).reverse();
    }
    stats[layer.id][lvl] = entry;
  }
}
writeFileSync(join(out, "stats.json"), JSON.stringify(stats));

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
  for (const f of levels[lvl]) {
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
writeFileSync(join(out, "search.json"), JSON.stringify(search));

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
writeFileSync(join(out, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(`fixture written to ${out}: ${Object.entries(levels).map(([k, v]) => `${k}=${v.length}`).join(" ")}`);
