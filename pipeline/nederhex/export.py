"""Export: versioned split data for the site.

Everything lands in `site/public/data/<hash>/`, where `<hash>` is the first
10 hex chars of sha256 over every file in that dir (sorted relative paths,
each hashed as path, NUL, length, NUL, content; index.json is hashed with its
"version" field set to ""). `site/public/data/current.json` =
`{"version": hash, "base": "data/<hash>/"}` points to it. Older hash dirs,
`nederhex.pmtiles` and the old top-level JSON files are removed. Files in a
hash dir never change, so they can be cached for a year.

Inside the hash dir (all paths in index.json are relative to it):
- `index.json`: `{version, format, levels: {level: {count, ids, sparse,
  layers: {layer: {file, offset, step}}}}, names, tiles}`. `layers` holds the
  contract layers of that level plus `homes` (not a map layer; the card's
  no-data reason for housing shares reads it).
- `hex/<level>.ids.bin`: Int16 LE (q, r) pairs; feature index = position.
- `hex/<level>.sparse.bin`: bitset, little bit order (bit i = byte[i >> 3] &
  (1 << (i & 7))), bit set = sparse hex.
- `admin/<level>.ids.json`: CBS codes in index order.
- `values/<level>/<layer>.bin`: Uint16 LE per feature in index order, 65535 =
  null, value = offset + code * step (see packing.py). The resolution is the
  rounding the old tiles used (`_decimals`), so decoded values equal the old
  tile values. Where a range does not fit 65534 steps at that resolution
  (counts at coarse levels), the file is Uint32 LE instead (null 4294967295)
  and its layer entry carries `"type": "u32"`; absent means u16.
- `names.json`: `{admin level: [[name, gm_index, wk_index, bu_index], ...],
  hex level: [[gm_index, wk_index, bu_index], ...], prov: [[code, name_nl,
  name_en], ...]}`; indices point into the admin id arrays, null where
  unknown or where the slot is the feature itself. gm rows carry a fifth
  element, prov_index into `prov` (null if the gemeente has no province in
  CBS Gebieden in Nederland 2025). `prov` is sorted by code (PV20..PV31);
  name_en equals name_nl except Friesland for Fryslân.
- `tiles/{z}/{x}/{y}.pbf`: uncompressed MVT with admin geometry only
  (source-layers gm z4-9, wk z9-12, bu z11-13; properties `id` and `i` =
  index), shared borders simplified identically on both sides; gm at z4-7 is
  coarser (`GM_LOW`).
- `stats.json`: `{layer: {level: {p2, p98, nl, bins, counts, [top, bottom],
  [sparse_count]}}}`; `stats/<layer>.json` holds exactly one layer's entry
  (index.json `"stats": "stats/{layer}.json"`), for the critical path.
  `bins` are the 31 edges of 30 equal bins over p2..p98 (values outside are
  clamped into the end bins).
- `search.json`: `[{id, level, name, alt, bbox, gm_name}]` for gm, wk, bu and
  BAG woonplaatsen (`level: "wp"`, skipped with a warning if PDOK is down).
- `manifest.json`: one row per downloaded file with title, licence and year.
- `layers.json`: copy of the repo contract.
- `files.txt`: every file in the hash dir (relative paths), for the CDN warm-up.
"""

import json
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import requests
from shapely.geometry import shape

from . import admin as admin_src
from . import config, download, hexgrid, packing
from . import manifest as srcman

N_BINS = 30
EXTREMES_MIN_POP = 10_000
EXTREMES_N = 3
ALIASES_JSON = Path(__file__).with_name("aliases.json")
# Admin tile bands (source-layer zoom ranges, no overlap zoom beyond the style
# bands gm z<9, wk 9-11.5, bu >=11.5). MapLibre overzooms z13 to the map's z14.
TILE_BANDS = {"gm": (4, 9), "wk": (9, 12), "bu": (11, 13)}
# gm at z4-7 (the opening view) gets its own coarser run: detail 512 (one unit
# per CSS pixel of a 512 px tile) and a 2 unit simplification, which keeps a
# phone's first screen of outlines near 20 KB gzipped. Shared borders are still
# simplified identically on both sides.
GM_LOW = (4, 7, ["-d9", "-D9", "--simplification=2"])
MIN_ZOOM, MAX_ZOOM = 4, 13
# Not map layers, but read by the card (no-data reason for housing shares).
EXTRA_VALUES = ["homes"]
HASH_LEN = 10
OLD_FILES = ("nederhex.pmtiles", "stats.json", "search.json", "manifest.json", "layers.json")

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
    "cbs_86059NED": ("CBS Gebieden in Nederland 2025 (86059NED)", "CC BY 4.0", "2025"),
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


