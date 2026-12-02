import type { Index, Names, Store } from "./data/store";
import { HEX_LEVELS, type LayersFile, type LevelId } from "./types";

/**
 * A place's figures for the card, the tooltip and the legend tick, read from
 * the split data (value files, sparse bitset, names.json) instead of tile
 * properties. The shape is the one the old tiles had: `id`, `name`,
 * `gm_name` / `wk_name` / `bu_name`, `sparse` and one key per layer field,
 * absent when the value is null (tippecanoe dropped null properties), so the
 * card and the no-data reasons read it unchanged.
 */
export type Props = Record<string, string | number | boolean | null | undefined>;

/** Layers the card reads besides the active one: related figures and the no-data reasons' inputs. */
const CARD_FIELDS = ["pop", "density", "income", "elev_med", "homes"];

/** Value files a place card at `level` needs, for the active layer `layerId` (those present at the level). */
export function placeLayers(index: Index, level: string, layerId: string): string[] {
  const at = index.levels[level]?.layers ?? {};
  const out = new Set<string>();
  for (const id of [layerId, ...CARD_FIELDS]) if (at[id]) out.add(id);
  return [...out];
}

const nameOf = (names: Names | null, level: string, i: unknown): string | undefined => {
  if (!names || typeof i !== "number") return undefined;
  const row = names[level]?.[i];
  return typeof row?.[0] === "string" ? row[0] : undefined;
};

/**
 * Props of feature `i` of `level` from whatever is loaded now (synchronous):
 * every contract layer whose values are in, the sparse flag and, with
 * `names`, the place and parent names.
 */
export function placeProps(store: Store, contract: LayersFile, names: Names | null, level: string, i: number, id: string): Props {
  const p: Props = { id };
  for (const l of contract.layers) {
    const v = store.valueAt(level, l.id, i);
    if (typeof v === "number") p[l.field] = v;
  }
  for (const extra of CARD_FIELDS) {
    if (extra in p) continue;
    const v = store.valueAt(level, extra, i);
    if (typeof v === "number") p[extra] = v;
  }
  const isHex = HEX_LEVELS.includes(level as LevelId);
  // sparse is a hex-only flag; the rule per layer (sparseApplies) is applied by the readers
  p.sparse = isHex ? store.sparseAt(level, i) === true : false;
  if (names) {
    const row = names[level]?.[i];
    if (row) {
      if (isHex) {
        const [gm, wk, bu] = row;
        p.gm_name = nameOf(names, "gm", gm);
        p.wk_name = nameOf(names, "wk", wk);
        p.bu_name = nameOf(names, "bu", bu);
      } else {
        const [name, gm, wk] = row;
        if (typeof name === "string") p.name = name;
        p.gm_name = nameOf(names, "gm", gm);
        p.wk_name = nameOf(names, "wk", wk);
      }
    }
  }
  for (const k of Object.keys(p)) if (p[k] === undefined) delete p[k];
  return p;
}

/**
 * Loads what a place card needs (ids, the card's value files, the sparse
 * bitset, names) and returns its props; null when the id is not in the data.
 * Needs no map, tiles or search index: works for places off screen.
 */
export async function loadPlace(store: Store, contract: LayersFile, level: string, id: string, layerId: string): Promise<Props | null> {
  const index = await store.init();
  if (!index.levels[level]) return null;
  await store.ids(level);
  const i = store.indexOf(level, id);
  if (i < 0) return null;
  const layers = placeLayers(index, level, layerId);
  const isHex = HEX_LEVELS.includes(level as LevelId);
  const [names] = await Promise.all([
    store.names(),
    ...layers.map((l) => store.values(level, l)),
    isHex ? store.sparse(level) : Promise.resolve(null),
  ]);
  return placeProps(store, contract, names as Names, level, i, id);
}
