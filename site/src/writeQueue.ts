/**
 * Chunked feature-state writes. Writing 36k feature states in one task blocks
 * the main thread for about 100 ms on a phone, so a job writes the indices on
 * screen at once (`first`) and the rest in idle-time slices of about 8 ms.
 * One queue serves every level: the job with the lowest `priority` number
 * goes first, a new job for the same key replaces the old one, and the map
 * can `flush` indices that come into view (or `finish` a job) before a frame.
 *
 * Pure (no MapLibre, no DOM): the scheduler and clock are injected.
 */

export interface WriteJob {
  readonly key: string;
  readonly priority: number;
  /** Writes these indices now, those not yet written. */
  flush(indices: Iterable<number>): void;
  /** Writes everything left now. */
  finish(): void;
  /** Stops the job; indices not yet written are left as they are. */
  cancel(): void;
  readonly done: boolean;
  readonly cancelled: boolean;
  /** Indices still to write. */
  readonly left: number;
}

export interface WriteQueueOptions {
  /** Schedules a callback at idle time, returns a cancel function. Default: requestIdleCallback, else setTimeout. */
  schedule?: (cb: () => void) => () => void;
  /** Clock in ms. Default: performance.now. */
  now?: () => number;
  /** Time budget of one slice. Default 8 ms. */
  sliceMs?: number;
}

export interface StartOptions {
  /** Written synchronously by `start`. */
  first?: Iterable<number>;
  /** Lower runs first. Default 0. */
  priority?: number;
  /** Called once every index is written (not on cancel). */
  onDone?: () => void;
}

export interface WriteQueue {
  /** Starts a job writing indices 0..n-1 with `write`; replaces the job of the same key. */
  start(key: string, n: number, write: (i: number) => void, opts?: StartOptions): WriteJob;
  /** The unfinished job of a key, if any. */
  get(key: string): WriteJob | undefined;
  /** Cancels the job of a key, if any. */
  cancel(key: string): void;
  /** Unfinished jobs. */
  jobs(): WriteJob[];
}

/** Checking the clock is not free: look at it every this many writes. */
const CLOCK_EVERY = 64;

const defaultSchedule = (cb: () => void): (() => void) => {
  const g = globalThis as {
    requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number;
    cancelIdleCallback?: (h: number) => void;
  };
  if (g.requestIdleCallback && g.cancelIdleCallback) {
    // the timeout keeps the writes going while the map renders continuously
    const h = g.requestIdleCallback(cb, { timeout: 200 });
    return () => g.cancelIdleCallback!(h);
  }
  const t = setTimeout(cb, 0);
  return () => clearTimeout(t);
};

export function createWriteQueue(opts: WriteQueueOptions = {}): WriteQueue {
  const schedule = opts.schedule ?? defaultSchedule;
  const now = opts.now ?? (() => performance.now());
  const sliceMs = opts.sliceMs ?? 8;
  const active = new Map<string, Job>();
  let cancelTick: (() => void) | null = null;

  class Job implements WriteJob {
    private written: Uint8Array;
    private cursor = 0;
    left: number;
    done = false;
    cancelled = false;
    constructor(
      readonly key: string,
      readonly priority: number,
      private n: number,
      private write: (i: number) => void,
      private onDone?: () => void,
    ) {
      this.written = new Uint8Array(n);
      this.left = n;
    }
    private one(i: number) {
      if (i < 0 || i >= this.n || this.written[i]) return;
      this.written[i] = 1;
      this.left--;
      this.write(i);
    }
    private settle() {
      if (this.left > 0 || this.done || this.cancelled) return;
      this.done = true;
      if (active.get(this.key) === this) active.delete(this.key);
      this.onDone?.();
    }
    flush(indices: Iterable<number>) {
      if (this.done || this.cancelled) return;
      for (const i of indices) this.one(i);
      this.settle();
    }
    finish() {
      if (this.done || this.cancelled) return;
      while (this.cursor < this.n) this.one(this.cursor++);
      this.settle();
    }
    /** Writes in order from the cursor until `until()` says stop; true when finished. */
    slice(until: () => boolean): boolean {
      if (this.done || this.cancelled) return true;
      let k = 0;
      while (this.cursor < this.n) {
        this.one(this.cursor++);
        if (++k % CLOCK_EVERY === 0 && until()) break;
      }
      this.settle();
      return this.done;
    }
    cancel() {
      if (this.done || this.cancelled) return;
      this.cancelled = true;
      if (active.get(this.key) === this) active.delete(this.key);
    }
  }

  const next = (): Job | undefined => {
    let best: Job | undefined;
    for (const j of active.values()) if (!best || j.priority < best.priority) best = j;
    return best;
  };

  const tick = () => {
    cancelTick = null;
    const t0 = now();
    const over = () => now() - t0 >= sliceMs;
    for (let job = next(); job; job = next()) {
      job.slice(over);
      if (over()) break;
    }
    arm();
  };

  const arm = () => {
    if (cancelTick || active.size === 0) return;
    cancelTick = schedule(tick);
  };

  return {
    start(key, n, write, o = {}) {
      active.get(key)?.cancel();
      const job = new Job(key, o.priority ?? 0, n, write, o.onDone);
      active.set(key, job);
      if (o.first) job.flush(o.first);
      if (n === 0) job.finish();
      arm();
      return job;
    },
    get: (key) => active.get(key),
    cancel: (key) => active.get(key)?.cancel(),
    jobs: () => [...active.values()],
  };
}
