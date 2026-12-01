# 02. CBS square grid statistics (vierkantstatistieken) and hexagon aggregation

Research date: 2026-12-01. Scope: CBS "Kaart van 100 meter bij 100 meter met statistieken" and "Kaart van 500 meter bij 500 meter met statistieken", and how to turn them into a national hexagon layer for nl-hexmap.

Legend: **[verified]** means checked on a downloaded file or a primary source page today. **[unverified]** means taken from a search summary or memory and not confirmed.

## TL;DR

- The newest editions are **2025 v1** (published 18 Aug 2026), **2024 v2** (corrected 28 Aug 2026) and **2023 vol** (final). Both 100 m and 500 m are GeoPackages in EPSG:28992. The licence is **CC BY 4.0** and the required credit is "© CBS". [verified]
- **Income does not exist at 100 m** in any recent year. It is only at 500 m: `gemiddeld_inkomen_huishouden`, `percentage_laag_inkomen_huishouden` and `percentage_hoog_inkomen_huishouden`. The latest year with values is **2023 (vol)**, covering 10.7% of 500 m cells and 88% of the population. [verified]
- Counts are rounded to 5 and percentages to 10. Values under 5 (including true zeros) are suppressed as `-99997`. `-99995` means "comes in a later version". [verified]
- 2025 has stricter confidentiality. Roughly 70% of the 100 m cells that had 5 to 9 residents in 2024 are fully suppressed in 2025. In exchange, the 2025 file keeps a row for every suppressed cell, which makes exact gap filling against the 500 m totals possible. [verified]
- Recommendation: a custom equal-area **1 km² hex grid in RD New**, fed by 100 m centroids, with counts gap-filled against 500 m. Income, %low/high income and urbanity come from 500 m. Details are in the [Recommendation](#recommendation) section.

## 1. Editions, download URLs, formats, sizes, CRS, licence

Landing pages:
- 100 m: https://www.cbs.nl/nl-nl/dossier/nederland-regionaal/geografische-data/kaart-van-100-meter-bij-100-meter-met-statistieken
- 500 m: https://www.cbs.nl/nl-nl/dossier/nederland-regionaal/geografische-data/kaart-van-500-meter-bij-500-meter-met-statistieken
- Directory mirror with sizes: https://geodata.cbs.nl/files/Vierkant_statistiek/ (subfolders 2023/, 2024/, 2025/, OGC_API/)
- Methodology (toelichting), 3 Jul 2026: https://dashboards.cbs.nl/longreads/2026/toelichting-postcode-en-vierkantstatistiek-2023-2024-2025/ (PDF: `.../Toelichting-Postcode--en-Vierkantstatistiek.pdf`, saved at `data/raw/docs/toelichting-2023-2025.pdf`)

### Latest editions (all downloaded and inspected) [verified]

| Year / version | Grid | URL | Zip | GPKG | Layer | Rows |
|---|---|---|---|---|---|---|
| 2025 v1 | 100 m | https://download.cbs.nl/vierkant/100/2026-cbs_vk100_2025_v1.zip | 37.7 MB | 448 MB | `cbs_vk100_2025` | 600,769 |
| 2025 v1 | 500 m | https://download.cbs.nl/vierkant/500/2026-cbs_vk500_2025_v1.zip | 9.3 MB | 132 MB | `cbs_vk500_2025` | 151,108 |
| 2024 v2 | 100 m | https://geodata.cbs.nl/files/Vierkant_statistiek/2024/2026-cbs_vk100_2024_v2.zip | 73.1 MB | 336 MB | `cbs_vk100_2024` | 391,851 |
| 2024 v2 | 500 m | https://geodata.cbs.nl/files/Vierkant_statistiek/2024/2026-cbs_vk500_2024_v2.zip | 19.3 MB | 140 MB | `cbs_vk500_2024` | 151,108 |
| 2023 vol | 100 m | https://download.cbs.nl/vierkant/100/2026-cbs_vk100_2023_vol.zip | 75.5 MB | 339 MB | `cbs_vk100_2023` | 390,396 |
| 2023 vol | 500 m | https://download.cbs.nl/vierkant/500/2026-cbs_vk500_2023_vol.zip | 19.4 MB | n/a | `cbs_vk500_2023` | 151,108 |
| 2022 vol | 500 m | https://download.cbs.nl/vierkant/500/2025-cbs_vk500_2022_vol.zip | 19.4 MB | n/a | `cbs_vk500_2022` | 151,108 |
| 2021 vol | 500 m | https://download.cbs.nl/vierkant/500/2024-cbs_vk500_2021_vol.zip | 19.9 MB | 140 MB | `cbs_vk500_2021` | 151,108 |

All files are saved in `data/raw/` (zips plus extracted `.gpkg`).

### Older editions (URLs from the CBS pages, not downloaded) [unverified contents]

- 100 m: 2022 `https://download.cbs.nl/vierkant/100/2025-cbs_vk100_2022_vol.zip` (72.8 MB, HEAD checked). 2021 `https://download.cbs.nl/vierkant/100/2024-cbs_vk100_2021_vol.zip`. 2020 to 2015 under `https://www.cbs.nl/-/media/cbs/dossiers/nederland-regionaal/vierkanten/100/` (for example `2023-cbs_vk100_2020_vol.zip`, `2022-cbs_vk100_2019_vol.zip`, `2021-cbs_vk100_2018_v3.zip`, `2021-cbs_vk100_2017_v3.zip`, `2019-cbs-vk100-2016_v2.zip`, `2019-cbs-vk100-2015_v2.zip`). 2000 to 2014 are in `2017-cbsvierkant100m.zip`.
- 500 m: 2020 `.../vierkanten/500/2023-cbs_vk500_2020_vol.zip`, 2019 `2023-cbs_vk500_2019_vol2.zip`, 2018 `2021-cbs_vk500_2018_v3.zip`, 2017 `2021-cbs_vk500_2017_v3.zip`, 2016 `2019-cbs_vk500_2016_v2.zip`, 2015 `2019-cbs_vk500_2015_v2.zip`. 1971 to 2014 are in `2017-cbsvierkant500m.zip`.

### Versioning (toelichting section 1.1) [verified]

Each reporting year is published three times: **v1** about a year after the reference year, **v2** a year later with more variables, and **vol** as the final version. The geometry stays the same across versions and only variables are added. So 2025 v1 is "latest" for demography and housing, but it lacks births, energy, income and proximity (all `-99995`). A 2025 v2 should follow around mid-2027 [unverified timing, inferred from the cadence].

Erratum on the CBS pages: the 2024 100 m, 500 m and PC4 data published on 9 Jul 2026 had a linking error that dropped records and caused stricter suppression. It was corrected on 28 Aug 2026. Use the `2024_v2` files dated 26 Aug 2026 or later (the inner gpkg timestamps are 26-08-2026).

### Format, CRS, geometry [verified]

- GeoPackage, one layer per file. CRS **EPSG:28992 (RD New)**.
- The 2025 geometry type is `POLYGON`. Earlier years use `MULTIPOLYGON`.
- Cell id column `crs28992res100m` / `crs28992res500m`, value `E####N####`, giving the lower-left corner in hectometres. Example: `E1210N4870` = x 121000, y 487000, which is central Amsterdam (checked: centroid lat 52.370, lon 4.889). The centroid is `x = E*100 + 50`, `y = N*100 + 50` (+250 for 500 m), so the geometry column is not needed.
- The 500 m codes are multiples of 5 hm, and every 100 m cell nests in exactly one 500 m parent. Checked: 0 orphans in 2024 and 1 orphan in 2025.
- The 500 m file is wall to wall: all 151,108 land, inland-water and buffer cells, every year. The 100 m file only holds cells with data (see section 3).

### Licence [verified]

- data.overheid.nl entries `83957-cbs-vierkantstatistieken-100m` and `84347-cbs-vierkantstatistieken-500m` both give `license_id = http://creativecommons.org/licenses/by/4.0/deed.nl`.
- The PDOK OGC API landing page links CC BY 4.0. The CBS site default is also CC BY 4.0 (https://www.cbs.nl/nl-nl/over-ons/website/copyright).
- Toelichting chapter 6: use is free and source attribution is mandatory. On maps, show **"© CBS"**. Postcode maps need "© CBS, © ESRI Nederland", which does not apply to the grids.

### API alternative: PDOK OGC API Features [verified]

- 100 m: https://api.pdok.nl/cbs/vierkantstatistieken100m/ogc/v1/collections/vierkant100/items (filter `jaarcode=YYYY`, `bbox=`).
- 500 m: https://api.pdok.nl/cbs/vierkantstatistieken500m/ogc/v1/collections/vierkant500/items
- As of today it serves **2000 to 2024**. `jaarcode=2025` returns 0 features. It is a single multi-year table with `jaarcode`, `startdatum` and `einddatum`, plus legacy columns such as `cat_percentage_*`, `percentage_nederlandse_achtergrond`, `mediaan_inkomen_huishouden` and `verandering_inw_2000_tot_2010`.
- It is fine for spot checks but not for bulk loading. Use the GeoPackages for the pipeline.
- Bulk dumps of the API tables: `https://geodata.cbs.nl/files/Vierkant_statistiek/OGC_API/release_202608/ogc_api_updated_vk100_202608.zip` (1.24 GB) and `..._vk500_202608.zip` (346 MB). Not downloaded.

## 2. Variables

Column names below are exactly as in the 2025 v1 and 2024 v2 GeoPackages [verified]. Units come from toelichting chapter 5.

### Demography
- `aantal_inwoners`, `aantal_mannen`, `aantal_vrouwen`
- Age bands: `aantal_inwoners_0_tot_15_jaar`, `aantal_inwoners_15_tot_25_jaar`, `aantal_inwoners_25_tot_45_jaar`, `aantal_inwoners_45_tot_65_jaar`, `aantal_inwoners_65_jaar_en_ouder`. Only these 5 bands exist.
- `aantal_geboorten`: full-year count. It is `-99995` in 2025 v1 and arrives in v2.
- Origin (new CBS classification since 2022, percentages rounded to 10):
  - `percentage_geb_nederland_herkomst_nederland`
  - `percentage_geb_nederland_herkomst_overig_europa`
  - `percentage_geb_nederland_herkomst_buiten_europa`
  - `percentage_geb_buiten_nederland_herkomst_europa`
  - `percentage_geb_buiten_nederland_herkmst_buiten_europa` (sic, "herkmst")
- Up to 2021, origin used the old migration-background columns: `percentage_nederlandse_achtergrond`, `percentage_westerse_migr_achtergr`, `percentage_niet_westerse_migr_achtergr` (verified in the 2021 500 m file). The two schemes are **not comparable**.

### Households
- `aantal_part_huishoudens`, `aantal_eenpersoonshuishoudens`, `aantal_meerpersoonshuishoudens_zonder_kind`, `aantal_eenouderhuishoudens`, `aantal_tweeouderhuishoudens`
- `gemiddelde_huishoudensgrootte` (1 decimal)

### Housing
- `aantal_woningen` and build-year bands:
  - `aantal_woningen_bouwjaar_voor_1945`, `_45_tot_65`, `_65_tot_75`, `_75_tot_85`, `_85_tot_95`, `_95_tot_05`, `_05_tot_15`
  - The last band was renamed in 2025: up to 2024 it is `_15_en_later`; from 2025 it is `_15_tot_25` plus `_25_en_later`. The 2025 `_25_en_later` is 100% `-99997`.
- `aantal_meergezins_woningen`
- `percentage_koopwoningen`, `percentage_huurwoningen` (rounded to 10)
- `aantal_huurwoningen_in_bezit_woningcorporaties`, `aantal_niet_bewoonde_woningen`
- `gemiddelde_woz_waarde_woning`: an **integer in thousands of euros** (2025 max 4979). Homes under EUR 10k or over EUR 5M are excluded from the mean. The value date is t-1.

### Energy
- `gemiddeld_gasverbruik_woning` (m3), `gemiddeld_elektriciteitsverbruik_woning` (kWh), both rounded to 50.
- Available for 2024 v2 and earlier. `-99995` in 2025 v1.

### Income (500 m only)
- `gemiddeld_inkomen_huishouden`: the mean standardised disposable household income, x EUR 1000, 1 decimal.
- `percentage_laag_inkomen_huishouden`: share of households in the national bottom 40%.
- `percentage_hoog_inkomen_huishouden`: share of households in the national top 20%.
- The toelichting text names these `percentage_lage_inkomens_huishouden` and `percentage_hoge_inkomens_huishouden`, but the files use the names above. **Trust the files.**
- Year availability, checked in the files:

| 500 m file | Income status |
|---|---|
| 2025 v1 | all `-99995` |
| **2024 v2** | **all `-99997`** (toelichting Bijlage B implies 2024 income comes in "vol", yet the file uses the "secret" code rather than "later") |
| **2023 vol** | **16,132 cells (10.7%) with values, holding 15.68M of 17.76M residents (88%)**. Smallest published cell: 100 households, 115 residents |
| 2022 vol | 16,109 cells, 15.54M residents |

- **The 100 m files have no income columns at all** (2023, 2024, 2025).
- Historical exception: the PDOK API shows a categorical 100 m `mediaan_inkomen_huishouden` for **2015 to 2019**, with classes such as `00-20 laag`, `20-40 onder midden`, `40-60 midden`, `60-80 boven midden`, `80-100 hoog`, mixed classes like `20-60 onder midden tot midden`, and `onclassificeerbaar`. From 2020 onwards it is `-99997`. [verified via API sample in central Amsterdam]

### Social security
- `aantal_personen_met_uitkering_onder_aowlft`: people below pension age on WW, bijstand or disability benefits, counted once.

### Proximity (about 60 columns)
- `dichtstbijzijnde_<voorziening>_afstand_in_km` and `<voorziening>_aantal_binnen_{1,3,5,10,20,50}_km` are road-distance averages over residents.
- Facilities: grote supermarkt, winkels dagelijkse levensmiddelen, warenhuis, cafe, cafetaria, hotel, restaurant, BSO, kinderdagverblijf, brandweerkazerne, oprit hoofdverkeersweg, overstapstation, treinstation, attractiepark, bioscoop, museum, theater, bibliotheek, kunstijsbaan, poppodium, sauna, zonnebank, zwembad, basisonderwijs, havo/vwo, vmbo, voortgezet onderwijs, huisartsenpraktijk, ziekenhuis (excl/incl buitenpoli), apotheek, huisartsenpost.
- Values exist for 2024 v2 (99.2% of 100 m rows). They are `-99995` in 2025 v1.

### Density and urbanity (500 m only)
- `omgevingsadressendichtheid`: addresses per km² within a 1 km radius.
- `stedelijkheid`: 1 = 2500+, 2 = 1500 to 2500, 3 = 1000 to 1500, 4 = 500 to 1000, 5 = under 500 addresses per km².
- Present in 2021 to 2025. In 2025 v1, 58.7% of 500 m cells have a value.

### Not in the grids
Elevation. Use AHN separately. Inequality (Gini) and median income are also absent: only the mean and the low and high shares exist at 500 m.

## 3. Confidentiality, rounding and suppression

### Rules (toelichting sections 1.3, 1.4, 2.2, 4.4) [verified]

- **Rounding:** counts to multiples of 5, percentages to tens, means to 1 decimal. Gas and electricity are rounded to 50. Rounded children will not sum exactly to their parents.
- **Thresholds:** no resident data where there are fewer than 5 residents, and the same for households and dwellings. "Additional rules for stricter confidentiality may apply." These are not specified.
- **Codes:**
  - `-99997` = secret, unknown or not present. **This includes true zeros**: published counts never go below 5, so a cell with zero people aged 65+ looks the same as a cell with 3.
  - `-99995` = published in a later version.
  - `-99991` = no longer published at this level.
- **100 m inclusion:** officially only cells with 5 or more residents or 5 or more dwellings, and at least one non-sentinel value. **Observed discrepancy:** the 2025 v1 100 m file contains **247,266 rows where every attribute is a sentinel**. The 2024 v2 file has 0 such rows. That contradicts section 4.4. These rows are presumably cells with 1 to 4 residents or dwellings, but CBS does not say so. Do not guess; treat them as "populated but suppressed".
- **Stricter rules from reporting year 2025:** stated on both CBS pages. The exact new rules are not published.
- Our checks: no published count anywhere is below 5 or off the 5-grid (0 violations in `aantal_inwoners`). `percentage_huurwoningen` has a 2025 minimum of 10 (zero no longer appears) and `percentage_koopwoningen` has 6 zero cells, whereas 2024 had 154.

### CBS's own coverage figures (toelichting Bijlage A, share of the national total published, 2025)

| Variable | VK100 | VK500 |
|---|---|---|
| Inwoners | 95% | 99% |
| Age 0 to 15 / 15 to 25 / 25 to 45 / 45 to 65 / 65+ | 85 / 80 / 91 / 90 / 88% | 97 to 98% |
| Herkomst NL / NL-born Europe / NL-born non-Europe / foreign-born Europe / foreign-born non-Europe | 91 / 11 / 63 / 52 / 73% | 90 to 99% |
| Households / single / one-parent | 94 / 89 / 51% | 99 / 98 / 95% |
| Dwellings / WOZ | 94 / 94% | 99 / 99% |
| Owner-occupied / rental (%) | 78 / 82% | 97 / 98% |
| Benefits | 71% | 94% |
| Income (2023) | n/a | 90% |

### Measured on the downloaded files [verified]

**Population captured by published 100 m cells**, against the wall-to-wall 500 m total:
- 2025 v1: 17,195,585 of 17,937,035 = **95.9%**. The doc says 95%; the difference comes from rounding and the national-total definition.
- 2024 v2: 17,274,005 of 17,896,010 = **96.5%**.
- 2023 vol: 17,135,445 (100 m).

**Row-level validity in 2025 v1 100 m (600,769 rows):**
- `aantal_inwoners` 58.6%, `aantal_woningen` 49.5%, WOZ 49.5%
- Age 0-15 29.7%, 15-25 25.0%, 25-45 36.8%, 45-65 43.9%, 65+ 37.3%
- Herkomst NL 49.5%, NL-born Europe 0.9%, NL-born non-Europe 7.1%, foreign-born Europe 4.0%, foreign-born non-Europe 8.9%
- Single-person households 27.1%, one-parent 6.4%, two-parent 26.2%
- Owner-occupied 29.6%, rental 14.3%, corporation-owned 10.9%, benefits 14.2%

**For 2024 v2 (391,851 rows):**
- inwoners 99.2%, age 65+ 56.0%, owner-occupied 51.8%, WOZ 73.4%, benefits 21.2%

Row shares are **not comparable across years**, because 2025 adds about 209k all-suppressed rows. Use population shares, as in the Bijlage A table above.

**Effect of the 2025 tightening.** Of the 391,695 cells present in both years, 47,883 had published residents in 2024 but are fully suppressed in 2025. Together they held 305,985 residents in 2024. By 2024 population size:

| 2024 population | Cells | Residents |
|---|---|---|
| 5 to 9 | 38,813 | 194,065 |
| 10 to 14 | 8,157 | 81,570 |
| 15 to 24 | 562 | 9,020 |
| 25 to 49 | 217 | 6,785 |
| 50+ | 134 | 14,545 |

Published cells with 5 to 9 residents fell from 55,495 (2024) to 20,587 (2025). In practice, **a 100 m cell now needs roughly 10 or more residents to show up**.

**500 m suppression (2025 v1):**
- 41.6% of cells have `aantal_inwoners`, but the majority of the rest are genuinely empty (water, fields).
- Population coverage is 99%.
- Income is 10.7% of cells in 2023 and 88% of the population. The threshold appears to be 100 or more households [inferred from the minimum observed values].

## 4. Hexagon strategy

### Candidate grids

Areas were measured in NL with `h3.cell_area`, not taken from the global averages.

| Grid | Area in NL | Notes |
|---|---|---|
| H3 res 6 | 29.6 to 31.7 km² (mean 30.6) | Too coarse for "neighbourhood" detail |
| H3 res 7 | 4.24 to 4.43 km² (mean 4.35) | Smaller than the 5.16 km² global average |
| H3 res 8 | 0.605 to 0.630 km² (mean 0.616) | Smaller than the 0.74 km² global average. About ±2% area variation across NL |
| RD hex 1 km² | exactly 1.000 km² | Pointy-top, side 620.4 m, built in EPSG:28992. Truly equal-area within RD's small scale distortion |
| RD hex 0.5 km² | exactly 0.5 km² | Tested as a finer option |

**H3 pros**
- Hierarchical ids and a ready ecosystem: deck.gl `H3HexagonLayer`, DuckDB `h3` extension, PMTiles tooling.
- No need to ship geometry: the client rebuilds hexes from the id.
- Near-equal area within NL: ±2%.

**H3 cons**
- Res 7 to res 8 is a factor of 7, with no ~1 km² step.
- Children do not tile parents exactly: aperture-7 hexes rotate per resolution. Aggregate each resolution directly from the 100 m centroids, never by rolling res 8 up into res 7.
- Hexes are rotated relative to the RD grid, which slightly worsens 100 m centroid edge effects (negligible in practice).

**Custom RD hex pros**
- Exactly ~1 km², the Hexpaña target.
- Exactly equal area.
- Rows align with the national grid.
- Trivial to compute (axial or cube rounding on RD x/y, about 20 lines of numpy).

**Custom RD hex cons**
- No built-in hierarchy. Create separate grids such as 1 / 4 / 16 km², or use municipalities and districts for the coarser zoom levels, which Hexpaña does anyway.
- Geometry must be shipped, for example as vector tiles.

### Assigning 100 m squares to hexes

- **Centroid assignment is enough.** A 100 m square is 1% of a 1 km² hex. Splitting it by area would add false precision: the data are rounded to 5 and the population inside a square is not uniformly spread.
- Area weighting only matters when hexes are close to 100 m in size, which we are not proposing.
- For the 500 m layers (income, urbanity), a 500 m cell is 25% of a 1 km² hex. Here, use one of two options:
  - **Option (a):** area-weighted mean, weighted by area times households.
  - **Option (b), preferred:** distribute each 500 m value onto its 25 child 100 m centroids, weighted by the gap-filled (not raw published) 100 m household count, then aggregate those to the hex. This handles hexes straddling several 500 m cells correctly.

### Handling suppression

1. **Counts (residents, dwellings, households):** these are additive. Fill the gap with the **500 m parent as the control total**: `residual = value_500m - sum(published 100m children)`, spread over the children marked `-99997`. Spread evenly, or better, in proportion to BAG address counts per 100 m cell (needs BAG, see the BAG research note).
   - **2025 v1:** the suppressed rows are present, so the national 100 m total goes from 17.20M to **17,943,380, which is 100.0% of the 500 m total**. Only 13,000 residual residents sit in parents with no suppressed child.
   - **2024 v2:** suppressed cells with under 5 residents are simply absent. 415k residual sits in 500 m parents with no suppressed 100 m row, and 152k sits in 500 m cells with no 100 m rows at all, so this only reaches 96.9%. For 2024 you would need to create virtual children, for example from BAG addresses.
   - Rounding makes about 2,700 to 2,900 parents slightly negative (about -18k in total). Clip them at 0.
2. **Shares (%65+, age bands, household types, origin):** dividing published numerators by total population is **biased low**, because band values from 1 to 4 (and true zeros) are hidden.
   - National 65+ share in 2025: 500 m gives 20.5%; naive 100 m gives 19.1%.
   - Imputing **2 per suppressed band cell** (the midpoint of 0 to 4) gives 20.6%, almost exact. For 2024 it gives 20.5% against a truth of 20.1%. Good enough nationally.
   - Per hex, the uncertainty is large. The maximum error band (0 to 4 per suppressed cell) on a 1 km² RD hex has a median of 14.5 percentage points in 2025, and 36.4 in 2024. Only 31% of hexes have a band of 5 points or less. These medians are dominated by sparsely populated rural hexes. Caution: the 2025 figure looks tighter only because of a selection effect. The script only counts cells with published residents, and in 2025 the small cells that carry most suppressed bands are fully suppressed and drop out. 2025 is **not** better for shares.
   - What to do:
     - (i) Impute 2 for every suppressed band cell in a populated cell.
     - (ii) Rake the age bands so they sum to the cell's `aantal_inwoners`.
     - (iii) Optionally calibrate band totals to the 500 m parent's bands (98% coverage), the same residual method as for counts.
     - (iv) Hide share layers for hexes with fewer than about 100 residents (in 2025, 9,834 of the 18,700 1 km² hexes with at least 5 published residents reach 100 or more; this base excludes gap-filled residents, so it differs from the 25,624 in the experiment table).
   - **Origin percentages** are published as rounded shares (to 10%), not counts. At 100 m in 2025, CBS publishes 91 / 11 / 63 / 52 / 73% of the national population of the five classes (Bijlage A, population shares). By row share, four of the five classes are under 10% of rows. Use 500 m for the origin layer, or show only "% NL-born with NL parents".
3. **Averages (WOZ, household size, distances):** use a weighted mean over published cells, with the matching weight: WOZ by `aantal_woningen`, household size by `aantal_part_huishoudens`, distances by `aantal_inwoners`. Store a `coverage` field per hex (the weight share that was published). Fall back to the 500 m value when coverage is below about 80%.
   - In 2025, only 51% of populated 1 km² hexes reach 80% WOZ coverage at 100 m. At H3 res 7 it is 71%; at res 6 it is 95%.
   - Practical approach: compute WOZ at 500 m (99% coverage) and push it down as in "Assigning 100 m squares to hexes" above.
4. **Income:** 500 m only, 2023 is the latest year, and 88% of the population is covered. Unpublished 500 m cells are typically rural, so hexes in rural areas will often have no income. Show them as "no data" rather than imputing. CBS's PC4 table publishes income for 100% of the population (Bijlage A), so it makes a better complete-coverage fallback at district zoom.

### Experiment results

Scripts: `docs/research/scripts/hexexp.py` (this table), `share.py` (share bias) and `profile.py` (sentinel profiling). Run `hexexp.py` with `python -I hexexp.py data/raw`; it needs h3, pyproj, pandas and numpy. Counts are after 500 m gap filling. The "gap" is the share of each hex's population hidden in suppressed 100 m cells.

| Grid | 2025 hexes, pop ≥5 | Median pop / hex | Hexes with gap >25% | Pop in those hexes | Hexes blank without gap filling (pop <5 published) |
|---|---|---|---|---|---|
| H3 res 7 | 7,723 | 370 | 48.8% | 3.3% | 930 |
| H3 res 8 | 35,660 | 50 | 58.3% | 4.2% | 10,921 |
| RD 1 km² | 25,624 | 70 | 58.4% | 4.0% | 6,924 |
| RD 0.5 km² | 41,608 | 44 | 57.9% | 4.2% | 13,324 |

The same table for 2024 shows a gap above 25% in only about 0.5% of hexes. That is partly real (looser rules) and partly an artefact: 2024 lacks the suppressed rows, so the gap cannot be measured.

**Reading:**
- About 95% of people live in hexes where suppression barely matters.
- The "gappy" hexes are sparsely populated rural areas, about 58% of hexes but only about 4% of people. That is exactly the area Hexpaña could not cover.
- Thanks to the 500 m control totals and the 2025 suppressed rows, the whole country can be covered for counts and density.
- **Privacy is not really the constraint:** every input is already-published CBS data, so re-aggregating and gap-filling disclose nothing new. The real trade-off is detail against reliability.
- **Detail versus reliability:** going finer than about 0.5 km² adds hexes that are mostly built from rounded, partially suppressed 5-person cells. Going to H3 res 7 (4.35 km²) loses most urban structure.

## 5. Other gridded population sources (cross-checks and fallbacks)

- **Eurostat GEOSTAT / Census 2021 1 km grid:** EU-harmonised 1 km grid (EPSG:3035) from the 2021 census, with total population plus sex, age bands, place of birth, employment and residence one year earlier. Download: https://gisco-services.ec.europa.eu/pub/population-grid/2021/ (file `Eurostat_Census-GRID_2021_V1-0.zip`, verified it exists). Page: https://ec.europa.eu/eurostat/web/gisco/geodata/population-distribution/geostat. Latest version dated 22 Jan 2025 [unverified]. Useful as an independent check of the 1 km totals (the NL contribution is produced by CBS from the same registers, so it is not independent). There is a confidentiality caveat for small cells [unverified details].
- **GHSL GHS-POP R2023A (JRC):** a modelled 100 m and 1 km raster for epochs 1975 to 2030, where 2025 and 2030 are projections. It is disaggregated from GPWv4.11 census inputs using built-up surface. Download: https://human-settlement.emergency.copernicus.eu/download.php (also on AWS `s3://jrc-ghsl/ghs-pop` and GEE `JRC/GHSL/P2023A/GHS_POP`). No newer global GHS-POP release was found; the R2025A releases seen are GHS-WUP-POP and an Arctic subset [unverified]. It is a modelled product, worse than CBS registers for NL. Useful only for cross-border context (Belgian and German strips around the NL map).
- **Kontur Population:** H3 res 8 ("400 m") global hexes, a fusion of GHSL, Facebook HRSL, Microsoft buildings and OSM. On HDX: https://data.humdata.org/dataset/kontur-population-dataset. The latest file seen was `kontur_population_20231101.gpkg.gz` [unverified whether a newer one exists]. Licence CC BY 4.0 [unverified]. A handy ready-made H3 res 8 baseline to sanity-check our res 8 aggregation, but modelled, so do not use it as a primary source for NL.
- **WorldPop:** 100 m modelled rasters [unverified, not researched]. Same caveat as GHSL.
- **CBS PC4 / PC6 statistics** (same release, same toelichting): not a grid, but PC4 has 100% coverage for income, benefits and births. A good fallback for district-level zoom.

## Recommendation

1. **Base year:**
   - Use **2025 v1** for population, age, sex, households, dwellings, WOZ, tenure and benefits. It is the newest, and its suppressed rows allow exact gap filling to 100% of the 500 m total.
   - Use **2024 v2** for energy and proximity if wanted.
   - Use **2023 vol 500 m** for income (mean, % low, % high), labelled as "income 2023".
   - Re-run when 2025 v2 lands (expected mid-2027 [unverified]).
2. **Grid:** a custom **1 km² pointy-top hex grid in EPSG:28992** (side 620.4 m) for the finest zoom.
   - Above it, use CBS municipality and district (wijk) polygons, matching Hexpaña's country, municipality, district, hex zoom.
   - Optionally add a coarser hex tier (for example 9 km², i.e. 3x the side length; a design choice, not tested) for the in-between zoom.
   - Choose H3 res 8 instead only if H3 tooling (deck.gl H3 layer, DuckDB h3) saves real effort. Res 8 gives 0.62 km² and similar suppression behaviour (58% gappy hexes, 4.2% of people), but no clean ~1 km² step.
3. **Pipeline per 100 m cell:**
   1. Take the centroid from the code.
   2. Replace sentinels:
      - In cells with a published total, suppressed band counts get 2.
      - In all-sentinel cells (247,266 rows in 2025), the total comes from the 500 m residual share. The bands come from the 500 m parent's residual band distribution (step (iii) under shares).
   3. Rake the bands to the totals.
   4. Assign the cell to a hex by centroid.
   5. Sum the counts.
   6. Compute shares from the summed counts.
   7. Compute averages weighted by their own denominators, with a coverage field.
4. **500 m variables** (income, `stedelijkheid`, OAD, and WOZ as fallback): push each value down to its 100 m children, weighted by households or dwellings, and aggregate those to the hex.
5. **Display rules:**
   - Show density and population counts for every populated hex.
   - Grey out share and average layers where hex population is under 100, or where weight coverage is under 80% and no 500 m fallback exists.
   - Always show "© CBS" and the reference date (1 Jan 2025, or 2023 for income).
6. **Attribution and licence:** CC BY 4.0. Credit "© CBS, Kaart van 100 m / 500 m vierkanten, [year/version]".
7. **Elevation and inequality** are not in the grids. Source them separately: AHN for elevation, and for inequality the CBS income distribution per wijk/buurt or PC4.
