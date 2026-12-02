import type { ExpressionSpecification } from "maplibre-gl";
import type { Layer, LayersFile, LevelId, Stats } from "./types";
import { ABOVE, BELOW, SCORE, SEQ, sample, spread } from "./palette";
import { HEX_LEVELS } from "./types";

export type { Layer } from "./types";

const dataUrl = (file: string) => `${import.meta.env?.BASE_URL ?? "/"}data/${file}`;

let contract: LayersFile | null = null;

export async function loadContract(): Promise<LayersFile> {
  if (contract) return contract;
  const res = await fetch(dataUrl("layers.json"));
  if (!res.ok) throw new Error(`layers.json: HTTP ${res.status}`);
  contract = (await res.json()) as LayersFile;
  return contract;
}

export async function loadLayers(): Promise<Layer[]> {
  return (await loadContract()).layers;
}

export async function loadStats(): Promise<Stats> {
  try {
    const res = await fetch(dataUrl("stats.json"));
    if (!res.ok) return {};
    return (await res.json()) as Stats;
  } catch {
    return {};
  }
}

/** One stop of a colour scale: values at or above `value` get `color`. */
export type Stop = { value: number; color: string };
export type Scale =
  | { kind: "ramp"; stops: Stop[] } // continuous, linear between stops
  | { kind: "classes"; base: string; stops: Stop[] } // stepped; `base` below the first stop
  | { kind: "flat"; color: string }; // no usable statistics

/** Classes for fixed breaks; diverging palettes pivot on the break at 0. */
function fixedScale(layer: Layer, breaks: number[]): Scale {
  const n = breaks.length + 1;
  let colours: string[];
  if (layer.palette === "div" && breaks[0] < 0 && breaks[breaks.length - 1] > 0) {
    // spans NAP 0 (elevation): water blues below the 0 break, land above
    const pivot = breaks.findIndex((b) => b >= 0);
    const below = pivot + 1; // classes under the pivot break
    colours = [...spread(BELOW, below), ...spread(ABOVE, n - below)];
  } else if (layer.palette === "div") {
    // no zero crossing (Leefbaarometer classes): diverge around the middle class
    colours = spread(SCORE, n);
  } else {
    colours = spread(SEQ, n);
  }
  return {
    kind: "classes",
    base: colours[0],
    stops: breaks.map((b, i) => ({ value: b, color: colours[i + 1] })),
  };
}

/**
 * The colour scale for a layer at a level: fixed breaks when the contract has
 * them, else a p2 to p98 stretch from stats.json. Diverging stretches centre
 * on the national value when it lies inside the stretch.
 */
export function scaleFor(layer: Layer, level: LevelId | string, stats: Stats): Scale {
  if (layer.scale === "fixed" && Array.isArray(layer.breaks) && layer.breaks.length > 0) {
    return fixedScale(layer, layer.breaks);
  }
  const s = stats[layer.id]?.[level as LevelId];
  const ok = s && Number.isFinite(s.p2) && Number.isFinite(s.p98) && s.p98 > s.p2;
  if (!ok) return { kind: "flat", color: sample(SEQ, 0.5) };
  const { p2, p98, nl } = s;
  if (layer.palette === "div" && Number.isFinite(nl) && nl > p2 && nl < p98) {
    const lo = spread(BELOW, 4);
    const hi = spread(ABOVE, 5);
    return {
      kind: "ramp",
      stops: [
        ...lo.map((c, i) => ({ value: p2 + ((nl - p2) * i) / 4, color: c })),
        ...hi.map((c, i) => ({ value: nl + ((p98 - nl) * i) / 4, color: c })),
      ],
    };
  }
  const n = SEQ.length;
  return {
    kind: "ramp",
    stops: SEQ.map((c, i) => ({ value: p2 + ((p98 - p2) * i) / (n - 1), color: c })),
  };
}

/** Which class (0-based) a value falls in for fixed breaks; -1 without breaks. */
export function classIndex(layer: Layer, v: number): number {
  const b = layer.breaks;
  if (!Array.isArray(b) || b.length === 0) return -1;
  let i = 0;
  while (i < b.length && v >= b[i]) i++;
  return i;
}

