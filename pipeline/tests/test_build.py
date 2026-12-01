import geopandas as gpd
import numpy as np
import pandas as pd
import pytest
from shapely.geometry import box

from nederhex import build

SENT = -99997.0


def _hex_inputs(ids, grid=None, lu=None, elev=None, lbm=None, labels=None):
    """Synthetic hex-level inputs; per-frame overrides as dicts of columns."""
    n = len(ids)
    g = {
        "id": ids, "pop": [500.0] * n, "n_0_15": [50.0] * n, "n_65plus": [100.0] * n,
        "hh": [200.0] * n, "n_single": [80.0] * n, "hh_size": [2.5] * n, "homes": [210.0] * n,
        "n_pre1945": [21.0] * n, "woz": [300.0] * n, "d_train": [3.0] * n, "income": [30.0] * n,
        "p_low40": [40.0] * n, "p_top20": [20.0] * n, "pop_income": [480.0] * n,
    }
    l = {
        "id": ids, "lu_built": [50.0] * n, "lu_traffic": [5.0] * n, "lu_agri": [30.0] * n,
        "lu_nature": [15.0] * n, "lu_water": [0.0] * n, "lu_other": [0.0] * n, "land_share": [1.0] * n,
    }
    e = {"id": ids, "elev_med": [1.0] * n, "elev_p10": [0.5] * n, "p_below_nap": [10.0] * n,
         "elev_valid": [0.9] * n}
    b = {"id": ids, "lbm": [4.0] * n}
    lab = {"id": ids, "gm_id": ["GM0001"] * n, "gm_name": ["A"] * n, "wk_id": ["WK000100"] * n,
           "wk_name": ["W"] * n, "bu_id": ["BU00010000"] * n, "bu_name": ["B"] * n}
    for base, over in ((g, grid), (l, lu), (e, elev), (b, lbm), (lab, labels)):
        base.update(over or {})
    return {
        "grid": pd.DataFrame(g), "lu": pd.DataFrame(l), "elev": pd.DataFrame(e),
        "lbm": pd.DataFrame(b), "labels": pd.DataFrame(lab),
    }


def _admin_inputs(ids, admin=None):
    n = len(ids)
    a = {
        "id": ids, "level": ["bu"] * n, "name": ["N"] * n, "gm_id": ["GM0001"] * n,
        "gm_name": ["A"] * n, "wk_id": ["WK000100"] * n, "wk_name": ["W"] * n, "bu_id": ids,
        "bu_name": ["N"] * n, "land_km2": [2.0] * n, "pop": [1000.0] * n, "p_0_15": [10.0] * n,
        "p_65plus": [20.0] * n, "hh": [400.0] * n, "hh_size": [2.5] * n, "p_single": [30.0] * n,
        "homes": [410.0] * n, "woz": [300.0] * n, "p_pre1945": [5.0] * n, "d_train": [2.0] * n,
        "p_solar": [25.0] * n, "p_nogas": [10.0] * n, "income": [30.0] * n, "p_low40": [40.0] * n,
        "p_top20": [20.0] * n, "n_0_15": [100.0] * n, "n_65plus": [200.0] * n,
        "n_single": [120.0] * n, "n_pre1945": [20.0] * n, "homes_grid": [400.0] * n,
    }
    a.update(admin or {})
    geom = [box(100000 + i * 1000, 450000, 101000 + i * 1000, 451000) for i in range(n)]
    return {
        "admin": gpd.GeoDataFrame(pd.DataFrame(a), geometry=geom, crs="EPSG:28992"),
        "lu": pd.DataFrame({"id": ids, "lu_built": [50.0] * n, "lu_traffic": [5.0] * n,
                            "lu_agri": [30.0] * n, "lu_nature": [15.0] * n, "lu_water": [3.0] * n,
                            "lu_other": [0.0] * n, "land_share": [0.97] * n}),
        "elev": pd.DataFrame({"id": ids, "elev_med": [1.0] * n, "elev_p10": [0.5] * n,
                              "p_below_nap": [10.0] * n, "elev_valid": [0.9] * n}),
        "lbm": pd.DataFrame({"id": ids, "lbm": [4.0] * n}),
    }


