import json
import shutil
import subprocess
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import pytest
from shapely.geometry import box

from nederhex import config, export, hexgrid, packing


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


# ---------------------------------------------------------------- export v2

HAVE_TIPPECANOE = shutil.which("tippecanoe") is not None and shutil.which("tile-join") is not None
LAYERS = [
    {"id": "pop", "field": "pop", "levels": ["h81", "gm", "wk", "bu"], "source": "cbs"},
    {"id": "density", "field": "density", "levels": ["h81", "gm", "wk", "bu"], "source": "cbs"},
    {"id": "lbm", "field": "lbm", "levels": ["h81", "gm", "wk", "bu"], "source": "lbm"},
]


def _tiny_levels(density_shift: float = 0.0) -> dict:
    """Two gemeenten near Utrecht with one wijk and two buurten each, plus h81 hexes."""
    gm = gpd.GeoDataFrame({
        "id": ["GM0344", "GM0307"], "name": ["Utrecht", "Amersfoort"],
        "gm_id": ["GM0344", "GM0307"], "gm_name": ["Utrecht", "Amersfoort"],
        "wk_id": [None, None], "bu_id": [None, None],
        "pop": [374_000.0, 160_000.0], "density": [3800.0 + density_shift, 2500.0],
        "lbm": [4.1, np.nan], "homes": [170_000.0, 70_000.0],
    }, geometry=[box(5.0, 52.0, 5.2, 52.2), box(5.2, 52.0, 5.4, 52.2)], crs="EPSG:4326")
    wk = gpd.GeoDataFrame({
        "id": ["WK034401", "WK030701"], "name": ["Binnenstad", "Centrum"],
        "gm_id": ["GM0344", "GM0307"], "gm_name": ["Utrecht", "Amersfoort"],
        "wk_id": ["WK034401", "WK030701"], "bu_id": [None, None],
        "pop": [20_000.0, 10_000.0], "density": [9000.0, 5000.0], "lbm": [4.2, 4.0],
        "homes": [12_000.0, 6_000.0],
    }, geometry=[box(5.0, 52.0, 5.2, 52.2), box(5.2, 52.0, 5.4, 52.2)], crs="EPSG:4326")
    bu = gpd.GeoDataFrame({
        "id": ["BU03440101", "BU03440102", "BU03070101"], "name": ["Domplein", "Lange Elisabeth", None],
        "gm_id": ["GM0344", "GM0344", "GM0307"], "gm_name": ["Utrecht", "Utrecht", "Amersfoort"],
        "wk_id": ["WK034401", "WK034401", "WK030701"],
        "bu_id": ["BU03440101", "BU03440102", "BU03070101"],
        "pop": [1000.0, 2000.0, np.nan], "density": [8000.0, 9000.0, np.nan], "lbm": [4.3, 4.1, np.nan],
        "homes": [600.0, 1200.0, 3.0],
    }, geometry=[box(5.0, 52.0, 5.1, 52.2), box(5.1, 52.0, 5.2, 52.2), box(5.2, 52.0, 5.4, 52.2)],
        crs="EPSG:4326")
    hx = hexgrid.cover((3_990_000.0, 3_200_000.0, 4_010_000.0, 3_215_000.0), "h81").to_crs("EPSG:4326")
    n = len(hx)
    hx["sparse"] = [i % 3 == 0 for i in range(n)]
    hx["gm_id"] = ["GM0344"] * (n - 1) + [None]
    hx["wk_id"] = ["WK034401"] * (n - 1) + [None]
    hx["bu_id"] = ["BU03440102"] * (n - 1) + [None]
    hx["pop"] = np.linspace(0.0, 477_903.5, n)
    hx["density"] = [np.nan] + list(np.linspace(1.0, 6000.0, n - 1))
    hx["lbm"] = np.linspace(3.5, 4.5, n)
    hx["homes"] = np.linspace(0.0, 1000.0, n)
    return {"h81": hx, "gm": gm, "wk": wk, "bu": bu}


def _build(tmp_path: Path, levels: dict, tiles: bool = False, name: str = "site") -> Path:
    site = tmp_path / name
    site.mkdir(exist_ok=True)
    return export.write_versioned(site, levels, LAYERS, {"stats.json": {"a": 1}, "layers.json": {"v": 1}},
                                  tiles=tiles)


