/**
 * Builds the development fixture in site/public/data/ until Task 12 exports
 * real data: layers.json (copied from the repo root), a small nederhex.pmtiles
 * around Utrecht with source-layers h81, h9, h1, gm, wk, bu, and a matching
 * stats.json. Values are synthetic but plausible; some are null on purpose so
 * the hatched no-data style is exercised.
 *
 * Run: node scripts/make-fixture.ts   (Node 22.6+ strips types natively)
 * Needs tippecanoe on PATH.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const out = resolve(here, "../public/data");
mkdirSync(out, { recursive: true });

type Props = Record<string, string | number | null>;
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
      props.gm_id = "GM0344";
      props.gm_name = "Utrecht";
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

// Suppressed values: a few nulls per level (never zero).
for (const [lvl, feats] of Object.entries(levels)) {
  feats.forEach((f, i) => {
    if (i % 5 === 3) f.properties.income = null;
    if (i % 7 === 2) f.properties.p_65plus = null;
    if (lvl === "bu" && i % 6 === 1) f.properties.p_solar = null;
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
    const vals = feats.map((f) => f.properties[layer.field]).filter((v): v is number => typeof v === "number").sort((a, b) => a - b);
    if (vals.length === 0) continue;
    const p2 = round(quantile(vals, 0.02), 3);
    const p98 = round(quantile(vals, 0.98), 3);
    const n = 12;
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
console.log(`fixture written to ${out}: ${Object.entries(levels).map(([k, v]) => `${k}=${v.length}`).join(" ")}`);
