"""Elevation per level from the AHN4 5 m DTM (HWH basisdata portal, zipped GeoTIFFs).

fetch(): downloads the 1,381 AHN4 DTM 5 m tiles listed in the portal index to
data/raw/ahn4_dtm5/. Downloads are sha256-checked against the index; existing
files are checked by size unless verify=True (`nederhex elevation --verify`).

build(): streams every tile (read straight from its zip), assigns each pixel to
its zone at every level (ZoneIndex) and fills mergeable 0.1 m histograms. The
pool workers each return one accumulator per level per chunk of tiles; the
parent merges them and derives per zone:
  elev_med     median height (m relative to NAP)
  elev_p10     10th percentile height
  p_below_nap  % of valid cells below 0 m NAP
  elev_valid   n_valid / n_total (DTM is empty under buildings and water)
No no-data rule is applied here; build.apply_no_data handles elev_valid < 0.2.
"""

import hashlib
import json
import time
import zipfile
from concurrent.futures import ThreadPoolExecutor
from multiprocessing import get_context
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import rasterio
import requests
from pyproj import Transformer
from rasterio.windows import Window

from . import config, hexgrid, manifest, zonal

SOURCE_ID = "ahn4_dtm5"
INDEX_URL = "https://basisdata.nl/hwh-portal/20230609_tmp/links/nationaal/Nederland/AHN4_DTM5.json"
INDEX_NAME = "AHN4_DTM5.json"
# 0.1 m bins from -12 m to 330 m NAP (AHN allowed range is about -8 to 322 m).
BINS = np.linspace(-12.0, 330.0, 3421)
# AHN nodata is float32 max (3.4028235e38); anything this large is never a height.
_NODATA_ABS = 1e30
_BLOCK_ROWS = 256
_CHUNK_TILES = 20
_IO_CHUNK = 1 << 20

LEVEL_COLUMNS = ["id", "elev_med", "elev_p10", "p_below_nap", "elev_valid"]


def raw_dir() -> Path:
    return config.RAW / "ahn4_dtm5"


# ---------------------------------------------------------------- fetch


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(_IO_CHUNK), b""):
            h.update(chunk)
    return h.hexdigest()


def _load_index() -> tuple[Path, list[dict]]:
    path = raw_dir() / INDEX_NAME
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        r = requests.get(INDEX_URL, timeout=60)
        r.raise_for_status()
        tmp = path.with_name(path.name + ".part")
        tmp.write_bytes(r.content)
        tmp.replace(path)
    feats = json.loads(path.read_text(encoding="utf-8"))["features"]
    return path, [f["properties"] for f in feats]


def _ensure_tile(props: dict, verify: bool = False) -> str:
    """Make sure the tile exists. An existing file is accepted when its size matches
    the index (or, with verify, its sha256). Downloads are always sha256-checked.
    Returns 'ok' or 'downloaded'."""
    url, want = props["file"], props["sha256"].lower()
    dest = raw_dir() / url.rsplit("/", 1)[1]
    if dest.exists():
        if verify:
            if _sha256(dest) == want:
                return "ok"
        elif dest.stat().st_size == int(props["size"]):
            return "ok"
    part = dest.with_name(dest.name + ".part")
    h = hashlib.sha256()
    with requests.get(url, stream=True, timeout=120) as r:
        r.raise_for_status()
        with open(part, "wb") as f:
            for chunk in r.iter_content(_IO_CHUNK):
                f.write(chunk)
                h.update(chunk)
    if h.hexdigest() != want:
        part.unlink(missing_ok=True)
        raise RuntimeError(f"sha256 mismatch for {url}")
    part.replace(dest)
    return "downloaded"


