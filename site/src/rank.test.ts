import { describe, expect, it } from "vitest";
import { ordinal, rankDirectionFor, rankOf } from "./rank";

const none = () => false;

describe("rankOf", () => {
  const vals = [5, 9, 9, 1, null];

  it("orders high first and low first, with ties", () => {
    expect(rankOf(vals, none, 1, false)).toEqual({ rank: 1, of: 4, joint: true });
    expect(rankOf(vals, none, 2, false)).toEqual({ rank: 1, of: 4, joint: true });
    expect(rankOf(vals, none, 0, false)).toEqual({ rank: 3, of: 4, joint: false });
    expect(rankOf(vals, none, 3, true)).toEqual({ rank: 1, of: 4, joint: false });
    expect(rankOf(vals, none, 1, true)).toEqual({ rank: 3, of: 4, joint: true });
  });

  it("missing and excluded places", () => {
    expect(rankOf(vals, none, 4, false)).toBeNull();
    // NaN is no value too (decoded value files)
    const f = Float64Array.from([5, NaN, 9, 1]);
    expect(rankOf(f, none, 1, false)).toBeNull();
    expect(rankOf(f, none, 0, false)).toEqual({ rank: 2, of: 3, joint: false });
    // an excluded (sparse) place has no rank and is not counted
    const sparse = (i: number) => i === 2;
    expect(rankOf(vals, sparse, 2, false)).toBeNull();
    expect(rankOf(vals, sparse, 1, false)).toEqual({ rank: 1, of: 3, joint: false });
  });

  it("within restricts the rank and the denominator", () => {
    const within = (i: number) => i === 0 || i === 3 || i === 4;
    expect(rankOf(vals, none, 0, false, within)).toEqual({ rank: 1, of: 2, joint: false });
    expect(rankOf(vals, none, 3, false, within)).toEqual({ rank: 2, of: 2, joint: false });
    expect(rankOf(vals, none, 1, false, within)).toBeNull();
  });

  it("is fast on 36,000 hexes", () => {
    const n = 36000;
    const a = new Float64Array(n);
    for (let i = 0; i < n; i++) a[i] = i % 7 === 0 ? NaN : (i * 7919) % 1000;
    const sparse = (i: number) => i % 11 === 0;
    rankOf(a, sparse, 5, false); // warm up
    const t0 = performance.now();
    const r = rankOf(a, sparse, 5, false);
    expect(performance.now() - t0).toBeLessThan(5);
    expect(r?.of).toBeGreaterThan(28000);
  });
});

describe("rank helpers", () => {
  it("rankDirectionFor", () => {
    expect(rankDirectionFor("d_train")).toBe("low");
    expect(rankDirectionFor("pop")).toBe("high");
    expect(rankDirectionFor("income")).toBe("high");
  });

  it("ordinals", () => {
    const en = [1, 2, 3, 4, 11, 12, 13, 21, 22, 101, 111, 1204].map((n) => ordinal(n, "en"));
    expect(en).toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "101st", "111th", "1,204th"]);
    expect(ordinal(1, "nl")).toBe("1e");
    expect(ordinal(1204, "nl")).toBe("1.204e");
  });
});
