"""Admin levels (gemeente, wijk, buurt) on 2025 boundaries.

Sources (all CBS, CC BY 4.0):
- Geometry and hierarchy: PDOK `cbsgebiedsindelingen2025.gpkg`, layers
  `{gemeente,wijk,buurt}_gegeneraliseerd` (output geometry) and
  `buurt_niet_gegeneraliseerd` (point-in-polygon for 100 m cells).
- KWB 2025 `86165NED` (ODataFeed v3): population, households, homes, WOZ,
  solar, gas-free, land area.
- Nabijheid voorzieningen 2025 `86270NED`: distance to train station
  (falls back to 2024 `86134NED` if the 2025 column is empty).
- KWB 2023 `85618NED`: % households in the national bottom 40% / top 20%
  of disposable household income (reference year 2023, final). The income
  time series has only bottom 30% / top 20% bands, so it cannot supply these.
- Tijdreeks inkomen tabel 2 (`Tijdreeks_wijken_en_buurten_inkomenvermogen2.XLSX`,
  sheet REGIOTABEL2, column "Gestandaardiseerd inkomen / Gemiddeld",
  Verslagjaar 2023): average standardised household income, already on
  2025 boundaries.
- CBS 100 m grid 2025 v1: homes built before 1945 (KWB 2025 has no
  pre-1945 split), summed over cells whose centroid falls in each buurt.
  Suppressed cell values (0 to 4) are calibrated to the 2025 v1 500 m
  parent (see `impute_pre1945`).
- Gebieden in Nederland 2025 `86059NED` (ODataFeed v3): the province of each
  gemeente (topic group "Provincies"), for names.json.
"""

import json
import re
from pathlib import Path

import geopandas as gpd
import numpy as np
import openpyxl
import pandas as pd
import pyogrio

from . import config, download, gridstats
from .sentinels import clean_cbs

ODATA_FEED = "https://opendata.cbs.nl/ODataFeed/odata"
ODATA_API = "https://opendata.cbs.nl/ODataApi/odata"
GPKG_URL = "https://service.pdok.nl/cbs/gebiedsindelingen/atom/v1_0/downloads/cbsgebiedsindelingen2025.gpkg"
GPKG_NAME = "cbsgebiedsindelingen2025.gpkg"
INCOME_URL = "https://download.cbs.nl/regionale-kaarten/Tijdreeks_wijken_en_buurten_inkomenvermogen2.XLSX"
INCOME_NAME = "Tijdreeks_wijken_en_buurten_inkomenvermogen2.XLSX"
GRID_NAME = "cbs_vk100_2025_v1.gpkg"
GRID500_NAME = "cbs_vk500_2025_v1.gpkg"

KWB_2025 = "86165NED"
KWB_2023 = "85618NED"
NABIJ = {2025: "86270NED", 2024: "86134NED"}
GEBIEDEN_2025 = "86059NED"
INCOME_YEAR = 2023

KWB_2025_COLS = [
    "SoortRegio",
    "AantalInwoners",
    "k_0Tot15Jaar",
    "k_65JaarOfOuder",
    "HuishoudensTotaal",
    "Eenpersoonshuishoudens",
    "GemiddeldeHuishoudensgrootte",
    "Woningvoorraad",
    "GemiddeldeWOZWaardeVanWoningen",
    "AardgasvrijeWoningen",
    "WoningenMetZonnestroom",
    "OppervlakteLand",
]
KWB_2023_COLS = ["k_40HuishoudensMetLaagsteInkomen", "k_20HuishoudensMetHoogsteInkomen"]
TRAIN_COL = "AfstandTotTreinstationsTotaal"

OUT_COLS = [
    "id", "level", "name", "gm_id", "gm_name", "wk_id", "wk_name", "bu_id", "bu_name",
    "land_km2", "pop", "p_0_15", "p_65plus", "hh", "hh_size", "p_single", "homes", "woz",
    "p_pre1945", "d_train", "p_solar", "p_nogas", "income", "p_low40", "p_top20",
    "n_0_15", "n_65plus", "n_single", "n_pre1945", "homes_grid",
]