def search_entries(admin: dict[str, gpd.GeoDataFrame], with_woonplaatsen: bool = True) -> list[dict]:
    aliases = json.loads(ALIASES_JSON.read_text(encoding="utf-8"))
    wp = woonplaatsen(admin["gm"]) if with_woonplaatsen else []
    entries = build_search(admin, aliases, wp)
    counts = pd.Series([e["level"] for e in entries]).value_counts().to_dict()
    print(f"[export] search entries: {counts}")
    return entries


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


def manifest_rows() -> list[dict]:
    entries = srcman.load()
    fixed = normalise_paths(entries)
    if fixed != entries:
        srcman.save(fixed)
    check_sources(fixed, _train_year())
    return build_manifest(fixed)


# ---------------------------------------------------------------- values

def resolution(field: str) -> float:
    """Quantisation grid per field: the rounding the old tiles carried."""
    nd = _decimals(field)
    return 1.0 if nd is None else 10.0 ** -nd


def value_fields(level: str, df: pd.DataFrame, layers: list[dict]) -> dict[str, str]:
    """{name in index.json: column} for one level: contract layers, then extras."""
    out = {layer["id"]: layer["field"] for layer in layers
           if level in layer["levels"] and layer["field"] in df.columns}
    for f in EXTRA_VALUES:
        if f in df.columns and f not in out:
            out[f] = f
    return out


def write_level(out: Path, level: str, df: pd.DataFrame, layers: list[dict]) -> dict:
    """Ids, sparse bitset and per-layer value files of one level, in parquet
    row order (the feature index). Returns the level's index.json entry."""
    out = Path(out)
    n = len(df)
    if level in config.LEVELS_HEX:
        parsed = [hexgrid.parse_id(i) for i in df["id"]]
        if any(p[0] != level for p in parsed):
            raise ValueError(f"{level}: hex id of another level")
        ids = f"hex/{level}.ids.bin"
        (out / "hex").mkdir(parents=True, exist_ok=True)
        (out / ids).write_bytes(packing.encode_ids(np.array([p[1] for p in parsed]),
                                                   np.array([p[2] for p in parsed])))
        sparse = f"hex/{level}.sparse.bin"
        flags = df["sparse"].fillna(False).astype(bool).to_numpy() if "sparse" in df.columns else np.zeros(n, bool)
        (out / sparse).write_bytes(packing.pack_bitset(flags))
    else:
        ids = f"admin/{level}.ids.json"
        _write_json(out / ids, [str(i) for i in df["id"]])
        sparse = None
    entry_layers = {}
    for name, field in value_fields(level, df, layers).items():
        values = pd.to_numeric(df[field], errors="coerce").to_numpy(dtype="float64")
        res = resolution(field)
        codes, offset, step = packing.quantise(values, res)
        wide = step > res * (1 + 1e-9)  # Uint16 would round beyond the display: use Uint32
        if wide:
            codes, offset, step = packing.quantise32(values, res)
        path = f"values/{level}/{name}.bin"
        (out / path).parent.mkdir(parents=True, exist_ok=True)
        (out / path).write_bytes(codes.tobytes())
        entry_layers[name] = {"file": path, "offset": offset, "step": step}
        if wide:
            entry_layers[name]["type"] = "u32"
    return {"count": n, "ids": ids, "sparse": sparse, "layers": entry_layers}


def _name(x) -> str | None:
    return x if isinstance(x, str) and x else None


# English province names where they differ from the Dutch ones.
PROV_EN = {"Fryslân": "Friesland"}


def build_names(levels: dict[str, pd.DataFrame],
                provinces: dict[str, tuple[str, str]] | None = None) -> dict:
    """Names and parent indices per level, plus the province table
    (shape in the module docstring). `provinces` maps gemeente code to
    (province code, Dutch name)."""
    provinces = provinces or {}
    prov_rows = sorted({v for v in provinces.values()})
    prov_index = {code: k for k, (code, _) in enumerate(prov_rows)}
    index = {L: {i: k for k, i in enumerate(levels[L]["id"])} for L in config.LEVELS_ADMIN if L in levels}
    out = {}
    for level in config.LEVELS:
        if level not in levels:
            continue
        df = levels[level]
        cols = []
        for parent in config.LEVELS_ADMIN:
            col = f"{parent}_id"
            if parent == level or parent not in index or col not in df.columns:
                cols.append([None] * len(df))
            else:
                cols.append([index[parent].get(x) if isinstance(x, str) else None for x in df[col]])
        rows = [list(t) for t in zip(*cols)]
        if level in config.LEVELS_ADMIN:
            rows = [[_name(n)] + r for n, r in zip(df["name"], rows)]
        if level == "gm":
            rows = [r + [prov_index.get(provinces.get(g, (None,))[0])] for r, g in zip(rows, df["id"])]
        out[level] = rows
    out["prov"] = [[code, name, PROV_EN.get(name, name)] for code, name in prov_rows]
    return out


