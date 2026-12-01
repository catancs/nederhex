import hashlib
import json
import zipfile

import geopandas as gpd
import numpy as np
import pandas as pd
import pytest
import rasterio
from rasterio.transform import from_origin
from shapely.geometry import box

from nederhex import config, elevation, manifest, zonal

NODATA = np.float32(3.4028234663852886e38)
X0, Y0 = 100_000.0, 450_000.0  # RD upper-left corner of the synthetic tile


@pytest.fixture(autouse=True)
def _isolate(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "RAW", tmp_path / "raw")
    monkeypatch.setattr(config, "BUILD", tmp_path / "build")
    monkeypatch.setattr(config, "MANIFEST_JSON", tmp_path / "build" / "manifest.json")


def _write_tile_zip(path, arr, x0=X0, y0=Y0, crs="EPSG:28992", member="T.TIF"):
    """Write a float32 GeoTIFF (5 m pixels) into a zip like the AHN distribution."""
    tif = path.with_suffix(".tif.tmp")
    with rasterio.open(
        tif, "w", driver="GTiff", width=arr.shape[1], height=arr.shape[0], count=1,
        dtype="float32", crs=crs, transform=from_origin(x0, y0, 5.0, 5.0), nodata=NODATA,
    ) as dst:
        dst.write(arr.astype("float32"), 1)
    with zipfile.ZipFile(path, "w") as z:
        z.write(tif, member)
    tif.unlink()
    return path


def _synthetic():
    """Top half -3 m (200 cells), bottom half +1 m with 100 of its 200 cells nodata."""
    arr = np.full((20, 20), -3.0, dtype="float32")
    arr[10:, :] = 1.0
    arr[15:, :] = NODATA
    return arr


def _zones(x0=X0, y0=Y0, w=100.0, h=100.0):
    gdf = gpd.GeoDataFrame(
        {"bu_id": ["BU00010001"], "wk_id": ["WK000100"], "gm_id": ["GM0001"]},
        geometry=[box(x0 - 10, y0 - h - 10, x0 + w + 10, y0 + 10)],
        crs="EPSG:28992",
    )
    return zonal.ZoneIndex(gdf)


def test_elevation_on_synthetic_tile(tmp_path):
    tile = _write_tile_zip(tmp_path / "M5_TEST.zip", _synthetic())
    out = tmp_path / "out"
    elevation._build([tile], _zones(), out, workers=1)
    for lvl in ("gm", "wk", "bu"):
        df = pd.read_parquet(out / f"elev_{lvl}.parquet")
        assert list(df.columns) == ["id", "elev_med", "elev_p10", "p_below_nap", "elev_valid"]
        assert len(df) == 1
        row = df.iloc[0]
        assert row["p_below_nap"] == pytest.approx(200 / 3, abs=0.01)
        assert row["elev_valid"] == pytest.approx(0.75)
        assert abs(row["elev_med"] - (-3.0)) <= 0.1
        assert abs(row["elev_p10"] - (-3.0)) <= 0.1
    for lvl in ("h81", "h9", "h1"):
        df = pd.read_parquet(out / f"elev_{lvl}.parquet")
        assert len(df) >= 1
        assert set(df.columns) == {"id", "elev_med", "elev_p10", "p_below_nap", "elev_valid"}


def test_nodata_not_zero(tmp_path):
    arr = _synthetic()
    tile = _write_tile_zip(tmp_path / "M5_TEST.zip", arr)
    vals = elevation.read_tile(tile)
    assert vals.shape == (20, 20)
    assert np.isnan(vals[15:, :]).all()
    assert np.isfinite(vals[:15, :]).all()
    # Nodata never reaches a histogram: no top-edge (clamped) bin, no zero bin.
    accs = elevation._process_chunk([str(tile)], _zones())
    h = accs["bu"].result().set_index("id").loc["BU00010001"]
    assert h["n_valid"] == 300 and h["n_total"] == 400
    hist = h["hist"]
    assert hist.sum() == 300
    assert hist[-1] == 0
    zero_bin = int(np.searchsorted(elevation.BINS, 0.0, side="right")) - 1
    assert hist[zero_bin] == 0
    assert set(np.flatnonzero(hist)) == {
        int(np.searchsorted(elevation.BINS, v, side="right")) - 1 for v in (-3.0, 1.0)
    }


def test_nodata_tag_missing_still_nan(tmp_path):
    arr = _synthetic()
    tif = tmp_path / "t.tif"
    with rasterio.open(
        tif, "w", driver="GTiff", width=20, height=20, count=1, dtype="float32",
        crs="EPSG:28992", transform=from_origin(X0, Y0, 5.0, 5.0),
    ) as dst:
        dst.write(arr, 1)
    z = tmp_path / "M5_NOTAG.zip"
    with zipfile.ZipFile(z, "w") as zf:
        zf.write(tif, "NOTAG.TIF")
    assert np.isnan(elevation.read_tile(z)[15:, :]).all()


def test_wrong_crs_fails(tmp_path):
    tile = _write_tile_zip(tmp_path / "M5_3035.zip", _synthetic(), x0=3.9e6, y0=3.2e6, crs="EPSG:3035")
    with pytest.raises(ValueError, match="28992"):
        elevation.read_tile(tile)


