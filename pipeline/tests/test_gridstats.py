import zipfile

import geopandas as gpd
import numpy as np
import pandas as pd
from pyproj import Transformer
from shapely.geometry import box

from nederhex import gridstats, hexgrid

# A point near central Amsterdam in EPSG:3035; all test cells share it so they land in one hex.
X3035, Y3035 = 3_973_000.0, 3_257_000.0


def _cells(ids, res, **cols):
    x, y = gridstats.cell_centroids(pd.Series(ids), res)
    df = pd.DataFrame({"id": ids, "x28992": x, "y28992": y, **cols})
    df["x3035"] = X3035
    df["y3035"] = Y3035
    return df


def test_cell_id_to_centroid():
    x, y = gridstats.cell_centroids(pd.Series(["E1210N4870"]), 100)
    assert (x[0], y[0]) == (121050, 487050)
    x, y = gridstats.cell_centroids(pd.Series(["E1210N4870"]), 500)
    assert (x[0], y[0]) == (121250, 487250)


def test_fill_conserves_parent_total():
    c100 = _cells(
        ["E1210N4870", "E1211N4870", "E1212N4870", "E1213N4870"],
        100,
        aantal_inwoners=[10.0, 15.0, np.nan, np.nan],
    )
    c500 = _cells(["E1210N4870"], 500, aantal_inwoners=[40.0])
    out = gridstats.fill_suppressed_counts(c100, c500, ["aantal_inwoners"])
    assert out["aantal_inwoners"].sum() == 40
    filled = out.set_index("id").loc[["E1212N4870", "E1213N4870"], "aantal_inwoners"]
    assert filled.tolist() == [7.5, 7.5]
    # published values untouched
    assert out.set_index("id").loc["E1210N4870", "aantal_inwoners"] == 10


def test_fill_never_negative():
    c100 = _cells(
        ["E1210N4870", "E1211N4870", "E1212N4870"],
        100,
        aantal_inwoners=[15.0, 10.0, np.nan],
    )
    c500 = _cells(["E1210N4870"], 500, aantal_inwoners=[20.0])
    out = gridstats.fill_suppressed_counts(c100, c500, ["aantal_inwoners"])
    assert (out["aantal_inwoners"] >= 0).all()
    assert out.set_index("id").loc["E1212N4870", "aantal_inwoners"] == 0


def test_fill_parent_without_children_gets_synthetic_point():
    c100 = _cells(["E1210N4870"], 100, aantal_inwoners=[10.0])
    c500 = _cells(["E1210N4870", "E1215N4870"], 500, aantal_inwoners=[10.0, 25.0])
    out = gridstats.fill_suppressed_counts(c100, c500, ["aantal_inwoners"])
    assert out["aantal_inwoners"].sum() == 35
    synth = out[out["x28992"] == 121750]
    assert len(synth) == 1 and synth["aantal_inwoners"].iloc[0] == 25


def test_fill_keeps_null_when_parent_null():
    c100 = _cells(["E1210N4870"], 100, aantal_inwoners=[np.nan])
    c500 = _cells(["E1210N4870"], 500, aantal_inwoners=[np.nan])
    out = gridstats.fill_suppressed_counts(c100, c500, ["aantal_inwoners"])
    assert out["aantal_inwoners"].isna().all()


def _agg_cells(**cols):
    n = len(next(iter(cols.values())))
    ids = [f"E12{10 + k:02d}N4870" for k in range(n)]
    return _cells(ids, 100, **cols)


def test_weighted_mean_not_mean_of_means():
    c = _agg_cells(gemiddelde_woz_waarde_woning=[200.0, 400.0], aantal_woningen=[1.0, 3.0])
    out = gridstats.aggregate(c, None, None, "h1")
    assert len(out) == 1
    assert out["woz"].iloc[0] == 350


def test_sentinels_excluded_from_means():
    c = _agg_cells(
        gemiddelde_woz_waarde_woning=[300.0, -99997.0],
        aantal_woningen=[5.0, 5.0],
    )
    out = gridstats.aggregate(c, None, None, "h1")
    assert out["woz"].iloc[0] == 300


def test_hh_size_is_pop_over_hh():
    c = _agg_cells(aantal_inwoners=[30.0, 20.0], aantal_part_huishoudens=[10.0, 15.0])
    out = gridstats.aggregate(c, None, None, "h1")
    assert out["pop"].iloc[0] == 50
    assert out["hh_size"].iloc[0] == 2.0


def test_income_null_when_coverage_low():
    c = _agg_cells(aantal_inwoners=[100.0])
    points = pd.DataFrame(
        {
            "x3035": [X3035],
            "y3035": [Y3035],
            "income": [40.0],
            "w_income": [12.0],
            "pop_income": [30.0],
            "p_low40": [30.0],
            "w_p_low40": [12.0],
            "pop_p_low40": [30.0],
            "p_top20": [20.0],
            "w_p_top20": [12.0],
            "pop_p_top20": [30.0],
        }
    )
    out = gridstats.aggregate(c, None, points, "h1")
    assert out["pop_income"].iloc[0] == 30
    assert np.isnan(out["income"].iloc[0])
    assert np.isnan(out["p_low40"].iloc[0])

    points["pop_income"] = 60.0
    points["pop_p_low40"] = 60.0
    out = gridstats.aggregate(c, None, points, "h1")
    assert out["income"].iloc[0] == 40
    assert out["p_low40"].iloc[0] == 30


