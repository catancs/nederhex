import { formatValue } from "../format";
import { formatNumber, label, t } from "../i18n";
import { classLabelFor, colourFor, scaleFor, sparseApplies, SPARSE_COLOUR, yearFor } from "../layers";
import { ordinal, rankDirectionFor, rankOf, type Rank, type RankInput } from "../rank";

export type { RankGroup, RankInput } from "../rank";
import type { Props } from "../place";
import type { Lang, Layer, LayersFile, LevelId, Stats } from "../types";
import { HEX_LEVELS } from "../types";
import { h } from "../ui/dom";
import { standing } from "./legend";

/* Model (pure, testable without a DOM) ----------------------------------- */

export type NoData = { kind: "sparse" | "nodata"; title: string; text: string };

const PERSON_SHARES = new Set(["p_0_15", "p_65plus", "p_single"]);
const HOUSING_SHARES = new Set(["p_pre1945", "p_solar", "p_nogas"]);
const ELEVATION = new Set(["elev_med", "p_below_nap"]);
const INCOME = new Set(["income", "p_low40", "p_top20"]);

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/**
 * Why a layer has no value for a place. Sparse hexes (fewer than 5 residents
 * per 100 m square) are their own class for grid-based layers; otherwise the
 * reason follows the pipeline's no-data rules.
 */
export function noDataReason(layer: Layer, props: Props, level: LevelId | string, lang: Lang): NoData {
  const nodata = (key: string): NoData => ({ kind: "nodata", title: t("legend.nodata", {}, lang), text: t(key, {}, lang) });
  if (props.sparse === true && sparseApplies(layer, level)) {
    return { kind: "sparse", title: t("sparse.title", {}, lang), text: t("sparse.text", {}, lang) };
  }
  const f = layer.field;
  const pop = num(props.pop);
  const homes = num(props.homes);
  if (PERSON_SHARES.has(f) && (pop === null || pop < 100)) return nodata("reason.persons");
  if (HOUSING_SHARES.has(f) && homes !== null && homes < 20) return nodata("reason.homes");
  if (ELEVATION.has(f)) return nodata("reason.elevation");
  if (INCOME.has(f)) return nodata("reason.income");
  if (f === "lbm") return nodata("reason.lbm");
  return nodata("reason.generic");
}

export interface CardInput {
  contract: LayersFile;
  stats: Stats;
  layer: Layer;
  level: LevelId;
  id: string;
  /** Place figures; null while they load from the value files. */
  props: Props | null;
  lang: Lang;
  /** Name to show while loading (from the search index). */
  fallbackName?: string;
  /** True when the place's figures could not be read (gave up after retries). */
  unavailable?: boolean;
  /** With `unavailable`: the details failed to load (a network fault), so the card does not ask to zoom in. */
  failed?: boolean;
  /** Class tolerance (half the value file's step), see layers.classIndex. */
  tol?: number;
  /** What the rank lines need; absent (or without `values`) shows no rank. */
  rank?: RankInput | null;
}

export interface CardModel {
  loading: boolean;
  /** Figures could not be loaded; the card asks to zoom in instead of spinning. */
  unavailable: boolean;
  /** With `unavailable`: the details could not be loaded; the card says so instead of asking to zoom in. */
  failed: boolean;
  title: string;
  kind: string;
  parents: string;
  value: string | null;
  classLabel: string | null;
  swatch: string | null;
  meta: string;
  nodata: NoData | null;
  standing: string | null;
  /** "3rd of 342 municipalities", then the province or municipality line; empty while values load. */
  rankLines: string[];
  related: { label: string; value: string }[];
}

const RELATED = ["pop", "density", "income", "elev_med"];

export function levelName(contract: LayersFile, level: LevelId | string, lang: Lang): string {
  const def = contract.levels[level as LevelId];
  if (def?.kind === "hex") return t("tip.hex", { km: String(def.area_km2 ?? "") }, lang);
  return t(`level.one.${level}`, {}, lang);
}

