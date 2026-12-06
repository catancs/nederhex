import maplibregl, { type ExpressionSpecification, type MapGeoJSONFeature, type Map as MLMap } from "maplibre-gl";
import { BANDS, crossfadeOpacity, hexLayerZoom, levelAt, outlineAt } from "./bands";
import { MAX_BOUNDS, NL_FIT } from "./bounds";
import { LatestOnly, type Index, type Store as DataStore } from "./data/store";
import { edgeColour, fillColourAll, nodataOpacity, rangeOpacity, sparseApplies, sparseColour, veilColour } from "./layers";
import { createAdminTiles } from "./adminTiles";
import { areaMembers } from "./areaMembers";
import { placeProps, type Props } from "./place";
import { effectiveMode, type View } from "./state";
import { hatchImage } from "./hatch";
import { hexesInBox } from "./data/hexgeom";
import { prefetchPlan, type PrefetchItem } from "./prefetchPlan";
import { createRetry } from "./retry";
import { createWriteQueue } from "./writeQueue";
import type { FeatureStateValue } from "./data/store";
import { ADMIN_LEVELS, ALL_LEVELS, HEX_LEVELS, type Layer, type LayersFile, type LevelId, type Stats } from "./types";
import { MAX_ZOOM, MIN_ZOOM } from "./urlstate";

import basemap from "./basemap.json";

/**
 * Basemap: OpenFreeMap Positron, trimmed and bundled (src/basemap.json, see its
 * metadata): no style request, fewer layers, paint transitions off so a layer
 * switch recolours at once (the hex crossfade is zoom-driven, not a transition).
 */
export const BASEMAP = basemap as unknown as maplibregl.StyleSpecification;
/** Vector source of the admin areas (static geometry-only tiles, feature id = `i`). */
export const ADMIN_SOURCE = "nx-admin";
export { NL_FIT };
export type { Props };

export interface MapDeps {
  contract: LayersFile;
  /** Shared statistics, filled per layer as they load (see `statsFor`). */
  stats: Stats;
  store: DataStore;
  index: Index;
  /** Resolves once `stats[layerId]` is in (or failed to load). */
  statsFor(layerId: string): Promise<void>;
  /** Called when the user clicks a place (or empty map: null). */
  onSelect(sel: { level: LevelId; id: string; props: Props } | null): void;
  /** Called after the user moves the map. */
  onMove(pos: { z: number; lat: number; lon: number }): void;
  /** Called when the pointer hovers a place (null when it leaves). */
  onHover?(hit: { level: LevelId; props: Props; point: { x: number; y: number } } | null): void;
}

export interface MapController {
  map: MLMap;
  /** Re-style for a new view (layer, mode, lang, selection, position). */
  apply(view: View): void;
  /** Level currently coloured for a mode at the map's zoom. */
  visibleLevel(): LevelId;
  /** Outline places whose value lies in [min, max) at the visible level; null clears. */
  highlightRange(range: { min: number; max: number } | null): void;
  /** Fit a [w, s, e, n] box (search results), optionally keeping the zoom inside a band. */
  fitBbox(bbox: [number, number, number, number], opts?: { minZoom?: number; maxZoom?: number }): void;
  ready: Promise<void>;
  /** Resolves at the first frame that draws our data (hexes, or areas in areas mode). */
  firstPaint: Promise<void>;
  /** Re-set the colour scales of applied levels (statistics arrived late). */
  restyle(): void;
}

const id = {
  fill: (l: string) => `nx-fill-${l}`,
  nodata: (l: string) => `nx-nodata-${l}`,
  sparse: (l: string) => `nx-sparse-${l}`,
  edge: (l: string) => `nx-edge-${l}`,
  outline: (l: string) => `nx-outline-${l}`,
  hl: (l: string) => `nx-hl-${l}`,
  range: (l: string) => `nx-range-${l}`,
  veil: (l: string) => `nx-veil-${l}`,
  focusCasing: (l: string) => `nx-focus-casing-${l}`,
  focus: (l: string) => `nx-focus-${l}`,
  spot: (l: string) => `nx-focus-fill-${l}`,
};
const isHex = (l: LevelId) => HEX_LEVELS.includes(l);
const sourceOf = (l: LevelId) => (isHex(l) ? `nx-${l}` : ADMIN_SOURCE);
/** Source maxzoom per hex level; MapLibre overzooms beyond (hex edges are straight). */
const HEX_MAXZOOM: Record<string, number> = { h81: 8, h9: 10, h1: 12 };
/** A level is "near" (loaded and prepared ahead) within this many zoom steps of its band. */
const NEAR = 1;
/** Levels with more places than this are written view first, the rest in idle-time slices (h1, bu). */
const CHUNK_OVER = 5000;
/** Fill opacity factor while a level waits for the new layer's values (the old colours are still in feature state). */
const PENDING_DIM = 0.3;
/** Feature state of a cleared place: nothing drawn (see `clearStates`). */
const CLEARED = { v: null, k: -1 };
/**
 * Opacity of the veil over the hexes outside a selected area (in the basemap's
 * background colour): 0.75 leaves a quarter of their colour, enough to read
 * the map around the area, little enough that the area stands out.
 */
const VEIL = 0.75;
const VEIL_COLOUR = "rgb(242,243,240)";
/** Levels whose area can own no h1 hexagon (a gemeente always owns some): they get a spotlight fill instead. */
const SPOT_LEVELS: LevelId[] = ["wk", "bu"];

function labelExpression(lang: string): ExpressionSpecification {
  return ["coalesce", ["get", `name:${lang}`], ["get", "name:latin"], ["get", "name"]];
}

/* Tile protocols ----------------------------------------------------------- */

// Registered once; the handlers read the current app's store.
let protocolStore: DataStore | null = null;
let adminTiles: ReturnType<typeof createAdminTiles> | null = null;

