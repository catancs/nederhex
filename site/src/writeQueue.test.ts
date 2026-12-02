import { describe, expect, it } from "vitest";
import { createWriteQueue } from "./writeQueue";

/** A manual scheduler and clock: each write costs `cost` ms. */
function harness(cost = 0.01) {
  let t = 0;
  const pending: (() => void)[] = [];
  const queue = createWriteQueue({
    schedule: (cb) => {
      pending.push(cb);
      return () => {
        const i = pending.indexOf(cb);
        if (i >= 0) pending.splice(i, 1);
      };
    },
    now: () => t,
    sliceMs: 8,
  });
  const writes: string[] = [];
  const writer = (key: string) => (i: number) => {
    t += cost;
    writes.push(`${key}:${i}`);
  };
  const runIdle = () => {
    const cb = pending.shift();
    cb?.();
    return !!cb;
  };
  return { queue, writes, writer, pending, runIdle, advance: (ms: number) => (t += ms) };
}

describe("writeQueue", () => {
  it("writes the first indices at once and the rest in idle slices of about 8 ms", () => {
    const h = harness(0.01); // 800 writes per slice
    const job = h.queue.start("h1", 2000, h.writer("h1"), { first: [5, 7, 1999] });
    expect(h.writes).toEqual(["h1:5", "h1:7", "h1:1999"]);
    expect(job.left).toBe(1997);
    expect(h.pending.length).toBe(1);
    h.runIdle();
    const afterOne = h.writes.length - 3;
    expect(afterOne).toBeGreaterThanOrEqual(790);
    expect(afterOne).toBeLessThanOrEqual(870);
    while (h.runIdle());
    expect(job.done).toBe(true);
    expect(h.writes.length).toBe(2000); // every index once
    expect(new Set(h.writes).size).toBe(2000);
    expect(h.pending.length).toBe(0);
  });

  it("flush writes indices coming into view now, finish writes the rest", () => {
    const h = harness();
    const job = h.queue.start("h1", 100, h.writer("h1"));
    expect(h.writes.length).toBe(0);
    job.flush([3, 4, 3]);
    expect(h.writes).toEqual(["h1:3", "h1:4"]);
    job.finish();
    expect(h.writes.length).toBe(100);
    expect(job.done).toBe(true);
    expect(h.queue.get("h1")).toBeUndefined();
  });

  it("a new job for the same key cancels the old one; cancel stops writing", () => {
    const h = harness();
    const a = h.queue.start("h1", 100, h.writer("a"));
    const b = h.queue.start("h1", 100, h.writer("b"), { first: [0] });
    expect(a.cancelled).toBe(true);
    while (h.runIdle());
    expect(h.writes.filter((w) => w.startsWith("a:")).length).toBe(0);
    expect(h.writes.filter((w) => w.startsWith("b:")).length).toBe(100);
    expect(b.done).toBe(true);

    const c = h.queue.start("bu", 100, h.writer("c"));
    h.queue.cancel("bu");
    while (h.runIdle());
    expect(c.cancelled).toBe(true);
    expect(h.writes.filter((w) => w.startsWith("c:")).length).toBe(0);
  });

  it("runs lower priority numbers first and calls onDone once", () => {
    const h = harness(1); // 8 writes per slice
    let done = 0;
    h.queue.start("warm", 10, h.writer("warm"), { priority: 1 });
    h.queue.start("view", 10, h.writer("view"), { priority: 0, onDone: () => done++ });
    h.runIdle();
    expect(h.writes.every((w) => w.startsWith("view:"))).toBe(true);
    while (h.runIdle());
    expect(done).toBe(1);
    expect(h.writes.slice(0, 10).every((w) => w.startsWith("view:"))).toBe(true);
    expect(h.writes.length).toBe(20);
  });

  it("an empty job or one written entirely up front is done at once", () => {
    const h = harness();
    let done = 0;
    expect(h.queue.start("x", 0, h.writer("x"), { onDone: () => done++ }).done).toBe(true);
    expect(h.queue.start("y", 3, h.writer("y"), { first: [0, 1, 2], onDone: () => done++ }).done).toBe(true);
    expect(done).toBe(2);
    expect(h.queue.jobs().length).toBe(0);
  });
});
