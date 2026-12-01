# 05. Prior art and extra layers beyond the core CBS statistics

Research date: 2026-12-01. Scope: prior art (Hexpaña, usaciv, Dutch map portals), extra open datasets per buurt/wijk or grid, and licence/attribution. No app code.

How to read the "Verified" labels used throughout:

- **downloaded**: I downloaded the file (or a sample) and looked at the columns.
- **OData metadata**: I queried the CBS or RIVM OData API for the table info, columns and region list.
- **page read**: I fetched the official page and read the relevant text.
- **URL 200 only**: the URL resolves, but I did not inspect the content in depth.
- **search only**: the claim comes from search snippets or memory and is **unverified**.

---

## 1. Prior art

### 1.1 Hexpaña (Spain)

| Item | Value | Verified |
|---|---|---|
| Live site | https://hexpana.onrender.com (Spanish), https://hexpana.onrender.com/en (English) | URL 200 only |
| Repo | https://github.com/Jossifresben/spainciv (created 2026-11-30, last push 2026-12-01, TypeScript) | page read (README via GitHub API) |
| DOI (concept, always latest) | https://doi.org/10.5281/zenodo.24702253 (resolves to v1.0.0 record https://zenodo.org/records/24718393, published 2026-12-01) | page read |
| Author | Jose "Jossi" Fresco Benaim; code written with Claude Code | page read |
| Licence | README and Zenodo say MIT for code; data keeps source licences. GitHub's API reports `NOASSERTION`, so the LICENSE file is probably not in a standard form | page read |

**What it shows.** A bilingual (ES/EN) map of Spain with 48 "lenses": population, density, change, age, foreign-born, income (net per person), **Gini per census section** (INE Income Atlas), low-income share, income sources, census 2021 work/education/housing, the 2023 and 2026 general elections (winner shaded by margin, turnout, party shares, change), elevation and slope.

**Four zoom levels.**
1. 5,310 equal-area hexagons of 12.5 km (about 101.5 km²) for the whole country.
2. 8,132 municipalities.
3. 3,392 census districts in cities.
4. 8,207 city hexagons of 1.25 km (about 1 km²), created only where a big hexagon has 100,000 or more residents.

**Pipeline (Python, uv).** Sources registered with URL, date, size and SHA-256 in a `manifest.json` that the About page shows. Geometry is dissolved from INE's 36,554 census sections so borders are shared. Hexes are in two Lambert azimuthal equal-area projections (mainland and Canaries) with vertices on an integer lattice. Values are allocated from census sections into hexes (area weighting for rates, population weighting for counts), totals conserved exactly. Ratios are always Σnumerator / Σdenominator, never an average of averages. Gini, being non-additive, is a population-weighted mean of sections and the app says so. Suppressed values stay missing and are hatched "no data".

**Web stack.** Vite + TypeScript + MapLibre GL, no UI framework. Basemap from OpenFreeMap, hillshade from Mapterhorn terrain tiles. Data is committed as compressed JSON; lens groups lazy-load (first view about 2.2 MB, everything about 4.8 MB). Static hosting on Render, with Netlify config kept as an alternative. Separate `/en` page with its own Open Graph image (content-hashed filename so WhatsApp/LinkedIn caches refresh).

**UI patterns worth learning from (not copying).**
- Legend is a **histogram of places** marking the national average and the selected place; hovering a bar highlights those places on the map.
- Click a place: value, comparison with the country, rank, then a "profile" of every indicator as a dot against the national tick; clicking a row switches lens.
- **One colour scale on screen**: each level has its own 2nd to 98th percentile scale, and as finer levels fade in every visible fill blends to the finest level's scale so one legend reads the whole screen.
- Search ignores accents; searches districts by "city + number".
- URL carries lens, place, view, language and map position (shareable).
- Phone: map full screen, panel becomes a pull-up sheet; one-time notice suggesting desktop.
- i18n test that fails if the two languages differ in keys.
- Winner maps: party colours checked with a colour-blindness validator for every pair of parties that border each other more than ten times.
- Honest "Known limitations" list in README and About page.

**Takeaway for NL.** The architecture (pipeline + manifest + static MapLibre app + lazy JSON) maps 1:1 onto our case. The big difference is that NL has a ready-made official 100 m and 500 m grid (CBS vierkantstatistieken) and an official buurt layer, so we can allocate from finer units than Spain's census sections. One gap versus Spain: **CBS does not publish a Gini per buurt or wijk** (see 2.3).

### 1.2 usaciv (Andrej Karpathy, USA)

