import { describe, expect, it } from "vitest";
import { createRetry, retryDelay } from "./retry";

function harness() {
  const timers: { fn: () => void; ms: number }[] = [];
  let retries = 0;
  const gaveUp: string[] = [];
  const r = createRetry({
    schedule: (fn, ms) => {
      const t = { fn, ms };
      timers.push(t);
      return () => timers.splice(timers.indexOf(t), 1);
    },
    retry: () => retries++,
    giveUp: (k) => gaveUp.push(k),
  });
  const fire = () => timers.shift()!.fn();
  return { r, timers, fire, gaveUp, retries: () => retries };
}

describe("retry", () => {
  it("delays 2, 4 and 8 s, then stops", () => {
    expect([1, 2, 3, 4].map(retryDelay)).toEqual([2000, 4000, 8000, null]);
  });

  it("a file that keeps failing is retried three times, then given up", () => {
    const h = harness();
    const delays: number[] = [];
    for (let i = 0; i < 4; i++) {
      h.r.failed("h1/income");
      if (h.timers.length) {
        delays.push(h.timers[0].ms);
        h.fire();
      }
    }
    expect(delays).toEqual([2000, 4000, 8000]);
    expect(h.retries()).toBe(3);
    expect(h.gaveUp).toEqual(["h1/income"]);
    expect(h.r.pending()).toBe(false);
  });

  it("one pending timer for every key; a success resets the count", () => {
    const h = harness();
    h.r.failed("h1/income");
    h.r.failed("h9/income");
    expect(h.timers.length).toBe(1);
    h.fire();
    h.r.succeeded("h1/income");
    expect(h.r.count("h1/income")).toBe(0);
    h.r.failed("h1/income");
    expect(h.timers[0].ms).toBe(2000);
    expect(h.r.count("h9/income")).toBe(1);
  });
});
