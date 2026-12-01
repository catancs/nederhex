"""Flat-top axial hex grid in EPSG:3035 with origin at (0, 0).

Ids are "{level}_{q}_{r}". Hex centre: x = 1.5 * s * q, y = sqrt(3) * s * (r + q / 2),
with s the circumradius chosen so each hex has the level's exact area.
"""

from collections.abc import Iterable

import geopandas as gpd
import numpy as np
from shapely import polygons as _shp_polygons

from .config import CRS_HEX, LEVELS_HEX

SQRT3 = np.sqrt(3.0)


def hex_size_for_area(area_km2: float) -> float:
    """Circumradius in metres of a flat-top hex with the given area (area = 3*sqrt(3)/2 * s^2)."""
    return float(np.sqrt(2.0 * area_km2 * 1e6 / (3.0 * SQRT3)))


def _size(level: str) -> float:
    return hex_size_for_area(LEVELS_HEX[level])


def _axial_round(qf: np.ndarray, rf: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    xf, zf = qf, rf
    yf = -xf - zf
    rx, ry, rz = np.round(xf), np.round(yf), np.round(zf)
    dx, dy, dz = np.abs(rx - xf), np.abs(ry - yf), np.abs(rz - zf)
    fix_x = (dx > dy) & (dx > dz)
    fix_y = ~fix_x & (dy > dz)
    fix_z = ~fix_x & ~fix_y
    rx = np.where(fix_x, -ry - rz, rx)
    rz = np.where(fix_z, -rx - ry, rz)
    return rx.astype(np.int64), rz.astype(np.int64)


def axial(xs: np.ndarray, ys: np.ndarray, level: str) -> tuple[np.ndarray, np.ndarray]:
    """Integer axial (q, r) of the hexes containing the points."""
    s = _size(level)
    xs = np.asarray(xs, dtype="float64")
    ys = np.asarray(ys, dtype="float64")
    qf = (2.0 / 3.0) * xs / s
    rf = (-xs / 3.0 + SQRT3 / 3.0 * ys) / s
    return _axial_round(qf, rf)


def _ids(level: str, q: np.ndarray, r: np.ndarray) -> np.ndarray:
    return np.array([f"{level}_{a}_{b}" for a, b in zip(q.tolist(), r.tolist())], dtype=object)


def assign(xs: np.ndarray, ys: np.ndarray, level: str) -> np.ndarray:
    """Hex ids "{level}_{q}_{r}" for EPSG:3035 points."""
    q, r = axial(xs, ys, level)
    return _ids(level, q, r)


def parse_id(hex_id: str) -> tuple[str, int, int]:
    level, q, r = hex_id.split("_")
    return level, int(q), int(r)


def centers(q: np.ndarray, r: np.ndarray, level: str) -> tuple[np.ndarray, np.ndarray]:
    s = _size(level)
    q = np.asarray(q, dtype="float64")
    r = np.asarray(r, dtype="float64")
    return 1.5 * s * q, SQRT3 * s * (r + q / 2.0)


def polygons(ids: Iterable[str]) -> gpd.GeoDataFrame:
    """Hex polygons for ids (may mix levels). Columns: id, geometry (EPSG:3035)."""
    ids = [str(i) for i in ids]
    if not ids:
        return gpd.GeoDataFrame({"id": []}, geometry=[], crs=CRS_HEX)
    parsed = [parse_id(i) for i in ids]
    ang = np.deg2rad(np.arange(6) * 60.0)
    coords = np.empty((len(ids), 6, 2))
    for level in {p[0] for p in parsed}:
        idx = np.array([k for k, p in enumerate(parsed) if p[0] == level])
        q = np.array([parsed[k][1] for k in idx])
        r = np.array([parsed[k][2] for k in idx])
        cx, cy = centers(q, r, level)
        s = _size(level)
        coords[idx, :, 0] = cx[:, None] + s * np.cos(ang)[None, :]
        coords[idx, :, 1] = cy[:, None] + s * np.sin(ang)[None, :]
    geom = _shp_polygons(coords)
    return gpd.GeoDataFrame({"id": ids}, geometry=geom, crs=CRS_HEX)


def cover(bounds: tuple[float, float, float, float], level: str) -> gpd.GeoDataFrame:
    """All hexes of a level whose polygon intersects the bounding box (xmin, ymin, xmax, ymax)."""
    from shapely.geometry import box

    xmin, ymin, xmax, ymax = bounds
    s = _size(level)
    h = SQRT3 * s
    q0 = int(np.floor((xmin - s) / (1.5 * s)))
    q1 = int(np.ceil((xmax + s) / (1.5 * s)))
    qs, rs = [], []
    for q in range(q0, q1 + 1):
        # centre y = h * (r + q/2); hex spans y +/- h/2
        r0 = int(np.floor((ymin - h / 2) / h - q / 2.0))
        r1 = int(np.ceil((ymax + h / 2) / h - q / 2.0))
        qs.extend([q] * (r1 - r0 + 1))
        rs.extend(range(r0, r1 + 1))
    ids = _ids(level, np.array(qs, dtype=np.int64), np.array(rs, dtype=np.int64))
    gdf = polygons(ids)
    keep = gdf.intersects(box(xmin, ymin, xmax, ymax))
    return gdf[keep].reset_index(drop=True)
