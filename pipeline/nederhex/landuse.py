"""Land use shares and hex land share from CBS NBBG2022.

NBBG2022 (CBS Nieuw Bestand Bodemgebruik, publication file, peiljaar 2022) is
rasterised at 10 m in EPSG:28992 in 10 km windows. Every pixel gets one of six
groups (built, traffic, agri, nature, water, other); pixels with no NBBG
polygon (open sea beyond the NBBG extent, foreign land) count as water. Per
level (h81, h9, h1, gm, wk, bu) the pixels are counted per zone with
`zonal.CategoryAccumulator`, in a multiprocessing pool.

Output `data/build/lu_{level}.parquet`:
- `land_share`: non-water pixels / all pixels of the zone, 0 to 1.
- `lu_built`, `lu_traffic`, `lu_agri`, `lu_nature`, `lu_other`: % of land
  (land = all minus water); they sum to 100. NaN where a zone has no land.
- `lu_water`: % of the whole zone that is water, i.e. 100 * (1 - land_share).
"""

import multiprocessing as mp
import time
import zipfile
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import pyogrio
from pyproj import Transformer
from rasterio import features
from rasterio.transform import from_origin

from . import config, download, hexgrid
from .config import CRS_HEX, CRS_RD, LEVELS
from .zonal import CategoryAccumulator, ZoneIndex

URL = (
    "https://geodata.cbs.nl/files/Bodemgebruik/NBBG2022/"
    "CBS_Publicatiebestand_NBBG2022_v1_def_GPKG.zip"
)
SOURCE_ID = "nbbg2022"
ZIP_NAME = "CBS_Publicatiebestand_NBBG2022_v1_def_GPKG.zip"
EXTRACT_DIR = "nbbg2022"

# Column with the 2-digit NBBG detail code (categorie) in the publication gpkg.
CODE_COLUMN = "NBBG22"

GROUPS = ("built", "traffic", "agri", "nature", "water", "other")
GROUP_INDEX = {g: i for i, g in enumerate(GROUPS)}
WATER = GROUP_INDEX["water"]

# NBBG2022 detail code -> group (Productbeschrijving NBBG2022 p. 17; report 04).
CATEGORY_MAP: dict[int | str, str] = {
    # 1 Verkeersterrein
    10: "traffic",  # spoorterrein
    11: "traffic",  # hoofdweg
    12: "traffic",  # vliegveld
    13: "traffic",  # metro / sneltram
    # 2 Bebouwd terrein
    20: "built",  # woonterrein
    21: "built",  # detailhandel en horeca
    22: "built",  # openbare voorziening
    23: "built",  # sociaal-culturele voorziening
    24: "built",  # bedrijfsterrein
    # 3 Semi-bebouwd terrein
    30: "built",  # stortplaats
    32: "built",  # begraafplaats
    33: "built",  # delfstofwinplaats
    34: "built",  # bouwterrein
    35: "built",  # semi-verhard overig terrein
    36: "built",  # zonnepark
    # 4 Recreatieterrein
    40: "built",  # park en plantsoen (stedelijk groen)
    41: "built",  # sportterrein
    42: "built",  # volkstuin
    43: "built",  # dagrecreatief terrein
    44: "built",  # verblijfsrecreatief terrein
    # 5 Agrarisch terrein
    50: "agri",  # glastuinbouw
    51: "agri",  # overig agrarisch terrein
    52: "agri",  # akker en meerjarige teelt
    53: "agri",  # agrarisch grasland
    # 6 Bos en open natuurlijk terrein
    60: "nature",  # bos
    61: "nature",  # open droog natuurlijk terrein
    62: "nature",  # open nat natuurlijk terrein
    # 7 Binnenwater
    70: "water",  # IJsselmeer en Markermeer
    71: "water",  # afgesloten zeearm
    72: "water",  # Rijn en Maas
    73: "water",  # randmeer
    74: "water",  # spaarbekken
    75: "water",  # recreatief binnenwater
    76: "water",  # binnenwater voor delfstofwinning
    77: "water",  # vloei- en slibveld
    78: "water",  # overig binnenwater
    # 8 Buitenwater
    80: "water",  # Waddenzee, Eems en Dollard
    81: "water",  # Oosterschelde
    82: "water",  # Westerschelde
    83: "water",  # Noordzee
    # 9 Buitenland (foreign territory inside the NBBG extent; see OUTSIDE_NL_CODES)
    90: "other",
}

# Codes rasterised like "no polygon" (so as water / not NL land): foreign land
# must not count towards hex land area, since every count we divide by land
# (population, homes) covers the Netherlands only.
OUTSIDE_NL_CODES = frozenset({90})

