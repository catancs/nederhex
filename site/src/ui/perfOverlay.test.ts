import { describe, expect, it } from "vitest";
import { perfEnabled, perfText } from "./perfOverlay";

describe("perf overlay", () => {
  it("is enabled only by ?perf=1", () => {
    expect(perfEnabled("?perf=1")).toBe(true);
    expect(perfEnabled("?x=2&perf=1")).toBe(true);
    expect(perfEnabled("")).toBe(false);
    expect(perfEnabled("?perf=0")).toBe(false);
    expect(perfEnabled("?perfx=1")).toBe(false);
  });

  it("shows rounded times and a dash before a value is measured", () => {
    expect(perfText({ firstHex: 1234.6, zoom: null, layer: 80 })).toBe("first hex 1235 ms\nzoom drawn -\nswitch drawn 80 ms");
  });
});
