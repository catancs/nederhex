import { t } from "../i18n";
import { h } from "./dom";

/**
 * First-visit hint: one quiet chip that says how to start, shown once per
 * browser. Only the key `nx-hint-seen` is stored; when storage is blocked the
 * hint stays hidden rather than returning on every visit.
 */

export const HINT_KEY = "nx-hint-seen";
/** How long the hint stays when nothing happens. */
export const HINT_MS = 8000;
/** Delay between inserting the empty live region and filling it, so the text is announced. */
const HINT_ANNOUNCE_MS = 100;

export function shouldShowHint(storage: Storage | null): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(HINT_KEY) !== "1";
  } catch {
    return false;
  }
}

export function markHintSeen(storage: Storage | null): void {
  try {
    storage?.setItem(HINT_KEY, "1");
  } catch {
    /* storage full or blocked: nothing to remember */
  }
}

/** `window.localStorage`, or null where reading it throws (blocked cookies, some in-app browsers). */
export function localStore(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

/**
 * Mount the chip in `parent` and call `dismissOn(remove)` so the caller can
 * remove it on its own events (search focus, map click, zoom, layer change).
 * The close button and an 8 s timer also remove it. Removing marks it seen.
 * `place(el)` runs right after insertion, for a caller that positions the chip.
 */
export function mountHint(
  parent: HTMLElement,
  storage: Storage | null,
  dismissOn: (dismiss: () => void) => () => void,
  place?: (el: HTMLElement) => void,
): { relabel(): boolean } | null {
  if (!shouldShowHint(storage)) return null;
  const close = h(
    "button",
    { type: "button", class: "hint-close" },
    h("span", { "aria-hidden": "true" }, "×"),
  );
  // a live region: inserted empty, filled a moment later, so screen readers announce the tip
  const text = h("span", { class: "hint-text", role: "status" });
  const el = h("div", { class: "hint is-entering" }, text, close);
  /** Set the text in the current language; false once the hint is gone. */
  function relabel(): boolean {
    if (done) return false;
    if (filled) text.textContent = t("hint.text");
    close.setAttribute("aria-label", t("hint.close"));
    return true;
  }
  let done = false;
  let filled = false;
  relabel();
  parent.append(el);
  place?.(el);
  setTimeout(() => {
    if (done) return;
    filled = true;
    relabel();
    el.classList.remove("is-entering");
  }, HINT_ANNOUNCE_MS);
  let unlisten: () => void = () => undefined;
  const timer = setTimeout(() => dismiss(), HINT_MS);
  function dismiss() {
    if (done) return;
    done = true;
    clearTimeout(timer);
    unlisten();
    markHintSeen(storage);
    el.classList.add("is-leaving");
    // a short fade; removed at once when motion is reduced (no transition fires)
    const remove = () => el.remove();
    el.addEventListener("transitionend", remove, { once: true });
    setTimeout(remove, 400);
  }
  close.addEventListener("click", dismiss);
  unlisten = dismissOn(dismiss);
  if (done) unlisten();
  return { relabel };
}