LAYER = {"gm": "gemeente", "wk": "wijk", "bu": "buurt"}
CODE_RE = re.compile(r"^(NL|LD|PV|CR|GM|WK|BU)[0-9A-Z]+$")

# Data year actually used per field (d_train is set at build time).
YEARS: dict[str, int] = {
    "pop": 2025, "p_0_15": 2025, "p_65plus": 2025, "hh": 2025, "hh_size": 2025,
    "p_single": 2025, "homes": 2025, "woz": 2025, "p_solar": 2025, "p_nogas": 2025,
    "land_km2": 2025, "p_pre1945": 2025, "d_train": 2025,
    "income": INCOME_YEAR, "p_low40": INCOME_YEAR, "p_top20": INCOME_YEAR,
}


# ---------------------------------------------------------------- pure helpers

def strip_suffix(col: str) -> str:
    """Drop the positional `_NN` suffix CBS v3 adds to column keys."""
    return re.sub(r"_\d+$", "", col)


def kwb_to_wide(pages: list[dict]) -> pd.DataFrame:
    """ODataFeed TypedDataSet pages -> one row per region, indexed by stripped code.

    v3 TypedDataSet rows are already wide (one row per region); this joins the
    pages, strips the `_NN` suffixes and the space padding of text fields.
    """
    rows = [r for p in pages for r in p["value"]]
    df = pd.DataFrame(rows).rename(columns=strip_suffix)
    for c in df.columns:
        if not pd.api.types.is_numeric_dtype(df[c]):
            df[c] = df[c].map(lambda v: v.strip() if isinstance(v, str) else v)
    df = df.drop(columns=[c for c in ("ID",) if c in df.columns])
    return df.set_index("WijkenEnBuurten").rename_axis("code")


def _ratio(num: pd.Series, den: pd.Series) -> pd.Series:
    den = den.astype("float64").where(den > 0)
    return 100.0 * num.astype("float64") / den


def kwb_fields(kwb: pd.DataFrame) -> pd.DataFrame:
    """KWB 2025 wide frame (stripped names) -> output fields, sentinels nulled."""
    k = clean_cbs(kwb)
    out = pd.DataFrame(index=k.index)
    out["pop"] = k["AantalInwoners"].astype("float64")
    out["n_0_15"] = k["k_0Tot15Jaar"].astype("float64")
    out["n_65plus"] = k["k_65JaarOfOuder"].astype("float64")
    out["hh"] = k["HuishoudensTotaal"].astype("float64")
    out["n_single"] = k["Eenpersoonshuishoudens"].astype("float64")
    out["hh_size"] = k["GemiddeldeHuishoudensgrootte"].astype("float64")
    out["homes"] = k["Woningvoorraad"].astype("float64")
    out["woz"] = k["GemiddeldeWOZWaardeVanWoningen"].astype("float64")
    out["p_solar"] = k["WoningenMetZonnestroom"].astype("float64")
    out["p_nogas"] = k["AardgasvrijeWoningen"].astype("float64")
    out["land_km2"] = k["OppervlakteLand"].astype("float64") / 100.0
    out["p_0_15"] = _ratio(out["n_0_15"], out["pop"])
    out["p_65plus"] = _ratio(out["n_65plus"], out["pop"])
    out["p_single"] = _ratio(out["n_single"], out["hh"])
    return out


