import geopandas as gpd
import numpy as np
import pandas as pd
import pytest
from rasterio.transform import from_origin
from shapely.geometry import box

from nederhex import landuse, zonal

GROUPS = {"built", "traffic", "agri", "nature", "water", "other"}

# Every NBBG2022 detail code in report 04 / 03 (Productbeschrijving NBBG2022, p. 17).
REPORT_CODES = (
    [10, 11, 12, 13]
    + [20, 21, 22, 23, 24]
    + [30, 32, 33, 34, 35, 36]
    + [40, 41, 42, 43, 44]
    + [50, 51, 52, 53]
    + [60, 61, 62]
    + list(range(70, 79))
    + [80, 81, 82, 83]
    + [90]
)


def test_category_map_complete():
    for code in REPORT_CODES:
        assert landuse.CATEGORY_MAP[code] in GROUPS, code
    assert set(landuse.CATEGORY_MAP.values()) <= GROUPS


def test_category_map_groups():
    m = landuse.CATEGORY_MAP
    assert {m[c] for c in (10, 11, 12, 13)} == {"traffic"}
    assert {m[c] for c in (20, 24, 30, 36, 40, 44)} == {"built"}
    assert {m[c] for c in (50, 51, 52, 53)} == {"agri"}
    assert {m[c] for c in (60, 61, 62)} == {"nature"}
    assert {m[c] for c in list(range(70, 79)) + [80, 81, 82, 83]} == {"water"}


def _rd_gdf(rows):
    return gpd.GeoDataFrame(
        {"code": [c for c, _ in rows]}, geometry=[g for _, g in rows], crs="EPSG:28992"
    )


def test_shares_from_counts():
    counts = pd.DataFrame(
        {
            "id": ["z", "sea"],
            "n_total": [400, 100],
            "built": [100, 0],
            "traffic": [0, 0],
            "agri": [100, 0],
            "nature": [0, 0],
            "water": [200, 100],
            "other": [0, 0],
        }
    )
    out = landuse.shares(counts).set_index("id")
    assert out.loc["z", "lu_built"] == pytest.approx(50.0)
    assert out.loc["z", "lu_agri"] == pytest.approx(50.0)
    assert out.loc["z", "lu_nature"] == pytest.approx(0.0)
    assert out.loc["z", "land_share"] == pytest.approx(0.5)
    assert out.loc["z", "lu_water"] == pytest.approx(50.0)
    # all-water zone: land shares undefined, not zero
    assert out.loc["sea", "land_share"] == 0.0
    assert np.isnan(out.loc["sea", "lu_built"])


def test_shares_of_land():
    # 100 x 100 px window at 10 m; zone = whole window (one fake buurt).
    x0, y0 = 100_000.0, 401_000.0
    transform = from_origin(x0, y0, 10.0, 10.0)
    shape = (100, 100)
    # left half water, right half split built (top) / agri (bottom)
    gdf = _rd_gdf(
        [
            (70, box(x0, y0 - 1000, x0 + 500, y0)),
            (20, box(x0 + 500, y0 - 500, x0 + 1000, y0)),
            (52, box(x0 + 500, y0 - 1000, x0 + 1000, y0 - 500)),
        ]
    )
    bu = gpd.GeoDataFrame(
        {"bu_id": ["BU1"], "wk_id": ["WK1"], "gm_id": ["GM1"]},
        geometry=[box(x0, y0 - 1000, x0 + 1000, y0)],
        crs="EPSG:28992",
    )
    accs = landuse.process_window(zonal.ZoneIndex(bu), gdf, transform, shape)
    out = landuse.shares(landuse.counts_frame(accs["bu"])).set_index("id")
    assert out.loc["BU1", "lu_built"] == pytest.approx(50.0)
    assert out.loc["BU1", "lu_agri"] == pytest.approx(50.0)
    assert out.loc["BU1", "land_share"] == pytest.approx(0.5)


def test_outside_coverage_is_water():
    x0, y0 = 100_000.0, 401_000.0
    transform = from_origin(x0, y0, 10.0, 10.0)
    shape = (100, 100)
    # only a quarter of the window has a (land) polygon; the rest has none
    gdf = _rd_gdf([(51, box(x0, y0 - 500, x0 + 500, y0))])
    bu = gpd.GeoDataFrame(
        {"bu_id": ["BU1"], "wk_id": ["WK1"], "gm_id": ["GM1"]},
        geometry=[box(x0, y0 - 1000, x0 + 1000, y0)],
        crs="EPSG:28992",
    )
    cats = landuse.rasterize_categories(gdf, transform, shape)
    assert (cats == landuse.GROUP_INDEX["water"]).sum() == 7500
    accs = landuse.process_window(zonal.ZoneIndex(bu), gdf, transform, shape)
    out = landuse.shares(landuse.counts_frame(accs["bu"])).set_index("id")
    assert out.loc["BU1", "land_share"] == pytest.approx(0.25)
    assert out.loc["BU1", "lu_agri"] == pytest.approx(100.0)
    assert out.loc["BU1", "lu_water"] == pytest.approx(75.0)
    # hex zones get the no-polygon pixels as water as well
    h = landuse.counts_frame(accs["h1"])
    assert h["n_total"].sum() == 10_000
    assert h["water"].sum() == 7500


