#!/usr/bin/env node
// Cold-cache performance measurement for Nederhex.
//
//   node site/scripts/perf.mjs --url https://nederhex.netlify.app --out docs/perf/x.json [--runs 3] [--slow-runs 1] [--slow] [--lighthouse [--lighthouse-runs 3]]
//
// Each run opens a fresh browser context (empty cache), emulates a mid-range
// phone (412x823, DPR 1.75, touch), throttles the CPU 4x and the network (Fast
// 4G by default, Slow 4G with --slow or for the --slow-runs runs), then times:
//   first_hex_ms        navigation start to the first frame that draws our hex fill
//   first_idle_ms       navigation start to the first map "idle" after that frame
//   zoom_transition_ms  jumpTo z7 -> z10.2 over Utrecht (h81 band to h1 band) to the next "idle"
//   layer_switch_ms     hash change to another layer (at z10.2) to the next "idle"
//   layer_switch_z7_ms  hash change to a third layer back at z7 to the next "idle"
//   zoom_drawn_ms, switch_drawn_ms, switch_z7_drawn_ms
//                       the same interactions, ended at the page's performance.mark
//                       "nx-drawn" (our hex and admin layers fully drawn, basemap
//                       not awaited); null when the page emits no such mark.
//                       zoom_idle_ms, switch_idle_ms and switch_z7_idle_ms repeat
//                       the "idle" ends under clearer names.
// and counts bytes and requests up to the first hex frame, split into our own
// data (/data/), our app shell (html, js, css, fonts, images on our origin) and
// the basemap (openfreemap). See docs/perf/README.md for the method.

import { chromium } from "playwright";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";

// ---------- options ----------
const argv = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : dflt;
};
const flag = (name) => argv.includes(`--${name}`);
const URL_ARG = opt("url", "https://nederhex.netlify.app/");
const OUT = opt("out", null);
const SLOW_ONLY = flag("slow");
const RUNS = Number(opt("runs", SLOW_ONLY ? "0" : "3"));
const SLOW_RUNS = Number(opt("slow-runs", SLOW_ONLY ? "1" : "0"));
const LIGHTHOUSE = flag("lighthouse");
const LIGHTHOUSE_RUNS = Number(opt("lighthouse-runs", "1"));
const HEADED = flag("headed");
const TIMEOUT_MS = Number(opt("timeout", "120000"));

// ---------- profiles ----------
// Chrome DevTools presets (the same numbers Lighthouse uses for its "devtools"
// throttling of Slow 4G): throughput * 0.9, latency = RTT * factor, applied
// per request by Network.emulateNetworkConditions.
const kbps = (k) => (k * 1000) / 8; // bytes per second
const NETWORK = {
  fast4g: { label: "Fast 4G", latency: 165, downloadThroughput: kbps(9000) * 0.9, uploadThroughput: kbps(1500) * 0.9 },
  slow4g: { label: "Slow 4G", latency: 562.5, downloadThroughput: kbps(1600) * 0.9, uploadThroughput: kbps(750) * 0.9 },
};
const CPU_RATE = 4;
const DEVICE = {
  viewport: { width: 412, height: 823 },
  deviceScaleFactor: 1.75,
  isMobile: true,
  hasTouch: true,
  locale: "en-US",
  userAgent:
    "Mozilla/5.0 (Linux; Android 11; moto g power (2022)) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36",
};
// WebGL on macOS headless Chromium: hardware GPU through ANGLE/Metal.
const CHROME_ARGS = ["--enable-gpu", "--use-angle=metal", "--ignore-gpu-blocklist", "--enable-webgl"];

const UTRECHT = { lon: 5.12, lat: 52.09 };
const LEVELS = ["h81", "h9", "h1", "gm", "wk", "bu"];
const SWITCH_LAYER = "income"; // at z10.2
const SWITCH_LAYER_Z7 = "woz"; // back at z7