function registerProtocols(store: DataStore, index: Index) {
  if (!protocolStore) {
    // hex tiles are built in the geometry worker; the main thread only relays the bytes
    maplibregl.addProtocol("nxhex", async (params) => {
      const m = /^nxhex:\/\/(h81|h9|h1)\/(\d+)\/(\d+)\/(\d+)/.exec(params.url);
      if (!m || !protocolStore) return { data: new ArrayBuffer(0) };
      return { data: await protocolStore.hexTile(m[1], +m[2], +m[3], +m[4]) };
    });
    // admin tiles: static files, only listed ones requested (see adminTiles.ts)
    maplibregl.addProtocol("nxadm", async (params, abort) => {
      const m = /^nxadm:\/\/(\d+)\/(\d+)\/(\d+)/.exec(params.url);
      if (!m || !adminTiles) return { data: new ArrayBuffer(0) };
      return { data: await adminTiles.load(+m[1], +m[2], +m[3], abort.signal) };
    });
  }
  protocolStore = store;
  adminTiles = createAdminTiles({ url: (p) => store.url(p), template: index.tiles.url });
}

/* Map ------------------------------------------------------------------------ */

export function createMap(container: HTMLElement, view: View, deps: MapDeps): MapController {
  const { store, index } = deps;
  registerProtocols(store, index);
  const layersById = new Map(deps.contract.layers.map((l) => [l.id, l]));
  const layerIndex = new Map(deps.contract.layers.map((l, i) => [l.id, i]));
  let current = view;
  let hovered: { level: LevelId; i: number } | null = null;
  let selected: { level: LevelId; i: number; id: string } | null = null;
  const selectGuard = new LatestOnly();
  let labelLang = "";
  let styledLayer = "";
  let styledMode = "";
  let loaded = false;
  let adminAdded = false;
  let painted = false;
  /**
   * Layer whose values are drawn at each level ("" when none): written for
   * the places in view, perhaps still being written elsewhere (`writes`).
   */
  const applied: Record<string, string> = {};
  /** Whether a level's feature state holds values of some layer (false: never written, or cleared). */
  const filled: Record<string, boolean> = {};
  /** Levels dimmed while they wait for the active layer's values. */
  const dimmed: Record<string, boolean> = {};
  const writes = createWriteQueue();
  const guards: Record<string, LatestOnly> = {};
  for (const l of ALL_LEVELS) guards[l] = new LatestOnly();
  /** Last position the map reported or was sent to; only other changes (hash edits) move the map. */
  let known = { z: view.z, lat: view.lat, lon: view.lon };

  const map = new maplibregl.Map({
    container,
    style: structuredClone(BASEMAP),
    center: [view.lon, view.lat],
    zoom: view.z,
    minZoom: MIN_ZOOM,
    maxZoom: MAX_ZOOM,
    maxBounds: [
      [MAX_BOUNDS[0], MAX_BOUNDS[1]],
      [MAX_BOUNDS[2], MAX_BOUNDS[3]],
    ],
    attributionControl: false,
    dragRotate: false,
    pitchWithRotate: false,
    renderWorldCopies: false,
    fadeDuration: 0,
  });
  if (import.meta.env.DEV) (window as unknown as { __nx: MLMap }).__nx = map;
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");

  const layerOf = (v: View): Layer => layersById.get(v.layer) ?? deps.contract.layers[0];
  const modeOf = (v: View) => effectiveMode(v, layerOf(v));
  const tol = (level: string, layerId: string) => store.step(level, layerId) / 2;
  const target = (level: LevelId, i: number) => ({ source: sourceOf(level), sourceLayer: level, id: i });
  const hasSource = (level: LevelId) => !!map.getSource(sourceOf(level));
  let symbolsBefore: string | undefined;

  /* Layers ------------------------------------------------------------------- */

  /**
   * A level's value-fill colour for every layer at the level, as one
   * expression keyed by feature state `l` (see `fillColourAll`). `key` names
   * the layers and which of them have their statistics in.
   */
  function fillPaint(level: LevelId) {
    // every layer of the level: one without statistics yet gets the flat fallback colour of
    // `scaleFor`, as before; the key notes which have statistics, so their arrival rebuilds once
    const branches = deps.contract.layers
      .filter((l) => l.levels.includes(level))
      .map((l) => ({ layer: l, index: layerIndex.get(l.id)!, tol: tol(level, l.id) }));
    return {
      key: branches.map((b) => (deps.stats[b.layer.id] ? b.layer.id : `${b.layer.id}?`)).join(","),
      expr: fillColourAll(branches, level, deps.stats),
    };
  }
  /** Layers in each level's fill expression, as set on the map. */
  const fillKey: Record<string, string> = {};
  /**
   * Brings a level's fill expression up to the statistics in memory. Only a
   * change re-lays out the level's tiles: once per new set of statistics,
   * not per layer switch.
   */
  function setFill(level: LevelId) {
    if (!map.getLayer(id.fill(level))) return;
    const { key, expr } = fillPaint(level);
    if (fillKey[level] === key) return;
    fillKey[level] = key;
    map.setPaintProperty(id.fill(level), "fill-color", expr);
  }

  const band = (l: LevelId) => ({ minzoom: BANDS[l].min, maxzoom: Math.min(24, BANDS[l].max) });
  const selectedOrHover: ExpressionSpecification = [
    "any",
    ["boolean", ["feature-state", "selected"], false],
    ["boolean", ["feature-state", "hover"], false],
  ];

  function addFills(l: LevelId, before: string | undefined) {
    const common = { source: sourceOf(l), "source-layer": l };
    const fade = isHex(l) ? hexLayerZoom(l) : band(l);
    // value fill: colour from feature state, transparent without a value; zoom-only opacity crossfades hex levels
    map.addLayer(
      { id: id.fill(l), type: "fill", ...common, ...fade, layout: { visibility: "none" }, paint: { "fill-color": fillPaint(l).expr, "fill-opacity": crossfadeOpacity(l, 0.86) } },
      before,
    );
    fillKey[l] = fillPaint(l).key;
    // hatched no data (fill-pattern cannot read feature state: its opacity does), sharp band
    map.addLayer(
      { id: id.nodata(l), type: "fill", ...common, ...band(l), layout: { visibility: "none" }, paint: { "fill-pattern": "nx-hatch", "fill-opacity": nodataOpacity } },
      before,
    );
    if (isHex(l)) {
      // "very few residents": its own pale class, not hatched no-data
      map.addLayer(
        { id: id.sparse(l), type: "fill", ...common, ...fade, layout: { visibility: "none" }, paint: { "fill-color": sparseColour, "fill-opacity": crossfadeOpacity(l, 0.92) } },
        before,
      );
      // hairline gaps between hexes keep the grid legible
      map.addLayer(
        {
          id: id.edge(l),
          type: "line",
          ...common,
          ...fade,
          layout: { visibility: "none" },
          paint: {
            "line-color": edgeColour,
            "line-opacity": crossfadeOpacity(l, 0.75),
            "line-width": ["interpolate", ["linear"], ["zoom"], 5, 0.3, 9, 0.6, 13, 1.2],
          },
        },
        before,
      );
      // veil over the hexes outside a selected area (see `updateFocus`): its colour reads feature state `in`
      // and is never changed; its zoom-only opacity is switched on per level, so no tile re-layout.
      // Hidden (so the worker skips it) until the first area is selected over hexagons after first paint.
      map.addLayer(
        {
          id: id.veil(l),
          type: "fill",
          ...common,
          ...fade,
          layout: { visibility: "none" },
          paint: { "fill-color": veilColour(VEIL_COLOUR), "fill-opacity": 0, "fill-antialias": false },
        },
        before,
      );
    }
  }

  function addLines(l: LevelId, before: string | undefined) {
    const common = { source: sourceOf(l), "source-layer": l, ...band(l) };
    map.addLayer(
      { id: id.range(l), type: "line", ...common, layout: { "line-join": "round", visibility: "none" }, paint: { "line-color": "#1b2430", "line-width": 1.6, "line-opacity": 0 } },
      before,
    );
    map.addLayer(
      {
        id: id.hl(l),
        type: "line",
        ...common,
        layout: { "line-join": "round", visibility: "none" },
        paint: {
          "line-color": ["case", ["boolean", ["feature-state", "selected"], false], "#1b2430", "#ffffff"],
          "line-width": ["case", ["boolean", ["feature-state", "selected"], false], 2.6, 2],
          "line-opacity": ["case", selectedOrHover, 1, 0],
        },
      },
      before,
    );
  }

  /** Hex sources and layers; admin ones come later (`addAdmin`) below the same symbols. */
  function addHexLayers() {
    const { image, pixelRatio } = hatchImage();
    if (!map.hasImage("nx-hatch")) map.addImage("nx-hatch", image, { pixelRatio });
    symbolsBefore = map.getStyle().layers.find((l) => l.type === "symbol")?.id;
    for (const l of HEX_LEVELS) {
      map.addSource(sourceOf(l), {
        type: "vector",
        tiles: [`nxhex://${l}/{z}/{x}/{y}`],
        minzoom: 0,
        maxzoom: HEX_MAXZOOM[l],
        bounds: MAX_BOUNDS,
      });
    }
    for (const l of HEX_LEVELS) addFills(l, symbolsBefore);
    for (const l of HEX_LEVELS) addLines(l, symbolsBefore);
  }

  /**
   * Admin areas: deferred until the first hex frame in hexes mode (the
   * outlines are not needed to read the first screen); at once in areas mode.
   */
  function addAdmin() {
    if (adminAdded || !loaded) return;
    adminAdded = true;
    const t = index.tiles;
    map.addSource(ADMIN_SOURCE, {
      type: "vector",
      tiles: ["nxadm://{z}/{x}/{y}"],
      minzoom: t.minzoom,
      maxzoom: t.maxzoom,
      bounds: MAX_BOUNDS,
      promoteId: "i",
    });
    // fills under the hex range/highlight lines, outlines over every fill
    const firstHexLine = id.range(HEX_LEVELS[0]);
    for (const l of ADMIN_LEVELS) addFills(l, firstHexLine);
    for (const l of ADMIN_LEVELS) {
      map.addLayer(
        {
          id: id.outline(l),
          type: "line",
          source: ADMIN_SOURCE,
          "source-layer": l,
          ...band(l),
          layout: { "line-join": "round" },
          paint: { "line-color": "#1b2430", "line-opacity": 0.4, "line-width": 0.8 },
        },
        firstHexLine,
      );
    }
    for (const l of ADMIN_LEVELS) addLines(l, symbolsBefore);
    // spotlight of a wijk or buurt selected over hexagons that owns no h1 hexagon (feature state
    // `spot`, see `updateFocus`): a pale patch under its border, from the h1 band on. Its opacity
    // is set here once and never changed (a data-driven paint change relays out the admin tiles).
    for (const l of SPOT_LEVELS) {
      const [lo, hi] = t.layers[l] ?? [BANDS[l].min, BANDS[l].max];
      map.addLayer(
        {
          id: id.spot(l),
          type: "fill",
          source: ADMIN_SOURCE,
          "source-layer": l,
          minzoom: Math.max(lo, BANDS.h1.min),
          maxzoom: hi >= t.maxzoom ? 24 : hi + 1,
          layout: { visibility: "none" },
          paint: {
            "fill-color": "#ffffff",
            "fill-opacity": ["case", ["boolean", ["feature-state", "spot"], false], 0.45, 0],
            "fill-antialias": false,
          },
        },
        symbolsBefore,
      );
    }
    // bold border of an area selected over hexagons, as far as the admin tiles carry its level
    // (gm stops at z9: at h1 the veil alone shows a municipality)
    for (const l of ADMIN_LEVELS) {
      const [lo, hi] = t.layers[l] ?? [BANDS[l].min, BANDS[l].max];
      const common = {
        type: "line" as const,
        source: ADMIN_SOURCE,
        "source-layer": l,
        minzoom: lo,
        maxzoom: hi >= t.maxzoom ? 24 : hi + 1,
        layout: { "line-join": "round" as const, visibility: "none" as const },
      };
      const on: ExpressionSpecification = ["case", ["boolean", ["feature-state", "selected"], false], 1, 0];
      map.addLayer({ id: id.focusCasing(l), ...common, paint: { "line-color": "#ffffff", "line-width": 5.5, "line-opacity": ["*", 0.9, on] } }, symbolsBefore);
      map.addLayer({ id: id.focus(l), ...common, paint: { "line-color": "#1b2430", "line-width": 2.6, "line-opacity": on } }, symbolsBefore);
    }
    styledLayer = "";
    styleLayer(current);
    if (selected && !isHex(selected.level)) map.setFeatureState(target(selected.level, selected.i), { selected: true });
  }

  function setLabels(lang: string) {
    if (lang === labelLang) return;
    labelLang = lang;
    for (const l of map.getStyle().layers) {
      if (l.type !== "symbol" || l.id.startsWith("nx-")) continue;
      const tf = map.getLayoutProperty(l.id, "text-field");
      if (tf && JSON.stringify(tf).includes("name")) map.setLayoutProperty(l.id, "text-field", labelExpression(lang));
    }
  }

  /* Values in feature state ---------------------------------------------------- */

  /** Levels drawn for a view (mode and layer), whatever the zoom. */
  const drawnLevels = (v: View): LevelId[] => {
    const layer = layerOf(v);
    const mode = modeOf(v);
    return ALL_LEVELS.filter((l) => (mode === "hexes") === isHex(l) && layer.levels.includes(l));
  };
  /** Whether a level is on screen at zoom z (its band, widened by the crossfade for hexes). */
  const onScreen = (l: LevelId, z: number) => {
    const r = isHex(l) ? hexLayerZoom(l) : band(l);
    return z >= r.minzoom && z < r.maxzoom;
  };
  const near = (l: LevelId, z: number) => z >= BANDS[l].min - NEAR && z < BANDS[l].max + NEAR;

  /**
   * Indices of a level's places in or near the view, or null when that is
   * not known (then everything is written at once). Hexes: from their axial
   * ids and the view box; areas: the features of the loaded tiles.
   */
  function inView(level: LevelId): number[] | null {
    if (isHex(level)) {
      const qr = store.idsLoaded(level);
      if (!(qr instanceof Int16Array)) return null;
      const b = map.getBounds();
      return hexesInBox(level, qr, [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]);
    }
    if (!map.getSource(ADMIN_SOURCE)) return null;
    const out: number[] = [];
    for (const f of map.querySourceFeatures(ADMIN_SOURCE, { sourceLayer: level })) {
      const i = Number(f.id);
      if (Number.isInteger(i)) out.push(i);
    }
    return out;
  }

  /**
   * Writes a feature state per place of a level. Small levels at once; large
   * ones (h1, bu) the places in view at once and the rest in idle-time slices
   * (`writes`), which a later write of the level replaces. Places that come
   * into view before their turn are written before the frame (`flushVisible`).
   */
  function writeLevel(level: LevelId, state: (i: number) => object | undefined) {
    const n = index.levels[level]?.count ?? 0;
    const write = (i: number) => {
      const st = state(i);
      if (st) map.setFeatureState(target(level, i), st);
    };
    const visible = onScreen(level, map.getZoom());
    const first = n > CHUNK_OVER ? (visible ? inView(level) : []) : null;
    if (!first) {
      writes.cancel(level);
      for (let i = 0; i < n; i++) write(i);
      return;
    }
    writes.start(level, n, write, { first, priority: visible ? 0 : 1 });
  }

  /**
   * Writes the places that are in view now for every unfinished write of a
   * level on screen, and hides the old hatch of places coming into view of
   * a level that waits for its values.
   */
  function flushVisible() {
    for (const l of ALL_LEVELS) if (dimmed[l]) markPending(l);
    const jobs = writes.jobs();
    if (!jobs.length) return;
    const z = map.getZoom();
    const drawn = drawnLevels(current);
    for (const job of jobs) {
      const level = job.key as LevelId;
      if (!drawn.includes(level) || !onScreen(level, z)) continue;
      const idx = inView(level);
      if (idx) job.flush(idx);
      else job.finish();
    }
  }

  /**
   * While a level waits for the new layer's values its feature state still
   * holds the old layer: dim its fills (one paint change, camera-only
   * opacity, so no tile reload) rather than write 36k states twice. The
   * values replace the old ones when they arrive; a failed load clears them.
   */
  function dim(level: LevelId, on: boolean) {
    if (!!dimmed[level] === on || !map.getLayer(id.fill(level))) return;
    dimmed[level] = on;
    const f = on ? PENDING_DIM : 1;
    map.setPaintProperty(id.fill(level), "fill-opacity", crossfadeOpacity(level, 0.86 * f));
    if (isHex(level)) map.setPaintProperty(id.sparse(level), "fill-opacity", crossfadeOpacity(level, 0.92 * f));
    if (on) markPending(level);
  }

  /**
   * The no-data hatch reads feature state, so it cannot be dimmed like the
   * fills without re-laying out the tiles. Instead the places in view of a
   * pending level get feature state `p` (about 2k writes at h1), which hides
   * their hatch (`nodataOpacity`); places that come into view later get it
   * in `flushVisible`. The new values unset it in the same write (see
   * `showLayerAt`); a switch back to the layer still drawn unsets it here.
   */
  const marked: Record<string, Uint8Array> = {};
  function markPending(level: LevelId) {
    if (!map.getLayer(id.nodata(level))) return;
    const idx = inView(level);
    if (!idx) return;
    const m = (marked[level] ??= new Uint8Array(index.levels[level]?.count ?? 0));
    for (const i of idx) {
      if (m[i]) continue;
      m[i] = 1;
      map.setFeatureState(target(level, i), { p: true });
    }
  }
  function unmarkAll(level: LevelId) {
    const m = marked[level];
    if (!m) return;
    for (let i = 0; i < m.length; i++) {
      if (!m[i]) continue;
      m[i] = 0;
      map.setFeatureState(target(level, i), { p: false });
    }
  }

  /**
   * Clear a level's values (nothing drawn) after its new values failed to
   * load, rather than show another layer's colours. Written as k = -1 per
   * place, not with removeFeatureState: after a whole-layer removal MapLibre
   * (5.24) also drops falsy props set in the same frame (`if (!newState[prop])`),
   * which would erase k = 0 of the next layer. A layer switch itself never
   * clears (values overwrite values; see `dim`), so this path is the only
   * one. maplibre-gl is pinned for this: re-check SourceFeatureState.updateState on upgrade.
   */
  function clearStates(level: LevelId) {
    applied[level] = "";
    if (!filled[level]) return;
    filled[level] = false;
    writeLevel(level, () => CLEARED);
  }

  /**
   * Paint and feature state of a level for a layer, together, once its values,
   * sparse flags and stats are in. Returns the load (settled either way).
   */
  function showLayerAt(level: LevelId, layer: Layer): Promise<unknown> {
    if (applied[level] === layer.id) return Promise.resolve();
    if (!hasSource(level)) return Promise.resolve();
    const needs: Promise<unknown>[] = [store.values(level, layer.id), deps.statsFor(layer.id)];
    if (sparseApplies(layer, level)) needs.push(store.sparse(level));
    const key = `${level}/${layer.id}`;
    return guards[level]
      .run(Promise.all(needs), () => {
        if (layerOf(current).id !== layer.id || !hasSource(level)) return;
        setFill(level);
        const li = layerIndex.get(layer.id) ?? -1;
        const m = marked[level];
        writeLevel(level, (i) => {
          const st = store.stateAt(level, layer, i) as (FeatureStateValue & { l?: number; p?: boolean }) | undefined;
          if (st) {
            st.l = li; // a fresh object per call
            if (m?.[i]) {
              st.p = false; // the hatch shows again with the new values (falsy, never removed)
              m[i] = 0;
            }
          }
          return st;
        });
        filled[level] = true;
        applied[level] = layer.id;
        dim(level, false);
        if (level === levelAt(modeOf(current), map.getZoom())) performance.mark("nx-layer-applied");
        checkFirstPaint();
      })
      // a superseded run resolves false, also when its load failed: only an applied load resets the count
      .then((ok) => {
        if (ok) retry.succeeded(key);
      })
      .catch(() => {
        // never leave the old layer's colours (dimmed) under the new legend while retrying
        if (layerOf(current).id === layer.id && applied[level] !== layer.id) {
          clearStates(level);
          dim(level, false);
        }
        retry.failed(key);
      });
  }

  /**
   * A failed file leaves its level empty. One pending timer retries through
   * `sync` with a doubling delay (2, 4, 8 s) per level and layer; after that
   * automatic retries stop (a zoom or layer switch still calls `sync`). If the
   * first screen never drew, `firstPaint` rejects and the app shows its
   * existing "could not be loaded" state instead of waiting forever.
   */
  const retry = createRetry({
    schedule: (fn, ms) => {
      const t = window.setTimeout(fn, ms);
      return () => clearTimeout(t);
    },
    retry: () => sync(),
    giveUp: (key) => {
      const [level, layerId] = key.split("/");
      if (!painted && level === levelAt(modeOf(current), map.getZoom()) && layerId === layerOf(current).id) {
        rejectFirst(new Error(`values ${key} could not be loaded`));
      }
    },
  });

  /**
   * Hex geometry (the level's id file, projected in the worker) failed: its
   * tiles errored, and MapLibre never requests an errored tile again while it
   * stays in view. The level on screen is retried on the same capped ladder
   * as the value files (its own timer, keyed by level); once it is ready the
   * source's tiles are requested again. If the first screen's level still
   * fails after the last retry, `firstPaint` rejects (the app's error state).
   */
  const geomRetry = createRetry({
    schedule: (fn, ms) => {
      const t = window.setTimeout(fn, ms);
      return () => clearTimeout(t);
    },
    retry: () => sync(),
    giveUp: (level) => {
      if (!painted && modeOf(current) === "hexes" && level === levelAt("hexes", map.getZoom())) {
        rejectFirst(new Error(`hex geometry ${level} could not be loaded`));
      }
    },
  });
  /** Levels whose last geometry attempt failed (their tiles errored). */
  const geomFailed = new Set<LevelId>();
  /** The prepare attempt each level's outcome is already counted for (sync runs on every zoom frame). */
  const geomWatched: Partial<Record<LevelId, Promise<void>>> = {};
  function prepareGeom(l: LevelId) {
    const p = store.prepareHex(l);
    if (geomWatched[l] === p) return;
    geomWatched[l] = p;
    p.then(
      () => {
        geomRetry.succeeded(l);
        if (!geomFailed.delete(l)) return;
        // same template: MapLibre treats it as changed data and requests every tile again, errored ones too
        const src = map.getSource(sourceOf(l)) as maplibregl.VectorTileSource | undefined;
        src?.setTiles([`nxhex://${l}/{z}/{x}/{y}`]);
      },
      () => {
        geomFailed.add(l);
        if (modeOf(current) === "hexes" && onScreen(l, map.getZoom())) geomRetry.failed(l);
      },
    );
  }

  /** Whether a level's values, sparse flags and stats for a layer are all in memory. */
  const valuesIn = (l: LevelId, layer: Layer) =>
    store.valueAt(l, layer.id, 0) !== undefined &&
    (!sparseApplies(layer, l) || store.sparseAt(l, 0) !== undefined) &&
    !!deps.stats[layer.id];

  /**
   * Bring each drawn level's feature state to the active layer: at once where
   * the data is loaded, in the foreground for levels on screen or near, and
   * never leaving another layer's colours on screen. Returns the loads of the
   * levels on screen. `auto` (idle-time work, not a user action or the retry
   * timer) leaves files that failed alone until their retry is due.
   */
  function sync(auto = false): Promise<unknown>[] {
    const shown: Promise<unknown>[] = [];
    if (!loaded) return shown;
    const layer = layerOf(current);
    const z = map.getZoom();
    for (const l of drawnLevels(current)) {
      if (!hasSource(l)) continue;
      if (applied[l] === layer.id) {
        // back to the layer still drawn here before another one arrived
        if (dimmed[l]) {
          guards[l].cancel();
          dim(l, false);
          unmarkAll(l);
        }
        continue;
      }
      // dim only when the new values must still load (with them in memory the apply below is immediate)
      if (onScreen(l, z) && filled[l] && !valuesIn(l, layer)) dim(l, true);
      if (auto && retry.count(`${l}/${layer.id}`) > 0) continue;
      if (near(l, z) || store.valueAt(l, layer.id, 0) !== undefined) {
        const p = showLayerAt(l, layer);
        if (onScreen(l, z)) shown.push(p);
      }
    }
    // the next hex level's polygons are prepared in the worker before its band is reached;
    // a level whose geometry failed waits for its retry timer on idle-time syncs
    if (modeOf(current) === "hexes") {
      for (const l of HEX_LEVELS) if (near(l, z) && !(auto && geomRetry.count(l) > 0)) prepareGeom(l);
    }
    return shown;
  }

  /** Idle-time loading after the first paint: other layers of what is on screen first, then adjacent levels (see `prefetchPlan`). */
  function prefetch() {
    if (!painted) return;
    const layer = layerOf(current);
    const z = map.getZoom();
    const drawn = drawnLevels(current);
    const shown = drawn.filter((l) => onScreen(l, z));
    const plan = prefetchPlan({
        layer: layer.id,
        layers: deps.contract.layers,
        drawn,
        onScreen: shown,
        adjacent: drawn.filter((l) => !shown.includes(l) && near(l, z)),
        otherMode: ALL_LEVELS.filter((l) => !drawn.includes(l) && layer.levels.includes(l)),
        isHex,
        hexMode: modeOf(current) === "hexes",
    });
    // a file that failed is retried by its own timer (see `retry`), not by the prefetch
    const ok = (item: PrefetchItem) => item.kind !== "values" || retry.count(`${item.level}/${item.layer}`) === 0;
    store.prefetch([plan.levels.filter(ok), plan.layers.filter(ok)]);
  }

  function styleLayer(v: View) {
    const layer = layerOf(v);
    const mode = modeOf(v);
    if (layer.id === styledLayer && mode === styledMode) return;
    styledLayer = layer.id;
    styledMode = mode;
    const drawn = drawnLevels(v);
    for (const l of ALL_LEVELS) {
      if (!map.getLayer(id.fill(l))) continue;
      const vis = drawn.includes(l) ? "visible" : "none";
      for (const k of [id.fill(l), id.nodata(l), id.hl(l), ...(isHex(l) ? [id.edge(l), id.sparse(l)] : [])]) {
        map.setLayoutProperty(k, "visibility", vis);
      }
      if (isHex(l)) map.setLayoutProperty(id.veil(l), "visibility", veilsOn ? vis : "none");
      // an area selected over hexagons keeps its border there
      if (!isHex(l) && map.getLayer(id.focus(l))) {
        const fv = mode === "hexes" && layer.levels.includes(l) ? "visible" : "none";
        map.setLayoutProperty(id.focusCasing(l), "visibility", fv);
        map.setLayoutProperty(id.focus(l), "visibility", fv);
        if (map.getLayer(id.spot(l))) map.setLayoutProperty(id.spot(l), "visibility", fv);
      }
    }
    // Outlines: dark hairlines over hexes; pale separators between area fills.
    for (const l of ADMIN_LEVELS) {
      if (!map.getLayer(id.outline(l))) continue;
      map.setPaintProperty(id.outline(l), "line-color", mode === "hexes" ? "#1b2430" : "#f7f8f6");
      map.setPaintProperty(id.outline(l), "line-opacity", mode === "hexes" ? 0.45 : 0.9);
      map.setPaintProperty(
        id.outline(l),
        "line-width",
        mode === "hexes" ? (l === "gm" ? 1 : 0.7) : ["interpolate", ["linear"], ["zoom"], 5, 0.4, 12, 1.2],
      );
    }
  }

  /* Selection and hover ---------------------------------------------------------- */

  function setSelected(sel: { level: string; id: string } | null) {
    const level = sel?.level as LevelId | undefined;
    void selectGuard.run(
      (async () => {
        if (!sel || !level || !ALL_LEVELS.includes(level)) return -1;
        await store.ids(level);
        return store.indexOf(level, sel.id);
      })().catch(() => -1),
      (i) => {
        const next = level && sel && i >= 0 ? { level, i, id: sel.id } : null;
        if (selected?.i === next?.i && selected?.level === next?.level) return;
        if (selected && hasSource(selected.level)) map.setFeatureState(target(selected.level, selected.i), { selected: false });
        selected = next;
        if (next && hasSource(next.level)) map.setFeatureState(target(next.level, next.i), { selected: true });
        updateFocus();
      },
    );
  }

  /**
   * An area selected over hexagons: its own hexes at every hex level (from
   * names.json, see `areaMembers`) get feature state `in`, and the veil of
   * each level that has any is switched on, fading the rest. A level where
   * the area owns no hexagon gets no veil (its border shows it, and a wijk or
   * buurt without h1 hexagons gets a pale spotlight fill under it). Only
   * members are written (at most about 600, Súdwest-Fryslân at h1), so the
   * writes need no slicing; clearing unsets exactly those.
   */
  let focusKey = "";
  /** Veil layers in use: set at the first area over hexagons after first paint, then kept for the session. */
  let veilsOn = false;
  let focused: Partial<Record<LevelId, number[]>> = {};
  /** The admin area whose spotlight fill is on (feature state `spot`). */
  let spotted: { level: LevelId; i: number } | null = null;
  const focusGuard = new LatestOnly();
  function wantedFocus(): { level: "gm" | "wk" | "bu"; i: number; key: string } | null {
    const s = selected;
    const v = current.selected;
    if (!s || isHex(s.level) || modeOf(current) !== "hexes" || v?.level !== s.level || v.id !== s.id) return null;
    return { level: s.level as "gm" | "wk" | "bu", i: s.i, key: `${s.level}/${s.id}` };
  }
  function clearFocus() {
    for (const l of HEX_LEVELS) {
      for (const i of focused[l] ?? []) map.setFeatureState(target(l, i), { in: false }); // falsy, never removed (see `clearStates`)
      if (map.getLayer(id.veil(l))) map.setPaintProperty(id.veil(l), "fill-opacity", 0);
    }
    focused = {};
    if (spotted && hasSource(spotted.level)) map.setFeatureState(target(spotted.level, spotted.i), { spot: false }); // falsy, never removed
    spotted = null;
  }
  function updateFocus() {
    // a shared link's marking waits for the first paint (`checkFirstPaint` calls this again)
    if (!loaded || !painted) return;
    const want = wantedFocus();
    const key = want?.key ?? "";
    if (key === focusKey) return;
    focusKey = key;
    clearFocus();
    if (!want) return focusGuard.cancel();
    if (!veilsOn) {
      veilsOn = true;
      styledLayer = ""; // restyle once to show the veils of the drawn levels
      styleLayer(current);
    }
    void focusGuard
      .run(store.names(), (n) => {
        names ??= n;
        for (const l of HEX_LEVELS) {
          const members = areaMembers(n, l, want.level, want.i);
          if (!members.length) continue;
          for (const i of members) map.setFeatureState(target(l, i), { in: true });
          focused[l] = members;
          map.setPaintProperty(id.veil(l), "fill-opacity", crossfadeOpacity(l, VEIL));
        }
        // no hexagon of its own where the hexes are finest: spotlight the area itself
        if (SPOT_LEVELS.includes(want.level) && !focused.h1 && hasSource(want.level)) {
          spotted = { level: want.level, i: want.i };
          map.setFeatureState(target(want.level, want.i), { spot: true });
        }
      })
      .catch(() => {
        if (focusKey === key) focusKey = ""; // names.json failed: border only; the next view change retries
      });
  }

  function setHover(next: { level: LevelId; i: number } | null) {
    if (hovered?.i === next?.i && hovered?.level === next?.level) return;
    if (hovered && hasSource(hovered.level)) map.setFeatureState(target(hovered.level, hovered.i), { hover: false });
    hovered = next;
    if (next) map.setFeatureState(target(next.level, next.i), { hover: true });
  }

  let switchGen = 0;
  function apply(v: View) {
    const prev = current;
    current = v;
    const moved =
      Math.abs(known.lat - v.lat) > 1e-4 || Math.abs(known.lon - v.lon) > 1e-4 || Math.abs(known.z - v.z) > 0.01;
    if (moved && !map.isMoving()) {
      known = { z: v.z, lat: v.lat, lon: v.lon };
      map.jumpTo({ center: [v.lon, v.lat], zoom: v.z });
    }
    if (!loaded) return;
    if (modeOf(v) === "areas") addAdmin();
    setLabels(v.lang);
    styleLayer(v);
    setSelected(v.selected);
    updateFocus();
    const shown = sync();
    if (prev.layer !== v.layer || modeOf(prev) !== modeOf(v)) {
      drawStarted("switch");
      // the files on screen first: idle-time prefetch pauses until they are in, and when the screen
      // waits for a file the prefetch's own requests in flight are aborted (they share the connection)
      const gen = ++switchGen;
      const layer = layerOf(v);
      const z = map.getZoom();
      const waits = drawnLevels(v).some((l) => onScreen(l, z) && hasSource(l) && applied[l] !== layer.id && !valuesIn(l, layer));
      if (waits) store.abortPrefetch();
      else store.prefetch([]);
      void Promise.allSettled(shown).then(() => {
        if (gen === switchGen) prefetch();
      });
    }
  }

  const fillLayerIds = () => {
    const lvl = levelAt(modeOf(current), map.getZoom());
    return [id.fill(lvl), id.nodata(lvl), id.sparse(lvl)].filter((x) => map.getLayer(x));
  };

  /** The place under a point: level, index and string id (hex `{level}_{q}_{r}`, CBS code for areas). */
  /** null: nothing there; undefined: a place whose values are not loaded yet. */
  function hit(point: maplibregl.PointLike): { level: LevelId; i: number; id: string } | null | undefined {
    const layers = fillLayerIds();
    if (!layers.length) return null;
    const f: MapGeoJSONFeature | undefined = map.queryRenderedFeatures(point, { layers })[0];
    if (!f || f.id === undefined) return null;
    const level = f.sourceLayer as LevelId;
    const i = Number(f.id);
    if (isHex(level)) {
      if (!store.stateAt(level, layerOf(current), i)) return undefined; // values not in yet
      const hexId = store.idAt(level, i);
      return hexId ? { level, i, id: hexId } : null;
    }
    const code = f.properties?.id;
    return typeof code === "string" ? { level, i, id: code } : null;
  }

  let names: Awaited<ReturnType<DataStore["names"]>> | null = null;
  const propsOf = (h: { level: LevelId; i: number; id: string }) => placeProps(store, deps.contract, names, h.level, h.i, h.id);

  let frame = 0;
  map.on("mousemove", (e) => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const h = hit(e.point);
      if (!h) {
        setHover(null);
        map.getCanvas().style.cursor = "";
        deps.onHover?.(null);
        return;
      }
      setHover({ level: h.level, i: h.i });
      map.getCanvas().style.cursor = "pointer";
      // area names come from names.json, loaded on the first hover (the code shows until then)
      if (!names && !isHex(h.level)) void store.names().then((n) => (names = n)).catch(() => undefined);
      deps.onHover?.({ level: h.level, props: propsOf(h), point: e.point });
    });
  });
  map.on("mouseout", () => {
    setHover(null);
    deps.onHover?.(null);
  });
  map.on("click", (e) => {
    const h = hit(e.point);
    if (h === undefined) return; // a place whose figures are not loaded yet: keep the current selection
    if (!h) return deps.onSelect(null);
    deps.onSelect({ level: h.level, id: h.id, props: propsOf(h) });
  });
  map.on("moveend", () => {
    const c = map.getCenter();
    known = { z: +map.getZoom().toFixed(2), lat: +c.lat.toFixed(4), lon: +c.lng.toFixed(4) };
    current = { ...current, ...known };
    deps.onMove(known);
    sync();
    prefetch();
  });
  map.on("zoom", () => sync());
  // places coming into view while a level is still being written get their state before the frame
  map.on("move", flushVisible);
  map.on("sourcedata", (e) => {
    if ((e as { tile?: unknown }).tile && writes.jobs().length) flushVisible();
  });
  // values prefetched for a drawn level go into feature state at idle time (in slices), not during the next zoom
  let warmQueued = false;
  store.onValues((level, layerId) => {
    if (!loaded || warmQueued || layerId !== layerOf(current).id || !drawnLevels(current).includes(level as LevelId)) return;
    warmQueued = true;
    const run = () => {
      warmQueued = false;
      sync(true);
      const layer = layerOf(current);
      for (const l of drawnLevels(current)) if (applied[l] !== layer.id && store.valueAt(l, layer.id, 0) !== undefined) showLayerAt(l, layer);
    };
    if ("requestIdleCallback" in window) requestIdleCallback(run, { timeout: 1000 });
    else setTimeout(run, 50);
  });

  /* First paint ------------------------------------------------------------------- */

  let resolveFirst: () => void = () => undefined;
  let rejectFirst: (err: Error) => void = () => undefined;
  const firstPaint = new Promise<void>((res, rej) => {
    resolveFirst = res;
    rejectFirst = rej;
  });
  function checkFirstPaint() {
    if (painted || !loaded) return;
    const lvl = levelAt(modeOf(current), map.getZoom());
    if (applied[lvl] !== layerOf(current).id || !hasSource(lvl) || !map.isSourceLoaded(sourceOf(lvl))) return;
    if (geomFailed.has(lvl)) return; // its tiles errored: "loaded" for MapLibre, but nothing is drawn
    painted = true;
    map.off("render", checkFirstPaint);
    performance.mark("nx-first-hex");
    resolveFirst();
    addAdmin();
    updateFocus();
    prefetch();
  }
  map.on("render", checkFirstPaint);

  /* Drawn marks ------------------------------------------------------------------- */

  /**
   * After a camera change or a layer switch, `performance.mark("nx-drawn")` is
   * recorded at the first rendered frame in which every level drawn on screen
   * has the active layer's values applied and its tiles loaded (and the admin
   * outlines too, once added). Unlike map "idle" this ignores the basemap. The
   * mark's detail holds the cause ("zoom", "move" or "switch") and the time
   * since the last change. Read by the performance harness and the ?perf=1 box.
   */
  let drawPending: { cause: "zoom" | "move" | "switch"; since: number } | null = null;
  function drawStarted(cause: "zoom" | "move" | "switch") {
    if (!painted) return;
    const keep = drawPending && (drawPending.cause === "switch" || (drawPending.cause === "zoom" && cause === "move"));
    drawPending = { cause: keep && drawPending ? drawPending.cause : cause, since: performance.now() };
  }
  function checkDrawn() {
    if (!drawPending || !loaded) return;
    const layer = layerOf(current);
    const z = map.getZoom();
    for (const l of drawnLevels(current)) {
      if (!onScreen(l, z)) continue;
      if (applied[l] !== layer.id || !hasSource(l) || !map.isSourceLoaded(sourceOf(l))) return;
    }
    if (adminAdded && !map.isSourceLoaded(ADMIN_SOURCE)) return;
    const { cause, since } = drawPending;
    drawPending = null;
    performance.mark("nx-drawn", { detail: { cause, ms: Math.round(performance.now() - since) } });
  }
  map.on("zoom", () => drawStarted("zoom"));
  map.on("move", () => drawStarted("move"));
  map.on("render", checkDrawn);

  // our sources and layers go in as soon as the style is parsed, not on "load"
  // (which waits for basemap tiles, sprite and glyphs): hexes can draw first
  const ready = new Promise<void>((resolve) => {
    map.once("style.load", () => {
      addHexLayers();
      loaded = true;
      apply(current);
      resolve();
    });
  });

  return {
    map,
    apply,
    ready,
    firstPaint,
    visibleLevel: () => levelAt(modeOf(current), map.getZoom()),
    restyle() {
      // every level at once, drawn or not: the statistics of all layers arrive together at idle
      for (const l of ALL_LEVELS) setFill(l);
    },
    highlightRange(range) {
      const layer = layerOf(current);
      const lvl = levelAt(modeOf(current), map.getZoom());
      for (const l of ALL_LEVELS) {
        if (!map.getLayer(id.range(l))) continue;
        const on = !!range && l === lvl;
        map.setLayoutProperty(id.range(l), "visibility", on ? "visible" : "none");
        map.setPaintProperty(id.range(l), "line-opacity", on && range ? rangeOpacity(range, tol(l, layer.id), layerIndex.get(layer.id)) : 0);
      }
    },
    fitBbox([w, s, e, n], opts = {}) {
      // keep the place clear of the phone sheet
      const narrow = window.matchMedia("(max-width: 760px)").matches;
      const peek = parseFloat(getComputedStyle(container).getPropertyValue("--peek")) || 0;
      const padding = narrow ? { top: 64, bottom: peek + 16, left: 24, right: 24 } : 48;
      const cam = map.cameraForBounds(
        [
          [w, s],
          [e, n],
        ],
        { padding },
      );
      if (!cam) return;
      const lo = opts.minZoom ?? MIN_ZOOM;
      const hi = Math.min(opts.maxZoom ?? 13, MAX_ZOOM);
      const zoom = Math.max(lo, Math.min(hi, cam.zoom ?? hi));
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      map.easeTo({ center: cam.center, zoom, duration: reduce ? 0 : 900 });
    },
  };
}

export { outlineAt };
