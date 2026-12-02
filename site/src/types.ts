/** Shapes of the frozen layer contract (repo-root layers.json). */
export type LevelId = "h81" | "h9" | "h1" | "gm" | "wk" | "bu";
export type Lang = "nl" | "en";
export type Labels = { nl: string; en: string };

export interface Layer {
  id: string;
  field: string;
  levels: LevelId[];
  unit: string;
  /** One reference year, or one per family (e.g. d_train: hex grid 2024, admin 2025). */
  year: Year;
  source: string;
  scale: "quantile" | "fixed";
  palette: "seq" | "div";
  group: string;
  labels: Labels;
  breaks?: number[] | null;
  /** One label per class for fixed scales (breaks.length + 1 entries), e.g. Leefbaarometer. */
  class_labels?: Labels[];
}

export type Year = number | string | { hex: string | number; admin: string | number };

export interface LevelDef {
  kind: "hex" | "admin";
  area_km2?: number;
  labels: Labels;
}

export interface LayersFile {
  version: number;
  levels: Record<LevelId, LevelDef>;
  attribution: Record<string, Labels>;
  layers: Layer[];
}

/** stats.json: { [layer]: { [level]: LevelStats } } */
export interface Extreme {
  id: string;
  name: string;
  value: number;
}
export interface LevelStats {
  p2: number;
  p98: number;
  nl: number;
  bins: number[];
  counts: number[];
  top?: Extreme[];
  bottom?: Extreme[];
  /** Hex levels: how many hexes are `sparse` (fewer than 5 residents per 100 m square). */
  sparse_count?: number;
}
export type Stats = Record<string, Partial<Record<LevelId, LevelStats>>>;

export const HEX_LEVELS: LevelId[] = ["h81", "h9", "h1"];
export const ADMIN_LEVELS: LevelId[] = ["gm", "wk", "bu"];
export const ALL_LEVELS: LevelId[] = [...HEX_LEVELS, ...ADMIN_LEVELS];