def hierarchy(gm: pd.DataFrame, wk: pd.DataFrame, bu: pd.DataFrame) -> dict[str, pd.DataFrame]:
    """Build id/name/parent columns per level from gebiedsindelingen attribute tables.

    Wijk code of a buurt is `"WK" + bu[2:8]` (works for alphanumeric Amsterdam codes).
    Raises ValueError if a buurt points at a missing wijk or its gemeente disagrees.
    """
    gm_name = dict(zip(gm["statcode"], gm["statnaam"]))
    wk_name = dict(zip(wk["statcode"], wk["statnaam"]))
    wk_gm = dict(zip(wk["statcode"], wk["gm_code"]))

    g = pd.DataFrame({"id": gm["statcode"].values, "level": "gm", "name": gm["statnaam"].values})
    g["gm_id"] = g["id"]
    g["gm_name"] = g["name"]
    for c in ("wk_id", "wk_name", "bu_id", "bu_name"):
        g[c] = None

    w = pd.DataFrame({"id": wk["statcode"].values, "level": "wk", "name": wk["statnaam"].values})
    w["gm_id"] = wk["gm_code"].values
    w["gm_name"] = w["gm_id"].map(gm_name)
    w["wk_id"] = w["id"]
    w["wk_name"] = w["name"]
    w["bu_id"] = None
    w["bu_name"] = None

    b = pd.DataFrame({"id": bu["statcode"].values, "level": "bu", "name": bu["statnaam"].values})
    b["wk_id"] = "WK" + b["id"].str[2:8]
    missing = ~b["wk_id"].isin(wk_name.keys())
    if missing.any():
        raise ValueError(f"buurten without wijk: {b.loc[missing, 'id'].tolist()[:10]}")
    b["gm_id"] = bu["gm_code"].values
    bad = b["wk_id"].map(wk_gm) != b["gm_id"]
    if bad.any():
        raise ValueError(f"buurt/wijk gemeente mismatch: {b.loc[bad, 'id'].tolist()[:10]}")
    b["gm_name"] = b["gm_id"].map(gm_name)
    b["wk_name"] = b["wk_id"].map(wk_name)
    b["bu_id"] = b["id"]
    b["bu_name"] = b["name"]

    if w["gm_name"].isna().any() or b["gm_name"].isna().any():
        raise ValueError("unit with unknown gemeente")
    cols = ["id", "level", "name", "gm_id", "gm_name", "wk_id", "wk_name", "bu_id", "bu_name"]
    return {"gm": g[cols], "wk": w[cols], "bu": b[cols]}


def parse_income_sheet(rows, year: int) -> pd.Series:
    """Tijdreeks tabel 2 rows -> average standardised household income (k EUR) per code.

    Column 4 must be headed "Gestandaardiseerd inkomen" / "Gemiddeld"; otherwise
    the layout changed and we refuse to guess.
    """
    rows = iter(rows)
    header: list[tuple] = []
    data: dict[str, float] = {}
    checked = False
    for r in rows:
        r = tuple(r) + (None,) * max(0, 5 - len(r))
        code = r[0].strip() if isinstance(r[0], str) else r[0]
        if not (isinstance(code, str) and CODE_RE.match(code)):
            header.append(r)
            continue
        if not checked:
            heads = [h[4] for h in header if isinstance(h[4], str)]
            ok = any(h.strip().startswith("Gestandaardiseerd inkomen") for h in heads) and any(
                h.strip() == "Gemiddeld" for h in heads
            )
            if not ok:
                raise ValueError(f"income sheet layout changed; column 4 headers: {heads}")
            checked = True
        y = r[2]
        if isinstance(y, str):
            y = y.strip().rstrip("*")
            y = int(y) if y.isdigit() else None
        if y != year:
            continue
        v = r[4]
        data[code] = float(v) if isinstance(v, (int, float)) else np.nan
    if not checked:
        raise ValueError("income sheet has no data rows")
    return pd.Series(data, name="income", dtype="float64")


def cell_centroid(cell_id: pd.Series) -> tuple[np.ndarray, np.ndarray]:
    """`E####N####` (hectometres, lower-left) -> RD centroid of the 100 m cell."""
    parts = cell_id.str.extract(r"^E(\d+)N(\d+)$")
    x = parts[0].astype("int64").to_numpy() * 100 + 50
    y = parts[1].astype("int64").to_numpy() * 100 + 50
    return x.astype("float64"), y.astype("float64")


