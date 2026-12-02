import { describe, expect, it } from "vitest";
import { HINT_KEY, markHintSeen, shouldShowHint } from "./hint";

function memory(): Storage {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  } as unknown as Storage;
}

const throwing = {
  getItem() {
    throw new Error("SecurityError");
  },
  setItem() {
    throw new Error("QuotaExceededError");
  },
} as unknown as Storage;

describe("first-visit hint", () => {
  it("shows on the first visit only", () => {
    const s = memory();
    expect(shouldShowHint(s)).toBe(true);
    markHintSeen(s);
    expect(shouldShowHint(s)).toBe(false);
    expect(s.getItem(HINT_KEY)).toBe("1");
    expect(HINT_KEY).toBe("nx-hint-seen");
  });

  it("stays hidden, without throwing, when storage is blocked or missing", () => {
    expect(shouldShowHint(throwing)).toBe(false);
    expect(() => markHintSeen(throwing)).not.toThrow();
    expect(shouldShowHint(null)).toBe(false);
    expect(() => markHintSeen(null)).not.toThrow();
  });
});
