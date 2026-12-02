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

/** Zoom span over which adjacent hex levels crossfade, centred on the band edge. */
export const CROSSFADE = 0.5;

/**
 * Zoom range of a hex level's fill and hairline layers: its band widened by
 * half the crossfade at each inner edge, so the neighbouring level is still
 * (or already) drawn while the two crossfade.
 */
export function hexLayerZoom(level: LevelId): { minzoom: number; maxzoom: number } {
  const b = BANDS[level];
  const h = CROSSFADE / 2;
  return { minzoom: b.min > 0 ? b.min - h : 0, maxzoom: b.max < 24 ? b.max + h : 24 };
}

type Opacity = number | ["interpolate", ["linear"], ["zoom"], ...number[]];

/**
 * Opacity of a hex level's fill, camera-only (zoom), so MapLibre evaluates it
 * at the exact zoom. Around each inner band edge e the finer level fades in
 * over [e - 0.25, e] while the coarser one stays drawn, then the coarser fades
 * out over [e, e + 0.25]: some level is fully drawn at every zoom and the
 * overlap is 0.5 zoom. Admin levels keep their sharp bands.
 */
export function crossfadeOpacity(level: LevelId, base: number): Opacity {
  if (!HEX.includes(level)) return base;
  const { min, max } = BANDS[level];
  const h = CROSSFADE / 2;
  const stops: number[] = [];
  if (min > 0) stops.push(min - h, 0, min, base);
  if (max < 24) stops.push(max, base, max + h, 0);
  if (!stops.length) return base;
  return ["interpolate", ["linear"], ["zoom"], ...stops];
}
