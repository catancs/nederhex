# Data foundation (synthesis of reports 01 to 05)

Status: proposal, 2026-12-01. Details, URLs and caveats live in the numbered reports.

## Rule: geometry is 2025, each layer carries its own data year

All boundaries are the 2025 CBS edition. Every layer shows its source and reference year in the legend, because years differ by layer.

## Geometry

| Item | Source | Year | Licence | Report |
|---|---|---|---|---|
| Municipalities, wijken, buurten (land-clipped, generalised) | PDOK CBS Gebiedsindelingen `cbsgebiedsindelingen2025.gpkg` | 2025 | CC BY 4.0 (CBS, Kadaster) | 01, 03 |
| Full-detail boundaries (fallback) | CBS `WijkBuurtkaart_2025_v2`, filter `water='NEE'` | 2025 | CC BY 4.0 | 01 |
| Land/water mask for hexes | CBS Bestand Bodemgebruik NBBG2022 | 2022 | free with credit to CBS | 03, 04 |
| Hex grid | own 1 km² hexagons in EPSG:3035 (LAEA Europe, exact equal-area), about 36k cells; drop cells under 5% land with no residents | n/a | n/a | 02, 03 |
| Basemap | OpenFreeMap Positron (no key); fallback self-hosted Protomaps extract | current | ODbL (OSM) | 03 |

Densities always use land area (`oppervlakte_land_in_ha`, or land share from NBBG for hexes), never polygon area.

## Statistics

| Layer | Admin levels source | Hex source | Year | Licence |
|---|---|---|---|---|
| Population, density, sex, age bands, origin | KWB `86165NED` | CBS 100 m grid 2025 v1, gaps filled from 500 m totals | 2025 | CC BY 4.0 |
| Households (size, type) | KWB `86165NED` | 100 m grid | 2025 | CC BY 4.0 |
| Housing: WOZ, owner/rental, build year (pre-1945 share) | KWB `86165NED` | 100 m grid, 500 m fallback for WOZ | 2025 (WOZ per KWB) | CC BY 4.0 |
| Income: avg per inhabitant, % low / high income | CBS income time series on 2025 boundaries (final 2023) | 500 m grid 2023 (rural hexes grey) | 2023 | CC BY 4.0 |
| Inequality (proxy, no small-area Gini exists) | share of residents in national bottom 40% and top 20% | not at hex level | 2023 | CC BY 4.0 |
| Distance to train station and other facilities | KWB `86165NED` | 100 m grid 2024 (2025 v1 lacks distances) | 2024 | CC BY 4.0 |
| Energy: solar panels, homes without gas | KWB `86165NED` | n/a | 2025 | CC BY 4.0 |
| Liveability score | Leefbaarometer 3.0 (buurt/wijk/gemeente) | Leefbaarometer 100 m grid | 2024 | CC0 |

## Physical

| Layer | Source | Year | Licence |
|---|---|---|---|
| Elevation (median, min) and % below NAP, plus share of valid cells | AHN4 DTM 5 m (4.43 GB, 1,381 tiles) | flown 2020 to 2022 | CC0 / CC BY (credit AHN) |
| Land use shares (built-up, agriculture, nature, water) | NBBG2022; CBS ready-made tables per area | 2022 | credit CBS |
| Flood depth / probability (conditional) | LIWO via Rijkswaterstaat; fallback Klimaateffectatlas (CC BY 4.0, request form) | current | LIWO licence unconfirmed |

## Later

RIVM Gezondheidsmonitor per buurt (`50150NED`, 2024 boundaries, needs a crosswalk), Kiesraad 2025 results per polling station (needs an assignment model), LGN2024 crops, AHN5/6 height change, subsidence, peat share, KWB 2026 once filled (re-fetch January 2027).

## Rules for the pipeline

- Replace CBS sentinels (-99997, -99995, and similar) with null before any arithmetic.
- Counts sum; averages and shares are weighted by their denominator. Shares in hexes under about 100 residents are greyed out.
- Medians and minima (elevation) are computed per geometry from the raster, never combined upward.
- Attribution: "Bron: CBS", "CBS, Kadaster" for boundaries, AHN, Leefbaarometer (BZK), OpenStreetMap / OpenFreeMap for the basemap, RIVM if used.
