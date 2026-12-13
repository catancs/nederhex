<h1 align="center">Nederhex</h1>

<p align="center">
  <b>The Netherlands in equal-area hexagons.</b><br/>
  Population, income, housing, elevation, land use and liveability, from the whole country down to the neighbourhood, in Dutch and English.
</p>

<p align="center">
  <a href="https://nederhex.netlify.app"><b>nederhex.netlify.app</b></a> ·
  <a href="https://nederhex.netlify.app/nl/">Nederlands</a> ·
  <a href="docs/ARCHITECTURE.md">Architecture</a> ·
  <a href="#data-sources-and-licences">Sources</a>
</p>

<p align="center">
  <a href="https://nederhex.netlify.app"><img src="docs/media/demo.webp" alt="Zooming from 81 km² to 1 km² hexagons over the Randstad, switching to elevation and liveability, then searching Utrecht" width="880"/></a>
</p>

Andrej Karpathy turned the United States into a strategy game map, and like half the internet I immediately wanted my own country on hexes. The catch is that hexagons are only a fair comparison if every one of them covers the same ground, and on the usual web map they don't (a hexagon in Groningen covers about a tenth less land than one in Limburg). So I drew them in an equal-area projection: every hexagon is exactly 81, 9 or 1 km², and every number inside comes from CBS, AHN or the Leefbaarometer, with its source and year on screen -> once they are all the same size you can simply count them, and half of the country turns out to live on 1,535 of the 36,439 small ones. I dropped the Civ art somewhere along the way (still slightly sad about it), because once the numbers are real, parchment starts to feel like a costume.

Municipalities, districts and neighbourhoods are one toggle away, so the same layer can also be read through the official CBS boundaries, the ones the statistics are actually published in. I am honestly still not sure which of the two views is the fairer picture of a country.

## What you can do

- **Zoom** and the hexagons get finer: 81 km², then 9 km², then 1 km². In **Areas** mode the map shows gemeenten, then wijken, then buurten.
- **Pick one of 21 layers.** The legend is a histogram of every place at the visible level, with the national value marked. Hover a bar to outline those places on the map.
- **Click** a hexagon or area for its card: the value, its rank among its peers and within its province, related numbers, and for a hexagon the gemeente, wijk and buurt it mostly falls in.
- **Search** any gemeente, wijk, buurt or town, with aliases (Den Haag, The Hague, Den Bosch) and spellings without diacritics. Press Enter and the place is selected.
- **Share** the URL: it holds language, layer, mode, selection and map position.

<table>
  <tr>
    <td width="33%"><img src="docs/media/elevation.webp" alt="Median elevation around Rotterdam and the Green Heart in 9 km² hexagons"/></td>
    <td width="33%"><img src="docs/media/areas-income.webp" alt="Average household income by district around Utrecht, with the Utrecht card open"/></td>
    <td width="33%"><img src="docs/media/dutch-liveability.webp" alt="Leefbaarometer liveability around Amsterdam in 1 km² hexagons, Dutch interface"/></td>
  </tr>
  <tr>
    <td align="center"><sub>Median elevation around Rotterdam: the polders are the blue ones</sub></td>
    <td align="center"><sub>Areas mode: household income by district, Utrecht selected</sub></td>
    <td align="center"><sub>Leefbaarometer around Amsterdam, in Dutch</sub></td>
  </tr>
</table>

## Layers

| Layer | Hexagons from | Areas from | Source | Year |
|---|---|---|---|---|
| Residents, population density | 100 m grid, gap-filled from 500 m | KWB | CBS | 2025 |
| Children (0 to 15), aged 65 and over | 100 m grid | KWB | CBS | 2025 |
| Households, average household size, single-person households | 100 m grid | KWB | CBS | 2025 |
| Average WOZ home value | 100 m grid | KWB | CBS | 2025 |
| Homes built before 1945 | 100 m grid | 100 m grid per area | CBS | 2025 |
| Distance to the nearest train station | 100 m grid 2024 | Nabijheid voorzieningen 2025 | CBS | 2024 / 2025 |
| Average standardised household income | 500 m grid | income time series | CBS | 2023 |
| Households in the national bottom 40% and top 20% of income | 500 m grid | KWB 2023 | CBS | 2023 |
| Homes with solar panels, gas-free homes | not available | KWB | CBS | 2025 |
| Median elevation, area below sea level (NAP) | AHN4 5 m raster | AHN4 5 m raster | AHN | 2020 to 2022 |
| Built-up land, agricultural land, forest and nature | NBBG 2022 | NBBG 2022 | CBS, Kadaster | 2022 |
| Leefbaarometer liveability score | 100 m grid | gemeente, wijk, buurt scores | Leefbaarometer (BZK) | 2024 |

Boundaries for every level are the 2025 CBS edition (CBS Gebiedsindelingen, via PDOK).

## How it works

