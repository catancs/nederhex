# Architecture

Nederhex has two halves that meet in one folder of static files.
A Python **pipeline** downloads official open data, maps it onto equal-area hexagons and onto the municipality, district and neighbourhood boundaries, and exports a compact, content-hashed data directory.
A TypeScript **site** reads that directory and draws it with MapLibre GL.
No server, no database and no API run at request time: the whole product is files on a CDN.

```mermaid
flowchart LR
    subgraph sources["Open data sources"]
        CBS["CBS<br/>KWB tables · 100 m / 500 m grids<br/>Nabijheid · income series"]
        PDOK["PDOK<br/>boundaries 2025 · BAG woonplaatsen"]
        AHN["AHN4<br/>5 m elevation (1,381 tiles)"]
        NBBG["CBS / Kadaster<br/>NBBG 2022 land use"]
        LBM["Leefbaarometer 2024"]
    end

    subgraph pipeline["pipeline/  (Python 3.12, uv)"]
        DL["download<br/>sha256 + manifest"]
        STEPS["admin · grid · landuse<br/>lbm · elevation"]
        BUILD["build<br/>join, derive, no-data rules"]
        CHECKS["checks<br/>real-data invariants"]
        EXPORT["export<br/>quantise, tile, hash"]
    end

    CONTRACT[("layers.json<br/>shared contract")]
    DATA[("site/public/data/&lt;hash&gt;/<br/>~34 MB, ~6,300 files")]

    subgraph site["site/  (TypeScript, Vite, MapLibre)"]
        STORE["data store<br/>fetch once, decode"]
        WORKER["geometry worker<br/>hex polygons → MVT"]
        MAP["map + panel"]
    end

    sources --> DL --> STEPS --> BUILD --> CHECKS --> EXPORT --> DATA
    CONTRACT -.-> BUILD
    CONTRACT -.-> EXPORT
    CONTRACT -.-> MAP
    DATA -->|Netlify CDN| STORE --> WORKER --> MAP
```

## Repository map

| Path | What lives there |
|---|---|
| `layers.json` | The layer contract: every layer's id, labels (nl/en), unit, source, year, levels and colour scale. Read by the pipeline and the site, and tested from both sides. |
| `pipeline/nederhex/` | One module per pipeline step, plus the shared engines `hexgrid.py`, `zonal.py`, `packing.py`, `sentinels.py`. |
| `pipeline/tests/` | pytest suite, runs on synthetic fixtures (no downloads needed). |
| `site/src/` | The web map. `data/` holds the store, the binary decoders and the hex geometry worker; `panel/` and `ui/` the interface; `i18n/` the Dutch and English strings. |
| `site/public/data/` | The exported data the site serves (committed, so a deploy is only a Vite build). |
| `site/fixture/` | A tiny real export used by `pnpm dev:fixture` and the tests. |
| `docs/research/` | The research notes the method is based on: CBS tables, grid statistics, geometry and basemap, elevation and land use, prior art. |
| `docs/perf/` | The performance harness notes and measured runs. |

## The pipeline

`uv run nederhex all` runs eight steps in order. Each step is a module that registers its own subcommand (`cli.py` discovers them), reads from `data/raw/` or `data/build/`, and writes Parquet to `data/build/`. Each step can also run alone (`uv run nederhex elevation`).

```mermaid
flowchart TD
    admin["<b>admin</b><br/>boundaries, hierarchy, KWB figures,<br/>income, train distance, province"]
    grid["<b>grid</b><br/>CBS 100 m / 500 m squares → hexes<br/>(gap filling, weighted means)"]
    landuse["<b>landuse</b><br/>NBBG 2022 rasterised at 10 m<br/>→ land share + land-use shares"]
    lbm["<b>lbm</b><br/>Leefbaarometer 100 m scores<br/>→ population-weighted per hex"]
    elevation["<b>elevation</b><br/>AHN4 5 m → 0.1 m histograms<br/>→ median, p10, % below NAP"]
    build["<b>build</b><br/>join per level, derive shares and<br/>density, apply no-data rules"]
    checks["<b>checks</b><br/>population totals, land totals,<br/>known places (Zuidplas, Urk, …)"]
    export["<b>export</b><br/>binary values, stats, search,<br/>admin vector tiles, hash dir"]

    admin --> grid
    admin --> landuse
    admin --> elevation
    grid --> lbm
    admin --> build
    grid --> build
    landuse --> build
    lbm --> build
    elevation --> build
    build --> checks --> export
```

