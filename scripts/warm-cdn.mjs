#!/usr/bin/env node
// Warm the CDN edge cache with the current data version.
//
//   node scripts/warm-cdn.mjs --base <site url> [--all | --match REGEX] [--concurrency 4] [--passes 1]
//
// Optional, not a routine deploy step. --base is required (no default, so it
// never hits production by accident).
//
// Reads data/current.json, then index.json and files.txt in the version dir,
// and fetches the listed files once (GET, body read and discarded) with a
// browser-like Accept-Encoding: the edge caches each encoding variant apart,
// so warming the variant phones ask for is what counts. Reports the Netlify
// `cache-status` (hit / miss) per pass. Run it with --passes 2 to see the
// second pass hit. The edge cache is per point of presence: this warms the
// one nearest to where the script runs.
//
// By default it warms only the first-visit subset (FIRST_VISIT below, 168
// files for version ceee6bd5d4): index.json, layers.json, names.json, stats,
// the hex ids and sparse bitsets, the values of the levels drawn first
// (h81, h9, h1, gm) and the low-zoom admin tiles (z4 to z9). current.json is
// fetched first anyway. --match REGEX picks another subset, --all warms every
// file in files.txt.
//
// Careful: all ~6,300 files twice at concurrency 16 from one IP (2026-12-02)
// got that IP's TLS connections to *.netlify.app (production included) refused
// for about 25 minutes (rate limiting). Warming also helps little: Netlify's
// edge has many independent cache nodes. Default concurrency is 4, and the run
// aborts after MAX_CONSECUTIVE_FAILURES failures in a row (connection errors,
// 429 or 5xx).

const argv = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : dflt;
};
const USAGE =
  "usage: node scripts/warm-cdn.mjs --base <site url> [--all | --match REGEX] [--concurrency 4] [--passes 1]";
/** Files a first visit needs (see the header). */
export const FIRST_VISIT = /^(index|layers|names|stats|hex\/|values\/(h81|h9|h1|gm)\/|tiles\/[4-9]\/)/;
const MAX_CONSECUTIVE_FAILURES = 10;
const BASE_ARG = opt("base", null);
const BASE = (BASE_ARG ?? "").replace(/\/+$/, "") + "/";
const CONCURRENCY = Number(opt("concurrency", "4"));
const ALL = argv.includes("--all");
const MATCH = opt("match", null) ? new RegExp(opt("match")) : ALL ? null : FIRST_VISIT;
const PASSES = Number(opt("passes", "1"));
const HEADERS = {
  "accept-encoding": "gzip, deflate, br, zstd",
  "user-agent": "nederhex-warm-cdn",
};

/** "hit", "miss" or "none" from Netlify's Cache-Status header. */
export function cacheState(header) {
  if (!header) return "none";
  return /;\s*hit\b/i.test(header) && !/fwd=miss/i.test(header) ? "hit" : "miss";
}

async function getText(url) {
  const r = await fetch(url, { headers: HEADERS });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.text();
}

class Blocked extends Error {}
let consecutiveFailures = 0;
/** Counts a failed attempt (connection error, 429 or 5xx); throws Blocked after too many in a row. */
function noteFailure() {
  if (++consecutiveFailures >= MAX_CONSECUTIVE_FAILURES)
    throw new Blocked(
      `aborting: ${MAX_CONSECUTIVE_FAILURES} consecutive failures (connection errors, 429 or 5xx). ` +
        `The host may be rate-limiting this IP; stop and wait before trying again.`,
    );
}

const RETRIES = 3;
/** GET with a few retries on network errors, 429 and 5xx (the edge resets some connections under load). */
async function fetchRetry(url) {
  for (let tries = 1; ; tries++) {
    if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) throw new Blocked("aborted");
    let r, body;
    try {
      r = await fetch(url, { headers: HEADERS });
      body = await r.arrayBuffer();
    } catch (e) {
      noteFailure();
      if (tries >= RETRIES) throw e;
      await new Promise((res) => setTimeout(res, 500 * 2 ** (tries - 1)));
      continue;
    }
    if (r.status !== 429 && r.status < 500) {
      consecutiveFailures = 0;
      return { r, body, tries };
    }
    noteFailure();
    if (tries >= RETRIES) return { r, body, tries };
    await new Promise((res) => setTimeout(res, 500 * 2 ** (tries - 1)));
  }
}

async function pass(urls) {
  const counts = { hit: 0, miss: 0, none: 0, failed: 0, retried: 0, bytes: 0 };
  const encodings = {};
  const failures = [];
  let next = 0;
  const t0 = Date.now();
  async function worker() {
    while (next < urls.length) {
      const url = urls[next++];
      try {
        const { r, body, tries } = await fetchRetry(url);
        counts.retried += tries - 1;
        if (!r.ok) {
          counts.failed++;
          failures.push(`${r.status} ${url}`);
          continue;
        }
        counts.bytes += body.byteLength;
        counts[cacheState(r.headers.get("cache-status"))]++;
        const enc = r.headers.get("content-encoding") ?? "identity";
        encodings[enc] = (encodings[enc] ?? 0) + 1;
      } catch (e) {
        if (e instanceof Blocked) throw e;
        counts.failed++;
        failures.push(`${e.message} ${url}`);
      }
    }
  }
  const results = await Promise.allSettled(Array.from({ length: Math.min(CONCURRENCY, urls.length) }, worker));
  const blocked = results.find((x) => x.status === "rejected");
  if (blocked) throw blocked.reason;
  return { ...counts, encodings, seconds: (Date.now() - t0) / 1000, failures: failures.slice(0, 10) };
}

async function main() {
  if (!BASE_ARG) {
    console.error(`--base is required.\n${USAGE}`);
    process.exit(2);
  }
  const current = JSON.parse(await getText(new URL("data/current.json", BASE).href));
  const dir = new URL(current.base, BASE).href; // .../data/<hash>/
  const index = JSON.parse(await getText(new URL("index.json", dir).href));
  if (index.version !== current.version) throw new Error(`index.json version ${index.version} != current ${current.version}`);
  const listed = (await getText(new URL("files.txt", dir).href)).split("\n").map((s) => s.trim()).filter(Boolean);
  const picked = [...new Set(listed)].filter((p) => !MATCH || MATCH.test(p));
  const urls = picked.map((p) => new URL(p, dir).href);
  const subset = ALL && !opt("match", null) ? "all" : opt("match", null) ? "--match" : "first-visit subset";
  console.log(`version ${current.version}: ${urls.length} of ${listed.length} files (${subset}), concurrency ${CONCURRENCY}`);
  const passes = [];
  for (let i = 1; i <= PASSES; i++) {
    const r = await pass(urls);
    passes.push(r);
    const rate = r.hit + r.miss ? ((100 * r.hit) / (r.hit + r.miss)).toFixed(1) : "0";
    console.log(
      `pass ${i}: hit ${r.hit}, miss ${r.miss}, no cache-status ${r.none}, failed ${r.failed}, retries ${r.retried} ` +
        `(${rate}% hits), ${(r.bytes / 1e6).toFixed(1)} MB decoded in ${r.seconds.toFixed(1)} s, encodings ${JSON.stringify(r.encodings)}`,
    );
    for (const f of r.failures) console.log(`  failed: ${f}`);
  }
  if (passes.some((p) => p.failed)) process.exitCode = 1;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(e instanceof Blocked ? 3 : 1);
  });
}
