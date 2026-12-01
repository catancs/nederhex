# 03 Geometry, land/water, basemap and delivery stack

Research date: 2026-12-01. Scope: boundaries and land masks, BAG for dasymetric placement, basemap choice, web delivery stack, and place search. No app code.

Conventions in this file:

- **[verified]** means checked today against the live endpoint, file header or primary document (curl, capabilities XML, Atom feed, official PDF).
- **[measured]** means a number produced by a local experiment in this session (scripts and outputs were in the session scratchpad, not in the repo).
- **[unverified]** means from memory, secondary sources or inference. Check it before relying on it.

---

## 1. Land vs water

### 1.1 The key finding: three different "outlines" of the Netherlands

There are three tiers, and only the third is true land. Mixing them up is the most likely way to get densities wrong.

| Tier | What it covers | Source | NL total |
|---|---|---|---|
| A. Territory | Everything assigned to a municipality, including the municipal part of the North Sea, Waddenzee, IJsselmeer | BRK Bestuurlijke Gebieden `Landgebied` / `Gemeentegebied` | 41,543 km² [measured, polygon area of `Landgebied` in EPSG:28992] |
| B. "NEE" outline (no large waters) | Territory minus the big named waters; small inland water (canals, ditches, the IJ, most lakes) is still inside | CBS Wijk- en Buurtkaart features with `water = 'NEE'`, and CBS gebiedsindelingen (same geometry) | 35,080 to 35,088 km² [measured, union of the 342 `gemeente_*` polygons] |
| C. True land | B minus all water wider than 6 m and at least 1 ha | Only as an attribute (`oppervlakteLandInHa`) in the Wijk- en Buurtkaart, or as geometry in CBS (N)BBG land use | 33,647 km² [measured, sum of `oppervlakteLandInHa` over the 342 NEE municipalities, Wijk- en Buurtkaart 2025] |

Worked example, Amsterdam (GM0363), Wijk- en Buurtkaart 2025 via PDOK WFS [verified + measured]:

- NEE polygon: 22,073 ha. JA polygon: 2,292 ha. Sum: 24,365 ha, which equals `oppervlakteTotaalInHa` exactly.
- But `oppervlakteLandInHa` = 18,812 ha. So the NEE polygon still contains about 3,261 ha of inland water.

Consequences:

1. **Densities for municipalities, wijken and buurten must use the attribute `oppervlakte_land_in_ha`** (WFS name `oppervlakteLandInHa`), not polygon area. CBS's own `bevolkingsdichtheidInwonersPerKm2` uses land area. This is also how CBS defines it: "De oppervlakte land is bepaald door het meest recente digitale bestand Bodemgebruik te combineren met het digitale bestand van gemeente-, wijk- en buurtgrenzen." (Toelichting Wijk- en Buurtkaart 2023, 2024 en 2025, section 5.12) [verified].
2. **Hexagon land fractions need a real water layer**, not the NEE outline. Best fit: CBS NBBG2022, because CBS derives its own land areas from the Bestand Bodemgebruik, so hex totals will reconcile with buurt totals. Fallback: TOP10NL `waterdeel_vlak`.
3. Caveat from the same Toelichting: municipal total area includes "buitenwater" (tidal: Waddenzee, Ooster/Westerschelde, the municipal North Sea), but wijk and buurt water area is inland water only. So buurt areas do not sum to the municipal total for coastal municipalities [verified].

### 1.2 CBS Wijk- en Buurtkaart (boundaries with water split)

- How water is split: the WATER field has three values: `JA` (water), `NEE` (land), `B` (the Belgian enclaves around Baarle-Nassau, coded GM0998 Buitenland) [verified, Toelichting].
- Which waters are split off: fictitious buurten coded `9998` for Waddenzee (incl. Eems and Dollard), Noordzee, Ooster- and Westerschelde. Code `9997` for IJsselmeer, Markermeer, Haringvliet, Hollands Diep, Grevelingen, Krammer, Volkerak, Veerse Meer, Markiezaatsmeer and the Flevoland randmeren. The land/water border follows the latest Bestand Bodemgebruik [verified, Toelichting section 1].
- Feature counts in 2025 (PDOK WFS, `resultType=hits`) [verified]:
  - gemeenten: 342 NEE + 81 JA (+1 B)
  - wijken: 3,423 NEE + 81 JA
  - buurten: 14,729 NEE + 93 JA
- Geometry is full resolution, not generalised ("Dit bestand bevat de volledige geometrie en is dus niet gegeneraliseerd") [verified, CBS page].

Downloads [verified by HTTP HEAD and directory listing today]:

| File | URL | Size | Last-Modified |
|---|---|---|---|
| WBK 2026 v1 | https://geodata.cbs.nl/files/Wijkenbuurtkaart/WijkBuurtkaart_2026_v1.zip | 109.2 MB | 2026-11-18 |
| WBK 2025 v2 | https://geodata.cbs.nl/files/Wijkenbuurtkaart/WijkBuurtkaart_2025_v2.zip | 104.8 MB | 2026-11-18 |
| WBK 2024 v3 | https://geodata.cbs.nl/files/Wijkenbuurtkaart/WijkBuurtkaart_2024_v3.zip | 106.7 MB | 2026-11-18 |
| WBK 2025 (PDOK GeoPackage) | https://service.pdok.nl/cbs/wijken-en-buurten-2025/atom/downloads/wijkenbuurten_2025.gpkg | 219.7 MB | 2026-06-03 |
| Directory listing | https://geodata.cbs.nl/files/Wijkenbuurtkaart/ | | |
| Toelichting PDF | https://www.cbs.nl/-/media/cbs/onze-diensten/methoden/onderzoek/pdf/2025/toelichting-wijk-en-buurtkaart-2023-2024-en-2025.pdf | | |
| PDOK WFS 2025 | https://service.pdok.nl/cbs/wijkenbuurten/2025/wfs/v1_0?request=GetCapabilities&service=WFS (layers `wijkenbuurten:gemeenten`, `wijken`, `buurten`) | | |

Versioning: the CBS page says v0 "bevat alleen de grenzen geen kerncijfers". Later versions add key figures. **`WijkBuurtkaart_2025_v2.zip` checked today**: it holds a single file, `wijkenbuurten_2025_v2.gpkg` (197 MB), with tables `gemeenten` (424 rows, 162 columns), `wijken` (3,505 rows, 164 columns) and `buurten` (14,823 rows, 167 columns). The columns include `water`, `aantal_inwoners`, `bevolkingsdichtheid_inwoners_per_km2`, `oppervlakte_totaal_in_ha`, `oppervlakte_land_in_ha` and `oppervlakte_water_in_ha` [verified]. A year's figures keep filling in over about two years.

**Sentinel values**: CBS uses negative codes such as `-99997` for missing, secret or not-applicable figures (seen on the JA water and Buitenland records) [verified for -99997; the full list is in the Toelichting]. Any pipeline that sums or divides must treat values below 0 as null first, or totals and densities go silently wrong.

**One reference year for everything**: BU and WK codes change every year, so boundaries, key figures, the vk100 squares and the search index must all use the same year. **2025** is the consistent choice today, because Locatieserver's 14,729 buurten match 2025 and the 2026 gebiedsindelingen do not have wijk or buurt yet [verified].

**License conflict, record all three and attribute either way:**

