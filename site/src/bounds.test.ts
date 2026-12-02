import { describe, expect, it } from "vitest";
import { fittedView, MAX_BOUNDS, NL_FIT } from "./bounds";

describe("map bounds", () => {
  it("test_first_fit_inside_max_bounds", () => {
    // desktop, and phones with the bottom sheet's largest peek (main.ts padding)
    const cases: [number, number, { top: number; bottom: number; left: number; right: number }][] = [
      [1440, 900, { top: 40, bottom: 40, left: 40, right: 40 }],
      [390, 844, { top: 72, bottom: 380 + 12, left: 12, right: 12 }],
      [360, 800, { top: 72, bottom: 380 + 12, left: 12, right: 12 }],
      [360, 640, { top: 72, bottom: 180 + 12, left: 12, right: 12 }],
    ];
    for (const [w, h, pad] of cases) {
      const [west, south, east, north] = fittedView(NL_FIT, w, h, pad);
      expect(west, `${w}x${h}`).toBeGreaterThanOrEqual(MAX_BOUNDS[0]);
      expect(south, `${w}x${h}`).toBeGreaterThanOrEqual(MAX_BOUNDS[1]);
      expect(east, `${w}x${h}`).toBeLessThanOrEqual(MAX_BOUNDS[2]);
      expect(north, `${w}x${h}`).toBeLessThanOrEqual(MAX_BOUNDS[3]);
    }
  });

  it("fittedView contains the fitted box", () => {
    const [w, s, e, n] = fittedView(NL_FIT, 800, 600, { top: 0, bottom: 0, left: 0, right: 0 });
    expect(w).toBeLessThanOrEqual(NL_FIT[0] + 1e-9);
    expect(s).toBeLessThanOrEqual(NL_FIT[1] + 1e-9);
    expect(e).toBeGreaterThanOrEqual(NL_FIT[2] - 1e-9);
    expect(n).toBeGreaterThanOrEqual(NL_FIT[3] - 1e-9);
  });
});