LU_COLUMNS = ["lu_built", "lu_traffic", "lu_agri", "lu_nature", "lu_water", "lu_other"]
OUT_COLUMNS = ["id", *LU_COLUMNS, "land_share"]

RES = 10.0
WINDOW_M = 10_000


def _code_key(v) -> int | str:
    try:
        return int(v)
    except (TypeError, ValueError):
        return str(v)


def group_codes(codes) -> np.ndarray:
    """uint8 group index per NBBG code; KeyError on a code not in CATEGORY_MAP."""
    lut: dict = {}
    out = np.empty(len(codes), dtype=np.uint8)
    for i, c in enumerate(codes):
        k = lut.get(c)
        if k is None:
            k = lut[c] = GROUP_INDEX[CATEGORY_MAP[_code_key(c)]]
        out[i] = k
    return out


def rasterize_categories(gdf: gpd.GeoDataFrame, transform, shape) -> np.ndarray:
    """uint8 group raster; pixels without a polygon get the water group."""
    shape = (int(shape[0]), int(shape[1]))
    if gdf is None or len(gdf) == 0:
        return np.full(shape, WATER, dtype=np.uint8)
    codes = gdf[CODE_COLUMN].tolist()
    groups = group_codes(codes)
    outside = np.array([_code_key(c) in OUTSIDE_NL_CODES for c in codes], dtype=bool)
    # water and foreign polygons equal the fill value; skip them
    land = (groups != WATER) & ~outside
    if not land.any():
        return np.full(shape, WATER, dtype=np.uint8)
    return features.rasterize(
        zip(gdf.geometry.to_numpy()[land], groups[land].tolist()),
        out_shape=shape,
        transform=transform,
        fill=WATER,
        dtype="uint8",
    )


def new_accumulators() -> dict[str, CategoryAccumulator]:
    return {lvl: CategoryAccumulator(len(GROUPS)) for lvl in LEVELS}


def process_window(
    zone_index: ZoneIndex,
    gdf: gpd.GeoDataFrame,
    transform,
    shape,
    accs: dict[str, CategoryAccumulator] | None = None,
) -> dict[str, CategoryAccumulator]:
    """Rasterise one window and add its pixels to the per-level accumulators."""
    accs = accs if accs is not None else new_accumulators()
    cats = rasterize_categories(gdf, transform, shape)
    zones = zone_index.zones_for_window(transform, shape, CRS_RD)
    flat = cats.ravel()
    for lvl in LEVELS:
        accs[lvl].add(zones[lvl].ravel(), flat)
    return accs


def counts_frame(acc: CategoryAccumulator) -> pd.DataFrame:
    """Accumulator result with the category columns renamed to group names."""
    df = acc.result()
    return df.rename(columns={f"c{i}": g for i, g in enumerate(GROUPS)})


def shares(counts: pd.DataFrame) -> pd.DataFrame:
    """id, lu_* and land_share from per-zone group pixel counts (see module doc)."""
    total = counts["n_total"].to_numpy(dtype="float64")
    water = counts["water"].to_numpy(dtype="float64")
    land = total - water
    out = pd.DataFrame({"id": counts["id"].astype(str).to_numpy()})
    with np.errstate(divide="ignore", invalid="ignore"):
        for g in GROUPS:
            if g == "water":
                out["lu_water"] = np.where(total > 0, 100.0 * water / total, np.nan)
            else:
                v = counts[g].to_numpy(dtype="float64")
                out[f"lu_{g}"] = np.where(land > 0, 100.0 * v / land, np.nan)
        out["land_share"] = np.where(total > 0, land / total, np.nan)
    return out[OUT_COLUMNS]


def windows_rd(bounds_3035=config.NL_BOUNDS_3035, window_m: int = WINDOW_M) -> list[tuple]:
    """Window boxes (xmin, ymin, xmax, ymax) in EPSG:28992 covering every hex of
    every level that intersects bounds_3035, snapped to whole window_m."""
    pad = max(hexgrid.hex_size_for_area(a) for a in config.LEVELS_HEX.values())
    xmin, ymin, xmax, ymax = bounds_3035
    xmin, ymin, xmax, ymax = xmin - pad, ymin - pad, xmax + pad, ymax + pad
    n = 200
    ex = np.concatenate(
        [
            np.linspace(xmin, xmax, n),
            np.full(n, xmax),
            np.linspace(xmax, xmin, n),
            np.full(n, xmin),
        ]
    )
    ey = np.concatenate(
        [
            np.full(n, ymin),
            np.linspace(ymin, ymax, n),
            np.full(n, ymax),
            np.linspace(ymax, ymin, n),
        ]
    )
    rx, ry = Transformer.from_crs(CRS_HEX, CRS_RD, always_xy=True).transform(ex, ey)
    x0 = int(np.floor(rx.min() / window_m)) * window_m
    y0 = int(np.floor(ry.min() / window_m)) * window_m
    x1 = int(np.ceil(rx.max() / window_m)) * window_m
    y1 = int(np.ceil(ry.max() / window_m)) * window_m
    return [
        (x, y, x + window_m, y + window_m)
        for x in range(x0, x1, window_m)
        for y in range(y0, y1, window_m)
    ]


