import type { Mode } from "./state";
import type { LevelId } from "./types";

/** Zoom band per level: visible for minzoom <= z < maxzoom. */
export const BANDS: Record<LevelId, { min: number; max: number }> = {
  h81: { min: 0, max: 7.5 },
  h9: { min: 7.5, max: 10 },
  h1: { min: 10, max: 24 },
  gm: { min: 0, max: 9 },
  wk: { min: 9, max: 11.5 },
  bu: { min: 11.5, max: 24 },
};

const HEX: LevelId[] = ["h81", "h9", "h1"];
const ADMIN: LevelId[] = ["gm", "wk", "bu"];

/** The level filled with colour at zoom z in a mode. */
export function levelAt(mode: Mode, z: number): LevelId {
  const list = mode === "hexes" ? HEX : ADMIN;
  return list.find((l) => z >= BANDS[l].min && z < BANDS[l].max) ?? list[list.length - 1];
}

/** The admin level outlined at zoom z (drawn over hexes in hexes mode). */
export function outlineAt(z: number): LevelId {
  return levelAt("areas", z);
}
