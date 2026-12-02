import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadWithRetry } from "./placeLoad";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const opts = { tries: 3, quickMs: 60, waitMs: 1500, sleep };

describe("loadWithRetry (place card)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("a fast success shows no loading state", async () => {
    const loading = vi.fn();
    const r = loadWithRetry({ ...opts, load: () => Promise.resolve(7), stale: () => false, loading });
    await vi.runAllTimersAsync();
    expect(await r).toEqual({ value: 7 });
    expect(loading).not.toHaveBeenCalled();
  });

  it("a slow load shows the loading state after 60 ms", async () => {
    const loading = vi.fn();
    const r = loadWithRetry({ ...opts, load: () => sleep(500).then(() => 1), stale: () => false, loading });
    await vi.advanceTimersByTimeAsync(59);
    expect(loading).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2);
    expect(loading).toHaveBeenCalledTimes(1);
    await vi.runAllTimersAsync();
    expect(await r).toEqual({ value: 1 });
  });

  it("a fast failure shows the loading state at once, retries after 1.5 s, and gives up after 3 tries", async () => {
    const loading = vi.fn();
    const calls: number[] = [];
    const r = loadWithRetry({
      ...opts,
      load: () => {
        calls.push(Date.now());
        return Promise.reject(new Error("offline"));
      },
      stale: () => false,
      loading,
    });
    await vi.advanceTimersByTimeAsync(1);
    expect(loading).toHaveBeenCalledTimes(1); // before the 1.5 s wait, not after
    await vi.runAllTimersAsync();
    expect(await r).toEqual({ failed: true });
    expect(calls.length).toBe(3);
    expect(calls[1] - calls[0]).toBe(1500);
    expect(calls[2] - calls[1]).toBe(1500);
    expect(loading).toHaveBeenCalledTimes(1);
  });

  it("a failure then a success returns the value", async () => {
    let n = 0;
    const r = loadWithRetry({ ...opts, load: () => (++n === 1 ? Promise.reject(new Error("x")) : Promise.resolve("ok")), stale: () => false, loading: () => undefined });
    await vi.runAllTimersAsync();
    expect(await r).toEqual({ value: "ok" });
  });

  it("a changed selection drops the result", async () => {
    let stale = false;
    const r = loadWithRetry({ ...opts, load: () => Promise.reject(new Error("x")), stale: () => stale, loading: () => undefined });
    await vi.advanceTimersByTimeAsync(10);
    stale = true;
    await vi.runAllTimersAsync();
    expect(await r).toBeNull();
  });
});
