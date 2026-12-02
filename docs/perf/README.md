# Performance measurement

`site/scripts/perf.mjs` measures what a first-time phone visitor feels: a cold cache, a throttled CPU and a mobile network. It drives Chromium through Playwright, and it also runs Lighthouse mobile.

## Rerun

```sh
cd site && npx -y pnpm@11.1.1 install        # playwright is a devDependency
npx playwright install chromium               # once, if the browser is missing
cd ..
# baseline set: 3 cold runs on Fast 4G, 1 on Slow 4G, Lighthouse mobile
node site/scripts/perf.mjs --url https://nederhex.netlify.app/ --runs 3 --slow-runs 1 --lighthouse --out docs/perf/<name>.json
# other options
#   --slow                 one Slow 4G run only (same as --runs 0 --slow-runs 1)
#   --lighthouse-runs N    repeat Lighthouse N times (median recorded)
#   --headed               show the browser
#   --timeout MS           per-step timeout (default 120000)
```

The script prints each run and the medians, and saves everything to `--out`. A run takes about 15 s on Fast 4G and 40 s on Slow 4G. Each Lighthouse run takes about 30 s.

Run it on a quiet machine. Other heavy processes (builds, other browsers, agents) inflate the CPU-bound numbers, and they inflate Lighthouse TBT a lot.

## Profiles

