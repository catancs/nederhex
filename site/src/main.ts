import "maplibre-gl/dist/maplibre-gl.css";
import "./style.css";
import type { App, Selection } from "./app";
import { levelAt } from "./bands";
import { createStore as createDataStore } from "./data/store";
import { label, setLang, t } from "./i18n";
import { createMap, NL_FIT, type Props } from "./map";
import { mountPanel } from "./panel";
import { isAboutHash } from "./panel/about";
import { loadPlace, placeLayers, placeProps, rankInputFor } from "./place";
import { loadWithRetry } from "./placeLoad";
import type { Names } from "./data/store";
import { loadSearch } from "./searchData";
import { yearFor } from "./layers";
import { effectiveMode, initStore, selectionFits, type View } from "./state";
import { ADMIN_LEVELS, type LayersFile, type LevelId, type Stats } from "./types";
import { createAttribution } from "./ui/attribution";
import { createBrand } from "./ui/brand";
import { createLayerPicker } from "./ui/layerPicker";
import { createModeToggle } from "./ui/modeToggle";
import { attachSheet } from "./ui/sheet";
import { createShell } from "./ui/shell";
import { createTooltip } from "./ui/tooltip";
import { mountPerfOverlay } from "./ui/perfOverlay";
import { DEFAULT_LAYER, DEFAULT_ZOOM, formatHash, parseHash } from "./urlstate";
import { startWatchdog } from "./watchdog";

/** Resolved at the first frame that draws our data (for the performance harness, in production too). */
let resolveReady: () => void = () => undefined;
const nxReady = new Promise<void>((r) => (resolveReady = r));
(window as unknown as { __nxReady: Promise<void> }).__nxReady = nxReady;
/** Set once the error message is shown: boot stops before it would draw the shell over it. */
let fatal = false;

