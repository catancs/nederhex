"""CBS square grid statistics (100 m and 500 m) aggregated to the hex levels.

Sources (research report 02):
- counts, WOZ: 2025 v1 100 m, gap-filled against the 2025 v1 500 m control totals;
- train distance: 2024 v2 100 m (2025 v1 has it as "later");
- income, % bottom 40%, % top 20%: 2023 vol 500 m (household-based, 500 m only).

Every 100 m cell is assigned to a hex by its centroid. Counts are summed; averages are
weighted means over cells that published a value, never means of means.

Approximations (documented):
- `hh_size` is `pop / hh` at hex level; the CBS per-cell mean household size is not additive.
- Gap filling spreads a 500 m residual equally over the parent's suppressed children. If the
  parent has 100 m rows but none of them is null for a column, that column's residual is
  dropped (small: rounding noise plus a few thousand residents nationally).
"""

import sqlite3
import zipfile
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely
from pyproj import Transformer

from . import download, hexgrid
from .config import BUILD, CRS_HEX, CRS_RD, LEVELS_HEX, NL_BOUNDS_3035, RAW
from .sentinels import clean_cbs

# (year, res) -> (gpkg file, layer)
FILES = {
    (2025, 100): ("cbs_vk100_2025_v1.gpkg", "cbs_vk100_2025"),
    (2025, 500): ("cbs_vk500_2025_v1.gpkg", "cbs_vk500_2025"),
    (2024, 100): ("cbs_vk100_2024_v2.gpkg", "cbs_vk100_2024"),
    (2024, 500): ("cbs_vk500_2024_v2.gpkg", "cbs_vk500_2024"),
    (2023, 100): ("cbs_vk100_2023_vol.gpkg", "cbs_vk100_2023"),
    (2023, 500): ("cbs_vk500_2023_vol.gpkg", "cbs_vk500_2023"),
}

# Downloads (research report 02); each zip holds the gpkg named in FILES.
DOWNLOADS = {
    (2025, 100): "https://download.cbs.nl/vierkant/100/2026-cbs_vk100_2025_v1.zip",
    (2025, 500): "https://download.cbs.nl/vierkant/500/2026-cbs_vk500_2025_v1.zip",
    (2024, 100): "https://geodata.cbs.nl/files/Vierkant_statistiek/2024/2026-cbs_vk100_2024_v2.zip",
    (2023, 500): "https://download.cbs.nl/vierkant/500/2026-cbs_vk500_2023_vol.zip",
}

POP = "aantal_inwoners"
HH = "aantal_part_huishoudens"
HOMES = "aantal_woningen"
WOZ = "gemiddelde_woz_waarde_woning"
TRAIN = "dichtstbijzijnde_treinstation_afstand_in_km"

AGE_BANDS = [
    "aantal_inwoners_0_tot_15_jaar",
    "aantal_inwoners_15_tot_25_jaar",
    "aantal_inwoners_25_tot_45_jaar",
    "aantal_inwoners_45_tot_65_jaar",
    "aantal_inwoners_65_jaar_en_ouder",
]
FILL_COLS = [
    POP,
    *AGE_BANDS,
    HH,
    "aantal_eenpersoonshuishoudens",
    HOMES,
    "aantal_woningen_bouwjaar_voor_1945",
]

# output field -> 2025 100 m count column
COUNTS = {
    "pop": POP,
    "n_0_15": "aantal_inwoners_0_tot_15_jaar",
    "n_65plus": "aantal_inwoners_65_jaar_en_ouder",
    "hh": HH,
    "n_single": "aantal_eenpersoonshuishoudens",
    "homes": HOMES,
    "n_pre1945": "aantal_woningen_bouwjaar_voor_1945",
}

# output field -> 2023 vol 500 m column (household-based)
INCOME = {
    "income": "gemiddeld_inkomen_huishouden",
    "p_low40": "percentage_laag_inkomen_huishouden",
    "p_top20": "percentage_hoog_inkomen_huishouden",
}
INCOME_MIN_COVERAGE = 0.5

