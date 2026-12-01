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

const ID_PATTERNS: Record<string, RegExp> = {
  h81: /^-?\d{1,5}_-?\d{1,5}$/,
  h9: /^-?\d{1,5}_-?\d{1,5}$/,
  h1: /^-?\d{1,5}_-?\d{1,5}$/,
  gm: /^GM\d{4}$/,
  wk: /^WK\d{6}$/,
  bu: /^BU\d{8}$/,
};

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
  if (active && level && id && ID_PATTERNS[level]?.test(id)) {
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