def test_unknown_code_raises():
    x0, y0 = 100_000.0, 401_000.0
    gdf = _rd_gdf([(999, box(x0, y0 - 500, x0 + 500, y0))])
    with pytest.raises(KeyError):
        landuse.rasterize_categories(gdf, from_origin(x0, y0, 10.0, 10.0), (100, 100))


def test_windows_cover_hex_cover():
    from pyproj import Transformer

    from nederhex import hexgrid

    bounds = (3_900_000.0, 3_200_000.0, 3_920_000.0, 3_215_000.0)
    wins = landuse.windows_rd(bounds, window_m=10_000)
    xmin = min(w[0] for w in wins)
    ymin = min(w[1] for w in wins)
    xmax = max(w[2] for w in wins)
    ymax = max(w[3] for w in wins)
    for w in wins:
        assert w[2] - w[0] == 10_000 and w[3] - w[1] == 10_000
        assert w[0] % 10_000 == 0 and w[1] % 10_000 == 0
    hexes = hexgrid.cover(bounds, "h81")
    t = Transformer.from_crs("EPSG:3035", "EPSG:28992", always_xy=True)
    for geom in hexes.geometry:
        xs, ys = geom.exterior.coords.xy
        rx, ry = t.transform(np.array(xs), np.array(ys))
        assert rx.min() >= xmin and rx.max() <= xmax
        assert ry.min() >= ymin and ry.max() <= ymax


def test_build_end_to_end(tmp_path):
    # Synthetic gpkg: one 2 x 2 km land square in a 20 x 20 km window grid.
    x0, y0 = 150_000.0, 450_000.0
    gpkg = tmp_path / "nbbg.gpkg"
    _rd_gdf([(20, box(x0, y0, x0 + 1000, y0 + 2000)), (60, box(x0 + 1000, y0, x0 + 2000, y0 + 2000))]).rename(
        columns={"code": landuse.CODE_COLUMN}
    ).to_file(gpkg, driver="GPKG")
    bu = gpd.GeoDataFrame(
        {"bu_id": ["BU1"], "wk_id": ["WK1"], "gm_id": ["GM1"]},
        geometry=[box(x0, y0, x0 + 4000, y0 + 2000)],
        crs="EPSG:28992",
    )
    landuse.build(
        gpkg=gpkg,
        bu=bu,
        out_dir=tmp_path,
        windows=[(140_000, 440_000, 150_000, 450_000), (150_000, 450_000, 160_000, 460_000)],
        res=10.0,
        processes=2,
    )
    gm = pd.read_parquet(tmp_path / "lu_gm.parquet").set_index("id")
    assert list(gm.columns) == landuse.OUT_COLUMNS[1:]
    assert gm.loc["GM1", "land_share"] == pytest.approx(0.5)
    assert gm.loc["GM1", "lu_built"] == pytest.approx(50.0)
    assert gm.loc["GM1", "lu_nature"] == pytest.approx(50.0)
    h1 = pd.read_parquet(tmp_path / "lu_h1.parquet")
    assert set(h1.columns) == set(landuse.OUT_COLUMNS)
    assert h1["land_share"].between(0, 1).all()
    for level in ("h81", "h9", "h1"):
        assert (tmp_path / f"lu_{level}.parquet").exists()


def test_foreign_land_is_not_land():
    x0, y0 = 100_000.0, 401_000.0
    gdf = _rd_gdf([(90, box(x0, y0 - 500, x0 + 1000, y0)), (53, box(x0, y0 - 1000, x0 + 1000, y0 - 500))])
    cats = landuse.rasterize_categories(gdf, from_origin(x0, y0, 10.0, 10.0), (100, 100))
    assert (cats == landuse.GROUP_INDEX["water"]).sum() == 5000
    assert (cats == landuse.GROUP_INDEX["agri"]).sum() == 5000


def test_category_map_covers_real_file_codes():
    # Distinct NBBG22 values in CBS_Publicatiebestand_NBBG2022_v1_def.gpkg (41 codes).
    real = [10, 11, 12, 13, 20, 21, 22, 23, 24, 30, 32, 33, 34, 35, 36, 40, 41, 42, 43, 44,
            50, 51, 52, 53, 60, 61, 62, 70, 71, 72, 73, 74, 75, 76, 77, 78, 80, 81, 82, 83, 90]
    assert set(real) <= set(landuse.CATEGORY_MAP)