def _index_paths(index: dict) -> list[str]:
    paths = [index["names"]]
    for entry in index["levels"].values():
        paths.append(entry["ids"])
        if entry["sparse"]:
            paths.append(entry["sparse"])
        paths += [layer["file"] for layer in entry["layers"].values()]
    return paths


@pytest.mark.skipif(not HAVE_TIPPECANOE, reason="tippecanoe not installed")
def test_index_paths_are_relative_to_hash_dir(tmp_path):
    site = tmp_path / "site"
    (site / "0123456789").mkdir(parents=True)  # an older export
    (site / "0123456789" / "index.json").write_text("{}")
    (site / "fixtures").mkdir()  # not a hash dir: kept
    for old in ("nederhex.pmtiles", "stats.json", "search.json", "manifest.json", "layers.json"):
        (site / old).write_text("old")
    out = _build(tmp_path, _tiny_levels(), tiles=True)
    h = out.name
    assert len(h) == 10 and all(c in "0123456789abcdef" for c in h)
    assert json.loads((site / "current.json").read_text()) == {"version": h, "base": f"data/{h}/"}
    assert sorted(p.name for p in site.iterdir()) == sorted([h, "current.json", "fixtures"])

    index = json.loads((out / "index.json").read_text())
    assert index["version"] == h
    text = (out / "index.json").read_text()
    assert text.count(h) == 1  # only the version field names the hash
    for p in _index_paths(index) + [index["tiles"]["url"]]:
        assert not p.startswith(("/", "data/", "http")) and ".." not in p, p
    for p in _index_paths(index):
        assert (out / p).is_file(), p
    for name in ("stats.json", "layers.json"):
        assert (out / name).is_file()
    assert index["levels"]["h81"]["ids"] == "hex/h81.ids.bin"
    assert index["levels"]["h81"]["sparse"] == "hex/h81.sparse.bin"
    assert index["levels"]["gm"]["ids"] == "admin/gm.ids.json"
    assert index["levels"]["gm"]["sparse"] is None
    assert index["levels"]["bu"]["layers"]["density"]["file"] == "values/bu/density.bin"
    assert index["tiles"] == {"url": "tiles/{z}/{x}/{y}.pbf", "minzoom": 4, "maxzoom": 13,
                              "layers": {"gm": [4, 9], "wk": [9, 12], "bu": [11, 13]}}
    tile_files = [p for p in out.rglob("*.pbf")]
    assert tile_files and all(p.relative_to(out).parts[0] == "tiles" for p in tile_files)
    # files.txt lists every file in the hash dir, relative, for the CDN warm-up.
    listed = (out / "files.txt").read_text().split()
    actual = sorted(str(p.relative_to(out)) for p in out.rglob("*") if p.is_file())
    assert sorted(listed) == actual


def test_hash_changes_with_content(tmp_path):
    a = _build(tmp_path, _tiny_levels(), name="a")
    b = _build(tmp_path, _tiny_levels(), name="b")
    c = _build(tmp_path, _tiny_levels(density_shift=1.0), name="c")
    assert a.name == b.name
    assert c.name != a.name
    # The name is reproducible from the published files (index version blanked).
    assert export.content_hash(a) == a.name
    assert export.content_hash(c) == c.name
    # Re-exporting into the same site dir replaces the old hash dir.
    d = _build(tmp_path, _tiny_levels(density_shift=1.0), name="a")
    assert d.name == c.name and not a.exists()


