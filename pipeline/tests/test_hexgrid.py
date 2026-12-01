import numpy as np
import pytest
from shapely.geometry import Point, box

from nederhex import config, hexgrid


@pytest.mark.parametrize("level,area", [("h1", 1e6), ("h9", 9e6), ("h81", 81e6)])
def test_hex_area(level, area):
    gdf = hexgrid.polygons([f"{level}_0_0"])
    assert gdf.crs.to_epsg() == 3035
    assert list(gdf["id"]) == [f"{level}_0_0"]
    assert abs(gdf.geometry.iloc[0].area - area) / area < 1e-6


def test_hex_size_for_area():
    s = hexgrid.hex_size_for_area(1.0)
    assert abs(3 * np.sqrt(3) / 2 * s**2 - 1e6) < 1e-3


def test_assign_roundtrip():
    rng = np.random.default_rng(42)
    xmin, ymin, xmax, ymax = config.NL_BOUNDS_3035
    xs = rng.uniform(xmin, xmax, 10_000)
    ys = rng.uniform(ymin, ymax, 10_000)
    ids = hexgrid.assign(xs, ys, "h1")
    assert len(ids) == 10_000
    polys = hexgrid.polygons(np.unique(ids)).set_index("id").geometry
    for x, y, i in zip(xs, ys, ids):
        # covers() includes the boundary; tolerance for float edge cases
        assert polys[i].buffer(1e-6).covers(Point(x, y)), (x, y, i)


def test_assign_neighbours_differ():
    # Points far apart get different ids; same point gets same id.
    ids = hexgrid.assign(np.array([0.0, 0.0, 5000.0]), np.array([0.0, 0.0, 0.0]), "h1")
    assert ids[0] == ids[1] == "h1_0_0"
    assert ids[2] != ids[0]


def test_ids_stable():
    ids = hexgrid.assign(np.array([4_000_000.0]), np.array([3_200_000.0]), "h9")
    assert list(ids) == ["h9_1433_276"]


def test_cover_no_gaps():
    bbox = (4_000_000.0, 3_200_000.0, 4_020_000.0, 3_215_000.0)
    gdf = hexgrid.cover(bbox, "h1")
    assert gdf.crs.to_epsg() == 3035
    assert gdf["id"].is_unique
    union = gdf.union_all()
    assert union.buffer(1e-3).covers(box(*bbox))
    # every hex intersects the bbox
    assert gdf.intersects(box(*bbox)).all()


def test_unknown_level():
    with pytest.raises(KeyError):
        hexgrid.assign(np.array([0.0]), np.array([0.0]), "h2")


def test_nl_bounds_cover_known_places():
    from pyproj import Transformer

    t = Transformer.from_crs(4326, 3035, always_xy=True)
    xmin, ymin, xmax, ymax = config.NL_BOUNDS_3035
    # Cadzand (SW Zeeland), Rottumeroog (NE Wadden), Vaals (SE), Den Helder
    for lon, lat in [(3.37, 51.37), (6.56, 53.54), (6.02, 50.76), (4.76, 52.96)]:
        x, y = t.transform(lon, lat)
        assert xmin + 9_000 < x < xmax - 9_000
        assert ymin + 9_000 < y < ymax - 9_000