### Ingestion

Every download goes through `download.py`: it streams the file to `data/raw/`, hashes it with sha256 and records the URL, size, checksum and retrieval date in `data/build/manifest.json`. A cached file is not fetched again. `export` refuses to run if a source the build read is missing from the manifest, and the manifest ships with the data, so the About page can show every source with its title, year, licence and size.

| Source | Read by | Notes |
|---|---|---|
| CBS Kerncijfers wijken en buurten 2025 (`86165NED`), 2023 (`85618NED`) | `admin` | OData feed, paged, pivoted to one row per area |
| CBS Nabijheid voorzieningen 2025 (`86270NED`) | `admin` | falls back to 2024 (`86134NED`) if a column is empty |
| CBS income time series 2023 (XLSX) | `admin` | already on 2025 boundaries |
| CBS Vierkantstatistieken 100 m and 500 m (2023, 2024, 2025) | `grid`, `admin`, `lbm` | GeoPackages |
| CBS Gebiedsindelingen 2025 (PDOK) | `admin` | generalised polygons for output, full polygons for point-in-polygon |
| CBS Gebieden in Nederland 2025 (`86059NED`) | `admin` | province of each gemeente |
| NBBG 2022 | `landuse` | 0.9 GB GeoPackage |
| AHN4 DTM 5 m | `elevation` | 1,381 zipped GeoTIFFs, 4.4 GB, checked against the portal index |
| Leefbaarometer 2024 | `lbm` | CC0 CSVs on the CBS 100 m grid ids |
| BAG woonplaatsen (PDOK WFS) | `export` | search only; skipped with a warning if PDOK is down |

CBS marks suppressed or missing figures with negative sentinels (`-99997`, `-99995`, …). `sentinels.py` turns every one of them into null before any arithmetic, because a single `-99997` summed into a hexagon would quietly ruin it.

### The hexagon grid

The grid in `hexgrid.py` is our own flat-top axial lattice in **EPSG:3035** (ETRS89 LAEA Europe). That projection preserves area exactly, so a hexagon with circumradius

```
s = sqrt(2 · A / (3 · √3))        A = 81, 9 or 1 km²
```

covers the same true area wherever it sits in the country. Hexagon `(q, r)` has its centre at `x = 1.5 · s · q`, `y = √3 · s · (r + q/2)`, with the origin at (0, 0) of the projection, so ids such as `h1_1414_293` are stable across rebuilds and can be put in a URL. A hexagon is kept if at least 5% of it is land or anyone lives there.

| Level | Hexagon area | Hexagons | Shown at zoom |
|---|---|---|---|
| `h81` | 81 km² | 549 | below 7.5 |
| `h9` | 9 km² | 4,311 | 7.5 to 10 |
| `h1` | 1 km² | 36,439 | 10 and above |
| `gm` | gemeenten | 342 | Areas mode |
| `wk` | wijken | 3,423 | Areas mode |
| `bu` | buurten | 14,729 | Areas mode |

### How data lands in a hexagon

Three kinds of input need three different ways onto the hexagons.

```mermaid
flowchart LR
    subgraph squares["Square statistics (CBS grids)"]
        S1["100 m square"] -->|"centroid → axial round"| H1["hexagon"]
    end
    subgraph rasters["Rasters (AHN, NBBG)"]
        P1["pixel"] -->|"pixel centre → zone id<br/>per level, in one pass"| ACC["mergeable histogram<br/>or category counter"]
    end
    subgraph scores["Scores on the grid (Leefbaarometer)"]
        L1["100 m score"] -->|"joined by square id,<br/>weighted by residents"| H2["hexagon"]
    end
```