OUTPUT_COLUMNS = [
    "id",
    "pop",
    "n_0_15",
    "n_65plus",
    "hh",
    "n_single",
    "hh_size",
    "homes",
    "n_pre1945",
    "woz",
    "d_train",
    "income",
    "p_low40",
    "p_top20",
    "pop_income",
]

# A few stray ids outside NL are dropped; more than this means a CRS or axis-order bug.
MAX_OUT_OF_BOUNDS = 10

LABEL_COLUMNS = ["id", "gm_id", "gm_name", "wk_id", "wk_name", "bu_id", "bu_name"]

_TO_3035 = Transformer.from_crs(CRS_RD, CRS_HEX, always_xy=True)


def fetch() -> None:
    """Download the CBS grid zips the pipeline uses (manifest-recorded) and extract the gpkgs."""
    for key, url in DOWNLOADS.items():
        gpkg = FILES[key][0]
        zpath = download.download(url, RAW / url.rsplit("/", 1)[1], Path(gpkg).stem)
        dest = RAW / gpkg
        if dest.exists():
            continue
        part = dest.with_name(dest.name + ".part")
        with zipfile.ZipFile(zpath) as z, z.open(gpkg) as src, open(part, "wb") as out:
            while chunk := src.read(1 << 20):
                out.write(chunk)
        part.replace(dest)


def cell_centroids(ids: pd.Series, res: int) -> tuple[np.ndarray, np.ndarray]:
    """RD New centroids of CBS cell ids `E####N####` (lower-left corner in hectometres)."""
    parts = pd.Series(ids).astype(str).str.extract(r"^E(\d+)N(\d+)$")
    if parts.isna().any().any():
        raise ValueError("unexpected CBS cell id format")
    half = res / 2.0
    x = parts[0].astype("int64").to_numpy() * 100 + half
    y = parts[1].astype("int64").to_numpy() * 100 + half
    return x, y


def load_cells(year: int, res: int, columns: list[str] | None = None) -> pd.DataFrame:
    """Cleaned CBS grid cells (sentinels -> NaN) with `id`, `x28992`, `y28992`, `x3035`, `y3035`.

    `columns` limits the attribute columns read (default: all except geometry).
    """
    fname, layer = FILES[(year, res)]
    path = RAW / fname
    id_col = f"crs28992res{res}m"
    con = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    try:
        if columns is None:
            info = con.execute(f"pragma table_info('{layer}')").fetchall()
            columns = [r[1] for r in info if r[1] not in ("fid", "geom", id_col)]
        sel = ", ".join(f'"{c}"' for c in [id_col, *columns])
        df = pd.read_sql(f'select {sel} from "{layer}"', con)
    finally:
        con.close()
    df = df.rename(columns={id_col: "id"})
    df = clean_cbs(df)
    df["x28992"], df["y28992"] = cell_centroids(df["id"], res)
    x3, y3 = _TO_3035.transform(df["x28992"].to_numpy(), df["y28992"].to_numpy())
    df["x3035"], df["y3035"] = x3, y3
    xmin, ymin, xmax, ymax = NL_BOUNDS_3035
    inside = (x3 >= xmin) & (x3 <= xmax) & (y3 >= ymin) & (y3 <= ymax)
    n_out = int((~inside).sum())
    if n_out > MAX_OUT_OF_BOUNDS:
        raise ValueError(f"{n_out} cells fall outside NL_BOUNDS_3035 (axis order?)")
    if n_out:
        # 2025 v1 100 m has one bogus row, E1909N1909 (all sentinels, no 500 m parent).
        print(f"[grid] {year} {res} m: dropping {n_out} cell(s) outside NL: {df.loc[~inside, 'id'].tolist()}")
        df = df[inside].reset_index(drop=True)
    return df


