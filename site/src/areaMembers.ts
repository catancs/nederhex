import type { Names } from "./data/store";

/** Slot of an area level in a names.json hex row `[gm_index, wk_index, bu_index]`. */
const SLOT = { gm: 0, wk: 1, bu: 2 } as const;

/**
 * Indices of the hexes of `hexLevel` that belong to an area: those whose
 * names.json row names it in the area's slot (the pipeline gives each hex
 * the area holding most of its residents, so a small area may own none).
 */
export function areaMembers(names: Names, hexLevel: string, areaLevel: "gm" | "wk" | "bu", areaIndex: number): number[] {
  const rows = names[hexLevel];
  const slot = SLOT[areaLevel];
  const out: number[] = [];
  if (!rows) return out;
  for (let i = 0; i < rows.length; i++) if (rows[i]?.[slot] === areaIndex) out.push(i);
  return out;
}
