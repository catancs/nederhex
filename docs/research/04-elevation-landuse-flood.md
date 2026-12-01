# 04. Physical layers: elevation, land use, flood exposure

Research date: 2026-12-01. Scope: data sources only, no app code.
Status markers: **[verified]** means I fetched the URL or file in this session and saw the fact myself. **[unverified]** means it comes from a secondary source or from memory and needs checking before we rely on it.

Coordinate system note: nearly all Dutch sources are in RD New (EPSG:28992), heights in NAP (EPSG:5709). Hexagons should be built in EPSG:28992 (or an equal-area CRS) so zonal stats need no reprojection of rasters.

---

## 1. Elevation: AHN (Actueel Hoogtebestand Nederland)

### 1.1 Versions and coverage (state on 2026-12-01)

| Version | Acquisition | National? | Evidence |
|---|---|---|---|
| AHN4 | 2020 to 2022 | Yes, complete | PDOK atom feed text says "Het huidige AHN is versie 4 ... 2020, 2021 en 2022" [verified]. 5 m index has 1,381 sheets of 5 x 6.25 km [verified]. |
| AHN5 | 2023 and 2024 sheets published | Partial in the download index | basisdata index `AHN5_DTM5.json`: 973 sheets (499 from 2023, 474 from 2024), about 30,400 km2 of sheet area, roughly 70% of AHN4's sheet area; 1 km variant has 24,552 tiles [verified]. |
| AHN6 | 2025 and 2026 tiles published | Partial, still being flown | ahn.nl news "Eerste deel AHN6 beschikbaar" (13 Oct 2025, northeast NL first). basisdata index `AHN6_KM_DTM5.json`: 26,228 tiles of 1 x 1 km (14,113 from 2025, 12,115 from 2026), latest upload 2026-10-19 [verified]. |

**Open conflict [unverified]:** the ahn.nl page "Waar vliegen we nu" was summarised (by the fetch tool) as showing *AHN5* flight lines for 2026, which does not match the indices above (AHN6 already holds 2025/2026 data). I could not resolve this. The epochs also overlap: AHN5 1 km tiles (24,552) plus AHN6 tiles (26,228) exceed the ~37,000 tiles of national coverage, so at least ~14,000 km2 has been flown in both. Practical conclusion either way: **AHN4 is the only nationally complete single-epoch elevation model today.** A "newest data everywhere" mosaic of AHN4/5/6 is possible but mixes epochs from 2020 to 2026.

Sources:
- https://www.ahn.nl/ and https://www.ahn.nl/actueel/eerste-deel-ahn6-beschikbaar
- https://www.ahn.nl/dataroom (entry point to all downloads and services)
- https://www.ahn.nl/waar-vliegen-we-nu

### 1.2 Products

- **DTM (maaiveldmodel)**: bare earth. Only points classified as ground, rasterised with squared IDW. Water, buildings, bridges and trees are *excluded*, so the DTM has **nodata holes under water bodies and buildings** [verified, PDOK atom summary text].
- **DSM (oppervlaktemodel)**: everything except water, including buildings and vegetation. Not what we want for "how low is the land".
- **Resolutions**: 0.5 m, and 5 m (the 5 m is an unweighted average of the 0.5 m model, per ahn.nl AHN6 page) [verified via fetch summary].
- **Point clouds**: LAZ (and COPC for AHN6). Not needed.
- **Tile schemes**: AHN2 to AHN5 on "TOP" sheets of 5 x 6.25 km (~1,380 sheets); AHN6 on 1 x 1 km tiles (~37,000 per product when complete). Per the nlmod source, 1 km re-tiled variants also exist for AHN2 to AHN5 [verified for AHN5 1 km index].
- **Heights**: metres relative to NAP. 0 = NAP, so "% below NAP" is simply "% of valid cells < 0".

### 1.3 Download options (all tested unless marked)