# ---------------------------------------------------------------- tiles

def tile_runs() -> list[tuple[str, int, int, list[str]]]:
    """(level, minzoom, maxzoom, extra flags) per tippecanoe run."""
    runs = []
    for level in config.LEVELS_ADMIN:
        lo, hi = TILE_BANDS[level]
        if level == "gm":
            runs.append(("gm", GM_LOW[0], GM_LOW[1], list(GM_LOW[2])))
            runs.append(("gm", GM_LOW[1] + 1, hi, []))
        else:
            runs.append((level, lo, hi, []))
    return runs


def tippecanoe_args(level: str, lo: int, hi: int, extra: list[str], src: Path, out: Path) -> list[str]:
    """One tippecanoe run per zoom range (per-layer zooms inside `-L` are
    ignored by tippecanoe 2.79), merged with tile-join."""
    return [
        "tippecanoe", "-o", str(out), "--force", "--quiet", f"-Z{lo}", f"-z{hi}", "-l", level,
        "-r1",  # never thin features by zoom
        "--no-feature-limit", "--no-tile-size-limit",  # never drop features (holes)
        "--no-tiny-polygon-reduction",
        "--detect-shared-borders",  # simplify shared borders identically: no gaps
        *extra,
        str(src),
    ]


def admin_tiles(admin: dict[str, gpd.GeoDataFrame], out_dir: Path) -> Path:
    """Geometry-only admin tiles as an uncompressed z/x/y directory."""
    out_dir = Path(out_dir)
    with tempfile.TemporaryDirectory(prefix="nederhex-tiles-") as tmp:
        tmp = Path(tmp)
        parts, procs, srcs = [], [], {}
        for level in config.LEVELS_ADMIN:
            if level not in admin:
                continue
            df = admin[level]
            frame = gpd.GeoDataFrame({"id": df["id"].astype(str).to_numpy(),
                                      "i": np.arange(len(df), dtype="int64")},
                                     geometry=df.geometry.to_numpy(), crs=df.crs).to_crs(config.CRS_TILES)
            srcs[level] = tmp / f"{level}.geojsonseq"
            frame.to_file(srcs[level], driver="GeoJSONSeq", engine="pyogrio", COORDINATE_PRECISION=6, RS="NO")
        for level, lo, hi, extra in tile_runs():
            if level not in srcs:
                continue
            part = tmp / f"{level}_{lo}_{hi}.pmtiles"
            parts.append(part)
            procs.append((level, subprocess.Popen(tippecanoe_args(level, lo, hi, extra, srcs[level], part))))
        for level, proc in procs:
            if proc.wait() != 0:
                raise RuntimeError(f"tippecanoe failed for {level}")
        if out_dir.exists():
            shutil.rmtree(out_dir)
        # tile-join warns about the differing per-layer maxzooms; expected.
        subprocess.run(["tile-join", "-e", str(out_dir), "--force", "--quiet", "--no-tile-size-limit",
                        "--no-tile-compression", *map(str, parts)],
                       check=True, stderr=subprocess.DEVNULL)
    (out_dir / "metadata.json").unlink(missing_ok=True)
    return out_dir


# ---------------------------------------------------------------- versioned dir