def parent_500m(cell_id: pd.Series) -> pd.Series:
    """100 m cell id -> id of its 500 m parent (both lower-left, in hectometres)."""
    parts = cell_id.str.extract(r"^E(\d+)N(\d+)$").astype("int64")
    e = (parts[0] // 5) * 5
    n = (parts[1] // 5) * 5
    return "E" + e.map("{:04d}".format) + "N" + n.map("{:04d}".format)


SUPPRESSED_MAX = 4  # CBS grid counts below 5 (including true zeros) are -99997


def impute_pre1945(c100: pd.DataFrame, c500: pd.DataFrame) -> pd.Series:
    """Pre-1945 homes per 100 m cell, with suppressed values calibrated to the 500 m parent.

    Published values are kept. For cells whose homes count is published but whose
    pre-1945 count is suppressed (0 to 4), the parent's residual
    `max(parent - sum(published children), 0)` is spread equally over those cells,
    capped at 4 and at the cell's homes. If the parent's own pre-1945 count is
    suppressed the whole 500 m cell holds fewer than 5, so its suppressed children
    get 0. Cells whose homes count is suppressed are NaN (not usable).
    """
    c = clean_cbs(c100[["aantal_woningen", "aantal_woningen_bouwjaar_voor_1945"]])
    homes = c["aantal_woningen"]
    pub = c["aantal_woningen_bouwjaar_voor_1945"]
    parent = parent_500m(c100["crs28992res100m"])
    p500 = clean_cbs(c500[["aantal_woningen_bouwjaar_voor_1945"]])["aantal_woningen_bouwjaar_voor_1945"]
    p500.index = c500["crs28992res500m"].values
    p500 = p500.groupby(level=0).first()

    usable = homes.notna()
    gap = usable & pub.isna()
    published_sum = pub.groupby(parent).sum()
    n_gap = gap.groupby(parent).sum()
    residual = (p500.reindex(published_sum.index) - published_sum).clip(lower=0).fillna(0.0)
    share = (residual / n_gap.where(n_gap > 0)).fillna(0.0)
    fill = parent.map(share).astype("float64")
    fill = np.minimum(np.minimum(fill, SUPPRESSED_MAX), homes)
    out = pub.where(pub.notna(), fill.where(gap))
    return out.where(usable).astype("float64").rename("n_pre1945")


def pre1945_by_buurt(cells: pd.DataFrame) -> pd.DataFrame:
    """Sum (imputed) pre-1945 homes and grid homes per buurt over usable cells."""
    c = cells.dropna(subset=["bu_id", "aantal_woningen", "n_pre1945"])
    g = c.groupby("bu_id")[["n_pre1945", "aantal_woningen"]].sum()
    return g.rename(columns={"aantal_woningen": "homes_grid"})


def rollup(bu: pd.DataFrame, key: str) -> pd.DataFrame:
    """Sum buurt-level grid counts up to wijk or gemeente."""
    return bu.groupby(key)[["n_pre1945", "homes_grid"]].sum()


def write_years(years: dict[str, int] | None = None) -> Path:
    p = config.BUILD / "admin_years.json"
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(years or YEARS, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    return p


# ---------------------------------------------------------------- fetch

def _properties(table: str) -> dict[str, str]:
    """base name -> suffixed key, from the table's DataProperties."""
    dest = config.RAW / f"cbs_{table}_DataProperties.json"
    download.download(f"{ODATA_API}/{table}/DataProperties?$format=json", dest, f"cbs_{table}")
    props = json.loads(dest.read_text(encoding="utf-8"))["value"]
    out = {}
    for p in props:
        k = p.get("Key")
        if k:
            out.setdefault(strip_suffix(k), k)
    return out


def _fetch_feed(table: str, bases: list[str]) -> list[Path]:
    """Download TypedDataSet pages (selected columns) following odata.nextLink."""
    props = _properties(table)
    keys = ["WijkenEnBuurten"] + [props[b] for b in bases]
    url = f"{ODATA_FEED}/{table}/TypedDataSet?$format=json&$select={','.join(keys)}"
    paths = []
    n = 0
    while url:
        dest = config.RAW / f"cbs_{table}_p{n}.json"
        download.download(url, dest, f"cbs_{table}")
        paths.append(dest)
        url = json.loads(dest.read_text(encoding="utf-8")).get("odata.nextLink")
        n += 1
    return paths


def _feed_pages(table: str, bases: list[str]) -> list[dict]:
    return [json.loads(p.read_text(encoding="utf-8")) for p in _fetch_feed(table, bases)]


def province_columns(props: list[dict]) -> tuple[str, str]:
    """(code key, name key) of the "Provincies" topic group in a DataProperties list."""
    group = next(p["ID"] for p in props if p.get("Type") == "TopicGroup" and p.get("Title") == "Provincies")
    keys = {p.get("Title"): p["Key"] for p in props if p.get("ParentID") == group and p.get("Type") == "Topic"}
    return keys["Code"], keys["Naam"]


def provinces_from_feed(pages: list[dict], code_key: str, name_key: str) -> dict[str, tuple[str, str]]:
    """Gemeente code -> (province code, Dutch province name) from TypedDataSet pages."""
    out = {}
    for page in pages:
        for row in page["value"]:
            gm = (row.get("RegioS") or "").strip()
            code = (row.get(code_key) or "").strip()
            name = (row.get(name_key) or "").strip()
            if gm.startswith("GM") and code.startswith("PV") and name:
                out[gm] = (code, name)
    return out


def fetch_provinces() -> tuple[list[Path], str, str]:
    """Download the gemeente to provincie columns of Gebieden in Nederland 2025.
    Returns the TypedDataSet pages and the (code, name) keys."""
    table = GEBIEDEN_2025
    dest = config.RAW / f"cbs_{table}_DataProperties.json"
    download.download(f"{ODATA_API}/{table}/DataProperties?$format=json", dest, f"cbs_{table}")
    code_key, name_key = province_columns(json.loads(dest.read_text(encoding="utf-8"))["value"])
    url = f"{ODATA_FEED}/{table}/TypedDataSet?$format=json&$select=RegioS,{code_key},{name_key}"
    paths = []
    n = 0
    while url:
        dest = config.RAW / f"cbs_{table}_p{n}.json"
        download.download(url, dest, f"cbs_{table}")
        paths.append(dest)
        url = json.loads(dest.read_text(encoding="utf-8")).get("odata.nextLink")
        n += 1
    return paths, code_key, name_key


def province_map() -> dict[str, tuple[str, str]]:
    """Gemeente code -> (province code, name), 2025 boundaries (fetched if missing)."""
    paths, code_key, name_key = fetch_provinces()
    return provinces_from_feed([json.loads(p.read_text(encoding="utf-8")) for p in paths], code_key, name_key)


def fetch() -> None:
    download.download(GPKG_URL, config.RAW / GPKG_NAME, "cbs_gebiedsindelingen_2025")
    download.download(INCOME_URL, config.RAW / INCOME_NAME, "cbs_tijdreeks_inkomen")
    _fetch_feed(KWB_2025, [c for c in KWB_2025_COLS])
    _fetch_feed(KWB_2023, KWB_2023_COLS)
    _fetch_feed(NABIJ[2025], [TRAIN_COL])
    fetch_provinces()
    gridstats.fetch()  # _pre1945 reads the 2025 v1 100 m and 500 m grids


# ---------------------------------------------------------------- build

def _read_layer(level: str, generalised: bool = True) -> gpd.GeoDataFrame:
    suffix = "gegeneraliseerd" if generalised else "niet_gegeneraliseerd"
    gdf = pyogrio.read_dataframe(config.RAW / GPKG_NAME, layer=f"{LAYER[level]}_{suffix}")
    return gdf.to_crs(config.CRS_RD) if gdf.crs and gdf.crs.to_string() != config.CRS_RD else gdf


def _train_distance() -> tuple[pd.Series, int]:
    for year in sorted(NABIJ, reverse=True):
        df = kwb_to_wide(_feed_pages(NABIJ[year], [TRAIN_COL]))
        s = clean_cbs(df[[TRAIN_COL]])[TRAIN_COL].astype("float64")
        if s[s.index.str.startswith("BU")].notna().any():
            return s, year
    raise RuntimeError("no train distance in any Nabijheid table")


def _income() -> pd.Series:
    wb = openpyxl.load_workbook(config.RAW / INCOME_NAME, read_only=True, data_only=True)
    try:
        ws = wb["REGIOTABEL2"]
        return parse_income_sheet(ws.iter_rows(values_only=True), INCOME_YEAR)
    finally:
        wb.close()


def _pre1945(bu_fine: gpd.GeoDataFrame) -> pd.DataFrame:
    cols = ["aantal_woningen", "aantal_woningen_bouwjaar_voor_1945"]
    c100 = pyogrio.read_dataframe(config.RAW / GRID_NAME, columns=["crs28992res100m", *cols], read_geometry=False)
    c500 = pyogrio.read_dataframe(config.RAW / GRID500_NAME, columns=["crs28992res500m", cols[1]], read_geometry=False)
    c100["n_pre1945"] = impute_pre1945(c100, c500).values
    cells = c100[c100["n_pre1945"].notna()].reset_index(drop=True)
    cells["aantal_woningen"] = cells["aantal_woningen"].astype("float64")
    x, y = cell_centroid(cells["crs28992res100m"])
    pts = gpd.GeoDataFrame(cells, geometry=gpd.points_from_xy(x, y), crs=config.CRS_RD)
    j = gpd.sjoin(pts, bu_fine[["statcode", "geometry"]], how="left", predicate="within")
    j = j[~j.index.duplicated(keep="first")]
    cells["bu_id"] = j["statcode"].reindex(cells.index).values
    nat = cells["n_pre1945"].sum() / cells["aantal_woningen"].sum()
    print(
        f"[admin] pre1945: {len(cells)} cells with homes, {cells['bu_id'].isna().sum()} outside any buurt, "
        f"national share {100 * nat:.1f}%"
    )
    return pre1945_by_buurt(cells)


def build() -> None:
    gpk = {lvl: _read_layer(lvl) for lvl in config.LEVELS_ADMIN}
    hier = hierarchy(gpk["gm"], gpk["wk"], gpk["bu"])

    kwb = kwb_fields(kwb_to_wide(_feed_pages(KWB_2025, KWB_2025_COLS)))
    k23 = clean_cbs(kwb_to_wide(_feed_pages(KWB_2023, KWB_2023_COLS))[KWB_2023_COLS])
    k23 = k23.rename(columns={KWB_2023_COLS[0]: "p_low40", KWB_2023_COLS[1]: "p_top20"}).astype("float64")
    train, train_year = _train_distance()
    income = _income()

    pre_bu = _pre1945(_read_layer("bu", generalised=False))
    bu_parents = hier["bu"].set_index("id")[["wk_id", "gm_id"]]
    pre_bu = bu_parents.join(pre_bu, how="left").fillna({"n_pre1945": 0.0, "homes_grid": 0.0})
    pre = {
        "bu": pre_bu[["n_pre1945", "homes_grid"]],
        "wk": rollup(pre_bu, "wk_id"),
        "gm": rollup(pre_bu, "gm_id"),
    }

    years = dict(YEARS, d_train=train_year)
    config.BUILD.mkdir(parents=True, exist_ok=True)
    for lvl in config.LEVELS_ADMIN:
        h = hier[lvl].set_index("id", drop=False)
        df = h.join(kwb, how="left")
        df = df.join(k23, how="left")
        df["d_train"] = train.reindex(df.index)
        df["income"] = income.reindex(df.index)
        p = pre[lvl].reindex(df.index)
        # homes_grid 0 means no published grid homes: share unknown, not 0.
        df["n_pre1945"] = p["n_pre1945"].where(p["homes_grid"] > 0)
        df["homes_grid"] = p["homes_grid"]
        df["p_pre1945"] = _ratio(df["n_pre1945"], df["homes_grid"])
        geom = gpk[lvl].set_index("statcode").geometry.reindex(df.index)
        gdf = gpd.GeoDataFrame(df[OUT_COLS].reset_index(drop=True), geometry=geom.values, crs=config.CRS_RD)
        out = config.BUILD / f"admin_{lvl}.parquet"
        gdf.to_parquet(out)
        print(f"[admin] {lvl}: {len(gdf)} rows -> {out.name}")
    write_years(years)


def run(args=None) -> int:
    fetch()
    build()
    return 0


def register(subparsers) -> None:
    p = subparsers.add_parser("admin", help="admin levels gm/wk/bu from CBS")
    p.set_defaults(func=run)
