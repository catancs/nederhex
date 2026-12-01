"""Raster zonal engine: per-pixel zone ids and mergeable per-zone accumulators.

`ZoneIndex.zones_for_window` gives, for every pixel of a raster window, the id of
the zone it falls in for each level (hex levels from the pixel centre in
EPSG:3035, admin levels from the buurt polygon covering the pixel centre).
`HistAccumulator` and `CategoryAccumulator` collect per-zone value histograms or
category counts; both are picklable and `.merge()`-able, so windows can be
processed in a multiprocessing pool and the partial results combined.

Conventions:
- The zone id "" (pixel outside every buurt) is skipped by the accumulators.
- HistAccumulator: non-finite values (NaN, +/-inf) count only towards n_total.
  Finite values below the first edge go into the first bin, values at or above
  the last edge into the last bin. Bins are half open [lo, hi).
- CategoryAccumulator: values outside 0..n_categories-1 (nodata) count only
  towards n_total. Result columns are "c0".."c{n-1}".
"""

from functools import lru_cache

import geopandas as gpd
import numpy as np
import pandas as pd
from pyproj import CRS, Transformer
from rasterio import features
from rasterio.transform import array_bounds
from shapely.geometry import box

from . import hexgrid
from .config import CRS_HEX, CRS_RD, LEVELS_ADMIN, LEVELS_HEX

_EDGE_DECIMALS = 9
_EDGE_TOL = 1e-9


@lru_cache(maxsize=16)
def _transformer(src_wkt: str) -> Transformer:
    return Transformer.from_crs(CRS.from_wkt(src_wkt), CRS_HEX, always_xy=True)


def _crs_key(crs) -> str:
    return CRS.from_user_input(crs).to_wkt()


def _hex_ids(xs: np.ndarray, ys: np.ndarray, level: str) -> np.ndarray:
    """Same result as hexgrid.assign, but formats one string per distinct hex only."""
    q, r = hexgrid.axial(xs, ys, level)
    if q.size == 0:
        return np.empty(0, dtype=object)
    q0, r0 = q.min(), r.min()
    span = int(r.max() - r0) + 1
    code = (q - q0) * span + (r - r0)
    present = np.flatnonzero(np.bincount(code))
    lut = np.empty(int(code.max()) + 1, dtype=np.int64)
    lut[present] = np.arange(present.size)
    labels = np.array(
        [f"{level}_{int(c // span + q0)}_{int(c % span + r0)}" for c in present], dtype=object
    )
    return labels[lut[code]]


class ZoneIndex:
    """Buurt polygons (EPSG:28992, columns bu_id, wk_id, gm_id) plus the hex grid."""

    def __init__(self, bu_gdf: gpd.GeoDataFrame | None):
        if bu_gdf is None or len(bu_gdf) == 0:
            self._gdf = None
            self._lookup = {lvl: np.array([""], dtype=object) for lvl in LEVELS_ADMIN}
        else:
            gdf = bu_gdf[["bu_id", "wk_id", "gm_id", "geometry"]].reset_index(drop=True)
            if gdf.crs is None:
                gdf = gdf.set_crs(CRS_RD)
            self._gdf = gdf
            # Index -1 (fill value) maps to "" through the trailing element.
            self._lookup = {
                lvl: np.append(gdf[f"{lvl}_id"].astype(str).to_numpy(dtype=object), "")
                for lvl in LEVELS_ADMIN
            }
        self._by_crs: dict[str, gpd.GeoDataFrame] = {}

    def __getstate__(self):
        state = self.__dict__.copy()
        state["_by_crs"] = {}
        return state

    def _gdf_in(self, crs_key: str) -> gpd.GeoDataFrame:
        gdf = self._by_crs.get(crs_key)
        if gdf is None:
            if CRS.from_wkt(crs_key) == CRS.from_user_input(self._gdf.crs):
                gdf = self._gdf
            else:
                gdf = self._gdf.to_crs(CRS.from_wkt(crs_key))
            self._by_crs[crs_key] = gdf
        return gdf

    def bu_index(self, transform, shape, crs) -> np.ndarray:
        """int32 raster of buurt row index per pixel (pixel-centre rule), -1 outside."""
        if self._gdf is None:
            return np.full(shape, -1, dtype=np.int32)
        gdf = self._gdf_in(_crs_key(crs))
        bounds = array_bounds(shape[0], shape[1], transform)  # (west, south, east, north)
        hits = gdf.sindex.query(box(*bounds))
        if hits.size == 0:
            return np.full(shape, -1, dtype=np.int32)
        geoms = gdf.geometry.to_numpy()[hits]
        return features.rasterize(
            zip(geoms, hits.tolist()),
            out_shape=shape,
            transform=transform,
            fill=-1,
            dtype="int32",
        )

    def zones_for_window(self, transform, shape, crs) -> dict[str, np.ndarray]:
        """Zone id per pixel for each level (h81, h9, h1, gm, wk, bu), arrays of `shape`."""
        shape = (int(shape[0]), int(shape[1]))
        rows, cols = np.indices(shape, dtype="float64")
        c, r = cols.ravel() + 0.5, rows.ravel() + 0.5
        t = transform
        xs = t.c + c * t.a + r * t.b
        ys = t.f + c * t.d + r * t.e
        key = _crs_key(crs)
        if CRS.from_wkt(key) != CRS.from_user_input(CRS_HEX):
            xs, ys = _transformer(key).transform(xs, ys)
        out = {lvl: _hex_ids(xs, ys, lvl).reshape(shape) for lvl in LEVELS_HEX}
        idx = self.bu_index(transform, shape, crs)
        for lvl in LEVELS_ADMIN:
            out[lvl] = self._lookup[lvl][idx]
        return out