def _parent_key(x28992, y28992) -> np.ndarray:
    """Integer key of the 500 m cell containing an RD point."""
    px = (np.floor(np.asarray(x28992, dtype="float64") / 500.0) * 500).astype("int64")
    py = (np.floor(np.asarray(y28992, dtype="float64") / 500.0) * 500).astype("int64")
    return px * 1_000_000 + py


def fill_suppressed_counts(c100: pd.DataFrame, c500: pd.DataFrame, cols: list[str]) -> pd.DataFrame:
    """Gap-fill suppressed 100 m counts against the 500 m parent totals.

    Per column and 500 m parent: residual = max(parent - sum(published children), 0), spread
    equally over the parent's children that are null for that column. A parent with no 100 m
    rows at all becomes one synthetic point at its 500 m centroid carrying the parent values.
    Null parents leave their children null. Returns a new frame with a boolean `synthetic`.
    """
    out = c100.copy()
    out["synthetic"] = False
    key100 = _parent_key(out["x28992"], out["y28992"])
    key500 = _parent_key(c500["x28992"], c500["y28992"])
    parents = c500.assign(_key=key500).set_index("_key")
    key_s = pd.Series(key100, index=out.index)

    for col in cols:
        vals = out[col].astype("float64") if col in out else pd.Series(np.nan, index=out.index)
        null = vals.isna()
        published = vals.groupby(key100).sum()
        n_null = null.groupby(key100).sum()
        parent_val = parents[col].astype("float64").reindex(published.index)
        residual = (parent_val - published).clip(lower=0)
        share = (residual / n_null.where(n_null > 0)).reindex(key_s[null].to_numpy()).to_numpy()
        vals = vals.copy()
        vals[null] = share
        out[col] = vals

    orphan = ~np.isin(key500, np.unique(key100))
    have = c500.loc[orphan, cols].astype("float64")
    keep = (have.fillna(0) > 0).any(axis=1)
    if keep.any():
        synth = c500.loc[orphan].loc[keep]
        cols_xy = ["id", "x28992", "y28992", "x3035", "y3035"]
        rows = synth[[c for c in cols_xy if c in synth]].copy()
        for col in cols:
            rows[col] = synth[col].astype("float64").to_numpy()
        rows["synthetic"] = True
        out = pd.concat([out, rows], ignore_index=True)
    return out


def dropped_residuals(c100: pd.DataFrame, c500: pd.DataFrame, cols: list[str]) -> dict[str, float]:
    """Positive residual per column that has no suppressed child to go to (parent has rows)."""
    key100 = _parent_key(c100["x28992"], c100["y28992"])
    parents = c500.assign(_key=_parent_key(c500["x28992"], c500["y28992"])).set_index("_key")
    lost = {}
    for col in cols:
        vals = c100[col].astype("float64")
        published = vals.groupby(key100).sum()
        n_null = vals.isna().groupby(key100).sum()
        residual = (parents[col].astype("float64").reindex(published.index) - published).clip(lower=0)
        lost[col] = float(residual[n_null == 0].sum())
    return lost


def income_points(c100_filled: pd.DataFrame, c500_income: pd.DataFrame) -> pd.DataFrame:
    """Push 500 m income values down to weighted points.

    Each 500 m cell's household count is split over its (gap-filled) 100 m children in
    proportion to child population; a cell without populated children keeps one point at its
    centroid. Per field `f`: value `f`, weight `w_f` (households), covered population `pop_f`
    (children's population, 0 at centroid fallbacks), all NaN/0 where the cell has no value.
    """
    p = c500_income.copy()
    p["_key"] = _parent_key(p["x28992"], p["y28992"])
    has_any = p[list(INCOME.values())].notna().any(axis=1) & (p[HH] > 0)
    p = p[has_any]

    ch = c100_filled[["x28992", "y28992", "x3035", "y3035", POP]].copy()
    ch = ch[ch[POP] > 0]
    ch["_key"] = _parent_key(ch["x28992"], ch["y28992"])
    ch = ch[ch["_key"].isin(p["_key"])]
    ch["_share"] = ch[POP] / ch.groupby("_key")[POP].transform("sum")
    meta = p[["_key", HH, *INCOME.values()]]
    ch = ch.merge(meta, on="_key", how="left")
    ch["_pop"] = ch[POP]

    fb = p[~p["_key"].isin(ch["_key"])].copy()
    fb["_share"] = 1.0
    fb["_pop"] = 0.0

    pts = pd.concat([ch, fb], ignore_index=True)
    out = pts[["x3035", "y3035"]].copy()
    for field, col in INCOME.items():
        val = pts[col].astype("float64")
        has = val.notna()
        out[field] = val
        out[f"w_{field}"] = (pts[HH] * pts["_share"]).where(has)
        out[f"pop_{field}"] = pts["_pop"].where(has, 0.0)
    return out


