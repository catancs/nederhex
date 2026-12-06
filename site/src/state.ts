import type { Lang, Layer, LevelId } from "./types";
import { ADMIN_LEVELS, HEX_LEVELS } from "./types";

export type Mode = "hexes" | "areas";
export type View = {
  lang: Lang;
  layer: string;
  mode: Mode;
  selected: { level: string; id: string } | null;
  z: number;
  lat: number;
  lon: number;
};

export function hasHexes(layer: Layer): boolean {
  return layer.levels.some((l) => HEX_LEVELS.includes(l));
}

/**
 * The mode actually drawn. `view.mode` is the user's choice and is never
 * overwritten; area-only layers (no hex levels) force "areas" while active.
 */
export function effectiveMode(view: View, layer: Layer): Mode {
  if (view.mode === "hexes" && !hasHexes(layer)) return "areas";
  return view.mode;
}

/** True when a layer forces areas against the user's hexes choice. */
export function isForcedAreas(view: View, layer: Layer): boolean {
  return view.mode === "hexes" && !hasHexes(layer);
}

/**
 * Whether a selection can stand in the effective mode: its level must be one
 * of the layer's. Areas mode takes areas only; hexes mode takes hexes and
 * areas too (an area searched for stays selected over its hexagons).
 */
export function selectionFits(level: string, mode: Mode, layer: Layer): boolean {
  if (!layer.levels.includes(level as LevelId)) return false;
  return mode === "hexes" || !HEX_LEVELS.includes(level as LevelId);
}

/**
 * The selection a search or extremes pick leaves: the area itself when it can
 * stand in the drawn mode, otherwise none (a woonplaats, or a layer without
 * the area's level, only moves the map; a new place clears the old one).
 */
export function pickSelection(entry: { level: string; id: string }, mode: Mode, layer: Layer): View["selected"] {
  if (!ADMIN_LEVELS.includes(entry.level as LevelId) || !selectionFits(entry.level, mode, layer)) return null;
  return { level: entry.level, id: entry.id };
}

type Listener = (view: View, prev: View) => void;

export interface Store {
  get(): View;
  set(patch: Partial<View>): void;
  subscribe(fn: Listener): () => void;
}

export function createStore(initial: View): Store {
  let view = initial;
  const listeners = new Set<Listener>();
  const queue: Partial<View>[] = [];
  let dispatching = false;
  const differs = (a: View, b: View) =>
    (Object.keys(a) as (keyof View)[]).some((k) =>
      k === "selected"
        ? a.selected?.id !== b.selected?.id || a.selected?.level !== b.selected?.level
        : a[k] !== b[k],
    );
  return {
    get: () => view,
    set(patch) {
      // sets made by a listener run after every listener saw the current change
      queue.push(patch);
      if (dispatching) return;
      dispatching = true;
      try {
        while (queue.length) {
          const prev = view;
          const next = { ...view, ...queue.shift() };
          if (!differs(next, prev)) continue;
          view = next;
          for (const fn of listeners) fn(view, prev);
        }
      } finally {
        dispatching = false;
      }
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

/** App-wide store; main.ts initialises it from the URL hash. */
export let store: Store = createStore({
  lang: "nl",
  layer: "density",
  mode: "hexes",
  selected: null,
  z: 7,
  lat: 52.2,
  lon: 5.3,
});

export function initStore(view: View): Store {
  store = createStore(view);
  return store;
}
