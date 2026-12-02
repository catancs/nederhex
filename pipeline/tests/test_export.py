import geopandas as gpd
import numpy as np
import pandas as pd
import pytest
from shapely.geometry import box

from nederhex import export


def test_stats_percentiles():
    df = pd.DataFrame({"density": np.arange(101, dtype=float), "sparse": [False] * 101})
    # A sparse hex with an extreme value must not move the stretch or the histogram.
    df.loc[len(df)] = {"density": 1e6, "sparse": True}
    s = export.layer_stats(df, "density", "h1", nl=50.0)
    assert s["p2"] == pytest.approx(2.0)
    assert s["p98"] == pytest.approx(98.0)
    assert s["nl"] == 50.0
    assert len(s["bins"]) == export.N_BINS + 1
    assert len(s["counts"]) == export.N_BINS
    assert s["bins"][0] == pytest.approx(2.0) and s["bins"][-1] == pytest.approx(98.0)
    # Values outside p2..p98 are clamped into the end bins; sparse hex excluded.
    assert sum(s["counts"]) == 101
    assert s["counts"][0] >= 3 and s["counts"][-1] >= 3
    assert s["sparse_count"] == 1
    assert "top" not in s


def test_stats_keep_sparse_hexes_for_non_cbs_layers():
    # Land use is measured in sparse hexes too, so they stay in the stats.
    df = pd.DataFrame({"lu_nature": np.arange(101, dtype=float), "sparse": [False] * 101})
    df.loc[len(df)] = {"lu_nature": 95.0, "sparse": True}
    s = export.layer_stats(df, "lu_nature", "h1", nl=16.0, source="cbs_bbg")
    assert sum(s["counts"]) == 102
    assert s["sparse_count"] == 1
    # The same frame as a CBS grid layer drops the sparse hex.
    s_cbs = export.layer_stats(df, "lu_nature", "h1", nl=16.0, source="cbs")
    assert sum(s_cbs["counts"]) == 101


def test_build_stats_uses_layer_source_for_sparse():
    h1 = pd.DataFrame({
        "pop": [10.0, 20.0, 30.0, np.nan],
        "elev_med": [1.0, 2.0, 3.0, 4.0],
        "sparse": [False, False, False, True],
        "land_km2": [1.0] * 4,
        "elev_valid": [1.0] * 4,
    })
    layers = [
        {"id": "pop", "field": "pop", "levels": ["h1"], "source": "cbs"},
        {"id": "elev_med", "field": "elev_med", "levels": ["h1"], "source": "ahn"},
    ]
    out = export.build_stats({"h1": h1}, layers)
    assert sum(out["pop"]["h1"]["counts"]) == 3
    assert sum(out["elev_med"]["h1"]["counts"]) == 4


def test_extremes_omit_bottom_when_minimum_is_tied():
    gm = pd.DataFrame({
        "id": [f"GM000{i}" for i in range(1, 7)],
        "name": list("ABCDEF"),
        "pop": [20000.0] * 6,
        "p_below_nap": [0.0, 0.0, 0.0, 0.0, 40.0, 90.0],
    })
    top, bottom = export.extremes(gm, "p_below_nap")
    assert [t["id"] for t in top] == ["GM0006", "GM0005", "GM0001"]
    assert bottom == []
    # Exactly n at the minimum is not arbitrary: keep the list.
    gm.loc[0, "p_below_nap"] = 5.0
    _, bottom = export.extremes(gm, "p_below_nap")
    assert [b["id"] for b in bottom] == ["GM0002", "GM0003", "GM0004"]


def test_stats_extremes_pop_threshold():
    gm = pd.DataFrame({
        "id": ["GM0001", "GM0002", "GM0003", "GM0004", "GM0005"],
        "name": ["Klein", "B", "C", "D", "E"],
        "pop": [9000.0, 20000.0, 30000.0, 40000.0, 50000.0],
        "income": [99.0, 40.0, 35.0, 30.0, np.nan],
    })
    s = export.layer_stats(gm, "income", "gm", nl=33.0)
    top_ids = [t["id"] for t in s["top"]]
    bottom_ids = [t["id"] for t in s["bottom"]]
    assert "GM0001" not in top_ids + bottom_ids
    assert "GM0005" not in top_ids + bottom_ids  # null value
    assert top_ids == ["GM0002", "GM0003", "GM0004"]
    assert bottom_ids == ["GM0004", "GM0003", "GM0002"]
    assert s["top"][0] == {"id": "GM0002", "name": "B", "value": 40.0}
    assert "sparse_count" not in s


def _admin(level, ids, names, boxes, gm_names):
    return gpd.GeoDataFrame(
        {"id": ids, "level": level, "name": names, "gm_name": gm_names},
        geometry=[box(*b) for b in boxes], crs="EPSG:4326",
    )


def test_search_entries_have_bbox():
    admin = {
        "gm": _admin("gm", ["GM0518"], ["'s-Gravenhage"], [(4.2, 52.0, 4.4, 52.1)], ["'s-Gravenhage"]),
        "wk": _admin("wk", ["WK051801"], ["Centrum"], [(4.30, 52.07, 4.32, 52.08)], ["'s-Gravenhage"]),
        "bu": _admin("bu", ["BU05180101"], ["Kortenbos"], [(4.301, 52.071, 4.305, 52.074)], ["'s-Gravenhage"]),
    }
    entries = export.build_search(admin, {"'s-Gravenhage": ["Den Haag", "The Hague"]})
    assert {e["level"] for e in entries} == {"gm", "wk", "bu"}
    for e in entries:
        assert set(e) == {"id", "level", "name", "alt", "bbox", "gm_name"}
        w, s, ea, n = e["bbox"]
        assert w < ea and s < n
    gm = next(e for e in entries if e["level"] == "gm")
    assert gm["bbox"] == [4.2, 52.0, 4.4, 52.1]
    assert gm["alt"] == ["Den Haag", "The Hague"]
    assert gm["gm_name"] is None
    bu = next(e for e in entries if e["level"] == "bu")
    assert bu["gm_name"] == "'s-Gravenhage" and bu["alt"] == []


def test_search_unknown_alias_fails():
    admin = {"gm": _admin("gm", ["GM0001"], ["A"], [(4, 52, 5, 53)], ["A"])}
    with pytest.raises(ValueError, match="Nowhere"):
        export.build_search(admin, {"Nowhere": ["X"]})


def test_manifest_check_requires_every_source():
    from nederhex import export

    full = [{"source_id": s} for s in export.required_sources(2025)]
    export.check_sources(full, 2025)
    assert "cbs_86134NED" not in export.required_sources(2025)
    assert "cbs_86134NED" in export.required_sources(2024)
    assert "cbs_86270NED" not in export.required_sources(2024)
    for drop in ("cbs_vk100_2025_v1", "cbs_vk500_2023_vol", "cbs_86270NED", "cbs_85618NED", "ahn4_dtm5"):
        with pytest.raises(ValueError, match=drop):
            export.check_sources([e for e in full if e["source_id"] != drop], 2025)
