import { t } from "../i18n";
import { effectiveMode, isForcedAreas, type Mode, type View } from "../state";
import type { Layer } from "../types";
import { h } from "./dom";

/** Hexes | Areas segmented switch, floating over the map. */
export function createModeToggle(onMode: (mode: Mode) => void) {
  const modes: Mode[] = ["hexes", "areas"];
  const buttons = modes.map((m) => {
    const b = h("button", { type: "button", class: "mode-btn", "data-mode": m });
    b.addEventListener("click", () => {
      if (b.getAttribute("aria-disabled") !== "true") onMode(m);
    });
    return b;
  });
  const thumb = h("span", { class: "mode-thumb", "aria-hidden": "true" });
  const group = h("div", { class: "mode", role: "group" }, thumb, ...buttons);
  // one-line reason shown under the switch while an area-only layer forces Areas
  const chip = h("p", { class: "mode-chip", role: "status", hidden: true });
  const el = h("div", { class: "mode-wrap" }, group, chip);

  function update(view: View, layer: Layer) {
    const eff = effectiveMode(view, layer);
    const forced = isForcedAreas(view, layer);
    group.setAttribute("aria-label", t("mode.label"));
    group.dataset.active = eff;
    for (const b of buttons) {
      const m = b.dataset.mode as Mode;
      b.textContent = t(`mode.${m}`);
      b.setAttribute("aria-pressed", String(m === eff));
      const off = forced && m === "hexes";
      if (off) {
        b.setAttribute("aria-disabled", "true");
        b.title = t("mode.forced_short");
      } else {
        b.removeAttribute("aria-disabled");
        b.removeAttribute("title");
      }
    }
    chip.hidden = !forced;
    chip.textContent = forced ? t("mode.forced_short") : "";
  }
  return { el, update };
}