export function cardModel(inp: CardInput): CardModel {
  const { contract, stats, layer, level, props, lang } = inp;
  const isHex = HEX_LEVELS.includes(level);
  const kind = levelName(contract, level, lang);
  const src = contract.attribution[layer.source];
  const meta = t(
    "layer.meta",
    { source: src ? label(src, lang) : layer.source, year: yearFor(layer, level) },
    lang,
  );
  const base: CardModel = {
    loading: props === null && !inp.unavailable,
    unavailable: props === null && !!inp.unavailable,
    failed: props === null && !!inp.unavailable && !!inp.failed,
    title: inp.fallbackName ?? (isHex ? kind : inp.id),
    // a hex title already says "Hexagon of 1 km²"; the line above gives the place
    kind: isHex ? "" : kind,
    parents: "",
    value: null,
    classLabel: null,
    swatch: null,
    meta,
    nodata: null,
    standing: null,
    rankLines: [],
    related: [],
  };
  if (!props) return base;

  const str = (k: string) => (typeof props[k] === "string" && props[k] ? String(props[k]) : "");
  base.title = isHex ? kind : str("name") || inp.fallbackName || inp.id;
  if (isHex) {
    const place = [str("bu_name") || str("wk_name"), str("gm_name")].filter(Boolean).join(", ");
    base.parents = place ? t("card.mostly_in", { place }, lang) : "";
  } else if (level === "bu") {
    base.parents = [str("wk_name"), str("gm_name")].filter(Boolean).join(", ");
  } else if (level === "wk") {
    base.parents = str("gm_name");
  }

  const v = num(props[layer.field]);
  if (v === null) {
    base.nodata = noDataReason(layer, props, level, lang);
    base.swatch = base.nodata.kind === "sparse" ? SPARSE_COLOUR : null;
  } else {
    base.value = formatValue(layer, v, lang);
    base.classLabel = classLabelFor(layer, v, lang, inp.tol ?? 0);
    base.swatch = colourFor(scaleFor(layer, level, stats), v, inp.tol ?? 0);
    const s = stats[layer.id]?.[level];
    const p = s ? standing(s.bins, s.counts, v) : null;
    if (p !== null) {
      const peers = t(`peers.${level}`, {}, lang);
      const pct = Math.round(p * 100);
      base.standing =
        pct >= 50
          ? t("card.standing_high", { pct: Math.min(99, pct), peers }, lang)
          : t("card.standing_low", { pct: Math.min(99, 100 - pct), peers }, lang);
    }
    if (inp.rank) base.rankLines = rankLines(layer.id, level, inp.rank, lang);
  }

  for (const id of RELATED) {
    if (id === layer.id) continue;
    const rl = contract.layers.find((l) => l.id === id);
    if (!rl || !rl.levels.includes(level)) continue;
    const rv = num(props[rl.field]);
    if (rv !== null) base.related.push({ label: t(`rel.${id}`, {}, lang), value: formatValue(rl, rv, lang) });
    else if (props.sparse === true && sparseApplies(rl, level) && (id === "pop" || id === "density")) {
      base.related.push({ label: t(`rel.${id}`, {}, lang), value: t("card.very_few", {}, lang) });
    }
  }
  return base;
}

/** One rank line with its notes: "(joint, lowest first)". */
function rankLine(key: string, r: Rank, params: Record<string, string>, notes: string[], lang: Lang): string {
  const all = r.joint ? [t("rank.joint", {}, lang), ...notes] : notes;
  const line = t(key, { ord: ordinal(r.rank, lang), of: formatNumber(r.of, 0, lang), ...params }, lang);
  return all.length ? `${line} (${all.join(", ")})` : line;
}

/**
 * The card's rank lines: nationally among the level's places, then (gm)
 * within the province or (wk, bu) within the municipality. Hexes get the
 * national line only. A group of one place gets no line.
 */