def _wmean(keys: np.ndarray, values: pd.Series, weights: pd.Series) -> pd.Series:
    v = values.astype("float64").to_numpy()
    w = weights.astype("float64").to_numpy()
    ok = ~np.isnan(v) & ~np.isnan(w) & (w > 0)
    df = pd.DataFrame({"k": keys[ok], "vw": v[ok] * w[ok], "w": w[ok]})
    g = df.groupby("k")[["vw", "w"]].sum()
    return g["vw"] / g["w"]


def _col(df: pd.DataFrame, name: str) -> pd.Series:
    return df[name] if name in df else pd.Series(np.nan, index=df.index)


def aggregate(
    cells25: pd.DataFrame,
    cells24: pd.DataFrame | None,
    inc_points: pd.DataFrame | None,
    level: str,
) -> pd.DataFrame:
    """Hex table for one level from filled 2025 cells, 2024 cells and income points."""
    c = clean_cbs(cells25)
    k25 = hexgrid.assign(c["x3035"].to_numpy(), c["y3035"].to_numpy(), level)
    parts = []
    counts = pd.DataFrame({f: _col(c, src).astype("float64") for f, src in COUNTS.items()})
    parts.append(counts.groupby(k25).sum(min_count=1))
    parts.append(_wmean(k25, _col(c, WOZ), _col(c, HOMES)).rename("woz"))

    if cells24 is not None and len(cells24):
        c24 = clean_cbs(cells24)
        k24 = hexgrid.assign(c24["x3035"].to_numpy(), c24["y3035"].to_numpy(), level)
        parts.append(_wmean(k24, _col(c24, TRAIN), _col(c24, POP)).rename("d_train"))

    inc = pd.DataFrame()
    if inc_points is not None and len(inc_points):
        ki = hexgrid.assign(inc_points["x3035"].to_numpy(), inc_points["y3035"].to_numpy(), level)
        for field in INCOME:
            inc[field] = _wmean(ki, inc_points[field], inc_points[f"w_{field}"])
            inc[f"pop_{field}"] = inc_points[f"pop_{field}"].groupby(ki).sum(min_count=1)
        parts.append(inc)

    out = pd.concat(parts, axis=1)
    extra = [f"pop_{f}" for f in INCOME]
    out = out.reindex(columns=sorted((set(out.columns) | set(OUTPUT_COLUMNS) | set(extra)) - {"id"}))
    hh = out["hh"].where(out["hh"] > 0)
    out["hh_size"] = out["pop"] / hh
    for field in INCOME:
        cov = out[f"pop_{field}"] / out["pop"].where(out["pop"] > 0)
        out[field] = out[field].where(cov >= INCOME_MIN_COVERAGE)
    out.index.name = "id"
    out = out.reset_index().sort_values("id", ignore_index=True)
    return out[OUTPUT_COLUMNS]