// ---------- page instrumentation (runs before any page script) ----------
// Production builds do not expose the MapLibre map. MapLibre's Map constructor
// assigns `this._canvasContextAttributes`; a setter on Object.prototype for that
// name sees the new map as `this`, keeps the value as an own property and
// remembers the map. The hook is removed after the first capture.
function instrument(levels) {
  const w = window;
  w.__perf = { map: null, firstHex: null, firstHexMethod: null, firstIdle: null, renders: 0 };
  const KEY = "_canvasContextAttributes";
  Object.defineProperty(Object.prototype, KEY, {
    configurable: true,
    set(v) {
      Object.defineProperty(this, KEY, { value: v, writable: true, configurable: true, enumerable: true });
      if (!w.__perf.map && this && typeof this.jumpTo === "function" && typeof this.queryRenderedFeatures === "function") {
        w.__perf.map = this;
        delete Object.prototype[KEY];
        onMap(this);
      }
    },
    get() {
      return undefined;
    },
  });
  // a page that exposes the map itself (dev builds) needs no hook
  const poll = setInterval(() => {
    if (!w.__perf.map && w.__nx && typeof w.__nx.jumpTo === "function") {
      w.__perf.map = w.__nx;
      onMap(w.__nx);
    }
    if (w.__perf.map) clearInterval(poll);
  }, 20);

  function fillLayers(map) {
    const out = [];
    for (const l of levels) for (const k of ["fill", "nodata", "sparse"]) if (map.getLayer(`nx-${k}-${l}`)) out.push(`nx-${k}-${l}`);
    return out;
  }
  function onMap(map) {
    const onRender = () => {
      w.__perf.renders++;
      if (w.__perf.firstHex !== null) return;
      const layers = fillLayers(map);
      if (!layers.length) return;
      let n = 0;
      try {
        n = map.queryRenderedFeatures({ layers }).length;
      } catch {
        n = 0;
      }
      if (n > 0) {
        w.__perf.firstHex = performance.now();
        w.__perf.firstHexMethod = "poll";
        w.__perf.firstHexFeatures = n;
        map.off("render", onRender);
        map.once("idle", () => {
          w.__perf.firstIdle = performance.now();
        });
      }
    };
    map.on("render", onRender);
  }
}

