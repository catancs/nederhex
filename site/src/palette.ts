/**
 * Colour ramps. Sequential "polder": pale dune sand through meadow green and
 * ditch teal to deep peat-water ink. Diverging terrain: polder-water blues
 * below NAP 0, then dune, heath and moraine browns above it.
 */
export const SEQ = ["#f4f1d0", "#d6e6b2", "#a6d09f", "#6db39b", "#3f9094", "#2f6987", "#2d4572", "#2a2752"];
export const BELOW = ["#173a6e", "#2a5a93", "#4a7fb4", "#7ea6cf", "#b8d1e6"];
export const ABOVE = ["#eeecc8", "#d8dca2", "#b9c985", "#98b06c", "#c4a466", "#ab804c", "#8a5e36", "#694326", "#4a2c19"];
/** Diverging score palette (Leefbaarometer): plum for weak, green for good. */
export const SCORE = ["#7b2d5b", "#a8577e", "#cf8fa6", "#ecc6cf", "#f1efe6", "#cfe3bf", "#97c48f", "#5d9e66", "#2f7445"];
export const NODATA = "#c9c9c4";

function hexToRgb(h: string): [number, number, number] {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function rgbToHex([r, g, b]: number[]): string {
  return "#" + [r, g, b].map((x) => Math.round(x).toString(16).padStart(2, "0")).join("");
}

/** Sample a ramp at t in [0, 1] with linear RGB interpolation. */
export function sample(ramp: string[], t: number): string {
  const x = Math.min(1, Math.max(0, t)) * (ramp.length - 1);
  const i = Math.min(ramp.length - 2, Math.floor(x));
  const f = x - i;
  const a = hexToRgb(ramp[i]);
  const b = hexToRgb(ramp[i + 1]);
  return rgbToHex(a.map((v, k) => v + (b[k] - v) * f));
}

/** n evenly spaced colours from a ramp. */
export function spread(ramp: string[], n: number): string[] {
  if (n <= 0) return [];
  if (n === 1) return [sample(ramp, 0.5)];
  return Array.from({ length: n }, (_, i) => sample(ramp, i / (n - 1)));
}
