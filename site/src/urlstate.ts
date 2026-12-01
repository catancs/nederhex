import { effectiveMode, selectionFits, type Mode, type View } from "./state";
import type { Lang, Layer } from "./types";

export const DEFAULT_LAYER = "density";
export const DEFAULT_MODE: Mode = "hexes";
export const DEFAULT_CENTRE = { lat: 52.2, lon: 5.3 };
export const DEFAULT_ZOOM = 7;
export const MIN_ZOOM = 5;
export const MAX_ZOOM = 14;
/** Generous bounding box around the Netherlands incl. the Wadden and Zeeland. */
export const NL_BBOX = { west: 3.0, south: 50.6, east: 7.4, north: 53.7 };

/**
 * Id formats from the pipeline: hexes are `{level}_{q}_{r}` (q, r may be
 * negative, prefix must match the level); admin ids are CBS codes whose wijk
 * and buurt parts may hold letters (Amsterdam: WK0363AF, BU0363AF02).
 */
const ID_PATTERNS: Record<string, RegExp> = {
  h81: /^h81_-?\d{1,6}_-?\d{1,6}$/,
  h9: /^h9_-?\d{1,6}_-?\d{1,6}$/,
  h1: /^h1_-?\d{1,6}_-?\d{1,6}$/,
  gm: /^GM\d{4}$/,
  wk: /^WK\d{4}[0-9A-Z]{2}$/,
  bu: /^BU\d{4}[0-9A-Z]{4}$/,
};

export function validId(level: string, id: string): boolean {
  return ID_PATTERNS[level]?.test(id) ?? false;
}

/**
 * Whether a selection names a place that exists, judged without map tiles:
 * admin ids are checked against the search index ids when it is available;
 * hex ids are accepted on format alone (every lattice cell is addressable).
 */
export function selectionKnown(sel: { level: string; id: string }, adminIds: Set<string> | null): boolean {
  if (sel.level.startsWith("h") || !adminIds) return true;
  return adminIds.has(sel.id);
}

export function defaultLang(browserLang?: string): Lang {
  const l = (browserLang ?? (typeof navigator !== "undefined" ? navigator.language : "")) || "";
  return l.toLowerCase().startsWith("nl") ? "nl" : "en";
}

export function defaultView(layers: Layer[], browserLang?: string): View {
  const layer = layers.some((l) => l.id === DEFAULT_LAYER) ? DEFAULT_LAYER : (layers[0]?.id ?? DEFAULT_LAYER);
  return {
    lang: defaultLang(browserLang),
    layer,
    mode: DEFAULT_MODE,
    selected: null,
    z: DEFAULT_ZOOM,
    lat: DEFAULT_CENTRE.lat,
    lon: DEFAULT_CENTRE.lon,
  };
}

function num(s: string | undefined): number | null {
  if (s === undefined || s.trim() === "") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return "";
  }
}

/**
 * Parse `#lang/layer/mode/level/id/z/lat/lon`. Every part is validated on its
 * own; anything invalid falls back to the default, so a stale or broken share
 * link always opens a usable map.
 */
export function parseHash(hash: string, layers: Layer[], browserLang?: string): View {
  const def = defaultView(layers, browserLang);
  const parts = hash.replace(/^#/, "").split("/").map(safeDecode);
  const [lang, layerId, mode, level, id, zs, lats, lons] = parts;

  const view: View = { ...def };
  if (lang === "nl" || lang === "en") view.lang = lang;
  const layer = layers.find((l) => l.id === layerId);
  if (layer) view.layer = layer.id;
  if (mode === "hexes" || mode === "areas") view.mode = mode;

  const z = num(zs);
  if (z !== null) view.z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

  const lat = num(lats);
  const lon = num(lons);
  if (
    lat !== null && lon !== null &&
    lat >= NL_BBOX.south && lat <= NL_BBOX.north &&
    lon >= NL_BBOX.west && lon <= NL_BBOX.east
  ) {
    view.lat = lat;
    view.lon = lon;
  }

  const active = layers.find((l) => l.id === view.layer);
  if (active && level && id && validId(level, id)) {
    if (selectionFits(level, effectiveMode(view, active), active)) view.selected = { level, id };
  }
  return view;
}

const round = (n: number, d: number) => String(Number(n.toFixed(d)));

export function formatHash(view: View): string {
  const sel = view.selected;
  return (
    "#" +
    [
      view.lang,
      view.layer,
      view.mode,
      sel ? sel.level : "-",
      sel ? encodeURIComponent(sel.id) : "-",
      round(view.z, 2),
      round(view.lat, 4),
      round(view.lon, 4),
    ].join("/")
  );
}
