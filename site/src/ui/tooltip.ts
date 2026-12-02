import { t } from "../i18n";
import { formatValue } from "../format";
import { sparseApplies } from "../layers";
import type { Props } from "../place";
import type { Layer, LayersFile, LevelId } from "../types";
import { h } from "./dom";

/** Hover label on pointer devices: place name (or hex size) and the value. */
export function createTooltip(contract: LayersFile) {
  const title = h("span", { class: "tip-title" });
  const value = h("span", { class: "tip-value" });
  const el = h("div", { class: "tip", role: "tooltip", hidden: true }, title, value);

  function show(hit: { level: LevelId; props: Props; point: { x: number; y: number } } | null, layer: Layer) {
    if (!hit) {
      el.hidden = true;
      return;
    }
    const def = contract.levels[hit.level];
    const name = hit.props.name;
    title.textContent =
      def.kind === "hex"
        ? t("tip.hex", { km: String(def.area_km2 ?? "") })
        : `${String(name ?? hit.props.id)}`;
    const v = hit.props[layer.field];
    const sparse = typeof v !== "number" && hit.props.sparse === true && sparseApplies(layer, hit.level);
    value.textContent = typeof v === "number" ? formatValue(layer, v) : t(sparse ? "sparse.title" : "legend.nodata");
    value.classList.toggle("is-nodata", typeof v !== "number");
    el.hidden = false;
    el.style.transform = `translate(${Math.round(hit.point.x + 14)}px, ${Math.round(hit.point.y + 14)}px)`;
  }
  return { el, show };
}
