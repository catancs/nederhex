import "maplibre-gl/dist/maplibre-gl.css";
import "./style.css";
import type { App, Selection } from "./app";
import { label, setLang, t } from "./i18n";
import { loadContract, loadStats } from "./layers";
import { createMap, NL_FIT, type Props } from "./map";
import { mountPanel } from "./panel";
import { isAboutHash } from "./panel/about";
import { dropUnknownSelection, loadSearch } from "./searchData";
import { LookupAttempts } from "./featureLookup";
import { effectiveMode, initStore, selectionFits, type View } from "./state";
import type { LevelId } from "./types";
import { createAttribution } from "./ui/attribution";
import { createBrand } from "./ui/brand";
import { createLayerPicker } from "./ui/layerPicker";
import { createModeToggle } from "./ui/modeToggle";
import { attachSheet } from "./ui/sheet";
import { createShell } from "./ui/shell";
import { createTooltip } from "./ui/tooltip";
import { formatHash, parseHash } from "./urlstate";

const SEARCH_URL = `${import.meta.env.BASE_URL}data/search.json`;
async function boot(root: HTMLElement) {
  root.setAttribute("aria-busy", "true");
  const [contract, stats] = await Promise.all([loadContract(), loadStats()]);
  const layers = contract.layers;
  // `#about` is a page over the map, not map state: boot the default view under it
  const aboutAtBoot = isAboutHash(location.hash);
  const hadHash = location.hash.length > 1 && !aboutAtBoot;
  // /nl/ is the Dutch entry page (its own link preview); without a hash it opens in Dutch
  const pageLang = document.querySelector<HTMLMetaElement>('meta[name="nederhex-lang"]')?.content;
  const initial = parseHash(aboutAtBoot ? "" : location.hash, layers, pageLang || undefined);
  setLang(initial.lang);
  const store = initStore(initial);
  const layerOf = (v: View) => layers.find((l) => l.id === v.layer) ?? layers[0];

  const shell = createShell(root);
  const selectListeners = new Set<(s: Selection) => void>();
  const langListeners = new Set<() => void>();
  let lastProps: { level: string; id: string; props: Props } | null = null;
  /** True while the selected place's properties are not yet known (shared link, tile not loaded). */
  let pendingProps = false;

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
    onSelect(sel) {
      lastProps = sel;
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

  function emitSelect(view: View, unavailable = false) {
    const sel = view.selected;
    const s: Selection = sel
      ? {
          level: sel.level as LevelId,
          id: sel.id,
          props: lastProps && lastProps.id === sel.id ? lastProps.props : map.selectedProperties(),
          unavailable,
        }
      : null;
    pendingProps = !!s && s.props === null;
    for (const fn of selectListeners) fn(s);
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
    map.apply(view);
    render(view);
    if (view.selected?.id !== prev.selected?.id || view.selected?.level !== prev.selected?.level) emitSelect(view);
    const hash = formatHash(view);
    if (!isAboutHash(location.hash) && location.hash !== hash) history.replaceState(null, "", hash);
  });

  // Selection properties come from the click, or (for shared links) from the
  // tiles once the place is on screen. Until then listeners get props: null
  // (the card can show a neutral state); a later idle fills them in. A place
  // is never dropped just because its tile is not loaded.
  // If the place is off screen (a shared link positioned elsewhere, or a
  // zoom where its level is not drawn), read it from the archive instead.
  // Bounded retries: on failure, retry after a pause (and on the next idle);
  // after the last attempt the card says "zoom in" instead of spinning. It
  // still fills in if the place's tile loads later (idle handler below).
  const attempts = new LookupAttempts(3);
  async function lookupPending() {
    const sel = store.get().selected;
    if (!sel) return;
    const key = `${sel.level}/${sel.id}`;
    if (!attempts.begin(key)) return;
    let props: Props | null = null;
    try {
      let bbox: [number, number, number, number] | null = null;
      if (!sel.level.startsWith("h")) bbox = (await loadSearch(SEARCH_URL))?.find((e) => e.id === sel.id)?.bbox ?? null;
      props = await map.lookup(sel.level, sel.id, bbox);
    } catch {
      props = null;
    }
    const cur = store.get().selected;
    const still = !!cur && cur.id === sel.id && cur.level === sel.level && pendingProps;
    if (props) attempts.done(key);
    else attempts.fail(key);
    if (!still) return;
    if (props) {
      lastProps = { level: sel.level, id: sel.id, props };
      pendingProps = false;
      emitSelect(store.get());
    } else if (attempts.exhausted(key)) {
      emitSelect(store.get(), true); // pendingProps stays true: a later idle can still fill it in
    } else {
      setTimeout(() => void lookupPending(), 1500);
    }
  }

  map.map.on("idle", () => {
    if (!pendingProps) return;
    const props = map.selectedProperties();
    if (props) {
      pendingProps = false;
      emitSelect(store.get());
    } else void lookupPending();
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
    void dropUnknownSelection(store, () => loadSearch(SEARCH_URL));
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
    onSelect(fn) {
      selectListeners.add(fn);
      return () => selectListeners.delete(fn);
    },
    onLang(fn) {
      langListeners.add(fn);
      return () => langListeners.delete(fn);
    },
    sheet,
  };
  mountPanel(app, () => loadSearch(SEARCH_URL));
  void dropUnknownSelection(store, () => loadSearch(SEARCH_URL));

  await map.ready;
  root.removeAttribute("aria-busy");
  if (initial.selected) emitSelect(store.get());
}

const root = document.getElementById("app")!;
boot(root).catch((err) => {
  console.error(err);
  root.removeAttribute("aria-busy");
  root.replaceChildren();
  const p = document.createElement("p");
  p.className = "fatal";
  p.textContent = t("app.error");
  root.append(p);
});