// ---------- helpers ----------
const median = (xs) => {
  const v = xs.filter((x) => typeof x === "number" && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};
const round = (x) => (typeof x === "number" ? Math.round(x) : x);

function classify(url, origin) {
  const u = new URL(url);
  if (u.origin === origin && u.pathname.startsWith("/data/")) return "own_data";
  if (u.origin === origin) return "own_app";
  if (u.hostname.endsWith("openfreemap.org")) return "basemap";
  return "other";
}

async function measure(browser, profileName, runIndex) {
  const profile = NETWORK[profileName];
  const context = await browser.newContext(DEVICE);
  await context.addInitScript(instrument, LEVELS);
  const page = await context.newPage();
  const origin = new URL(URL_ARG).origin;

  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: false });
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: profile.latency,
    downloadThroughput: profile.downloadThroughput,
    uploadThroughput: profile.uploadThroughput,
  });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_RATE });

  // Playwright reports requests from the page and its dedicated workers.
  const requests = [];
  const pending = [];
  context.on("requestfinished", (req) => {
    pending.push(
      Promise.all([req.sizes(), req.response()]).then(
        async ([s, res]) => {
          const t = req.timing();
          const h = res ? await res.allHeaders() : {};
          requests.push({
            url: req.url(),
            kind: classify(req.url(), origin),
            start: t.startTime, // epoch ms
            end: t.startTime + Math.max(0, t.responseEnd),
            bytes: s.responseBodySize + s.responseHeadersSize,
            cache: /hit/i.test(h["cache-status"] ?? "") ? "hit" : h["cache-status"] ? "miss" : null,
          });
        },
        () => {},
      ),
    );
  });
  const failed = [];
  context.on("requestfailed", (req) => failed.push({ url: req.url(), error: req.failure()?.errorText }));

  const t = (ms) => Math.min(ms, TIMEOUT_MS);
  await page.goto(URL_ARG, { waitUntil: "commit", timeout: TIMEOUT_MS });

  // fail fast when neither the mark nor the map hook is available
  await page
    .waitForFunction(() => window.__perf.map || window.__nxReady || performance.getEntriesByName("nx-first-hex").length > 0, null, {
      timeout: 30000,
      polling: 50,
    })
    .catch(() => {
      throw new Error(
        "no MapLibre map captured within 30 s and no nx-first-hex mark / window.__nxReady: the _canvasContextAttributes hook " +
          "may no longer match this MapLibre version (see docs/perf/README.md)",
      );
    });

  // optional production hook (added in a later task): window.__nxReady and
  // performance.mark("nx-first-hex"); otherwise the render-event poll above.
  await page.waitForFunction(
    () => {
      const p = window.__perf;
      return p.firstHex !== null || performance.getEntriesByName("nx-first-hex").length > 0;
    },
    null,
    { timeout: t(TIMEOUT_MS), polling: 50 },
  );
  await page.evaluate(async () => {
    if (window.__nxReady && typeof window.__nxReady.then === "function") await window.__nxReady;
  });
  const first = await page.evaluate(() => {
    const m = performance.getEntriesByName("nx-first-hex")[0];
    const p = window.__perf;
    return {
      timeOrigin: performance.timeOrigin,
      mark: m ? m.startTime : null,
      poll: p.firstHex,
      features: p.firstHexFeatures ?? null,
      mapFound: !!p.map,
      webgl: (() => {
        const c = document.createElement("canvas").getContext("webgl2");
        const e = c && c.getExtension("WEBGL_debug_renderer_info");
        return e ? c.getParameter(e.UNMASKED_RENDERER_WEBGL) : null;
      })(),
    };
  });
  const firstHexMs = first.mark ?? first.poll;
  const firstHexMethod = first.mark !== null ? "mark" : "poll";

  // fully drawn opening view
  await page.waitForFunction(() => window.__perf.firstIdle !== null || (window.__perf.map && window.__perf.map.loaded()), null, {
    timeout: t(TIMEOUT_MS),
    polling: 50,
  });
  const firstIdle = await page.evaluate(() => window.__perf.firstIdle ?? performance.now());
  await Promise.all(pending.splice(0));
  const cutoff = first.timeOrigin + firstHexMs;
  const sum = (kind, pred) => {
    const rs = requests.filter((r) => r.kind === kind && pred(r));
    return { bytes: rs.reduce((a, r) => a + r.bytes, 0), requests: rs.length };
  };
  const beforeHex = (r) => r.start <= cutoff;
  const ownFirst = sum("own_data", beforeHex);
  const appFirst = sum("own_app", beforeHex);
  const baseFirst = sum("basemap", beforeHex);
  const ownIdle = sum("own_data", () => true);
  const baseIdle = sum("basemap", () => true);
  const ownDataUrls = requests.filter((r) => r.kind === "own_data" && beforeHex(r)).map((r) => new URL(r.url).pathname);

  // In-page timers. Completion is the first map "idle" that also satisfies a
  // done-check, so a map that idles before late data lands (fetch + setData /
  // setFeatureState designs) is not reported as finished:
  //   zoom: our fill layers of the target hex level render at least one feature
  //   layer switch: the hash change was handled (idle armed inside a hashchange
  //     listener registered after the app's own) and, when the page emits
  //     performance.mark("nx-layer-applied"), that mark exists after t0.
  // Waits for the first "nx-drawn" mark at or after `from` (performance.now
  // units), up to `ms`. Returns its startTime, or null (page without marks).
  const drawnAfter = (from, ms = 15000) =>
    page.evaluate(
      ({ from, ms }) =>
        new Promise((resolve) => {
          const find = () => performance.getEntriesByName("nx-drawn").find((m) => m.startTime >= from);
          const usesMarks = !!window.__nxReady;
          if (!usesMarks) return resolve(null);
          const t0 = performance.now();
          const tick = () => {
            const m = find();
            if (m) return resolve(m.startTime);
            if (performance.now() - t0 > ms) return resolve(null);
            setTimeout(tick, 20);
          };
          tick();
        }),
      { from, ms },
    );
  const zoomTo = (zoom, level) =>
    page.evaluate(
      ({ zoom, level, center, timeout }) =>
        new Promise((resolve, reject) => {
          const map = window.__perf.map;
          const tm = setTimeout(() => reject(new Error("zoom idle timeout")), timeout);
          const layers = () => ["fill", "nodata", "sparse"].map((k) => `nx-${k}-${level}`).filter((id) => map.getLayer(id));
          const drawn = () => {
            const ls = layers();
            if (!ls.length) return true; // layer ids changed: fall back to plain idle
            try {
              return map.queryRenderedFeatures({ layers: ls }).length > 0;
            } catch {
              return true;
            }
          };
          const t0 = performance.now();
          const onIdle = () => {
            if (!drawn()) return map.once("idle", onIdle);
            clearTimeout(tm);
            resolve({ ms: performance.now() - t0, t0 });
          };
          map.once("idle", onIdle);
          map.jumpTo({ center: [center.lon, center.lat], zoom });
        }),
      { zoom, level, center: UTRECHT, timeout: TIMEOUT_MS },
    );
  const switchLayer = (layerId) =>
    page.evaluate(
      ({ layerId, timeout }) =>
        new Promise((resolve, reject) => {
          const map = window.__perf.map;
          const tm = setTimeout(() => reject(new Error("layer switch idle timeout")), timeout);
          // pages that expose window.__nxReady promise to mark nx-layer-applied
          const usesMark = !!window.__nxReady || performance.getEntriesByName("nx-layer-applied").length > 0;
          const t0 = performance.now();
          const applied = () =>
            !usesMark || performance.getEntriesByName("nx-layer-applied").some((m) => m.startTime >= t0);
          const onIdle = () => {
            if (!applied()) return map.once("idle", onIdle);
            clearTimeout(tm);
            const marks = performance.getEntriesByName("nx-layer-applied").filter((m) => m.startTime >= t0);
            const end = Math.max(performance.now(), ...marks.map((m) => m.startTime));
            const applied0 = marks.length ? Math.min(...marks.map((m) => m.startTime)) : t0;
            resolve({ ms: end - t0, t0, from: applied0 });
          };
          window.addEventListener(
            "hashchange",
            () => {
              map.once("idle", onIdle);
              map.triggerRepaint();
            },
            { once: true },
          );
          const parts = location.hash.replace(/^#/, "").split("/");
          if (parts[1] === layerId) return reject(new Error("layer already active"));
          parts[1] = layerId;
          location.hash = "#" + parts.join("/");
        }),
      { layerId, timeout: TIMEOUT_MS },
    );
  const settle = () =>
    page.evaluate(
      () =>
        new Promise((resolve) => {
          const map = window.__perf.map;
          if (map.loaded() && !map.isMoving()) return resolve();
          map.once("idle", () => resolve());
        }),
    );

  let zoomMs = null;
  let switchMs = null;
  let switchZ7Ms = null;
  let zoomDrawnMs = null;
  let switchDrawnMs = null;
  let switchZ7DrawnMs = null;
  const drawnMs = async (r) => {
    const at = await drawnAfter(r.from ?? r.t0);
    return at === null ? null : at - r.t0;
  };
  let interactionError = null;
  let zoomBytes = null;
  try {
    // set up the start of the zoom transition: z7 over Utrecht (h81 band), fully drawn
    await settle();
    await zoomTo(7, "h81");
    await settle();
    await Promise.all(pending.splice(0));
    const before = requests.length;
    const z = await zoomTo(10.2, "h1");
    zoomMs = z.ms;
    zoomDrawnMs = await drawnMs(z);
    await Promise.all(pending.splice(0));
    zoomBytes = requests.slice(before).filter((r) => r.kind === "own_data").reduce((a, r) => a + r.bytes, 0);
    await settle();
    const sw = await switchLayer(SWITCH_LAYER);
    switchMs = sw.ms;
    switchDrawnMs = await drawnMs(sw);
    await settle();
    await zoomTo(7, "h81");
    await settle();
    const sz = await switchLayer(SWITCH_LAYER_Z7);
    switchZ7Ms = sz.ms;
    switchZ7DrawnMs = await drawnMs(sz);
  } catch (e) {
    interactionError = String(e && e.message ? e.message : e);
  }
  const hash = await page.evaluate(() => location.hash);
  await context.close();

  const run = {
    run: runIndex,
    profile: profileName,
    first_hex_ms: round(firstHexMs),
    first_hex_method: firstHexMethod,
    first_hex_features: first.features,
    first_idle_ms: round(firstIdle),
    zoom_transition_ms: round(zoomMs),
    zoom_transition_own_data_bytes: zoomBytes,
    layer_switch_ms: round(switchMs),
    layer_switch_z7_ms: round(switchZ7Ms),
    zoom_drawn_ms: round(zoomDrawnMs),
    zoom_idle_ms: round(zoomMs),
    switch_drawn_ms: round(switchDrawnMs),
    switch_idle_ms: round(switchMs),
    switch_z7_drawn_ms: round(switchZ7DrawnMs),
    switch_z7_idle_ms: round(switchZ7Ms),
    bytes_own_data_first_paint: ownFirst.bytes,
    requests_first_paint: ownFirst.requests,
    bytes_app_first_paint: appFirst.bytes,
    requests_app_first_paint: appFirst.requests,
    bytes_basemap_first_paint: baseFirst.bytes,
    requests_basemap_first_paint: baseFirst.requests,
    bytes_own_data_first_idle: ownIdle.bytes,
    requests_own_data_first_idle: ownIdle.requests,
    bytes_basemap_first_idle: baseIdle.bytes,
    requests_basemap_first_idle: baseIdle.requests,
    own_data_first_paint_paths: ownDataUrls,
    own_data_cache: (() => {
      const rs = requests.filter((r) => r.kind === "own_data");
      return { hit: rs.filter((r) => r.cache === "hit").length, miss: rs.filter((r) => r.cache === "miss").length };
    })(),
    failed_requests: failed.length,
    final_hash: hash,
    webgl_renderer: first.webgl,
    map_found: first.mapFound,
    error: interactionError,
  };
  console.log(
    `[${profileName} #${runIndex}] first_hex ${run.first_hex_ms} ms (${firstHexMethod}), idle ${run.first_idle_ms} ms, ` +
      `zoom drawn/idle ${run.zoom_drawn_ms}/${run.zoom_idle_ms} ms, switch drawn/idle ${run.switch_drawn_ms}/${run.switch_idle_ms} ms, ` +
      `switch z7 drawn/idle ${run.switch_z7_drawn_ms}/${run.switch_z7_idle_ms} ms, ` +
      `own data ${ownFirst.bytes} B / ${ownFirst.requests} req${interactionError ? `, ERROR ${interactionError}` : ""}`,
  );
  return run;
}

