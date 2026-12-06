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
type Row = {
  entry: SearchEntry;
  keys: Key[];
  order: number;
  norm: string;
  /** Words of the name, its aliases and its gemeente. */
  words: string[];
  /** Words of the name and its aliases only. */
  own: string[];
  centre: boolean;
  /** Listed in `CENTRE_AREAS`: the centre of a city whose centre wijk has no centre word. */
  listed: boolean;
};

/** Words that all mean "the town centre" in wijk and buurt names; they count as one word. */
const CENTRE = ["centrum", "binnenstad", "stadskern", "centre", "center"];
const isCentreWord = (w: string) => CENTRE.some((c) => w.startsWith(c));
const CENTRE_LEVELS = new Set(["wk", "bu"]);
/**
 * Wijken that count as the centre of a large gemeente whose CBS centre wijk
 * carries no centre word. Amsterdam: Burgwallen-Nieuwe Zijde and
 * Burgwallen-Oude Zijde (its only "Binnenstad" and "Centrum" wijken and
 * buurten are in Weesp, Emmen or elsewhere). They rank first for a centre word.
 */
const CENTRE_AREAS = new Set(["WK0363AD", "WK0363AE"]);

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
 * A multi-word query that leaves room below `limit` then adds entries where
 * every query word prefix-matches a word of the name, an alias or the gemeente,
 * with centrum/binnenstad/stadskern/centre/center as one word for wijken and buurten.
 */
export function searchIndex(entries: SearchEntry[]) {
  const rows: Row[] = entries.map((entry) => ({
    entry,
    keys: [...keysFor(entry.name, null), ...(Array.isArray(entry.alt) ? entry.alt : []).flatMap((a) => keysFor(a, a))],
    order: LEVEL_ORDER[entry.level] ?? 4,
    norm: normalise(entry.name),
    words: [],
    own: [],
    centre: false,
    listed: CENTRE_AREAS.has(entry.id),
  }));
  // Words of each gemeente: its name (also without "'s-") and its aliases, so
  // "Den Haag centrum" reaches wijken whose gm_name is "'s-Gravenhage".
  const gmWords = new Map<string, string[]>();
  /** Gemeente name -> its whole name keys ("amsterdam", "den haag", "hertogenbosch"). */
  const gmKeys = new Map<string, string[]>();
  for (const row of rows) {
    if (row.entry.level !== "gm") continue;
    gmWords.set(row.entry.name, row.keys.flatMap((k) => k.key.split(" ")));
    gmKeys.set(row.entry.name, row.keys.map((k) => k.key));
  }
  for (const row of rows) {
    const words = new Set<string>();
    for (const k of row.keys) for (const w of k.key.split(" ")) words.add(w);
    row.own = [...words];
    const gm = row.entry.gm_name;
    if (gm) for (const w of gmWords.get(gm) ?? keysFor(gm, null).flatMap((k) => k.key.split(" "))) words.add(w);
    row.words = [...words];
    row.centre = CENTRE_LEVELS.has(row.entry.level) && (row.listed || row.words.some(isCentreWord));
  }

  /**
   * Every query word prefix-matches a word of the name, an alias or the gemeente,
   * and at least one matches the place itself (not only its gemeente: "Den Haag"
   * should not list every wijk of 's-Gravenhage).
   */
  function wordsMatch(row: Row, qwords: { w: string; centre: boolean }[]): boolean {
    return (
      qwords.every(({ w, centre }) => (centre && row.centre) || row.words.some((rw) => rw.startsWith(w))) &&
      qwords.some(({ w, centre }) => (centre && row.centre) || row.own.some((rw) => rw.startsWith(w)))
    );
  }

  /** Gemeenten named in full, as whole words, in a multi-word query ("amsterdam", "den haag"). */
  function namedGemeenten(nq: string): Set<string> {
    const named = new Set<string>();
    const padded = ` ${nq} `;
    for (const [name, keys] of gmKeys) if (keys.some((k) => k !== nq && padded.includes(` ${k} `))) named.add(name);
    return named;
  }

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
    const qwords = nq.split(" ");
    // A multi-word query naming a gemeente ("Amsterdam centrum"), where no place's
    // name starts with the whole query: that gemeente's places come first, so
    // "Nieuw-Amsterdam-Centrum" (Emmen) waits below Amsterdam's centre. A query
    // that is itself a place name ("Nieuw Amsterdam") keeps the usual order.
    const named = qwords.length > 1 && !hits.some((h) => h.tier <= 3) ? namedGemeenten(nq) : new Set<string>();
    let out = named.size ? hits : hits.slice(0, limit);
    // Multi-word fallback ("Lelylaan Amsterdam", "Utrecht centrum"), only when the
    // whole query left room or names a gemeente: tier 5, after every whole-query hit.
    if (qwords.length > 1 && (named.size > 0 || out.length < limit)) {
      const seen = new Set(hits.map((h) => h.row));
      // the synonym needs 3 letters: "utrecht c" should not mean "utrecht centrum"
      const qw = qwords.map((w) => ({ w, centre: w.length >= 3 && CENTRE.some((c) => c.startsWith(w)) }));
      const centreQuery = qw.some((w) => w.centre);
      const more = rows.filter((row) => !seen.has(row) && wordsMatch(row, qw));
      more.sort(
        (a, b) =>
          (centreQuery ? +b.listed - +a.listed : 0) ||
          a.order - b.order ||
          a.norm.length - b.norm.length ||
          a.norm.localeCompare(b.norm),
      );
      out = [...out, ...more.map((row) => ({ row, tier: 5, matched: null }))];
    }
    if (named.size) {
      const inNamed = (r: Row) => named.has(r.entry.gm_name ?? "") || (r.entry.level === "gm" && named.has(r.entry.name));
      // stable: within each group whole-query hits stay above word matches
      out.sort((a, b) => +inNamed(b.row) - +inNamed(a.row));
    }
    return out.slice(0, limit).map((h) => ({ entry: h.row.entry, matched: h.matched }));
  }

  return { query, size: rows.length };
}