def test_income_points_split_by_child_population():
    c100 = _cells(["E1210N4870", "E1211N4870"], 100, aantal_inwoners=[30.0, 10.0])
    c500 = _cells(
        ["E1210N4870"],
        500,
        aantal_part_huishoudens=[100.0],
        gemiddeld_inkomen_huishouden=[40.0],
        percentage_laag_inkomen_huishouden=[np.nan],
        percentage_hoog_inkomen_huishouden=[20.0],
    )
    pts = gridstats.income_points(c100, c500)
    assert sorted(pts["w_income"].tolist()) == [25.0, 75.0]
    assert pts["pop_income"].sum() == 40
    assert pts["pop_p_low40"].sum() == 0
    assert (pts["income"] == 40).all()


def test_output_columns():
    c = _agg_cells(aantal_inwoners=[10.0])
    out = gridstats.aggregate(c, None, None, "h1")
    assert list(out.columns) == gridstats.OUTPUT_COLUMNS


# ---------------------------------------------------------------- hex admin labels

_TO_RD = Transformer.from_crs("EPSG:3035", "EPSG:28992", always_xy=True)


def _hex_at(level, x=X3035, y=Y3035):
    hid = hexgrid.assign(np.array([x]), np.array([y]), level)[0]
    poly = hexgrid.polygons([hid]).geometry.iloc[0]
    return hid, poly


def _buurten(polys_3035, codes):
    gdf = gpd.GeoDataFrame(
        {
            "bu_id": codes,
            "bu_name": [f"Buurt {c}" for c in codes],
            "wk_id": [f"WK{c}" for c in codes],
            "wk_name": [f"Wijk {c}" for c in codes],
            "gm_id": [f"GM{c}" for c in codes],
            "gm_name": [f"Gemeente {c}" for c in codes],
        },
        geometry=polys_3035,
        crs="EPSG:3035",
    )
    return gdf.to_crs("EPSG:28992")


def _points(xs, ys, pop):
    xs, ys = np.asarray(xs, float), np.asarray(ys, float)
    rx, ry = _TO_RD.transform(xs, ys)
    return pd.DataFrame({"x28992": rx, "y28992": ry, "x3035": xs, "y3035": ys, "aantal_inwoners": pop})


def test_label_by_population_majority():
    hid, poly = _hex_at("h1")
    xmin, ymin, xmax, ymax = poly.bounds
    cut = xmin + 0.3 * (xmax - xmin)
    # buurt A: the western 30% strip; buurt B: the rest, clearly larger by area
    a = box(xmin - 10, ymin - 10, cut, ymax + 10)
    b = box(cut, ymin - 10, xmax + 10, ymax + 10)
    bu = _buurten([a, b], ["A", "B"])
    cx, cy = poly.centroid.x, poly.centroid.y
    xa = (xmin + cut) / 2 + 50
    cells = _points([xa, cx + 100], [cy, cy], [70.0, 30.0])
    out = gridstats.hex_admin_labels("h1", cells=cells, buurten=bu).set_index("id")
    row = out.loc[hid]
    assert row["bu_id"] == "A"
    assert (row["wk_id"], row["gm_id"], row["gm_name"]) == ("WKA", "GMA", "Gemeente A")
    assert list(out.reset_index().columns) == gridstats.LABEL_COLUMNS


def test_label_without_population_uses_largest_overlap():
    hid, poly = _hex_at("h1")
    xmin, ymin, xmax, ymax = poly.bounds
    cut = xmin + 0.3 * (xmax - xmin)
    bu = _buurten(
        [box(xmin - 10, ymin - 10, cut, ymax + 10), box(cut, ymin - 10, xmax + 10, ymax + 10)],
        ["A", "B"],
    )
    cells = _points([], [], [])
    out = gridstats.label_hexes(cells, bu, "h1").set_index("id")
    assert out.loc[hid, "bu_id"] == "B"
    assert out["bu_id"].notna().all()


def test_label_population_outside_buurten_falls_back_to_area():
    hid, poly = _hex_at("h1")
    xmin, ymin, xmax, ymax = poly.bounds
    # only buurt covers the eastern half; the populated cell sits west of it
    bu = _buurten([box((xmin + xmax) / 2, ymin - 10, xmax + 10, ymax + 10)], ["B"])
    cells = _points([xmin + 100], [(ymin + ymax) / 2], [50.0])
    out = gridstats.label_hexes(cells, bu, "h1").set_index("id")
    assert out.loc[hid, "bu_id"] == "B"


def test_fetch_downloads_and_extracts(tmp_path, monkeypatch):
    monkeypatch.setattr(gridstats, "RAW", tmp_path)
    calls = []

    def fake_download(url, dest, source_id):
        calls.append((url, dest.name, source_id))
        gpkg = dest.name.split("-", 1)[1].replace(".zip", ".gpkg")
        with zipfile.ZipFile(dest, "w") as z:
            z.writestr(gpkg, b"gpkg bytes")
        return dest

    monkeypatch.setattr(gridstats.download, "download", fake_download)
    gridstats.fetch()
    names = sorted(c[1] for c in calls)
    assert names == sorted(
        [
            "2026-cbs_vk100_2025_v1.zip",
            "2026-cbs_vk500_2025_v1.zip",
            "2026-cbs_vk100_2024_v2.zip",
            "2026-cbs_vk500_2023_vol.zip",
        ]
    )
    assert all(c[0].startswith("https://") and c[0].endswith(c[1]) for c in calls)
    assert len({c[2] for c in calls}) == 4
    for year, res in [(2025, 100), (2025, 500), (2024, 100), (2023, 500)]:
        assert (tmp_path / gridstats.FILES[(year, res)][0]).read_bytes() == b"gpkg bytes"
