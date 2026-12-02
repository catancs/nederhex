/**
 * Capped automatic retry of failed value files (pure; the timer is injected).
 * Each failure of a key (level/layer) counts; the first three schedule one
 * retry after 2, 4 and 8 s, with a single pending timer for all keys (the
 * retry re-runs the map's `sync`, which retries every missing file). After
 * the third retry fails, `giveUp(key)` is called and automatic retries for
 * that key stop; a success resets its count.
 */

export const RETRY_BASE_MS = 2000;
export const RETRY_MAX = 3;

/** Delay before automatic retry n (1-based), or null once retries stop. */
export function retryDelay(n: number): number | null {
  return n >= 1 && n <= RETRY_MAX ? RETRY_BASE_MS * 2 ** (n - 1) : null;
}

export interface RetryOptions {
  /** Runs `fn` after `ms`; returns a cancel function. */
  schedule(fn: () => void, ms: number): () => void;
  /** Re-runs the loads. */
  retry(): void;
  /** Called when a key failed after its last retry. */
  giveUp(key: string): void;
}

export interface Retry {
  failed(key: string): void;
  succeeded(key: string): void;
  /** Failures counted for a key. */
  count(key: string): number;
  /** Whether a retry is scheduled. */
  pending(): boolean;
}

export function createRetry(o: RetryOptions): Retry {
  const counts = new Map<string, number>();
  let timer: (() => void) | null = null;
  return {
    failed(key) {
      const n = (counts.get(key) ?? 0) + 1;
      counts.set(key, n);
      const ms = retryDelay(n);
      if (ms === null) {
        o.giveUp(key);
        return;
      }
      if (timer) return;
      timer = o.schedule(() => {
        timer = null;
        o.retry();
      }, ms);
    },
    succeeded(key) {
      counts.delete(key);
    },
    count: (key) => counts.get(key) ?? 0,
    pending: () => timer !== null,
  };
}
