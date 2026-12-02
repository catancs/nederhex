import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";
import { levelAt } from "./src/bands";
import { DEFAULT_LAYER, DEFAULT_ZOOM } from "./src/urlstate";

// `pnpm dev:fixture` serves the synthetic dev fixture (site/fixture/public,
// written by `pnpm fixture`) instead of the real outputs in site/public/data.
const fixture = process.env.NEDERHEX_FIXTURE === "1";

// Link previews need absolute og:image URLs. Netlify sets URL to the site's
// main address at build time; elsewhere set SITE_URL, or the paths stay relative.
const siteUrl = (process.env.SITE_URL ?? process.env.URL ?? "").replace(/\/$/, "");

/** English meta (index.html) -> Dutch meta for /nl/ (link previews ignore the #hash). */
const NL_META: [string, string][] = [
  ['<html lang="en">', '<html lang="nl">'],
  [
    "The Netherlands in equal-area hexagons: population, income, housing, elevation and more, from the whole country down to the neighbourhood. Every value from official open data.",
    "Nederland in zeshoeken van gelijke oppervlakte: bevolking, inkomen, wonen, hoogte en meer, van heel het land tot op de buurt. Elk getal uit officiële open data.",
  ],
  ["Nederhex: the Netherlands in equal-area hexagons", "Nederhex: Nederland in zeshoeken van gelijke oppervlakte"],
  [
    "Population, income, housing, elevation and more, from the whole country down to the neighbourhood. Every value from official open data.",
    "Bevolking, inkomen, wonen, hoogte en meer, van heel het land tot op de buurt. Elk getal uit officiële open data.",
  ],
  ['content="en_GB"', 'content="nl_NL"'],
  ["Population density of the Netherlands in hexagons of 81 km²", "Bevolkingsdichtheid van Nederland in zeshoeken van 81 km²"],
  ["/og-en.png", "/og-nl.png"],
  [`<meta property="og:url" content="${siteUrl}/" />`, `<meta property="og:url" content="${siteUrl}/nl/" />`],
  ["<title>Nederhex</title>", '<title>Nederhex</title>\n    <meta name="nederhex-lang" content="nl" />'],
];

/**
 * Preloads for the first screen: data/current.json and, in the data version
 * it names, the index, the layer contract and the default layer's stats, ids
 * and values at the opening level. The HTML and the data deploy together, so
 * these name the same version current.json points at; a missing file is left out.
 */
function dataPreloads(publicDir: string): string {
  const cur = resolve(publicDir, "data/current.json");
  if (!existsSync(cur)) return "";
  const { base } = JSON.parse(readFileSync(cur, "utf8")) as { base: string };
  // the app's defaults: the opening layer and the hex level of the opening zoom
  const L = DEFAULT_LAYER;
  const H = levelAt("hexes", DEFAULT_ZOOM);
  const files = [
    "data/current.json",
    ...["index.json", "layers.json", `stats/${L}.json`, `hex/${H}.ids.bin`, `hex/${H}.sparse.bin`, `values/${H}/${L}.bin`].map(
      (f) => `${base}${f}`,
    ),
  ].filter((f) => existsSync(resolve(publicDir, f)));
  return files.map((f) => `<link rel="preload" href="/${f}" as="fetch" crossorigin="anonymous" />`).join("\n    ");
}

function localisedPages(): Plugin {
  let outDir = "dist";
  let publicDir = "public";
  return {
    name: "nederhex-pages",
    configResolved(c) {
      outDir = resolve(c.root, c.build.outDir);
      publicDir = c.publicDir;
    },
    transformIndexHtml: (html) => html.replaceAll("%SITE_URL%", siteUrl).replace("<!--nx-data-preload-->", dataPreloads(publicDir)),
    closeBundle() {
      let html = readFileSync(resolve(outDir, "index.html"), "utf8");
      for (const [en, nl] of NL_META) {
        if (!html.includes(en)) throw new Error(`nederhex-pages: "${en.slice(0, 40)}" not in index.html`);
        html = html.replaceAll(en, nl);
      }
      mkdirSync(resolve(outDir, "nl"), { recursive: true });
      writeFileSync(resolve(outDir, "nl", "index.html"), html);
    },
  };
}

export default defineConfig({
  publicDir: fixture ? "fixture/public" : "public",
  plugins: [localisedPages()],
  build: { target: "es2022", chunkSizeWarningLimit: 1200 },
  test: { environment: "node", include: ["src/**/*.test.ts"] },
});