**A. PDOK, AHN4 0.5 m, Cloud Optimized GeoTIFF**
- Atom index: https://service.pdok.nl/rws/actueel-hoogtebestand-nederland/atom/index.xml (also reachable as https://service.pdok.nl/rws/ahn/atom/index.xml) [verified]
- DTM feed: https://service.pdok.nl/rws/actueel-hoogtebestand-nederland/atom/dtm_05m.xml
- Tile pattern: `https://service.pdok.nl/rws/actueel-hoogtebestand-nederland/atom/downloads/dtm_05m/M_01HN2.tif`, plus `.../dtm_05m/kaartbladindex.json`
- **Size: 1,374 COG tiles, 455.6 GB total for the DTM 0.5 m alone** [verified by summing `length` attributes in the feed]. DSM is a separate, similar-sized set (not summed).
- Licence in the feed: **CC0 1.0** (`<rights>https://creativecommons.org/publicdomain/zero/1.0/deed.nl`) [verified].
- PDOK only serves AHN4 and only 0.5 m. No 5 m on PDOK.

**B. PDOK WCS, AHN4 0.5 m, with server-side downsampling**
- Endpoint: `https://service.pdok.nl/rws/ahn/wcs/v1_0` (WCS 2.0.1, MapServer). Coverages: `dtm_05m`, `dsm_05m` [verified].
- Coverage extent: x 10000 to 280000, y 306250 to 618750 (EPSG:28992); allowed values -8 to 322 m; nodata 3.4028235e38 (float32 max) [verified].
- **MAXSIZE = 4000 px** per side per request [verified by error message].
- Working request (10 x 10 km box around Zuidplaspolder, returned at 25 m, 0.66 s, 478 KB):
  ```
  https://service.pdok.nl/rws/ahn/wcs/v1_0?service=WCS&version=2.0.1&request=GetCoverage
    &CoverageId=dtm_05m&format=image/tiff
    &subset=x(95000,105000)&subset=y(440000,450000)
    &SCALESIZE=x(400),y(400)
  ```
  Result: min -8.72 m, median -5.13 m, mean -4.63 m, 98.1% of valid cells below NAP, 6.9% nodata. The deepest polder in NL shows up correctly.
- Whole-country request in one call (`subset` = full extent, `SCALESIZE=x(2700),y(3125)` = 100 m, `INTERPOLATION=average`): 11.5 MB, 5.9 s. **Result: 26.7% of valid land cells below NAP**, median 3.0 m, max 321.7 m (Vaalserberg). At 250 m nearest-neighbour: 26.9%. This matches the commonly quoted ~26% [verified].
- **Caveat: `INTERPOLATION=average` is approximate, not a true block mean.** Test on a 200 x 200 m box split into 4 cells: true means 0.58 / 0.68 / 0.88 / 0.82 m, WCS "average" gave 0.53 / 0.68 / 0.99 / 0.90 m, nearest gave 0.54 / 0.82 / 0.95 / 0.93 m [verified]. It most likely reads internal overviews. Fine for previews and sanity checks, not for the published statistics.

**C. HWH basisdata portal, AHN2 to AHN6, 0.5 m and 5 m GeoTIFF**
- Tile index JSON files (GeoJSON with `file`, `size`, `sha256` per tile), e.g.:
  - `https://basisdata.nl/hwh-portal/20230609_tmp/links/nationaal/Nederland/AHN4_DTM5.json`
  - `.../AHN5_DTM5.json`, `.../AHN5_KM_DTM5.json`, `.../AHN6_KM_DTM5.json`
  - (`DTM05` for 0.5 m, `DSM5` / `DSM05` for surface models, `_KM_` for 1 km tiles)
- These redirect to Hetzner object storage: `https://fsn1.your-objectstorage.com/hwh-ahn/...` [verified]. **The `20230609_tmp` path and the third-party host look unofficial or temporary; treat URLs as possibly unstable** and pin the sha256 values in our pipeline. Directory listing returns 403; you must go through the index JSON.
- File naming in practice [verified]:
  - AHN4 5 m DTM: `https://fsn1.your-objectstorage.com/hwh-ahn/ahn4/02b_DTM_5m/M5_37EN1.zip` (zipped TIF; HEAD 200, 3.7 MB)
  - AHN5 5 m DTM: `https://fsn1.your-objectstorage.com/hwh-ahn/AHN5/02b_DTM_5m/2023_M5_37EN1.TIF`
  - AHN6 5 m DTM: `https://fsn1.your-objectstorage.com/hwh-ahn/AHN6/02b_DTM_5m/AHN6_2025_M5_150000_431000.TIF`
