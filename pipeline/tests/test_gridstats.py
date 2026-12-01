import numpy as np
import pandas as pd

from nederhex import gridstats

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
