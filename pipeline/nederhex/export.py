"""Export: vector tiles, stats, search index and source manifest for the site.

Outputs (all under `site/public/data/`):
- `nederhex.pmtiles`: one source-layer per level (`h81, h9, h1, gm, wk, bu`),
  each written one zoom beyond its style band so band switches overlap.
  Features carry the string property `id` (CBS code or hex id); the site
  promotes it with `promoteId: "id"` for feature-state, so no numeric feature
  id is written. Hex levels keep the `sparse` flag.
- `stats.json`: `{layer: {level: {p2, p98, nl, bins, counts, [top, bottom],
  [sparse_count]}}}`. `bins` are the 31 edges of 30 equal bins over p2..p98
  (values outside are clamped into the end bins).
- `search.json`: `[{id, level, name, alt, bbox, gm_name}]` for gm, wk, bu and
  BAG woonplaatsen (`level: "wp"`, skipped with a warning if PDOK is down).
- `manifest.json`: one row per downloaded file with title, licence and year.
- `layers.json`: copy of the repo contract.
"""

import json
import shutil
import subprocess
import tempfile
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import requests
from shapely.geometry import shape

from . import config, download
from . import manifest as srcman

N_BINS = 30
EXTREMES_MIN_POP = 10_000
EXTREMES_N = 3
ALIASES_JSON = Path(__file__).with_name("aliases.json")
PMTILES = config.SITE_DATA / "nederhex.pmtiles"

# Source-layer zoom ranges: style bands h81 z<7.5, h9 7.5-10, h1 >=10,
# gm z<9, wk 9-11.5, bu >=11.5, each extended one zoom for overlap (same
# lower bounds as the site fixture). The archive stops at z13: MapLibre
# overzooms z13 tiles to the map's z14 limit (z13 at detail 12 is about 1 m
# per tile unit), and writing z14 would push the archive from about 45 MB to
# about 76 MB, over the 60 MB budget.
ZOOMS = {
    "h81": (4, 8),
    "h9": (7, 11),
    "h1": (9, 13),
    "gm": (4, 10),
    "wk": (8, 12),
    "bu": (11, 13),
}
MIN_ZOOM, MAX_ZOOM = 4, 13

COMMON = ["id", "level", "name", "gm_id", "gm_name", "wk_id", "wk_name", "bu_id", "bu_name",
          "land_km2", "homes", "elev_valid"]
INT_FIELDS = {"pop", "hh", "homes"}


def _decimals(field: str) -> int | None:
    """Decimals per property in the tiles and extremes (None = integer)."""
    if field in INT_FIELDS:
        return None
    if field == "density":
        return 0
    if field in ("land_km2", "elev_valid", "hh_size"):
        return 2
    if field == "lbm":
        return 3  # official class breaks sit at 2 decimals
    return 1  # shares, income, woz, elevation (0.1 m), d_train (0.1 km)


# Weights for the national value: ratio of national sums, computed on gm.
WEIGHTS = {
    "p_0_15": "pop", "p_65plus": "pop", "d_train": "pop", "lbm": "pop",
    "hh_size": "hh", "p_single": "hh", "income": "hh", "p_low40": "hh", "p_top20": "hh",
    "woz": "homes", "p_pre1945": "homes", "p_solar": "homes", "p_nogas": "homes",
    "lu_built": "land_km2", "lu_agri": "land_km2", "lu_nature": "land_km2",
    "p_below_nap": "valid_km2",
}