- PDOK WFS 2025 capabilities: `AccessConstraints` = CC0 1.0 (https://creativecommons.org/publicdomain/zero/1.0/deed.nl) [verified].
- PDOK Atom feed for the 2025 GeoPackage: CC BY 4.0 [verified].
- CBS Toelichting: "Bij visualisering van grenzen of bij visualisering van gegevens met behulp van dit digitale bestand dient te worden vermeld: © Kadaster / Centraal Bureau voor de Statistiek, 2024" (the year in the PDF text looks stale) [verified]. The CBS web page: "Publicatie van digitale geometrie is toegestaan mits het CBS en het Kadaster als bronnen worden vermeld." [verified].
- Recommendation: always show "© Kadaster / CBS" plus the year in the map attribution. This satisfies all three.

### 1.3 CBS gebiedsindelingen (generalised boundaries, ideal for display)

- WFS 2025: https://service.pdok.nl/cbs/gebiedsindelingen/2025/wfs/v1_0?request=GetCapabilities&service=WFS. It has `gemeente_`, `wijk_` and `buurt_gegeneraliseerd`, `*_niet_gegeneraliseerd`, `*_labelpoint`, plus about 25 other regional divisions (provincie, COROP, GGD, veiligheidsregio, and others) [verified].
- WFS 2026 currently has only gemeente, provincie, landsdeel and the COROP variants (no wijk or buurt yet) [verified].
- OGC API Features (all years in one collection, filter with `jaarcode`): https://api.pdok.nl/cbs/gebiedsindelingen/ogc/v1/collections. Example: `.../collections/buurt_gegeneraliseerd/items?f=json&limit=1000&jaarcode=2025`. Paging with `next` links returned 14,729 buurten and 3,423 wijken [verified]. The WFS caps a request at 1,000 features, so use the OGC API or ogr2ogr (which pages) [verified].
- License: CC BY 4.0 (WFS capabilities) [verified].
- The geometry is the NEE outline (tier B). Amsterdam's generalised polygon is 22,083 ha versus 22,073 ha non-generalised [measured]. So it is not a land mask.
- Bulk zips: https://geodata.cbs.nl/files/Gebiedsindelingen/ : `cbsgebiedsindelingen2016_heden.zip` (734 MB), `cbsgebiedsindelingen2026_heden_nietgegeneraliseerd.zip` (586 MB) [verified].
- Size of 2025 generalised GeoJSON (EPSG:4326, code + name only) [measured]: buurten 13.2 MB raw / 2.7 MB gzip; wijken 5.3 MB / 1.4 MB; gemeenten 0.7 MB gzip.

### 1.4 BRK Bestuurlijke Gebieden (Kadaster)

- WFS: https://service.pdok.nl/kadaster/bestuurlijkegebieden/wfs/v1_0 (layers `Gemeentegebied`, `Provinciegebied`, `Landgebied`). OGC API: https://api.pdok.nl/kadaster/bestuurlijkegebieden/ogc/v1/collections [verified].
- GeoPackage: https://service.pdok.nl/kadaster/brk-bestuurlijke-gebieden/atom/downloads/BestuurlijkeGebieden_2026.gpkg (14.5 MB). A provisional `Voorlopige_BestuurlijkeGebieden_2027.gpkg` is also listed [verified].
- License: CC BY 4.0 [verified].
- **Not land-only.** `Landgebied` measures 41,543 km² [measured], the full territory including sea and lakes. Use it only for the national border line, never as a density denominator or land mask.

### 1.5 CBS (Nieuw) Bestand Bodemgebruik: the real land/water geometry

- This is the source CBS itself uses for land area. Water is categories 70 to 83 [verified, Productbeschrijving NBBG2022 Appendix]:
  - 70 IJsselmeer en Markermeer
  - 71 Afgesloten zeearm
  - 72 Rijn en Maas
  - 73 Randmeer
  - 74 Spaarbekken
  - 75 Recreatief binnenwater
  - 76 Binnenwater voor delfstofwinning
  - 77 Vloei- en slibveld
  - 78 Overig binnenwater
  - 80 Waddenzee, Eems en Dollard
  - 81 Oosterschelde
  - 82 Westerschelde
  - 83 Noordzee

  Land is main groups 1 to 6. 90 Buitenland can be either.
- Water definition: BRT/TOP10NL waterdeel polygons at least 6 m wide (including drying areas up to high water), minimum 1 ha [verified].
- Downloads, from https://geodata.cbs.nl/files/Bodemgebruik/NBBG2022/ [verified]:
  - `CBS_Publicatiebestand_NBBG2022_v1_def_GPKG.zip` (944 MB). This is the dissolved, single-part publication file.
  - `CBS_Mutatiebestand_NBBG2022_v1_def_GPKG.zip` (2.18 GB). It contains the 2020 and 2022 reference years.
  - `Productbeschrijving NBBG2022 (NL.V1).pdf` and `Leesmij_Readme_NBBG2022.txt`.
  - A PDOK-prepared copy: https://geodata.cbs.nl/files/Bodemgebruik/Publicatie_PDOK/bestand_bodemgebruik_2022.zip (1.0 GB).
- License: "Het Bestand Bodemgebruik release 2022 v1 mag vrijelijk gebruikt worden, doch vermelding van het Centraal Bureau voor de Statistiek (CBS) is verplicht." [verified, Productbeschrijving section 3.4]. I did not find a live PDOK WFS for NBBG2022 under the obvious URL patterns. The CBS page says one exists, so find it via the NGR (keyword "Bodemgebruik") [unverified].
- Caveat: the reference year is 2022, while the boundaries are 2025 or 2026. New land (for example Marker Wadden, IJburg expansion) may be off by a few years. That is acceptable for a 1 km² hex.

### 1.6 BRT TOP10NL water polygons (fallback or cross-check)

- OGC API, collection `waterdeel_vlak`, attributes include `typewater` (for example "meer, plas"), `getijdeinvloed`, `breedteklasse`, `hoofdafwatering`: https://api.pdok.nl/brt/top10nl/ogc/v1/collections/waterdeel_vlak/items?f=json [verified]. The API redirects to `https://api.pdok.nl/kadaster/brt-top10nl/ogc/v1/...` [verified].
- Bulk downloads, from https://service.pdok.nl/brt/topnl/atom/top10nl.xml [verified]:
  - `https://service.pdok.nl/kadaster/brt-topnl/atom/downloads/top10nl_Compleet.gpkg` is **11.3 GB**. It holds all themes, and you cannot download only water.
  - The GML zip is 2.87 GB.
  - TOP250NL GeoPackage, 49.8 MB: https://service.pdok.nl/kadaster/brt-topnl/atom/downloads/top250nl_Compleet.gpkg. Too coarse for 1 km² clipping, but fine as a display-only coastline.
- License: CC BY 4.0 (credit Kadaster) [verified].
- PDOK terms require bulk extraction via Atom feeds, not by paging an API for the whole country (see section 3.1). So for TOP10NL water, take the 11.3 GB GeoPackage once, or prefer NBBG.

### 1.7 How to treat hexagons on coasts and lakes

Recommended rules (design proposal, not a standard):

1. Build the grid in **ETRS89-LAEA (EPSG:3035)**, which is equal-area. A pointy hexagon with side `s = sqrt(2A / (3*sqrt(3)))` gives exactly A = 1.000 km² (s ≈ 620.4 m) [measured].
2. Compute `land_km2` per hex = area of (hex ∩ NBBG polygons with a land code, main groups 1 to 6, i.e. `code < 70`). NBBG covers the whole municipal territory, land and water, so selecting the land classes directly is simpler than subtracting water from the NEE outline. Store `land_frac`. The undissolved mutatiebestand, split by map sheet, will probably overlay faster than the dissolved publication file with its huge connected water networks [unverified].
3. **Drop** a hex when `land_frac < 0.05` **and** BAG residential count = 0. Keep a mostly-water hex if people live there, for example houseboats or islands.
4. **Density = population / land_km2**, not / 1 km². Without this, coastal and lakeside hexes look artificially empty. For very small land fractions (< 0.15), consider showing density as "n/a" or flagging it, because the ratio becomes noisy.
5. **Draw unclipped hexes** for the Hexpaña look, with the land fraction used only in the maths. Optionally clip only along the sea and large lakes (NBBG 70, 71, 73, 80 to 83) for a crisper coastline. Do not clip on ditches and canals, or the hexes turn ragged. This is a visual call; prototype both.
6. Experiment [measured]: a 1 km² LAEA grid over the **NEE outline** (generalised) gave 36,443 hexes kept (33,353 fully inside, 3,090 partial) and 460 dropped below 5%. Using true land (NBBG) will drop a few more on the IJsselmeer edges and lower the land fraction in Zeeland, Friesland lakes and Amsterdam. My land fractions were computed on the generalised outline, so a real pipeline should use NBBG or the `niet_gegeneraliseerd` layers.

---

## 2. BAG for dasymetric placement

### 2.1 Feasibility

Yes, BAG works well as an **ancillary weight**:

- **Weight**: count of verblijfsobjecten whose `gebruiksdoel` contains `woonfunctie` and whose status is in use. Optionally weight by `oppervlakte` (m² floor area).
- **Add ligplaatsen and standplaatsen**. These are houseboats and caravan or trailer pitches, which are also residential addresses. This matters for Amsterdam canals and holiday parks. The BAG GeoPackage delivers addresses for "standplaatsen, ligplaatsen en verblijfsobjecten" [verified, Beschrijving BAG GeoPackage v1.1].
- **Method**: for each buurt, `pop_hex_part = pop_buurt * (weight in hex ∩ buurt) / (weight in buurt)`. Then sum the parts per hex. Apply the same to households. For averages like income or age, use weighted averages of buurt values by residential count.

### 2.2 Better primary source, BAG as the cross-check

CBS publishes population **directly on 100 m and 500 m squares**:

- https://geodata.cbs.nl/files/Vierkant_statistiek/2025/2026-cbs_vk100_2025_v1.zip (37.7 MB)
- https://geodata.cbs.nl/files/Vierkant_statistiek/2025/2026-cbs_vk500_2025_v1.zip (9.3 MB)

Both verified to exist today; content and suppression rules are for the data-sources research file.

For hex population, aggregating 100 m squares into 1 km² hexes (by square centroid or area share) is closer to the truth than BAG dasymetry. Use BAG to:

- (a) redistribute any squares whose values are suppressed for privacy [unverified that suppression applies to the population count itself]
- (b) weight buurt-only variables such as income or inequality into hexes
- (c) sanity-check totals

### 2.3 Downloads

- **BAG GeoPackage ("bag-light")** [verified, Atom feed https://service.pdok.nl/lv/bag/atom/bag.xml]:
  - URL: https://service.pdok.nl/kadaster/bag/atom/downloads/bag-light.gpkg
  - Size: **7,834,460,160 bytes (7.8 GB)**
  - EPSG:28992
  - Updated monthly; the 2026-12-01 version is live today.
  - Contains only current records (no history). Objects with the statuses "niet gerealiseerd", "pand gesloopt", "ten onrechte opgevoerd" and "ingetrokken" are excluded [verified, Kadaster product page].
- **Content and fields** [verified, Beschrijving BAG GeoPackage v1.1, https://www.kadaster.nl/documents/1953498/2762071/Beschrijving+BAG+GeoPackage_1.1.pdf]:
  - Layers include `verblijfsobject` and `woonplaats`, plus pand, ligplaats and standplaats.
  - Fields include `gebruiksdoel` (filter example: `"gebruiksdoel" like '%woonfunctie%'`), `oppervlakte`, `bouwjaar` and `bronhouder_identificatie` (4-digit municipality code).
  - Exact layer names other than `verblijfsobject` and `woonplaats` are [unverified]; check with `ogrinfo`.
- **Full BAG 2.0 extract (XML, with history)**: https://service.pdok.nl/kadaster/bag/atom/downloads/lvbag-extract-nl.zip, 3.66 GB [verified]. Not needed.
- **OGC API (small lookups only)**: https://api.pdok.nl/kadaster/bag/ogc/v2/collections. Collections: `adres`, `ligplaats`, `pand`, `standplaats`, `verblijfsobject`, `woonplaats` [verified].
  - The API **includes withdrawn objects**. Sample record status: "Verblijfsobject ingetrokken". So filter on status "Verblijfsobject in gebruik" (and "in gebruik (niet ingemeten)") [verified status field; filter values per BAG catalogue, unverified exact strings].
  - Not for bulk extraction, see PDOK terms below.
- **License**:
  - Atom feed: CC0 1.0 [verified].
  - Kadaster product page: "Creative Commons Public Domain Mark v1.0" [verified].
  - Either way it is public domain, no attribution required. Crediting "BAG, Kadaster" is still good practice.

### 2.4 Practical notes

- The 7.8 GB GeoPackage is a SQLite file, so it is not range-friendly and must be downloaded in full. Extract once to a slim GeoParquet of residential points, roughly 8 to 9 million rows of id, x, y, oppervlakte and type [row count unverified]:

  ```
  duckdb -c "INSTALL spatial; LOAD spatial;
    COPY (SELECT identificatie, oppervlakte, geom FROM ST_Read('bag-light.gpkg', layer='verblijfsobject')
          WHERE gebruiksdoel LIKE '%woonfunctie%')
    TO 'bag_res.parquet' (FORMAT parquet);"
  ```

  (Command shape only, not run here; layer and column names should be checked with `ogrinfo` first.)
- BAG points are address points inside buildings. A large apartment block is many points at almost the same spot, which is exactly what you want for weighting.

---

## 3. Basemap options for a free static site

Requirement: a light basemap, MapLibre GL, no API key, a public hobby site, and city labels on top of the hex fill.

### 3.1 PDOK BRT-Achtergrondkaart vector tiles (Kadaster, official Dutch)

- OGC API base: https://api.pdok.nl/kadaster/brt-achtergrondkaart/ogc/v1 [verified].
- Style list: https://api.pdok.nl/kadaster/brt-achtergrondkaart/ogc/v1/styles?f=json [verified]. Vector styles available, each in WebMercatorQuad, NetherlandsRDNewQuad and EuropeanETRS89_LAEAQuad:
  - `standaard`
  - `standaard_zonder_labels`
  - `luchtfoto_labels`
  - `darkmode`
- MapLibre style URL, for example: https://api.pdok.nl/kadaster/brt-achtergrondkaart/ogc/v1/styles/standaard__webmercatorquad?f=mapbox. Tiles: `.../tiles/WebMercatorQuad/{z}/{y}/{x}?f=mvt` (note **y before x**). Glyphs are served by PDOK. The style has 19 layers; the labels are the symbol layers `annotatie`, `straatnamen` and `waterdeelvlak_label` [verified].
- **No grey or pastel vector style.** Grey (`grijs`), `pastel` and `water` exist only as **raster WMTS** layers: https://service.pdok.nl/brt/achtergrondkaart/wmts/v2_0?request=GetCapabilities&service=WMTS [verified]. A light vector look means downloading the `standaard` style JSON and recolouring it, then self-hosting the style file while still pointing at PDOK tiles.
- CORS: `Access-Control-Allow-Origin: *`, `Cache-Control: public, max-age=3600` [verified].
- License: CC BY 4.0 (landing page `license` link). Attribution: "Kadaster / BRT" [verified].
- Coverage:
  - Tiles outside the Netherlands return HTTP 204 (tested a tile near Antwerp), so Belgium and Germany show as blank [verified for one tile].
  - Place labels (`annotaties`, vistext `plaatsnamen`) appear from z7. At z6 there are no city labels [verified by decoding tiles].
  - Labels are official Dutch names only ("'s-Gravenhage", "'s-Hertogenbosch"). There is no English or "Den Haag" variant [verified sample].
- Terms (PDOK Producten- en Dienstencatalogus voor afnemers, Oct 2023, https://www.pdok.nl/documents/d/pdok/pdok_pdc_afnemers-oktober-2023-v1-1) [verified]:
  - Free for everyone ("kosteloos beschikbaar").
  - Availability target at least 99.0% (INSPIRE level).
  - **Websites must send a Referer header.** Browsers send the origin by default under `strict-origin-when-cross-origin`, so a normal GitHub Pages site complies without code [inference, unverified in practice]. Without it you cannot claim the service level.
  - **Bulk extraction must use the Atom feeds.**
  - No numeric rate limit is published [verified absence in that document; there may be undocumented throttling, unverified].

### 3.2 OpenFreeMap (OSM, OpenMapTiles schema)

- Style URLs: https://tiles.openfreemap.org/styles/positron (also `liberty`, `bright`, `dark`, `fiord`) [verified that positron returns 200 with `access-control-allow-origin: *`].
- From https://openfreemap.org/ [verified]:
  - No API key, no registration, no cookies.
  - "no limits on the number of map views or requests".
  - Commercial use allowed.
  - Attribution required (OpenFreeMap, OpenMapTiles, OpenStreetMap). MapLibre shows it automatically from the TileJSON.
  - No SLA; funded by donations.
- Positron's place labels use `coalesce(name_en, name)` [verified in style JSON], so they come out in English where OSM has `name:en`. For a Dutch UI you would edit `text-field` to `name:nl` or `name`. That is a small style patch, applied at runtime with `setLayoutProperty`.
- It covers Belgium and Germany, which gives context around the borders.
- Observed oddity: the style's vector source currently points at `https://tiles.openfreemap.org/backup_planet` [verified]. That shows they rotate tile sets, so do not pin tile URLs; always load their style or TileJSON.

### 3.3 Protomaps basemap PMTiles (OSM, self-hosted file)

- Daily planet builds at https://build.protomaps.com/YYYYMMDD.pmtiles. The 2026-12-01 build is 139.98 GB, version 4.15.2 [verified via https://build-metadata.protomaps.dev/builds.json]. Docs: https://docs.protomaps.com/basemaps/downloads.
- **Netherlands extract sizes** (`pmtiles extract --bbox=3.2,50.7,7.3,53.6 --dry-run`, go-pmtiles v1.31.2) [measured]:

| maxzoom | archive size |
|---|---|
| 10 | 29 MB |
| 12 | 184 MB |
| 14 | 830 MB |
| 15 | 2.0 GB |

- Flavors: `light`, `dark`, `white`, `grayscale`, `black`. The last three are meant for data visualisation [verified, https://docs.protomaps.com/basemaps/flavors].
- Fonts and sprites are hosted at https://protomaps.github.io/basemaps-assets/ (for example `sprites/v4/light.json` returns 200) [verified].
- Label language via `@protomaps/basemaps` `layers(source, namedFlavor("white"), {lang: "nl"})` [unverified signature, from memory].
- License: data ODbL "Produced Work", OSM attribution required [verified].
- **GitHub hosting limits**: git blocks files over 100 MiB and warns over 50 MiB; published Pages sites are limited to 1 GB; soft bandwidth limit 100 GB/month [verified, docs.github.com]. Consequences:
  - The z10 extract (29 MB) can be committed.
  - z12 (184 MB) cannot be committed. It could be produced in a GitHub Actions build and uploaded as the Pages artifact, which avoids git. That route is [unverified]; it stays under 1 GB.
  - Whether Pages serves Git LFS objects is not stated in the GitHub docs [unverified; widely reported that it does not].
  - GitHub Pages does honour HTTP Range requests (`206 Partial Content`, `accept-ranges: bytes`, CORS `*`), which PMTiles needs [verified on a github.io file].
  - z10 is too coarse for a street-level view but enough for a choropleth backdrop, because overzoom at z11 to z13 only blurs roads.

### 3.4 CARTO Positron

- **Ruled out for keyless use.** The terms updated 29 Sep 2026 (https://carto.com/legal/basemap-terms/) require "Customer's own unique API keys". Free non-commercial use is up to 5 M requests a month, and keyless requests may be watermarked. "From 1 December 2026, Section 12.d applies to all Customers." [verified]. A personal hobby site would qualify as non-commercial with a free key, but it adds a key in public client code and a dependency on terms that just changed.

### 3.5 Basemap verdict

| Option | Key | Light style | Labels NL/EN | Outside NL | Cost/risk |
|---|---|---|---|---|---|
| PDOK BRT vector | none | needs recolour of `standaard` | Dutch official only, from z7 | blank | government, free, Referer needed |
| OpenFreeMap Positron | none | yes, out of the box | OSM `name`, `name:nl`, `name:en` | yes | donation-funded, no SLA |
| Protomaps z10 self-host | none | `white` or `grayscale` | `lang` option | yes | 29 MB in repo, fully self-contained |
| CARTO Positron | **required** | yes | OSM | yes | new terms, key in client |

**Primary: OpenFreeMap Positron. Fallback: a self-hosted Protomaps `white` z10 extract** behind a config switch. Both are OSM-based, both have bilingual labels and no key. Use PDOK BRT only if an "official Dutch" look is wanted. In every case, add the hex and boundary fills **before the basemap's first symbol layer** (`map.addLayer(layer, firstSymbolId)`) so city labels stay above the hexes and readable.

---

## 4. Delivery stack

### 4.1 Test data used for the numbers below [measured]

- **Hex layer**: 36,443 hexes of 1 km² (LAEA). Seven numeric attributes with realistic magnitudes and rounding: pop (int), dens (int), age (1 decimal), income (int), gini (2 decimals), households (int), elevation (1 decimal). Values are random, so real data will compress somewhat better.
- **Admin layers**: the CBS 2025 generalised gemeente (342), wijk (3,423) and buurt (14,729), with code + name only.
- **Tiles**: tippecanoe v2.79.0 with `--detect-shared-borders --no-feature-limit --no-tile-size-limit`. Per-feature zoom ranges were set with the `"tippecanoe": {"minzoom", "maxzoom"}` member:
  - gemeente z4 to z9
  - wijk z8 to z11
  - buurt z10 to z13
  - hex z9 to z13

  Note: tippecanoe's `-L '{"file":..., "layer":...}'` JSON form does **not** take minzoom or maxzoom. A first attempt that relied on it put all 14,729 buurten and 36,443 hexes into the z5 tile (860 KB to 1.5 MB) [measured].
- Scale check: at 52° N, z9 is about 190 m per CSS pixel, so a 1 km² hex is about 5 px wide at z9, 10 px at z10 and 21 px at z11 [computed]. Hexes become legible from about z10.

### 4.2 Measured sizes

| Artefact | Total | Notes |
|---|---|---|
| PMTiles, all 4 layers, hex **with** 7 attributes | 20.8 MB | max tile 112 KB gzip (z9), mean ≤ 54 KB at any zoom; z4 to z7 tiles ≤ 27 KB |
| PMTiles, all 4 layers, hex **geometry + id only** | 13.0 MB | max tile 105 KB (z8), z9 max 61 KB |
| Hex values as JSON array `[id, 7 values]` | 1.39 MB raw / 0.54 MB gzip | for client-side join |
| Hex geometry GeoJSON (5-decimal coords, id only) | 8.2 MB raw / 1.2 MB gzip | whole country |
| Hex GeoJSON with 7 attributes | 10.9 MB raw / 2.1 MB gzip | |
| Buurt / wijk / gemeente GeoJSON (gen.) | 2.7 / 1.4 / 0.7 MB gzip | |
| Static search index (21k names + point + bbox) | 1.56 MB raw / ~0.43 MB gzip | estimate, placeholder woonplaats rows |
| H3 resolution check | res 8 = 0.60 to 0.65 km² (mean 0.62, **8.8% spread across NL**); res 7 = 4.2 to 4.6 km² | there is no ~1 km² H3 level, and H3 is not equal-area |

### 4.3 Options compared

**(a) MapLibre GL + PMTiles on GitHub Pages**

- One ~15 to 20 MB `.pmtiles` file is fetched by HTTP range requests. A phone view at z9 to z10 loads about 4 to 8 tiles, roughly 200 to 500 KB [derived from the measured tile sizes].
- Strengths:
  - Only what is visible is loaded.
  - Native zoom ladder (country, then gemeente, wijk, buurt, hex).
  - Labels interleave with the basemap natively.
  - `promoteId` plus `setFeatureState` enables hover and highlight.
- Switching between the 7 variables is a paint-expression change, so tiles are not re-downloaded.
- Weaknesses:
  - A tippecanoe build step.
  - Hex geometry is baked to the tile grid. Accurate enough at 4096 extent.
  - Attributes duplicated across zooms inflate the file a bit.
- Variant (a2): **geometry-only tiles (13 MB) plus one `values.json` (~0.5 MB gzip)** joined in the browser with `setFeatureState` for every visible feature, and paint driven by `feature-state`. Pros: smaller tiles, and new years or variables need no re-tiling. Con: feature-state must be re-applied as tiles load (`sourcedata` events). This is more code, and slow when calling setFeatureState for ~40k features is [unverified on low-end phones]. Data-driven properties directly in tiles is the simpler default.
- Libraries: `maplibre-gl` + `pmtiles` (protocol `pmtiles://`).

**(b) deck.gl H3HexagonLayer with JSON or Parquet**

- Payload is tiny: cell id + values, about 0.5 MB gzip. Hex geometry is computed client-side.
- deck.gl renders 40k polygons easily on desktop. On mobile, WebGL2 memory and the initial H3-to-polygon computation are the risks [unverified, no device test].
- **H3 does not fit the "equal-area ~1 km²" requirement**: res 8 is 0.62 km² with an 8.8% area spread inside NL [measured], and res 7 is ~4.4 km². Densities would need per-cell area correction, and the hexes are rotated and irregular relative to the map, unlike the Hexpaña look.
- Labels over the data need `MapboxOverlay({interleaved: true})` with a `beforeId`. That works, but it adds a second rendering stack (deck.gl ≈ several hundred KB of JS) [size unverified].
- The 14k buurt polygons would still need GeoJSON or MVT, so you end up shipping polygons anyway.

**(c) Plain GeoJSON per level**

- Simplest pipeline (ogr2ogr / duckdb straight to `.geojson`), with no tile tooling.
- Country-level startup must fetch the hex layer (2.1 MB gzip, ~11 MB parsed) or lazily load buurten (2.7 MB gzip, 13 MB parsed). MapLibre's GeoJSON source tiles in a worker (geojson-vt), so it works, but parse time and memory on mid-range phones are a real risk at about 25 MB of JSON [unverified, no device test].
- Fine as a **prototype** and for the 342-municipality layer.

**Mobile performance summary**: with (a) the device only ever holds visible tiles, and the largest measured tile is 112 KB gzip. That is the safest of the three for roughly 40k hexes plus 14.7k buurten. Real-device frame rates have not been measured [unverified]. Test on a mid-range Android before committing.

### 4.4 Recommendation for the stack

**Option (a): MapLibre GL JS + one PMTiles archive on GitHub Pages, data-driven styling from attributes in the tiles.** Keep (a2) feature-state joining as an optimisation if the file grows with multiple years.

Pipeline sketch (tools: GDAL/ogr2ogr, DuckDB spatial, Python with shapely/pyproj, tippecanoe, go-pmtiles):

1. **Fetch** (Atom or CBS file server, once; cache in `data/raw/`):
   - `WijkBuurtkaart_2025_v2.zip` (boundaries + `oppervlakte_land_in_ha` + key figures, verified)
   - CBS gebiedsindelingen 2025 generalised gemeente, wijk and buurt (OGC API with `jaarcode=2025`, or the zip)
   - NBBG2022 publication GeoPackage (water classes 70 to 83)
   - `bag-light.gpkg` (residential points)
   - CBS vk100 2025 (population squares)
2. **Land mask**: select the NBBG2022 polygons with land codes (`< 70`) in EPSG:28992 (DuckDB spatial `ST_Read`). Intersect them with the hex grid directly; there is no need to dissolve the whole country first.
3. **Grid**: Python generates 1 km² pointy hexes in EPSG:3035 over the NL bbox, with id = `col_row`. Compute `land_km2` by intersecting with the land mask. Drop hexes per section 1.7.
4. **Attributes**: aggregate vk100 squares to hexes (population, age bands, households). Weight buurt-only variables (income, inequality) into hexes with BAG residential counts. Elevation (AHN, other research file) is a zonal mean on land only. Density = pop / `land_km2`.
5. **Export** each layer to GeoJSON in EPSG:4326 with 5-decimal coordinates, rounded attributes and a `"tippecanoe": {"minzoom", "maxzoom"}` member per feature.
6. **Tile**:

   ```
   tippecanoe -o nl.pmtiles -Z4 -z13 --detect-shared-borders --no-feature-limit --no-tile-size-limit \
     -L gemeente:gemeente.geojson -L wijk:wijk.geojson -L buurt:buurt.geojson -L hex:hex.geojson
   ```

   Check that the largest tile stays under about 150 KB (`pmtiles show`, or a short script).
7. **Deploy**: commit `nl.pmtiles` (target < 50 MiB to avoid git warnings) and the static site. Alternatively, build in GitHub Actions and publish the artifact. Serve under the same origin, with no CORS issues.
8. **Basemap**: the OpenFreeMap Positron style URL, label `text-field` patched to `name:nl` or `name:en` according to the UI language, data layers inserted before the first symbol layer.

---

## 5. Names and search

| Source | What | Access | License | Notes |
|---|---|---|---|---|
| CBS gebiedsindelingen `*_labelpoint` + `statcode`/`statnaam` | 342 gemeenten, 3,423 wijken, 14,729 buurten (2025) with official codes (GM/WK/BU) and label points | WFS / OGC API (section 1.3) | CC BY 4.0 | Same codes as the statistics, so it is the join key [verified] |
| BAG `woonplaats` | 2,503 woonplaatsen (towns/villages) with polygons | BAG GeoPackage or OGC API v2 `woonplaats` | CC0 / PD Mark | Needed because people search "Zandvoort" or "Rosmalen", not buurt names [count verified via Locatieserver] |
| PDOK Locatieserver | Search over provincie (12), gemeente (342), woonplaats (2,503), wijk (3,423), buurt (14,729), adres, postcode, and more | `https://api.pdok.nl/bzk/locatieserver/search/v3_1/suggest?q=...&fq=type:(gemeente OR woonplaats OR wijk OR buurt)`, plus `/free` and `/lookup?id=` | Free, no key, CORS `*` [verified]; "De Locatieserver is een gratis zoekservice die voor iedereen beschikbaar is" (PDOK PDC) | Docs: https://github.com/PDOK/locatieserver/wiki/API-Locatieserver [unverified URL still current]. Returns `centroide_ll`, `geometrie_ll`, `gemeentecode`, `buurtcode` [verified]. Handled "den bosch" correctly [verified] |

Caveats:

- Official names are formal: "'s-Gravenhage", "'s-Hertogenbosch", and Frisian official names such as "Súdwest-Fryslân" and "Ljouwert" [Ljouwert unverified]. A static index needs an alias list: Den Haag / The Hague, Den Bosch, Leeuwarden/Ljouwert, plus English exonyms for the English UI.
- Locatieserver is a runtime dependency on a government API that expects a Referer, with no SLA for sites that do not send one.

**Recommendation**: build a **static search index at build time** (~21k rows: gemeente + woonplaats + wijk + buurt, with name, code, type, label point and bbox, about 0.4 to 0.5 MB gzip; lazy-load the buurt part when the user types more than 2 characters). Search it client-side with a small fuzzy matcher (for example a prefix trie or a library like `fuse.js` or `minisearch`, choice open), and add the alias table. Optionally fall back to Locatieserver for addresses and postcodes ("zoom to my street"), clearly marked as an online lookup.

---

## 6. Recommendation

1. **Land/water**:
   - Display boundaries: CBS gebiedsindelingen 2025 generalised (NEE outline).
   - Density denominators for admin areas: the `oppervlakte_land_in_ha` attribute from the Wijk- en Buurtkaart, never polygon area.
   - Hex land fraction: NBBG2022 land classes (codes below 70) intersected with each hex.
   - Filter CBS negative sentinel values (such as -99997) before any arithmetic. Use one reference year (2025) across boundaries, figures and search.
   - Do not use BRK `Landgebied` (41,543 km², includes sea) as a land mask.
   - Attribute "© Kadaster / CBS" and "CBS Bestand Bodemgebruik", because the wijkbuurt license metadata conflicts (CC0 vs CC BY 4.0).
2. **Grid**: our own 1 km² pointy-hex grid in **EPSG:3035 (LAEA, equal-area)**, about 36k hexes, not H3 (0.62 km², 8.8% area spread).
3. **Coast and lake hexes**:
   - Drop below 5% land unless people live there.
   - Compute density on land area.
   - Draw full hexes, optionally clipping only on sea and large lakes.
4. **Population into hexes**: aggregate CBS vk100 squares. Use BAG woonfunctie + ligplaats + standplaats counts as weights for buurt-only variables and as a cross-check (bag-light.gpkg, 7.8 GB, CC0, monthly).
5. **Basemap**:
   - Primary: OpenFreeMap Positron (no key, unlimited, OSM, bilingual labels via `name:nl` / `name:en`).
   - Fallback: self-hosted Protomaps `white` NL extract at z10 (29 MB).
   - Data layers go under the label layers.
   - PDOK BRT is possible, but it has no light vector style, Dutch-only labels, and is blank outside NL.
   - CARTO now requires a key.
6. **Stack**: MapLibre GL JS + a single PMTiles archive (~15 to 21 MB, max tile ~110 KB gzip) on GitHub Pages, built with Python (shapely/pyproj) + DuckDB spatial / ogr2ogr + tippecanoe. Use per-feature zoom ranges:
   - gemeente z4 to z9
   - wijk z8 to z11
   - buurt z10 to z13
   - hex z9 to z13
7. **Search**: a static build-time index (CBS codes + names, BAG woonplaatsen, aliases), with PDOK Locatieserver as an optional online fallback.

Open items to verify before building:

- Real-device mobile performance of the PMTiles build.
- Exact BAG GeoPackage layer and column names (`ogrinfo`).
- The PDOK service URL for NBBG2022.
- Whether a GitHub Actions Pages artifact handles a single file above 100 MiB.
- The `@protomaps/basemaps` `lang` option signature.
