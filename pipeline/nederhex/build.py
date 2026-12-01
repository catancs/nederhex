"""Join every per-level input, derive shares and density, apply no-data rules.

Writes data/build/level_{L}.parquet (GeoParquet, EPSG:4326) for all six levels,
with exactly the layer-contract fields for that level plus the common columns.
"""

import json
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd

from . import config, hexgrid
from .sentinels import clean_cbs

COMMON = (
    "id", "level", "name", "gm_id", "gm_name", "wk_id", "wk_name", "bu_id", "bu_name",
    "land_km2", "homes", "elev_valid",
)
# Hex-only extra column. `sparse` is True where pop is null: every 100 m cell in the hex is
# either absent from the 2025 grid (fewer than 5 residents and dwellings) or a suppressed row
# whose 500 m parent pop is also suppressed (fewer than 5 residents), so gap filling had
# nothing to place there. The site renders it as "very few residents" instead of no-data.
# Counts stay null (never fill 0).
HEX_EXTRA = ("sparse",)
LABEL_COLS = ("gm_id", "gm_name", "wk_id", "wk_name", "bu_id", "bu_name")

# A hex belongs to the map if it is at least this much land, or anyone lives there.
MIN_LAND_SHARE = 0.05

# No-data rules (Global Constraints). Thresholds compare with ~(x >= thr) so a null
# denominator also nulls the share.
PERSON_SHARES = ("p_0_15", "p_65plus", "p_single")
MIN_POP = 100
HOUSING_SHARES = ("p_pre1945", "p_solar", "p_nogas")
MIN_HOMES = 20
ELEV_FIELDS = ("elev_med", "elev_p10", "p_below_nap")
MIN_ELEV_VALID = 0.2

# share field -> (numerator, denominator); 100 * num / den.
DERIVED_SHARES = {
    "p_0_15": ("n_0_15", "pop"),
    "p_65plus": ("n_65plus", "pop"),
    "p_single": ("n_single", "hh"),
    "p_pre1945": ("n_pre1945", "homes"),
}


def _layers() -> list[dict]:
    return json.loads(config.LAYERS_JSON.read_text(encoding="utf-8"))["layers"]


def contract_fields(level: str) -> list[str]:
    """Layer-contract fields that list this level, in layers.json order."""
    return [l["field"] for l in _layers() if level in l["levels"]]


def _ratio(num: pd.Series, den: pd.Series, scale: float = 1.0) -> pd.Series:
    num = pd.to_numeric(num, errors="coerce").astype("float64")
    den = pd.to_numeric(den, errors="coerce").astype("float64")
    out = scale * num / den.where(den > 0)
    return out.replace([np.inf, -np.inf], np.nan)


def apply_no_data(df: pd.DataFrame) -> pd.DataFrame:
    """Null shares that rest on too few people, homes or valid elevation cells.

    Also nulls any CBS sentinel and any infinity that might still be present.
    """
    out = clean_cbs(df)
    num_cols = [c for c in out.columns if c != "geometry" and pd.api.types.is_float_dtype(out[c])]
    for c in num_cols:
        out[c] = out[c].replace([np.inf, -np.inf], np.nan)

    def _null(cols, cond):
        for c in cols:
            if c in out.columns:
                out[c] = out[c].astype("float64").mask(cond, np.nan)

    if "pop" in out.columns:
        _null(PERSON_SHARES, ~(out["pop"] >= MIN_POP))
    if "homes" in out.columns:
        _null(HOUSING_SHARES, ~(out["homes"] >= MIN_HOMES))
    if "homes_grid" in out.columns:
        # Admin p_pre1945 is computed over grid homes; gate it on that base too.
        _null(("p_pre1945",), ~(out["homes_grid"] >= MIN_HOMES))
    if "elev_valid" in out.columns:
        _null(ELEV_FIELDS, ~(out["elev_valid"] >= MIN_ELEV_VALID))
    return out


def _by_id(df: pd.DataFrame | None, drop=()) -> pd.DataFrame:
    if df is None:
        return pd.DataFrame()
    df = clean_cbs(df)
    df = df.drop(columns=[c for c in drop if c in df.columns])
    return df.drop_duplicates("id").set_index("id")


