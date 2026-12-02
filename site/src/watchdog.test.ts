import { describe, expect, it } from "vitest";
import { startWatchdog } from "./watchdog";

function harness(hidden = false) {
  const timers: { fn: () => void; ms: number; live: boolean }[] = [];
  const visible = new Set<() => void>();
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
    onVisible(fn) {
      visible.add(fn);
      return () => visible.delete(fn);
    },
  });
  const elapse = () => {
    for (const t of timers.splice(0)) if (t.live) t.fn();
  };
  const show = () => {
    page.hidden = false;
    for (const fn of [...visible]) fn();
  };
  return { w, timers, visible, page, elapse, show, fired: () => fired };
}

describe("first-paint watchdog", () => {
  it("fires once when the first paint never happens", () => {
    const h = harness();
    expect(h.timers[0].ms).toBe(20000);
    h.elapse();
    expect(h.fired()).toBe(1);
    h.elapse();
    expect(h.fired()).toBe(1);
  });

  it("does nothing once the first paint happened", () => {
    const h = harness();
    h.w.done();
    h.elapse();
    expect(h.fired()).toBe(0);
  });

  it("waits for a hidden page to show, then gives it the full time again", () => {
    const h = harness(true);
    h.elapse();
    expect(h.fired()).toBe(0);
    expect(h.visible.size).toBe(1);
    h.show();
    expect(h.visible.size).toBe(0);
    expect(h.timers.length).toBe(1);
    h.elapse();
    expect(h.fired()).toBe(1);
  });

  it("a first paint while the page waits to show disarms it", () => {
    const h = harness(true);
    h.elapse();
    h.w.done();
    expect(h.visible.size).toBe(0);
    h.show();
    h.elapse();
    expect(h.fired()).toBe(0);
  });
});
