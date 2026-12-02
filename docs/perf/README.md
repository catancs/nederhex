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
| `zoom_drawn_ms` | The same zoom, ended at the page's first `performance.mark("nx-drawn")` after the jump: every level drawn on screen has the active layer's values applied and its tiles loaded, and so have the admin outlines. The basemap is not awaited. `null` for a page without the mark (the baseline). |
| `zoom_idle_ms` | Same as `zoom_transition_ms` (kept under both names): the end is the full map `idle`, basemap included. |
| `switch_drawn_ms`, `switch_idle_ms` | The z10.2 layer switch ended at the first `nx-drawn` at or after the fresh `nx-layer-applied`, and at `idle` (same as `layer_switch_ms`). |
| `switch_z7_drawn_ms`, `switch_z7_idle_ms` | The same for the z7 switch (`switch_z7_idle_ms` = `layer_switch_z7_ms`). |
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

Since Task 4 the site also marks `nx-drawn` (detail `{ cause: "zoom" | "move" | "switch", ms }`, `ms` measured by the page from the last camera change or the layer switch) at the first rendered frame after a change in which our hex and admin layers are fully drawn. Opening the site with `?perf=1` shows the same numbers in a small box (first hex, last zoom drawn, last switch drawn).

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

## After: draft deploy 2026-12-02 (split data, feature state)

`after-draft-2026-12-02.json` was measured on the draft deploy https://6b104cebd43a94b30fa6877c--nederhex.netlify.app, with the same harness, cold browser and partly warm edge (see below). Medians are over 3 Fast 4G runs, plus 1 Slow 4G run.

| Metric | Baseline Fast 4G | Draft Fast 4G | Baseline Slow 4G | Draft Slow 4G |
|---|---|---|---|---|
| first_hex_ms | 3893 | **1271** (1247 to 1518) | 15478 | **3434** |
| first_idle_ms | 4524 | 3250 | 17006 | 14366 |
| zoom z7 to z10.2, drawn (`zoom_drawn_ms`) | not measurable | **238** (237 to 323) | not measurable | 799 |
| zoom z7 to z10.2, idle (`zoom_idle_ms` = `zoom_transition_ms`) | 910 (671 to 1757) | 483 (481 to 485) | 2878 | 2409 |
| own data during the zoom | 174 KB | 16.5 KB | 174 KB | 106 KB |
| layer switch at z10.2, drawn (`switch_drawn_ms`) | not measurable | **565** (564 to 879) | not measurable | 1636 |
| layer switch at z10.2, idle (`switch_idle_ms` = `layer_switch_ms`) | 314 | 566 | 318 | 1636 |
| layer switch at z7, drawn / idle | 315 (idle) | 233 / 233 | 319 (idle) | 628 / 628 |
| own data on first paint | 227,739 B in 7 requests | **9,273 B in 8 requests** | 227,795 B in 7 | 9,350 B in 8 |
| app shell on first paint | 317 KB | 303 KB | 317 KB | 303 KB |
| basemap requested before the first hex frame | 1.54 MB in 15 | 126 KB in 3 (one run 1.32 MB in 9) | 1.54 MB in 15 | 126 KB in 3 |
| own data by first idle (includes idle prefetch) | 228 KB in 7 | 226 KB in 18 | 228 KB in 7 | 304 KB in 20 |
| own-data edge cache hits per run | 0 of 21 | 2, 1, 0 of 36 to 40 | 0 of 21 | 4 of 44 |

Lighthouse mobile 13.6.0 (3 runs): median score 97 (87, 99, 97), TBT 188 ms (490, 103, 188), FCP and LCP about 0.95 s, Speed Index about 2.6 s. Baseline: 100 (4 runs), TBT 3 to 83 ms. Lighthouse still does not see the map (LCP is text). The higher TBT is plausibly the idle-time feature-state writes of prefetched levels (tasks of about 100 ms at 4x CPU), but that was not profiled.

Reading the numbers:

- **First screen.** First hexes arrive 3.0x sooner on Fast 4G and 4.5x sooner on Slow 4G. Our own critical-path data is 9.3 KB (budget 40 KB), and the hexes no longer wait for the basemap.
- **Zoom.** The hexes and outlines are fully drawn 238 ms after the jump. The map is idle at 483 ms, after the basemap has finished; the baseline could only measure idle.
- **Layer switch at h1 regressed: 565 ms against 314 ms.** The harness switches right after the zoom settles, before the idle prefetch has reached `values/h1/income.bin`, so the switch waits for that 73 KB file. `.bin` is served as `application/octet-stream`, which Netlify does not compress. A trace on the draft shows where the time goes: hash handling 25 ms; a 120 ms task right after, most likely clearing the 36k h1 states (`clearStates`); waiting for the file to about +300 ms; writing the states 118 ms; then two frames of `updatePaintArrays` of about 50 ms each. Even with 6 s for prefetch, the file was still not in (the prefetch is serial and was still on h9). The z7 switch, where every file is small, is 233 ms against 315 ms.
- **Compressing `.bin`.** A second draft served `.bin` as `application/x-binary`, which Netlify compresses with brotli (h1 values go from 73 KB to 38 KB, h1 ids from 146 KB to 65 KB). Results are in `after-draft-binbr-2026-12-02.json`, 3 Fast 4G runs: first hex 1236 ms, own first-paint data 7.4 KB, zoom drawn 245 ms, switch drawn 506 ms (against 565 ms).
- **Edge cache.** Netlify answers from many cache nodes per point of presence, and each node caches on its own. Even after a full warm-up pass, repeated requests to the same URL hit only about 2 to 3 times in 10. Warming from one client therefore helps little, and the runs above are close to cold-edge numbers.