def _derive(df: pd.DataFrame) -> pd.DataFrame:
    """Fill-only derivation: published values win, derived values fill gaps."""
    df["density"] = _ratio(df["pop"], df["land_km2"])
    for field, (num, den) in DERIVED_SHARES.items():
        if num not in df.columns or den not in df.columns:
            continue
        den_s = df["homes_grid"] if field == "p_pre1945" and "homes_grid" in df.columns else df[den]
        derived = _ratio(df[num], den_s, 100.0)
        if field in df.columns:
            df[field] = pd.to_numeric(df[field], errors="coerce").astype("float64").fillna(derived)
        else:
            df[field] = derived
    return df


def _finish(df: pd.DataFrame, level: str, geometry, crs) -> gpd.GeoDataFrame:
    df = apply_no_data(df)
    df["level"] = level
    cols = list(COMMON) + [f for f in contract_fields(level) if f not in COMMON]
    if level in config.LEVELS_HEX:
        df["sparse"] = df["pop"].isna().astype(bool)
        cols += list(HEX_EXTRA)
    for c in cols:
        if c not in df.columns:
            df[c] = None if c in ("name",) + LABEL_COLS else np.nan
    gdf = gpd.GeoDataFrame(df[cols].reset_index(drop=True), geometry=list(geometry), crs=crs)
    return gdf.to_crs(config.CRS_TILES)


def _combine_hex(level: str, inputs: dict) -> gpd.GeoDataFrame:
    grid = _by_id(inputs.get("grid"))
    lu = _by_id(inputs.get("lu"))
    elev = _by_id(inputs.get("elev"))
    lbm = _by_id(inputs.get("lbm"))
    labels = _by_id(inputs.get("labels"))

    land = lu.index[lu["land_share"] >= MIN_LAND_SHARE] if "land_share" in lu else pd.Index([])
    populated = grid.index[grid["pop"] > 0] if "pop" in grid else pd.Index([])
    ids = land.union(populated)

    df = pd.DataFrame(index=ids)
    df.index.name = "id"
    df = df.join(grid).join(lu).join(elev).join(lbm).join(labels)
    df["name"] = None
    df["land_km2"] = config.LEVELS_HEX[level] * df["land_share"]
    df = _derive(df).reset_index()
    poly = hexgrid.polygons(df["id"])
    return _finish(df, level, poly.geometry.values, poly.crs)


def _combine_admin(level: str, inputs: dict) -> gpd.GeoDataFrame:
    admin = inputs["admin"]
    crs = admin.crs
    geom = admin.geometry.values
    df = clean_cbs(pd.DataFrame(admin.drop(columns="geometry")))
    lu = _by_id(inputs.get("lu"), drop=("land_share",))
    elev = _by_id(inputs.get("elev"))
    lbm = _by_id(inputs.get("lbm"))
    df = df.join(lu, on="id").join(elev, on="id").join(lbm, on="id")
    df = _derive(df)
    return _finish(df, level, geom, crs)


def combine(level: str, inputs: dict) -> gpd.GeoDataFrame:
    """Pure join + derive + no-data for one level from already-loaded frames.

    Hex inputs: grid, lu, elev, lbm, labels. Admin inputs: admin (GeoDataFrame), lu, elev, lbm.
    """
    if level in config.LEVELS_HEX:
        return _combine_hex(level, inputs)
    if level in config.LEVELS_ADMIN:
        return _combine_admin(level, inputs)
    raise ValueError(f"unknown level {level!r}")


def load_inputs(level: str, build_dir: Path | None = None) -> dict:
    d = Path(build_dir or config.BUILD)
    rd = lambda name: pd.read_parquet(d / f"{name}_{level}.parquet")  # noqa: E731
    inputs = {"lu": rd("lu"), "elev": rd("elev"), "lbm": rd("lbm")}
    if level in config.LEVELS_HEX:
        inputs["grid"] = rd("grid")
        inputs["labels"] = rd("hexlabels")
    else:
        inputs["admin"] = gpd.read_parquet(d / f"admin_{level}.parquet")
    return inputs


def assemble(level: str, build_dir: Path | None = None) -> gpd.GeoDataFrame:
    return combine(level, load_inputs(level, build_dir))


def run(args=None) -> int:
    for level in config.LEVELS:
        gdf = assemble(level)
        out = config.BUILD / f"level_{level}.parquet"
        gdf.to_parquet(out)
        print(f"[build] {level}: {len(gdf)} rows, {len(gdf.columns)} columns -> {out.name}")
    return 0


def register(subparsers) -> None:
    p = subparsers.add_parser("build", help="join, derive and apply no-data rules -> level tables")
    p.set_defaults(func=run)
