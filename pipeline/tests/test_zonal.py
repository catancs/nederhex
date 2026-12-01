import pickle

import geopandas as gpd
import numpy as np
import pytest
from pyproj import Transformer
from rasterio.transform import from_origin
from shapely.geometry import box

from nederhex import hexgrid, zonal

BINS = np.linspace(-10.0, 330.0, 3401)  # 0.1 m


def _norm(df):
    return df.sort_values("id").reset_index(drop=True)


def test_hist_median_exact_on_bins():
    acc = zonal.HistAccumulator(BINS)
    acc.add(np.array(["a"] * 4, dtype=object), np.array([-2.05, -1.95, 0.05, 3.05]))
    row = acc.result().set_index("id").loc["a"]
    med = zonal.quantile_from_hist(row["hist"], BINS, 0.5)
    assert abs(med - (-0.95)) <= 0.1 + 1e-9


def test_quantile_and_share_below():
    acc = zonal.HistAccumulator(BINS)
    vals = np.array([-3.05] * 6 + [1.05] * 3 + [10.05])
    acc.add(np.array(["z"] * 10, dtype=object), vals)
    h = acc.result().set_index("id").loc["z", "hist"]
    assert abs(zonal.quantile_from_hist(h, BINS, 0.5) - (-3.05)) < 0.1
    assert abs(zonal.quantile_from_hist(h, BINS, 1.0) - 10.05) < 0.1
    assert zonal.share_below(h, BINS, 0.0) == pytest.approx(0.6)
    empty = np.zeros(len(BINS) - 1, dtype=np.int64)
    assert np.isnan(zonal.quantile_from_hist(empty, BINS, 0.5))
    assert np.isnan(zonal.share_below(empty, BINS, 0.0))


def test_zero_on_edge_not_below():
    bins = np.linspace(-12.0, 330.0, 3421)
    acc = zonal.HistAccumulator(bins)
    acc.add(np.array(["a", "a"], dtype=object), np.array([0.0, -0.01]))
    h = acc.result().loc[0, "hist"]
    assert zonal.share_below(h, bins, 0.0) == pytest.approx(0.5)


def test_accumulator_merge_equals_single():
    rng = np.random.default_rng(0)
    ids = rng.choice(np.array(["a", "b", "c", "d"], dtype=object), 5000)
    vals = rng.normal(0, 5, 5000)
    vals[rng.random(5000) < 0.1] = np.nan
    vals[:3] = [-50.0, 500.0, 329.99]  # out of range values clip into end bins
    single = zonal.HistAccumulator(BINS)
    single.add(ids, vals)
    a, b = zonal.HistAccumulator(BINS), zonal.HistAccumulator(BINS)
    a.add(ids[:1700], vals[:1700])
    b.add(ids[1700:], vals[1700:])
    a = pickle.loads(pickle.dumps(a))
    a.merge(b)
    r1, r2 = _norm(single.result()), _norm(a.result())
    assert list(r1["id"]) == list(r2["id"]) == ["a", "b", "c", "d"]
    assert (r1["n_valid"] == r2["n_valid"]).all()
    assert (r1["n_total"] == r2["n_total"]).all()
    for h1, h2 in zip(r1["hist"], r2["hist"]):
        assert np.array_equal(h1, h2)
        assert len(h1) == len(BINS) - 1
    assert r1["n_total"].sum() == 5000
    assert sum(h.sum() for h in r1["hist"]) == r1["n_valid"].sum()


def test_merge_rejects_different_bins():
    with pytest.raises(ValueError):
        zonal.HistAccumulator(BINS).merge(zonal.HistAccumulator(BINS[:-1]))


def test_nan_counted_invalid():
    acc = zonal.HistAccumulator(BINS)
    acc.add(np.array(["a"] * 4, dtype=object), np.array([np.nan, np.nan, np.nan, 1.0]))
    row = acc.result().set_index("id").loc["a"]
    assert row["n_valid"] == 1
    assert row["n_total"] == 4
    assert row["hist"].sum() == 1


def test_empty_zone_id_skipped():
    acc = zonal.HistAccumulator(BINS)
    acc.add(np.array(["", "a"], dtype=object), np.array([1.0, 2.0]))
    assert list(acc.result()["id"]) == ["a"]


