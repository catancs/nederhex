import type { MapController, Props } from "./map";
import type { Store } from "./state";
import type { Slots } from "./ui/shell";
import type { Layer, LayersFile, LevelId, Stats } from "./types";

/** `unavailable`: the figures could not be read after bounded retries (card asks to zoom in). */
export type Selection = { level: LevelId; id: string; props: Props | null; unavailable?: boolean } | null;

/**
 * Everything the panel (Task 11) needs, handed to `mountPanel(app)` once the
 * shell, store and map exist.
 */
export interface App {
  contract: LayersFile;
  layers: Layer[];
  stats: Stats;
  store: Store;
  map: MapController;
  slots: Slots;
  /** The active layer object for the current view. */
  layer(): Layer;
  /** Level coloured on screen right now (finest visible level for the legend). */
  visibleLevel(): LevelId;
  /** Selection changes with feature properties when known (click gives them immediately). */
  onSelect(fn: (sel: Selection) => void): () => void;
  /** Re-run when the language changes, so components can re-render text. */
  onLang(fn: () => void): () => void;
  /** Phone sheet control (no-ops on desktop). */
  sheet: { expand(): void; collapse(): void };
}
