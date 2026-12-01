# 01. CBS Kerncijfers Wijken en Buurten (KWB) and the Wijk- en Buurtkaart

Research snapshot taken **2026-12-01**. Every table ID, column name, count and fill rate below was checked against the live CBS OData API, the CBS website, geodata.cbs.nl or PDOK on that date, unless it is marked **(unverified)**. Scripts and raw downloads are in the session scratchpad and were not kept.

> **Read this first: the snapshot will be out of date soon.** According to CBS's own release planning, December is the month when CBS adds Wonen, Energie, Zorg and Inkomen to the KWB tables. The KWB 2025 table also says "De voorlopige cijfers over 2025 verschijnen eind 2026". Refetch everything in January 2027 before trusting the fill rates below. The changes we expect in December 2026 are **(unverified)**: definitive 2024 income in 85984NED, preliminary 2025 income in 86165NED, and Wonen and Energie in 86358NED.

---

## 1. Editions, table IDs and endpoints

Each KWB year since 2013 is a separate StatLine table. The tables are only in Dutch. The catalog lists no English (`...ENG`) version, so we will have to translate the labels ourselves.

| Edition | StatLine ID | Last modified (TableInfos) | Rows (NL + GM + WK + BU) | Gemeenten | Wijken | Buurten |
|---|---|---|---|---|---|---|
| 2022 | `85318NED` | 2025-03-27 | (not downloaded) | 345 | | |
| 2023 | `85618NED` | 2026-03-31 | 18,116 | 342 | 3,352 | 14,421 |
| 2024 | `85984NED` | 2026-10-15 | 18,310 | 342 | 3,393 | 14,574 |
| 2025 | `86165NED` | 2026-10-15 | 18,495 | 342 | 3,423 | 14,729 |
| **2026 (latest)** | **`86358NED`** | 2026-10-15 | 18,606 | **342** | **3,443** | **14,820** |

Older editions: 2021 `85039NED`, 2020 `84799NED`, 2019 `84583NED`, 2018 `84286NED`, 2017 `83765NED`, 2016 `83487NED`, 2015 `83220NED`, 2014 `82931NED`, 2013 `82339NED`. There is also one combined table for 2009-2012 (`70904ned`).

National totals in the "Land" row (NL00):

| | Inhabitants (1 Jan) | Private households |
|---|---|---|
| 2023 | 17,811,291 | 8,270,244 |
| 2024 | 17,942,942 | 8,374,404 |
| 2025 | 18,044,027 | 8,430,352 |
| 2026 | 18,130,208 | 8,474,674 |

### Endpoints that work (all tested)

**OData v3 (the classic API)**
- Table root: `https://opendata.cbs.nl/ODataApi/odata/86358NED`
- Metadata: `.../TableInfos`, `.../DataProperties` (column keys, titles, units, descriptions), `.../WijkenEnBuurten` (region dimension)
- Data: `https://opendata.cbs.nl/ODataApi/odata/86358NED/TypedDataSet?$format=json`
- **Gotcha:** `ODataApi` caps a response at 10,000 rows and rejects `$skip`. The error message says: "The 'Skip' query option is not supported on the ODataApi... Please use ODataFeed". Use the feed endpoint instead.
- Bulk, paged: `https://opendata.cbs.nl/ODataFeed/odata/86358NED/TypedDataSet?$format=json`. Follow `odata.nextLink` until it is gone. Each year downloads in 2 pages, about 75-80 MB of JSON.
- Catalog: `https://opendata.cbs.nl/ODataCatalog/Tables?$format=json`, about 6,000 tables. Filter it on Title.

**OData v4 (the new CBS dataset API)**
- Root: `https://datasets.cbs.nl/odata/v1/CBS/86358NED`. Entity sets: `MeasureCodes`, `MeasureGroups`, `Dimensions`, `WijkenEnBuurtenCodes`, `WijkenEnBuurtenGroups`, `Observations`, `Properties`.
- The data comes in long format: `Observations?$filter=Measure eq 'M000224' and startswith(WijkenEnBuurten,'BU')`. Measures have opaque IDs, for example `M000224` is "Gemiddeld inkomen per inwoner" in 85984NED and `T001036` is "Aantal inwoners". Map them with `MeasureCodes`.
- **v4 leaves suppressed cells out entirely.** For buurt-level income per inhabitant in 2024, v4 returned 1,950 rows. That count equals the number of non-null rows in v3.
- `odata4.cbs.nl` returned an empty response. Do not use it.

**Excel per year**: CBS also publishes one Excel file per KWB year, because StatLine will not export all regions at once. These are linked from https://www.cbs.nl/nl-nl/dossier/nederland-regionaal/wijk-en-buurtstatistieken. An example landing page is `https://www.cbs.nl/nl-nl/maatwerk/2026/42/kerncijfers-wijken-en-buurten-2024`, which I found by search but did not open.

### v3 data-shape gotchas (all verified)
- **Column keys carry a positional suffix, and the suffix shifts between years.** The same variable is `GemiddeldInkomenPerInwoner_81` in 2023, `_78` in 2024 and `_79` in 2026. Match on the base name after stripping `_\d+$`.
- `WijkenEnBuurten`, `SoortRegio_2` and `Codering_3` are right-padded with spaces to a fixed width, so call `.strip()` on them. `SoortRegio_2` takes the values `Land`, `Gemeente`, `Wijk` and `Buurt`.
- Codes look like `GM0363`, `WK0363AA` and `BU0363AA01`. **Codes are strings and can contain letters.** Amsterdam has used letters since 2023 because it has more than 100 wijken.
- In v3 TypedDataSet, both "." (secret or unreliable) and blank (logically impossible) come back as `null`. You cannot tell them apart without UntypedDataSet **(unverified: I did not test UntypedDataSet)**.

---

## 2. How complete each edition is (measured fill rates)