def _factorize(zone_ids: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    codes, uniques = pd.factorize(np.asarray(zone_ids, dtype=object).ravel(), sort=False)
    return codes, np.asarray(uniques, dtype=object)


class HistAccumulator:
    """Per-zone histograms over fixed bin edges, mergeable across windows/processes.

    Each zone stores only the span of bins it has counts in (lo offset plus
    counts), which keeps national-scale accumulators small.
    """

    def __init__(self, bins: np.ndarray):
        bins = np.round(np.asarray(bins, dtype="float64"), _EDGE_DECIMALS)
        if bins.ndim != 1 or bins.size < 2 or np.any(np.diff(bins) <= 0):
            raise ValueError("bins must be a strictly increasing 1-D array of >= 2 edges")
        self.bins = bins
        self.nbins = bins.size - 1
        # id -> [lo, counts (int64), n_valid, n_total]
        self._zones: dict[str, list] = {}

    def _bin_index(self, v: np.ndarray) -> np.ndarray:
        b = np.searchsorted(self.bins, v, side="right") - 1
        return np.clip(b, 0, self.nbins - 1)

    def _put(self, zid: str, lo: int, counts: np.ndarray, n_valid: int, n_total: int) -> None:
        cur = self._zones.get(zid)
        if cur is None:
            self._zones[zid] = [lo, counts.astype(np.int64, copy=True), n_valid, n_total]
            return
        clo, ccounts = cur[0], cur[1]
        if counts.size:
            if ccounts.size == 0:
                cur[0], cur[1] = lo, counts.astype(np.int64, copy=True)
            else:
                nlo = min(clo, lo)
                nhi = max(clo + ccounts.size, lo + counts.size)
                if nlo == clo and nhi == clo + ccounts.size:
                    ccounts[lo - clo : lo - clo + counts.size] += counts
                else:
                    merged = np.zeros(nhi - nlo, dtype=np.int64)
                    merged[clo - nlo : clo - nlo + ccounts.size] += ccounts
                    merged[lo - nlo : lo - nlo + counts.size] += counts
                    cur[0], cur[1] = nlo, merged
        cur[2] += n_valid
        cur[3] += n_total

    def add(self, zone_ids: np.ndarray, values: np.ndarray) -> None:
        codes, uniques = _factorize(zone_ids)
        values = np.asarray(values, dtype="float64").ravel()
        if codes.size != values.size:
            raise ValueError("zone_ids and values differ in size")
        nz = uniques.size
        if nz == 0:
            return
        n_total = np.bincount(codes, minlength=nz)
        valid = np.isfinite(values)
        vcodes = codes[valid]
        flat = vcodes.astype(np.int64) * self.nbins + self._bin_index(values[valid])
        hist = np.bincount(flat, minlength=nz * self.nbins).reshape(nz, self.nbins)
        n_valid = hist.sum(axis=1)
        for k in range(nz):
            zid = uniques[k]
            if zid == "":
                continue
            nzb = np.flatnonzero(hist[k])
            if nzb.size:
                lo, hi = int(nzb[0]), int(nzb[-1]) + 1
                counts = hist[k, lo:hi]
            else:
                lo, counts = 0, np.zeros(0, dtype=np.int64)
            self._put(zid, lo, counts, int(n_valid[k]), int(n_total[k]))

    def merge(self, other: "HistAccumulator") -> "HistAccumulator":
        if other.bins.shape != self.bins.shape or not np.array_equal(other.bins, self.bins):
            raise ValueError("cannot merge accumulators with different bins")
        for zid, (lo, counts, nv, nt) in other._zones.items():
            self._put(zid, lo, counts, nv, nt)
        return self

    def result(self) -> pd.DataFrame:
        """DataFrame sorted by id: id, n_valid, n_total, hist (int64 array of len(bins)-1)."""
        ids = sorted(self._zones)
        hists, nvs, nts = [], [], []
        for zid in ids:
            lo, counts, nv, nt = self._zones[zid]
            h = np.zeros(self.nbins, dtype=np.int64)
            h[lo : lo + counts.size] = counts
            hists.append(h)
            nvs.append(nv)
            nts.append(nt)
        return pd.DataFrame(
            {
                "id": pd.Series(ids, dtype=object),
                "n_valid": np.array(nvs, dtype=np.int64),
                "n_total": np.array(nts, dtype=np.int64),
                "hist": pd.Series(hists, dtype=object),
            }
        )


def _edges(bins) -> np.ndarray:
    return np.round(np.asarray(bins, dtype="float64"), _EDGE_DECIMALS)


def quantile_from_hist(hist, bins, q: float) -> float:
    """Quantile q (0..1) like numpy's linear method, with each sample placed
    evenly inside its bin (a lone sample sits at the bin midpoint). NaN if empty."""
    hist = np.asarray(hist, dtype=np.int64)
    bins = _edges(bins)
    cum = np.cumsum(hist)
    n = int(cum[-1]) if cum.size else 0
    if n == 0:
        return float("nan")
    pos = float(q) * (n - 1)
    k0 = int(np.floor(pos))
    k1 = min(k0 + 1, n - 1)

    def value(k: int) -> float:
        b = int(np.searchsorted(cum, k, side="right"))
        before = int(cum[b - 1]) if b > 0 else 0
        frac = (k - before + 0.5) / hist[b]
        return float(bins[b] + frac * (bins[b + 1] - bins[b]))

    v0 = value(k0)
    if k1 == k0:
        return v0
    return v0 + (pos - k0) * (value(k1) - v0)


def share_below(hist, bins, threshold: float) -> float:
    """Fraction (0..1) of counted values below threshold; a bin straddling the
    threshold contributes linearly. A threshold on a bin edge (within 1e-9)
    counts whole bins only. NaN if empty."""
    hist = np.asarray(hist, dtype=np.int64)
    bins = _edges(bins)
    n = int(hist.sum())
    if n == 0:
        return float("nan")
    t = float(threshold)
    full = int(hist[bins[1:] <= t + _EDGE_TOL].sum())
    part = 0.0
    j = int(np.searchsorted(bins, t + _EDGE_TOL, side="right")) - 1
    if 0 <= j < hist.size and t - bins[j] > _EDGE_TOL and bins[j + 1] - t > _EDGE_TOL:
        part = hist[j] * (t - bins[j]) / (bins[j + 1] - bins[j])
    return float((full + part) / n)


class CategoryAccumulator:
    """Per-zone counts of integer categories 0..n_categories-1, mergeable."""

    def __init__(self, n_categories: int):
        if n_categories < 1:
            raise ValueError("n_categories must be >= 1")
        self.n_categories = int(n_categories)
        # id -> [counts (int64, n_categories), n_total]
        self._zones: dict[str, list] = {}

    def _put(self, zid: str, counts: np.ndarray, n_total: int) -> None:
        cur = self._zones.get(zid)
        if cur is None:
            self._zones[zid] = [counts.astype(np.int64, copy=True), n_total]
        else:
            cur[0] += counts
            cur[1] += n_total

    def add(self, zone_ids: np.ndarray, categories: np.ndarray) -> None:
        codes, uniques = _factorize(zone_ids)
        cats = np.asarray(categories).ravel()
        if codes.size != cats.size:
            raise ValueError("zone_ids and categories differ in size")
        nz = uniques.size
        if nz == 0:
            return
        n_total = np.bincount(codes, minlength=nz)
        if np.issubdtype(cats.dtype, np.floating):
            ok = np.isfinite(cats) & (cats >= 0) & (cats < self.n_categories)
        else:
            ok = (cats >= 0) & (cats < self.n_categories)
        flat = codes[ok].astype(np.int64) * self.n_categories + cats[ok].astype(np.int64)
        counts = np.bincount(flat, minlength=nz * self.n_categories).reshape(
            nz, self.n_categories
        )
        for k in range(nz):
            if uniques[k] == "":
                continue
            self._put(uniques[k], counts[k], int(n_total[k]))

    def merge(self, other: "CategoryAccumulator") -> "CategoryAccumulator":
        if other.n_categories != self.n_categories:
            raise ValueError("cannot merge accumulators with different n_categories")
        for zid, (counts, nt) in other._zones.items():
            self._put(zid, counts, nt)
        return self

    def result(self) -> pd.DataFrame:
        """DataFrame sorted by id: id, n_valid, n_total, c0..c{n-1}."""
        ids = sorted(self._zones)
        counts = (
            np.vstack([self._zones[z][0] for z in ids])
            if ids
            else np.zeros((0, self.n_categories), dtype=np.int64)
        )
        df = pd.DataFrame({"id": pd.Series(ids, dtype=object)})
        df["n_valid"] = counts.sum(axis=1).astype(np.int64)
        df["n_total"] = np.array([self._zones[z][1] for z in ids], dtype=np.int64)
        for c in range(self.n_categories):
            df[f"c{c}"] = counts[:, c]
        return df
