import type { ExpressionSpecification } from "maplibre-gl";
import type { Layer, LevelId, Stats } from "./types";
import { ABOVE, BELOW, SCORE, SEQ, sample, spread } from "./palette";
import { HEX_LEVELS } from "./types";

export type { Layer } from "./types";

/**
 * Layers ranked lowest first on the place card: distances, where less is
 * the notable end (1st = nearest train station).
 */
export const LOW_FIRST: ReadonlySet<string> = new Set(["d_train"]);

/** Colour of the "very few residents" class on the map and in the legend. */
export const SPARSE_COLOUR = "#dcd9cc";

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

/**
 * Which class (0-based) a value falls in for fixed breaks; -1 without breaks.
 * `tol` (half the quantisation step of the value file) keeps a value that
 * sits on a break, but decoded as offset + code * step with float error just
 * under it, in the upper class, as the exact tile values were.
 */
export function classIndex(layer: Layer, v: number, tol = 0): number {
  const b = layer.breaks;
  if (!Array.isArray(b) || b.length === 0) return -1;
  let i = 0;
  while (i < b.length && v >= b[i] - tol) i++;
  return i;
}

/** Official class label for a value (e.g. Leefbaarometer "goed"), when the contract has them. */
export function classLabelFor(layer: Layer, v: number, lang: "nl" | "en", tol = 0): string | null {
  const i = classIndex(layer, v, tol);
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

/** Colour for a single value (for legends, cards and histograms); `tol` as in `classIndex`. */
export function colourFor(scale: Scale, v: number, tol = 0): string {
  if (scale.kind === "flat") return scale.color;
  if (scale.kind === "classes") {
    let c = scale.base;
    for (const s of scale.stops) if (v >= s.value - tol) c = s.color;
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

/** Feature state per place (set by the map from the value files): `v` value, `k` kind. */
const V: ExpressionSpecification = ["to-number", ["feature-state", "v"], 0];
/** k: 0 value, 1 no data (hatched), 2 very few residents; -1 while the values are not loaded. */
const K: ExpressionSpecification = ["to-number", ["coalesce", ["feature-state", "k"], -1]];

export const TRANSPARENT = "rgba(0,0,0,0)";

/**
 * The colour scale of a layer at a level as a MapLibre expression of the
 * feature-state value. Classes compare against breaks lowered by `tol` (half
 * the value file's step), like `classIndex`.
 */
export function fillExpression(layer: Layer, level: LevelId | string, stats: Stats, tol = 0): ExpressionSpecification {
  const scale = scaleFor(layer, level, stats);
  if (scale.kind === "flat") return ["literal", scale.color] as unknown as ExpressionSpecification;
  const parts: (string | number)[] = [];
  if (scale.kind === "classes") {
    for (const s of scale.stops) parts.push(s.value - tol, s.color);
    return ["step", V, scale.base, ...parts] as ExpressionSpecification;
  }
  for (const s of scale.stops) parts.push(s.value, s.color);
  return ["interpolate", ["linear"], V, ...parts] as ExpressionSpecification;
}

/**
 * `fill-color` of the value fill: the scale where the place has a value,
 * transparent elsewhere (no data and sparse places have their own layers).
 * Feature-state only, no zoom: the crossfade lives in `fill-opacity`.
 */
export function fillColour(layer: Layer, level: LevelId | string, stats: Stats, tol = 0): ExpressionSpecification {
  return ["case", ["==", K, 0], fillExpression(layer, level, stats, tol), TRANSPARENT];
}

/** Feature state `l`: index (in the layer list) of the layer whose value `v` holds; -1 when unset. */
const L: ExpressionSpecification = ["to-number", ["coalesce", ["feature-state", "l"], -1]];

/** One layer's branch of a level's `fill-color` (see `fillColourAll`). */
export interface FillBranch {
  layer: Layer;
  /** The layer's position in the layer list, written as feature state `l`. */
  index: number;
  /** Half the value file's step at the level (see `classIndex`). */
  tol: number;
}

/**
 * `fill-color` of a level's value fill for every layer at once: the branch
 * picked per place by feature state `l` is exactly `fillExpression` of that
 * layer. Changing a data-driven paint property makes MapLibre re-lay out
 * every tile of the source (about 300 ms for h1 on a phone, plus re-applying
 * all 36k states to each tile); with one expression per level a layer switch
 * only writes feature state. The expression changes only when a layer's
 * statistics arrive (all of them come in one file at idle, after the first screen).
 */
export function fillColourAll(branches: FillBranch[], level: LevelId | string, stats: Stats): ExpressionSpecification {
  if (!branches.length) return ["literal", TRANSPARENT] as unknown as ExpressionSpecification;
  const parts: unknown[] = [];
  for (const b of branches) parts.push(b.index, fillExpression(b.layer, level, stats, b.tol));
  return ["case", ["==", K, 0], ["match", L, ...parts, TRANSPARENT], TRANSPARENT] as unknown as ExpressionSpecification;
}

/** `fill-color` of the "very few residents" layer. */
export const sparseColour: ExpressionSpecification = ["case", ["==", K, 2], SPARSE_COLOUR, TRANSPARENT];

/**
 * `fill-opacity` of the hatched no-data layer (fill-pattern cannot read
 * feature state). Feature state `p` (pending) hides the hatch of a place
 * while the new layer's values are on their way: the hatch is then the old
 * layer's "no data", and unlike the fills it cannot be dimmed without
 * re-laying out the tiles (its opacity reads feature state).
 */
export const nodataOpacity: ExpressionSpecification = [
  "case",
  ["all", ["==", K, 1], ["!", ["boolean", ["feature-state", "p"], false]]],
  0.9,
  0,
];

/**
 * `fill-color` of the veil over hexes outside a selected area: drawn over a
 * place that has its state, except the area's own hexes (feature state `in`).
 */
export function veilColour(colour: string): ExpressionSpecification {
  return ["case", ["all", [">=", K, 0], ["!", ["boolean", ["feature-state", "in"], false]]], colour, TRANSPARENT];
}

/** `line-color` of the hairlines between hexes: drawn once a place has its state. */
export const edgeColour: ExpressionSpecification = ["case", [">=", K, 0], "#f7f8f6", TRANSPARENT];

/**
 * `line-opacity` outlining places whose value lies in [min, max) (legend
 * hover); `tol` as in `classIndex`. With `layerIndex`, only places that hold
 * that layer's values (feature state `l`) are outlined, never another
 * layer's values still in state while the new ones load.
 */
export function rangeOpacity(range: { min: number; max: number }, tol = 0, layerIndex?: number): ExpressionSpecification {
  const conds: ExpressionSpecification[] = [["==", K, 0], [">=", V, range.min - tol], ["<", V, range.max - tol]];
  if (layerIndex !== undefined) conds.push(["==", L, layerIndex]);
  return ["case", ["all", ...conds], 1, 0];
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


