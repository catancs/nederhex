# Nederhex

The Netherlands as equal-area hexagons. Nederhex is a static, bilingual
(Dutch and English) web map that shows population, households, housing,
income, distance to the train, elevation, land use and liveability for the
whole country, in hexagons of 81, 9 and 1 km². Municipalities (gemeenten),
districts (wijken) and neighbourhoods (buurten) are one toggle away. Every
value is computed from official open data, and every layer names its source
and reference year.

![Population density of the Netherlands in 81 km² hexagons](docs/screenshot.png)

## What you can do

- Pan and zoom: hexagons get finer as you zoom in (81 km², then 9 km², then
  1 km²). In **Areas** mode the map shows gemeenten, then wijken, then buurten.
- Pick a layer. The legend is a histogram of all places at the visible level,
  with the national value marked (a weighted average, or the median for
  elevation; count layers such as residents have no national tick).
- Click a hexagon or area for its card: value, rank among its peers, a few
  related numbers, and for a hexagon the gemeente, wijk and buurt it mostly
  falls in.
- Search any gemeente, wijk, buurt or town (woonplaats), with aliases such as
  Den Haag, The Hague, Den Bosch and spellings without diacritics.
- Share the URL: it holds language, layer, mode, selection and map position.
- The About page lists every source with its title, year, licence, retrieval
  date and download size; per-file URLs and sha256 checksums are in
  `/data/manifest.json`.

## Layers

| Layer | Hexagons | Areas | Source | Year |
|---|---|---|---|---|
| Residents, population density | 100 m grid, gap-filled from 500 m | KWB | CBS | 2025 |
| Children (0 to 15), aged 65 and over | 100 m grid | KWB | CBS | 2025 |
| Households, average household size, single-person households | 100 m grid | KWB | CBS | 2025 |
| Average WOZ home value | 100 m grid | KWB | CBS | 2025 |
| Homes built before 1945 | 100 m grid | 100 m grid per area | CBS | 2025 |
| Distance to the nearest train station | 100 m grid 2024 | Nabijheid voorzieningen 2025 | CBS | 2024 (hex), 2025 (area) |
| Average standardised household income | 500 m grid | income time series | CBS | 2023 |
| Households in the national bottom 40% and top 20% of income (inequality proxy) | 500 m grid | KWB 2023 | CBS | 2023 |
| Homes with solar panels, gas-free homes | not available | KWB | CBS | 2025 |
| Median elevation, area below sea level (NAP) | AHN4 5 m raster | AHN4 5 m raster | AHN | 2020 to 2022 |
| Built-up land, agricultural land, forest and nature | NBBG 2022 | NBBG 2022 | CBS, Kadaster | 2022 |
| Leefbaarometer liveability score | 100 m grid | gemeente, wijk, buurt scores | Leefbaarometer (BZK) | 2024 |

Boundaries for every level are the 2025 CBS edition (CBS Gebiedsindelingen,
via PDOK). The basemap is OpenFreeMap Positron (OpenMapTiles) with OpenStreetMap data.

Source tables and files:

- CBS Kerncijfers wijken en buurten 2025 (`86165NED`) and 2023 (`85618NED`)
- CBS Nabijheid voorzieningen 2025 (`86270NED`)
- CBS Tijdreeks wijken en buurten, inkomen en vermogen (2023, final)
- CBS Vierkantstatistieken: 100 m 2025 v1, 500 m 2025 v1, 100 m 2024 v2, 500 m 2023 (final)
- CBS Gebiedsindelingen 2025 (PDOK)
- CBS Gebieden in Nederland 2025 (`86059NED`), for the province of each gemeente
- CBS Bestand Bodemgebruik 2022 (NBBG2022)
- AHN4 DTM 5 m (Actueel Hoogtebestand Nederland)
- Leefbaarometer 2024 open data (Ministerie van BZK)
- BAG woonplaatsen (Kadaster, PDOK), for search only

## Method notes

- **Equal-area hexagons.** The grid is our own flat-top hexagonal lattice in
  EPSG:3035 (ETRS89 LAEA Europe), an exact equal-area projection, so every
  hexagon of a level has the same true area (81, 9 or 1 km²). Ids are stable
  axial coordinates (`h1_q_r`). A hexagon is kept if at least 5% of it is land
  or anyone lives there.
- **From CBS squares to hexagons.** Each CBS 100 m square is assigned to the
  hexagon that holds its centre. Counts are summed; averages and shares are
  weighted by their own denominator (residents, households or homes), never
  averaged as means of means.
- **Gap filling.** CBS suppresses small counts in the 100 m grid. For each
  500 m square, the part of its published total that its 100 m squares do not
  account for is spread evenly over its suppressed 100 m squares, so hexagon
  population adds up to the national total (checked within 0.1%).
- **Income** at hexagon level comes from the 2023 500 m grid, spread over the
  populated 100 m squares inside each 500 m square. Rural hexagons without a
  published 500 m income are shown as no data.
- **"Very few residents".** A hexagon whose every 100 m square is either
  absent from the grid or suppressed (fewer than 5 residents) has no
  population figure. It gets its own pale class instead of a misleading 0 or
  the no-data hatch.
- **No-data rules.** CBS sentinel values (such as -99997) become null before
  any arithmetic. Shares of residents are hidden where a place has fewer than
  100 residents, shares of homes where it has fewer than 20 homes. Elevation is
  hidden where less than 20% of the place has valid AHN cells. Hidden values
  are drawn hatched grey and the card says why.
- **Land area.** Densities use land area, not total area: the CBS land area for
  gemeenten, wijken and buurten, and the non-water share of NBBG 2022 for
  hexagons.
