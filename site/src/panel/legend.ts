import { label, t } from "../i18n";
import { classIndex, colourFor, scaleFor, sparseApplies, SPARSE_COLOUR, yearFor } from "../layers";
import { formatNumber } from "../i18n";
import { formatTick } from "../format";
import type { Lang, Layer, LayersFile, LevelId, LevelStats, Stats } from "../types";
import { h } from "../ui/dom";

/* Histogram maths (pure) ------------------------------------------------- */

/**
 * Bin of a value for histogram edges `bins` (n + 1 edges for n bins).
 * Bins are left-closed; the last edge belongs to the last bin; values outside
 * the edges are clamped into the end bins, as the export does with outliers.
 */
export function binIndex(bins: number[], v: number): number {
  const n = bins.length - 1;
  if (n < 1 || !Number.isFinite(v)) return -1;
  if (v < bins[1]) return 0;
  if (v >= bins[n - 1]) return n - 1;
  let lo = 1;
  let hi = n - 1;
  // first edge > v, minus one
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (bins[mid] > v) hi = mid;
    else lo = mid + 1;
  }
  return lo - 1;
}

/** Horizontal position (0..1) of a value along the histogram, clamped. */
export function tickPosition(bins: number[], v: number): number {
  const n = bins.length - 1;
  if (n < 1) return 0;
  const lo = bins[0];
  const hi = bins[n];
  if (!(hi > lo)) return 0.5;
  return Math.max(0, Math.min(1, (v - lo) / (hi - lo)));
}

/**
 * Approximate share (0..1) of places at the level with a lower value, from
 * the cumulative histogram (linear inside the value's bin). Null without counts.
 */
export function standing(bins: number[], counts: number[], v: number): number | null {
  const total = counts.reduce((a, b) => a + b, 0);
  const i = binIndex(bins, v);
  if (!total || i < 0) return null;
  let below = 0;
  for (let k = 0; k < i; k++) below += counts[k];
  const w = bins[i + 1] - bins[i];
  const frac = w > 0 ? Math.max(0, Math.min(1, (v - bins[i]) / w)) : 0.5;
  return (below + counts[i] * frac) / total;
}

/**
 * Value of the "Netherlands" tick, or null when there is none. Count layers
 * (residents, households) have no national figure on the per-area scale:
 * stats.json holds the mean per area there, which reads as a national total,
 * so the tick is hidden.
 */
export function nationalTick(layer: Pick<Layer, "unit">, s: Pick<LevelStats, "nl">): number | null {
  if (layer.unit === "count") return null;
  return Number.isFinite(s.nl) ? s.nl : null;
}

/** Open-ended value range of bar i (end bars also hold the clamped outliers). */
export function barRange(bins: number[], i: number): { min: number; max: number } {
  const n = bins.length - 1;
  return { min: i === 0 ? -1e12 : bins[i], max: i === n - 1 ? 1e12 : bins[i + 1] };
}

/* Component -------------------------------------------------------------- */

export interface LegendState {
  layer: Layer;
  level: LevelId;
  /** Value of the selected place when it is at the level on screen. */
  selected: number | null;
  lang: Lang;
  /** Class tolerance (half the value file's step), see layers.classIndex. */
  tol?: number;
}

export interface LegendDeps {
  contract: LayersFile;
  stats: Stats;
  highlight(range: { min: number; max: number } | null): void;
}

/**
 * Histogram legend for the level on screen: bars coloured with the map's
 * scale, ticks for the national value and the selected place. Hovering (or
 * tapping) a bar outlines those places on the map. Leefbaarometer gets its
 * official labelled classes instead of a histogram.
 */