def test_values_sparse_and_names_tiny(tmp_path):
    levels = _tiny_levels()
    out = _build(tmp_path, levels)
    index = json.loads((out / "index.json").read_text())
    hx = levels["h81"]
    e = index["levels"]["h81"]
    assert e["count"] == len(hx)
    assert set(e["layers"]) == {"pop", "density", "lbm", "homes"}  # homes: card no-data reason
    q, r = packing.decode_ids((out / e["ids"]).read_bytes())
    assert [f"h81_{a}_{b}" for a, b in zip(q, r)] == list(hx["id"])
    sparse = packing.unpack_bitset((out / e["sparse"]).read_bytes(), e["count"])
    assert sparse.tolist() == list(hx["sparse"])
    lbm = e["layers"]["lbm"]
    assert lbm["step"] == pytest.approx(0.001)
    v = packing.dequantise(np.frombuffer((out / lbm["file"]).read_bytes(), "<u2"), lbm["offset"], lbm["step"])
    assert v == pytest.approx(np.round(hx["lbm"].to_numpy(), 3), abs=1e-9)
    pop = e["layers"]["pop"]
    # 477,903 people do not fit Uint16 at step 1: Uint32 at step 1, exact.
    assert pop["type"] == "u32" and pop["step"] == 1
    codes = np.frombuffer((out / pop["file"]).read_bytes(), "<u4")
    assert packing.dequantise(codes, pop["offset"], pop["step"]) == pytest.approx(np.round(hx["pop"].to_numpy()), abs=1e-9)
    assert "type" not in e["layers"]["density"]  # u16 when absent
    d = e["layers"]["density"]
    dv = packing.dequantise(np.frombuffer((out / d["file"]).read_bytes(), "<u2"), d["offset"], d["step"])
    assert np.isnan(dv[0]) and not np.isnan(dv[1:]).any()

    gm_ids = json.loads((out / "admin/gm.ids.json").read_text())
    wk_ids = json.loads((out / "admin/wk.ids.json").read_text())
    bu_ids = json.loads((out / "admin/bu.ids.json").read_text())
    assert gm_ids == ["GM0344", "GM0307"] and bu_ids == list(levels["bu"]["id"])
    names = json.loads((out / index["names"]).read_text())
    # no province table passed: gm rows carry a null prov_index, prov is empty
    assert names["gm"] == [["Utrecht", None, None, None, None], ["Amersfoort", None, None, None, None]]
    assert names["prov"] == []
    assert names["wk"][1] == ["Centrum", 1, None, None]
    assert names["bu"][2] == [None, 1, 1, None]
    assert names["bu"][0] == ["Domplein", 0, 0, None]
    assert names["h81"][0] == [0, 0, 1]
    assert names["h81"][-1] == [None, None, None]


LEVEL_FILE = config.BUILD / "level_h1.parquet"


@pytest.mark.skipif(not LEVEL_FILE.exists(), reason="level parquets not built")
def test_ids_order_matches_values(tmp_path):
    contract_layers = export.contract()["layers"]
    rng = np.random.default_rng(3)
    for level in ("h1", "bu"):
        df = export.load_level(level)
        entry = export.write_level(tmp_path, level, df, contract_layers)
        if level in config.LEVELS_HEX:
            q, r = packing.decode_ids((tmp_path / entry["ids"]).read_bytes())
            ids = [f"{level}_{a}_{b}" for a, b in zip(q, r)]
            sparse = packing.unpack_bitset((tmp_path / entry["sparse"]).read_bytes(), entry["count"])
        else:
            ids = json.loads((tmp_path / entry["ids"]).read_text())
        assert entry["count"] == len(df) == len(ids)
        by_id = df.set_index("id")
        pick = rng.choice(len(ids), 50, replace=False)
        for name, layer in entry["layers"].items():
            codes = np.frombuffer((tmp_path / layer["file"]).read_bytes(),
                                  "<u4" if layer.get("type") == "u32" else "<u2")
            assert len(codes) == len(ids)
            vals = packing.dequantise(codes, layer["offset"], layer["step"])
            for i in pick:
                want = by_id.at[ids[i], name]
                if pd.isna(want):
                    assert np.isnan(vals[i]), (level, name, ids[i])
                else:
                    assert abs(vals[i] - want) <= layer["step"] / 2 + 1e-6, (level, name, ids[i])
        if level in config.LEVELS_HEX:
            for i in pick:
                assert bool(sparse[i]) == bool(by_id.at[ids[i], "sparse"])