# ---------------------------------------------------------------- worker side

_W: dict = {}


def _init_worker(gpkg: str, layer: str, zone_index: ZoneIndex, res: float) -> None:
    _W.update(gpkg=gpkg, layer=layer, zi=zone_index, res=res)


def _read_window(gpkg: str, layer: str, win: tuple) -> gpd.GeoDataFrame:
    # No attribute `where` filter here: combined with bbox it makes GDAL scan the
    # whole layer (about 1000 s per window instead of 0.2 s). Water and foreign
    # polygons are dropped in rasterize_categories instead.
    return gpd.read_file(gpkg, layer=layer, bbox=win, engine="pyogrio", columns=[CODE_COLUMN])


def _run_chunk(wins: list[tuple]) -> dict[str, CategoryAccumulator]:
    accs = new_accumulators()
    res = _W["res"]
    for win in wins:
        xmin, ymin, xmax, ymax = win
        shape = (int(round((ymax - ymin) / res)), int(round((xmax - xmin) / res)))
        transform = from_origin(xmin, ymax, res, res)
        gdf = _read_window(_W["gpkg"], _W["layer"], win)
        process_window(_W["zi"], gdf, transform, shape, accs)
    return accs


# ---------------------------------------------------------------- driver


def fetch() -> Path:
    """Download and extract the NBBG2022 publication GeoPackage; returns the .gpkg path."""
    zpath = download.download(URL, config.RAW / ZIP_NAME, SOURCE_ID)
    dest = config.RAW / EXTRACT_DIR
    found = sorted(dest.glob("**/*.gpkg")) if dest.exists() else []
    if not found:
        dest.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(zpath) as z:
            for m in z.infolist():
                if m.filename.lower().endswith(".gpkg"):
                    z.extract(m, dest)
        found = sorted(dest.glob("**/*.gpkg"))
    if not found:
        raise FileNotFoundError(f"no .gpkg in {zpath}")
    return found[0]


def _layer(gpkg: Path) -> str:
    return str(pyogrio.list_layers(gpkg)[0][0])


def build(
    gpkg: Path | None = None,
    bu: gpd.GeoDataFrame | None = None,
    out_dir: Path | None = None,
    windows: list[tuple] | None = None,
    res: float = RES,
    processes: int | None = None,
) -> None:
    gpkg = Path(gpkg) if gpkg is not None else fetch()
    if bu is None:
        bu = gpd.read_parquet(config.BUILD / "admin_bu.parquet")
    out_dir = Path(out_dir) if out_dir is not None else config.BUILD
    windows = windows if windows is not None else windows_rd()
    processes = processes or max(1, min(8, (mp.cpu_count() or 2) - 2))
    zi = ZoneIndex(bu)
    layer = _layer(gpkg)

    n_chunks = min(len(windows), processes * 8)
    chunks = [windows[i::n_chunks] for i in range(n_chunks)]
    t0 = time.time()
    total = new_accumulators()
    ctx = mp.get_context("spawn")
    with ctx.Pool(processes, initializer=_init_worker, initargs=(str(gpkg), layer, zi, res)) as pool:
        for k, accs in enumerate(pool.imap_unordered(_run_chunk, chunks), 1):
            for lvl in LEVELS:
                total[lvl].merge(accs[lvl])
            print(f"[landuse] chunk {k}/{n_chunks} ({time.time() - t0:.0f} s)", flush=True)

    out_dir.mkdir(parents=True, exist_ok=True)
    for lvl in LEVELS:
        counts = counts_frame(total[lvl])
        n = int(counts["n_total"].sum())
        land_km2 = (n - int(counts["water"].sum())) * res * res / 1e6
        print(f"[landuse] {lvl}: {len(counts)} zones, {n} px, land {land_km2:,.0f} km2", flush=True)
        df = shares(counts)
        df.to_parquet(out_dir / f"lu_{lvl}.parquet", index=False)
    print(f"[landuse] {len(windows)} windows in {time.time() - t0:.0f} s", flush=True)


def register(subparsers) -> None:
    p = subparsers.add_parser("landuse", help="land use shares and land share from NBBG2022")
    p.add_argument("--processes", type=int, default=None)
    p.set_defaults(func=lambda args: build(processes=args.processes))