def cell_buurt(cells: pd.DataFrame, buurten: gpd.GeoDataFrame) -> np.ndarray:
    """Positional index into `buurten` of the buurt holding each cell centroid (-1: none)."""
    bu = buurten.to_crs(CRS_RD)
    pts = shapely.points(cells["x28992"].to_numpy(dtype="float64"), cells["y28992"].to_numpy(dtype="float64"))
    pi, bi = bu.sindex.query(pts, predicate="within")
    out = np.full(len(cells), -1, dtype="int64")
    # a point on a shared edge may hit two buurten; keep the first deterministically
    first = np.unique(pi, return_index=True)[1]
    out[pi[first]] = bi[first]
    return out


def _argmax_pick(hex_ids, bu_pos, weight, bu_ids: np.ndarray) -> pd.Series:
    """hex id -> buurt position with the largest weight (ties: smallest bu_id)."""
    df = pd.DataFrame({"hex": hex_ids, "b": bu_pos, "w": weight})
    df = df.groupby(["hex", "b"], as_index=False)["w"].sum()
    df["code"] = bu_ids[df["b"].to_numpy()]
    df = df.sort_values(["hex", "w", "code"], ascending=[True, False, True])
    return df.drop_duplicates("hex").set_index("hex")["b"]


def label_hexes(
    cells: pd.DataFrame,
    buurten: gpd.GeoDataFrame,
    level: str,
    bu_pos: np.ndarray | None = None,
    pop_col: str = POP,
) -> pd.DataFrame:
    """Majority gemeente, wijk and buurt per hex.

    A hex gets the buurt holding most of its population (cell centroids point-in-polygon on
    buurten, cells assigned to hexes by their EPSG:3035 centroid as in `aggregate`). Hexes
    without matched population (empty, or whose cells miss every buurt polygon) get the buurt
    with the largest overlap area. The hex set is every hex with population or touching a buurt.
    `bu_pos` (from `cell_buurt`) can be passed to reuse the point-in-polygon across levels.
    """
    bu = buurten.reset_index(drop=True)
    bu_ids = bu["bu_id"].astype(str).to_numpy()
    if bu_pos is None:
        bu_pos = cell_buurt(cells, bu)
    pop = cells[pop_col].astype("float64").fillna(0.0).to_numpy() if len(cells) else np.zeros(0)
    keys = hexgrid.assign(cells["x3035"].to_numpy(), cells["y3035"].to_numpy(), level)
    populated = set(keys[pop > 0].tolist())

    ok = (bu_pos >= 0) & (pop > 0)
    by_pop = _argmax_pick(keys[ok], bu_pos[ok], pop[ok], bu_ids)

    bu3035 = bu.to_crs(CRS_HEX)
    touching = hexgrid.cover(tuple(bu3035.total_bounds), level)
    hi, _ = bu3035.sindex.query(touching.geometry.values, predicate="intersects")
    universe = set(touching["id"].to_numpy()[np.unique(hi)].tolist()) | populated
    rest = sorted(universe - set(by_pop.index))
    polys = hexgrid.polygons(rest)
    hi, bi = bu3035.sindex.query(polys.geometry.values, predicate="intersects")
    area = shapely.area(shapely.intersection(polys.geometry.values[hi], bu3035.geometry.values[bi]))
    keep = area > 0
    by_area = _argmax_pick(polys["id"].to_numpy()[hi[keep]], bi[keep], area[keep], bu_ids)

    pick = pd.concat([by_pop, by_area]).reindex(sorted(universe))
    pos = pick.fillna(-1).astype("int64").to_numpy()
    attrs = bu[LABEL_COLUMNS[1:]].reset_index(drop=True)
    out = attrs.reindex(pos).reset_index(drop=True)  # -1 -> null row
    out.insert(0, "id", pick.index.to_numpy())
    out.attrs.update(n_pop=len(by_pop), n_area=len(by_area), n_null=int(pick.isna().sum()))
    return out[LABEL_COLUMNS]


def load_buurten() -> gpd.GeoDataFrame:
    """Buurt polygons with their admin hierarchy, from admin_bu.parquet (Task 3)."""
    return gpd.read_parquet(BUILD / "admin_bu.parquet", columns=[*LABEL_COLUMNS[1:], "geometry"])