## After Task 5: fast layer switch (draft deploy 2026-12-02)

`after-t5-2026-12-02.json` was measured on the draft deploy https://6b1061627a3cd64923aac63e--nederhex.netlify.app, built from the Task 5 branch, with the same harness: 3 Fast 4G runs, 1 Slow 4G run, Lighthouse 3 times. The `.bin` files now go out brotli-compressed (`application/x-binary`): h1 income is 16 KB on the wire instead of 73 KB.

| Metric | Baseline (live) | T4 draft | **T5 draft** |
|---|---|---|---|
| layer switch at z10.2, drawn (`switch_drawn_ms`), Fast 4G | 314 (idle) | 565 (564 to 879) | **237 (236 to 405)** |
| layer switch at z10.2, idle, Fast 4G | 314 | 566 | 272 (269 to 282) |
| layer switch at z7, drawn / idle, Fast 4G | 315 (idle) | 233 / 233 | **27 / 42** |
| layer switch at z10.2, drawn, Slow 4G | 318 (idle) | 1636 | **712** |
| layer switch at z7, drawn, Slow 4G | 319 (idle) | 628 | 38 |
| first_hex_ms, Fast 4G | 3893 | 1271 | 1336 (1221 to 1393) |
| zoom z7 to z10.2, drawn, Fast 4G | not measurable | 238 (237 to 323) | 300 (269 to 527) |
| zoom z7 to z10.2, idle, Fast 4G | 910 | 483 | 581 (541 to 611) |
| own data on first paint | 228 KB in 7 | 9.3 KB in 8 | 7.4 KB in 8 |
| own data by first idle | 228 KB in 7 | 226 KB in 18 | 185 KB in 29 |
| Lighthouse mobile score (median) | 100 | 97 | 99 (99, 99, 99) |
| Lighthouse TBT (median) | 3 to 83 | 188 (490, 103, 188) | 107 (109, 107, 93) |

The harness switches about half a second after the zoom settles, before the prefetch can have fetched `values/h1/income.bin` (income is 11th in the layer list), so this is a cold switch: one request (165 ms emulated latency plus about 20 ms transfer) and about 25 ms of main-thread work. With the values already in memory (6 s after load) a switch at z10.5 is drawn in about 50 ms, against 313 to 321 ms before.

Same-server comparison (built locally, served by a static server that brotli-compresses like Netlify, 3 Fast 4G runs each):

| Metric | T4 head | T5 |
|---|---|---|
| switch drawn at z10.2 | 571 (554 to 582) | 238 (235 to 238) |
| switch drawn at z7 | 234 | 46 |
| zoom drawn z7 to z10.2 | 268 (268 to 273) | 268 (268 to 300) |
| Lighthouse TBT (localhost) | not run | 22 (21 to 25), score 100 |

The zoom numbers are the same build for build; the draft's zoom median (300 against 238) is within the run-to-run and edge spread seen before. Its "own data during the zoom" is higher (70 KB against 16.5 KB) because the prefetch of other layers is now in flight during the zoom and is counted.

What changed (see `site/src/map.ts`):

- **No tile re-layout on a switch.** A level's `fill-color` used to be set per layer. It is data-driven (feature state), so each change made MapLibre re-lay out every tile of the source and re-apply all 36k feature states per tile: about 300 ms of the switch even with the values in memory. Each level now has one expression with a branch per layer (`fillColourAll`), picked by a feature state `l`; each branch is exactly the old single-layer expression, so the colours are unchanged. It changes only when statistics arrive (all layers at once, at idle after the first screen).
- **No double write.** A switch no longer clears 36k states before the file arrives. While the file is pending, the level's fill and sparse opacity is dimmed (one camera-only paint change, no re-layout); the values overwrite the old ones on arrival, and a failed load clears the level instead (the `k = -1` writes, never `removeFeatureState`).
- **View first, rest at idle.** h1 and bu (over 5,000 places) write the places in view at once and the rest in idle slices of about 8 ms, cancelled by the next switch. Places that come into view before their turn are written before the frame. The same queue writes prefetched levels at idle, which were 100 ms tasks before.
- **Prefetch order.** Two lanes: the other layers of the levels on screen (layer list order), and the active layer at adjacent and other levels. On a switch that waits for a file, the prefetch pauses and its own requests in flight are aborted, so the file gets the whole connection.

Lighthouse TBT is down from 188 to 107 ms but not below 100. The remaining long tasks (70 to 140 ms, "other", in the bundle) sit around the first map frame and also appear on localhost, where they fall after Lighthouse's TTI. On the draft the idle-time prefetch keeps the network busy longer, so TTI moves past them.

## Production after the performance branch (2026-12-02, medians, 4x CPU)

| Metric | Baseline (PMTiles) | Production now |
|---|---|---|
| first_hex_ms, Fast 4G | 3893 | 1388 |
| first_hex_ms, Slow 4G | 15478 | 3538 |
| zoom drawn / idle, Fast 4G | n/a / 910 | 249 / 532 |
| switch drawn at z10.2, Fast 4G | 314 (idle) | 240 |
| switch drawn at z7, Fast 4G | 315 (idle) | 24 |
| switch drawn at z10.2, Slow 4G | 318 (idle) | 695 (first switch to a layer downloads its file once) |
| own data before first paint | 228 KB / 7 req | 7.4 KB / 8 req |

Raw runs: `after-prod-2026-12-02.json`.
