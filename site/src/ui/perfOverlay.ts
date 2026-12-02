/**
 * `?perf=1`: a small on-screen box with the app's own timings, read from the
 * same performance marks the harness uses (`nx-first-hex`, `nx-drawn`). It is
 * only created when the query parameter is present; otherwise nothing runs.
 */

export function perfEnabled(search: string): boolean {
  return new URLSearchParams(search).get("perf") === "1";
}

interface DrawnDetail {
  cause?: string;
  ms?: number;
}

/** Text of the box for the latest values (null: not measured yet). */
export function perfText(v: { firstHex: number | null; zoom: number | null; layer: number | null }): string {
  const f = (x: number | null) => (x === null ? "-" : `${Math.round(x)} ms`);
  return `first hex ${f(v.firstHex)}\nzoom drawn ${f(v.zoom)}\nswitch drawn ${f(v.layer)}`;
}

export function mountPerfOverlay(parent: HTMLElement = document.body): void {
  if (!perfEnabled(location.search) || typeof PerformanceObserver === "undefined") return;
  const box = document.createElement("pre");
  box.setAttribute("aria-hidden", "true");
  box.style.cssText =
    "position:fixed;left:8px;top:64px;z-index:9999;margin:0;padding:4px 6px;" +
    "font:11px/1.35 ui-monospace,Menlo,monospace;color:#fff;background:rgba(27,36,48,0.72);" +
    "border-radius:4px;pointer-events:none;white-space:pre";
  const v = { firstHex: null as number | null, zoom: null as number | null, layer: null as number | null };
  const show = () => (box.textContent = perfText(v));
  show();
  parent.append(box);
  const obs = new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
      if (e.name === "nx-first-hex") v.firstHex = e.startTime;
      if (e.name === "nx-drawn") {
        const d = ((e as PerformanceMark).detail ?? {}) as DrawnDetail;
        if (typeof d.ms !== "number") continue;
        if (d.cause === "switch") v.layer = d.ms;
        else if (d.cause === "zoom") v.zoom = d.ms;
      }
    }
    show();
  });
  obs.observe({ type: "mark", buffered: true });
}
