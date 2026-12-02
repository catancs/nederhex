/** One row of search.json: a gemeente, wijk, buurt or woonplaats (`wp`). */
export type SearchEntry = {
  id: string;
  level: string;
  name: string;
  alt: string[];
  bbox: [number, number, number, number];
  /** Gemeente holding the place; null for gemeenten themselves and some woonplaatsen. */
  gm_name: string | null;
};

/** A search result; `matched` is the alias that matched when it was not the name. */
export type SearchHit = { entry: SearchEntry; matched: string | null };

/**
 * Search key for a place name: lowercase, no diacritics, the Dutch article
 * `'s-` / `'s ` glued to the word ("'s-Hertogenbosch" -> "shertogenbosch"),
 * punctuation and runs of spaces collapsed to single spaces.
 */
export function normalise(s: string): string {
  return s
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[‘’‛`´]/g, "'")
    .replace(/(^|[^a-z0-9])'s[-\s]+/g, "$1s")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    // "s-Hertogenbosch" typed without the apostrophe
    .replace(/(^| )s (?=[a-z])/g, "$1s");
}

const LEVEL_ORDER: Record<string, number> = { gm: 0, wk: 1, bu: 2, wp: 3 };

type Key = { key: string; alias: string | null };
type Row = { entry: SearchEntry; keys: Key[]; order: number; norm: string };

/** Keys for one name: the name itself, plus the form without a leading "'s-" ("hertogenbosch"). */
function keysFor(text: string, alias: string | null): Key[] {
  const key = normalise(text);
  if (!key) return [];
  const out: Key[] = [{ key, alias }];
  if (/^\s*['‘’]s[-\s]/i.test(text)) out.push({ key: key.slice(1), alias });
  return out;
}

/**
 * Static, offline place search. Prefix match on the normalised name and its
 * aliases (also on any word start), ranked by level (gemeente, wijk, buurt,
 * woonplaats), then exact match, name prefix, alias prefix, word prefix.
 */
export function searchIndex(entries: SearchEntry[]) {
  const rows: Row[] = entries.map((entry) => ({
    entry,
    keys: [...keysFor(entry.name, null), ...(Array.isArray(entry.alt) ? entry.alt : []).flatMap((a) => keysFor(a, a))],
    order: LEVEL_ORDER[entry.level] ?? 4,
    norm: normalise(entry.name),
  }));

  function query(q: string, limit = 8): SearchHit[] {
    const nq = normalise(q);
    if (!nq) return [];
    const hits: { row: Row; tier: number; matched: string | null }[] = [];
    for (const row of rows) {
      let best = 9;
      let matched: string | null = null;
      for (const k of row.keys) {
        let tier = 9;
        if (k.key === nq) tier = k.alias ? 1 : 0;
        else if (k.key.startsWith(nq)) tier = k.alias ? 3 : 2;
        else if (k.key.includes(" " + nq)) tier = 4;
        if (tier < best) {
          best = tier;
          matched = k.alias;
        }
      }
      if (best < 9) hits.push({ row, tier: best, matched });
    }
    hits.sort(
      (a, b) =>
        a.row.order - b.row.order ||
        a.tier - b.tier ||
        a.row.norm.length - b.row.norm.length ||
        a.row.norm.localeCompare(b.row.norm),
    );
    return hits.slice(0, limit).map((h) => ({ entry: h.row.entry, matched: h.matched }));
  }

  return { query, size: rows.length };
}
