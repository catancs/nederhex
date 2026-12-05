import { t } from "../i18n";
import type { Lang } from "../types";
import { h, svg } from "./dom";

/**
 * Share button in the top bar: "Share link" (the system share sheet, else the
 * clipboard, else a selected read-only field) and "Copy citation". The pure
 * helpers below hold the logic; `mountShare` only wires the DOM. Nothing here
 * runs before the first map frame (main.ts imports it after `__nxReady`).
 */

export type ShareResult = "shared" | "copied" | "fallback";

/** The page URL to share: the same view, without the `perf=1` debug switch. */
export function shareUrl(href: string): string {
  const u = new URL(href);
  if (u.searchParams.get("perf") === "1") u.searchParams.delete("perf");
  return u.toString();
}

/** "Source: CBS" / "Bron: CBS, Kadaster" (attribution labels) to the plain source name. */
export function sourceName(attribution: string): string {
  return attribution.replace(/^\s*(source|bron)\s*:\s*/i, "").trim();
}

function longDate(date: Date, lang: Lang): string {
  return new Intl.DateTimeFormat(lang === "nl" ? "nl-NL" : "en-GB", { day: "numeric", month: "long", year: "numeric" }).format(date);
}

/** A one-line reference for reports and articles, in the given language. */
export function citation(input: {
  layerLabel: string;
  /** As in the layer contract: "2025", or a range such as "2020-2022". */
  year: string;
  sourceLabel: string;
  url: string;
  date: Date;
  lang: Lang;
}): string {
  let host = "nederhex.netlify.app";
  try {
    host = new URL(input.url).host || host;
  } catch {
    /* keep the default host */
  }
  return t(
    "share.citation",
    {
      host,
      layer: input.layerLabel,
      year: input.year,
      source: input.sourceLabel,
      date: longDate(input.date, input.lang),
      url: input.url,
    },
    input.lang,
  );
}

const isAbort = (e: unknown) => (e as { name?: string } | null)?.name === "AbortError";

/** Write text to the clipboard: "copied", or "fallback" when there is none or it refuses. */
export async function copyText(clipboard: Clipboard | undefined, text: string): Promise<"copied" | "fallback"> {
  if (!clipboard?.writeText) return "fallback";
  try {
    await clipboard.writeText(text);
    return "copied";
  } catch {
    return "fallback";
  }
}

/**
 * The system share sheet, offered only on touch-first devices. Desktop
 * browsers that also have `navigator.share` (Safari on macOS, Edge and Chrome
 * on Windows) copy the link instead, which is what a desktop visitor expects.
 */
export function nativeShare(nav: Navigator | undefined, coarsePointer: boolean): Navigator["share"] | undefined {
  return coarsePointer ? nav?.share?.bind(nav) : undefined;
}

/**
 * Share sheet first, clipboard second, a visible field last. A cancelled
 * share sheet counts as shared (the user chose not to), so it does not copy.
 * Pass `navigator.share` bound to `navigator`.
 */
export async function shareView(
  env: { share?: Navigator["share"]; clipboard?: Clipboard },
  data: { title: string; text: string; url: string },
): Promise<ShareResult> {
  if (env.share) {
    try {
      await env.share(data);
      return "shared";
    } catch (e) {
      if (isAbort(e)) return "shared";
    }
  }
  return copyText(env.clipboard, data.url);
}

/* DOM ---------------------------------------------------------------------- */

const ICON = `
<svg class="share-icon" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
  <path d="M10 12.5V3M6.5 6.5 10 3l3.5 3.5M6 9.5H5a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-6a1 1 0 0 0-1-1h-1"/>
</svg>`;

export interface ShareContext {
  lang: Lang;
  layerLabel: string;
  /** Reference year as text ("2025", "2020-2022"). */
  year: string;
  /** Attribution label of the layer's source ("Source: CBS"); the prefix is dropped. */
  sourceLabel: string;
  /** Name of the selected place, if any. */
  place: string | null;
  /** Full page URL for the current view (perf=1 is removed here). */
  href: string;
}

let menuUid = 0;

