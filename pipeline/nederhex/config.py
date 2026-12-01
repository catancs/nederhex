"""Shared paths, years and level constants."""

from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
RAW = REPO / "data" / "raw"
BUILD = REPO / "data" / "build"
SITE_DATA = REPO / "site" / "public" / "data"
LAYERS_JSON = REPO / "layers.json"
MANIFEST_JSON = BUILD / "manifest.json"

GEOMETRY_YEAR = 2025

# Hex levels: id -> area in km2.
LEVELS_HEX = {"h81": 81.0, "h9": 9.0, "h1": 1.0}
LEVELS_ADMIN = ("gm", "wk", "bu")
LEVELS = tuple(LEVELS_HEX) + LEVELS_ADMIN

CRS_HEX = "EPSG:3035"
CRS_RD = "EPSG:28992"
CRS_TILES = "EPSG:4326"

# NL incl. Wadden islands and Zeeland: lon 3.2..7.3 E, lat 50.7..53.6 N,
# transformed (densified edges) to EPSG:3035, plus 10 km margin, rounded
# outward to whole km.
NL_BOUNDS_3035 = (3_831_000.0, 3_058_000.0, 4_153_000.0, 3_420_000.0)

# CBS missing / secret markers are all <= this value.
CBS_SENTINEL_MAX = -99990
