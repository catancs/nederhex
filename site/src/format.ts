import { formatNumber, unitLabel } from "./i18n";
import type { Lang, Layer } from "./types";

/** Decimal places shown per unit. */
const DIGITS: Record<string, number> = {
  count: 0,
  "per km2": 0,
  "%": 1,
  persons: 2,
  "k EUR": 0,
  km: 1,
  "m NAP": 1,
  score: 2,
};

export function digitsFor(layer: Layer): number {
  return DIGITS[layer.unit] ?? 1;
}

/** "3.812 per km² land", "24,1%", "412 duizend euro". */
export function formatValue(layer: Layer, v: number, lang?: Lang): string {
  const n = formatNumber(v, digitsFor(layer), lang);
  if (layer.unit === "%") return `${n}%`;
  if (layer.unit === "count") return n;
  return `${n} ${unitLabel(layer.unit, lang)}`;
}

/** Short tick label without the unit word (legend ends). */
export function formatTick(layer: Layer, v: number, lang?: Lang): string {
  const d = Math.abs(v) >= 100 ? 0 : digitsFor(layer);
  const n = formatNumber(v, d, lang);
  return layer.unit === "%" ? `${n}%` : n;
}
