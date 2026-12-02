import maplibregl, {
  type ExpressionSpecification,
  type FilterSpecification,
  type MapGeoJSONFeature,
  type Map as MLMap,
} from "maplibre-gl";
import { PMTiles, Protocol } from "pmtiles";
import { lookupFeature } from "./featureLookup";
import { BANDS, levelAt, outlineAt } from "./bands";
import { MAX_BOUNDS, NL_FIT } from "./bounds";
import { fillExpression, hasValueFilter, noValueFilterAt, SPARSE_COLOUR, sparseFilter } from "./layers";
import { effectiveMode, type View } from "./state";
import { hatchImage } from "./hatch";
import { ALL_LEVELS, HEX_LEVELS, type Layer, type LayersFile, type LevelId, type Stats } from "./types";
import { MAX_ZOOM, MIN_ZOOM } from "./urlstate";

export const POSITRON = "https://tiles.openfreemap.org/styles/positron";
export const SOURCE = "nederhex";
const TILES_FILE = "data/nederhex.pmtiles";
export { NL_FIT };

export type Props = Record<string, string | number | boolean | null | undefined>;

export interface MapDeps {
  contract: LayersFile;
  stats: Stats;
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
  /** Properties of the selected feature if its tile is loaded. */
  selectedProperties(): Props | null;
  /** Properties of any place read from the archive (off-screen selections); bbox helps admin areas. */
  lookup(level: string, id: string, bbox?: [number, number, number, number] | null): Promise<Props | null>;
  /** Outline places whose value lies in [min, max) at the visible level; null clears. */
  highlightRange(range: { min: number; max: number } | null): void;
  /** Fit a [w, s, e, n] box (search results), optionally keeping the zoom inside a band. */
  fitBbox(bbox: [number, number, number, number], opts?: { minZoom?: number; maxZoom?: number }): void;
  ready: Promise<void>;
}

const id = {
  fill: (l: string) => `nx-fill-${l}`,
  nodata: (l: string) => `nx-nodata-${l}`,
  sparse: (l: string) => `nx-sparse-${l}`,
  edge: (l: string) => `nx-edge-${l}`,
  outline: (l: string) => `nx-outline-${l}`,
  hl: (l: string) => `nx-hl-${l}`,
  range: (l: string) => `nx-range-${l}`,
};
const isHex = (l: LevelId) => HEX_LEVELS.includes(l);
const NONE: FilterSpecification = ["boolean", false];

let protocol: Protocol | null = null;

function labelExpression(lang: string): ExpressionSpecification {
  return ["coalesce", ["get", `name:${lang}`], ["get", "name:latin"], ["get", "name"]];
}

