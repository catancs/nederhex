import { REPO_URL } from "../config";
import { formatNumber, getLang, t } from "../i18n";
import type { Lang } from "../types";
import { h } from "../ui/dom";

/** manifest.json row (one per downloaded source file). */
export interface ManifestEntry {
  source_id: string;
  title: string;
  url: string;
  retrieved: string;
  sha256: string;
  size: number;
  licence: string;
  year: string | number;
}

export const ABOUT_HASH = "#about";
export const isAboutHash = (hash: string) => hash === ABOUT_HASH;

const HEXPANA = "https://hexpana.onrender.com/en";
const USACIV = "https://karpathy.ai/usaciv/";

/** One row per source: several files of the same source collapse into one. */
export function sourceRows(entries: ManifestEntry[]): ManifestEntry[] {
  const seen = new Map<string, ManifestEntry>();
  for (const e of entries) {
    const prev = seen.get(e.source_id);
    if (!prev) seen.set(e.source_id, { ...e });
    else {
      prev.size += e.size;
      if (e.retrieved > prev.retrieved) prev.retrieved = e.retrieved;
    }
  }
  return [...seen.values()];
}

/** Fill `{name}` slots in a translated string with nodes (links). */
function rich(template: string, nodes: Record<string, Node>): Node[] {
  return template.split(/(\{\w+\})/g).map((part) => {
    const m = /^\{(\w+)\}$/.exec(part);
    return m && nodes[m[1]] ? nodes[m[1]] : document.createTextNode(part);
  });
}

const ext = (href: string, text: string) => h("a", { href, target: "_blank", rel: "noopener" }, text);

/**
 * About page (route `#about`): a full-screen dialog over the map with the
 * method, caveats per layer, the source manifest, attribution and credits.
 * Opening pushes `#about` so Back closes it; the map state is kept.
 */