export function mountShare(
  slot: HTMLElement,
  deps: { context(): ShareContext; onLang(fn: () => void): void },
): { close(): void } {
  const menuId = `share-menu-${++menuUid}`;
  const text = h("span", { class: "share-text" });
  const button = h(
    "button",
    { type: "button", class: "share-btn", "aria-expanded": "false", "aria-controls": menuId },
    svg(ICON),
    text,
  );
  const wrap = h("div", { class: "share" }, button);
  slot.append(wrap);

  // a polite live region that exists before it speaks, so the change is announced
  const toast = h("p", { class: "share-toast", role: "status", "aria-live": "polite" });
  document.body.append(toast);
  let toastTimer = 0;
  function say(msg: string) {
    clearTimeout(toastTimer);
    toast.textContent = msg;
    toast.classList.add("is-on");
    toastTimer = window.setTimeout(() => {
      toast.classList.remove("is-on");
      toast.textContent = "";
    }, 2000);
  }

  // the menu is built on first open
  let menu: HTMLElement | null = null;
  let linkBtn: HTMLButtonElement | undefined;
  let citeBtn: HTMLButtonElement;
  let fallback: HTMLElement;
  let fallbackLabel: HTMLLabelElement;
  let field: HTMLTextAreaElement;

  function build(): HTMLElement {
    linkBtn = h("button", { type: "button", class: "share-item" });
    citeBtn = h("button", { type: "button", class: "share-item" });
    field = h("textarea", { class: "share-field", id: `${menuId}-field`, readonly: true, rows: "3", spellcheck: "false" });
    fallbackLabel = h("label", { class: "share-field-label", for: field.id });
    fallback = h("div", { class: "share-fallback", hidden: true }, fallbackLabel, field);
    const m = h("div", { class: "share-menu", id: menuId, hidden: true }, linkBtn, citeBtn, fallback);
    linkBtn.addEventListener("click", onShareLink);
    citeBtn.addEventListener("click", onCopyCitation);
    m.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        close();
        button.focus();
      }
    });
    wrap.append(m);
    relabelMenu();
    return m;
  }

  function relabelMenu() {
    if (!linkBtn) return;
    linkBtn.textContent = t("share.link");
    citeBtn.textContent = t("share.cite");
  }

  function showFallback(value: string, labelKey: "share.fallback_link" | "share.fallback_cite") {
    fallbackLabel.textContent = t(labelKey);
    field.value = value;
    field.rows = labelKey === "share.fallback_link" ? 2 : 5;
    fallback.hidden = false;
    field.focus();
    field.setSelectionRange(0, value.length);
    field.select();
  }

  /** Bumped per action, so a late result of an earlier tap does not close the menu. */
  let attempt = 0;

  /**
   * Show, fill and select the field inside the tap (where focus and selection
   * stick, also in in-app browsers), then try the share sheet or the
   * clipboard. On success the menu closes; otherwise the field simply stays,
   * also when the clipboard never answers.
   */
  function run(value: string, labelKey: "share.fallback_link" | "share.fallback_cite", act: () => Promise<ShareResult>, copiedKey: string) {
    const id = ++attempt;
    showFallback(value, labelKey);
    void act().then((r) => {
      if (id !== attempt || r === "fallback") return;
      if (r === "copied") say(t(copiedKey));
      closeToButton();
    });
  }

  function onShareLink() {
    const c = deps.context();
    const url = shareUrl(c.href);
    const msg = c.place ? t("share.text_place", { layer: c.layerLabel, place: c.place }) : c.layerLabel;
    const nav = typeof navigator !== "undefined" ? navigator : undefined;
    const coarse = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
    // called straight from the click: the share sheet needs the user's gesture
    run(
      url,
      "share.fallback_link",
      () => shareView({ share: nativeShare(nav, coarse), clipboard: nav?.clipboard }, { title: t("app.title"), text: msg, url }),
      "share.copied",
    );
  }

  function onCopyCitation() {
    const c = deps.context();
    const s = citation({
      layerLabel: c.layerLabel,
      year: c.year,
      sourceLabel: sourceName(c.sourceLabel),
      url: shareUrl(c.href),
      date: new Date(),
      lang: c.lang,
    });
    const nav = typeof navigator !== "undefined" ? navigator : undefined;
    run(s, "share.fallback_cite", () => copyText(nav?.clipboard, s), "share.cite_copied");
  }

  function onOutside(e: PointerEvent) {
    if (!wrap.contains(e.target as Node)) close();
  }
  function onKey(e: KeyboardEvent) {
    if (e.key === "Escape") close();
  }

  // keyboard focus leaving the menu (Tab past the last item) closes it; a null
  // relatedTarget (the window lost focus, e.g. to a share sheet) does not
  wrap.addEventListener("focusout", (e) => {
    const to = e.relatedTarget as Node | null;
    if (to && !wrap.contains(to)) close();
  });

  function open() {
    menu ??= build();
    fallback.hidden = true;
    menu.hidden = false;
    button.setAttribute("aria-expanded", "true");
    document.addEventListener("pointerdown", onOutside, true);
    document.addEventListener("keydown", onKey);
    linkBtn?.focus({ preventScroll: true });
  }

  function close() {
    attempt++;
    if (!menu || menu.hidden) return;
    menu.hidden = true;
    button.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", onOutside, true);
    document.removeEventListener("keydown", onKey);
  }

  /** Close after an action and keep keyboard focus on the share button (not on a hidden item). */
  function closeToButton() {
    close();
    button.focus({ preventScroll: true });
  }

  button.addEventListener("click", () => (menu && !menu.hidden ? close() : open()));

  function relabel() {
    text.textContent = t("share.button");
    button.setAttribute("aria-label", t("share.label"));
    relabelMenu();
  }
  relabel();
  deps.onLang(relabel);
  return { close };
}