export function createMap(container: HTMLElement, view: View, deps: MapDeps): MapController {
  if (!protocol) {
    protocol = new Protocol();
    maplibregl.addProtocol("pmtiles", protocol.tile);
  }
  // one archive instance shared by the map and off-screen lookups (one header, one cache)
  const tilesUrl = new URL(TILES_FILE, new URL(import.meta.env.BASE_URL, location.href)).href;
  const archive = new PMTiles(tilesUrl);
  protocol.add(archive);
  const layersById = new Map(deps.contract.layers.map((l) => [l.id, l]));
  let current = view;
  let hovered: { level: LevelId; id: string } | null = null;
  let selected: { level: string; id: string } | null = null;
  let labelLang = "";
  let styledLayer = "";
  let styledMode = "";
  let loaded = false;
  /** Last position the map reported or was sent to; only other changes (hash edits) move the map. */
  let known = { z: view.z, lat: view.lat, lon: view.lon };

  const map = new maplibregl.Map({
    container,
    style: POSITRON,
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

  function addLayers() {
    const { image, pixelRatio } = hatchImage();
    if (!map.hasImage("nx-hatch")) map.addImage("nx-hatch", image, { pixelRatio });
    map.addSource(SOURCE, { type: "vector", url: "pmtiles://" + tilesUrl, promoteId: "id" });
    const before = map.getStyle().layers.find((l) => l.type === "symbol")?.id;
    const band = (l: LevelId) => ({ minzoom: BANDS[l].min, maxzoom: Math.min(24, BANDS[l].max) });
    const selectedOrHover: ExpressionSpecification = [
      "any",
      ["boolean", ["feature-state", "selected"], false],
      ["boolean", ["feature-state", "hover"], false],
    ];

    for (const l of ALL_LEVELS) {
      const common = { source: SOURCE, "source-layer": l, ...band(l) };
      map.addLayer({ id: id.fill(l), type: "fill", ...common, paint: { "fill-color": "#ccc", "fill-opacity": 0.86 } }, before);
      map.addLayer({ id: id.nodata(l), type: "fill", ...common, paint: { "fill-pattern": "nx-hatch", "fill-opacity": 0.9 } }, before);
      if (isHex(l)) {
        // "very few residents": its own pale class, not hatched no-data
        map.addLayer(
          { id: id.sparse(l), type: "fill", ...common, filter: NONE, paint: { "fill-color": SPARSE_COLOUR, "fill-opacity": 0.92 } },
          before,
        );
        // hairline gaps between hexes keep the grid legible
        map.addLayer(
          {
            id: id.edge(l),
            type: "line",
            ...common,
            paint: {
              "line-color": "#f7f8f6",
              "line-opacity": 0.75,
              "line-width": ["interpolate", ["linear"], ["zoom"], 5, 0.3, 9, 0.6, 13, 1.2],
            },
          },
          before,
        );
      }
    }
    // admin outlines sit over every fill
    for (const l of ALL_LEVELS.filter((x) => !isHex(x))) {
      map.addLayer(
        {
          id: id.outline(l),
          type: "line",
          source: SOURCE,
          "source-layer": l,
          ...band(l),
          layout: { "line-join": "round" },
          paint: { "line-color": "#1b2430", "line-opacity": 0.4, "line-width": 0.8 },
        },
        before,
      );
    }
    for (const l of ALL_LEVELS) {
      map.addLayer(
        {
          id: id.range(l),
          type: "line",
          source: SOURCE,
          "source-layer": l,
          ...band(l),
          filter: NONE,
          layout: { "line-join": "round", visibility: "none" },
          paint: { "line-color": "#1b2430", "line-width": 1.6 },
        },
        before,
      );
      map.addLayer(
        {
          id: id.hl(l),
          type: "line",
          source: SOURCE,
          "source-layer": l,
          ...band(l),
          layout: { "line-join": "round" },
          paint: {
            "line-color": ["case", ["boolean", ["feature-state", "selected"], false], "#1b2430", "#ffffff"],
            "line-width": ["case", ["boolean", ["feature-state", "selected"], false], 2.6, 2],
            "line-opacity": ["case", selectedOrHover, 1, 0],
          },
        },
        before,
      );
    }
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

  function styleLayer(v: View) {
    const layer = layerOf(v);
    const mode = modeOf(v);
    if (layer.id === styledLayer && mode === styledMode) return;
    styledLayer = layer.id;
    styledMode = mode;
    for (const l of ALL_LEVELS) {
      const drawn = (mode === "hexes") === isHex(l) && layer.levels.includes(l);
      const vis = drawn ? "visible" : "none";
      map.setLayoutProperty(id.fill(l), "visibility", vis);
      map.setLayoutProperty(id.nodata(l), "visibility", vis);
      map.setLayoutProperty(id.hl(l), "visibility", vis);
      if (isHex(l)) {
        map.setLayoutProperty(id.edge(l), "visibility", vis);
        map.setLayoutProperty(id.sparse(l), "visibility", vis);
      }
      if (drawn) {
        map.setPaintProperty(id.fill(l), "fill-color", fillExpression(layer, l, deps.stats));
        map.setFilter(id.fill(l), hasValueFilter(layer));
        map.setFilter(id.nodata(l), noValueFilterAt(layer, l));
        if (isHex(l)) map.setFilter(id.sparse(l), sparseFilter(layer, l));
      }
    }
    // Outlines: dark hairlines over hexes; pale separators between area fills.
    for (const l of ALL_LEVELS.filter((x) => !isHex(x))) {
      map.setPaintProperty(id.outline(l), "line-color", mode === "hexes" ? "#1b2430" : "#f7f8f6");
      map.setPaintProperty(id.outline(l), "line-opacity", mode === "hexes" ? 0.45 : 0.9);
      map.setPaintProperty(
        id.outline(l),
        "line-width",
        mode === "hexes" ? (l === "gm" ? 1 : 0.7) : ["interpolate", ["linear"], ["zoom"], 5, 0.4, 12, 1.2],
      );
    }
  }

  function setSelected(sel: { level: string; id: string } | null) {
    if (selected?.id === sel?.id && selected?.level === sel?.level) return;
    if (selected) map.setFeatureState({ source: SOURCE, sourceLayer: selected.level, id: selected.id }, { selected: false });
    selected = sel;
    if (sel) map.setFeatureState({ source: SOURCE, sourceLayer: sel.level, id: sel.id }, { selected: true });
  }

  function apply(v: View) {
    current = v;
    const moved =
      Math.abs(known.lat - v.lat) > 1e-4 || Math.abs(known.lon - v.lon) > 1e-4 || Math.abs(known.z - v.z) > 0.01;
    if (moved && !map.isMoving()) {
      known = { z: v.z, lat: v.lat, lon: v.lon };
      map.jumpTo({ center: [v.lon, v.lat], zoom: v.z });
    }
    if (!loaded) return;
    setLabels(v.lang);
    styleLayer(v);
    setSelected(v.selected);
  }

  const fillLayerIds = () => {
    const mode = modeOf(current);
    const lvl = levelAt(mode, map.getZoom());
    return [id.fill(lvl), id.nodata(lvl), id.sparse(lvl)].filter((x) => map.getLayer(x));
  };

  function hit(point: maplibregl.PointLike): MapGeoJSONFeature | undefined {
    const layers = fillLayerIds();
    if (!layers.length) return undefined;
    return map.queryRenderedFeatures(point, { layers })[0];
  }

  function setHover(next: { level: LevelId; id: string } | null) {
    if (hovered?.id === next?.id && hovered?.level === next?.level) return;
    if (hovered) map.setFeatureState({ source: SOURCE, sourceLayer: hovered.level, id: hovered.id }, { hover: false });
    hovered = next;
    if (next) map.setFeatureState({ source: SOURCE, sourceLayer: next.level, id: next.id }, { hover: true });
  }

  let frame = 0;
  map.on("mousemove", (e) => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const f = hit(e.point);
      if (!f || f.id === undefined) {
        setHover(null);
        map.getCanvas().style.cursor = "";
        deps.onHover?.(null);
        return;
      }
      const level = f.sourceLayer as LevelId;
      setHover({ level, id: String(f.id) });
      map.getCanvas().style.cursor = "pointer";
      deps.onHover?.({ level, props: f.properties as Props, point: e.point });
    });
  });
  map.on("mouseout", () => {
    setHover(null);
    deps.onHover?.(null);
  });
  map.on("click", (e) => {
    const f = hit(e.point);
    if (!f || f.id === undefined) return deps.onSelect(null);
    deps.onSelect({ level: f.sourceLayer as LevelId, id: String(f.id), props: f.properties as Props });
  });
  map.on("moveend", () => {
    const c = map.getCenter();
    known = { z: +map.getZoom().toFixed(2), lat: +c.lat.toFixed(4), lon: +c.lng.toFixed(4) };
    current = { ...current, ...known };
    deps.onMove(known);
  });

  const ready = new Promise<void>((resolve) => {
    map.on("load", () => {
      addLayers();
      loaded = true;
      apply(current);
      resolve();
    });
  });

  function selectedProperties(): Props | null {
    if (!selected || !map.getSource(SOURCE)) return null;
    const found = map.querySourceFeatures(SOURCE, {
      sourceLayer: selected.level,
      filter: ["==", ["get", "id"], selected.id],
    });
    return (found[0]?.properties as Props) ?? null;
  }

  return {
    map,
    apply,
    ready,
    visibleLevel: () => levelAt(modeOf(current), map.getZoom()),
    selectedProperties,
    lookup: (level, id, bbox) =>
      lookupFeature((z, x, y) => archive.getZxy(z, x, y), level, id, bbox) as Promise<Props | null>,
    highlightRange(range) {
      const layer = layerOf(current);
      for (const l of ALL_LEVELS) {
        if (!map.getLayer(id.range(l))) continue;
        const on = range && l === levelAt(modeOf(current), map.getZoom());
        map.setLayoutProperty(id.range(l), "visibility", on ? "visible" : "none");
        map.setFilter(
          id.range(l),
          on
            ? [
                "all",
                ["has", layer.field],
                [">=", ["to-number", ["get", layer.field]], range.min],
                ["<", ["to-number", ["get", layer.field]], range.max],
              ]
            : NONE,
        );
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
