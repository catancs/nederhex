import type { App, Selection } from "../app";
import { BANDS } from "../bands";
import { getLang, t } from "../i18n";
import type { SearchEntry } from "../search-normalise";
import { effectiveMode, pickSelection } from "../state";
import type { LevelId } from "../types";
import { h } from "../ui/dom";
import { formatHash } from "../urlstate";
import { createAbout } from "./about";
import { cardModel, createCard } from "./card";
import { createExtremes } from "./extremes";
import { createLegend } from "./legend";
import { createSearch } from "./search";

/** Zoom range that shows a level's own fill (search and extremes fit into it). */
function zoomFor(level: string): { minZoom?: number; maxZoom?: number } {
  const b = BANDS[level as LevelId];
  if (!b) return { maxZoom: 13 };
  return { minZoom: b.min > 0 ? b.min + 0.05 : undefined, maxZoom: Math.min(13.5, b.max - 0.1) };
}

/**
 * Side panel (desktop) / bottom sheet (phone): search, place card, histogram
 * legend, extremes and the About page. Reads and writes view state through
 * `app.store`; selection properties arrive through `app.onSelect`.
 */
export function mountPanel(app: App, loadSearch: () => Promise<SearchEntry[] | null>): void {
  const { slots, store, contract, stats } = app;
  let sel: Selection = null;
  /** Bumped on every onSelect (also when properties fill in for the same place). */
  let selVersion = 0;
  let cardKey = "";
  let extremesKey = "";
  const byId = new Map<string, SearchEntry>();

  /* Search and picks ---------------------------------------------------- */

  function goTo(entry: { id: string; level: string; bbox?: SearchEntry["bbox"] }) {
    const layer = app.layer();
    const narrow = window.matchMedia("(max-width: 760px)").matches;
    // a place pick selects that area in whichever mode is drawn (over hexagons its hexes stay
    // in full colour); a woonplaats or a layer without the area's level only moves the map
    // and clears the previous area (its card and veil belong to another place)
    store.set({ selected: pickSelection(entry, effectiveMode(store.get(), layer), layer) });
    if (entry.bbox) app.map.fitBbox(entry.bbox, zoomFor(entry.level));
    if (narrow) app.sheet.collapse();
  }

  const search = createSearch({
    onPick: (e) => goTo(e),
    onNeedIndex: () => void ensureSearch(),
    onFocus: () => {
      void ensureSearch();
      if (window.matchMedia("(max-width: 760px)").matches) app.sheet.expand();
    },
  });
  slots.search.append(search.el);

  // phone: a search button in the brand row opens the sheet at the search box
  const brandSlot = slots.search.closest(".panel")?.querySelector(".slot-brand");
  const searchBtn = h("button", { type: "button", class: "search-open" }, h("span", { class: "search-icon", "aria-hidden": "true" }));
  searchBtn.addEventListener("click", () => {
    app.sheet.expand();
    search.focus();
  });
  brandSlot?.append(searchBtn);

  /** Load the search index once (lazily) and fill the lookup tables. */
  let searchLoaded: Promise<void> | null = null;
  function ensureSearch(): Promise<void> {
    searchLoaded ??= loadSearch().then((entries) => {
      if (!entries) {
        searchLoaded = null; // retry on the next focus or Enter
        search.loadFailed();
        return;
      }
      for (const e of entries) byId.set(e.id, e);
      search.setEntries(entries);
      refresh();
    });
    return searchLoaded;
  }
  search.input.addEventListener("pointerdown", () => void ensureSearch(), { passive: true });

  /* Card, legend, extremes ---------------------------------------------- */

  const card = createCard(() => store.set({ selected: null }));
  slots.card.append(card.el);

  const legend = createLegend({ contract, stats, highlight: (r) => app.map.highlightRange(r) });
  // the histogram legend replaces Task 10's compact colour key
  slots.legend.replaceChildren(legend.el);

  const extremes = createExtremes((e) => {
    // the bbox comes from the search index; wait for it on the first pick
    const go = () => goTo(byId.get(e.id) ?? { id: e.id, level: "gm" });
    if (byId.has(e.id)) go();
    else void ensureSearch().then(go);
  });
  slots.extremes.append(extremes.el);

  /* About ----------------------------------------------------------------- */

  const about = createAbout({
    dataUrl: (file) => app.dataUrl(file),
    mapHash: () => formatHash(store.get()),
    setLang: (lang) => store.set({ lang }),
  });
  document.body.append(about.el);
  const aboutLink = h("button", { type: "button", class: "about-link" });
  aboutLink.addEventListener("click", () => about.open());
  slots.about.append(aboutLink);

  /* Rendering ------------------------------------------------------------- */

  function refresh() {
    const view = store.get();
    const layer = app.layer();
    const level = app.visibleLevel();
    const lang = getLang();
    const props = sel?.props ?? null;

    // re-render the card and extremes only when their content changes, not on
    // every pan (the card is a live region and holds focus on its close button)
    const showCard = !!sel && view.selected?.id === sel.id;
    const hasStats = !!stats[layer.id];
    // the rank shows once the active layer's whole value file at the place's level is in (and names, for the second line)
    const rank = showCard && sel ? app.rankInput(sel.level, sel.id, layer) : null;
    const rk = rank ? `${!!rank.values}|${rank.group?.name ?? ""}` : "-";
    const ck = showCard ? `${sel!.level}|${sel!.id}|${selVersion}|${layer.id}|${lang}|${byId.size}|${hasStats}|${rk}` : `empty|${lang}`;
    if (ck !== cardKey) {
      cardKey = ck;
      if (showCard && sel) card.render(
        cardModel({
          contract,
          stats,
          layer,
          level: sel.level,
          id: sel.id,
          props,
          lang,
          fallbackName: byId.get(sel.id)?.name,
          unavailable: sel.unavailable,
          failed: sel.failed,
          tol: app.tol(sel.level, layer.id),
          rank,
        }),
      );
      else card.renderEmpty();
    }

    const raw = sel && sel.level === level && props ? props[layer.field] : null;
    legend.update({ layer, level, lang, selected: typeof raw === "number" && Number.isFinite(raw) ? raw : null, tol: app.tol(level, layer.id) });
    const ek = `${layer.id}|${lang}|${hasStats}`;
    if (ek !== extremesKey) {
      extremesKey = ek;
      extremes.update(layer, stats[layer.id]?.gm);
    }
    aboutLink.textContent = t("about.link");
    searchBtn.setAttribute("aria-label", t("search.open"));
    fitPeek();
  }

  /* Phone sheet height --------------------------------------------------- */

  // The collapsed sheet shows the card, the legend and the picker; its peek
  // follows that content (a selected place is taller than the hint).
  const panel = slots.card.closest<HTMLElement>(".panel");
  const appRoot = slots.card.closest<HTMLElement>(".app");
  const narrowMq = window.matchMedia("(max-width: 760px)");
  let peekFrame = 0;
  function fitPeek() {
    cancelAnimationFrame(peekFrame);
    peekFrame = requestAnimationFrame(() => {
      if (!panel || !appRoot) return;
      if (!narrowMq.matches) return appRoot.style.removeProperty("--peek");
      if (panel.dataset.sheet !== "collapsed") return;
      const h = slots.picker.getBoundingClientRect().bottom - panel.getBoundingClientRect().top + 14;
      if (h > 0) appRoot.style.setProperty("--peek", `${Math.round(Math.max(180, Math.min(380, h)))}px`);
    });
  }
  if (panel) new MutationObserver(fitPeek).observe(panel, { attributes: true, attributeFilter: ["data-sheet"] });
  narrowMq.addEventListener("change", fitPeek);
  void document.fonts?.ready.then(fitPeek);

  app.onSelect((s) => {
    sel = s;
    selVersion++;
    refresh();
  });
  app.onData(() => refresh());
  app.onRankData(() => refresh());
  store.subscribe(() => refresh());
  app.onLang(() => {
    search.relabel();
    about.relabel();
    refresh();
  });

  refresh();
  about.syncWithHash();
}