function summarise(runs) {
  const keys = [
    "first_hex_ms",
    "first_idle_ms",
    "zoom_transition_ms",
    "zoom_transition_own_data_bytes",
    "layer_switch_ms",
    "layer_switch_z7_ms",
    "zoom_drawn_ms",
    "zoom_idle_ms",
    "switch_drawn_ms",
    "switch_idle_ms",
    "switch_z7_drawn_ms",
    "switch_z7_idle_ms",
    "bytes_own_data_first_paint",
    "requests_first_paint",
    "bytes_app_first_paint",
    "bytes_basemap_first_paint",
    "requests_basemap_first_paint",
    "bytes_own_data_first_idle",
    "requests_own_data_first_idle",
    "bytes_basemap_first_idle",
  ];
  const out = { runs: runs.length };
  for (const k of keys) {
    out[k] = median(runs.map((r) => r[k]));
    const v = runs.map((r) => r[k]).filter((x) => typeof x === "number");
    if (v.length > 1) out[`${k}_range`] = [Math.min(...v), Math.max(...v)];
  }
  return out;
}

function lighthouse(executable, i) {
  const dir = join(tmpdir(), `nx-lh-${process.pid}-${i}`);
  mkdirSync(dir, { recursive: true });
  const out = join(dir, "lh.json");
  const res = spawnSync(
    "npx",
    [
      "-y",
      "lighthouse@13.6.0",
      URL_ARG,
      "--only-categories=performance",
      "--output=json",
      `--output-path=${out}`,
      "--quiet",
      `--chrome-flags=--headless=new ${CHROME_ARGS.join(" ")}`,
    ],
    { env: { ...process.env, CHROME_PATH: executable }, stdio: ["ignore", "inherit", "inherit"] },
  );
  if (res.status !== 0) return { error: `lighthouse exited ${res.status}` };
  const lh = JSON.parse(readFileSync(out, "utf8"));
  const a = lh.audits;
  const ms = (id) => (a[id] ? Math.round(a[id].numericValue) : null);
  const r = {
    version: lh.lighthouseVersion,
    form_factor: lh.configSettings.formFactor,
    throttling_method: lh.configSettings.throttlingMethod,
    throttling: lh.configSettings.throttling,
    score: Math.round(lh.categories.performance.score * 100),
    fcp_ms: ms("first-contentful-paint"),
    lcp_ms: ms("largest-contentful-paint"),
    tbt_ms: ms("total-blocking-time"),
    si_ms: ms("speed-index"),
    cls: a["cumulative-layout-shift"]?.numericValue ?? null,
    total_byte_weight: a["total-byte-weight"]?.numericValue ?? null,
  };
  console.log(`[lighthouse] score ${r.score}, FCP ${r.fcp_ms} ms, LCP ${r.lcp_ms} ms, TBT ${r.tbt_ms} ms, SI ${r.si_ms} ms`);
  return r;
}