def _index_bytes(index: dict) -> bytes:
    return (json.dumps(index, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n").encode()


def content_hash(root: Path) -> str:
    """Hash name of a data dir: tree hash with index.json's version blanked."""
    root = Path(root)
    index = json.loads((root / "index.json").read_text(encoding="utf-8"))
    index["version"] = ""
    return packing.tree_hash(root, {"index.json": _index_bytes(index)})[:HASH_LEN]


def _files(root: Path) -> list[str]:
    return sorted(p.relative_to(root).as_posix() for p in root.rglob("*") if p.is_file())


def _pid_alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True  # exists, owned by someone else
    except OSError:
        return False
    return True


def remove_stale_builds(site: Path) -> list[Path]:
    """Remove `.building-<pid>` dirs left by an export that crashed (its pid is
    gone, or the suffix is not a pid). A dir of a live process is kept: it may
    be a concurrent export. Returns the removed dirs."""
    removed = []
    for p in Path(site).glob(".building-*"):
        if not p.is_dir():
            continue
        suffix = p.name[len(".building-"):]
        if suffix.isdigit() and (int(suffix) == os.getpid() or _pid_alive(int(suffix))):
            continue
        shutil.rmtree(p, ignore_errors=True)
        removed.append(p)
    return removed


def write_versioned(site: Path, levels: dict[str, pd.DataFrame], layers: list[dict],
                    files: dict[str, object], tiles: bool = True,
                    provinces: dict[str, tuple[str, str]] | None = None) -> Path:
    """Write the hash dir and current.json under `site`; `files` maps extra
    file names to a JSON-able object or a Path to copy. Returns the hash dir."""
    site = Path(site)
    site.mkdir(parents=True, exist_ok=True)
    remove_stale_builds(site)
    tmp = site / f".building-{os.getpid()}"
    if tmp.exists():
        shutil.rmtree(tmp)
    tmp.mkdir()
    try:
        entries = {L: write_level(tmp, L, levels[L], layers) for L in config.LEVELS if L in levels}
        _write_json(tmp / "names.json", build_names(levels, provinces))
        for name, obj in files.items():
            if isinstance(obj, Path):
                shutil.copyfile(obj, tmp / name)
            else:
                _write_json(tmp / name, obj)
        # Per-layer stats: the site loads only the active layer's on the
        # critical path; stats.json stays for About and the extremes.
        stats_obj = files.get("stats.json")
        if isinstance(stats_obj, dict):
            for layer_id, entry in stats_obj.items():
                _write_json(tmp / "stats" / f"{layer_id}.json", entry)
        if tiles:
            admin_tiles({L: levels[L] for L in config.LEVELS_ADMIN if L in levels}, tmp / "tiles")
        index = {
            "version": "",
            "format": {
                "ids": "hex: Int16 LE (q, r) pairs; admin: JSON array of CBS codes",
                "values": "Uint16 LE, 65535 = null, value = offset + code * step; "
                          "layer type u32: Uint32 LE, 4294967295 = null",
                "bitset": "bit i = byte[i >> 3] & (1 << (i & 7)); set = sparse",
                "names": "admin: [name, gm_index, wk_index, bu_index]; gm adds prov_index; "
                         "hex: [gm_index, wk_index, bu_index]; prov: [code, name_nl, name_en]",
            },
            "levels": entries,
            "names": "names.json",
            "stats": "stats/{layer}.json",
            "tiles": {"url": "tiles/{z}/{x}/{y}.pbf", "minzoom": MIN_ZOOM, "maxzoom": MAX_ZOOM,
                      "layers": {L: list(TILE_BANDS[L]) for L in config.LEVELS_ADMIN}},
        }
        (tmp / "index.json").write_bytes(_index_bytes(index))
        listing = sorted(set(_files(tmp)) | {"files.txt"})
        (tmp / "files.txt").write_text("\n".join(listing) + "\n", encoding="utf-8")
        version = content_hash(tmp)
        index["version"] = version
        (tmp / "index.json").write_bytes(_index_bytes(index))
        final = site / version
        if final.exists():
            shutil.rmtree(final)
        tmp.rename(final)
    finally:
        if tmp.exists():
            shutil.rmtree(tmp)
    current = site / ".current.json.tmp"
    _write_json(current, {"version": version, "base": f"data/{version}/"})
    current.replace(site / "current.json")
    for p in site.iterdir():
        if p.is_dir() and p.name != version and re.fullmatch(rf"[0-9a-f]{{{HASH_LEN}}}", p.name):
            shutil.rmtree(p)
        elif p.is_file() and p.name in OLD_FILES:
            p.unlink()
    return final


# ---------------------------------------------------------------- cli

def _size_report(root: Path) -> None:
    groups: dict[str, list[int]] = {}
    for rel in _files(root):
        top = rel.split("/", 1)[0] if "/" in rel else rel
        groups.setdefault(top, []).append((root / rel).stat().st_size)
    total = sum(sum(v) for v in groups.values())
    for g, sizes in sorted(groups.items()):
        print(f"[export]   {g}: {len(sizes)} files, {sum(sizes) / 1e6:.2f} MB")
    print(f"[export]   total: {sum(len(v) for v in groups.values())} files, {total / 1e6:.2f} MB")


def run(args=None) -> int:
    levels = {L: load_level(L) for L in config.LEVELS}
    layers = contract()["layers"]
    admin = {L: levels[L] for L in config.LEVELS_ADMIN}
    provinces = admin_src.province_map()  # cached download, recorded before the manifest is read
    files = {
        "layers.json": config.LAYERS_JSON,
        "stats.json": build_stats(levels, layers),
        "search.json": search_entries(admin, with_woonplaatsen=not getattr(args, "no_woonplaatsen", False)),
        "manifest.json": manifest_rows(),
    }
    out = write_versioned(config.SITE_DATA, levels, layers, files, provinces=provinces)
    print(f"[export] {out.relative_to(config.REPO)}")
    _size_report(out)
    return 0


def register(subparsers) -> None:
    p = subparsers.add_parser("export", help="write the versioned data dir (ids, values, admin tiles, JSON) "
                                             "to site/public/data")
    p.add_argument("--no-woonplaatsen", action="store_true", help="do not fetch BAG woonplaatsen")
    p.set_defaults(func=run)