async function boot(root: HTMLElement) {
  root.setAttribute("aria-busy", "true");
  const data = createDataStore(import.meta.env.BASE_URL);
  const index = await data.init();

  // Critical path: the layer contract, the active layer's stats and, for the
  // level the first screen shows, the id list and the active layer's values.
  // The layer and zoom are read from the hash before the contract is in, so
  // these requests start together (a wrong guess only costs a small file).
  const raw = location.hash.replace(/^#/, "").split("/");
  const guessLayer = index.levels.gm?.layers[raw[1]] ? raw[1] : DEFAULT_LAYER;
  const guessMode = raw[2] === "areas" ? "areas" : "hexes";
  const guessZoom = Number.isFinite(Number(raw[5])) && raw[5] ? Number(raw[5]) : DEFAULT_ZOOM;
  const firstLevel = levelAt(guessMode, guessZoom);
  const early: Promise<unknown>[] = [data.values(firstLevel, guessLayer), data.ids(firstLevel)];
  if (index.levels[firstLevel]?.sparse) early.push(data.sparse(firstLevel));
  if (firstLevel !== "gm" && index.levels.gm?.layers[guessLayer]) early.push(data.values("gm", guessLayer));
  for (const p of early) p.catch(() => undefined);

  const stats: Stats = {};
  const statsLoads = new Map<string, Promise<void>>();
  const dataListeners = new Set<() => void>();
  /** Fills `stats[layerId]` from its own small file (stats.json holds every layer and loads at idle). */
  function statsFor(layerId: string): Promise<void> {
    if (stats[layerId]) return Promise.resolve();
    let p = statsLoads.get(layerId);
    if (!p) {
      const path = index.stats ? index.stats.replace("{layer}", layerId) : "stats.json";
      // under the store's deadline: a stalled file fails (flat colours until a retry) instead of blocking boot
      p = data
        .json(path)
        .then((j: unknown) => {
          if (!j || typeof j !== "object") throw new Error(`${path}: not an object`);
          if (index.stats) stats[layerId] = j as Stats[string];
          else Object.assign(stats, j);
          for (const fn of dataListeners) fn();
        })
        .catch(() => {
          statsLoads.delete(layerId); // retry on the next switch
        });
      statsLoads.set(layerId, p);
    }
    return p;
  }
  const firstStats = statsFor(guessLayer);
  const contract = await data.json<LayersFile>("layers.json");
  const layers = contract.layers;
  await firstStats;
  if (fatal) return; // the watchdog gave up meanwhile

  const searchUrl = data.url("search.json");
  // `#about` is a page over the map, not map state: boot the default view under it
  const aboutAtBoot = isAboutHash(location.hash);
  const hadHash = location.hash.length > 1 && !aboutAtBoot;
  // /nl/ is the Dutch entry page (its own link preview); without a hash it opens in Dutch
  const pageLang = document.querySelector<HTMLMetaElement>('meta[name="nederhex-lang"]')?.content;
  const initial = parseHash(aboutAtBoot ? "" : location.hash, layers, pageLang || undefined);
  setLang(initial.lang);
  const store = initStore(initial);
  const layerOf = (v: View) => layers.find((l) => l.id === v.layer) ?? layers[0];
  const tol = (level: string, layerId: string) => data.step(level, layerId) / 2;

  const shell = createShell(root);
  const selectListeners = new Set<(s: Selection) => void>();
  const langListeners = new Set<() => void>();
  const rankListeners = new Set<() => void>();
  /** Figures of the selected place (from a click, or loaded from the value files). */
  let lastProps: { level: string; id: string; layer: string; props: Props } | null = null;

  const brand = createBrand((lang) => store.set({ lang }));
  const picker = createLayerPicker(contract, (layer) => store.set({ layer }));
  const mode = createModeToggle((m) => store.set({ mode: m }));
  const tooltip = createTooltip(contract);
  const attribution = createAttribution(contract);
  shell.brand.append(brand.el);
  shell.slots.picker.append(picker.el);
  shell.overlay.append(mode.el, tooltip.el, attribution.el);
  const sheet = attachSheet(shell.panel, shell.handle);
  shell.mapContainer.setAttribute("role", "region");

  const map = createMap(shell.mapContainer, initial, {
    contract,
    stats,
    store: data,
    index,
    statsFor,
    onSelect(sel) {
      lastProps = null;
      store.set({ selected: sel ? { level: sel.level, id: sel.id } : null });
    },
    onMove: (pos) => store.set(pos),
    onHover: (hit) => {
      if (window.matchMedia("(hover: hover)").matches) tooltip.show(hit, layerOf(store.get()));
    },
  });

  const peekPx = () => parseFloat(getComputedStyle(shell.root).getPropertyValue("--peek")) || 224;
  if (!hadHash) {
    const narrow = window.matchMedia("(max-width: 760px)").matches;
    map.map.fitBounds(
      [
        [NL_FIT[0], NL_FIT[1]],
        [NL_FIT[2], NL_FIT[3]],
      ],
      { padding: narrow ? { top: 72, bottom: peekPx() + 44, left: 12, right: 12 } : 40, animate: false }, // bottom: clear of the sheet and the attribution
    );
  }

  function render(view: View) {
    const layer = layerOf(view);
    document.title = `${t("app.title")}: ${label(layer.labels)}`;
    shell.mapContainer.setAttribute("aria-label", t("map.region"));
    brand.update(view);
    const level = map.visibleLevel();
    picker.update(view, layer, level);
    mode.update(view, layer);
    attribution.update(layer, level);
    tooltip.show(null, layer); // a hover label from the previous layer would be stale
  }

  /* Selection: figures from the value files ------------------------------------ */

  // A selected place's figures come from the value files, ids and names.json
  // (loadPlace), whether it was clicked, is off screen or came with a shared
  // link. Listeners get props: null while they load (the card shows a neutral
  // state). An unknown area code is dropped, like before; an unknown hex or
  // a place whose files fail after bounded retries shows "zoom in" instead of
  // spinning.
  const TRIES = 3;
  /** names.json once a place has loaded it (it is only fetched for a selection or an area hover). */
  let names: Names | null = null;
  /** Whether a place's ids, card values and sparse flags are all in memory (names aside). */
  function figuresIn(level: string, id: string, layer: string): boolean {
    const i = data.indexOf(level, id);
    if (i < 0) return false;
    if (placeLayers(index, level, layer).some((l) => data.valueAt(level, l, i) === undefined)) return false;
    return !(index.levels[level]?.sparse && data.sparseAt(level, i) === undefined);
  }
  /** A place's props when its ids, card values, sparse flags and names are all in memory, else null. */
  function placeNow(level: string, id: string, layer: string): Props | null {
    if (!names || !figuresIn(level, id, layer)) return null;
    return placeProps(data, contract, names, level, data.indexOf(level, id), id);
  }
  let selGen = 0;
  function emit(s: Selection) {
    for (const fn of selectListeners) fn(s);
  }
  async function resolveSelection(view: View) {
    const sel = view.selected;
    const gen = ++selGen;
    if (!sel) return emit(null);
    const level = sel.level as LevelId;
    const layer = view.layer;
    if (lastProps && lastProps.id === sel.id && lastProps.level === sel.level && lastProps.layer === layer) {
      return emit({ level, id: sel.id, props: lastProps.props });
    }
    // everything already in memory (a click once names.json is in): show the place at once
    const now = placeNow(sel.level, sel.id, layer);
    if (now) {
      lastProps = { level: sel.level, id: sel.id, layer, props: now };
      return emit({ level, id: sel.id, props: now });
    }
    const r = await loadWithRetry({
      load: () => loadPlace(data, contract, sel.level, sel.id, layer),
      tries: TRIES,
      quickMs: 60,
      waitMs: 1500,
      sleep: (ms) => new Promise((res) => setTimeout(res, ms)),
      stale: () => gen !== selGen, // the selection or layer changed meanwhile
      loading: () => emit({ level, id: sel.id, props: null }),
    });
    if (!r) return;
    if ("failed" in r) {
      // everything but names.json is in: a network fault, not a matter of zoom
      const failed = figuresIn(sel.level, sel.id, layer);
      return emit({ level, id: sel.id, props: null, unavailable: true, failed });
    }
    const props = r.value;
    if (!props) {
      if (ADMIN_LEVELS.includes(level)) store.set({ selected: null }); // a stale area code
      else emit({ level, id: sel.id, props: null, unavailable: true });
      return;
    }
    lastProps = { level: sel.level, id: sel.id, layer, props };
    names ??= await data.names().catch(() => null);
    if (gen !== selGen) return;
    return emit({ level, id: sel.id, props });
  }

  store.subscribe((view, prev) => {
    // a selection that no longer fits the drawn mode or layer is dropped
    const layer = layerOf(view);
    if (view.selected && !selectionFits(view.selected.level, effectiveMode(view, layer), layer)) {
      store.set({ selected: null });
      return;
    }
    if (view.lang !== prev.lang) {
      setLang(view.lang);
      sheet.relabel();
      for (const fn of langListeners) fn();
    }
    if (view.layer !== prev.layer) void statsFor(view.layer);
    map.apply(view);
    render(view);
    const selChanged = view.selected?.id !== prev.selected?.id || view.selected?.level !== prev.selected?.level;
    if (selChanged || (view.selected && view.layer !== prev.layer)) void resolveSelection(view);
    const hash = formatHash(view);
    if (!isAboutHash(location.hash) && location.hash !== hash) history.replaceState(null, "", hash);
  });

  let lastHash = location.hash;
  window.addEventListener("hashchange", () => {
    const from = lastHash;
    lastHash = location.hash;
    if (isAboutHash(location.hash)) return;
    if (isAboutHash(from)) {
      // back from About: keep the live state (language may have changed there)
      history.replaceState(null, "", formatHash(store.get()));
      lastHash = location.hash;
      return;
    }
    store.set(parseHash(location.hash, layers));
  });

  render(initial);
  if (!aboutAtBoot) history.replaceState(null, "", formatHash(store.get()));

  const app: App = {
    contract,
    layers,
    stats,
    store,
    map,
    slots: shell.slots,
    layer: () => layerOf(store.get()),
    visibleLevel: () => map.visibleLevel(),
    tol,
    dataUrl: (file) => data.url(file),
    onSelect(fn) {
      selectListeners.add(fn);
      return () => selectListeners.delete(fn);
    },
    onLang(fn) {
      langListeners.add(fn);
      return () => langListeners.delete(fn);
    },
    onData(fn) {
      dataListeners.add(fn);
      return () => dataListeners.delete(fn);
    },
    onRankData(fn) {
      rankListeners.add(fn);
      return () => rankListeners.delete(fn);
    },
    rankInput: (level, id, layer) => rankInputFor(data, names, layer, level, id, store.get().lang),
    sheet,
  };
  // the selected place's rank waits for the active layer's whole value file at its level;
  // only the panel listens (onData would also restyle the map)
  data.onValues((level, layerId) => {
    const v = store.get();
    if (v.selected?.level === level && v.layer === layerId) for (const fn of rankListeners) fn();
  });
  mountPanel(app, () => loadSearch(searchUrl));

  /* After the first frame: share button and first-visit hint -------------- */

  /** Name of the selected place for the share text (an area's own name, or the municipality a hex lies in). */
  let placeName: string | null = null;
  selectListeners.add((s) => {
    const p = s?.props;
    const str = (k: string) => (p && typeof p[k] === "string" && p[k] ? String(p[k]) : "");
    placeName = p ? str("name") || str("gm_name") || null : null;
  });
  function mountAfterReady() {
    // a visitor who already clicked, moved the map, searched or switched layer before the hint
    // chunk arrived has found the way in: no hint then (a /sel/ link alone still gets it)
    let interacted = false;
    const touched = () => void (interacted = true);
    const onEarlyMove = (e: { originalEvent?: unknown }) => {
      if (e.originalEvent) touched();
    };
    const onEarlyFocus = (e: FocusEvent) => {
      if ((e.target as Element | null)?.classList?.contains("search-input")) touched();
    };
    const early = map.map;
    early.on("click", touched);
    early.on("movestart", onEarlyMove);
    early.on("zoomstart", onEarlyMove);
    document.addEventListener("focusin", onEarlyFocus);
    const earlyUnsub = store.subscribe((v, prev) => {
      if (v.layer !== prev.layer || v.mode !== prev.mode) touched();
    });
    const stopEarly = () => {
      early.off("click", touched);
      early.off("movestart", onEarlyMove);
      early.off("zoomstart", onEarlyMove);
      document.removeEventListener("focusin", onEarlyFocus);
      earlyUnsub();
    };
    // loaded only now, so neither adds to the first screen
    void import("./ui/share")
      .then(({ mountShare }) =>
        mountShare(brand.shareSlot, {
          context() {
            const view = store.get();
            const layer = layerOf(view);
            const a = contract.attribution[layer.source];
            return {
              lang: view.lang,
              layerLabel: label(layer.labels),
              year: yearFor(layer, map.visibleLevel()),
              sourceLabel: a ? label(a) : layer.source,
              place: view.selected ? placeName : null,
              href: location.origin + location.pathname + location.search + formatHash(view),
            };
          },
          onLang: (fn) => langListeners.add(fn),
        }),
      )
      .catch(() => undefined);
    void import("./ui/hint")
      .then(({ mountHint, localStore }) => {
        stopEarly();
        if (interacted) return;
        // over the map, out of the panel's flow, so it never moves an open card.
        // Phones: just above the sheet, near the search button (CSS).
        // Desktop: at the map's left edge, level with the search field.
        const place = (el: HTMLElement) => {
          if (window.matchMedia("(max-width: 760px)").matches) return;
          const field = shell.slots.search.getBoundingClientRect();
          const stage = shell.overlay.getBoundingClientRect();
          if (field.height > 0) el.style.setProperty("--hint-y", `${Math.round(field.top + field.height / 2 - stage.top)}px`);
        };
        const hint = mountHint(shell.overlay, localStore(), (dismiss) => {
          const m = map.map;
          // any move the user starts (drag, pinch, wheel, keys); programmatic moves have no originalEvent
          const onMove = (e: { originalEvent?: unknown }) => {
            if (e.originalEvent) dismiss();
          };
          m.on("click", dismiss);
          m.on("zoomstart", dismiss);
          m.on("movestart", onMove);
          const unsub = store.subscribe((v, prev) => {
            if (v.layer !== prev.layer || v.mode !== prev.mode) dismiss();
          });
          const onFocus = (e: FocusEvent) => {
            if ((e.target as Element | null)?.classList?.contains("search-input")) dismiss();
          };
          document.addEventListener("focusin", onFocus);
          // opening the share menu also means the visitor found their way
          brand.shareSlot.addEventListener("click", dismiss);
          return () => {
            brand.shareSlot.removeEventListener("click", dismiss);
            m.off("click", dismiss);
            m.off("zoomstart", dismiss);
            m.off("movestart", onMove);
            unsub();
            document.removeEventListener("focusin", onFocus);
          };
        }, place);
        if (hint) {
          // follows NL/EN while it is up; the listener drops itself once the hint is gone
          const onLang = () => void (hint.relabel() || langListeners.delete(onLang));
          langListeners.add(onLang);
        }
      })
      .catch(stopEarly);
  }
  dataListeners.add(() => {
    render(store.get());
    map.restyle(); // a layer painted before its statistics arrived gets its real scale
  });

  await map.ready;
  root.removeAttribute("aria-busy");
  if (initial.selected) void resolveSelection(store.get());

  await map.firstPaint;
  resolveReady();
  mountAfterReady();
  // every layer's statistics in one file, at idle: later layer switches need no stats request
  const idle = (cb: () => void) =>
    "requestIdleCallback" in window ? requestIdleCallback(cb, { timeout: 3000 }) : setTimeout(cb, 200);
  idle(() => {
    data
      .json<Stats>("stats.json")
      .then((all: Stats | null) => {
        if (!all) return;
        for (const [k, v] of Object.entries(all)) stats[k] ??= v;
        for (const fn of dataListeners) fn();
      })
      .catch(() => undefined);
  });
}

const root = document.getElementById("app")!;

/** The app's error state ("could not be loaded, reload"), shown at most once. */
function showError(err: unknown) {
  console.error(err);
  if (fatal) return;
  fatal = true;
  root.removeAttribute("aria-busy");
  root.replaceChildren();
  const p = document.createElement("p");
  p.className = "fatal";
  p.textContent = t("app.error");
  root.append(p);
}

// Safety net: every data request has a deadline and failed files are retried a
// bounded number of times, but whatever still keeps the first screen from
// drawing ends in the error message, never in a blank map.
/** Visible time (a hidden tab does not render) before the watchdog gives up on the first paint. */
const FIRST_PAINT_DEADLINE_MS = 20000;
const watchdog = startWatchdog({
  ms: FIRST_PAINT_DEADLINE_MS,
  fire: () => showError(new Error(`no first paint after ${FIRST_PAINT_DEADLINE_MS / 1000} s`)),
  schedule: (fn, ms) => {
    const h = setTimeout(fn, ms);
    return () => clearTimeout(h);
  },
  hidden: () => document.hidden,
  onVisibilityChange: (fn) => {
    document.addEventListener("visibilitychange", fn);
    return () => document.removeEventListener("visibilitychange", fn);
  },
});
void nxReady.then(() => watchdog.done());

mountPerfOverlay();
boot(root).catch(showError);