def _sentinelise(inputs, keep=()):
    out = {}
    for k, df in inputs.items():
        df = df.copy()
        for c in df.columns:
            if c in ("id", "geometry") or c in keep:
                continue
            if pd.api.types.is_numeric_dtype(df[c]):
                df[c] = SENT
        out[k] = df
    return out


def _numeric_values(df):
    num = df.drop(columns="geometry").select_dtypes(include="number")
    return num.to_numpy(dtype="float64")


def test_sentinels_never_reach_output():
    # Admin level: no universe filter, so every row survives with every column a sentinel.
    adm = build.combine("bu", _sentinelise(_admin_inputs(["BU00010000", "BU00010001"])))
    assert len(adm) == 2
    assert not (_numeric_values(adm) <= -99990).any()
    # Hex level: keep land_share valid so rows survive the water filter.
    ids = ["h1_10_10", "h1_10_11"]
    hx = build.combine("h1", _sentinelise(_hex_inputs(ids), keep=("land_share",)))
    assert len(hx) == 2
    assert not (_numeric_values(hx) <= -99990).any()


def test_no_data_rules():
    ids = ["h1_10_10", "h1_10_11", "h1_10_12"]
    inp = _hex_inputs(
        ids,
        grid={"pop": [5.0, 500.0, 500.0], "n_65plus": [5.0, 100.0, 100.0],
              "homes": [210.0, 10.0, 210.0]},
        elev={"elev_valid": [0.9, 0.9, 0.1]},
    )
    out = build.combine("h1", inp).set_index("id")
    assert np.isnan(out.loc["h1_10_10", "p_65plus"])
    assert np.isnan(out.loc["h1_10_10", "p_0_15"])
    assert out.loc["h1_10_11", "p_65plus"] == pytest.approx(20.0)
    assert np.isnan(out.loc["h1_10_11", "p_pre1945"])
    assert out.loc["h1_10_10", "p_pre1945"] == pytest.approx(10.0)
    assert np.isnan(out.loc["h1_10_12", "elev_med"])
    assert np.isnan(out.loc["h1_10_12", "p_below_nap"])
    assert out.loc["h1_10_11", "elev_med"] == pytest.approx(1.0)


def test_no_data_rules_admin_housing():
    out = build.combine("bu", _admin_inputs(["BU1", "BU2"], admin={"homes": [10.0, 410.0]}))
    out = out.set_index("id")
    for c in ("p_pre1945", "p_solar", "p_nogas"):
        assert np.isnan(out.loc["BU1", c])
        assert not np.isnan(out.loc["BU2", c])


def test_density_uses_land():
    inp = _hex_inputs(["h1_10_10"], grid={"pop": [100.0]}, lu={"land_share": [0.25]})
    out = build.combine("h1", inp)
    assert out["land_km2"].iloc[0] == pytest.approx(0.25)
    assert out["density"].iloc[0] == pytest.approx(400.0)


def test_density_never_infinite():
    # Populated but zero land: density must be null, not inf.
    inp = _hex_inputs(["h1_10_10"], grid={"pop": [100.0]}, lu={"land_share": [0.0]})
    out = build.combine("h1", inp)
    assert len(out) == 1
    assert np.isnan(out["density"].iloc[0])


def test_drop_water_hexes():
    ids = ["h1_10_10", "h1_10_11", "h1_10_12"]
    inp = _hex_inputs(ids, grid={"pop": [0.0, 10.0, 0.0]}, lu={"land_share": [0.01, 0.01, 0.5]})
    out = build.combine("h1", inp)
    assert set(out["id"]) == {"h1_10_11", "h1_10_12"}