export function createAbout(opts: {
  dataUrl: (file: string) => string;
  mapHash: () => string;
  setLang: (lang: Lang) => void;
}) {
  const closeBtn = h("button", { type: "button", class: "about-close" });
  const langBtns = (["nl", "en"] as const).map((l) => {
    const b = h("button", { type: "button", class: "lang-btn", lang: l }, l.toUpperCase());
    b.addEventListener("click", () => opts.setLang(l));
    return b;
  });
  const langs = h("div", { class: "lang" }, ...langBtns);
  const content = h("div", { class: "about-content" });
  const el = h(
    "div",
    { class: "about", role: "dialog", "aria-modal": "true", "aria-labelledby": "about-title", hidden: true },
    h("div", { class: "about-sheet" }, h("div", { class: "about-bar" }, closeBtn, langs), content),
  );
  let manifest: ManifestEntry[] | null | undefined;
  let pushed = false;
  let returnFocus: HTMLElement | null = null;

  async function loadManifest() {
    if (manifest !== undefined) return;
    try {
      const res = await fetch(opts.dataUrl("manifest.json"));
      manifest = res.ok ? ((await res.json()) as ManifestEntry[]) : null;
    } catch {
      manifest = null;
    }
    if (!el.hidden) render();
  }

  function sources(): Node {
    if (manifest === undefined) return h("p", { class: "about-muted" }, "…");
    if (!manifest || !Array.isArray(manifest) || !manifest.length) return h("p", { class: "about-muted" }, t("about.sources_missing"));
    const lang = getLang();
    const date = new Intl.DateTimeFormat(lang === "nl" ? "nl-NL" : "en-GB", { day: "numeric", month: "long", year: "numeric" });
    const rows = sourceRows(manifest).map((e) => {
      const d = new Date(e.retrieved);
      const retrieved = Number.isNaN(d.getTime()) ? e.retrieved : date.format(d);
      const mb = e.size / 1e6;
      return h(
        "tr",
        {},
        h("th", { scope: "row" }, e.url ? ext(e.url, e.title) : e.title),
        h("td", { "data-label": t("about.src_year") }, String(e.year).replace(/^(\d{4})-(\d{4})$/, `$1 ${lang === "nl" ? "tot" : "to"} $2`)),
        h("td", { "data-label": t("about.src_licence") }, e.licence),
        h("td", { "data-label": t("about.src_retrieved") }, retrieved, mb >= 1 ? h("span", { class: "about-size" }, ` (${formatNumber(mb, 0)} MB)`) : null),
      );
    });
    return h(
      "table",
      { class: "about-sources" },
      h(
        "thead",
        {},
        h("tr", {}, ...["about.src_title", "about.src_year", "about.src_licence", "about.src_retrieved"].map((k) => h("th", { scope: "col" }, t(k)))),
      ),
      h("tbody", {}, ...rows),
    );
  }

  function render() {
    closeBtn.textContent = t("about.close");
    langs.setAttribute("aria-label", t("lang.label"));
    langBtns.forEach((b) => b.setAttribute("aria-pressed", String(b.lang === getLang())));
    const p = (k: string) => h("p", {}, t(k));
    const li = (k: string) => h("li", {}, t(k));
    const credits = h(
      "p",
      {},
      ...rich(t("about.credits_text"), { hexpana: ext(HEXPANA, "Hexpaña"), usaciv: ext(USACIV, "usaciv") }),
    );
    content.replaceChildren(
      h("h1", { id: "about-title", class: "about-title" }, t("about.title")),
      h("p", { class: "about-lede" }, t("about.intro")),
      h("h2", {}, t("about.method_h")),
      p("about.method_1"),
      p("about.method_2"),
      p("about.method_3"),
      p("about.method_4"),
      h("h2", {}, t("about.caveats_h")),
      h(
        "ul",
        { class: "about-caveats" },
        li("about.cav_income"),
        li("about.cav_mean"),
        li("about.cav_ineq"),
        li("about.cav_elev"),
        li("about.cav_lbm"),
        li("about.cav_pre1945"),
        li("about.cav_train"),
        li("about.cav_pop"),
        li("about.cav_sparse"),
      ),
      h("h2", {}, t("about.sources_h")),
      sources(),
      h("h2", {}, t("about.attr_h")),
      p("about.attr_text"),
      h("h2", {}, t("about.credits_h")),
      credits,
    );
    if (REPO_URL) content.append(h("p", { class: "about-repo" }, ext(REPO_URL, t("about.repo"))));
  }

  function show() {
    if (!el.hidden) return render();
    returnFocus = document.activeElement as HTMLElement | null;
    render();
    el.hidden = false;
    document.documentElement.classList.add("about-open");
    el.scrollTop = 0;
    closeBtn.focus();
    void loadManifest();
  }

  function hide() {
    if (el.hidden) return;
    el.hidden = true;
    document.documentElement.classList.remove("about-open");
    returnFocus?.focus?.();
  }

  /** Open from inside the app: push `#about` so Back returns to the map. */
  function open() {
    if (isAboutHash(location.hash)) return show();
    pushed = true;
    location.hash = ABOUT_HASH; // fires hashchange -> show()
  }

  function close() {
    if (pushed) {
      pushed = false;
      history.back(); // fires hashchange -> hide()
    } else {
      history.replaceState(null, "", opts.mapHash());
      hide();
    }
  }

  closeBtn.addEventListener("click", close);
  el.addEventListener("keydown", (e) => {
    if (e.key === "Escape") close();
  });
  window.addEventListener("hashchange", () => {
    if (isAboutHash(location.hash)) show();
    else {
      pushed = false;
      hide();
    }
  });

  return {
    el,
    open,
    close,
    /** Re-render text after a language change. */
    relabel: () => {
      if (!el.hidden) render();
    },
    /** Open on boot when the page was loaded at `#about`. */
    syncWithHash: () => {
      if (isAboutHash(location.hash)) show();
    },
  };
}
