import { groupLabel, label, t } from "../i18n";
import { isForcedAreas, type View } from "../state";
import { yearFor } from "../layers";
import type { Layer, LayersFile, LevelId } from "../types";
import { h } from "./dom";

/**
 * Layer picker: a native <select> (best on phones, fully accessible) laid
 * transparently over a custom face that shows the layer name, source and year.
 * Below it, the note shown when an area-only layer forces the Areas view.
 */
export function createLayerPicker(contract: LayersFile, onLayer: (id: string) => void) {
  const select = h("select", { class: "picker-select", id: "layer-select" });
  select.addEventListener("change", () => onLayer(select.value));
  const name = h("span", { class: "picker-name" });
  const meta = h("span", { class: "picker-meta" });
  const caption = h("label", { class: "picker-label", for: "layer-select" });
  const face = h(
    "div",
    { class: "picker-face", "aria-hidden": "true" },
    h("span", { class: "picker-text" }, name, meta),
    h("span", { class: "picker-chevron" }),
  );
  const note = h("p", { class: "picker-note", role: "status", hidden: true });
  const el = h("section", { class: "picker" }, caption, h("div", { class: "picker-control" }, face, select), note);

  let builtFor = "";
  function build() {
    select.replaceChildren();
    const groups = new Map<string, Layer[]>();
    for (const l of contract.layers) groups.set(l.group, [...(groups.get(l.group) ?? []), l]);
    for (const [g, list] of groups) {
      const og = h("optgroup", { label: groupLabel(g) });
      for (const l of list) og.append(h("option", { value: l.id }, label(l.labels)));
      select.append(og);
    }
  }

  function update(view: View, layer: Layer, level: LevelId) {
    if (builtFor !== view.lang) {
      build();
      builtFor = view.lang;
    }
    select.value = layer.id;
    caption.textContent = t("layer.label");
    name.textContent = label(layer.labels);
    meta.textContent = t("layer.meta", {
      source: label(contract.attribution[layer.source] ?? { nl: layer.source, en: layer.source }),
      year: yearFor(layer, level),
    });
    const forced = isForcedAreas(view, layer);
    note.hidden = !forced;
    note.textContent = forced ? t("mode.forced", { layer: label(layer.labels) }) : "";
  }
  return { el, update };
}