SOURCES = {
    "cbs_gebiedsindelingen_2025": ("CBS Gebiedsindelingen 2025 (PDOK)", "CC BY 4.0", "2025"),
    "cbs_86165NED": ("CBS Kerncijfers wijken en buurten 2025 (86165NED)", "CC BY 4.0", "2025"),
    "cbs_85618NED": ("CBS Kerncijfers wijken en buurten 2023 (85618NED)", "CC BY 4.0", "2023"),
    "cbs_86270NED": ("CBS Nabijheid voorzieningen 2025 (86270NED)", "CC BY 4.0", "2025"),
    "cbs_86134NED": ("CBS Nabijheid voorzieningen 2024 (86134NED)", "CC BY 4.0", "2024"),
    "cbs_tijdreeks_inkomen": ("CBS Tijdreeks wijken en buurten, inkomen en vermogen", "CC BY 4.0", "2023"),
    "cbs_vk100_2025_v1": ("CBS Vierkantstatistieken 100 m 2025 (v1)", "CC BY 4.0", "2025"),
    "cbs_vk500_2025_v1": ("CBS Vierkantstatistieken 500 m 2025 (v1)", "CC BY 4.0", "2025"),
    "cbs_vk100_2024_v2": ("CBS Vierkantstatistieken 100 m 2024 (v2)", "CC BY 4.0", "2024"),
    "cbs_vk500_2023_vol": ("CBS Vierkantstatistieken 500 m 2023 (final)", "CC BY 4.0", "2023"),
    "nbbg2022": ("CBS Bestand Bodemgebruik 2022", "CC BY 4.0", "2022"),
    "lbm_2024": ("Leefbaarometer 2024 (BZK)", "CC0 1.0", "2024"),
    "ahn4_dtm5": ("AHN4 DTM 5 m (Actueel Hoogtebestand Nederland)", "CC0 1.0", "2020-2022"),
    "bag_woonplaats": ("BAG woonplaatsen (Kadaster, PDOK)", "CC0 1.0", "2026"),
}

BAG_WFS = ("https://service.pdok.nl/lv/bag/wfs/v2_0?service=WFS&version=2.0.0&request=GetFeature"
           "&typeNames=bag:woonplaats&outputFormat=application/json&srsName=EPSG:4326"
           "&propertyName=woonplaats,identificatie&count={count}&startIndex={start}")
BAG_PAGE = 1000


# ---------------------------------------------------------------- inputs

def contract() -> dict:
    return json.loads(config.LAYERS_JSON.read_text(encoding="utf-8"))


def load_level(level: str) -> gpd.GeoDataFrame:
    return gpd.read_parquet(config.BUILD / f"level_{level}.parquet")


