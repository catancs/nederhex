import { beforeEach, describe, expect, it } from "vitest";
import { dropUnknownSelection, loadSearch, resetSearchCache, selectionNeedsIndex } from "./searchData";
import type { SearchEntry } from "./search-normalise";

const entry: SearchEntry = { id: "GM0363", level: "gm", name: "Amsterdam", alt: [], bbox: [4.7, 52.2, 5.1, 52.5], gm_name: null };

describe("loadSearch", () => {
  beforeEach(() => resetSearchCache());

  it("fetches search.json once for concurrent and later callers", async () => {
    let calls = 0;
    const fetchFn = async () => {
      calls++;
      return { ok: true, json: async () => [entry] };
    };
    const [a, b] = await Promise.all([loadSearch("/s.json", fetchFn), loadSearch("/s.json", fetchFn)]);
    const c = await loadSearch("/s.json", fetchFn);
    expect(calls).toBe(1);
    expect(a).toEqual([entry]);
    expect(b).toBe(a);
    expect(c).toBe(a);
  });

  it("returns null on failure and retries on the next call", async () => {
    let calls = 0;
    const failing = async () => {
      calls++;
      if (calls === 1) throw new Error("offline");
      return { ok: true, json: async () => [entry] };
    };
    expect(await loadSearch("/s.json", failing)).toBeNull();
    expect(await loadSearch("/s.json", failing)).toEqual([entry]);
    expect(calls).toBe(2);
  });

  it("treats a non-array body or HTTP error as missing", async () => {
    expect(await loadSearch("/s.json", async () => ({ ok: true, json: async () => ({}) }))).toBeNull();
    expect(await loadSearch("/s.json", async () => ({ ok: false, json: async () => [] }))).toBeNull();
  });
});

describe("dropUnknownSelection", () => {
  const store = (selected: { level: string; id: string } | null) => {
    const s: { selected: { level: string; id: string } | null; sets: number } = { selected, sets: 0 };
    return {
      s,
      get: () => ({ selected: s.selected }),
      set: (p: { selected: null }) => {
        s.sets++;
        s.selected = p.selected;
      },
    };
  };
  const load = async () => [entry];

  it("drops an admin id the index does not know", async () => {
    const st = store({ level: "bu", id: "BU99999999" });
    await dropUnknownSelection(st, load);
    expect(st.s.selected).toBeNull();
  });

  it("keeps a known admin id and never loads for hexes", async () => {
    const st = store({ level: "gm", id: "GM0363" });
    await dropUnknownSelection(st, load);
    expect(st.s.selected).toEqual({ level: "gm", id: "GM0363" });
    let loaded = false;
    const hex = store({ level: "h1", id: "h1_1_2" });
    await dropUnknownSelection(hex, async () => ((loaded = true), [entry]));
    expect(loaded).toBe(false);
    expect(hex.s.selected).toEqual({ level: "h1", id: "h1_1_2" });
  });

  it("leaves the selection alone when the index is missing or the user moved on", async () => {
    const st = store({ level: "bu", id: "BU99999999" });
    await dropUnknownSelection(st, async () => null);
    expect(st.s.selected).not.toBeNull();
    const moved = store({ level: "bu", id: "BU99999999" });
    await dropUnknownSelection(moved, async () => {
      moved.s.selected = { level: "gm", id: "GM0000" };
      return [entry];
    });
    expect(moved.s.selected).toEqual({ level: "gm", id: "GM0000" });
  });
});

describe("selectionNeedsIndex", () => {
  it("only a selection without its feature (from the URL) needs the search index", () => {
    expect(selectionNeedsIndex({ level: "gm", id: "GM0363", props: null })).toBe(true);
    expect(selectionNeedsIndex({ level: "bu", id: "BU03630000", props: { id: "BU03630000", name: "X" } })).toBe(false);
    expect(selectionNeedsIndex({ level: "h1", id: "h1_1_2", props: null })).toBe(false);
    expect(selectionNeedsIndex(null)).toBe(false);
  });
});