@pytest.mark.skipif(not LEVEL_FILE.exists(), reason="level parquets not built")
def test_numbers_unchanged_real_data(tmp_path):
    """Every value file at every level decodes to exactly what the old tiles
    carried (round(v, decimals)); counts are exact integers."""
    contract_layers = export.contract()["layers"]
    for level in config.LEVELS:
        df = export.load_level(level)
        entry = export.write_level(tmp_path, level, df, contract_layers)
        for name, layer in entry["layers"].items():
            u32 = layer.get("type") == "u32"
            assert layer.get("type", "u16") in ("u16", "u32")
            codes = np.frombuffer((tmp_path / layer["file"]).read_bytes(), "<u4" if u32 else "<u2")
            got = packing.dequantise(codes, layer["offset"], layer["step"])
            want = np.round(df[name].to_numpy(dtype=float), export._decimals(name) or 0)
            assert np.array_equal(np.isnan(got), np.isnan(want)), (level, name)
            ok = ~np.isnan(want)
            assert np.abs(got[ok] - want[ok]).max(initial=0) < 1e-6, (level, name, layer)
            if name in export.INT_FIELDS:
                assert layer["step"] == 1, (level, name)


def test_gm_low_zoom_run_is_coarser():
    runs = export.tile_runs()
    gm = [r for r in runs if r[0] == "gm"]
    assert [(lo, hi) for _, lo, hi, _ in gm] == [(4, 7), (8, 9)]
    low_extra = gm[0][3]
    assert "-D9" in low_extra and "-d9" in low_extra and "--simplification=2" in low_extra
    assert gm[1][3] == []
    assert [(lvl, lo, hi) for lvl, lo, hi, _ in runs if lvl != "gm"] == [("wk", 9, 12), ("bu", 11, 13)]
    args = export.tippecanoe_args("gm", 4, 7, gm[0][3], Path("a"), Path("b"))
    assert "--detect-shared-borders" in args and "-Z4" in args and "-z7" in args


def _decode_tile(path: Path, z: int, x: int, y: int) -> dict:
    res = subprocess.run(["tippecanoe-decode", str(path), str(z), str(x), str(y)],
                         check=True, capture_output=True, text=True)
    return json.loads(res.stdout)


@pytest.mark.skipif(not HAVE_TIPPECANOE, reason="tippecanoe not installed")
def test_admin_tiles_geometry_only(tmp_path):
    levels = _tiny_levels()
    out = tmp_path / "tiles"
    export.admin_tiles({k: levels[k] for k in ("gm", "wk", "bu")}, out)
    assert not (out / "metadata.json").exists()
    zooms = sorted(int(p.name) for p in out.iterdir())
    assert zooms == list(range(4, 14))

    def layers_at(z: int) -> set[str]:
        names = set()
        for p in (out / str(z)).rglob("*.pbf"):
            data = p.read_bytes()
            assert data[:2] != b"\x1f\x8b"  # uncompressed MVT
            x, y = int(p.parent.name), int(p.stem)
            for layer in _decode_tile(p, z, x, y)["features"]:
                names.add(layer["properties"]["layer"])
                for f in layer["features"]:
                    props = f["properties"]
                    assert set(props) == {"id", "i"}, props
                    assert isinstance(props["i"], int) and isinstance(props["id"], str)
                    ids = list(levels[layer["properties"]["layer"]]["id"])
                    assert ids[props["i"]] == props["id"]
        return names

    assert layers_at(4) == {"gm"}
    assert layers_at(9) == {"gm", "wk"}
    assert layers_at(10) == {"wk"}
    assert layers_at(11) == {"wk", "bu"}
    assert layers_at(13) == {"bu"}


def test_per_layer_stats_reassemble(tmp_path):
    stats = {"density": {"h81": {"p2": 1, "p98": 9}, "gm": {"p2": 2}}, "lbm": {"bu": {"p2": 3.7}}, "p_solar": {}}
    site = tmp_path / "site"
    site.mkdir()
    out = export.write_versioned(site, _tiny_levels(), LAYERS, {"stats.json": stats}, tiles=False)
    index = json.loads((out / "index.json").read_text())
    assert index["stats"] == "stats/{layer}.json"
    whole = json.loads((out / "stats.json").read_text())
    parts = {}
    for p in sorted((out / "stats").glob("*.json")):
        parts[p.stem] = json.loads(p.read_text())
    assert parts == whole == stats
    for layer in stats:
        assert (out / index["stats"].replace("{layer}", layer)).is_file()
    assert "stats/density.json" in (out / "files.txt").read_text().split()


