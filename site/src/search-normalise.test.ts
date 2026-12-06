import { describe, expect, it } from "vitest";
import { normalise, searchIndex, type SearchEntry } from "./search-normalise";

const bbox: [number, number, number, number] = [5, 52, 5.1, 52.1];
const entries: SearchEntry[] = [
  { id: "BU03440101", level: "bu", name: "Utrecht Centrum", alt: [], bbox, gm_name: "Utrecht" },
  { id: "WK034401", level: "wk", name: "Utrecht-Oost", alt: [], bbox, gm_name: "Utrecht" },
  { id: "wp-3295", level: "wp", name: "Utrecht", alt: [], bbox, gm_name: "Utrecht" },
  { id: "GM0344", level: "gm", name: "Utrecht", alt: [], bbox, gm_name: "Utrecht" },
  { id: "GM0796", level: "gm", name: "'s-Hertogenbosch", alt: ["Den Bosch", "Bois-le-Duc"], bbox, gm_name: "'s-Hertogenbosch" },
  { id: "GM1900", level: "gm", name: "Súdwest-Fryslân", alt: ["Zuidwest-Friesland"], bbox, gm_name: "Súdwest-Fryslân" },
  { id: "GM0518", level: "gm", name: "'s-Gravenhage", alt: ["Den Haag", "The Hague"], bbox, gm_name: "'s-Gravenhage" },
  { id: "GM0363", level: "gm", name: "Amsterdam", alt: [], bbox, gm_name: "Amsterdam" },
];

describe("search", () => {
  it("test_search_normalisation", () => {
    expect(normalise("'s-Hertogenbosch")).toBe("shertogenbosch");
    expect(normalise("’s-Hertogenbosch")).toBe("shertogenbosch");
    expect(normalise("Súdwest-Fryslân")).toBe("sudwest fryslan");
    expect(normalise("  Den   Haag. ")).toBe("den haag");

    const idx = searchIndex(entries);
    const first = (q: string) => idx.query(q)[0]?.entry.id;
    expect(first("den bosch")).toBe("GM0796");
    expect(first("shertogenbosch")).toBe("GM0796");
    expect(first("hertogenbosch")).toBe("GM0796");
    expect(first("'s-Hertogenbosch")).toBe("GM0796");
    expect(first("s-hertogenbosch")).toBe("GM0796");
    expect(first("s hertogenbosch")).toBe("GM0796");
    expect(first("sudwest")).toBe("GM1900");
    expect(first("the hague")).toBe("GM0518");
    expect(idx.query("the hague")[0].matched).toBe("The Hague");

    const utrecht = idx.query("Utrecht").map((r) => r.entry.level);
    expect(utrecht).toEqual(["gm", "wk", "bu", "wp"]);
    expect(idx.query("")).toEqual([]);
    expect(idx.query("zzz")).toEqual([]);
    expect(idx.query("u", 2).length).toBe(2);
  });
});

const multi: SearchEntry[] = [
  { id: "GM0344", level: "gm", name: "Utrecht", alt: [], bbox, gm_name: null },
  { id: "WK034406", level: "wk", name: "Wijk 06 Binnenstad", alt: [], bbox, gm_name: "Utrecht" },
  { id: "BU03630801", level: "bu", name: "Calandlaan/Lelylaan", alt: [], bbox, gm_name: "Amsterdam" },
  { id: "WK030701", level: "wk", name: "Stadskern", alt: [], bbox, gm_name: "Amersfoort" },
  { id: "GM0307", level: "gm", name: "Amersfoort", alt: [], bbox, gm_name: null },
  { id: "WK059901", level: "wk", name: "Rotterdam Centrum", alt: [], bbox, gm_name: "Rotterdam" },
];

describe("multi-word search", () => {
  const idx = searchIndex(multi);
  const first = (q: string) => idx.query(q)[0]?.entry.name;

  it("matches place plus municipality in any order", () => {
    expect(first("Lelylaan Amsterdam")).toBe("Calandlaan/Lelylaan");
    expect(idx.query("Lelylaan Rotterdam")).toEqual([]);
  });

  it("treats centrum, binnenstad and stadskern as one word", () => {
    expect(first("Utrecht Centrum")).toBe("Wijk 06 Binnenstad");
    expect(first("centrum utrecht")).toBe("Wijk 06 Binnenstad");
    expect(first("Amersfoort centrum")).toBe("Stadskern");
    expect(first("Rotterdam Centrum")).toBe("Rotterdam Centrum");
  });

  it("leaves single words as they were", () => {
    expect(idx.query("Utrecht").map((h) => h.entry.id)).toEqual(["GM0344"]);
    expect(idx.query("binnenstad").map((h) => h.entry.name)).toContain("Wijk 06 Binnenstad");
  });

  it("ranks word matches after whole-query matches, without duplicates", () => {
    const ids = idx.query("rotterdam centrum").map((h) => h.entry.id);
    expect(ids).toEqual(["WK059901"]);
    const both = searchIndex([...multi, { id: "BU03440600", level: "bu", name: "Utrecht Centrum Noord", alt: [], bbox, gm_name: "Utrecht" }]);
    expect(both.query("utrecht centrum").map((h) => h.entry.id)).toEqual(["BU03440600", "WK034406"]);
  });
});

