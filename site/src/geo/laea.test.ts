import { describe, expect, it } from "vitest";
import { laeaToLonLat, lonLatToLaea } from "./laea";

describe("laea", () => {
  it("lonLatToLaea is the inverse of laeaToLonLat over the Netherlands", () => {
    for (const [lon, lat] of [
      [3.3, 50.7],
      [5.12, 52.09],
      [7.3, 53.6],
      [4.0, 51.9],
    ]) {
      const [x, y] = lonLatToLaea(lon, lat);
      const [lon2, lat2] = laeaToLonLat(x, y);
      expect(Math.abs(lon2 - lon)).toBeLessThan(1e-7);
      expect(Math.abs(lat2 - lat)).toBeLessThan(1e-7);
    }
  });

  it("matches the EPSG:3035 origin", () => {
    const [x, y] = lonLatToLaea(10, 52);
    expect(x).toBeCloseTo(4321000, 3);
    expect(y).toBeCloseTo(3210000, 3);
  });
});
