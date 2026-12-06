import { describe, expect, it } from "vitest";
import { areaMembers } from "./areaMembers";
import type { Names } from "./data/store";

// hex rows are [gm_index, wk_index, bu_index]
const names: Names = {
  h1: [
    [3, 10, 100],
    [3, 11, 101],
    [4, 12, 102],
    [3, 10, 103],
  ],
};

describe("areaMembers", () => {
  it("returns the hex rows whose slot holds the area", () => {
    expect(areaMembers(names, "h1", "gm", 3)).toEqual([0, 1, 3]);
    expect(areaMembers(names, "h1", "gm", 4)).toEqual([2]);
    expect(areaMembers(names, "h1", "wk", 10)).toEqual([0, 3]);
    expect(areaMembers(names, "h1", "bu", 102)).toEqual([2]);
  });
  it("returns nothing for an area that owns no hexagon, or a missing level", () => {
    expect(areaMembers(names, "h1", "bu", 999)).toEqual([]);
    expect(areaMembers(names, "h1", "wk", 100)).toEqual([]);
    expect(areaMembers(names, "h9", "gm", 3)).toEqual([]);
  });
});
