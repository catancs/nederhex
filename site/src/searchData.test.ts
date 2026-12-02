import { beforeEach, describe, expect, it } from "vitest";
import { loadSearch, resetSearchCache } from "./searchData";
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