def test_parallel_equals_serial(tmp_path):
    t1 = _write_tile_zip(tmp_path / "M5_A.zip", _synthetic())
    t2 = _write_tile_zip(tmp_path / "M5_B.zip", np.full((20, 20), 2.0, dtype="float32"), x0=X0 + 100)
    zones = _zones(w=200.0)
    elevation._build([t1, t2], zones, tmp_path / "s", workers=1)
    elevation._build([t1, t2], zones, tmp_path / "p", workers=2)
    for lvl in config.LEVELS:
        a = pd.read_parquet(tmp_path / "s" / f"elev_{lvl}.parquet")
        b = pd.read_parquet(tmp_path / "p" / f"elev_{lvl}.parquet")
        pd.testing.assert_frame_equal(a, b)
    bu = pd.read_parquet(tmp_path / "s" / "elev_bu.parquet").iloc[0]
    assert bu["elev_valid"] == pytest.approx(700 / 800)
    assert bu["p_below_nap"] == pytest.approx(200 / 700 * 100, abs=0.01)


def test_build_requires_admin_bu(tmp_path):
    with pytest.raises(FileNotFoundError, match="admin_bu"):
        elevation.build(workers=1)


class FakeResp:
    def __init__(self, body):
        self.body = body

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def raise_for_status(self):
        pass

    def iter_content(self, n):
        yield self.body


def test_fetch_verifies_skips_and_downloads(tmp_path, monkeypatch):
    raw = tmp_path / "raw" / "ahn4_dtm5"
    raw.mkdir(parents=True)
    bodies = {f"M5_{k}.zip": f"tile {k}".encode() for k in ("A", "B", "C")}
    feats = [
        {
            "type": "Feature",
            "geometry": None,
            "properties": {
                "file": f"https://example.test/ahn4/{name}",
                "size": len(body),
                "sha256": hashlib.sha256(body).hexdigest(),
            },
        }
        for name, body in bodies.items()
    ]
    (raw / "AHN4_DTM5.json").write_text(json.dumps({"type": "FeatureCollection", "features": feats}))
    (raw / "M5_A.zip").write_bytes(bodies["M5_A.zip"])  # valid, skipped
    (raw / "M5_B.zip").write_bytes(b"corrupt")  # wrong sha, re-downloaded
    calls = []

    def fake_get(url, **kw):
        calls.append(url)
        return FakeResp(bodies[url.rsplit("/", 1)[1]])

    monkeypatch.setattr(elevation.requests, "get", fake_get)
    elevation.fetch(workers=2)
    assert sorted(calls) == ["https://example.test/ahn4/M5_B.zip", "https://example.test/ahn4/M5_C.zip"]
    for name, body in bodies.items():
        assert (raw / name).read_bytes() == body
    entries = manifest.load()
    assert len(entries) == 1
    e = entries[0]
    assert e["source_id"] == "ahn4_dtm5"
    assert e["url"] == elevation.INDEX_URL
    assert e["n_files"] == 3
    assert e["files_size"] == sum(len(b) for b in bodies.values())


def test_fetch_size_check_by_default_sha_with_verify(tmp_path, monkeypatch):
    raw = tmp_path / "raw" / "ahn4_dtm5"
    raw.mkdir(parents=True)
    body = b"good tile"
    feats = [{"type": "Feature", "geometry": None, "properties": {
        "file": "https://example.test/M5_S.zip", "size": len(body),
        "sha256": hashlib.sha256(body).hexdigest()}}]
    (raw / "AHN4_DTM5.json").write_text(json.dumps({"type": "FeatureCollection", "features": feats}))
    (raw / "M5_S.zip").write_bytes(b"x" * len(body))  # right size, wrong content
    calls = []

    def fake_get(url, **kw):
        calls.append(url)
        return FakeResp(body)

    monkeypatch.setattr(elevation.requests, "get", fake_get)
    monkeypatch.setattr(elevation, "_sha256", _no_hash_of_existing(elevation._sha256, raw / "M5_S.zip"))
    elevation.fetch(workers=1)
    assert calls == []  # size matches: accepted without hashing
    monkeypatch.undo()
    monkeypatch.setattr(config, "RAW", tmp_path / "raw")
    monkeypatch.setattr(config, "MANIFEST_JSON", tmp_path / "build" / "manifest.json")
    monkeypatch.setattr(elevation.requests, "get", fake_get)
    elevation.fetch(workers=1, verify=True)
    assert calls == ["https://example.test/M5_S.zip"]
    assert (raw / "M5_S.zip").read_bytes() == body


def _no_hash_of_existing(real, forbidden):
    def wrapped(path):
        assert path != forbidden, "existing tile must not be hashed without verify"
        return real(path)

    return wrapped


def test_fetch_rejects_bad_download(tmp_path, monkeypatch):
    raw = tmp_path / "raw" / "ahn4_dtm5"
    raw.mkdir(parents=True)
    feats = [{"type": "Feature", "geometry": None, "properties": {
        "file": "https://example.test/M5_X.zip", "size": 3, "sha256": "0" * 64}}]
    (raw / "AHN4_DTM5.json").write_text(json.dumps({"type": "FeatureCollection", "features": feats}))
    monkeypatch.setattr(elevation.requests, "get", lambda url, **kw: FakeResp(b"bad"))
    with pytest.raises(RuntimeError, match="sha256"):
        elevation.fetch(workers=1)
    assert not (raw / "M5_X.zip").exists()


def test_register_adds_subcommand():
    import argparse

    p = argparse.ArgumentParser()
    sub = p.add_subparsers(dest="command")
    elevation.register(sub)
    args = p.parse_args(["elevation"])
    assert callable(args.func)
    assert args.verify is False
    assert p.parse_args(["elevation", "--verify"]).verify is True
