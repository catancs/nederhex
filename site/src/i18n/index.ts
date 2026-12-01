import nl from "./nl.json";
import en from "./en.json";
import type { Lang, Labels } from "../types";

export type Key = keyof typeof nl;
const dicts: Record<Lang, Record<string, string>> = { nl, en };

let current: Lang = "nl";

export function setLang(lang: Lang): void {
  current = lang;
  if (typeof document !== "undefined") document.documentElement.lang = lang;
}
export function getLang(): Lang {
  return current;
}

/** Translate a key, replacing `{name}` placeholders. Falls back to the key. */
export function t(key: Key | string, params: Record<string, string | number> = {}, lang: Lang = current): string {
  const s = dicts[lang][key] ?? dicts.nl[key] ?? key;
  return s.replace(/\{(\w+)\}/g, (m, p: string) => (p in params ? String(params[p]) : m));
}

/** Pick the current language from a `{nl, en}` label object. */
export function label(l: Labels, lang: Lang = current): string {
  return l[lang] || l.nl || l.en;
}

/** layers.json `unit` values are i18n keys (`km2` rendered as km²). */
export function unitLabel(unit: string, lang: Lang = current): string {
  const k = `unit.${unit}`;
  return k in dicts[lang] ? dicts[lang][k] : unit.replace(/km2/g, "km²");
}

export function groupLabel(group: string, lang: Lang = current): string {
  return t(`group.${group}`, {}, lang);
}

/** Render "km2" in contract strings (level labels) as km². */
export function km2(s: string): string {
  return s.replace(/km2/g, "km²");
}

const fmtCache = new Map<string, Intl.NumberFormat>();
export function formatNumber(v: number, digits = 0, lang: Lang = current): string {
  const k = `${lang}:${digits}`;
  let f = fmtCache.get(k);
  if (!f) {
    f = new Intl.NumberFormat(lang === "nl" ? "nl-NL" : "en-GB", {
      maximumFractionDigits: digits,
      minimumFractionDigits: 0,
    });
    fmtCache.set(k, f);
  }
  return f.format(v);
}