I measured the share of non-null values per column and per level (GM / WK / BU). The table shows buurt-level fill in percent; "0" means the column exists but has not been filled yet. The CBS release planning file (https://www.cbs.nl/-/media/_excel/2024/26/jaarplanning-kerncijfers-wijken-en-buurten.xlsx) explains the pattern:

| Theme | Published in (month) | Data year relative to publication year T |
|---|---|---|
| Regioaanduiding, Bevolking, Oppervlakte, Postcode, Stedelijkheid | September | T |
| Wonen | December | T |
| Motorvoertuigen / Wegvoertuigen | December | T |
| Energie, Zorg | December | T-1 |
| Sociale zekerheid | September | T-1 |
| Bedrijfsvestigingen | March | T-1 |
| Voorzieningen (nabijheid) | June | T-1 |
| Opleidingsniveau | March | T-2 |
| Arbeid | March | T-2 preliminary, T-3 definitive |
| **Inkomen** | **December** | **T-1 preliminary, T-2 definitive** |

CBS adds "Dit zijn de gebruikelijke publicatiemomenten. In de praktijk kan hiervan afgeweken worden." In practice the value for reference year Y is written into the KWB Y table in a later year. For example, KWB 2024 received its preliminary 2024 income in December 2025.

### Buurt-level fill, % of buurten with a value (snapshot 2026-12-01)

| Variable (v3 base key) | 2023 `85618NED` | 2024 `85984NED` | 2025 `86165NED` | 2026 `86358NED` |
|---|---|---|---|---|
| AantalInwoners, sex, age bands, marital status, herkomst | 100 | 100 | 100 | 100 |
| HuishoudensTotaal and household types | 100 | 100 | 100 | 100 |
| GemiddeldeHuishoudensgrootte | 97 | 97 | 97 | 97 |
| Bevolkingsdichtheid | 95 | 95 | 95 | 95 |
| GeboorteTotaal / SterfteTotaal | 100 | 100 | 100 | 0 |
| Woningvoorraad | 100 | 100 | 100 | 0 |
| GemiddeldeWOZWaardeVanWoningen | 88 | 88 | 88 | 0 |
| Housing type / tenure / build-year % | 89 | 89 | 89 | 0 |
| Energy: electricity, gas | n/a (other keys) | 93 | 93-94 | 0 |
| Energy: % gas-free, % solar, % electric heating | n/a | 70 | 70 | 0 |
| AantalPubliekeLaadpalen | n/a | 0 | 0 | 0 |
| Education counts (pupils by school type) | 100 | 100 | 100 | 0 |
| Highest education level (3 bands) | 66 | 57-70 | 0 | 0 |
| Arbeid (net participation, % employees, % self-employed) | 69-74 | 70-74 | 0 | 0 |
| AantalInkomensontvangers | 100 | 100 | 0 | 0 |
| **GemiddeldInkomenPerInwoner** | **82** | **13** | 0 | 0 |
| **GemiddeldInkomenPerInkomensontvanger** | 80 | 9 | 0 | 0 |
| k_40PersonenMetLaagsteInkomen / k_20PersonenMetHoogsteInkomen | 80 | 80 | 0 | 0 |
| PersonenInArmoede / PersonenTot25BovenArmoedegrens | n/a (old poverty definition) | 83 | 0 | 0 |
| GemGestandaardiseerdInkomen (household, standardised) | 70 (old key) | **3** | 0 | 0 |
| k_40 / k_20 HuishoudensMet...Inkomen | 71 | 71 | 0 | 0 |
| MediaanVermogenVanParticuliereHuish | 71 | 71 | 0 | 0 |
| Social security (Bijstand, AO, WW, AOW) | 89 | 89 | 89 | 0 |
| Jeugdzorg / Wmo | 61 / 71 | 61 / 71 | 0 | 0 |
| Bedrijfsvestigingen (total / by sector) | 100 / 87 | 100 / 87 | 100 / 87 | 0 |
| Private cars (count / per hh / per km²) | 100 / 79 / 79 | 96 / 80 / 80 | 96 / 80 / 80 | 96 / 80 / 80 |
| Nabijheid: distance to GP, supermarket, daycare, school | 95 | 95 | 95 | 0 |
| Oppervlakte totaal / land / water | 100 | 100 | 100 | 100 |
| Meest voorkomende postcode, Dekkingspercentage | 100 / 99 | same | same | same |
| MateVanStedelijkheid, Omgevingsadressendichtheid | 99 | 99 | 99 | 99 |

At gemeente level nearly every filled column is at 100%. The exceptions are `PercentageWoningenMetStadsverwarming`, which is only published where district heating exists (about 18%), and a handful of tiny municipalities that lack income (see below).

**Bottom line on completeness**
- **2026**: has demography, households, area, urbanity and cars only. Nothing on housing, income or facilities yet.
- **2025**: has demography, housing/WOZ, energy, social security, businesses and facilities. **No income** until December 2026 at the earliest.
- **2024**: the most complete recent year, but its income is **preliminary**, and the average-income columns are suppressed for most buurten (see section 4).
- **2023**: has definitive income with the old poverty indicators. This is the newest edition with buurt-level average income for about 82% of buurten.

### Breaks between years (verified by diffing the DataProperties keys)
- **2023 to 2024**:
  - The variable set was redesigned (TableInfos `ReasonDelivery: Herontwerp`).
  - Housing types are now shares of *eengezins* housing: the old `Tussenwoning` and similar columns became `PercentageTussenwoningEengezins`.
  - Build year changed from before/after 2000 to "more/less than ten years ago".
  - Poverty changed from `HuishOnderOfRondSociaalMinimum` / `HuishoudensMetEenLaagInkomen` to the new Nibud/SCP definition (`PersonenInArmoede`, `PersonenTot25BovenArmoedegrens`).
  - Cars changed to *particulieren* only: since 2024 lease and rental cars are excluded, as are campers and suspended vehicles.
  - New columns: energy (gas-free, solar, electric heating, public chargers) and new-build counts.
  - Do not chart these variables across the 2023/2024 boundary.
- **2025 to 2026**: `k_65JaarOfOuder` was split into `k_65JaarTot80Jaar` and `k_80JaarOfOuder`. The `IndelingswijzigingGemeenteWijkBuurt` flag gained a value **4**, which means the boundary changed because CBS processed a new land/water line.
- **2024**: the Wmo method changed, so 2024 values are not comparable with earlier years.
- **2026**: land and water areas for 2026 come from the new NBBG land-use classification. The 2022-2024 editions used BBG2017. This is a methodological break in `OppervlakteLand`, `OppervlakteWater` and therefore `Bevolkingsdichtheid`.

---

## 3. Full variable list for KWB 2026 (`86358NED`), grouped, with map-layer suitability

Column keys are exact as of 2026-12-01; units come from DataProperties. In the "Layer?" column, **Yes** means a good choropleth or hexagon layer, **Derive** means it is a count that should be normalised (divide by inhabitants, households or area), and **No** means metadata or not useful for mapping. The same base keys exist in 85984NED and 86165NED with different `_NN` suffixes, apart from the age split noted above.

**Regioaanduiding**
| Key | Title | Unit | Layer? |
|---|---|---|---|
| `Gemeentenaam_1` | Gemeentenaam | name | No |
| `SoortRegio_2` | Soort regio | text | No |
| `Codering_3` | Codering (GM/WK/BU code) | code | Join key |
| `IndelingswijzigingGemeenteWijkBuurt_4` | Indelingswijziging (1 unchanged, 2 code changed, 3 boundary changed, 4 land/water line changed) | code | No (QA) |

**Bevolking** (reference date 1 January)
| Key | Title | Unit | Layer? |
|---|---|---|---|
| `AantalInwoners_5` | Aantal inwoners | count | **Yes** (population) |
| `Mannen_6`, `Vrouwen_7` | Men, women | count | Derive (% women) |
| `k_0Tot15Jaar_8` ... `k_45Tot65Jaar_11` | Age 0-15, 15-25, 25-45, 45-65 | count | **Derive** (% per band) |
| `k_65JaarTot80Jaar_12`, `k_80JaarOfOuder_13` | Age 65-80, 80+ (new in 2026; earlier years have `k_65JaarOfOuder`) | count | **Derive** (% 65+, ageing) |
| `Ongehuwd_14` ... `Verweduwd_17` | Unmarried, married, divorced, widowed | count | Derive |
| `Nederland_18`, `EuropaExclusiefNederland_19`, `BuitenEuropa_20` | Origin country (herkomstland, 2022 classification) | count | **Derive** (% non-Dutch origin) |
| `Nederland_21`, `EuropaExclusiefNederland_22`, `BuitenEuropa_23` | Born in NL, by origin | count | Derive |
| `EuropaExclusiefNederland_24`, `BuitenEuropa_25` | Born abroad, by origin (first generation) | count | Derive |
| `GeboorteTotaal_26`, `GeboorteRelatief_27` | Births, births per 1,000 | count, per 1,000 | Maybe (noisy in small buurten) |
| `SterfteTotaal_28`, `SterfteRelatief_29` | Deaths, deaths per 1,000 | count, per 1,000 | Maybe (care homes distort it) |
| `HuishoudensTotaal_30` | Private households | count | **Yes** |
| `Eenpersoonshuishoudens_31`, `HuishoudensZonderKinderen_32`, `HuishoudensMetKinderen_33` | Household types | count | **Derive** (% single-person, % with children) |
| `GemiddeldeHuishoudensgrootte_34` | Average household size | number (1 decimal) | **Yes** |
| `Bevolkingsdichtheid_35` | Inhabitants per km² of land (suppressed below 10 inhabitants) | per km² | **Yes**, but better recomputed per hexagon |

**Wonen en vastgoed** (filled in 2023-2025; empty in 2026 for now)
| Key | Title | Unit | Layer? |
|---|---|---|---|
| `Woningvoorraad_36` | Dwellings (1 Jan) | count | Derive |
| `NieuwbouwWoningen_37`, `NietWoningvoorraad_38`, `NieuwbouwNietWoningen_39` | New dwellings, non-residential stock | count | Maybe |
| `GemiddeldeWOZWaardeVanWoningen_40` | Average WOZ value (valuation date 1 Jan of the previous year; suppressed below 20 dwellings or below 85% coverage) | x 1,000 EUR | **Yes** (house value) |
| `PercentageEengezinswoning_41` ... `PercentageMeergezinswoning_46` | Housing types | % | **Yes** (% apartments) |
| `OnbewoondeWoningen_47` | Uninhabited dwellings | % | Maybe |
| `Koopwoningen_48`, `HuurwoningenTotaal_49`, `InBezitWoningcorporatie_50`, `InBezitOverigeVerhuurders_51` | Tenure | % | **Yes** (% owner-occupied, % social rent) |
| `BouwjaarMeerDanTienJaarGeleden_52`, `BouwjaarAfgelopenTienJaar_53` | Build year | % | Maybe (% new-build) |

**Energie**
| Key | Title | Unit | Layer? |
|---|---|---|---|
| `GemiddeldeElektriciteitslevering_54`, `GemiddeldeElektriciteitsteruglevering_55` | Average electricity use, feed-in | kWh | Maybe |
| `GemiddeldAardgasverbruik_56` | Average gas use | m³ | Maybe |
| `PercentageWoningenMetStadsverwarming_57` | % district heating (sparse) | % | Maybe |
| `AardgasvrijeWoningen_58`, `Aardgaswoningen_59` | % gas-free dwellings | % | Maybe |
| `WoningenMetZonnestroom_60` | % dwellings with solar PV (suppressed below 100 dwellings) | % | **Yes** (fun layer) |
| `WoningenHoofdzElektrischVerwarmd_61` | % mainly electrically heated | % | Maybe |
| `AantalPubliekeLaadpalen_62` | Public EV chargers (empty in every year so far) | count | No (empty) |

**Onderwijs**
| Key | Title | Unit | Layer? |
|---|---|---|---|
| `LeerlingenPo_63` ... `StudentenWo_67` | Pupils and students by school type, by place of residence | count | Derive (% students) |
| `BasisonderwijsVmboMbo1_68`, `HavoVwoMbo24_69`, `HboWo_70` | Highest education level, age 15-75 (rounded to 10; suppressed below 30 inhabitants) | count | **Derive** (% higher-educated) |

**Arbeid**
| Key | Title | Unit | Layer? |
|---|---|---|---|
| `WerkzameBeroepsbevolking_71` | Employed labour force | count | Derive |
| `Nettoarbeidsparticipatie_72` | Net labour participation (shown from 150 inhabitants) | % | **Yes** |
| `PercentageWerknemers_73`, `WerknemersMetVasteArbeidsrelatie_74`, `WerknemersMetFlexibeleArbeidsrelatie_75`, `PercentageZelfstandigen_76` | Employment type | % | Maybe (% self-employed) |

**Inkomen**
| Key | Title | Unit | Layer? |
|---|---|---|---|
| `AantalInkomensontvangers_77` | Income recipients (rounded to 100) | count | No |
| `GemiddeldInkomenPerInkomensontvanger_78` | Average personal income per recipient | x 1,000 EUR | **Yes** (if filled) |
| `GemiddeldInkomenPerInwoner_79` | Average personal income per inhabitant | x 1,000 EUR | **Yes** (headline income layer) |
| `k_40PersonenMetLaagsteInkomen_80` | % persons in the national bottom 40% | % | **Yes** (inequality and poverty proxy) |
| `k_20PersonenMetHoogsteInkomen_81` | % persons in the national top 20% | % | **Yes** |
| `PersonenInArmoede_82` | % persons in poverty (new definition, from 2024) | % | **Yes** |
| `PersonenTot25BovenArmoedegrens_83` | % persons up to 25% above the poverty line | % | Maybe |
| `GemGestandaardiseerdInkomen_84` | Average standardised household income | x 1,000 EUR | **Yes** (best welfare measure, but sparse when preliminary) |
| `k_40HuishoudensMetLaagsteInkomen_85`, `k_20HuishoudensMetHoogsteInkomen_86` | % households in the national bottom 40% or top 20% | % | **Yes** |
| `MediaanVermogenVanParticuliereHuish_87` | Median household wealth | x 1,000 EUR | **Yes** (wealth inequality) |

**Sociale zekerheid**: `PersonenPerSoortUitkeringBijstand_88`, `..._AO_89`, `..._WW_90`, `..._AOW_91` (counts at the end of December). Rating: **Derive** (% on social assistance per inhabitant).

**Zorg**: `JongerenMetJeugdzorgInNatura_92`, `PercentageJongerenJeugdzorgInNatura_93`, `WmoClienten_94`, `WmoClientenRelatief_95` (per 1,000). Rating: Maybe.

**Bedrijfsvestigingen (SBI 2008)**: `BedrijfsvestigingenTotaal_96` and the sectors `ALandbouwBosbouwEnVisserij_97` through `RUCultuurRecreatieOverigeDiensten_104`. Counts are rounded to 5. Rating: Derive (business density).

**Wegvoertuigen** (private cars only from 2024 onward)
| Key | Title | Unit | Layer? |
|---|---|---|---|
| `PersonenautoSParticulieren_105` | Private passenger cars | count | Derive |
| `PersonenautoSParticulierenBenzine_106`, `PersonenautoSParticulierenOverige_107` | Petrol vs. other fuel | count | Maybe (% non-petrol) |
| `PersonenautoSParticulierenPerHh_108` | Cars per household | per hh | **Yes** |
| `PersonenautoSParticulierenOppervlakte_109` | Cars per km² | per km² | Maybe |
| `MotorfietsenParticulieren_110` | Motorcycles | count | No |

**Nabijheid voorzieningen** (road distance, averaged over inhabitants)
| Key | Title | Unit | Layer? |
|---|---|---|---|
| `AfstandTotHuisartsenpraktijk_111` | Distance to GP | km | **Yes** |
| `AfstandTotGroteSupermarkt_112` | Distance to large supermarket | km | **Yes** |
| `AfstandTotKinderdagverblijf_113` | Distance to daycare | km | Maybe |
| `AfstandTotSchool_114`, `ScholenBinnen3Km_115` | Distance to primary school, schools within 3 km | km, count | Maybe |

**Oppervlakte**: `OppervlakteTotaal_116`, `OppervlakteLand_117`, `OppervlakteWater_118` (ha). At wijk and buurt level, water means inland water only; sea and tidal water is assigned at gemeente level. Rating: Needed for densities; % water is a possible layer.

**Postcode**: `MeestVoorkomendePostcode_119` (PC4) and `Dekkingspercentage_120` (classes 1-6). Rating: No (but handy for search).

**Stedelijkheid**: `MateVanStedelijkheid_121` (class 1-5, where 1 means at least 2,500 addresses/km²) and `Omgevingsadressendichtheid_122` (addresses/km² within a 1 km radius). Rating: **Yes** (urbanity is the address-density layer).

The CBS PDF with short variable codes (`a_inw`, `g_ink_pi`, `p_koopw` and so on) and per-variable availability is "Toelichting variabelen KWB <year>", for example https://www.cbs.nl/-/media/_pdf/2026/42/toelichting-variabelen-kwb-2024.pdf. The same short codes appear in the Excel downloads.

---

## 4. Counts, privacy rules and blank-income share

### Counts for the latest edition (KWB 2026 / Wijk- en Buurtkaart 2026)
- StatLine 86358NED: **342 gemeenten, 3,443 wijken, 14,820 buurten**, plus the NL00 row.
- Buurten with 0 inhabitants: 509. With 1-9 inhabitants: 199. With fewer than 100: 2,447.
- Median buurt: 725 inhabitants and 51 ha of land. Median wijk: 3,170 inhabitants and 525 ha of land.
- Largest buurt: `BU05991289` (Rotterdam), 29,890 inhabitants.
- **Code churn between years.** Gemeente codes did not change from 2023 to 2026.

  | Change | Buurt codes removed | Buurt codes added |
  |---|---|---|
  | 2023 to 2024 | 155 | 308 |
  | 2024 to 2025 | 80 | 235 |
  | 2025 to 2026 | 57 | 148 |

- `IndelingswijzigingGemeenteWijkBuurt` counts for buurten in 2026: 13,946 unchanged, 453 boundary changed (3), 416 land/water line changed (4), 5 code-only (2). Eight gemeenten are flagged 3 in 2026.

### Suppression and rounding rules (from CBS metadata and toelichtingen)
- **Population counts** at wijk and buurt level are *randomly* rounded to multiples of 5. All 14,421 buurt values in 2023 were multiples of 5, while 282 of 342 gemeente values were not. Random rounding means the rounding is unbiased on average but noisier than nearest-5 rounding. As a result, buurt sums do not equal gemeente totals: in 2026 the sum of buurten is 18,129,965 against 18,130,208 for the gemeenten, with a maximum difference of 79 in one municipality. Some residents are known only at gemeente level.
- **Bevolkingsdichtheid**: suppressed below 10 inhabitants.
- **Household and housing percentages**: housing types and tenure are shown only for areas with at least 20 dwellings. Average WOZ needs at least 20 dwellings with a value and at least 85% coverage.
- **Energy and solar subpopulations**: suppressed below 100 dwellings.
- **Education level**: rounded to 10 and suppressed below 30 inhabitants. Labour participation is shown from 150 inhabitants.
- **Income percentages** (bottom 40%, top 20%, poverty): need at least 100 persons or households. In the CBS time-series files, percentages of 97 or more are capped at 97, and the value is set to 0 when the numerator has fewer than 3 cases.
- **Income recipients**: rounded to 100.
- **Average income: the important one.**
  - The 2024, 2025 and 2026 StatLine metadata and variable PDFs say average income is shown only from **2,500** persons. The 2023 StatLine metadata says the same.
  - The Wijk- en Buurtkaart toelichting (Nov 2025) says **100**.
  - The actual data settles it. In 2023 (definitive) the minimum buurt with an average has 100 inhabitants. In 2024 (preliminary) the minimum is 2,515 inhabitants and 1,700 recipients.
  - The CBS time-series file (Tijdreeks inkomen, tab "Toelichting") states the rule outright: "Het gemiddelde en mediane inkomen is in het geval van definitieve jaren weergegeven wanneer sprake is van minimaal 100 waarnemingen. Bij een voorlopig jaar (het laatste jaar) is het gemiddeld inkomen gegeven bij minimaal 2500 waarnemingen en de mediane waarde bij minimaal 1000 waarnemingen."
  - So the 2,500 cut applies to **preliminary** income. When the definitive figures arrive, the averages should fill down to 100. For 2024 that is expected in December 2026 **(expected, unverified)**.

### Share of buurten with blank income (measured)

| | Buurten with population > 0 | Average income per inhabitant filled | Share of population covered | Bottom-40% persons filled (pop. covered) |
|---|---|---|---|---|
| 2023 (definitive) | 13,943 | 11,883 (85%) | **99.3%** | 99.2% |
| 2024 (preliminary) | 14,096 | 1,950 (14%) | **47.0%** | 99.2% |

In 2024 the buurten that have an income average are mostly in big cities: Amsterdam 150, Den Haag 80, Utrecht 67, Rotterdam 64. Three tiny gemeenten (Rozendaal, Schiermonnikoog, Vlieland) even lack a gemeente-level average in 2024. In 2023 the blanks are almost all buurten with fewer than 100 inhabitants: 96% of buurten with 100-500 inhabitants are filled, and 100% of buurten with 500 or more.

**Implication:** for a buurt-level income layer today, either use 2023 definitive data, or use 2024 percentages (bottom 40% / top 20% / poverty), which are 80-83% filled and cover 99% of people. Only the 2024 averages are crippled.

---

## 5. Boundary geometry

### 5a. Wijk- en Buurtkaart (full detail, with KWB attributes), from CBS

- Landing pages: `https://www.cbs.nl/nl-nl/dossier/nederland-regionaal/geografische-data/wijk-en-buurtkaart-2026` (and `-2025`, `-2024`, ...). The index of all years is https://www.cbs.nl/nl-nl/reeksen/redactioneel/geografische-data
- Direct downloads, checked with HEAD on 2026-12-01:

| File | Size (zip) | Last-Modified | Linked from CBS page? |
|---|---|---|---|
| `https://geodata.cbs.nl/files/Wijkenbuurtkaart/WijkBuurtkaart_2026_v1.zip` | 109,191,037 B | 2026-11-18 | **No** (page still links v0) |
| `.../WijkBuurtkaart_2026_v0.zip` | 109,059,506 B | 2026-10-25 | Yes |
| `.../WijkBuurtkaart_2025_v2.zip` | 104,832,310 B | 2026-11-18 | **No** (page links v1) |
| `.../WijkBuurtkaart_2025_v1.zip` | 103,269,422 B | 2026-10-25 | Yes |
| `.../WijkBuurtkaart_2024_v3.zip` | 106,660,541 B | 2026-11-18 | **No** (page links v2) |
| `.../WijkBuurtkaart_2024_v2.zip` | 108,735,177 B | 2026-10-25 | Yes |
| `.../WijkBuurtkaart_2023_v3.zip` | 100,596,176 B | 2026-10-25 | Yes |

  The 2025_v3 and 2026_v2 files do not exist (404). Versioning works like this: v0 or v1 contains geometry plus a small attribute set, and later versions keep the same geometry and add more KWB attributes. The rule of thumb is "hoe verder terug in de tijd hoe meer kerncijfers".
- **Inspected 2026_v1:**
  - The zip holds one GeoPackage, `wijkenbuurten_2026_v1.gpkg`, of **265 MB** uncompressed.
  - Layers `gemeenten`, `wijken` and `buurten`, all `MULTIPOLYGON` in **EPSG:28992 (Amersfoort / RD New)**.
  - The geometry is **not generalised**: "Dit bestand bevat de volledige geometrie en is dus niet gegeneraliseerd".
- **Row counts in the GPKG differ from StatLine**: 424 gemeenten, 3,525 wijken and 14,914 buurten, because of the `water` column:
  - `water = 'NEE'`: land part. 342 / 3,443 / 14,820 rows, which exactly matches StatLine.
  - `water = 'JA'`: separate polygons for large water bodies. 81 gemeente rows, 81 wijk rows and 93 buurt rows. In these rows **the same gemeentecode appears twice**, once with NEE and once with JA. The fictitious buurt codes end in **9997** for lakes (IJsselmeer, Markermeer, Haringvliet, Hollands Diep, Grevelingen, Volkerak, Veerse Meer, the Randmeren and others), for example `BU00349997` "Groot binnenwater". They end in **9998** for sea and tidal water (Noordzee, Waddenzee, Ooster- and Westerschelde), for example `BU00609998` "Buitenwater".
  - `water = 'B'`: `GM0998` / `BU09989999` "Buitenland", the Belgian enclaves around Baarle-Nassau.
- **So a land-only version is a filter, not a separate download**: `WHERE water = 'NEE'`. Example: Texel's NEE polygon has 16,027 ha of land, while the municipality including its sea is 46,316 ha. The land/water line comes from CBS Bestand Bodemgebruik. Small inland water such as canals and ditches stays inside the land buurten.
- **2026_v1 attribute columns (buurten):**
  - Identity: `buurtcode`, `buurtnaam`, `wijkcode`, `gemeentecode`, `gemeentenaam`, `indelingswijziging_wijken_en_buurten`, `water`, `jrstatcode`, `jaar`.
  - Postcode and urbanity: `meest_voorkomende_postcode`, `dekkingspercentage`, `omgevingsadressendichtheid`, `stedelijkheid_adressen_per_km2`.
  - Population: `bevolkingsdichtheid_inwoners_per_km2`, `aantal_inwoners`, `mannen`, `vrouwen`.
  - Age shares: `percentage_personen_0_tot_15_jaar` through `percentage_personen_80_jaar_of_ouder`.
  - Marital status: `percentage_ongehuwd`, `percentage_gehuwd`, `percentage_gescheid`, `percentage_verweduwd`.
  - Households: `aantal_huishoudens`, `percentage_eenpersoonshuishoudens`, `percentage_huishoudens_zonder_kinderen`, `percentage_huishoudens_met_kinderen`, `gemiddelde_huishoudsgrootte`.
  - Origin: 8 `perc..._herkomstland_...` columns.
  - Cars: 6 car and motorbike columns.
  - Area: `oppervlakte_totaal_in_ha`, `oppervlakte_land_in_ha`, `oppervlakte_water_in_ha`.

  **The GPKG stores integer percentages where StatLine stores counts.** Prefer StatLine for counts and join to the GPKG on code.
- **Sentinel values in the GPKG**, rather than NULL:
  - `-99997` means secret or not present. In 2026_v1 this applies to 94 buurten for `aantal_inwoners` and 1,507 for the age percentages.
  - `-99995` means the variable will come in a later version.
  - `-99991` means the variable is no longer published at this level.

  Filter these out before computing anything.
- Source composition:
  - Gemeente borders come from the Kadaster BRK.
  - Buurt borders are supplied by the municipalities.
  - The land/water line comes from CBS Bestand Bodemgebruik. PDOK describes the 2026 file as using "Bestand Bodemgebruik 2022".
- Documentation PDF: "Toelichting Wijk- en Buurtkaart 2023, 2024 en 2025" (28-11-2025), https://www.cbs.nl/-/media/cbs/onze-diensten/methoden/onderzoek/pdf/2025/toelichting-wijk-en-buurtkaart-2023-2024-en-2025.pdf. Section 3 defines the sentinels and section 5 defines every GPKG column.

### 5b. PDOK: same boundaries, as services and downloads

- **OGC API Features**: `https://api.pdok.nl/cbs/wijken-en-buurten-2026/ogc/v1`. The years 2023, 2024 and 2025 also answer with 200.
  - Collections: `buurten`, `wijken`, `gemeenten`.
  - CRS options: CRS84, EPSG:28992 and EPSG:3857.
  - The 2026 service is "versie 0" and **geometry only**: 11 properties (`bu_code`, `bu_naam`, `wk_code`, `wk_naam`, `gm_code`, `gm_naam`, `jaar`, `jrgm`, `jrstatcode`, `jrwk`, `water`).
  - There is no OGC Tiles endpoint (`/tiles` returns 404).
  - License link: **CC BY 4.0** (https://creativecommons.org/licenses/by/4.0/deed.nl).
- **WFS/WMS**: `https://service.pdok.nl/cbs/wijkenbuurten/{2023|2024|2025}/wfs/v1_0` and `/wms/v1_0` answer with 200. The **2026 WFS/WMS returns 404** for now. The toelichting says PDOK services appear "in het laatste kwartaal van het publicatiejaar".
- **Atom download**: `https://service.pdok.nl/cbs/wijken-en-buurten-2025/atom/index.xml` points to `https://service.pdok.nl/cbs/wijken-en-buurten-2025/atom/downloads/wijkenbuurten_2025.gpkg` (219,668,480 B, updated 2026-06-03, rights CC BY 4.0). The atom feed for 2026 returns 404.

### 5c. Generalised and land-clipped boundaries: PDOK "CBS Gebiedsindelingen"

This is the source to use for the web map's polygons.
- OGC API: `https://api.pdok.nl/cbs/gebiedsindelingen/ogc/v1`, CC BY 4.0, covering 2016 to now. The collections include `gemeente_gegeneraliseerd`, `wijk_gegeneraliseerd`, `buurt_gegeneraliseerd`, their `_niet_gegeneraliseerd` versions, `*_labelpoint`, and also provincie, COROP, landsdeel and about 25 other regional divisions. The only queryable fields are `jaarcode` and the bbox.
- WFS: `https://service.pdok.nl/cbs/gebiedsindelingen/{year}/wfs/v1_0`.
- Atom with per-year GeoPackages: `https://service.pdok.nl/cbs/gebiedsindelingen/atom/v1_0/index.xml`, which points to `https://service.pdok.nl/cbs/gebiedsindelingen/atom/v1_0/downloads/cbsgebiedsindelingen{YEAR}.gpkg`:

  | Year | Size |
  |---|---|
  | 2023 | 233.7 MB |
  | 2024 | 163.5 MB |
  | **2025** | **166.5 MB** |
  | 2026 | **3.1 MB** (gemeente and higher levels only; no wijk or buurt yet) |

- **Verified for 2025** (downloaded the GPKG):
  - `buurt_gegeneraliseerd` has 14,729 rows, `wijk_gegeneraliseerd` 3,423 and `gemeente_gegeneraliseerd` 342. These **exactly match StatLine 86165NED**, so the water-only 9997/9998 polygons are excluded. A WFS filter for `BU00349997` returned 0 hits, while `BU00340101` returned 1.
  - Fields: `statcode`, `jrstatcode`, `statnaam`, `gm_code`, `rubriek`, `id` (plus `jaarcode`, `startdatum`, `einddatum` in the API).
  - Land-clipped: Texel's `gemeente_gegeneraliseerd` polygon is about 16,650 ha (132 vertices) and the `gemeente_niet_gegeneraliseerd` polygon about 16,490 ha (11,261 vertices). The Wijk- en Buurtkaart gives 16,027 ha land and 46,316 ha total, so the sea is excluded.
- For 2026, `gemeente_gegeneraliseerd` already exists (342 features). The 2026 wijk and buurt generalised layers do not exist yet **(expected later; unverified when)**.

### 5d. License and attribution
- cbs.nl site content: CC BY 4.0, "mits CBS als bron wordt vermeld" (https://www.cbs.nl/nl-nl/over-ons/website/copyright). StatLine tables also say "Verveelvoudiging is toegestaan, mits het CBS als bron wordt vermeld."
- Wijk- en Buurtkaart pages: "Publicatie van digitale geometrie is toegestaan mits het CBS en het Kadaster als bronnen worden vermeld."
- PDOK services and atom feeds: CC BY 4.0.
- **Attribution to show in the app**: "Bron: CBS, Kerncijfers wijken en buurten {year}; geometrie: CBS en Kadaster (Wijk- en Buurtkaart / CBS Gebiedsindelingen via PDOK), CC BY 4.0."

---

## 6. Gotchas

1. **Municipal mergers.**
   - 2022 had 345 gemeenten; 2023 to 2026 have 342.
   - The CBS table "Gebieden in Nederland 2027" (`86438NED`, modified 2026-11-02) lists **341 gemeenten for 2027**: Wijdemeren is merged into Hilversum (GM0402) on 1 January 2027.
   - Best and Oirschot are proposed for 2028 **(Rijksoverheid listing, seen in search results only, unverified)**.
   - When a merger happens, the new gemeente usually gets a new code (the code follows the name), and the wijk and buurt codes inside it get renumbered.
2. **Wijk and buurt boundaries change every year**, at a gemeente's request or through cadastral updates. A border change is only flagged (3) when it moves about 5 m or more. Flag 4 (new in 2026) means a land/water line change. You cannot join buurt data across years by code alone. For time series, use the CBS **Tijdreeks wijk- en buurtcijfers** files, which recompute every year on the **2025** boundaries: https://www.cbs.nl/nl-nl/dossier/nederland-regionaal/wijk-en-buurtstatistieken/tijdreeks-wijk-en-buurtcijfers
   - `https://download.cbs.nl/regionale-kaarten/Tijdreeks_wijken_en_buurten_inkomenvermogen2.XLSX` (17 MB, income 2011-2024*, average and median standardised and disposable income, poverty)
   - `.../Tijdreeks_wijken_en_buurten_demografie.xlsx` (43.5 MB, 2015-2025)
   - `.../Tijdreeks_wijken_en_buurten__vastgoed_woningmarkt.xlsx` (31.6 MB, 2015-2025)
   - plus `inkomenvermogen1` and `3` to `7`

   I did not check the buurt-level fill of these files. The same 2,500 rule applies to the last year, 2024*, according to their Toelichting tab.
3. **Water-only buurten** (9997/9998) exist in the Wijk- en Buurtkaart but not in StatLine. Drop them, or filter `water='NEE'`, or else hexagons over the IJsselmeer and the Wadden will be assigned to fictitious buurten. Gemeente `water='JA'` rows duplicate the gemeentecode, so join on the code **and** `water='NEE'`.
4. **Reference dates differ by theme.**
   - Population, households, dwellings and cars are as of 1 January of the table year, from the BRP. Diplomats and undocumented residents are excluded, and people without a fixed address are registered in 's-Gravenhage.
   - WOZ uses the valuation date of 1 January of the previous year.
   - Social security uses end of December.
   - Education level uses 1 October.
   - Income refers to the reference year, with the population on 1 January.

   So a single "2024" map mixes dates.
5. **Preliminary versus definitive**: variable descriptions say "Het betreft voorlopige cijfers" (preliminary) or "nader voorlopige" (revised preliminary). Values can change when the next release replaces them. Re-download rather than caching forever.
6. **Densities**:
   - `Bevolkingsdichtheid` uses *land* area. The land/water source changed from BBG2017 (2022-2024) to NBBG (2026). For 2025 the source BBG edition is **(unverified)**.
   - For hexagons, compute density from apportioned counts and our own land mask, not from the CBS density column.
   - Buitenwater (sea) area is only counted at gemeente level.
7. **Amsterdam's alphanumeric codes** (`WK0363AA`, `BU0363MM02`) break any pipeline that casts codes to integers.
8. **The CBS geodata web pages lag behind the file server**: newer `vN` zips exist before they are linked. Probe `geodata.cbs.nl/files/Wijkenbuurtkaart/WijkBuurtkaart_{year}_v{n}.zip`.
9. **The CSV link** `opendata.cbs.nl/CsvDownload/csv/{id}/TypedDataSet?dl=...` returned about 10 KB, not the dataset. Do not rely on it; use ODataFeed.

---

## 7. DOI and citation

- **No DOI found** for KWB StatLine tables or the Wijk- en Buurtkaart **(unverified: the search was not exhaustive)**. CBS StatLine identifies tables by ID and URL.
- Suggested citation form:
  - CBS (2026). *Kerncijfers wijken en buurten 2026* [StatLine table 86358NED, modified 2026-10-15]. Centraal Bureau voor de Statistiek, Den Haag/Heerlen. https://www.cbs.nl/nl-nl/cijfers/detail/86358NED (OData: https://opendata.cbs.nl/ODataApi/odata/86358NED). Licence CC BY 4.0.
  - CBS en Kadaster (2026). *Wijk- en Buurtkaart 2026, versie 1* [GeoPackage]. https://geodata.cbs.nl/files/Wijkenbuurtkaart/WijkBuurtkaart_2026_v1.zip
  - CBS (2026). *CBS Gebiedsindelingen 2016 t/m heden* [PDOK dataset, CC BY 4.0]. https://api.pdok.nl/cbs/gebiedsindelingen/ogc/v1

---

## 8. Recommendation

**Pick the backbone year by two constraints: (a) generalised, land-clipped buurt geometry exists for that year, and (b) the buurt attributes we want are filled on the same codes.**

| Year | Generalised buurt geometry (Gebiedsindelingen) | Buurt demography | Buurt housing / WOZ | Buurt income | Verdict |
|---|---|---|---|---|---|
| 2026 | **No** (gemeente only) | Yes | Not yet | Not yet | Not yet |
| **2025** | **Yes** (14,729 = StatLine) | Yes | Yes | Not yet (preliminary expected in Dec 2026) | **Geometry backbone** |
| 2024 | Yes | Yes | Yes | Preliminary: % bottom 40% / top 20% / poverty fine; averages only 14% of buurten | Best single-year attribute set today |
| 2023 | Yes | Yes | Yes | Definitive, about 82% of buurten (99% of people) | Fallback for average income |

**Concretely:**
1. **Geometry**:
   - Use `cbsgebiedsindelingen2025.gpkg` from PDOK: layers `gemeente_gegeneraliseerd`, `wijk_gegeneraliseerd`, `buurt_gegeneraliseerd`, plus `*_labelpoint` for labels. It is land-clipped, contains no water-only buurten, and is CC BY 4.0, in EPSG:28992.
   - Reproject to EPSG:4326 or 3857 for the web, and build vector tiles (PMTiles) ourselves.
   - For the ~1 km² hexagon level and for apportioning, use the full-detail `wijkenbuurten_2025_v2.gpkg` (or `_niet_gegeneraliseerd`) filtered to `water='NEE'`.
2. **Attributes on 2025 codes**:
   - **Demography, households, urbanity and density**: from **86165NED (2025)**.
   - **Housing, WOZ, energy, facilities and social security**: also from **86165NED**, already filled.
   - **Income and inequality**: from the **CBS Tijdreeks inkomen file**, which is already on 2025 boundaries and covers 2011-2024* with averages, medians and poverty. This avoids the code mismatch with 85984NED/85618NED.
   - Alternative: take 85984NED (2024) percentages joined by code, and accept a gap for the buurten whose code changed in 2025 (80 codes removed, 235 added, 615 with changed boundaries).
   - Show average income at buurt level only where it is not suppressed, and fall back to the wijk value otherwise. Prefer `k_40PersonenMetLaagsteInkomen` / `k_20PersonenMetHoogsteInkomen` / `PersonenInArmoede` as the buurt-level income layers, because they are much better filled.
3. **Re-check in January 2027.**
   - If definitive 2024 income lands in 85984NED and preliminary 2025 income in 86165NED, switch income to 86165NED so everything is on one table.
   - Move the whole backbone to 2026 once PDOK publishes 2026 generalised wijk and buurt layers and 86358NED gets housing.
   - Plan for the 2027 Hilversum and Wijdemeren merger.
4. **Pipeline rules**:
   - Fetch with ODataFeed and `nextLink`.
   - Strip the `_NN` suffix from keys.
   - `.strip()` all codes and keep them as strings.
   - Treat `null` (v3), missing rows (v4) and `-9999x` (GPKG) as "no data".
   - Derive percentages from counts ourselves.
   - Never chart across the 2023/2024 variable redesign without checking definitions.