def fetch(workers: int = 8, verify: bool = False) -> None:
    """Download missing AHN4 DTM 5 m tiles and record one manifest entry.

    Existing tiles are checked by size against the index; verify=True re-hashes
    them all (about 4.4 GB) against the index sha256."""
    index_path, tiles = _load_index()
    raw_dir().mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(max_workers=max(1, workers)) as ex:
        status = list(ex.map(lambda t: _ensure_tile(t, verify), tiles))
    n_dl = status.count("downloaded")
    how = "sha256" if verify else "size"
    print(f"[elevation] {len(tiles)} tiles present, checked by {how} ({n_dl} downloaded)")
    manifest.record(SOURCE_ID, INDEX_URL, index_path, _sha256(index_path), index_path.stat().st_size)
    entries = manifest.load()
    for e in entries:
        if e["source_id"] == SOURCE_ID and e["url"] == INDEX_URL:
            e["n_files"] = len(tiles)
            e["files_size"] = int(sum(int(t["size"]) for t in tiles))
    manifest.save(entries)


def tile_paths() -> list[Path]:
    """Local zip path of every tile in the index; raises if any is missing."""
    _, tiles = _load_index()
    paths = [raw_dir() / t["file"].rsplit("/", 1)[1] for t in tiles]
    missing = [p.name for p in paths if not p.exists()]
    if missing:
        raise FileNotFoundError(f"{len(missing)} AHN tiles missing (e.g. {missing[0]}); run fetch()")
    return paths


# ---------------------------------------------------------------- read


def _zip_uri(path: Path) -> str:
    path = Path(path).resolve()
    with zipfile.ZipFile(path) as z:
        members = [n for n in z.namelist() if n.lower().endswith((".tif", ".tiff"))]
    if len(members) != 1:
        raise ValueError(f"{path.name}: expected one GeoTIFF in zip, found {members}")
    return f"zip://{path}!/{members[0]}"


def _open(path: Path):
    src = rasterio.open(_zip_uri(path))
    if src.crs is None or src.crs.to_epsg() != 28992:
        src.close()
        raise ValueError(f"{Path(path).name}: CRS {src.crs} is not EPSG:28992")
    return src


def _clean(arr: np.ndarray, nodata) -> np.ndarray:
    """float64 heights with every nodata cell as NaN."""
    vals = arr.astype("float64")
    if nodata is not None:
        vals[arr == nodata] = np.nan
    vals[np.abs(vals) > _NODATA_ABS] = np.nan
    return vals


def read_tile(path: Path) -> np.ndarray:
    """Whole tile as float64 with nodata as NaN (used by tests and spot checks)."""
    with _open(path) as src:
        return _clean(src.read(1), src.nodata)


# ---------------------------------------------------------------- zonal

_ZI: zonal.ZoneIndex | None = None


def _init_worker(zone_index: zonal.ZoneIndex) -> None:
    global _ZI
    _ZI = zone_index


def _new_accs() -> dict[str, zonal.HistAccumulator]:
    return {lvl: zonal.HistAccumulator(BINS) for lvl in config.LEVELS}


def _process_chunk(paths: list[str], zone_index: zonal.ZoneIndex | None = None):
    """One HistAccumulator per level over all pixels of the given tiles."""
    zi = zone_index if zone_index is not None else _ZI
    accs = _new_accs()
    for p in paths:
        with _open(Path(p)) as src:
            for row0 in range(0, src.height, _BLOCK_ROWS):
                win = Window(0, row0, src.width, min(_BLOCK_ROWS, src.height - row0))
                vals = _clean(src.read(1, window=win), src.nodata)
                zones = zi.zones_for_window(src.window_transform(win), vals.shape, src.crs)
                for lvl, acc in accs.items():
                    acc.add(zones[lvl], vals)
    return accs


def _stats(df: pd.DataFrame) -> pd.DataFrame:
    hists = df["hist"].tolist()
    nv = df["n_valid"].to_numpy(dtype="float64")
    nt = df["n_total"].to_numpy(dtype="float64")
    return pd.DataFrame(
        {
            "id": df["id"].astype(str),
            "elev_med": [zonal.quantile_from_hist(h, BINS, 0.5) for h in hists],
            "elev_p10": [zonal.quantile_from_hist(h, BINS, 0.1) for h in hists],
            "p_below_nap": [100.0 * zonal.share_below(h, BINS, 0.0) for h in hists],
            "elev_valid": np.divide(nv, nt, out=np.full_like(nv, np.nan), where=nt > 0),
        },
        columns=LEVEL_COLUMNS,
    )


