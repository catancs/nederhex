/**
 * Loading a selected place for the card (pure; timers and callbacks injected).
 * A load that settles within `quickMs` shows no loading state (no flash for
 * a place whose files are in memory). A failed load waits `waitMs` and tries
 * again, `tries` times in all; a failure that came before `quickMs` still
 * shows the loading state while it waits. Returns the value, `failed` after
 * the last try, or null as soon as the selection changed (`stale`).
 */

export interface PlaceLoadOptions<T> {
  load: () => Promise<T>;
  tries: number;
  quickMs: number;
  waitMs: number;
  sleep: (ms: number) => Promise<void>;
  /** True once the selection or layer changed: drop the result. */
  stale: () => boolean;
  /** Show the card's loading state (called at most once). */
  loading: () => void;
}

export async function loadWithRetry<T>(o: PlaceLoadOptions<T>): Promise<{ value: T } | { failed: true } | null> {
  let shownLoading = false;
  const showLoading = () => {
    if (shownLoading) return;
    shownLoading = true;
    o.loading();
  };
  for (let attempt = 1; attempt <= o.tries; attempt++) {
    try {
      const p = o.load();
      if (!shownLoading) {
        const quick = await Promise.race([p.then(() => true, () => true), o.sleep(o.quickMs).then(() => false)]);
        if (o.stale()) return null;
        if (!quick) showLoading();
      }
      const value = await p;
      if (o.stale()) return null;
      return { value };
    } catch {
      if (o.stale()) return null;
      if (attempt === o.tries) return { failed: true };
      // a fast failure skipped the loading state above: show it while waiting to retry
      showLoading();
      await o.sleep(o.waitMs);
      if (o.stale()) return null;
    }
  }
  return { failed: true };
}