- **Sizes of the 5 m DTM sets** [verified by summing the index]: AHN4 national **4.43 GB** (1,381 zips); AHN5 2.83 GB (973 TIFs, partial); AHN6 3.31 GB so far (26,228 TIFs, partial).
- Test: downloaded AHN5 tile 37EN1 (Den Haag / Rotterdam west), 3.7 MB, 1000 x 1250 px at 5 m, deflate, 256 px internal tiles, nodata float32 max. Stats: min -8.87, median -0.92, 75.1% below NAP [verified].
- Licence: ahn.nl says AHN6 is **CC BY 4.0** ("Naamsvermelding 4.0") [verified via fetch summary of the AHN6 news page]. PDOK says CC0 for AHN4. **Conflict: attribute "AHN (Actueel Hoogtebestand Nederland)" regardless**, which satisfies both.

**D. Ellipsis Drive OGC services (WMS/WMTS/WCS for AHN1 to AHN6)** [unverified, listed on ahn.nl dataroom and used by nlmod; base `https://api.ellipsis-drive.com/v3/ogc/`]. Not tested.

**E. Rijkswaterstaat regional AHN5 files** on data.overheid.nl (e.g. "Hoogtebestand Waddenzee Huibertgat 5m 2025 DTM", CC0) are river/coast subsets, not useful for a national layer [unverified details].

### 1.4 Is there a ready-made coarse national DTM?

- **No official 25 m or 100 m AHN product exists.** The coarsest official grid is the **5 m DTM** (AHN4: 4.43 GB, national). That is small enough to download whole; we never need the 455 GB 0.5 m set.
- The PDOK WCS can produce any coarser grid on the fly (tested above), but its averaging is approximate, and the 4000 px limit means a national 25 m grid needs about 12 requests (10,800 x 12,500 px).
- Global DEMs (Copernicus GLO-30, SRTM) are DSMs at 30 m with metre-level errors; useless in a country where the signal is a few metres. Do not use.

### 1.5 How to compute per-hexagon and per-municipality stats

1. Download the AHN4 DTM 5 m (4.43 GB), unzip, build a VRT (`gdalbuildvrt`).
2. For each geography level (gemeente, wijk, buurt, hexagon), run zonal statistics directly on the 5 m raster: mean, min, max, median (or p10/p50/p90), `% cells < 0`, and **valid-cell fraction**. A 1 km2 hexagon holds ~40,000 cells at 5 m, so medians and percentages are robust. Tools: `exactextract` (fast, handles partial-cell coverage, supports median/quantile/frac) or `rasterstats`.
3. **Do not roll up**: medians and percentiles of municipalities cannot be derived from hexagon medians. Compute each level from the raster.
4. **Nodata matters**: DTM is empty under buildings and water. In city-centre hexagons the valid fraction can be well below 50%. Report "% below NAP" as share of *valid land cells*, store the valid fraction, and grey out hexagons below a threshold (e.g. < 20% valid). Mostly-water hexagons (IJsselmeer, Wadden) will be nodata by design.
5. "Min" is noisy (ditches, excavation pits). Prefer p5 or p10 as the "low point" in the UI.

---

## 2. Land use / land cover

### 2.1 CBS (Nieuw) Bestand Bodemgebruik: NBBG2022  **(recommended)**

