/**
 * Idle-time prefetch order (pure), as two queues that the store runs side by
 * side (one lane each; a lane whose queue is empty helps the other):
 *
 * - `layers`: the other layers (in the layer list order) at the levels on
 *   screen, then at the adjacent levels (one zoom step away). A layer switch
 *   is what a visitor does most, so this starts right after the first screen.
 * - `levels`: the active layer elsewhere, so a zoom does not wait: id list,
 *   sparse flags, values and polygons of the levels on screen, then the
 *   adjacent levels, then the other levels drawn in this mode, then the
 *   levels of the other mode.
 *
 * The store fetches each file at most once, so items already in memory cost nothing.
 */

export type PrefetchItem =
  | { kind: "ids"; level: string }
  | { kind: "sparse"; level: string }
  | { kind: "values"; level: string; layer: string }
  | { kind: "prepare"; level: string };

export interface PlanInput {
  /** The active layer's id. */
  layer: string;
  /** Every layer, in the layer list order, with the levels it exists at. */
  layers: { id: string; levels: readonly string[] }[];
  /** Levels drawn in the current mode (for the active layer). */
  drawn: string[];
  /** Of those, the ones on screen now. */
  onScreen: string[];
  /** Of those, the ones within one zoom step of the view (adjacent), not on screen. */
  adjacent: string[];
  /** Levels of the other mode that carry the active layer. */
  otherMode: string[];
  isHex(level: string): boolean;
  /** Whether hex polygons are prepared (hexes mode). */
  hexMode: boolean;
}

export interface Plan {
  levels: PrefetchItem[];
  layers: PrefetchItem[];
}

export function prefetchPlan(p: PlanInput): Plan {
  let out: PrefetchItem[] = [];
  const seen = new Set<string>();
  const push = (item: PrefetchItem) => {
    const key = item.kind === "values" ? `values:${item.level}:${item.layer}` : `${item.kind}:${item.level}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(item);
  };
  const has = (layerId: string, level: string) => !!p.layers.find((l) => l.id === layerId)?.levels.includes(level);
  const base = (level: string, geometry: boolean) => {
    if (p.isHex(level)) push({ kind: "ids", level });
    if (p.isHex(level)) push({ kind: "sparse", level });
    if (has(p.layer, level)) push({ kind: "values", level, layer: p.layer });
    if (geometry && p.hexMode && p.isHex(level)) push({ kind: "prepare", level });
  };
  const otherLayers = (levels: string[]) => {
    for (const l of p.layers) {
      if (l.id === p.layer) continue;
      for (const level of levels) if (l.levels.includes(level)) push({ kind: "values", level, layer: l.id });
    }
  };

  const levels = (out = []);
  for (const level of p.onScreen) base(level, true);
  for (const level of p.adjacent) base(level, true);
  for (const level of p.drawn) base(level, false);
  for (const level of p.otherMode) base(level, false);
  const layers = (out = []);
  otherLayers(p.onScreen);
  otherLayers(p.adjacent);
  return { levels, layers };
}