// ---------- main ----------
const browser = await chromium.launch({ headless: !HEADED, channel: "chromium", args: CHROME_ARGS });
const result = {
  url: URL_ARG,
  date: new Date().toISOString(),
  tool: "site/scripts/perf.mjs",
  browser: { name: "chromium", version: browser.version(), args: CHROME_ARGS, headless: HEADED ? false : "new" },
  device: { ...DEVICE },
  cpu_throttle: CPU_RATE,
  network_profiles: NETWORK,
  interactions: {
    zoom_transition: { from: { ...UTRECHT, zoom: 7 }, to: { ...UTRECHT, zoom: 10.2 } },
    layer_switch: { layer: SWITCH_LAYER, zoom: 10.2 },
    layer_switch_z7: { layer: SWITCH_LAYER_Z7, zoom: 7 },
  },
  fast4g: null,
  slow4g: null,
  lighthouse: null,
};
try {
  const fast = [];
  for (let i = 1; i <= RUNS; i++) fast.push(await measure(browser, "fast4g", i));
  if (fast.length) result.fast4g = { median: summarise(fast), runs: fast };
  const slow = [];
  for (let i = 1; i <= SLOW_RUNS; i++) slow.push(await measure(browser, "slow4g", i));
  if (slow.length) result.slow4g = { median: summarise(slow), runs: slow };
} finally {
  await browser.close();
}
if (LIGHTHOUSE) {
  const runs = [];
  for (let i = 1; i <= LIGHTHOUSE_RUNS; i++) runs.push(lighthouse(chromium.executablePath(), i));
  const ok = runs.filter((r) => typeof r.score === "number");
  result.lighthouse = {
    median_score: median(ok.map((r) => r.score)),
    median_tbt_ms: median(ok.map((r) => r.tbt_ms)),
    runs,
  };
}

if (result.fast4g) console.log("fast4g median", JSON.stringify(result.fast4g.median));
if (result.slow4g) console.log("slow4g median", JSON.stringify(result.slow4g.median));
if (OUT) {
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(result, null, 2) + "\n");
  console.log(`saved ${OUT}`);
}
