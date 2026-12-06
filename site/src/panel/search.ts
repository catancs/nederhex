import { t } from "../i18n";
import { normalise, searchIndex, type SearchEntry, type SearchHit } from "../search-normalise";
import { h } from "../ui/dom";
import { enter, failed, initialLoad, loaded, typed, waitingLine, type LoadState } from "./searchLoad";

let uid = 0;

/**
 * Place search: an ARIA combobox over the static index. Arrow keys move,
 * Enter picks, Escape closes then clears. Works offline once search.json is in.
 */
export function createSearch(opts: { onPick(entry: SearchEntry): void; onFocus?(): void; onNeedIndex?(): void }) {
  const n = ++uid;
  const listId = `search-list-${n}`;
  const input = h("input", {
    type: "search",
    class: "search-input",
    id: `search-input-${n}`,
    role: "combobox",
    autocomplete: "off",
    autocapitalize: "off",
    spellcheck: "false",
    enterkeyhint: "search",
    "aria-autocomplete": "list",
    "aria-expanded": "false",
    "aria-controls": listId,
  });
  const caption = h("label", { class: "visually-hidden", for: input.id });
  const icon = h("span", { class: "search-icon", "aria-hidden": "true" });
  const clear = h("button", { type: "button", class: "search-clear", hidden: true }, h("span", { "aria-hidden": "true" }, "×"));
  const list = h("ul", { class: "search-list", id: listId, role: "listbox", hidden: true });
  const status = h("p", { class: "visually-hidden", role: "status" });
  const el = h("div", { class: "search", role: "search" }, caption, h("div", { class: "search-box" }, icon, input, clear), list, status);

  let index: ReturnType<typeof searchIndex> | null = null;
  let hits: SearchHit[] = [];
  let active = -1;
  /** Enter pressed before the index arrived (picked once it does), and whether loading it failed. */
  let load: LoadState = initialLoad;

  function close() {
    list.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
    active = -1;
  }

  function levelText(e: SearchEntry) {
    const lvl = t(`level.one.${e.level}`);
    return e.level === "gm" || !e.gm_name ? lvl : t("search.in", { level: lvl, gm: e.gm_name });
  }

  function setActive(i: number) {
    active = i;
    list.querySelectorAll<HTMLElement>("[role=option]").forEach((o, k) => o.setAttribute("aria-selected", String(k === i)));
    const opt = i >= 0 ? (list.children[i] as HTMLElement | undefined) : undefined;
    if (opt?.id) {
      input.setAttribute("aria-activedescendant", opt.id);
      opt.scrollIntoView({ block: "nearest" });
    } else input.removeAttribute("aria-activedescendant");
  }

  function run() {
    const q = input.value;
    clear.hidden = q.length === 0;
    const waiting = index ? null : waitingLine(load, q);
    if (waiting) return showWaiting(waiting === "loading" ? t("search.loading") : t("search.failed"));
    if (!index || !q.trim()) {
      hits = [];
      status.textContent = "";
      return close();
    }
    hits = index.query(q, 8);
    list.replaceChildren();
    if (!hits.length) {
      list.append(h("li", { class: "search-empty", role: "presentation" }, t("search.none")));
    }
    const nq = normalise(q);
    hits.forEach((hit, i) => {
      const e = hit.entry;
      // "Bergen (NH.)" matched by its alias "Bergen" needs no "(Bergen)"
      const showAlias = hit.matched && !normalise(e.name).startsWith(nq);
      const li = h(
        "li",
        { id: `${listId}-${i}`, role: "option", class: "search-option", "aria-selected": "false" },
        h(
          "span",
          { class: "search-name" },
          e.name,
          showAlias ? h("span", { class: "search-alias" }, ` (${hit.matched})`) : null,
        ),
        h("span", { class: "search-level" }, levelText(e)),
      );
      // mousedown, not click: keep focus handling simple and beat the blur
      li.addEventListener("mousedown", (ev) => {
        ev.preventDefault();
        pick(i);
      });
      list.append(li);
    });
    status.textContent = hits.length ? t("search.count", { n: hits.length }) : t("search.none");
    list.hidden = false;
    input.setAttribute("aria-expanded", "true");
    setActive(hits.length ? 0 : -1);
  }

  /** No index yet: a quiet "Loading places..." (Enter pressed) or "Places could not load" line where the results will be. */
  function showWaiting(text: string) {
    hits = [];
    list.replaceChildren(h("li", { class: "search-empty", role: "presentation" }, text));
    status.textContent = text;
    list.hidden = false;
    input.setAttribute("aria-expanded", "true");
    input.removeAttribute("aria-activedescendant");
    active = -1;
  }

  function pick(i: number) {
    const hit = hits[i];
    if (!hit) return;
    input.value = hit.entry.name;
    clear.hidden = false;
    close();
    input.blur();
    opts.onPick(hit.entry);
  }

  input.addEventListener("input", () => {
    load = typed(load);
    run();
  });
  input.addEventListener("focus", () => {
    opts.onFocus?.();
    if (input.value.trim()) run();
  });
  input.addEventListener("blur", () => setTimeout(close, 120));
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" && hits.length) {
      e.preventDefault();
      if (list.hidden) run();
      else setActive((active + 1) % hits.length);
    } else if (e.key === "ArrowUp" && hits.length) {
      e.preventDefault();
      setActive((active - 1 + hits.length) % hits.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (!index && input.value.trim()) {
        const r = enter(load, input.value);
        load = r.state;
        run();
        if (r.retry) opts.onNeedIndex?.();
      } else if (!list.hidden && active >= 0) pick(active);
    } else if (e.key === "Escape") {
      if (!list.hidden) close();
      else {
        input.value = "";
        clear.hidden = true;
      }
    }
  });
  clear.addEventListener("click", () => {
    input.value = "";
    clear.hidden = true;
    close();
    input.focus();
  });

  function relabel() {
    caption.textContent = t("search.label");
    input.placeholder = t("search.placeholder");
    clear.setAttribute("aria-label", t("search.clear"));
    if (!list.hidden) run();
  }
  relabel();

  return {
    el,
    input,
    relabel,
    setEntries(entries: SearchEntry[]) {
      index = searchIndex(entries);
      const r = loaded(load, input.value);
      load = r.state;
      if (r.pick) {
        // run() opens the list ("no results" when empty); a hit is picked straight away
        run();
        if (hits.length) pick(0);
      } else if (document.activeElement === input) run();
    },
    /** search.json could not be loaded: drop the pending Enter and say so (Enter or refocus retries). */
    loadFailed() {
      load = failed(load);
      if (document.activeElement === input || !list.hidden) run();
    },
    focus() {
      input.focus();
    },
  };
}
