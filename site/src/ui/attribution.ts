import { label, t } from "../i18n";
import { yearFor } from "../layers";
import type { Layer, LayersFile, LevelId } from "../types";
import { h } from "./dom";

/** Always-visible source line in the map corner: layer source and year, then basemap credit. */
export function createAttribution(contract: LayersFile) {
  const src = h("span", { class: "attr-src" });
  const osm = h("a", { href: "https://www.openstreetmap.org/copyright", target: "_blank", rel: "noopener" });
  const bounds = h("span", { class: "attr-bounds" });
  const el = h("div", { class: "attr" }, src, bounds, osm);
  function update(layer: Layer, level: LevelId) {
    const a = contract.attribution[layer.source];
    src.textContent = `${a ? label(a) : layer.source}, ${yearFor(layer, level)}`;
    bounds.textContent = t("attr.boundaries");
    osm.textContent = label(contract.attribution.osm ?? { nl: "OpenStreetMap", en: "OpenStreetMap" });
  }
  return { el, update };
}