| Item | Value | Verified |
|---|---|---|
| Live site | https://karpathy.ai/usaciv/ (page title: "usaciv, the United States as a strategy game") | URL 200 + title read |
| Source | No GitHub repo under `karpathy`; source is published as a zip: https://karpathy.ai/usaciv/usaciv-source.zip (linked from the in-app help) | page read (via fork READMEs) |
| Licence | MIT (per forks) | page read (fork READMEs) |
| Release date | Late November 2026, inferred from fork creation dates (2026-11-26 onwards) | search only, **unverified** |

**What it shows.** "A visualizer (not a game) that draws the real United States like a turn-based strategy map." Painted hex terrain from elevation and land cover, cities with Civ-style "yield" banners (Gold = GDP from BEA, other yields = job counts by industry from ACS), resources (power plants, mines), interstates, railroads, ports, airports, military bases as "forts", 52 "wonders" chosen by published rules, freight flows as trade routes, county lenses (income, degrees, poverty, broadband, etc.), a City View with "citizens" and districts from industry location quotients, and Advisor dashboards plus an Explorer (table + scatter plot).

**Tech.** Plain ES modules + Canvas 2D, no framework, no npm, no build step. Python pipeline using only the standard library, public downloads with no API keys, about 6 MB of built JSON. In-app "Almanac" traces every number to a source. Legend is a brushable histogram. URL hash holds every view; share images rendered off-screen. Also a trailer maker that renders an MP4 in the browser.

**Ecosystem.** In the week after release there were many country forks (searched with `gh search`, 2026-12-01): `wdenk/deciv` (Germany), `rotwurstesser/swissciv`, `KaiserRRR/italiaciv`, `threeaus/chinaciv` (140 stars), `earthciv/earthciv`, `lmveprog/Europe-Civilization`, `grepinsight/koreaciv` and others. Hexpaña is the one that explicitly dropped the game metaphor for a clean statistical explorer.

**Takeaway.** usaciv's charm is the game art; its durable ideas are the provenance Almanac, the brushable histogram legend, the URL-as-state, and the share image renderer. We should take the ideas, not the Civ styling (two Dutch forks already do that).

### 1.3 Existing Dutch equivalents

| Site | What it is | Levels | Language | Hexagons? | Verified |
|---|---|---|---|---|---|
| **chipsforest/nlciv** https://github.com/chipsforest/nlciv | usaciv fork for NL: 62 × 82 hexes of 3 km on RD New, 14 gemeente-level lenses (density, growth, age, origin, home value, tenure, land cover), and its source table also lists Gezondheidsmonitor 2024 (wellbeing, loneliness), religion (CBS 83288NED) and KNMI earthquakes; Civ art. README says "No live site and no screenshots of the Dutch map yet." Created 2026-11-27 | gemeente | English | yes, 3 km, game-style | page read (README) |
| **Skeptiballs/the-dutch-atlas** https://github.com/Skeptiballs/the-dutch-atlas | usaciv fork with 17th-century Golden Age atlas styling, 4.6 km hexes on RD New, 16 gemeente lenses (height vs NAP, income, WOZ, degrees, wellbeing, earthquakes), no live URL listed. Single push 2026-11-27 | gemeente | English | yes, 4.6 km, game-style | page read (README) |
| **CBS Cijfers op de kaart** https://www.cbs.nl/nl-nl/visualisaties/cijfers-op-de-kaart | Official CBS map viewer that replaced "CBS in uw buurt" (cbsinuwbuurt.nl, offline since early 2024). Page text (2026-12-01): figures at gemeente, wijk and buurt level for themes such as population, energy, labour. CBS announced 500 m grid squares and a redesign "uiterlijk eind 2026"; the 500 m layer was **not visible in page text today, unverified whether live** | gemeente, wijk, buurt (500 m announced) | Dutch | no, choropleth | page read |
| CBS news on the above | https://www.cbs.nl/nl-nl/corporate/2026/09/steeds-meer-statistieken-ook-voor-wijken-en-buurten-beschikbaar and dashboard of all regional tables https://dashboards.cbs.nl/v6/overzicht_regionale_statistieken/ | | Dutch | | page read |
| **Waarstaatjegemeente.nl** https://www.waarstaatjegemeente.nl | VNG/KING benchmark dashboards for municipalities (many themes, some wijk data) | gemeente, some wijk | Dutch | no | URL 200 only; contents from memory, **unverified** |
| **Atlas Leefomgeving** https://www.atlasleefomgeving.nl | Government portal (RIVM and partners) with hundreds of environment and health maps (air quality, noise, green, heat) and an address-based "check your environment" | grid and buurt, varies per map | Dutch | no | URL 200 only, **unverified** details |
| **Leefbaarometer** https://www.leefbaarometer.nl/kaart/ | Official liveability map, 100 m grid and buurt/wijk/gemeente, 2002 to 2024 | 100 m grid, PC4, buurt, wijk, gemeente | Dutch | no, squares | page read + downloaded |
| **Klimaateffectatlas** https://www.klimaateffectatlas.nl/nl/ | Climate-impact map viewer (heat, flooding, drought, foundation risk) plus a "Buurtdashboard" | grid and buurt | Dutch | no | page read (navigation only); themes partly from memory, **unverified** |
| **Koen van Gilst, "Ons Land"** https://koenvangilst.nl/lab/ons-land | D3 hexagon map of Dutch land use (LGN2021), each hex about 26.6 ha. Published 2024-06-05, reached Hacker News front page | one level | English/Dutch | yes | page read |
| allecijfers.nl https://www.allecijfers.nl | Commercial site that republishes CBS and election data per buurt and per stembureau (already geocoded stembureaus) | buurt, stembureau | Dutch | no | URL 200 only |
| RIVM Regiobeeld https://www.regiobeeld.nl | RIVM health dashboard by region and buurt | gemeente, buurt | Dutch | no | URL 200 only |

