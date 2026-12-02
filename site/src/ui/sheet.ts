import { t } from "../i18n";

/**
 * Phone bottom sheet behaviour for the panel. The panel is one element; CSS
 * turns it into a left column on wide screens and a sheet on narrow ones.
 * The sheet has two snap points: collapsed (peek) and expanded.
 */
export function attachSheet(panel: HTMLElement, handle: HTMLButtonElement) {
  const narrow = window.matchMedia("(max-width: 760px)");
  let expanded = false;

  const set = (v: boolean) => {
    expanded = v;
    panel.dataset.sheet = v ? "expanded" : "collapsed";
    handle.setAttribute("aria-expanded", String(v));
    handle.setAttribute("aria-label", t(v ? "panel.close" : "panel.open"));
    panel.style.removeProperty("--drag");
  };
  set(false);

  handle.addEventListener("click", () => set(!expanded));

  // drag the handle: follow the finger, then snap by direction
  let startY = 0;
  let dy = 0;
  let dragging = false;
  handle.addEventListener("pointerdown", (e) => {
    if (!narrow.matches) return;
    dragging = true;
    startY = e.clientY;
    dy = 0;
    handle.setPointerCapture(e.pointerId);
    panel.classList.add("is-dragging");
  });
  handle.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    dy = e.clientY - startY;
    panel.style.setProperty("--drag", `${dy}px`);
  });
  const end = () => {
    if (!dragging) return;
    dragging = false;
    panel.classList.remove("is-dragging");
    if (Math.abs(dy) > 40) set(dy < 0);
    else panel.style.removeProperty("--drag");
  };
  handle.addEventListener("pointerup", end);
  handle.addEventListener("pointercancel", end);
  // a drag must not also count as a click
  handle.addEventListener(
    "click",
    (e) => {
      if (Math.abs(dy) > 40) {
        e.stopImmediatePropagation();
        dy = 0;
      }
    },
    true,
  );

  return {
    expand: () => set(true),
    collapse: () => set(false),
    relabel: () => set(expanded),
  };
}
