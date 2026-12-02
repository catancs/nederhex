import { describe, expect, it } from "vitest";
import { startWatchdog } from "./watchdog";

function harness(hidden = false) {
  const timers: { fn: () => void; ms: number; live: boolean }[] = [];
  const listeners = new Set<() => void>();
  const page = { hidden };
  let fired = 0;
  const w = startWatchdog({
    ms: 20000,
    fire: () => fired++,
    schedule(fn, ms) {
      const t = { fn, ms, live: true };
      timers.push(t);
      return () => (t.live = false);
    },
    hidden: () => page.hidden,
    onVisibilityChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  });
  /** Runs every timer still armed. */
  const elapse = () => {
    for (const t of timers.splice(0)) if (t.live) t.fn();
  };
  const setHidden = (h: boolean) => {
    page.hidden = h;
    for (const fn of [...listeners]) fn();
  };
  const live = () => timers.filter((t) => t.live).length;
  return { w, timers, listeners, elapse, setHidden, live, fired: () => fired };
}

describe("first-paint watchdog", () => {
  it("fires once when the first paint never happens", () => {
    const h = harness();
    expect(h.timers[0].ms).toBe(20000);
    h.elapse();
    expect(h.fired()).toBe(1);
    expect(h.listeners.size).toBe(0);
    h.elapse();
    expect(h.fired()).toBe(1);
  });

  it("does nothing once the first paint happened", () => {
    const h = harness();
    h.w.done();
    expect(h.live()).toBe(0);
    expect(h.listeners.size).toBe(0);
    h.elapse();
    expect(h.fired()).toBe(0);
  });

  it("a page opened hidden arms no deadline until it shows", () => {
    const h = harness(true);
    expect(h.timers.length).toBe(0);
    h.setHidden(false);
    expect(h.live()).toBe(1);
    h.elapse();
    expect(h.fired()).toBe(1);
  });

  it("hiding the page stops the deadline, showing it starts a fresh one", () => {
    const h = harness();
    const first = h.timers[0];
    h.setHidden(true);
    expect(first.live).toBe(false);
    expect(h.live()).toBe(0);
    h.setHidden(false);
    expect(h.live()).toBe(1);
    expect(h.timers[1].ms).toBe(20000);
    h.elapse();
    expect(h.fired()).toBe(1);
  });

  it("a first paint while the page is hidden disarms it", () => {
    const h = harness(true);
    h.w.done();
    h.setHidden(false);
    expect(h.timers.length).toBe(0);
    h.elapse();
    expect(h.fired()).toBe(0);
  });
});
