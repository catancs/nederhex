import "maplibre-gl/dist/maplibre-gl.css";
import "./style.css";
import type { App, Selection } from "./app";
import { label, setLang, t } from "./i18n";
import { loadContract, loadStats } from "./layers";
import { createMap, NL_FIT, type Props } from "./map";
import { mountPanel } from "./panel";
import { effectiveMode, initStore, selectionFits, type View } from "./state";
import type { LevelId } from "./types";
import { createAttribution } from "./ui/attribution";
import { createBrand } from "./ui/brand";
import { createLayerPicker } from "./ui/layerPicker";
import { createModeToggle } from "./ui/modeToggle";
import { createRamp } from "./ui/ramp";
import { attachSheet } from "./ui/sheet";
import { createShell } from "./ui/shell";
import { createTooltip } from "./ui/tooltip";
import { formatHash, parseHash } from "./urlstate";

async function boot(root: HTMLElement) {
  root.setAttribute("aria-busy", "true");
  const [contract, stats] = await Promise.all([loadContract(), loadStats()]);
  const layers = contract.layers;
  const hadHash = location.hash.length > 1;
  const initial = parseHash(location.hash, layers);
  setLang(initial.lang);
  const store = initStore(initial);
  const layerOf = (v: View) => layers.find((l) => l.id === v.layer) ?? layers[0];

  const shell = createShell(root);
  const selectListeners = new Set<(s: Selection) => void>();
  const langListeners = new Set<() => void>();
  let lastProps: { level: string; id: string; props: Props } | null = null;

  const brand = createBrand((lang) => store.set({ lang }));
  const picker = createLayerPicker(contract, (layer) => store.set({ layer }));
  const ramp = createRamp(contract, stats);
  const mode = createModeToggle((m) => store.set({ mode: m }));
  const tooltip = createTooltip(contract);
  const attribution = createAttribution(contract);
  shell.brand.append(brand.el);
  shell.slots.picker.append(picker.el);
  shell.slots.legend.append(ramp.el);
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

  if (!hadHash) {
    const narrow = window.matchMedia("(max-width: 760px)").matches;
    map.map.fitBounds(
      [
        [NL_FIT[0], NL_FIT[1]],
        [NL_FIT[2], NL_FIT[3]],
      ],
      { padding: narrow ? { top: 72, bottom: 236, left: 12, right: 12 } : 40, animate: false },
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
    ramp.update(layer, level);
  }

  function emitSelect(view: View) {
    const sel = view.selected;
    const s: Selection = sel
      ? {
          level: sel.level as LevelId,
          id: sel.id,
          props: lastProps && lastProps.id === sel.id ? lastProps.props : map.selectedProperties(),
        }
      : null;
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
    if (location.hash !== hash) history.replaceState(null, "", hash);
  });

  // A shared or edited link may name a place that no longer exists: once the
  // tiles for its level are on screen and it is not among them, drop it.
  function dropStaleSelection() {
    map.map.once("idle", () => {
      const sel = store.get().selected;
      if (sel && map.visibleLevel() === sel.level && !map.selectedProperties()) store.set({ selected: null });
      else if (sel) emitSelect(store.get());
    });
  }

  window.addEventListener("hashchange", () => {
    store.set(parseHash(location.hash, layers));
    const sel = store.get().selected;
    if (sel && sel.id !== lastProps?.id) dropStaleSelection();
  });

  render(initial);
  history.replaceState(null, "", formatHash(store.get()));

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
  mountPanel(app);

  await map.ready;
  root.removeAttribute("aria-busy");
  if (initial.selected) dropStaleSelection();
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
