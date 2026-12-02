/**
 * First-paint watchdog (pure; timers and page visibility injected). If the
 * first screen has not drawn after `ms` of visible time, `fire` is called
 * once, so a request or worker that never settles ends in the app's error
 * message instead of a blank map. A hidden tab does not render, so the
 * deadline only runs while the page is visible: hiding the page stops it,
 * and showing the page again starts a fresh `ms`. `done()` disarms it (the
 * first paint happened).
 */

export interface WatchdogOptions {
  ms: number;
  fire(): void;
  /** Runs `fn` after `ms`; returns a cancel function. */
  schedule(fn: () => void, ms: number): () => void;
  hidden(): boolean;
  /** Calls `fn` whenever the page is hidden or shown; returns an unsubscribe function. */
  onVisibilityChange(fn: () => void): () => void;
}

export function startWatchdog(o: WatchdogOptions): { done(): void } {
  let over = false;
  let cancel: (() => void) | null = null;
  const stop = () => {
    cancel?.();
    cancel = null;
  };
  const arm = () => {
    stop();
    if (over || o.hidden()) return;
    cancel = o.schedule(() => {
      cancel = null;
      if (over) return;
      over = true;
      unlisten();
      o.fire();
    }, o.ms);
  };
  const unlisten = o.onVisibilityChange(() => (o.hidden() ? stop() : arm()));
  arm();
  return {
    done() {
      over = true;
      stop();
      unlisten();
    },
  };
}
