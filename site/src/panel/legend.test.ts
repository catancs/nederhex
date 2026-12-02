import { describe, expect, it } from "vitest";
import { binIndex, standing, tickPosition } from "./legend";

describe("legend", () => {
  it("test_histogram_ticks", () => {
    const bins = [0, 10, 20, 30, 40]; // 4 bins, edges
    expect(binIndex(bins, 15)).toBe(1);
    expect(binIndex(bins, 10)).toBe(1); // left-closed
    expect(binIndex(bins, 0)).toBe(0);
    expect(binIndex(bins, 40)).toBe(3); // the last edge is in the last bin
    expect(binIndex(bins, -7)).toBe(0); // clamped outliers live in the end bins
    expect(binIndex(bins, 99)).toBe(3);
    expect(binIndex([], 5)).toBe(-1);
    expect(tickPosition(bins, 15)).toBeCloseTo(0.375);
    expect(tickPosition(bins, -100)).toBe(0);
    expect(tickPosition(bins, 1e6)).toBe(1);
    // 30 bins as the real export writes them
    const b30 = Array.from({ length: 31 }, (_, i) => 100 + i * 5);
    expect(binIndex(b30, 172.4)).toBe(14);
  });

  it("standing comes from the cumulative histogram", () => {
    const bins = [0, 10, 20, 30, 40];
    const counts = [10, 20, 30, 40];
    expect(standing(bins, counts, 40)).toBe(1);
    expect(standing(bins, counts, 0)).toBe(0);
    expect(standing(bins, counts, 20)).toBeCloseTo(0.3);
    expect(standing(bins, [0, 0, 0, 0], 5)).toBeNull();
  });
});
