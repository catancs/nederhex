import { describe, expect, it } from "vitest";
import { enter, failed, initialLoad, loaded, typed, waitingLine } from "./searchLoad";

describe("search index loading", () => {
  it("Enter before the index remembers the query and asks for the index", () => {
    const r = enter(initialLoad, "Utrecht");
    expect(r.state.pending).toBe("Utrecht");
    expect(r.retry).toBe(true);
    expect(waitingLine(r.state, "Utrecht")).toBe("loading");
  });

  it("a failed load while waiting clears the pending query and says so", () => {
    const s = failed(enter(initialLoad, "Utrecht").state);
    expect(s.pending).toBeNull();
    expect(waitingLine(s, "Utrecht")).toBe("failed");
    // no line for an empty box
    expect(waitingLine(s, "  ")).toBeNull();
    // typing more keeps telling the truth
    expect(waitingLine(typed(s), "Utrecht c")).toBe("failed");
  });

  it("Enter after a failure retries and shows loading again", () => {
    const r = enter(failed(initialLoad), "Utrecht");
    expect(r.retry).toBe(true);
    expect(r.state.failed).toBe(false);
    expect(waitingLine(r.state, "Utrecht")).toBe("loading");
  });

  it("a loaded index picks the query Enter was pressed for, if unchanged", () => {
    const s = enter(initialLoad, "Utrecht").state;
    expect(loaded(s, "Utrecht")).toEqual({ state: initialLoad, pick: true });
    expect(loaded(s, "Utrecht c").pick).toBe(false);
    expect(loaded(failed(initialLoad), "Utrecht")).toEqual({ state: initialLoad, pick: false });
  });

  it("typing drops the pending query", () => {
    const s = typed(enter(initialLoad, "Utrecht").state);
    expect(s.pending).toBeNull();
    expect(waitingLine(s, "Utrecht")).toBeNull();
  });
});