def _write_json(path: Path, obj, compact: bool = True) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    if compact:
        text = json.dumps(obj, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    else:
        text = json.dumps(obj, ensure_ascii=False, indent=2, allow_nan=False)
    path.write_text(text + "\n", encoding="utf-8")
    return path


def _r(x, nd: int = 3):
    if x is None or not np.isfinite(x):
        return None
    v = round(float(x), nd)
    return int(v) if v.is_integer() and abs(v) < 2**53 else v


# ---------------------------------------------------------------- stats

def _sparse_applies(source: str, level: str) -> bool:
    """Sparse hexes have no value for CBS grid layers only (the site's
    `sparseApplies`); elevation, land use and the Leefbaarometer are still
    measured there and stay in the stats."""
    return level in config.LEVELS_HEX and source == "cbs"


def _values(df: pd.DataFrame, field: str, level: str, source: str = "cbs") -> pd.Series:
    v = pd.to_numeric(df[field], errors="coerce")
    if _sparse_applies(source, level) and "sparse" in df.columns:
        v = v[~df["sparse"].fillna(False).astype(bool)]
    return v.dropna()


def layer_stats(df: pd.DataFrame, field: str, level: str, nl: float | None,
                source: str = "cbs") -> dict:
    """p2/p98 stretch, clamped 30-bin histogram, extremes at gm.

    For CBS layers (`source == "cbs"`) sparse hexes are excluded from both
    the stretch and the histogram so the two share one domain; other sources
    keep them, since the map draws their real value.
    """
    v = _values(df, field, level, source).to_numpy(dtype=float)
    out: dict = {"p2": None, "p98": None, "nl": _r(nl), "bins": [], "counts": []}
    if len(v):
        lo, hi = (float(x) for x in np.percentile(v, [2, 98]))
        if hi <= lo:  # degenerate stretch (e.g. most values 0): widen to the max
            vmax = float(v.max())
            hi = vmax if vmax > lo else lo + 1.0
        edges = np.linspace(lo, hi, N_BINS + 1)
        counts, _ = np.histogram(np.clip(v, lo, hi), bins=edges)
        out.update(p2=_r(lo), p98=_r(hi), bins=[_r(e) for e in edges], counts=[int(c) for c in counts])
    if level in config.LEVELS_HEX and "sparse" in df.columns:
        out["sparse_count"] = int(df["sparse"].fillna(False).astype(bool).sum())
    if level == "gm":
        top, bottom = extremes(df, field)
        out["top"], out["bottom"] = top, bottom
    return out


def extremes(gm: pd.DataFrame, field: str, n: int = EXTREMES_N) -> tuple[list, list]:
    ok = gm[(gm["pop"] >= EXTREMES_MIN_POP) & gm[field].notna()]
    ok = ok.sort_values("id")
    nd = _decimals(field)

    def rows(d):
        return [{"id": r["id"], "name": r["name"],
                 "value": _r(r[field], 0 if nd is None else nd)} for _, r in d.iterrows()]

    top = ok.sort_values(field, ascending=False, kind="stable").head(n)
    bottom = ok.sort_values(field, ascending=True, kind="stable").head(n)
    # More than n places tied at the minimum: any n of them would be an
    # arbitrary pick (e.g. many gemeenten at 0% below NAP), so omit the list.
    shown = ok[field].map(lambda x: _r(x, 0 if nd is None else nd))
    if len(ok) and (shown == shown.min()).sum() > n:
        bottom = ok.iloc[0:0]
    return rows(top), rows(bottom)


def _weighted_median(v: np.ndarray, w: np.ndarray) -> float:
    o = np.argsort(v)
    v, w = v[o], w[o]
    c = np.cumsum(w)
    return float(v[np.searchsorted(c, 0.5 * c[-1])])


def national(field: str, level: str, levels: dict[str, pd.DataFrame]) -> float | None:
    """National reference value for one layer as shown at `level`.

    - counts (pop, hh): mean per unit at that level (a national total would
      sit far off the per-unit histogram);
    - density: sum(pop) / sum(land_km2) over gm;
    - shares and averages: weighted by their denominator over gm (pop, hh,
      homes, land area, or valid elevation area), which equals the ratio of
      national sums;
    - elev_med: medians cannot be combined and the per-zone histograms are
      not kept, so this is the median of h1 hex medians weighted by valid
      land area (1 km2 cells approximate the national median best: about
      3.5 m, against 3.7 m from gm medians);
    - d_train at hex levels uses the h81 table (hex distances are 2024, admin
      2025).
    """
    if field in ("pop", "hh"):
        return float(levels[level][field].mean()) if level in levels else None
    base = levels.get("gm")
    if field == "d_train" and level in config.LEVELS_HEX and "h81" in levels:
        base = levels["h81"]
    if field == "elev_med" and "h1" in levels:
        base = levels["h1"]
    if base is None:
        return None
    d = base.copy()
    d["valid_km2"] = d["land_km2"] * d["elev_valid"]
    if field == "density":
        return float(d["pop"].sum() / d["land_km2"].sum())
    if field == "elev_med":
        m = d["elev_med"].notna() & (d["valid_km2"] > 0)
        return _weighted_median(d.loc[m, "elev_med"].to_numpy(float), d.loc[m, "valid_km2"].to_numpy(float))
    wcol = WEIGHTS[field]
    m = d[field].notna() & d[wcol].notna() & (d[wcol] > 0)
    w = d.loc[m, wcol]
    return float((d.loc[m, field] * w).sum() / w.sum())


def build_stats(levels: dict[str, pd.DataFrame], layers: list[dict]) -> dict:
    out = {}
    for layer in layers:
        f = layer["field"]
        per = {}
        for level in layer["levels"]:
            if level in levels and f in levels[level].columns:
                per[level] = layer_stats(levels[level], f, level, national(f, level, levels),
                                         layer["source"])
        out[layer["id"]] = per
    return out


def stats(levels: dict[str, pd.DataFrame] | None = None) -> Path:
    levels = levels or {L: load_level(L) for L in config.LEVELS}
    return _write_json(config.SITE_DATA / "stats.json", build_stats(levels, contract()["layers"]))


# ---------------------------------------------------------------- search

def _bbox(geom) -> list[float]:
    w, s, e, n = geom.bounds
    return [round(w, 4), round(s, 4), round(e, 4), round(n, 4)]


def build_search(admin: dict[str, gpd.GeoDataFrame], aliases: dict[str, list[str]],
                 woonplaatsen: list[dict] | None = None) -> list[dict]:
    """Search entries for admin units (gm first) plus optional woonplaatsen.

    Aliases are keyed by official name and attached to every entry with that
    name; an alias key that matches no gm entry is an error (likely a typo).
    """
    gm_names = set(admin["gm"]["name"]) if "gm" in admin else set()
    missing = sorted(k for k in aliases if k not in gm_names)
    if missing:
        raise ValueError(f"aliases.json keys match no gemeente: {missing}")
    entries = []
    for level in config.LEVELS_ADMIN:
        if level not in admin:
            continue
        df = admin[level]
        for rid, name, gm_name, geom in zip(df["id"], df["name"], df["gm_name"], df.geometry):
            if not name or geom is None or geom.is_empty:
                continue
            entries.append({
                "id": rid, "level": level, "name": name, "alt": list(aliases.get(name, [])),
                "bbox": _bbox(geom), "gm_name": None if level == "gm" else gm_name,
            })
    for wp in woonplaatsen or []:
        entries.append({**wp, "alt": list(aliases.get(wp["name"], []))})
    return entries


def _bag_pages() -> list[Path]:
    """Download BAG woonplaatsen in pages to data/raw (cached, in the manifest)."""
    hits = requests.get(
        "https://service.pdok.nl/lv/bag/wfs/v2_0?service=WFS&version=2.0.0&request=GetFeature"
        "&typeNames=bag:woonplaats&resultType=hits", timeout=60)
    hits.raise_for_status()
    total = int(hits.text.split('numberMatched="', 1)[1].split('"', 1)[0])
    paths = []
    for start in range(0, total, BAG_PAGE):
        url = BAG_WFS.format(count=BAG_PAGE, start=start)
        dest = config.RAW / "bag_woonplaats" / f"woonplaats_{start:05d}.json"
        paths.append(download.download(url, dest, "bag_woonplaats"))
    return paths


def woonplaatsen(gm: gpd.GeoDataFrame) -> list[dict]:
    """BAG woonplaatsen with bbox and the gemeente holding a representative point."""
    try:
        paths = _bag_pages()
    except Exception as exc:  # network or service failure: search still works without them
        print(f"[export] WARNING: BAG woonplaatsen skipped ({exc})")
        return []
    rows, seen = [], set()
    for p in paths:
        for f in json.loads(p.read_text(encoding="utf-8"))["features"]:
            props = f["properties"]
            wid = props["identificatie"]
            if wid in seen or not f.get("geometry"):
                continue
            seen.add(wid)
            geom = shape(f["geometry"])
            rows.append({"id": f"WP{int(wid):04d}", "name": props["woonplaats"],
                         "bbox": _bbox(geom), "geometry": geom.representative_point()})
    if not rows:
        return []
    pts = gpd.GeoDataFrame(rows, geometry="geometry", crs=config.CRS_TILES)
    j = gpd.sjoin(pts, gm[["name", "geometry"]].rename(columns={"name": "gm_name"}),
                  how="left", predicate="within")
    j = j[~j.index.duplicated()].drop(columns="index_right")
    # Points outside the land-clipped gemeente polygons (coast, water): nearest gemeente.
    miss = j["gm_name"].isna()
    if miss.any():
        near = gpd.sjoin_nearest(
            j.loc[miss, ["geometry"]].to_crs(config.CRS_RD),
            gm[["name", "geometry"]].rename(columns={"name": "gm_name"}).to_crs(config.CRS_RD),
            how="left")
        near = near[~near.index.duplicated()]
        j.loc[miss, "gm_name"] = near["gm_name"]
    return [{"id": r["id"], "level": "wp", "name": r["name"], "bbox": r["bbox"],
             "gm_name": r["gm_name"] if isinstance(r["gm_name"], str) else None}
            for _, r in j.sort_values("name").iterrows()]


def search(admin: dict[str, gpd.GeoDataFrame] | None = None, with_woonplaatsen: bool = True) -> Path:
    admin = admin or {L: load_level(L) for L in config.LEVELS_ADMIN}
    aliases = json.loads(ALIASES_JSON.read_text(encoding="utf-8"))
    wp = woonplaatsen(admin["gm"]) if with_woonplaatsen else []
    entries = build_search(admin, aliases, wp)
    counts = pd.Series([e["level"] for e in entries]).value_counts().to_dict()
    print(f"[export] search entries: {counts}")
    return _write_json(config.SITE_DATA / "search.json", entries)


# ---------------------------------------------------------------- manifest

def build_manifest(entries: list[dict]) -> list[dict]:
    unknown = sorted({e["source_id"] for e in entries} - set(SOURCES))
    if unknown:
        raise ValueError(f"manifest sources without title/licence/year in export.SOURCES: {unknown}")
    out = []
    for e in entries:
        title, licence, year = SOURCES[e["source_id"]]
        size = e.get("files_size", e["size"])  # AHN: total of all tiles, not the index file
        out.append({"source_id": e["source_id"], "title": title, "url": e["url"],
                    "retrieved": e["retrieved"], "sha256": e["sha256"], "size": int(size),
                    "licence": licence, "year": year})
    return out


# Nabijheid voorzieningen: 2025 table, 2024 only as fallback (admin._train_distance).
NABIJ_BY_YEAR = {2025: "cbs_86270NED", 2024: "cbs_86134NED"}


def required_sources(train_year: int | None = 2025) -> set[str]:
    """Source ids the build reads: every known source, with the one Nabijheid
    table that admin.py actually used for train distance."""
    req = set(SOURCES) - set(NABIJ_BY_YEAR.values())
    req.add(NABIJ_BY_YEAR.get(train_year or 2025, NABIJ_BY_YEAR[2025]))
    return req


def check_sources(entries: list[dict], train_year: int | None = 2025) -> None:
    """Fail when a source the build reads has no manifest entry (About lists the manifest)."""
    missing = sorted(required_sources(train_year) - {e["source_id"] for e in entries})
    if missing:
        raise ValueError(f"build manifest misses sources: {missing}; re-run the step that downloads them")


def _train_year() -> int | None:
    p = config.BUILD / "admin_years.json"
    if not p.exists():
        return None
    return json.loads(p.read_text(encoding="utf-8")).get("d_train")


def normalise_paths(entries: list[dict]) -> list[dict]:
    """Make build-manifest paths repo-relative (some were recorded in worktrees)."""
    out = []
    for e in entries:
        p = str(e.get("path", ""))
        if p.startswith("/") and "/data/raw/" in p:
            e = {**e, "path": "data/raw/" + p.split("/data/raw/", 1)[1]}
        out.append(e)
    return out


def manifest() -> Path:
    entries = srcman.load()
    fixed = normalise_paths(entries)
    if fixed != entries:
        srcman.save(fixed)
    check_sources(fixed, _train_year())
    return _write_json(config.SITE_DATA / "manifest.json", build_manifest(fixed), compact=False)


# ---------------------------------------------------------------- tiles

def tile_frame(df: gpd.GeoDataFrame, level: str) -> gpd.GeoDataFrame:
    """Properties for the tiles: contract fields + common columns, rounded."""
    fields = [layer["field"] for layer in contract()["layers"] if level in layer["levels"]]
    cols = [c for c in COMMON + fields if c in df.columns]
    if level in config.LEVELS_HEX:
        cols.append("sparse")
    out = df[cols + ["geometry"]].copy()
    for c in cols:
        if c in ("sparse",) or not pd.api.types.is_numeric_dtype(out[c]):
            continue
        nd = _decimals(c)
        out[c] = out[c].round(0).astype("Int64") if nd is None else out[c].round(nd)
    if "sparse" in out.columns:
        out["sparse"] = out["sparse"].fillna(False).astype(bool)
    # Drop columns that are null everywhere (e.g. wk/bu ids at gm level).
    empty = [c for c in cols if out[c].isna().all()]
    return out.drop(columns=empty)


def write_geojsonseq(level: str, out_dir: Path | None = None, df: gpd.GeoDataFrame | None = None) -> Path:
    out_dir = Path(out_dir or config.BUILD / "tiles")
    out_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / f"{level}.geojsonseq"
    frame = tile_frame(load_level(level) if df is None else df, level)
    frame = frame.to_crs(config.CRS_TILES)
    if path.exists():
        path.unlink()
    frame.to_file(path, driver="GeoJSONSeq", engine="pyogrio", COORDINATE_PRECISION=6, RS="NO")
    return path


def tippecanoe_args(level: str, src: Path, out: Path) -> list[str]:
    """One tippecanoe run per source-layer.

    Per-layer `minzoom`/`maxzoom` inside a `-L` JSON spec are ignored by
    tippecanoe 2.79 (every layer lands at every zoom), so each level gets its
    own run with `-Z/-z` and the runs are merged with tile-join.
    """
    lo, hi = ZOOMS[level]
    args = [
        "tippecanoe", "-o", str(out), "--force", "--quiet", f"-Z{lo}", f"-z{hi}", "-l", level,
        "-r1",  # never thin features by zoom
        "--no-feature-limit", "--no-tile-size-limit",  # never drop features (holes)
        "--no-tiny-polygon-reduction",
    ]
    if level in config.LEVELS_HEX:
        # Every hex vertex is shared with a neighbour: hexes stay exact.
        args.append("--no-simplification-of-shared-nodes")
    else:
        # Simplify shared admin borders identically on both sides: no gaps.
        args.append("--detect-shared-borders")
    return args + [str(src)]


def tile_join_args(parts: list[Path], out: Path) -> list[str]:
    return ["tile-join", "-o", str(out), "--force", "--quiet", "--no-tile-size-limit",
            "-n", "Nederhex", "-N", "Nederhex levels h81 h9 h1 gm wk bu",
            "-A", "CBS, Kadaster, AHN, Leefbaarometer (BZK)", *map(str, parts)]


def tiles() -> Path:
    with tempfile.TemporaryDirectory(prefix="nederhex-tiles-") as tmp:
        tmp = Path(tmp)
        parts, procs = [], []
        for level in config.LEVELS:
            src = write_geojsonseq(level, tmp)
            out = tmp / f"{level}.pmtiles"
            parts.append(out)
            procs.append((level, subprocess.Popen(tippecanoe_args(level, src, out))))
        for level, proc in procs:
            if proc.wait() != 0:
                raise RuntimeError(f"tippecanoe failed for {level}")
        PMTILES.parent.mkdir(parents=True, exist_ok=True)
        # tile-join warns about the differing per-layer maxzooms; expected.
        subprocess.run(tile_join_args(parts, PMTILES), check=True, stderr=subprocess.DEVNULL)
    print(f"[export] {PMTILES.relative_to(config.REPO)}: {PMTILES.stat().st_size / 1e6:.1f} MB")
    return PMTILES


def copy_layers() -> Path:
    dest = config.SITE_DATA / "layers.json"
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(config.LAYERS_JSON, dest)
    return dest


# ---------------------------------------------------------------- cli

def run(args=None) -> int:
    levels = {L: load_level(L) for L in config.LEVELS}
    copy_layers()
    print(f"[export] {stats(levels).relative_to(config.REPO)}")
    admin = {L: levels[L] for L in config.LEVELS_ADMIN}
    print(f"[export] {search(admin, with_woonplaatsen=not getattr(args, 'no_woonplaatsen', False)).relative_to(config.REPO)}")
    print(f"[export] {manifest().relative_to(config.REPO)}")
    if not getattr(args, "skip_tiles", False):
        tiles()
    return 0


def register(subparsers) -> None:
    p = subparsers.add_parser("export", help="write PMTiles, stats, search and manifest to site/public/data")
    p.add_argument("--skip-tiles", action="store_true", help="only write the JSON files")
    p.add_argument("--no-woonplaatsen", action="store_true", help="do not fetch BAG woonplaatsen")
    p.set_defaults(func=run)