- **Latest edition: NBBG2022 v1, released December 2025.** Same release contains NBBG2020 v3 (final). Peiljaar 2024 is announced as the start of yearly editions [verified, product description p. 6 and p. 14]. NBBG2024 not yet published as of today [unverified, not found in the file directory].
- Directory: https://geodata.cbs.nl/files/Bodemgebruik/ [verified]
  - `NBBG2022/CBS_Publicatiebestand_NBBG2022_v1_def_GPKG.zip`: **944 MB** (single year 2022, dissolved polygons)
  - `NBBG2022/CBS_Mutatiebestand_NBBG2022_v1_def_GPKG.zip`: 2.18 GB (2020 + 2022, for change analysis)
  - `.gdb` variants also available; `Publicatie_PDOK/bestand_bodemgebruik_2022.zip`: 1.0 GB
  - Product description: https://geodata.cbs.nl/files/Bodemgebruik/NBBG2022/Productbeschrijving%20NBBG2022%20(NL.V1).pdf
  - Also on PDOK as WMS/WFS and GeoPackage [stated in product description; PDOK URL not tested].
- Format: vector polygons, national, no overlaps, dominant functional land use, minimum mapping unit mostly **1 ha**.
- **Classification: 9 hoofdgroepen, 41 categories** [verified, p. 17]:
  1 Verkeersterrein (10 spoor, 11 hoofdweg, 12 vliegveld, 13 metro/sneltram)
  2 Bebouwd terrein (20 wonen, 21 detailhandel/horeca, 22 openbare voorziening, 23 sociaal-cultureel, 24 bedrijfsterrein)
  3 Semi-bebouwd (30 stort, 32 begraafplaats, 33 delfstofwinning, 34 bouwterrein, 35 semi-verhard overig, 36 zonnepark)
  4 Recreatief terrein (40 stedelijk groen, 41 sport, 42 volkstuin, 43 dagrecreatie, 44 verblijfsrecreatie)
  5 Agrarisch (50 glastuinbouw, 51 overig agrarisch, 52 akker en meerjarige teelt, 53 agrarisch grasland)
  6 Natuurlijk terrein (60 bos, 61 open droog natuurlijk, 62 open nat natuurlijk)
  7 Binnenwater (70 to 78), 8 Buitenwater (80 Wadden, 81 Oosterschelde, 82 Westerschelde, 83 Noordzee), 9 Buitenland
- Suggested 4-way mapping for our layer: **built-up** = groups 1, 2, 3 (+ 40 stedelijk groen if we want "urban"); **agriculture** = 5 (glastuinbouw 50 is a striking Dutch sub-layer on its own); **nature/recreation** = 4 (minus 40) and 6; **water** = 7 and 8.
- **Licence: "Geen gebruiksbeperkingen (doch bronvermelding vereist)"**: free use, attribution to CBS mandatory [verified, p. 16]. Effectively CC BY 4.0 (CBS general terms) [CC BY label unverified, the attribution requirement is verified].
- Caveat: NBBG (2020+) has a method break with BBG (up to 2017). Never compare 2017 vs 2022 directly.
- **Ready-made tables for admin levels**: CBS publishes "Bodemgebruik; wijk- en buurtcijfers" per gemeente, wijk and buurt for 2020 and 2022, e.g. https://data.overheid.nl/dataset/72097-bodemgebruik--wijk--en-buurtcijfers-2022 [found in search, table ID not checked]. Use those for gemeente/wijk/buurt so our figures match the official ones; compute hexagon shares ourselves by intersecting the 944 MB GeoPackage with the hex grid.

### 2.2 LGN2024 (Landelijk Grondgebruik Nederland, WUR)

- 5 m raster, **51 classes** with crop detail (grass, maize, potatoes, beets, cereals, bulbs, orchards, greenhouses) plus forest, nature, water and urban classes; reference year 2024, delivered July 2025 [verified via WUR research portal and data.overheid summary].
- Licence: **CC BY 4.0** per data.overheid.nl entry https://data.overheid.nl/en/dataset/62957-landelijk-grondgebruik-nederland---lgn2024 [verified via fetch summary].
- Download: https://lgn.nl/bestanden (JavaScript app, could not inspect file sizes or format) [unverified]. DOI: https://doi.org/10.4121/42a0af60-7236-44fb-b33c-56a374e2c504 (as listed on the WUR page; may belong to LGN2021) [unverified].
- Good for a later "what grows here" layer (dominant crop per hexagon). Urban classes are coarser than NBBG.