- **Areas use official figures.** Gemeente, wijk and buurt values come straight
  from the CBS tables where CBS publishes them, so they match CBS. Only values
  CBS has no area figure for (homes built before 1945, elevation, land use) are
  computed from the grids and rasters.
- **Elevation** statistics (median, 10th percentile, share below NAP 0) are
  computed per geometry from the 5 m raster at every level, never combined
  upward.
- **Colour scales** stretch from the 2nd to the 98th percentile of the visible
  level. Elevation uses fixed breaks around NAP 0; the Leefbaarometer uses its
  official classes.

## Repository layout

- `layers.json`: the layer contract shared by the pipeline and the site.
- `pipeline/`: the Python data pipeline (package `nederhex`, Python 3.12, uv).
- `site/`: the web map (TypeScript, Vite, MapLibre GL).
- `site/public/data/`: the built outputs the site reads (committed).
- `data/raw/`, `data/build/`: downloads and intermediate files (not committed).
- `netlify.toml`: static hosting on Netlify.

## Rebuild the data

Needs Python 3.12 with [uv](https://docs.astral.sh/uv/), GDAL-capable wheels
(installed by uv), and [tippecanoe](https://github.com/felt/tippecanoe)
(`tile-join` included) on the PATH.

```sh
cd pipeline
uv sync
uv run pytest -q
uv run nederhex all
```

`nederhex all` runs `admin`, `grid`, `landuse`, `lbm`, `elevation`, `build`,
`checks` and `export` in order; each step can also run on its own
(`uv run nederhex export`). Downloads are cached in `data/raw/` and recorded,
with checksum, in `data/build/manifest.json`; the export fails if a source the
build reads is missing from that manifest.

Rough sizes and times on a recent laptop:

- Downloads: about 6.5 GB (AHN4 DTM 5 m 4.4 GB, NBBG2022 0.9 GB, CBS grids and
  tables, Leefbaarometer 0.5 GB); about 11 GB in `data/raw/` once unpacked.
- First run: about an hour plus download time. Elevation (about 35 minutes,
  most of it hashing the AHN tiles) and land use (about 10 minutes) dominate;
  the other steps take seconds to a few minutes.
- Output: a versioned data directory, about 34 MB in about 6,300 files (see
  below).

### Data format

`export` writes `site/public/data/<hash>/`, named after a hash of its content,
and `site/public/data/current.json` (`{"version", "base"}`), which points the
site at it. Older hash directories are removed. Inside the hash directory,
`index.json` lists every file by a path relative to that directory:

- `hex/<level>.ids.bin`: Int16 LE (q, r) pairs, feature index = position;
  `hex/<level>.sparse.bin`: bitset of "very few residents" hexes.
- `admin/<level>.ids.json`: CBS codes in index order.
- `values/<level>/<layer>.bin`: one Uint16 LE per feature (65535 = null),
  value = offset + code * step with offset and step in `index.json`
  (Uint32 for exact counts).
- `names.json`, `stats/<layer>.json`, `stats.json`, `layers.json`,
  `search.json`, `manifest.json`.
- `tiles/{z}/{x}/{y}.pbf`: admin geometry only (uncompressed MVT, feature
  properties `id` and `i`); hex polygons are built in the browser.
- `files.txt`: every file in the directory (read by the site for the admin
  tiles and by `scripts/warm-cdn.mjs`).

Files under a hash directory never change, so they are cached for a year;
`current.json` is cached for 60 s (`netlify.toml`). The `.bin` files are
served as `application/x-binary`, which Netlify brotli-compresses
(`application/octet-stream` would go out uncompressed).

Warming the CDN edge with `scripts/warm-cdn.mjs` is optional and not part of a
deploy. It helps little, since Netlify's edge has many independent cache nodes
and the script only reaches the nearest one. If you do run it, keep it gentle:
`node scripts/warm-cdn.mjs --base <site url>` warms only the first-visit subset
(about 170 files) at concurrency 4. `--base` has no default, `--all` warms
every file, and the run aborts after 10 failures in a row. On 2026-12-02 a run
over all 6,335 files at concurrency 16 got this machine's IP blocked from
`*.netlify.app`, production included, for about 25 minutes.

## Run the site

```sh
cd site
pnpm install
pnpm dev          # http://localhost:5173
pnpm test         # vitest
pnpm build        # static site in site/dist
pnpm preview      # serve the build
```

The site is fully static: any host that serves `site/dist` works.
`?perf=1` shows a small box with the app's own timings (first hexes drawn,
last zoom and layer switch drawn); see `docs/perf/README.md`.

## Licence

Code: MIT, see `LICENSE`.

Data keeps the licence of its source. Please keep this attribution when you
reuse the outputs:

- CBS (Centraal Bureau voor de Statistiek): CC BY 4.0. "Bron: CBS".
- Boundaries: CBS and Kadaster, via PDOK: CC BY 4.0.
- NBBG2022 land use: CBS, Kadaster: CC BY 4.0.
- AHN (Actueel Hoogtebestand Nederland): CC0 1.0, credit "AHN".
- Leefbaarometer 2024: Ministerie van Binnenlandse Zaken en
  Koninkrijksrelaties: CC0 1.0, credit "Leefbaarometer (BZK)".
- BAG woonplaatsen: Kadaster, via PDOK: CC0 1.0.
- Basemap: © OpenStreetMap contributors (ODbL), © OpenMapTiles, tiles and style
  hosted by OpenFreeMap.

## Credits

The idea of an equal-area hexagon map of a country comes from
[Hexpaña](https://hexpana.onrender.com/en) and from Andrej Karpathy's
[usaciv](https://karpathy.ai/usaciv/). The design, data pipeline and code of
Nederhex are our own.
