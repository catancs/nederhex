import { h } from "./dom";

/** Named mount points for the panel components (Task 11 fills most of them). */
export interface Slots {
  /** Place search, top of the panel. */
  search: HTMLElement;
  /** Place card for the selected place. Visible in the collapsed phone sheet. */
  card: HTMLElement;
  /** Layer picker (Task 10). */
  picker: HTMLElement;
  /** Colour key / histogram legend. Visible in the collapsed phone sheet. */
  legend: HTMLElement;
  /** Highest / lowest gemeenten. */
  extremes: HTMLElement;
  /** About link and footer. */
  about: HTMLElement;
}

export interface Shell {
  root: HTMLElement;
  panel: HTMLElement;
  handle: HTMLButtonElement;
  brand: HTMLElement;
  slots: Slots;
  mapContainer: HTMLElement;
  /** Overlay layer above the map for floating controls (mode toggle, tooltip). */
  overlay: HTMLElement;
}

/**
 * App layout: one panel element (left column on desktop, bottom sheet on
 * phones) and the map. Built once; components mount into the slots.
 */
export function createShell(root: HTMLElement): Shell {
  const slot = (name: string, tag: "div" | "section" | "footer" = "div") =>
    h(tag, { class: `slot slot-${name}`, "data-slot": name });
  const slots: Slots = {
    search: slot("search"),
    card: slot("card"),
    picker: slot("picker", "section"),
    legend: slot("legend"),
    extremes: slot("extremes", "section"),
    about: slot("about", "footer"),
  };
  const handle = h("button", { type: "button", class: "sheet-handle" }, h("span", { class: "sheet-grip" }));
  const brand = h("div", { class: "slot slot-brand" });
  const panel = h(
    "aside",
    { class: "panel", id: "panel" },
    handle,
    brand,
    h(
      "div",
      { class: "panel-body" },
      slots.search,
      slots.card,
      slots.picker,
      slots.legend,
      slots.extremes,
      slots.about,
    ),
  );
  const mapContainer = h("div", { class: "map", id: "map" });
  const overlay = h("div", { class: "map-overlay" });
  const main = h("main", { class: "stage" }, mapContainer, overlay);
  root.replaceChildren(panel, main);
  root.classList.add("app");
  return { root, panel, handle, brand, slots, mapContainer, overlay };
}