describe("multi-word search, fix round 1", () => {
  const idx = searchIndex([
    ...multi,
    { id: "GM0518", level: "gm", name: "'s-Gravenhage", alt: ["Den Haag", "The Hague"], bbox, gm_name: null },
    { id: "WK051828", level: "wk", name: "Wijk 28 Centrum", alt: [], bbox, gm_name: "'s-Gravenhage" },
    { id: "WK051829", level: "wk", name: "Wijk 29 Schildersbuurt", alt: [], bbox, gm_name: "'s-Gravenhage" },
    { id: "GM0796", level: "gm", name: "'s-Hertogenbosch", alt: ["Den Bosch", "Bois-le-Duc"], bbox, gm_name: null },
    { id: "WK079601", level: "wk", name: "Binnenstad", alt: [], bbox, gm_name: "'s-Hertogenbosch" },
    { id: "BU03440699", level: "bu", name: "Wijk C", alt: [], bbox, gm_name: "Utrecht" },
  ]);
  const first = (q: string) => idx.query(q)[0]?.entry.id;

  it("matches the municipality by its aliases and without 's-", () => {
    expect(first("Den Haag centrum")).toBe("WK051828");
    expect(first("Den Bosch centrum")).toBe("WK079601");
    expect(first("hertogenbosch centrum")).toBe("WK079601");
    expect(first("gravenhage centrum")).toBe("WK051828");
  });

  it("uses centre synonyms only from 3 letters", () => {
    expect(first("utrecht c")).toBe("BU03440699");
    expect(idx.query("utrecht c").map((h) => h.entry.id)).not.toContain("WK034406");
    expect(first("utrecht cen")).toBe("WK034406");
    expect(first("utrecht bin")).toBe("WK034406");
    expect(first("amersfoort sta")).toBe("WK030701");
  });
});

describe("multi-word search, a named municipality first", () => {
  const idx = searchIndex([
    ...multi,
    { id: "GM0363", level: "gm", name: "Amsterdam", alt: [], bbox, gm_name: null },
    { id: "WK0363AD", level: "wk", name: "Burgwallen-Nieuwe Zijde", alt: [], bbox, gm_name: "Amsterdam" },
    { id: "WK0363AE", level: "wk", name: "Burgwallen-Oude Zijde", alt: [], bbox, gm_name: "Amsterdam" },
    { id: "WK0363SD", level: "wk", name: "Weesp Binnenstad/Zuid", alt: [], bbox, gm_name: "Amsterdam" },
    { id: "WK0363AF", level: "wk", name: "Nieuwmarkt/Lastage", alt: [], bbox, gm_name: "Amsterdam" },
    { id: "BU0363MK04", level: "bu", name: "Centrumeiland", alt: [], bbox, gm_name: "Amsterdam" },
    { id: "GM0114", level: "gm", name: "Emmen", alt: [], bbox, gm_name: null },
    { id: "WK011406", level: "wk", name: "Wijk 06 Nieuw-Amsterdam", alt: [], bbox, gm_name: "Emmen" },
    { id: "BU01140600", level: "bu", name: "Nieuw-Amsterdam-Centrum", alt: [], bbox, gm_name: "Emmen" },
    { id: "WP1993", level: "wp", name: "Nieuw-Amsterdam", alt: [], bbox, gm_name: "Emmen" },
    { id: "GM0518", level: "gm", name: "'s-Gravenhage", alt: ["Den Haag", "The Hague"], bbox, gm_name: null },
    { id: "WK051828", level: "wk", name: "Wijk 28 Centrum", alt: [], bbox, gm_name: "'s-Gravenhage" },
    { id: "WK051818", level: "wk", name: "Wijk 18 Waldeck", alt: [], bbox, gm_name: "'s-Gravenhage" },
  ]);
  const ids = (q: string) => idx.query(q).map((h) => h.entry.id);

  it("ranks the named municipality's places above mid-name hits elsewhere", () => {
    // "Nieuw-Amsterdam-Centrum" (Emmen) contains the whole query, but the visitor named Amsterdam
    const r = ids("Amsterdam centrum");
    expect(r.slice(0, 2).sort()).toEqual(["WK0363AD", "WK0363AE"]);
    expect(r.indexOf("WK0363SD")).toBeLessThan(r.indexOf("BU01140600"));
    expect(r).toContain("BU01140600");
    expect(ids("amsterdam binnenstad").slice(0, 2).sort()).toEqual(["WK0363AD", "WK0363AE"]);
    expect(ids("centrum amsterdam").slice(0, 2).sort()).toEqual(["WK0363AD", "WK0363AE"]);
  });

  it("leaves a query that is itself a place name alone", () => {
    const r = ids("Nieuw Amsterdam");
    expect(r[0]).toBe("WK011406");
    expect(r.slice(0, 3)).toEqual(["WK011406", "BU01140600", "WP1993"]);
  });

  it("does not fill the list with places matched by their municipality alone", () => {
    expect(ids("Den Haag")).toEqual(["GM0518"]);
    expect(ids("Den Haag centrum")[0]).toBe("WK051828");
    expect(ids("Den Haag centrum")).not.toContain("WK051818");
  });
});