/** Official class label for a value (e.g. Leefbaarometer "goed"), when the contract has them. */
export function classLabelFor(layer: Layer, v: number, lang: "nl" | "en"): string | null {
  const i = classIndex(layer, v);
  const l = i >= 0 ? layer.class_labels?.[i] : undefined;
  return l ? l[lang] || l.nl : null;
}

/** Reference year for the level on screen (a layer may carry one per family). */
export function yearFor(layer: Layer, level: LevelId | string): string {
  const y = layer.year;
  if (y !== null && typeof y === "object") {
    return String(HEX_LEVELS.includes(level as LevelId) ? y.hex : y.admin);
  }
  return String(y);
}

/** Colour for a single value (for legends, cards and histograms). */
export function colourFor(scale: Scale, v: number): string {
  if (scale.kind === "flat") return scale.color;
  if (scale.kind === "classes") {
    let c = scale.base;
    for (const s of scale.stops) if (v >= s.value) c = s.color;
    return c;
  }
  const st = scale.stops;
  if (v <= st[0].value) return st[0].color;
  for (let i = 1; i < st.length; i++) {
    if (v <= st[i].value) {
      const t = (v - st[i - 1].value) / (st[i].value - st[i - 1].value || 1);
      return sample([st[i - 1].color, st[i].color], t);
    }
  }
  return st[st.length - 1].color;
}

/**
 * MapLibre `fill-color` for a layer at a level. Only used on features that
 * have the field (tippecanoe drops nulls, so null means the key is absent);
 * those without it are drawn by a separate hatched `fill-pattern` layer, see
 * `hasValueFilter` / `noValueFilter`.
 */
export function fillExpression(layer: Layer, level: LevelId | string, stats: Stats): ExpressionSpecification {
  const scale = scaleFor(layer, level, stats);
  const v: ExpressionSpecification = ["to-number", ["get", layer.field], 0];
  if (scale.kind === "flat") return ["literal", scale.color] as unknown as ExpressionSpecification;
  if (scale.kind === "classes") {
    const parts: (string | number)[] = [];
    for (const s of scale.stops) parts.push(s.value, s.color);
    return ["step", v, scale.base, ...parts] as ExpressionSpecification;
  }
  const parts: (string | number)[] = [];
  for (const s of scale.stops) parts.push(s.value, s.color);
  return ["interpolate", ["linear"], v, ...parts] as ExpressionSpecification;
}

export function hasValueFilter(layer: Layer): ExpressionSpecification {
  return ["has", layer.field];
}
export function noValueFilter(layer: Layer): ExpressionSpecification {
  return ["!", ["has", layer.field]];
}

/**
 * Hex levels carry a boolean `sparse` (fewer than 5 residents per 100 m
 * square, so CBS publishes no counts). It explains a missing value only for
 * layers built from the CBS grid (source `cbs`); elevation, land use and the
 * Leefbaarometer are still measured in sparse hexes.
 */
export function sparseApplies(layer: Layer, level: LevelId | string): boolean {
  return HEX_LEVELS.includes(level as LevelId) && layer.source === "cbs";
}

/** Colour of the "very few residents" class on the map and in the legend. */
export const SPARSE_COLOUR = "#dcd9cc";

const isSparse: ExpressionSpecification = ["==", ["get", "sparse"], true];

/** Features drawn with the sparse fill: no value and flagged sparse. */
export function sparseFilter(layer: Layer, level: LevelId | string): ExpressionSpecification {
  if (!sparseApplies(layer, level)) return ["boolean", false];
  return ["all", ["!", ["has", layer.field]], isSparse];
}

/** Hatched no-data features at a level (sparse hexes excluded where they have their own class). */
export function noValueFilterAt(layer: Layer, level: LevelId | string): ExpressionSpecification {
  if (!sparseApplies(layer, level)) return noValueFilter(layer);
  return ["all", ["!", ["has", layer.field]], ["!", isSparse]];
}