### 1.4 What gap would a fast, beautiful, bilingual hexagon explorer fill?

1. **No Dutch map combines all levels in one zoom.** Official tools are choropleths at one level at a time (CBS, Leefbaarometer, Atlas Leefomgeving). Nothing goes country hexes, then gemeente, then wijk/buurt, then about 1 km hexes in one continuous zoom.
2. **The two Dutch usaciv forks are gemeente-only, Civ-styled, and have no live site** (as of 2026-12-01). The "clean statistical explorer" niche that Hexpaña filled for Spain is empty for NL.
3. **Official viewers are Dutch-first.** Klimaateffectatlas (https://www.klimaateffectatlas.nl/en/) and Atlas Leefomgeving (https://www.atlasleefomgeving.nl/en) do have English paths (URL 200, depth of translation not checked), but none offers a multi-level, multi-source explorer in English. Expats, researchers and LinkedIn readers abroad have nothing comparable.
4. **Equal-area hexes fix the Dutch choropleth problem.** Huge, empty rural gemeenten and polders (Noordoostpolder, Súdwest-Fryslân, Het Hogeland) dominate a gemeente map, while Randstad buurten are invisible. Equal-area cells weighted by where people live give a fairer picture.
5. **Cross-source in one place.** CBS, RIVM health, Leefbaarometer, Kiesraad and AHN live on different portals with different styling. A single profile panel per place ("this buurt vs NL on 30 indicators") does not exist anywhere free and fast.
6. **Speed and shareability.** A static MapLibre site with URL state per view and good Open Graph images is LinkedIn-native. (My impression that official viewers are heavier and less shareable per view is **unverified**; not benchmarked.)

Risk to watch: if CBS ships its 500 m layer in Cijfers op de kaart in December 2026, the "grid" novelty narrows, but bilingual + hexagonal + multi-source + continuous zoom remains a clear gap.

---

## 2. Extra open datasets (beyond core CBS population, age, density, income, households)

Summary table first, details below.

| # | Dataset | Finest level | Latest year | Licence | Verified | Verdict |
|---|---|---|---|---|---|---|
| A | Leefbaarometer 3.0 | 100 m grid (also PC4, buurt, wijk, gemeente) | 2024 (released Aug 2025), series 2002 to 2024 | CC0 | downloaded | **v1** |
| B | RIVM Gezondheid per wijk en buurt (50150NED) | buurt (model estimates) | 2024, indeling 2024 | CC BY 4.0 | OData metadata | **v1** (3 to 5 indicators) |
| C | RIVM Levensverwachting (50152NED) | gemeente (4-year periods) | 2021/2024 | CC BY 4.0 (RIVM StatLine default, **assumed**) | OData metadata | **later** (gemeente only) |
| D | CBS income distribution / inequality proxies | buurt (KWB), gemeente deciles (86380NED) | KWB 2025; 86380NED 2011 to 2025 (2025 provisional) | CC BY 4.0 | OData metadata | **v1** (as proxy, labelled) |
| E | Bedrijfsvestigingen by sector (KWB) | buurt | KWB 2025/2026 | CC BY 4.0 | OData metadata | **later** |
| F | Kiesraad TK2025 per stembureau | stembureau (PC6 for 94.7%) | 29 Oct 2025 | CC0 | downloaded | **later** (v1.1 headline feature) |
| G | Energy use, gas-free homes, solar (KWB + 100 m grid) | 100 m grid (gas, electricity); buurt (solar, gas-free) | 2025 | CC BY 4.0 | OData metadata + local gpkg columns | **v1** (gas use or gas-free homes) |
| H | Energy labels (EP-Online) | address | continuous | "Geen open licentie" on data.overheid | search only | **skip** |
| I | WOZ value (KWB + 100 m grid) and house prices (gemeente) | 100 m grid / buurt; transactions gemeente | WOZ 2025; prices 1995 to 2025 | CC BY 4.0 | OData metadata + local gpkg columns | **v1** (WOZ), **later** (trend) |
| J | Building age (CBS 100 m grid, BAG) | 100 m grid (CBS), building (BAG) | 2025 | CC BY 4.0 (CBS), public domain (BAG) | local gpkg columns; BAG licence from data.overheid | **v1** (from CBS grid) |
| K | Elevation vs NAP (AHN) | 0.5 m / 5 m raster | AHN6 first part Oct 2025; AHN5 status unverified | CC0 | page read | **v1** |
| L | Distance to facilities (CBS nabijheid, in 100 m grid) | 100 m grid, buurt | 2025 | CC BY 4.0 | local gpkg columns + OData catalog | **v1** (train station) |
| M | RIVM beweegvriendelijke openbare ruimte (50158NED) | buurt | 2026 | CC BY 4.0 (**assumed**) | OData metadata | **later** |
| N | Other striking Dutch layers (subsidence, Groningen earthquakes, flood depth, heat, air quality, green) | various | various | various | search/memory only | **later** (pick one or two) |

### A. Leefbaarometer 3.0 (liveability)

- Open data page: https://www.leefbaarometer.nl/page/Opendata
- Scores 2024 (511 MB zip, 1.58 GB unzipped): https://www.leefbaarometer.nl/resources/open-data-leefbaarometer-meting-2024.zip
- Geometry 2024 (GeoPackage, 282 MB): https://www.leefbaarometer.nl/resources/geometrie-lbm3-2024.zip
- 2022 scores: https://www.leefbaarometer.nl/resources/open-data-leefbaarometer-meting-2022_2023-11-21_1035.zip
- Files in the 2024 zip (downloaded and listed): scores and "ontwikkeling" (change) for **grids, PC4, buurten, wijken, gemeenten**, each 2002 to 2024. The grid scores CSV is 418 MB; the grid change CSV 1.07 GB.
- Columns (buurt): `bu_code, bu_naam, jaar, lbm, afw, fys, onv, soc, vrz, won`. `lbm` is the overall score; `afw` is the deviation; dimensions are fysieke omgeving, onveiligheid, sociale samenhang, voorzieningen, woningvoorraad. Grid file uses `grid_id` like `E0136N3714`, which looks like the same RD-based 100 m naming CBS uses (**alignment with CBS vierkanten to be checked**). Dimension scores are NA for early years.
- Licence (page read): "Op deze data is de Creative Commons Publieke Domein verklaring (CC0) van toepassing ... naamsvermelding is daarbij geen verplichting. Maar bij het citeren van de inhoud mag niet de indruk worden gewekt dat de Rijksoverheid zonder meer de strekking van het afgeleide werk onderschrijft."
- Updated every two years; next measurement 2026, analysis report expected end of 2027. The 2024 analysis report (Feb 2026) talks about a possible "trendbreuk" (liveability declining slightly 2022 to 2024): https://www.rijksoverheid.nl/actueel/nieuws/2026/07/02/leefbaarheid-in-nederland-daalt-licht-blijft-gemiddeld-goed
- Caveats: it is a **model score** built from about 100 indicators (not a survey). The score is relative and the scale breakpoints ("zeer onvoldoende" to "uitstekend") must be shown. Sensitive: it can stigmatise neighbourhoods; the government withholds its early-warning predictions for exactly that reason. Present it neutrally and with the source's own wording.
- **Verdict: v1.** Very Dutch, CC0, on a 100 m grid that aggregates cleanly into our hexes, with a 2002 to 2024 time series (a "change" lens is possible). Strong LinkedIn appeal.

### B. RIVM/GGD Gezondheidsmonitor small-area estimates

- Table 50150NED "Gezondheid per wijk en buurt; 2012/2016/2020/2022/2024 (indeling 2024)", modified 2025-11-18. OData: https://dataderden.cbs.nl/ODataApi/odata/50150NED ; catalogue: https://data.overheid.nl/dataset/70128-gezondheid-per-wijk-en-buurt--2012-2016-2020-2022-2024--indeling-2024-
- Licence: CC BY 4.0, data owner RIVM (page read on data.overheid).
- Indicators (OData metadata, partial list): goed ervaren gezondheid, langdurige aandoeningen, beperkt vanwege gezondheid, hoog risico angst/depressie, (heel) veel stress, broze gezondheid, lage/hoge veerkracht, **eenzaam / sterk eenzaam / emotioneel / sociaal eenzaam**, mantelzorger, vrijwilligerswerk, **moeite met rondkomen**, **overgewicht / obesitas**, rookt, overmatig drinken, and more. Dimensions: age group, margins (confidence intervals), buurt/wijk/gemeente.
- Method: **model estimates** from the Gezondheidsmonitor Volwassenen en Ouderen 2024 (GGD, CBS, RIVM; more than 454,000 respondents aged 18+). The table itself warns figures can differ from GGD-published figures.
- Caveats: boundaries are **indeling 2024** while KWB 2025 uses indeling 2025; need a mapping or allocation via buurt geometry of 2024 (CBS publishes historical wijk/buurt maps). Estimates for small buurten are smoothed toward their covariates, so they partly echo income and age. Show margins.
- Related: 50149NED "RIVM Regiobeeld; wijk en buurt (indeling 2024)" contains care costs per buurt (zorgkosten by type), interesting but technical; 50142NED has direct survey results by gemeente.
- **Verdict: v1** with a small set: loneliness ("Eenzaam"), self-rated good health, obesity, difficulty making ends meet, heavy stress. These are the most shareable health lenses and exist per buurt.

### C. Life expectancy

- RIVM table 50152NED "Levensverwachting op de leeftijd 0 en 65 jaar; geslacht, regio, 1996-2024" (modified 2026-08-20). OData: https://dataderden.cbs.nl/ODataApi/odata/50152NED
- Regions (OData metadata): 342 gemeenten, 25 GGD regions, NL. Periods are rolling four-year windows; latest **2021/2024**.
- Not available per wijk or buurt as open data (search found no such table, **unverified that none exists**).
- Caveat: small gemeenten have wide uncertainty even with four-year pooling.
- **Verdict: later.** Good for the gemeente level and the place profile, but it does not reach our fine levels. Could be added cheaply once the gemeente layer exists.

### D. Income inequality

- **No Gini per gemeente, wijk or buurt on StatLine** (catalogue search for "Gini" and "ongelijkheid" on 2026-12-01 found only national and Caribbean tables). CBS has published municipal Gini values in ad hoc articles (2019 Statistische Trends, a 2024 news item), not as a maintained open table. **Unverified** whether a maatwerk xlsx exists; I did not find one.
- What exists and is open:
  - KWB 2025 (86165NED) per buurt: `k_40PersonenMetLaagsteInkomen`, `k_20PersonenMetHoogsteInkomen`, same for households, `PersonenInArmoede`, `PersonenTot25BovenArmoedegrens`, `MediaanVermogenVanParticuliereHuish`, `GemiddeldInkomenPerInwoner`. Verified definition: "Aandeel personen ... die behoren tot de **landelijke** 40% personen met het laagste persoonlijk inkomen." So these are **shares of residents falling into national income groups**, not within-area distributions.
  - 86380NED "Inkomen van huishoudens; huishoudenskenmerken, regio (indeling 2026)", 2011 to 2025 (2025 provisional), per gemeente/COROP/province: mean and median standardised income plus the full **distribution over the ten national deciles** (Amsterdam 2011: 20, 14, 10, 8, 8, 7, 7, 7, 8, 11; sums to 100. Amsterdam 2024: bottom decile 17%, top decile 14%).
- Proposed lenses (all labelled as proxies):
  - "Share in the top 20% nationally" and "share in the bottom 40% nationally" per buurt.
  - "Polarisation" per gemeente: share of households in the bottom decile plus the top decile (Amsterdam 2024: 17% + 14% = 31%, vs 20% if uniform).
  - "People in poverty" (new 2024 CBS/Nibud/SCP definition) per buurt.
- **Verdict: v1** for the proxies, clearly named. Do not call anything "Gini". Note in About: "Unlike Spain's INE, CBS does not publish a Gini coefficient for small areas."

### E. Jobs and businesses by sector

- KWB 2025/2026 per buurt: `BedrijfsvestigingenTotaal` and counts by SBI group (B-F nijverheid en energie, etc.). **OData metadata (partial list seen)**.
- Gemeente-level: 81578NED / 81575NED "Vestigingen van bedrijven; bedrijfstak, regio/gemeente" 2007 to 2026.
- Jobs (werkgelegenheid) per buurt is not in KWB; LISA (jobs per establishment) is not open, as noted.
- Caveats: establishments, not jobs. One-person businesses (zzp, registered at home) dominate counts in residential buurten, so "businesses per 1,000 residents" mostly measures self-employment.
- **Verdict: later.** Interpretable at gemeente level, misleading at buurt level without job counts.

### F. Election results per stembureau (Kiesraad)

- Tweede Kamer 29 October 2025, CC0, Kiesraad: https://data.overheid.nl/dataset/verkiezingsuitslag-tweede-kamer-2025 (updated 2025-12-09).
- CSV zip (2.3 MB): https://data.overheid.nl/sites/default/files/dataset/a16f3352-c9ce-4831-a314-f989d442a258/resources/Verkiezingsuitslag%20Tweede%20Kamer%202025%20%28CSV%20Formaat%29.zip
- Contents (downloaded): `TK2025_Stemmen_Per_Lijst_Per_Stembureau.csv` with `GemeenteCode; GemeenteNaam; Postcode; StembureauNaam; StembureauCode; PartijNaam; AantalStemmen`. 10,085 stembureaus in 346 gemeente codes (incl. Caribbean); **9,550 (94.7%) have a PC6 postcode**. EML zips also available (Deel 1 to 3).
- The README says: "Let op: dit is onderzoeksdata, en dus geen officiële verkiezingsuitslag!"
- Geocoding options:
  - PC6 to coordinates via PDOK Locatieserver (free, no key) or BAG addresses in that PC6.
  - Exact stembureau coordinates from WaarIsMijnStemlokaal (Open State Foundation), https://waarismijnstemlokaal.nl, which offers CSV/API; join on stembureau number. **Coverage for TK2025 unverified.**
- Caveats (important):
  - Dutch voters can vote at **any** stembureau in their gemeente (stempas), so stembureau results are not resident results. Stations at railway stations, town halls, hospitals and mobile bureaus attract commuters.
  - 5.3% of stations lack a postcode; postal and abroad votes are not located.
  - Assigning stembureaus to buurten or hexes needs a catchment model (for example Voronoi within the gemeente, or nearest-station allocation of the buurt population). This is real modelling work.
  - Gemeenteraad 2026 (March 2026) is also available but dominated by local parties, so not comparable nationally.
- **Verdict: later, as the v1.1 headline.** It is the most shareable layer of all (Hexpaña's winner map is its most striking image) but needs the catchment model and careful wording. Gemeente-level TK2025 results could go into v1 cheaply if desired (per-gemeente totals are exact).

### G. Energy use, gas-free homes, solar panels

- KWB 2025 per buurt: `GemiddeldeElektriciteitslevering`, `GemiddeldeElektriciteitsteruglevering` (feed-in, a solar proxy), `GemiddeldAardgasverbruik`, `AardgasvrijeWoningen`, `Aardgaswoningen`, **`WoningenMetZonnestroom`**, `WoningenHoofdzElektrischVerwarmd`.
- Separate tables: 86333NED "Energieverbruik particuliere woningen; woningtype, wijken en buurten, 2025" (2026-08-31).
- Solar per buurt dedicated table: latest is **2022 only** (86044NED: installations and installed kW per buurt). 85005NED (2019 to 2025) goes down to gemeente only (OData region list: 361 GM codes, no buurten). So use KWB 2025 `WoningenMetZonnestroom` for recency.
- 100 m grid (CBS vierkant 2025, in our `data/raw`): `gemiddeld_gasverbruik_woning`, `gemiddeld_elektriciteitsverbruik_woning`.
- Caveats: average gas use reflects building age, size and household type as much as behaviour. Privacy suppression in small cells.
- **Verdict: v1** for one lens: "homes with solar panels" or "gas-free homes" (energy transition is a strong Dutch story). Gas use per home on the 100 m grid is a nice complement. Solar time series is **later**.

### H. Energy labels

- EP-Online (RVO): https://www.ep-online.nl, address-level register. Requires an API key (requested with KvK number). data.overheid lists it as "Geen open licentie", access "Beperkt"; RVO terms say data is free to use except passing individual records to third parties. **Licence situation conflicting, unverified.**
- RIVM republishes a labels map (public domain per search snippet, **unverified**).
- CBS has no current energy-label-per-buurt table (only 81776NED from 2011).
- **Verdict: skip** for now. Licence ambiguity, key requires KvK, and labels cover only part of the stock. Revisit if a CBS aggregate appears.

### I. WOZ value and house prices

- WOZ per buurt: KWB `GemiddeldeWOZWaardeVanWoningen` (thousands of euros). WOZ per 100 m cell: CBS vierkant 2025 `gemiddelde_woz_waarde_woning` (local gpkg).
- Gemeente WOZ series: 85036NED "Gemiddelde WOZ-waarde van woningen; eigendom, regio", 2019 to 2026 (modified 2026-11-05).
- Transaction prices: 83625NED "Bestaande koopwoningen; gemiddelde verkoopprijzen, regio", 1995 to 2025 (gemeente and up). Monthly index 85773NED to October 2026 (national/regional). Kadaster transaction data per buurt is not open.
- Caveats: WOZ is a tax valuation with reference date 1 January of the prior year; buurt trends across years break on boundary changes (re-indeling every year), so trend lenses are safer on the 100 m grid or gemeente.
- **Verdict: v1** for WOZ (likely already in the core CBS set). **Later** for a price-change lens (gemeente 2015 to 2025 growth is an easy and striking add).

### J. Building age

- CBS vierkant 2025 (100 m) has dwelling counts by construction period: `_voor_1945`, `45_tot_65`, `65_tot_75`, `75_tot_85`, `85_tot_95`, `95_tot_05`, `05_tot_15`, `15_tot_25`, `25_en_later` (verified in local `cbs_vk100_2025_v1.gpkg`).
- BAG (Kadaster) has the construction year per building; licence "Publiek domein" on data.overheid (https://data.overheid.nl/dataset/10491-bag). Famous prior art: the Waag "Nederland naar bouwjaar" building map (2013, from memory, **unverified URL**).
- **Verdict: v1** via the CBS grid: "share of homes built before 1945" and "median construction decade" are visually striking (historic cores, post-war rings, Vinex, Almere, Flevoland). BAG building-level is **skip** (heavy, adds little at 1 km).

### K. Elevation vs NAP (AHN)

- AHN DTM: CC0 on data.overheid (https://data.overheid.nl/dataset/47567-actueel-hoogtebestand-nederland--ahn--dtm). https://www.ahn.nl reports "Het eerste deel van AHN6 is beschikbaar" (13 October 2025, north-east NL). AHN5 nationwide availability from memory, **unverified**.
- A coarse 5 m DTM aggregated to hexes is enough. "Share of land below sea level" and "mean height vs NAP" are the single most iconic Dutch lenses (both Dutch forks include a height lens).
- **Verdict: v1.** Likely covered by another research doc as "elevation"; here just confirming licence and that it should be expressed **relative to NAP** with a diverging scale.

### L. Distance to facilities (CBS nabijheid)

- In the 100 m grid 2025 (local gpkg): distances to train station, transfer station, motorway ramp, GP, hospital, supermarket, primary school, library, swimming pool, **kunstijsbaan** (ice rink), etc.
- Per buurt: 86270NED "Nabijheid voorzieningen; afstand locatie, wijk- en buurtcijfers 2025" (modified 2026-10-23).
- **Verdict: v1** for one or two: "distance to nearest train station" is very Dutch and intuitive; "distance to GP" for rural access. Values are population-weighted when aggregated into hexes.

### M. RIVM movement-friendly public space

- 50158NED "Beweegvriendelijke openbare buitenruimte per buurt; 2026" (modified 2026-11-18): share of public space that is bike paths, footpaths and play/sports spaces. The table says to interpret with caution.
- **Verdict: later.** Interesting but niche and methodologically fragile.

### N. Other especially Dutch, visually striking candidates (all **later**, details from search/memory, **unverified**)

| Layer | Source | Note |
|---|---|---|
| Land subsidence (InSAR) | https://bodemdalingskaart.nl (URL 200) | Spectacular in the peat areas; licence to check |
| Groningen earthquakes | KNMI seismic catalogue (CC BY 4.0 per the nlciv README source table) | Point data, aggregate counts or max magnitude per hex |
| Flood depth / risk | LIWO, https://overstromingsrisico.nl (URL 200) | Scenario maps; easy to misread, needs strong caveats |
| Heat stress, foundation risk | Klimaateffectatlas | Licence and download route unverified ("Data opvragen" page) |
| Green / tree cover | RIVM Atlas Natuurlijk Kapitaal, https://www.atlasnatuurlijkkapitaal.nl (URL 200) | 10 m green map; licence to check |
| Land use | CBS Bodemgebruik per wijk/buurt 2022 (86211NED, modified 2026-03-13) | Share of area that is built-up, agriculture, nature, water |
| Cars per household, EV share | KWB 2025 `PersonenautoSParticulierenPerHh`, fuel type | Easy add, method changed in 2024 |
| Religion | CBS 83288NED (gemeente) | The Bible Belt is a classic Dutch map; gemeente only |

---

## 3. Licensing and attribution summary

| Source | Licence | Attribution required | Suggested credit line | Verified |
|---|---|---|---|---|
| **CBS** (StatLine tables, KWB, vierkantstatistieken) | CC BY 4.0 ("Tenzij anders vermeld ... Creative Commons Naamsvermelding") | Yes: state that data comes from CBS; must not suggest CBS endorses the work. No fixed wording given | "Bron: CBS" / "Source: Statistics Netherlands (CBS)" | page read (https://www.cbs.nl/nl-nl/over-ons/website/copyright) |
| **CBS vierkant geometry** (100 m / 500 m) | as above | "Publicatie van digitale geometrie is toegestaan, mits het CBS als bron worden vermeld." | "Bron: CBS" | page read |
| **CBS wijk- en buurtkaart** (boundaries) | CC BY 4.0 on data.overheid (e.g. 82052-wijk--en-buurtkaart-2025-versie-1) | "Publicatie van digitale geometrie is toegestaan mits het CBS en het Kadaster als bronnen worden vermeld." | "Bron: CBS, Kadaster" | page read + data.overheid API |
| **PDOK / Kadaster** | Per dataset. BRT Achtergrondkaart: CC BY 4.0. BAG: public domain. Bestuurlijke gebieden: CC BY 4.0 | For CC BY datasets credit Kadaster. Exact wording: a 2013 mailing-list post quotes "CC-BY Kadaster [jaar]"; PDOK's copyright page could not be read (JS only). **Wording unverified** | "© Kadaster / PDOK (CC BY 4.0)" for any BRT basemap tiles; none needed for BAG | data.overheid API for licences; wording unverified |
| **AHN** | CC0 1.0 on data.overheid | None legally; courtesy credit recommended | "Hoogte: AHN (Rijkswaterstaat / waterschappen), CC0" | data.overheid page; ahn.nl itself states no licence |
| **RIVM** (50150NED, 50152NED, other RIVM StatLine tables) | CC BY 4.0 (verified for 50150NED; assumed for the others, same catalogue) | Yes; no fixed wording | "Bron: RIVM, Gezondheidsmonitor Volwassenen en Ouderen 2024 (GGD'en, CBS, RIVM), modelschattingen" | data.overheid page read for 50150NED |
| Leefbaarometer (BZK/VRO) | CC0 | Not required; must not imply government endorsement | "Bron: Leefbaarometer 3.0 (Ministerie van VRO)" | page read |
| Kiesraad | CC0 | Not required; note "research data, not the official result" | "Bron: Kiesraad" | page read + downloaded README |

Practical rule: one "Sources" footer line on the map ("CBS, Kadaster, RIVM, Leefbaarometer, AHN, OpenStreetMap contributors") plus a full per-lens source in the About page, in the Hexpaña manifest style. If an OSM-based basemap is used (OpenFreeMap or Protomaps), ODbL attribution "© OpenStreetMap contributors" is mandatory on the map itself.

---

## 4. Recommendation

1. **Position the project as the "clean, bilingual, multi-level" Dutch explorer**, explicitly not a Civ fork. Credit usaciv (idea) and Hexpaña (format) in the About page. Two Dutch Civ forks exist (gemeente-only, no live site); we differ by buurt-level depth, about 1 km hexes, NL/EN, and speed.
2. **Borrow these patterns**: histogram legend with brushing, place profile of dots vs national tick, one blended colour scale across levels, URL-as-state, provenance manifest with SHA-256 shown in About, missing values hatched (never zero), per-language Open Graph images, i18n key-parity test.
3. **v1 extra lenses** (on top of core CBS population, age, density, income, households, elevation):
   - Leefbaarometer 2024 overall score (100 m grid, CC0), optionally change 2014 to 2024.
   - Health per buurt (RIVM 50150NED): loneliness, good self-rated health, obesity, difficulty making ends meet.
   - Inequality **proxies**: share in national top 20% and bottom 40%, people in poverty (buurt); decile polarisation (gemeente). No "Gini".
   - Building age (CBS 100 m grid): share of homes built before 1945.
   - Energy transition: homes with solar (KWB 2025) or gas-free homes.
   - Distance to nearest train station (CBS 100 m grid).
   - Elevation relative to NAP (AHN, CC0).
4. **Later (v1.1+)**: TK2025 election per stembureau with a catchment model (headline candidate for the second LinkedIn post); life expectancy (gemeente); house price growth (gemeente); businesses by sector; land use; subsidence or Groningen earthquakes as a "Dutch specials" group.
5. **Skip**: EP-Online energy labels (licence), BAG building-level processing, LISA jobs (not open).
6. **Engineering cautions to plan for now**: boundary vintages differ (RIVM indeling 2024, KWB 2025/2026, Leefbaarometer per its own year); prefer the 100 m grid as the allocation base wherever a grid version exists, and allocate buurt-only data into hexes by the population on the 100 m grid. Show the year per lens. Keep sensitive lenses (Leefbaarometer, health, poverty) in neutral wording with caveats in both languages.