### 2.3 BRT TOP10NL (Kadaster)

- Atom: https://service.pdok.nl/brt/topnl/atom/top10nl.xml [verified]
- `top10nl_Compleet.gpkg`: **11.3 GB**, updated 2026-11-04; yearly snapshots back to 2023 also listed [verified].
- Licence: **CC BY 4.0** [verified, feed `<rights>`].
- Contains `Terrein` polygons with a land-cover type (grasland, akkerland, bos loofbos/naaldbos/gemengd, heide, zand, bebouwing etc.), plus `Waterdeel`, `Wegdeel`, `Gebouw`. Physical cover, not functional use [class list from memory, unverified].
- 12x larger than NBBG and needs more classification work. NBBG is already derived from BRT, BAG, BRP and DKK, so it is the better ready-made choice.

### 2.4 Copernicus / ESA

- **ESA WorldCover 10 m** (2020 v100, 2021 v200; 11 classes). Licence **CC BY 4.0** [verified, https://esa-worldcover.org/en/data-access]. Public S3: `s3://esa-worldcover/v200/2021/map/` with `--no-sign-request`; HTTPS works, e.g. `https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N51E003_Map.tif` (54.6 MB per 3 x 3 degree tile) [verified]. NL needs about 4 to 6 tiles. Caveat: 2021 data, no later versions; land cover (tree/grass/crop/built) rather than use.
- **CORINE Land Cover**: CLC2018 is the latest confirmed release; CLC2024 was announced for mid/Q3 2026 but I found no release confirmation [unverified]. 100 m raster, **25 ha minimum mapping unit**: too coarse for 1 km2 hexagons (a hexagon would contain 1 to 4 CLC polygons). Download needs a Copernicus account. Skip.
- **CLCplus Backbone** 10 m raster, 11 classes, 2023 release published 2025 [from search, unverified]; registration required. Not better than WorldCover for us.
- **Urban Atlas**: only covers Functional Urban Areas (cities and commuter belts), not the whole country. Unsuitable for a national hex layer. Skip.

---

## 3. Flood exposure

### 3.1 LIWO (Landelijk Informatiesysteem Water en Overstromingen, Rijkswaterstaat / WMCN)  **(best data, licence unclear)**

- Viewer: https://basisinformatie-overstromingen.nl/
- **Public GeoServer with WCS and WMS**: `https://basisinformatie-overstromingen.nl/geoserver/ows` (the old host `geodata.basisinformatie-overstromingen.nl` 301-redirects here). GetCapabilities lists **770 coverages**, `Fees: none`, `AccessConstraints: none` [verified].
- Relevant national 5 m rasters (EPSG:28992) [verified]:
  - `LIWO_Basis__MaximaleWaterdiepteNederland_Kaart1` to `_Kaart5`: composite **maximum water depth (m)** over all flood types (A primary unprotected, B primary protected, C regional protected, D regional unprotected). The maps are **cumulative envelopes**: each map with a smaller probability also includes all scenarios of the higher-probability maps, so KaartN shows the maximum depth over every scenario with probability at or above that class, and Kaart5 is the full "anything that could flood" envelope. The report stresses these are possible floods that will never all happen at the same time, so the UI must not present a map as a single flood event [verified, Deltares report section 2.1.1 and 2.3.1]. Legend bins: <0.5, 0.5-1, 1-1.5, 1.5-2, 2-5, >5 m [verified via GetLegendGraphic].
  - `LIWO_Basis__plaatsgebonden_kans_totaal_{huidig|2050|2100}_{0|20|50|200}`: **location-specific flood probability** that water depth exceeds 0 / 20 / 50 / 200 cm, for today, 2050 and 2100. **Caveat for the future maps**: "huidig" uses current actual dike failure probabilities, while 2050 and 2100 assume the flood defences meet the safety norms that apply for 2050 [verified, Deltares report section 2.1.2]. Future maps can therefore show *lower* probability than today where dikes are currently below norm; a today vs 2050 difference reflects planned dike reinforcement as well as climate. Values are **class codes**: 1 = extreem kleine kans (< 1/30,000 per year), 2 = zeer klein (1/3,000 to 1/30,000), 3 = klein (1/300 to 1/3,000), 4 = middelgroot (1/30 to 1/300), 5 = groot (> 1/30); 0 = not flooded in any scenario; nodata -9999 [codes 1 to 5 verified via GetLegendGraphic; meaning of 0 inferred].
  - Also: `overstromingsrisico_primair_slachtofferrisico_{huidig|2050}`, `overstromingsrisico_primaire_schaderisico_{huidig|2050}` (casualty and damage risk) [listed, not inspected].
- **Kaart1 to Kaart5 mapping [unverified, strongly inferred]**: Kaart1 = grote kans (> 1/30), Kaart2 = middelgroot, Kaart3 = klein, Kaart4 = zeer klein, Kaart5 = extreem klein. Evidence: per the Deltares method report, type B and C have no "grote kans" map and C/D lack the two smallest classes; the per-type coverages match exactly (B starts at Kaart2, C has Kaart2-3, D has Kaart1-3). Confirm with liwo@rws.nl or the viewer before publishing labels.
- Method documentation: Deltares, "Technische uitgangspunten en methode LIWO afgeleide kaarten", 21 Nov 2025 (LIWO version 2025.1.2): https://iplo.nl/publish/pages/245268/11211536-000-zws-0003_v1-0-technische-uitgangspunten-en-methode-liwo-afgeleide-kaarten_voor-publ.pdf [verified]. Note: some scenarios were computed at 100 m and "filled" to 5 m with the median of coarser cells, so 5 m detail is partly cosmetic.
- **Working requests** [verified]. Axis labels are `X`/`Y` (not `x`/`y` or `E`/`N`):
  ```
  # 10 x 10 km clip at native 5 m (2000 x 2000 px, uncompressed big-endian TIFF, 16 to 33 MB, 4 to 8 s)
  https://basisinformatie-overstromingen.nl/geoserver/ows?service=WCS&version=2.0.1&request=GetCoverage
    &format=image/tiff&CoverageId=LIWO_Basis__MaximaleWaterdiepteNederland_Kaart3
    &subset=X(95000,105000)&subset=Y(440000,450000)

  # Whole country at ~250 m (GeoServer needs the OGC grid-axis URIs for SCALESIZE; SCALEFACTOR=0.02 also works)
  ...&CoverageId=LIWO_Basis__plaatsgebonden_kans_totaal_huidig_50
    &SCALESIZE=http://www.opengis.net/def/axis/OGC/1/i(1180),http://www.opengis.net/def/axis/OGC/1/j(1317)
  ```
  The national request took 28 to 40 s; one retry returned an empty reply (curl exit 52). **The server is slow and somewhat flaky**: for production, fetch in ~10 km tiles at native 5 m with retries and cache everything locally. A national 5 m mosaic is about 59,000 x 66,000 px.
- Sanity check from the national 250 m pull of `plaatsgebonden_kans_totaal_huidig_50`, as share of valid cells: class 0 64.7%, 1 4.0%, 2 4.8%, 3 15.3%, 4 9.2%, 5 1.9% [verified; valid cells include some sea and outer water, so the land shares are higher].
- **Licence: UNVERIFIED.** No licence statement found for the LIWO layers on data.overheid.nl or in the GetCapabilities. `AccessConstraints: none` is not a licence. LIWO describes itself as "open data" in a 2020 webinar, but also as a tool for professionals. **Action: email liwo@rws.nl to confirm reuse terms** (Rijkswaterstaat open data is normally CC0, which would make this the best v1 flood layer).

### 3.2 Klimaateffectatlas  **(licence-clean route to the same kind of data)**

- https://www.klimaateffectatlas.nl/nl/data-opvragen : data are **CC BY 4.0**, citation "Klimaateffectatlas, 2026" [verified via fetch summary]. Download via a **request form** (name, organisation, email, intended use) that emails a link; layers also available as **WMS** (view-only, not raster values) and on ArcGIS Online.
- The atlas carries the **same LIWO flood layers** [verified via its public WMS GetCapabilities, `https://cas.cloud.sogelink.com/public/data/org/gws/YWFMLMWERURF/kea_public/wms?service=wms&request=getcapabilities`], e.g. `maximale_waterdiepte_nederland_{grote|middelgrote|kleine|zeer_kleine|extreem_kleine}_kans_20260128`, `plaatsgebonden_overstromingskans_huidig_{0|20|50|200}_cm_20251120`, `plaatsgebonden_overstromingskans_norm_2050_*`, `plaatsgebonden_overstromingskans_norm_plus_klimaatverandering_2100_*`, `droge_verdiepingen_extreem_kleine_kans_20251120`. The layer names also confirm the probability-class naming used for the depth maps.
- The WMS only returns images. Raster values come through the request form; the metadata sheet that lists requestable datasets is a SharePoint folder linked from the data-opvragen page (not opened). Whether the form actually delivers these flood rasters is [unverified].
- If the LIWO licence does not come back as open, request the flood layers here; the CC BY 4.0 terms are explicit.

### 3.3 PDOK: EU Floods Directive (Richtlijn Overstromingsrisico's, ROR) INSPIRE layers

- Hazard areas: OGC API `https://api.pdok.nl/rws/overstromingen-gevarengebied/ogc/v1/collections/hazard_area`; Atom `https://service.pdok.nl/rws/overstromingen-gevarengebied/atom/index.xml`. Risk zones: `https://api.pdok.nl/rws/overstromingen-risicogebied/ogc/v1/collections/risk_zone`. Observed events: `https://api.pdok.nl/rws/overstromingen-gebeurtenis/ogc/v1`. Second ROR cycle 2022 to 2027 [verified].
- Licence **CC0** [verified, atom `<rights>`].
- **Caveat: the INSPIRE-harmonised features carry no useful attributes**: `return_period`, `probability_of_occurrence`, `quantitative_value` are all null in sampled features; IDs like `NL1_RORHISTOV1` [verified]. Only usable as a binary "flood-prone area yes/no" layer. Not view-only, but low information.

### 3.4 Provincial layers

Some provinces publish their own flood-depth maps (e.g. Zeeland "Maximale waterdiepte (beschermd / onbeschermd)", public domain, https://data.overheid.nl/en/dataset/54077-maximale-waterdiepte--beschermd-) [from search, unverified]. Not national, skip.

### 3.5 View-only sources (do not plan on these)

- https://www.overstroomik.nl (citizen site, built on the LIWO composite depth map): view only.
- Klimaateffectatlas WMS layers: rendered images only; use the download form for values.

### 3.6 How to aggregate per hexagon

- Depth: per hexagon, share of land area with max depth > 0, > 0.5 m, > 2 m, and median depth of flooded cells, for one chosen probability class. Kaart3 (scenarios of 1/3,000 per year or more likely) is a reasonable default; Kaart5 is the "anything that could flood" envelope.
- Probability: **area share per class**, never the mean of class codes. A good single number: share of hexagon with plaatsgebonden kans >= class 3 (more than 1/3,000 per year) at > 50 cm depth.
- Mask to land (NBBG groups 1 to 6) so rivers and lakes do not count as "flooded".

---

## 4. Other striking physical layers (brief)

- **Bodemdaling / subsidence**: Rijkswaterstaat Sentinel-1 InSAR point datasets, "Bodembeweging InSAR (harde topografie) Nederland", per satellite track (110, 139, 161, 88), 2015 to 2020, CSV/ZIP on downloads.rijkswaterstaatdata.nl, **CC0** (e.g. https://data.overheid.nl/dataset/15810-bodembeweging-insar--harde-topografie-nederland----sentinel-1-baan-161---20150402-20200628) [from search, unverified details]. Point data (mm/year at buildings/infrastructure) that aggregates well to hexagons (median velocity). Newer and simpler lead: **Copernicus European Ground Motion Service (EGMS) "Ortho" product**, a gridded 100 m vertical velocity layer [lead only, unverified]. Peat areas sinking 1 cm/year would be very striking next to elevation.
- **Peat / soil type**: BRO Bodemkaart (1:50,000) on PDOK, **CC0** (atom `https://service.pdok.nl/bzk/bro-bodemkaart/atom/index.xml`) [CC0 verified, contents not inspected]. Share of peat soils per hexagon is a clean proxy for subsidence-prone land.
- **Polders vs not**: no single national "polder" dataset found. Proxies: (a) % below NAP from AHN (Section 1); (b) dike-ring / primary flood defence segment areas (dijktrajecten) [not researched]; (c) waterboard peilgebieden (fixed water-level areas) are per waterschap, not national on PDOK [unverified].
- **Distance to coast / height above nearest major water**: derivable from NBBG water classes (80 to 83 Noordzee/Wadden etc.) with a distance transform; no download needed.
- **Land reclamation age** ("when was this land made"): striking for Flevoland/IJsselmeer polders, but no ready dataset identified [idea only].

---

## 5. Recommendation

### v1 (ship with these)

1. **Elevation: AHN4 DTM 5 m** from the HWH basisdata portal (4.43 GB, national, 2020 to 2022, CC0 on PDOK / attribute AHN anyway). Zonal stats per gemeente, wijk, buurt and hexagon directly from the 5 m raster with `exactextract`: mean, median, p10, p90, % of valid cells below NAP, valid-cell fraction. Use the PDOK WCS (`dtm_05m` with `SCALESIZE`) only for quick previews and the sanity check (national ~26.7% below NAP). Pin the tile list and sha256 values because the portal path looks temporary.
2. **Land use: CBS NBBG2022** publicatiebestand GPKG (944 MB, attribution to CBS required). Hexagons: intersect and compute area shares for built-up / agriculture / nature / water (plus greenhouse share as a bonus). Admin levels: use CBS "Bodemgebruik; wijk- en buurtcijfers 2022" so numbers match CBS.
3. **Flood exposure: LIWO plaatsgebonden overstromingskans (huidig, > 50 cm) and MaximaleWaterdiepteNederland**, fetched via WCS in tiles, **conditional on confirming the licence with liwo@rws.nl**. If not confirmed in time, request the same layers (confirmed present in its WMS, dated Nov 2025 / Jan 2026) via the **Klimaateffectatlas download form (CC BY 4.0)**. As a fallback, use the PDOK ROR hazard areas (CC0) as a simple yes/no "flood-prone" share.

### Later

- **AHN5/AHN6 "newest elevation" mosaic** once AHN6 is national (expected after the 2027 flights [unverified]); allows a "height change since AHN4" layer.
- **2050 / 2100 flood probability** (same LIWO coverages with `_2050_` / `_2100_`): a future scenario *assuming defences meet the 2050 norms*. Label it that way; it is not a pure climate-change layer and can show lower risk than today.
- **Subsidence** from EGMS Ortho or RWS InSAR, and **peat share** from the BRO Bodemkaart.
- **LGN2024 dominant crop** per hexagon (CC BY 4.0) for an agriculture detail layer.
- **NBBG change 2020 to 2022** from the mutatiebestand once a third yearly edition (2024) exists.

### Skip

CORINE and CLCplus (too coarse or login-gated), Urban Atlas (cities only), Copernicus/SRTM global DEMs (wrong kind of model, too inaccurate), ESA WorldCover as a primary layer (2021 only, cover not use; fine as a cross-check), TOP10NL as a land-use source (11.3 GB, NBBG already digests it).

### Open items to verify before build

- LIWO reuse licence (email liwo@rws.nl).
- LIWO Kaart1 to Kaart5 to probability-class mapping (inferred, not confirmed).
- AHN5 status conflict (ahn.nl "AHN5 flights in 2026" vs AHN6 holding 2025/2026 tiles).
- Whether the basisdata `20230609_tmp` URLs are the intended long-term distribution path (ask via the ahn.nl contact or check the dataroom periodically).
- Exact CBS StatLine table IDs for bodemgebruik per wijk/buurt 2022.
