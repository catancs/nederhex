import { getLang, km2, label, t } from "../i18n";
import { scaleFor } from "../layers";
import { formatTick } from "../format";
import type { Layer, LayersFile, LevelId, Stats } from "../types";
import { h } from "./dom";

/**
 * Compact colour key: the scale for the level on screen, its end values and a
 * hatched no-data swatch. Task 11's histogram legend can sit next to it or
 * replace it.
 */
export function createRamp(contract: LayersFile, stats: Stats) {
  const bar = h("div", { class: "ramp-bar" });
  const lo = h("span", { class: "ramp-lo" });
  const hi = h("span", { class: "ramp-hi" });
  const level = h("p", { class: "ramp-level" });
  const nodata = h("span", { class: "ramp-nodata" }, h("i", { class: "hatch-swatch", "aria-hidden": "true" }), h("span"));
  const el = h(
    "div",
    { class: "ramp" },
    level,
    bar,
    h("div", { class: "ramp-ticks" }, lo, hi),
    nodata,
  );

  function update(layer: Layer, lvl: LevelId) {
    const scale = scaleFor(layer, lvl, stats);
    level.textContent = t("legend.level", { level: km2(label(contract.levels[lvl].labels)).toLowerCase() });
    (nodata.lastChild as HTMLElement).textContent = t("legend.nodata");
    if (scale.kind === "flat") {
      bar.style.background = scale.color;
      lo.textContent = hi.textContent = "";
      return;
    }
    const st = scale.stops;
    const min = st[0].value;
    const max = st[st.length - 1].value;
    if (scale.kind === "ramp") {
      bar.style.background = `linear-gradient(to right, ${st.map((s) => s.color).join(", ")})`;
      lo.textContent = formatTick(layer, min);
      hi.textContent = formatTick(layer, max);
    } else {
      // equal-width class blocks; edge labels are the outer breaks
      const colours = [scale.base, ...st.map((s) => s.color)];
      const w = 100 / colours.length;
      bar.style.background = `linear-gradient(to right, ${colours
        .map((c, i) => `${c} ${(i * w).toFixed(2)}% ${((i + 1) * w).toFixed(2)}%`)
        .join(", ")})`;
      const cl = layer.class_labels;
      const lang = getLang();
      lo.textContent = cl?.length ? cl[0][lang] : `< ${formatTick(layer, min)}`;
      hi.textContent = cl?.length ? cl[cl.length - 1][lang] : `${formatTick(layer, max)}+`;
    }
  }
  return { el, update };
}