```mermaid
flowchart LR
    A["Open data<br/>CBS · PDOK · AHN · NBBG · Leefbaarometer"] --> B["Python pipeline<br/>download → map to hexagons<br/>and areas → check → export"]
    B --> C["Static data directory<br/>content-hashed binary files"]
    C --> D["Web map<br/>TypeScript · MapLibre GL<br/>hexagons built in a worker"]
```

There is no backend. The pipeline turns about 6.5 GB of official downloads into a 34 MB folder of small binary files, and the site draws them straight from a CDN.

- **Equal-area hexagons.** The grid is a flat-top hexagonal lattice in EPSG:3035 (ETRS89 LAEA Europe), an equal-area projection, so every hexagon of a level has the same true area. Ids are stable axial coordinates (`h1_q_r`).
- **Squares to hexagons.** Each CBS 100 m square goes to the hexagon that holds its centre. Counts are summed; averages and shares are weighted by their own denominator, never averaged as means of means.
- **Gap filling.** CBS suppresses counts below 5 in the 100 m grid. The part of each 500 m total that its 100 m squares do not account for is spread over the suppressed squares, so hexagon population adds up to the national total (checked to within 0.1%).
- **Rasters.** Elevation (AHN4, 5 m) and land use (NBBG, rasterised at 10 m) are read pixel by pixel into per-zone histograms for every level at once, so a median is always a real median and never a median of medians.
- **Areas use official figures.** Gemeente, wijk and buurt values come straight from CBS where CBS publishes them. Only what CBS has no area figure for is computed from the grids and rasters.
- **Honest gaps.** CBS sentinel values become null before any arithmetic. Shares are hidden for places with fewer than 100 residents or 20 homes, and hidden values are drawn hatched, with the card saying why.

[**docs/ARCHITECTURE.md**](docs/ARCHITECTURE.md) has the full picture: every pipeline step, the zonal engine, the binary data format, and how the browser turns 146 KB of hexagon ids into vector tiles on the fly.

## Run it locally

The built data is committed, so the site runs without the pipeline. You need Node 24 and pnpm.

```sh
cd site
pnpm install
pnpm dev          # http://localhost:5173
pnpm test
pnpm build        # static site in site/dist
```

### Rebuild the data

You need Python 3.12 with [uv](https://docs.astral.sh/uv/) and [tippecanoe](https://github.com/felt/tippecanoe) on the PATH.

```sh
cd pipeline
uv sync
uv run pytest -q
uv run nederhex all     # admin, grid, landuse, lbm, elevation, build, checks, export
```

Downloads are cached in `data/raw/` and recorded with their sha256 in a manifest. Expect about 6.5 GB of downloads (11 GB unpacked) and about an hour on a recent laptop, most of it spent on elevation. The result is a new `site/public/data/<hash>/` folder, and `current.json` points the site at it.

## Repository layout

```
layers.json          the layer contract shared by the pipeline and the site
pipeline/nederhex/   data pipeline, one module per step (Python, uv)
site/src/            web map (TypeScript, Vite, MapLibre GL)
site/public/data/    exported data the site serves (committed)
docs/                architecture, research notes, performance runs
netlify.toml         static hosting and cache headers
```

## Data sources and licences

Code is MIT, see [`LICENSE`](LICENSE). Data keeps the licence of its source; please keep this attribution if you reuse the outputs.

| Data | Publisher | Licence |
|---|---|---|
| Kerncijfers wijken en buurten 2025 (`86165NED`) and 2023 (`85618NED`), Nabijheid voorzieningen 2025 (`86270NED`), income time series 2023, Vierkantstatistieken 100 m and 500 m, Gebieden in Nederland 2025 (`86059NED`) | CBS | CC BY 4.0, "Bron: CBS" |
| Gebiedsindelingen 2025 (boundaries) | CBS, Kadaster, via PDOK | CC BY 4.0 |
| Bestand Bodemgebruik 2022 (NBBG2022) | CBS, Kadaster | CC BY 4.0 |
| AHN4 DTM 5 m | Actueel Hoogtebestand Nederland | CC0 1.0, credit "AHN" |
| Leefbaarometer 2024 | Ministerie van BZK | CC0 1.0, credit "Leefbaarometer (BZK)" |
| BAG woonplaatsen (search only) | Kadaster, via PDOK | CC0 1.0 |
| Basemap | © OpenStreetMap contributors (ODbL), © OpenMapTiles, hosted by OpenFreeMap | |

The About page in the app lists every file with its title, year, licence, retrieval date and size, and per-file URLs and checksums are in `/data/<version>/manifest.json`.

## Credits

The idea of an equal-area hexagon map of a country comes from [Hexpaña](https://hexpana.onrender.com/en) and from Andrej Karpathy's [usaciv](https://karpathy.ai/usaciv/). The design, data pipeline and code of Nederhex are my own.