export function rankLines(layerId: string, level: LevelId, inp: RankInput, lang: Lang): string[] {
  const { values } = inp;
  if (!values) return [];
  const low = rankDirectionFor(layerId) === "low";
  const out: string[] = [];
  const nat = rankOf(values, inp.excluded, inp.index, low);
  if (!nat || nat.of < 2) return out;
  const peers = t(`peers.${level}`, {}, lang);
  out.push(rankLine("rank.national", nat, { peers }, low ? [t("rank.low", {}, lang)] : [], lang));
  const g = inp.group;
  if (g && !HEX_LEVELS.includes(level)) {
    const r = rankOf(values, inp.excluded, inp.index, low, g.within);
    if (r && r.of > 1) {
      out.push(
        g.kind === "prov"
          ? rankLine("rank.prov", r, { prov: g.name }, [], lang)
          : rankLine("rank.gm", r, { peers, gm: g.name }, [], lang),
      );
    }
  }
  return out;
}

/* Component -------------------------------------------------------------- */

/** Place card: renders a CardModel; the clear button drops the selection. */
export function createCard(onClear: () => void) {
  const el = h("article", { class: "card", "aria-live": "polite" });

  function renderEmpty() {
    el.classList.remove("is-loading");
    el.dataset.state = "empty";
    el.replaceChildren(h("p", { class: "card-hint" }, t("card.hint")));
  }

  function render(m: CardModel) {
    el.dataset.state = m.loading ? "loading" : "place";
    el.classList.toggle("is-loading", m.loading);
    const close = h(
      "button",
      { type: "button", class: "card-close", "aria-label": t("card.clear"), title: t("card.clear") },
      h("span", { "aria-hidden": "true" }, "×"),
    );
    close.addEventListener("click", onClear);
    const head = h(
      "header",
      { class: "card-head" },
      h(
        "div",
        { class: "card-titles" },
        h("p", { class: "card-kind" }, [m.kind, m.parents].filter(Boolean).join(", ")),
        h("h2", { class: "card-title" }, m.title),
      ),
      close,
    );

    const parts: Node[] = [head];
    if (m.unavailable) {
      parts.push(h("p", { class: "card-reason" }, t(m.failed ? "card.failed" : "card.unavailable")));
    } else if (m.loading) {
      parts.push(h("p", { class: "card-loading" }, h("span", { class: "card-pulse", "aria-hidden": "true" }), t("card.loading")));
    } else if (m.value !== null) {
      const sw = h("i", { class: "card-swatch", "aria-hidden": "true" });
      if (m.swatch) sw.style.background = m.swatch;
      parts.push(
        h(
          "div",
          { class: "card-value-row" },
          sw,
          h("p", { class: "card-value" }, m.value),
          m.classLabel ? h("span", { class: "card-class" }, m.classLabel) : null,
        ),
      );
      if (m.rankLines.length) {
        parts.push(h("div", { class: "card-rank" }, ...m.rankLines.map((l) => h("p", {}, l))));
      }
      if (m.standing) parts.push(h("p", { class: "card-standing" }, m.standing));
      parts.push(h("p", { class: "card-meta" }, m.meta));
    } else if (m.nodata) {
      const sw = h("i", { class: m.nodata.kind === "sparse" ? "sparse-swatch" : "hatch-swatch", "aria-hidden": "true" });
      if (m.nodata.kind === "sparse") sw.style.background = SPARSE_COLOUR;
      parts.push(
        h("div", { class: "card-value-row is-nodata" }, sw, h("p", { class: "card-value" }, m.nodata.title)),
        h("p", { class: "card-reason" }, m.nodata.text),
        h("p", { class: "card-meta" }, m.meta),
      );
    }
    if (!m.loading && m.related.length) {
      const dl = h("dl", { class: "card-related", "aria-label": t("card.related") });
      for (const r of m.related) dl.append(h("div", {}, h("dt", {}, r.label), h("dd", {}, r.value)));
      parts.push(dl);
    }
    el.replaceChildren(...parts);
  }

  return { el, render, renderEmpty };
}
