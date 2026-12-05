import type { MapController } from "./map";
import type { Props } from "./place";
import type { RankInput } from "./rank";
import type { Store } from "./state";
import type { Slots } from "./ui/shell";
import type { Layer, LayersFile, LevelId, Stats } from "./types";

/**
 * `unavailable`: the figures could not be read after bounded retries (card asks to zoom in).
 * `failed`: with `unavailable`, the place's details (names.json) could not be loaded (card says so).
 */
export type Selection = { level: LevelId; id: string; props: Props | null; unavailable?: boolean; failed?: boolean } | null;

/**
 * Everything the panel (Task 11) needs, handed to `mountPanel(app)` once the
 * shell, store and map exist.
 */
export interface App {
  contract: LayersFile;
  layers: Layer[];
  /** Statistics per layer, filled as they load (the active layer's first; see `onData`). */
  stats: Stats;
  store: Store;
  map: MapController;
  slots: Slots;
  /** The active layer object for the current view. */
  layer(): Layer;
  /** Level coloured on screen right now (finest visible level for the legend). */
  visibleLevel(): LevelId;
  /** Class tolerance of a layer's values at a level: half the value file's quantisation step. */
  tol(level: string, layerId: string): number;
  /** URL of a file in the current data version (search.json, manifest.json). */
  dataUrl(file: string): string;
  /** Selection changes with feature properties when known (they load from the value files). */
  onSelect(fn: (sel: Selection) => void): () => void;
  /** Re-run when the language changes, so components can re-render text. */
  onLang(fn: () => void): () => void;
  /** Re-run when more data (statistics) arrives. */
  onData(fn: () => void): () => void;
  /**
   * What the card's rank lines need for a place, from memory only (no
   * fetch); `values` undefined while the layer's file at that level is not
   * fully loaded. See `onRankData`.
   */
  rankInput(level: LevelId, id: string, layer: Layer): RankInput | null;
  /** Re-run when the active layer's value file arrives at the selected place's level (the rank can show). */
  onRankData(fn: () => void): () => void;
  /** Phone sheet control (no-ops on desktop). */
  sheet: { expand(): void; collapse(): void };
}