export function createLegend(deps: LegendDeps) {
  const heading = h("p", { class: "lg-heading" });
  const body = h("div", { class: "lg-body" });
  const readout = h("p", { class: "lg-readout", "aria-live": "polite" });
  const keys = h("div", { class: "lg-keys" });
  const foot = h("p", { class: "lg-foot" });
  const el = h("div", { class: "legend" }, heading, body, readout, keys, foot);

  let pinned: number | null = null;
  let builtKey = "";
  let hint = "";

  function setReadout(text: string | null) {
    readout.textContent = text ?? hint;
    readout.classList.toggle("is-hint", !text);
  }

  function clearHighlight() {
    pinned = null;
    deps.highlight(null);
    body.querySelectorAll(".is-on").forEach((b) => b.classList.remove("is-on"));
    setReadout(null);
  }

  function peers(level: LevelId) {
    return t(`peers.${level}`);
  }

  /** Wire hover, focus and tap on one bar or class swatch. */
  function interactive(node: HTMLElement, i: number, range: { min: number; max: number }, text: string) {
    const on = () => {
      body.querySelectorAll(".is-on").forEach((b) => b.classList.remove("is-on"));
      node.classList.add("is-on");
      deps.highlight(range);
      setReadout(text);
    };
    const off = () => {
      if (pinned !== null) return;
      clearHighlight();
    };
    node.addEventListener("pointerenter", (e) => {
      if (e.pointerType === "mouse") on();
    });
    node.addEventListener("pointerleave", (e) => {
      if (e.pointerType === "mouse") off();
    });
    node.addEventListener("focus", on);
    node.addEventListener("blur", off);
    node.addEventListener("click", () => {
      if (pinned === i) return clearHighlight();
      pinned = i;
      on();
    });
  }

  function buildHistogram(layer: Layer, level: LevelId, s: LevelStats) {
    const { bins, counts } = s;
    const scale = scaleFor(layer, level, deps.stats);
    const max = Math.max(1, ...counts);
    const bars = h("div", { class: "lg-bars", role: "group", "aria-label": t("legend.histogram", { peers: peers(level) }) });
    counts.forEach((c, i) => {
      const mid = (bins[i] + bins[i + 1]) / 2;
      const text = t("legend.bar", {
        count: formatNumber(c),
        peers: peers(level),
        lo: formatTick(layer, bins[i]),
        hi: formatTick(layer, bins[i + 1]),
      });
      const bar = h(
        "button",
        { type: "button", class: "lg-bar", "aria-label": text },
        h("span", { class: "lg-fill" }),
      );
      const fill = bar.firstChild as HTMLElement;
      // square root keeps small bins visible next to a dominant one
      fill.style.height = c > 0 ? `${Math.max(6, Math.sqrt(c / max) * 100)}%` : "2px";
      fill.style.background = colourFor(scale, mid);
      if (c === 0) fill.classList.add("is-empty");
      interactive(bar, i, barRange(bins, i), text);
      bars.append(bar);
    });
    const marks = h("div", { class: "lg-marks" });
    const axis = h(
      "div",
      { class: "lg-axis" },
      h("span", {}, formatTick(layer, bins[0])),
      h("span", {}, formatTick(layer, bins[bins.length - 1])),
    );
    body.replaceChildren(h("div", { class: "lg-plot" }, bars, marks), axis);
  }

  function buildClasses(layer: Layer, level: LevelId) {
    const scale = scaleFor(layer, level, deps.stats);
    const breaks = layer.breaks ?? [];
    const labels = layer.class_labels ?? [];
    const list = h("div", { class: "lg-classes", role: "group", "aria-label": label(layer.labels) });
    // best class on top reads like a ranking
    for (let i = labels.length - 1; i >= 0; i--) {
      const lo = i === 0 ? null : breaks[i - 1];
      const hi = i >= breaks.length ? null : breaks[i];
      const v = lo ?? (hi as number) - 1;
      const name = label(labels[i]);
      const text = lo === null ? name : t("legend.class", { label: name, lo: formatTick(layer, lo) });
      const row = h(
        "button",
        { type: "button", class: "lg-class", "data-class": String(i), "aria-label": text },
        h("i", { class: "lg-swatch", "aria-hidden": "true" }),
        h("span", { class: "lg-class-name" }, name),
      );
      (row.firstChild as HTMLElement).style.background = colourFor(scale, v);
      interactive(row, i, { min: lo ?? -1e12, max: hi ?? 1e12 }, text);
      list.append(row);
    }
    body.replaceChildren(list);
  }

  function marksFor(st: LegendState, s: LevelStats) {
    const marks = body.querySelector(".lg-marks");
    if (!marks) return;
    marks.replaceChildren();
    const { layer } = st;
    const plot = body.querySelector(".lg-plot");
    const nl = nationalTick(layer, s);
    const pNl = nl !== null ? tickPosition(s.bins, nl) : null;
    const pHere = st.selected !== null ? tickPosition(s.bins, st.selected) : null;
    // labels that would collide go on two rows
    plot?.classList.toggle("two-rows", pNl !== null && pHere !== null && Math.abs(pNl - pHere) < 0.34);
    if (nl !== null) {
      const p = tickPosition(s.bins, nl);
      const m = h(
        "span",
        { class: "lg-mark lg-mark-nl" },
        h("span", { class: "lg-mark-label" }, t("legend.nl", { value: formatTick(layer, nl) })),
      );
      m.style.left = `${(p * 100).toFixed(2)}%`;
      if (p > 0.6) m.classList.add("flip");
      marks.append(m);
    }
    if (st.selected !== null) {
      const p = tickPosition(s.bins, st.selected);
      const m = h(
        "span",
        { class: "lg-mark lg-mark-here" },
        h("span", { class: "lg-mark-label" }, t("legend.here")),
      );
      m.style.left = `${(p * 100).toFixed(2)}%`;
      if (p > 0.6) m.classList.add("flip");
      marks.append(m);
      const i = binIndex(s.bins, st.selected);
      body.querySelectorAll(".lg-bar").forEach((b, k) => b.classList.toggle("is-here", k === i));
    } else {
      body.querySelectorAll(".lg-bar.is-here").forEach((b) => b.classList.remove("is-here"));
    }
  }

  function update(st: LegendState) {
    const { layer, level } = st;
    const s = deps.stats[layer.id]?.[level];
    heading.textContent = t("legend.level", { level: peers(level) });
    const classes = layer.scale === "fixed" && (layer.class_labels?.length ?? 0) > 0 && (layer.breaks?.length ?? 0) > 0;
    const usable = s && s.bins?.length === s.counts?.length + 1 && s.counts.length > 0 && s.bins[s.bins.length - 1] > s.bins[0];
    const key = `${layer.id}|${level}|${st.lang}|${classes ? "c" : usable ? "h" : "f"}`;
    if (key !== builtKey) {
      builtKey = key;
      pinned = null;
      deps.highlight(null);
      if (classes) buildClasses(layer, level);
      else if (usable) buildHistogram(layer, level, s);
      else body.replaceChildren(h("p", { class: "lg-flat" }, t("legend.flat")));
      hint = classes ? t("legend.hint_classes") : usable ? t("legend.hint") : "";
      setReadout(null);

      // swatches: no data, and very few residents where it applies
      keys.replaceChildren(
        h("span", { class: "lg-key" }, h("i", { class: "hatch-swatch", "aria-hidden": "true" }), t("legend.nodata")),
      );
      if (sparseApplies(layer, level)) {
        const sw = h("i", { class: "sparse-swatch", "aria-hidden": "true" });
        sw.style.background = SPARSE_COLOUR;
        keys.append(h("span", { class: "lg-key", title: t("sparse.text") }, sw, t("sparse.title")));
      }
      const notes: string[] = [];
      if (sparseApplies(layer, level)) {
        notes.push(t("sparse.text"));
        if (typeof s?.sparse_count === "number" && s.sparse_count > 0) {
          notes.push(t("legend.sparse_count", { count: formatNumber(s.sparse_count) }));
        }
      }
      foot.textContent = notes.join(" ");
      foot.hidden = notes.length === 0;
    }
    if (classes) {
      const i = st.selected === null ? -1 : classIndex(layer, st.selected, st.tol ?? 0);
      body.querySelectorAll<HTMLElement>(".lg-class").forEach((r) => r.classList.toggle("is-here", Number(r.dataset.class) === i));
    } else if (usable) {
      marksFor(st, s);
    }
    el.dataset.year = yearFor(layer, level);
  }

  return {
    el,
    update,
    clear: clearHighlight,
  };
}