**Square statistics** (`gridstats.py`). Each CBS 100 m square goes to the hexagon that contains its centre. Counts are summed. Averages and shares are weighted by their own denominator (residents, households or homes), never averaged as means of means. CBS suppresses counts below 5 in the 100 m grid, so before summing, the part of each 500 m square's published total that its 100 m children do not account for is spread evenly over its suppressed children. The result is that hexagon population adds up to the national total, and `checks` fails the build if it is off by more than 0.1%. Income only exists in the 500 m grid, so it is spread over the populated 100 m squares inside each 500 m square first.

**Rasters** (`zonal.py`, used by `elevation.py` and `landuse.py`). A raster window is read, and `ZoneIndex` gives every pixel its zone at every level at once: the hexagon from the pixel centre in EPSG:3035, and the buurt (hence wijk and gemeente) from the buurt polygon under it. Per zone, `HistAccumulator` collects a 0.1 m elevation histogram and `CategoryAccumulator` collects land-use pixel counts. Both are picklable and `merge()`-able, so windows run in a multiprocessing pool and their partial results are combined afterwards. Medians and percentiles come from the final histogram of each zone, never from combining the medians of smaller zones.

**Scores on the grid** (`leefbaarometer.py`). Leefbaarometer cells use the same ids as the CBS 100 m grid, so they are joined by id to that grid's (gap-filled) population and averaged per hexagon, weighted by residents.

### Areas use official figures

For gemeenten, wijken and buurten, Nederhex shows CBS's own published values wherever CBS publishes them, so the numbers match CBS exactly. Only what CBS has no area figure for (homes built before 1945, elevation, land use) is computed from the grids and rasters, with the same engines as above.

### Build and no-data rules

`build.py` joins every input per level, derives shares and densities, and applies the rules that decide when a number is too thin to show:

- shares of residents are hidden below 100 residents, shares of homes below 20 homes;
- elevation is hidden where less than 20% of the place has valid AHN cells (the DTM is empty under buildings and water);
- densities use land area, not total area: CBS land area for areas, the non-water share of NBBG 2022 for hexagons;
- a hexagon whose every 100 m square is suppressed or absent gets the class "very few residents" instead of a misleading zero.

`checks.py` then tests the real output against known facts: national population within 0.1% of the grid total, buurt populations summing to their gemeente (within 1% for at least 95% of gemeenten), hexagon land area matching gemeente land area (within 0.5%), 25.5% to 27% of the land below NAP, and a Zuidplas hexagon with a median below −4 m.

## The data format

`export` writes `site/public/data/<hash>/`, where `<hash>` is the first 10 hex characters of a sha256 over every file in it, and `site/public/data/current.json`, which points the site at it. Older hash directories are removed.

```
site/public/data/
├── current.json                  {"version": "91e5f3b531", "base": "data/91e5f3b531/"}
└── 91e5f3b531/
    ├── index.json                levels, file paths, quantisation offset and step per layer
    ├── hex/<level>.ids.bin       Int16 LE (q, r) pairs; feature index = position
    ├── hex/<level>.sparse.bin    bitset of "very few residents" hexagons
    ├── admin/<level>.ids.json    CBS codes in index order
    ├── values/<level>/<layer>.bin  one Uint16 LE per feature, 65535 = null
    ├── stats/<layer>.json        p2, p98, national value, 30-bin histogram, extremes
    ├── names.json                gemeente / wijk / buurt membership of every feature
    ├── search.json               gemeenten, wijken, buurten, woonplaatsen, aliases
    ├── tiles/{z}/{x}/{y}.pbf     admin boundaries only (MVT)
    ├── manifest.json · layers.json · files.txt
```