def test_unpopulated_land_hex_kept_and_coastal_label_null():
    # Forest hex absent from the grid table; coastal hex absent from the labels table.
    inp = _hex_inputs(["h1_10_10"])
    inp["lu"] = pd.concat([inp["lu"], inp["lu"].assign(id="h1_10_11")], ignore_index=True)
    inp["grid"] = pd.concat([inp["grid"], inp["grid"].assign(id="h1_10_12", pop=5.0)],
                            ignore_index=True)
    out = build.combine("h1", inp).set_index("id")
    assert set(out.index) == {"h1_10_10", "h1_10_11", "h1_10_12"}
    assert np.isnan(out.loc["h1_10_11", "pop"])
    assert out.loc["h1_10_11", "land_km2"] == pytest.approx(1.0)
    assert out.loc["h1_10_11", "gm_id"] is None or pd.isna(out.loc["h1_10_11", "gm_id"])


def test_admin_keeps_published_values_and_fills_gaps():
    inp = _admin_inputs(["BU1", "BU2"], admin={"p_65plus": [33.0, np.nan],
                                               "n_65plus": [200.0, 250.0]})
    out = build.combine("bu", inp).set_index("id")
    assert out.loc["BU1", "p_65plus"] == pytest.approx(33.0)
    assert out.loc["BU2", "p_65plus"] == pytest.approx(25.0)
    assert out.loc["BU1", "density"] == pytest.approx(500.0)


@pytest.mark.parametrize("level", ["h81", "h9", "h1", "gm", "wk", "bu"])
def test_levels_match_contract(level):
    if level.startswith("h"):
        inp = _hex_inputs([f"{level}_10_10"])
    else:
        inp = _admin_inputs([{"gm": "GM0001", "wk": "WK000100", "bu": "BU00010000"}[level]])
        inp["admin"]["level"] = level
    out = build.combine(level, inp)
    common = {"id", "level", "name", "gm_id", "gm_name", "wk_id", "wk_name", "bu_id", "bu_name",
              "land_km2", "homes", "elev_valid"}
    expected = set(build.contract_fields(level)) | common | {"geometry"}
    if level.startswith("h"):
        expected |= {"sparse"}
    assert set(out.columns) == expected
    assert out.crs.to_epsg() == 4326
    assert (out["level"] == level).all()
    if level.startswith("h"):
        assert out["name"].isna().all()
        assert "p_solar" not in out.columns


def test_checks_fail_nonzero_when_levels_missing(tmp_path, monkeypatch):
    from nederhex import checks, config

    monkeypatch.setattr(config, "BUILD", tmp_path)
    assert checks.run() != 0


def test_grid_row_with_null_pop_stays_null():
    # Grid row present but pop suppressed (500 m parent suppressed): never filled with 0.
    inp = _hex_inputs(["h1_10_10"], grid={"pop": [np.nan], "hh": [np.nan], "homes": [np.nan]})
    out = build.combine("h1", inp)
    assert len(out) == 1
    for c in ("pop", "hh", "homes", "density", "p_65plus", "p_pre1945"):
        assert np.isnan(out[c].iloc[0]), c


def test_sparse_flag_covers_both_null_pop_buckets():
    # h1_10_10 populated; h1_10_11 grid row with null pop; h1_10_12 land hex with no grid row.
    inp = _hex_inputs(["h1_10_10", "h1_10_11"], grid={"pop": [500.0, np.nan]})
    inp["lu"] = pd.concat([inp["lu"], inp["lu"].iloc[[0]].assign(id="h1_10_12")], ignore_index=True)
    out = build.combine("h1", inp).set_index("id")
    assert out["sparse"].dtype == bool
    assert not out.loc["h1_10_10", "sparse"]
    assert out.loc["h1_10_11", "sparse"]
    assert out.loc["h1_10_12", "sparse"]
    # Never fill 0: counts stay null where sparse.
    assert out.loc[["h1_10_11", "h1_10_12"], "pop"].isna().all()
    assert out.loc[["h1_10_11", "h1_10_12"], "density"].isna().all()


def test_sparse_only_on_hex_levels():
    out = build.combine("bu", _admin_inputs(["BU00010000"]))
    assert "sparse" not in out.columns
