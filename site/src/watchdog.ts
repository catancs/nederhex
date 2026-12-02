/**
 * First-paint watchdog (pure; timers and page visibility injected). If the
 * first screen has not drawn after `ms` of visible time, `fire` is called
 * once, so a request or worker that never settles ends in the app's error
 * message instead of a blank map. A background tab does not render, so a
 * deadline that passes while the page is hidden waits for the page to show
 * and then gives it `ms` again. `done()` disarms it (the first paint happened).
 */

export interface WatchdogOptions {
  ms: number;
  fire(): void;
  /** Runs `fn` after `ms`; returns a cancel function. */
  schedule(fn: () => void, ms: number): () => void;
  hidden(): boolean;
  /** Calls `fn` when the page becomes visible; returns an unsubscribe function. */
  onVisible(fn: () => void): () => void;
}

export function startWatchdog(o: WatchdogOptions): { done(): void } {
  let over = false;
  let cancel: (() => void) | null = null;
  let unlisten: (() => void) | null = null;
  const arm = () => {
    cancel = o.schedule(() => {
      cancel = null;
      if (over) return;
      if (o.hidden()) {
        unlisten = o.onVisible(() => {
          unlisten?.();
          unlisten = null;
          if (!over) arm();
        });
        return;
      }
      over = true;
      o.fire();
    }, o.ms);
  };
  arm();
  return {
    done() {
      over = true;
      cancel?.();
      cancel = null;
      unlisten?.();
      unlisten = null;
    },
  };
}
