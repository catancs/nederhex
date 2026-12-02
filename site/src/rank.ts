import { formatNumber } from "./i18n";
import { LOW_FIRST } from "./layers";
import type { Lang } from "./types";

export interface Rank {
  /** 1 = first in the layer's direction (highest, or lowest for low-first layers). */
  rank: number;
  /** Places counted: those with a value, not excluded, inside `within`. */
  of: number;
  /** Another counted place has exactly the same value. */
  joint: boolean;
}

/** A group the place is also ranked within: its province (gm) or its municipality (wk, bu). */
export interface RankGroup {
  kind: "prov" | "gm";
  /** Province or municipality name in the card's language. */
  name: string;
  /** Whether place i (same level) belongs to the group. */
  within: (i: number) => boolean;
}

export interface RankInput {
  /**
   * The active layer's values at the card's level, fully loaded; undefined
   * while the file (or a sparse bitset the exclusion needs) is pending or
   * failed. Never another layer's array.
   */
  values: ArrayLike<number | null> | undefined;
  /** The place's position in the level. */
  index: number;
  /** Places without a value in the map's sense besides null/NaN (see data/store stateFor). */
  excluded: (i: number) => boolean;
  group?: RankGroup | null;
}

const missing = (v: number | null | undefined): boolean => v === null || v === undefined || Number.isNaN(v);

/**
 * Rank of place `index` among the places with a value (null and NaN are no
 * value; `excluded` drops more, e.g. sparse hexes), optionally only those
 * `within` a group (the place's province or municipality). One pass over
 * the array. Null when the place itself has no value or is excluded.
 */
export function rankOf(
  values: ArrayLike<number | null>,
  excluded: (i: number) => boolean,
  index: number,
  lowFirst: boolean,
  within?: (i: number) => boolean,
): Rank | null {
  const mine = values[index];
  if (mine === null || missing(mine) || excluded(index) || (within && !within(index))) return null;
  let ahead = 0;
  let of = 0;
  let joint = false;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v === null || missing(v)) continue;
    if (within && !within(i)) continue;
    if (excluded(i)) continue;
    of++;
    if (i === index) continue;
    if (v === mine) joint = true;
    else if (lowFirst ? v < mine : v > mine) ahead++;
  }
  return { rank: ahead + 1, of, joint };
}

/** Whether 1st means the highest value ("high") or the lowest ("low", distances). */
export function rankDirectionFor(layerId: string): "high" | "low" {
  return LOW_FIRST.has(layerId) ? "low" : "high";
}

/** "1st", "22nd", "1,204th" in English; "1e", "1.204e" in Dutch. */
export function ordinal(n: number, lang: Lang): string {
  const s = formatNumber(n, 0, lang);
  if (lang === "nl") return `${s}e`;
  const h = n % 100;
  if (h >= 11 && h <= 13) return `${s}th`;
  const d = n % 10;
  return `${s}${d === 1 ? "st" : d === 2 ? "nd" : d === 3 ? "rd" : "th"}`;
}