def test_stale_building_dirs_removed(tmp_path):
    site = tmp_path / "site"
    site.mkdir()
    stale = site / ".building-99999999"  # left by a crashed export (no such pid)
    (stale / "hex").mkdir(parents=True)
    (stale / "hex" / "h81.ids.bin").write_bytes(b"x")
    other = site / ".building-notapid"
    other.mkdir()
    out = _build(tmp_path, _tiny_levels())
    assert not stale.exists() and not other.exists()
    assert sorted(p.name for p in site.iterdir()) == sorted([out.name, "current.json"])


def test_live_building_dir_of_another_export_kept(tmp_path):
    import os
    site = tmp_path / "site"
    site.mkdir()
    live = site / f".building-{os.getppid()}"  # a running process: maybe a concurrent export
    live.mkdir()
    _build(tmp_path, _tiny_levels())
    assert live.exists()


# ---------------------------------------------------------------- provinces

def test_province_feed_parse():
    from nederhex import admin

    props = [
        {"ID": 42, "ParentID": None, "Type": "TopicGroup", "Key": "", "Title": "Provincies"},
        {"ID": 43, "ParentID": 42, "Type": "Topic", "Key": "Code_28", "Title": "Code"},
        {"ID": 44, "ParentID": 42, "Type": "Topic", "Key": "Naam_29", "Title": "Naam"},
        {"ID": 45, "ParentID": None, "Type": "TopicGroup", "Key": "", "Title": "Landsdelen"},
        {"ID": 46, "ParentID": 45, "Type": "Topic", "Key": "Code_26", "Title": "Code"},
    ]
    assert admin.province_columns(props) == ("Code_28", "Naam_29")
    pages = [{"value": [
        {"RegioS": "GM0344    ", "Code_28": "PV26      ", "Naam_29": "Utrecht        "},
        {"RegioS": "GM0080    ", "Code_28": "PV21      ", "Naam_29": "Fryslân        "},
    ]}]
    assert admin.provinces_from_feed(pages, "Code_28", "Naam_29") == {
        "GM0344": ("PV26", "Utrecht"), "GM0080": ("PV21", "Fryslân")}


def test_names_tiny_province():
    levels = _tiny_levels()
    names = export.build_names(levels, {"GM0344": ("PV26", "Utrecht"), "GM0080": ("PV21", "Fryslân")})
    assert names["prov"] == [["PV21", "Fryslân", "Friesland"], ["PV26", "Utrecht", "Utrecht"]]
    assert names["gm"] == [["Utrecht", None, None, None, 1], ["Amersfoort", None, None, None, None]]
    assert names["wk"][1] == ["Centrum", 1, None, None]
    assert names["h81"][0] == [0, 0, 1]


GEBIEDEN_RAW = config.RAW / "cbs_86059NED_p0.json"
GM_FILE = config.BUILD / "level_gm.parquet"
real_provinces = pytest.mark.skipif(not (GEBIEDEN_RAW.exists() and GM_FILE.exists()),
                                    reason="Gebieden in Nederland 2025 or gm level not available")


def _real_names() -> dict:
    from nederhex import admin

    return export.build_names({"gm": export.load_level("gm")}, admin.province_map())


@real_provinces
def test_names_gm_has_province():
    names = _real_names()
    assert len(names["gm"]) == 342
    assert all(len(r) == 5 and isinstance(r[4], int) for r in names["gm"])


@real_provinces
def test_names_prov_table():
    names = _real_names()
    prov = names["prov"]
    assert len(prov) == 12
    assert ["PV26", "Utrecht", "Utrecht"] in prov
    assert ["PV21", "Fryslân", "Friesland"] in prov
    by_name = {r[0]: prov[r[4]][1] for r in names["gm"]}
    assert by_name["Utrecht"] == "Utrecht"
    assert by_name["Zeist"] == "Utrecht"
    assert by_name["Groningen"] == "Groningen"
    assert by_name["Amsterdam"] == "Noord-Holland"
    assert by_name["Maastricht"] == "Limburg"
