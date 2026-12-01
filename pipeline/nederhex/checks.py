"""Real-data invariants on data/build/level_*.parquet (spec section 9).

`uv run nederhex checks` prints one line per check and exits non-zero on any failure.
"""

import geopandas as gpd
import numpy as np
import pandas as pd

from . import build, config

POP_TOL = 0.001  # hex pop vs national grid total
KWB_POP_TOL = 0.01  # hex pop vs KWB gemeente total (different source, see below)
BU_GM_TOL = 0.01
BU_GM_SHARE = 0.95
MIN_VALUE = -1000.0
LAND_TOL = 0.005
BELOW_NAP_BAND = (25.5, 27.0)  # measured 26.2% in Task 5
ZUIDPLAS_HEX = "h9_1414_293"  # measured median -4.93 m in Task 5
ZUIDPLAS_MAX_MED = -4.0
DENSITY_SPOTS = ("Amsterdam", "Urk", "Noardeast-Fryslân", "Texel", "Vlissingen")


class _Report:
    def __init__(self):
        self.failures = 0

    def check(self, ok: bool, msg: str) -> None:
        print(f"[checks] {'OK  ' if ok else 'FAIL'} {msg}")
        if not ok:
            self.failures += 1


def _national_grid_pop() -> float:
    """National total of the CBS 2025 v1 500 m grid, the control total the hexes rest on."""
    from . import gridstats

    cells = gridstats.load_cells(2025, 500, [gridstats.POP])
    return float(cells[gridstats.POP].sum())


def run(args=None) -> int:
    r = _Report()
    levels = {}
    for level in config.LEVELS:
        path = config.BUILD / f"level_{level}.parquet"
        if not path.exists():
            r.check(False, f"{path.name} missing (run `nederhex build`)")
            continue
        levels[level] = gpd.read_parquet(path)
    if len(levels) < len(config.LEVELS):
        return 1

    # Schema: contract fields plus common columns, nothing else.
    for level, df in levels.items():
        expected = set(build.contract_fields(level)) | set(build.COMMON) | {"geometry"}
        if level in config.LEVELS_HEX:
            expected |= set(build.HEX_EXTRA)
        r.check(set(df.columns) == expected, f"{level}: columns match layer contract ({len(df):,} rows)")

    # Population totals.
    gm = levels["gm"]
    kwb = float(gm["pop"].sum())
    national = _national_grid_pop()
    for level in config.LEVELS_HEX:
        hp = float(levels[level]["pop"].sum())
        d = (hp - national) / national
        r.check(abs(d) <= POP_TOL, f"{level} pop {hp:,.0f} vs 2025 500 m grid national {national:,.0f} ({d:+.3%})")
    # KWB vs grid: KWB counts BRP residents including people without a geocodable address,
    # while the grid only counts geocoded residents, so a gap of about 0.6% is expected.
    # Not established as the sole cause: the gap (about 100,600 residents) is also of the
    # order of the 88,186 suppressed 500 m cells (0 to 4 residents each, about 1.1 per cell).
    hp = float(levels["h1"]["pop"].sum())
    d = (hp - kwb) / kwb
    r.check(
        abs(d) <= KWB_POP_TOL,
        f"h1 pop {hp:,.0f} vs KWB 2025 gemeente total {kwb:,.0f} ({d:+.3%}; expected gap, see comment)",
    )

    # Null-pop hexes by cause (informational): no grid row at all, or a grid row with
    # null pop (the 500 m parent's pop is suppressed, so gap filling had no residual).
    for level in config.LEVELS_HEX:
        df = levels[level]
        gpath = config.BUILD / f"grid_{level}.parquet"
        grid_ids = pd.read_parquet(gpath, columns=["id"])["id"] if gpath.exists() else pd.Series([], dtype=str)
        nul = df["pop"].isna()
        norow = ~df["id"].isin(grid_ids)
        print(
            f"[checks] info {level} null-pop hexes: {int((nul & norow).sum()):,} with no grid row, "
            f"{int((nul & ~norow).sum()):,} with a grid row but null pop"
        )
        sparse = df["sparse"].astype(bool)
        r.check(
            bool((sparse == nul).all()),
            f"{level} sparse hexes {int(sparse.sum()):,} of {len(df):,} ({sparse.mean():.1%}), exactly the null-pop hexes",
        )

    # Buurt sums per gemeente.
    bu_sum = levels["bu"].groupby("gm_id")["pop"].sum(min_count=1)
    gm_pop = gm.set_index("id")["pop"]
    rel = ((bu_sum.reindex(gm_pop.index) - gm_pop) / gm_pop).abs()
    share = float((rel <= BU_GM_TOL).mean())
    r.check(share >= BU_GM_SHARE, f"bu pop sums within {BU_GM_TOL:.0%} of gm pop for {share:.1%} of gemeenten")

    # No absurd negatives or infinities anywhere.
    for level, df in levels.items():
        num = df.drop(columns="geometry").select_dtypes(include="number")
        arr = num.to_numpy(dtype="float64")
        lo = np.nanmin(arr) if np.isfinite(arr).any() else np.nan
        col = num.min().idxmin()
        ok = not (arr < MIN_VALUE).any() and not np.isinf(arr).any()
        r.check(ok, f"{level}: min numeric value {lo:.2f} ({col}), no value below {MIN_VALUE:g}, no inf")

    # Land area.
    gm_land = float(gm["land_km2"].sum())
    for level in config.LEVELS_HEX:
        hl = float(levels[level]["land_km2"].sum())
        d = (hl - gm_land) / gm_land
        r.check(abs(d) <= LAND_TOL, f"{level} land {hl:,.0f} km2 vs gemeente land {gm_land:,.0f} km2 ({d:+.2%})")

    # Elevation.
    h1 = levels["h1"]
    m = h1["p_below_nap"].notna()
    w = h1.loc[m, "elev_valid"] * config.LEVELS_HEX["h1"]
    below = float((h1.loc[m, "p_below_nap"] * w).sum() / w.sum())
    lo, hi = BELOW_NAP_BAND
    r.check(lo <= below <= hi, f"national share below NAP {below:.1f}% (expected {lo} to {hi})")
    h9 = levels["h9"].set_index("id")
    med = float(h9["elev_med"].get(ZUIDPLAS_HEX, np.nan))
    r.check(med < ZUIDPLAS_MAX_MED, f"Zuidplaspolder {ZUIDPLAS_HEX} median {med:.2f} m (expected below {ZUIDPLAS_MAX_MED})")

    # Density spot values (printed; fail only when missing).
    by_name = gm.set_index("name")
    for name in DENSITY_SPOTS:
        val = by_name["density"].get(name, np.nan)
        val = float(val.iloc[0]) if isinstance(val, pd.Series) else float(val)
        r.check(np.isfinite(val), f"density {name}: {val:,.0f} per km2 land")

    print(f"[checks] {r.failures} failure(s)")
    return 1 if r.failures else 0


def register(subparsers) -> None:
    p = subparsers.add_parser("checks", help="real-data invariants on the level tables")
    p.set_defaults(func=run)
