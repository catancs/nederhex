import { t } from "../i18n";
import type { Lang } from "../types";
import type { View } from "../state";
import { h, svg } from "./dom";

/**
 * The mark: three nested flat-top hexagons, one per grid level (81, 9 and
 * 1 km2), drawn at the real linear ratio 9 : 3 : 1.
 */
const MARK = `
<svg class="mark" viewBox="-10 -10 20 20" aria-hidden="true" focusable="false">
  <polygon class="mark-81" points="9,0 4.5,7.79 -4.5,7.79 -9,0 -4.5,-7.79 4.5,-7.79"/>
  <polygon class="mark-9" points="3,0 1.5,2.6 -1.5,2.6 -3,0 -1.5,-2.6 1.5,-2.6"/>
  <polygon class="mark-1" points="1,0 .5,.87 -.5,.87 -1,0 -.5,-.87 .5,-.87"/>
</svg>`;

export function createBrand(onLang: (lang: Lang) => void) {
  const title = h("h1", { class: "brand-title" }, t("app.title"));
  const tagline = h("p", { class: "brand-tagline" });
  const buttons = (["nl", "en"] as const).map((lang) => {
    const b = h("button", { type: "button", class: "lang-btn", lang, "data-lang": lang }, lang.toUpperCase());
    b.addEventListener("click", () => onLang(lang));
    return b;
  });
  const group = h("div", { class: "lang", role: "group" }, ...buttons);
  // the share button mounts here once the map has drawn (main.ts)
  const shareSlot = h("div", { class: "share-slot" });
  const tools = h("div", { class: "brand-tools" }, shareSlot, group);
  const el = h("header", { class: "brand" }, h("div", { class: "brand-name" }, svg(MARK), title), tools, tagline);

  function update(view: View) {
    tagline.textContent = t("app.tagline");
    group.setAttribute("aria-label", t("lang.label"));
    for (const b of buttons) b.setAttribute("aria-pressed", String(b.dataset.lang === view.lang));
  }
  return { el, shareSlot, update };
}