A value is stored as `offset + code · step`, with the step set to the rounding the layer is displayed at, so decoding is exact. Counts at coarse levels that do not fit in 65,534 steps use Uint32 instead. Hexagon *geometry* is not shipped at all: it is a pure function of `(q, r)`, so the browser rebuilds it. That is why the 1 km² level costs 146 KB of ids instead of several megabytes of polygons.

Because the directory name is a content hash, a file under it never changes, and `netlify.toml` caches it for a year. Only `current.json` is short-lived (60 s), so a new data release shows up within a minute and a visitor never mixes files from two versions. `.bin` files are served as `application/x-binary`, which Netlify brotli-compresses (it leaves `application/octet-stream` alone).

## The site

```mermaid
sequenceDiagram
    participant B as Browser
    participant S as Store (main thread)
    participant W as Geometry worker
    participant M as MapLibre

    B->>S: data/current.json → index.json
    S->>S: fetch ids, values, stats for the first screen (preloaded in index.html)
    S->>W: prepare(level, Int16 ids)
    M->>W: nxhex://h9/{z}/{x}/{y}
    W-->>M: MVT tile built on the fly (id = feature index)
    S->>M: feature state per index (value class), in idle-time chunks
    Note over S: idle: prefetch other layers,<br/>then neighbouring zoom levels
```

- **Store** (`data/store.ts`). Fetches every file at most once, shares in-flight requests, retries failures, and resolves all paths against the hash directory.
- **Hexagons as on-demand vector tiles** (`data/hextiles.ts`, `data/hexgeom.worker.ts`). A custom MapLibre protocol `nxhex://` answers tile requests from a worker that builds the hexagon polygons from the id list and encodes them as Mapbox Vector Tiles. The main thread never holds or serialises polygons; it only relays an `ArrayBuffer` per tile.
- **Colour through feature state.** Tiles carry only the feature index. Colours are written as MapLibre feature state, and `writeQueue.ts` writes the indices on screen first and the rest in roughly 8 ms idle slices, so writing 36k states does not freeze a phone.
- **Prefetch** (`prefetchPlan.ts`). After the first screen, two idle lanes fetch the other layers at the visible level (a layer switch is the most common action) and the active layer at the neighbouring zoom levels.
- **Admin boundaries** come from the static tiles in the data directory (`adminTiles.ts`), using `files.txt` to skip tiles that were never written.
- **State in the URL** (`urlstate.ts`). `#lang/layer/mode/level/id/z/lat/lon`: every part is validated on its own, so a broken link still opens a usable map.
- **Bilingual.** All strings live in `i18n/nl.json` and `i18n/en.json`; layer labels come from the contract.

## Testing

| Where | Command | Covers |
|---|---|---|
| `pipeline/` | `uv run pytest -q` | hex maths, gap filling, zonal accumulators, packing round-trips, export layout, the `layers.json` contract |
| `pipeline/` | `uv run nederhex checks` | invariants on the real build (needs the data) |
| `site/` | `pnpm test` | decoders against fixtures, URL state, search normalisation, ranking, legend, write queue, prefetch plan |
| `site/` | `node scripts/perf.mjs` | cold-cache phone timings and Lighthouse (see `docs/perf/README.md`) |

The site tests run against `site/src/test-fixtures/` and `site/fixture/`, which are small real exports, so the binary format is tested end to end without the 11 GB of raw data.

## Operating notes

- **Rebuild time.** About an hour plus download time on a recent laptop. Elevation (about 35 minutes, most of it hashing AHN tiles) and land use (about 10 minutes) dominate.
- **Disk.** About 6.5 GB of downloads and about 11 GB in `data/raw/` once unpacked.
- **CDN warm-up** (`scripts/warm-cdn.mjs`) is optional and helps little, since Netlify's edge has many independent cache nodes. If you run it, keep it gentle (the default first-visit subset at concurrency 4): an aggressive run over all files once got the machine's IP temporarily blocked from `*.netlify.app`.
- **`?perf=1`** on the live site shows the app's own timings (first hexes drawn, last zoom and layer switch).