def _two_buurten():
    # 10x10 window of 10 m pixels, origin (100000, 400100). Buurt A covers the
    # left 4 columns, buurt B the columns 5..7; columns 8..9 are outside.
    gdf = gpd.GeoDataFrame(
        {
            "bu_id": ["BU01", "BU02"],
            "wk_id": ["WK01", "WK02"],
            "gm_id": ["GM01", "GM02"],
        },
        geometry=[box(100000, 400000, 100040, 400100), box(100040, 400000, 100070, 400100)],
        crs="EPSG:28992",
    )
    return gdf, from_origin(100000, 400100, 10, 10), (10, 10)


def test_zones_for_window_admin():
    gdf, transform, shape = _two_buurten()
    zi = zonal.ZoneIndex(gdf)
    z = zi.zones_for_window(transform, shape, "EPSG:28992")
    assert set(z) == {"h81", "h9", "h1", "gm", "wk", "bu"}
    for arr in z.values():
        assert arr.shape == shape
    assert (z["bu"][:, :4] == "BU01").all()
    assert (z["bu"][:, 4:7] == "BU02").all()
    assert (z["bu"][:, 7:] == "").all()
    assert (z["wk"][:, :4] == "WK01").all() and (z["wk"][:, 4:7] == "WK02").all()
    assert (z["gm"][:, :4] == "GM01").all() and (z["gm"][:, 4:7] == "GM02").all()
    assert (z["wk"][:, 7:] == "").all() and (z["gm"][:, 7:] == "").all()


def test_zones_for_window_hex_matches_assign():
    gdf, _, _ = _two_buurten()
    # 1 km pixels over 30 km so several h1 hexes occur
    transform = from_origin(90000, 420000, 1000, 1000)
    shape = (30, 30)
    z = zonal.ZoneIndex(gdf).zones_for_window(transform, shape, "EPSG:28992")
    cols, rows = np.meshgrid(np.arange(30), np.arange(30))
    x = 90000 + (cols + 0.5) * 1000
    y = 420000 - (rows + 0.5) * 1000
    t = Transformer.from_crs(28992, 3035, always_xy=True)
    xs, ys = t.transform(x.ravel(), y.ravel())
    for level in ("h81", "h9", "h1"):
        expected = hexgrid.assign(xs, ys, level).reshape(shape)
        assert (z[level] == expected).all(), level
    assert len(np.unique(z["h1"])) > 100


def test_zone_index_none_and_pickle():
    transform, shape = from_origin(100000, 400100, 10, 10), (10, 10)
    zi = pickle.loads(pickle.dumps(zonal.ZoneIndex(None)))
    z = zi.zones_for_window(transform, shape, "EPSG:28992")
    for level in ("gm", "wk", "bu"):
        assert (z[level] == "").all()
    assert (z["h1"] != "").all()
    gdf, transform, shape = _two_buurten()
    zi2 = pickle.loads(pickle.dumps(zonal.ZoneIndex(gdf)))
    assert (zi2.zones_for_window(transform, shape, "EPSG:28992")["bu"][:, 0] == "BU01").all()


def test_category_shares():
    acc = zonal.CategoryAccumulator(3)
    acc.add(np.array(["a"] * 4, dtype=object), np.array([1, 1, 2, 0]))
    row = acc.result().set_index("id").loc["a"]
    assert {k: row[f"c{k}"] for k in range(3)} == {1: 2, 2: 1, 0: 1}
    assert row["n_valid"] == 4 and row["n_total"] == 4


def test_category_invalid_and_merge():
    ids = np.array(["a", "a", "b", "b", ""], dtype=object)
    cats = np.array([0, 255, 1, -1, 1])
    single = zonal.CategoryAccumulator(2)
    single.add(ids, cats)
    a, b = zonal.CategoryAccumulator(2), zonal.CategoryAccumulator(2)
    a.add(ids[:3], cats[:3])
    b.add(ids[3:], cats[3:])
    a = pickle.loads(pickle.dumps(a))
    a.merge(b)
    r1, r2 = _norm(single.result()), _norm(a.result())
    assert r1.equals(r2)
    assert list(r1["id"]) == ["a", "b"]
    assert list(r1["n_valid"]) == [1, 1] and list(r1["n_total"]) == [2, 2]
    assert list(r1["c0"]) == [1, 0] and list(r1["c1"]) == [0, 1]
