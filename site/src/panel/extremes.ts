import { formatValue } from "../format";
import { t } from "../i18n";
import type { Extreme, Layer, LevelStats } from "../types";
import { h } from "../ui/dom";

/**
 * Highest and lowest three gemeenten (10,000+ residents) for the current
 * layer, from stats.json. Each row selects that gemeente. The export leaves
 * `bottom` empty when more than three places tie at the minimum (any three
 * would be arbitrary), and the Lowest column is then omitted.
 */
export function createExtremes(onPick: (e: Extreme) => void) {
  const el = h("section", { class: "extremes" });

  function list(title: string, rows: Extreme[], layer: Layer, cls: string) {
    const ol = h("ol", { class: `ex-list ${cls}` });
    for (const r of rows) {
      const b = h(
        "button",
        { type: "button", class: "ex-row" },
        h("span", { class: "ex-name" }, r.name),
        h("span", { class: "ex-value" }, formatValue(layer, r.value)),
      );
      b.addEventListener("click", () => onPick(r));
      ol.append(h("li", {}, b));
    }
    return h("div", { class: "ex-col" }, h("h3", { class: "ex-h" }, title), ol);
  }

  function update(layer: Layer, gm: LevelStats | undefined) {
    const top = gm?.top ?? [];
    const bottom = gm?.bottom ?? [];
    if (!top.length && !bottom.length) {
      el.replaceChildren();
      return;
    }
    el.replaceChildren(
      h("h2", { class: "ex-title" }, t("extremes.title")),
      h("p", { class: "ex-sub" }, t("extremes.sub")),
      h(
        "div",
        { class: "ex-cols" },
        ...(top.length ? [list(t("extremes.top"), top, layer, "is-top")] : []),
        ...(bottom.length ? [list(t("extremes.bottom"), bottom, layer, "is-bottom")] : []),
      ),
    );
  }
  return { el, update };
}