def _accumulate(paths: list[Path], zone_index: zonal.ZoneIndex, workers: int):
    paths = [str(p) for p in paths]
    if workers <= 1:
        return _process_chunk(paths, zone_index)
    size = max(1, min(_CHUNK_TILES, -(-len(paths) // workers)))
    chunks = [paths[i : i + size] for i in range(0, len(paths), size)]
    total = None
    done = 0
    t0 = time.monotonic()
    with get_context("spawn").Pool(workers, initializer=_init_worker, initargs=(zone_index,)) as pool:
        for accs in pool.imap_unordered(_process_chunk, chunks):
            if total is None:
                total = accs
            else:
                for lvl, acc in accs.items():
                    total[lvl].merge(acc)
            done += 1
            if len(chunks) > 4:
                print(f"[elevation] {done}/{len(chunks)} chunks, {time.monotonic() - t0:.0f} s", flush=True)
    return total


def _build(paths: list[Path], zone_index: zonal.ZoneIndex, out_dir: Path, workers: int = 8):
    """Accumulate all tiles and write elev_{level}.parquet. Returns {level: hist result}."""
    accs = _accumulate(paths, zone_index, workers)
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    results = {}
    for lvl in config.LEVELS:
        res = accs[lvl].result()
        results[lvl] = res
        _stats(res).to_parquet(out_dir / f"elev_{lvl}.parquet", index=False)
    return results


def _spot_checks(results: dict[str, pd.DataFrame], out_dir: Path) -> None:
    hist = np.sum(np.vstack(results["h81"]["hist"].tolist()), axis=0) if len(results["h81"]) else None
    if hist is not None:
        nat = 100.0 * zonal.share_below(hist, BINS, 0.0)
        print(f"[elevation] national below NAP: {nat:.1f}% of valid cells (expect about 26%)")
    x, y = Transformer.from_crs(config.CRS_RD, config.CRS_HEX, always_xy=True).transform(98000.0, 446000.0)
    hid = str(hexgrid.assign(np.array([x]), np.array([y]), "h9")[0])
    h9 = pd.read_parquet(out_dir / "elev_h9.parquet").set_index("id")
    if hid in h9.index:
        r = h9.loc[hid]
        print(
            f"[elevation] Zuidplaspolder {hid}: median {r['elev_med']:.2f} m, "
            f"p10 {r['elev_p10']:.2f} m, {r['p_below_nap']:.1f}% below NAP (expect median < -4)"
        )
    else:
        print(f"[elevation] Zuidplaspolder hex {hid} not found")


def build(workers: int = 8) -> None:
    bu_path = config.BUILD / "admin_bu.parquet"
    if not bu_path.exists():
        raise FileNotFoundError(f"{bu_path} missing; run the admin step first (admin_bu.parquet)")
    zone_index = zonal.ZoneIndex(gpd.read_parquet(bu_path))
    paths = tile_paths()
    t0 = time.monotonic()
    results = _build(paths, zone_index, config.BUILD, workers)
    print(f"[elevation] {len(paths)} tiles in {time.monotonic() - t0:.0f} s")
    _spot_checks(results, config.BUILD)


def _run(args) -> int:
    fetch(workers=8, verify=args.verify)
    build(workers=args.workers)
    return 0


def register(subparsers) -> None:
    p = subparsers.add_parser("elevation", help="AHN4 5 m DTM: fetch tiles, elevation stats per level")
    p.add_argument("--workers", type=int, default=8)
    p.add_argument(
        "--verify", action="store_true", help="re-check sha256 of existing tiles (slow, 4.4 GB)"
    )
    p.set_defaults(func=_run)