def _filled_cells() -> pd.DataFrame:
    c100 = load_cells(2025, 100, FILL_COLS)
    c500 = load_cells(2025, 500, FILL_COLS)
    return fill_suppressed_counts(c100, c500, FILL_COLS)


def hex_admin_labels(
    level: str,
    cells: pd.DataFrame | None = None,
    buurten: gpd.GeoDataFrame | None = None,
    bu_pos: np.ndarray | None = None,
) -> pd.DataFrame:
    """`id, gm_id, gm_name, wk_id, wk_name, bu_id, bu_name` per hex of `level`.

    Defaults: gap-filled 2025 v1 100 m cells (so population matches `grid_{level}`) and
    buurten from admin_bu.parquet.
    """
    if cells is None:
        cells = _filled_cells()
    if buurten is None:
        buurten = load_buurten()
    return label_hexes(cells, buurten, level, bu_pos=bu_pos)


def build() -> None:
    """Write data/build/grid_{h81,h9,h1}.parquet and hexlabels_{level}.parquet; print checks."""
    fetch()
    c100 = load_cells(2025, 100, FILL_COLS + [WOZ])
    c500 = load_cells(2025, 500, FILL_COLS)
    lost = dropped_residuals(c100, c500, FILL_COLS)
    filled = fill_suppressed_counts(c100, c500, FILL_COLS)
    c24 = load_cells(2024, 100, [POP, TRAIN])
    c23 = load_cells(2023, 500, [POP, HH, *INCOME.values()])
    pts = income_points(filled, c23)

    national = float(c500[POP].sum())
    print(f"[grid] 2025 v1 100 m rows {len(c100):,}; synthetic 500 m points {int(filled['synthetic'].sum()):,}")
    print(f"[grid] 100 m published pop {c100[POP].sum():,.0f}; after gap fill {filled[POP].sum():,.0f}")
    print(f"[grid] residual without suppressed child (dropped): {lost[POP]:,.0f} pop, {lost[HH]:,.0f} hh, {lost[HOMES]:,.0f} homes")

    BUILD.mkdir(parents=True, exist_ok=True)
    totals = {}
    for level in LEVELS_HEX:
        df = aggregate(filled, c24, pts, level)
        path: Path = BUILD / f"grid_{level}.parquet"
        df.to_parquet(path, index=False)
        totals[level] = df[["pop", "hh", "homes"]].sum()
        fill = " ".join(f"{c}={df[c].notna().mean():.1%}" for c in OUTPUT_COLUMNS[1:])
        print(f"[grid] {level}: {len(df):,} hexes; pop {totals[level]['pop']:,.0f}; non-null {fill}")
        print(f"[grid] wrote {path}")

    buurten = load_buurten()
    bu_pos = cell_buurt(filled, buurten)
    miss = (bu_pos < 0) & (filled[POP].fillna(0) > 0)
    print(f"[grid] labels: {int(miss.sum()):,} populated cells outside every buurt ({filled.loc[miss, POP].sum():,.0f} pop)")
    for level in LEVELS_HEX:
        labels = hex_admin_labels(level, filled, buurten, bu_pos)
        path = BUILD / f"hexlabels_{level}.parquet"
        labels.to_parquet(path, index=False)
        a = labels.attrs
        print(
            f"[grid] {level}: {len(labels):,} labelled hexes ({a['n_pop']:,} by population, "
            f"{a['n_area']:,} by area, {a['n_null']:,} null) -> {path.name}"
        )

    h1 = float(totals["h1"]["pop"])
    diff = (h1 - national) / national
    status = "OK" if abs(diff) <= 0.001 else "FAIL"
    print(f"[grid] national check: h1 pop {h1:,.0f} vs 2025 v1 500 m total {national:,.0f} ({diff:+.4%}) {status}")


def register(subparsers) -> None:
    p = subparsers.add_parser("grid", help="CBS 100 m / 500 m grid statistics to hex levels")
    p.set_defaults(func=lambda args: build())