| Setting | Value |
|---|---|
| Browser | Playwright 1.61.1 Chromium (149.0.7827.55), `channel: "chromium"` (new headless) |
| Chrome flags | `--enable-gpu --use-angle=metal --ignore-gpu-blocklist --enable-webgl` |
| WebGL renderer seen | `ANGLE (Apple, ANGLE Metal Renderer: Apple M4)`, a hardware GPU |
| Device | 412 x 823 CSS px, DPR 1.75, `isMobile`, touch, `en-US`, Android Chrome UA (Lighthouse's Moto G Power size) |
| CPU | `Emulation.setCPUThrottlingRate` 4x |
| Fast 4G | 9 Mbps x 0.9 down, 1.5 Mbps x 0.9 up, 165 ms latency per request |
| Slow 4G | 1.6 Mbps x 0.9 down, 750 kbps x 0.9 up, 562.5 ms latency per request |
| Cache | new browser context per run (empty HTTP cache, no service worker) |

Both network profiles are Chrome DevTools presets, applied with `Network.emulateNetworkConditions`. Throughput is multiplied by 0.9, and latency is the RTT times a factor: 60 ms x 2.75 = 165 ms for Fast 4G, and 150 ms x 3.75 = 562.5 ms for Slow 4G. These are the same numbers Lighthouse uses for "devtools" Slow 4G throttling. So Fast 4G latency is 165 ms, not a raw 150 ms RTT. The throttling also reaches requests made by MapLibre's web workers (checked: basemap tile times grow under the profile).

Lighthouse 13.6.0 runs with its default mobile config. That means simulated throttling: 150 ms RTT, 1.6 Mbps, 4x CPU. It uses the same Chromium binary, with `--headless=new` and the same GPU flags.

## Metrics

All times are in ms. Times measured from page load start use the page's navigation start (`performance.timeOrigin`).

| Field | Meaning |
|---|---|
| `first_hex_ms` | From navigation start to the first frame in which one of our fill layers (`nx-fill-*`, `nx-nodata-*`, `nx-sparse-*`) draws at least one feature. |
| `first_idle_ms` | From navigation start to the first MapLibre `idle` after that frame: the opening view is fully drawn. |
| `zoom_transition_ms` | Starting from z7 over Utrecht (5.12E 52.09N, the h81 band, fully drawn), time from `map.jumpTo` to z10.2 (the h1 band) until the first `idle` at which the h1 fill layers render at least one feature. |
| `zoom_transition_own_data_bytes` | Our own data bytes downloaded during that transition. |
| `layer_switch_ms` | Starting at z10.2, time from setting the hash to another layer (`income`) until the next `idle` after the app handled the `hashchange`. |
| `layer_switch_z7_ms` | The same at z7 over Utrecht, switching to a third layer (`woz`). Every h81 tile is already cached here. |
| `bytes_own_data_first_paint` and `requests_first_paint` | Bytes transferred (body plus headers) and request count for requests to our `/data/` that started before the first hex frame. |
| `bytes_app_first_paint` | The same for the rest of our origin: HTML, JS, CSS and images. |
| `bytes_basemap_first_paint` and `requests_basemap_first_paint` | The same for `tiles.openfreemap.org`: style, TileJSON, vector tiles, glyphs and sprites. |
| `*_first_idle` | The same counts up to the end of the opening view. |
| `own_data_cache` | Netlify `cache-status` hits and misses over all of our `/data/` responses in the run. |

The summary for each profile holds the median and the `[min, max]` range of every field. The page opens without a hash, as a visitor from a shared root link would. The app then fits the Netherlands, which shows the h81 level at about z6.

## How "first hex" is detected

Three detection methods are supported, in this order:

1. **Mark (exact).** If the page records `performance.mark("nx-first-hex")`, its `startTime` is used, and the method is recorded as `mark`. If the page exposes `window.__nxReady` (a Promise), the script awaits it before reading the result. A later task adds both to the production build.
2. **Render-event poll (production today).** Production builds do not expose the map (`window.__nx` is DEV only). MapLibre's `Map` constructor assigns `this._canvasContextAttributes`, so an init script defines a setter with that name on `Object.prototype`. The setter receives the new map as `this`, stores the value as an own property and removes itself. If `window.__nx` exists (dev builds), that map is used instead. On every MapLibre `render` event, the script runs `queryRenderedFeatures` on our fill layers. The first non-empty result stamps `first_hex_ms`, and the method is recorded as `poll`.
3. **Failure.** If neither the map nor a mark nor `__nxReady` appears within 30 s, the run stops with an error that names the hook. The hook depends on a private MapLibre field, so a MapLibre upgrade can break it. If that happens, find another field that the constructor assigns (search the bundle for `this._` in `class Map`), or rely on the mark.

Error bars:

- **Poll.** The `render` event fires after the frame that drew the hexes, so the stamp is late by at most the rest of that frame plus the query itself. With 4x CPU that is up to about 20 to 40 ms. Before the hexes appear, each frame pays for one viewport query on our layers, which slows the page being measured a little. Treat differences under about 50 ms as noise.
- **Mark.** Exact to the point where the app records it.
- **Run-to-run spread.** On Fast 4G, the spread across 3 cold runs was about 10% for `first_hex_ms`. It was larger for `zoom_transition_ms` (0.67 to 1.76 s), which is dominated by range requests with no edge cache.

## What counts as done for zoom and layer switch

"Next `idle`" only means done while all of the work happens inside MapLibre's tile pipeline. A design that fetches values and calls `setFeatureState`, or builds polygons in a worker and calls `setData`, can let the map go idle before the data lands. The harness therefore keeps waiting for further `idle` events until a check passes:

- **Zoom.** The target level's fill layers (`nx-{fill,nodata,sparse}-h1`) must render at least one feature. If those layer ids no longer exist, it falls back to a plain `idle`.
- **Layer switch.** The `idle` listener is armed inside a `hashchange` listener that is registered after the app's own, so the restyle has already been issued. A page that exposes `window.__nxReady` must also record `performance.mark("nx-layer-applied")` once the new layer's values are applied. The harness waits for an `idle` that comes after a fresh mark, and it ends at the later of the two.

**Contract for later tasks:** expose `window.__nxReady`, mark `nx-first-hex` when the first hexes are drawn, and mark `nx-layer-applied` after every layer's values have been applied to the map.

## Known limitations

- **Workers are not CPU-throttled.** `Emulation.setCPUThrottlingRate` only works on page targets. Chrome 149 answers "Operation is only supported for pages, not workers" for worker targets, and a busy loop in a worker runs at full speed while the main thread is slowed 4x. Work moved into a worker (MapLibre tile parsing today, hex polygon building later) therefore looks faster than it would on a phone. This flatters worker-heavy designs in before/after comparisons. Read worker-heavy gains as an upper bound.
- **The GPU is a desktop GPU.** An Apple M4 through ANGLE/Metal is far faster than a phone GPU. Draw-bound costs are underestimated.
- **The edge cache is not controlled.** The baseline saw 0 cache hits over 21 `/data/` responses per run (`fwd=miss`). That includes `layers.json` and `stats.json`, not only the PMTiles range requests. HTML and JS may be warm after run 1. Compare runs by `own_data_cache` when the edge state matters, for example after a CDN warm-up.
- **Lighthouse misses the map.** Lighthouse's LCP is the page text (LCP = FCP of about 0.8 s), because the WebGL canvas is not an LCP candidate. Its score therefore barely reflects when the hexes appear. `first_hex_ms` is the metric that matters. Lighthouse TBT also depends heavily on host load: an exploratory run on a busy machine scored 72 (TBT 2038 ms) against 100 on a quiet one. The spec's earlier 81 is in that same spread.

## Baseline 2026-12-02 (live, PMTiles build)

`baseline-2026-12-02.json`, medians:

| Metric | Fast 4G (3 runs) | Slow 4G (1 run) |
|---|---|---|
| first_hex_ms | 3893 (3818 to 4247) | 15478 |
| first_idle_ms | 4524 | 17006 |
| zoom_transition_ms (z7 to z10.2) | 910 (671 to 1757) | 2878 |
| zoom transition own data | 174 KB | 174 KB |
| layer_switch_ms (z10.2) | 314 | 318 |
| layer_switch_z7_ms | 315 | 319 |
| own data on first paint | 228 KB in 7 requests (layers.json, stats.json, 5 PMTiles ranges) | same |
| app shell on first paint | 317 KB | same |
| basemap on first paint | 1.54 MB in 15 requests | same |

Lighthouse mobile: median score 100 over 4 runs (TBT 3 to 83 ms, FCP and LCP about 0.8 s, Speed Index about 2.2 s).

Two observations. First, our own data is only 13% of the bytes before first paint, and the basemap (1.54 MB) dominates the Slow 4G first hex. Second, the layer switch is a fixed floor, not CPU work. It takes about 315 ms at z7 and at z10.2, on both networks, and with the CPU at 1x or 4x. A probe saw the hashchange handled after about 8 ms, the first frame after about 15 ms, then about 38 frames until `idle` at about 315 ms. That is MapLibre's default 300 ms paint-property transition (`setPaintProperty` on `fill-color`). A data-layer redesign alone will not move this number. Setting the style `transition` to `{ duration: 0 }` (or a shorter crossfade on purpose) is what removes it.
