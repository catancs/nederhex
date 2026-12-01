"""Leefbaarometer 3.0, meting 2024 (research report 05, section A). Licence CC0.

Value used: column `lbm` of the "Leefbaarometer-scores" CSVs, the overall (total) liveability
score on the absolute LBM 3.0 scale (2024 grid cells range about 3.2 to 5.0, national mean
about 4.17). Not `afw`, which is the deviation from the 2018 national mean, and not the
dimension scores `fys, onv, soc, vrz, won`. Rows with `jaar == 2024` only.

Admin levels: LBM's own gemeente/wijk/buurt tables, joined by CBS code to the 2025 code
lists in data/build/admin_{gm,wk,bu}.parquet. LBM 2024 uses its own boundary vintage, so
2025 codes without an LBM row stay null (never 0) and the count is printed.

Hex levels: LBM `grid_id` uses the CBS 100 m naming (`E####N####`, RD lower-left corner in
hectometres, checked: same ids as cbs_vk100), so cells are joined by id to the 2025 100 m
population (suppressed cells gap-filled from the 500 m totals, as in gridstats) and averaged
per hex weighted by population. Cells without population or without a score carry no weight.
"""

import json
import zipfile
from pathlib import Path

import pandas as pd

from . import gridstats, hexgrid
from .config import BUILD, LAYERS_JSON, LEVELS_ADMIN, LEVELS_HEX, RAW
from .download import download

YEAR = 2024
URL = "https://www.leefbaarometer.nl/resources/open-data-leefbaarometer-meting-2024.zip"
SOURCE_ID = "lbm_2024"
ZIP = RAW / "open-data-leefbaarometer-meting-2024.zip"
DIR = RAW / "lbm2024"
ZIP_FOLDER = "Leefbaarometer 3.0 - Meting 2024 - open data"
CSV = {
    "gm": "Leefbaarometer-scores gemeenten 2002-2024.csv",
    "wk": "Leefbaarometer-scores wijken 2002-2024.csv",
    "bu": "Leefbaarometer-scores buurten 2002-2024.csv",
    "grid": "Leefbaarometer-scores grids 2002-2024.csv",
}

# Official LBM 3.0 classes: Tabel 7.1 "Verdeling huishoudens over LBM 3.0-klassen" (p. 91) in
# "Instrumentontwikkeling Leefbaarometer 3.0" (Leidelmeijer et al., 2021),
# https://www.leefbaarometer.nl/resources/LBM3Instrumentontwikkeling.pdf
# Breaks are the class boundaries between the nine classes (score < 3.67 is "Zeer onvoldoende",
# score >= 4.27 is "Uitstekend"). The 2024 open data uses the same LBM 3.0 scale.
CLASS_BREAKS: list[float] = [3.67, 3.74, 3.81, 3.93, 3.99, 4.11, 4.19, 4.27]
# Dutch names as on https://www.leefbaarometer.nl/page/FAQ (legend /resources/waardering.png).
CLASS_LABELS: list[dict[str, str]] = [
    {"nl": "Zeer onvoldoende", "en": "Very poor"},
    {"nl": "Ruim onvoldoende", "en": "Poor"},
    {"nl": "Onvoldoende", "en": "Insufficient"},
    {"nl": "Zwak", "en": "Weak"},
    {"nl": "Voldoende", "en": "Sufficient"},
    {"nl": "Ruim voldoende", "en": "More than sufficient"},
    {"nl": "Goed", "en": "Good"},
    {"nl": "Zeer goed", "en": "Very good"},
    {"nl": "Uitstekend", "en": "Excellent"},
]


def fetch() -> None:
    """Download the 2024 open data zip (manifest-recorded) and extract the score CSVs."""
    download(URL, ZIP, SOURCE_ID)
    DIR.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(ZIP) as z:
        for name in CSV.values():
            dest = DIR / name
            if not dest.exists():
                part = dest.with_name(dest.name + ".part")
                with z.open(f"{ZIP_FOLDER}/{name}") as src, open(part, "wb") as out:
                    while chunk := src.read(1 << 20):
                        out.write(chunk)
                part.replace(dest)


def read_scores(kind: str, year: int = YEAR) -> pd.DataFrame:
    """`code, lbm` for one LBM table (`gm`, `wk`, `bu` or `grid`) and year."""
    code_col = "grid_id" if kind == "grid" else f"{kind}_code"
    df = pd.read_csv(DIR / CSV[kind], usecols=[code_col, "jaar", "lbm"], engine="pyarrow")
    df = df[df["jaar"] == year]
    df = df.rename(columns={code_col: "code"})[["code", "lbm"]]
    df["lbm"] = pd.to_numeric(df["lbm"], errors="coerce").astype("float64")
    if df["code"].duplicated().any():
        raise ValueError(f"duplicate {kind} codes in LBM {year}")
    return df.reset_index(drop=True)


def hex_scores(scores: pd.DataFrame, pop_cells: pd.DataFrame, level: str) -> pd.DataFrame:
    """Population-weighted mean LBM per hex.

    `scores`: `id, lbm` per 100 m cell; `pop_cells`: `id, x3035, y3035, pop`.
    """
    df = pop_cells[["id", "x3035", "y3035", "pop"]].merge(scores[["id", "lbm"]], on="id", how="inner")
    w = df["pop"].astype("float64")
    v = df["lbm"].astype("float64")
    ok = v.notna() & w.notna() & (w > 0)
    df = df[ok]
    keys = hexgrid.assign(df["x3035"].to_numpy(), df["y3035"].to_numpy(), level)
    g = pd.DataFrame({"id": keys, "vw": v[ok].to_numpy() * w[ok].to_numpy(), "w": w[ok].to_numpy()})
    g = g.groupby("id")[["vw", "w"]].sum()
    out = (g["vw"] / g["w"]).rename("lbm").reset_index()
    return out.sort_values("id", ignore_index=True)[["id", "lbm"]]


def admin_scores(area: pd.DataFrame, codes) -> tuple[pd.DataFrame, int]:
    """LBM area scores (`code, lbm`) on the given CBS code list. Returns (`id, lbm`, n unmatched)."""
    ids = pd.Index(list(codes), name="id")
    s = area.set_index("code")["lbm"].astype("float64").reindex(ids)
    out = s.rename("lbm").reset_index()
    n_unmatched = int((~ids.isin(area["code"])).sum())
    return out, n_unmatched


def write_breaks(path: Path = LAYERS_JSON) -> bool:
    """Set `scale`, `breaks` and `class_labels` on the `lbm` layer entry. Returns True if changed."""
    path = Path(path)
    doc = json.loads(path.read_text(encoding="utf-8"))
    entry = next(l for l in doc["layers"] if l["id"] == "lbm")
    want = {"scale": "fixed", "breaks": CLASS_BREAKS, "class_labels": CLASS_LABELS}
    if all(entry.get(k) == v for k, v in want.items()):
        return False
    entry.update(want)
    path.write_text(json.dumps(doc, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return True


def population_cells() -> pd.DataFrame:
    """2025 100 m cells with gap-filled population: `id, x3035, y3035, pop` (no synthetic rows)."""
    pop = gridstats.POP
    c100 = gridstats.load_cells(2025, 100, [pop])
    c500 = gridstats.load_cells(2025, 500, [pop])
    filled = gridstats.fill_suppressed_counts(c100, c500, [pop])
    filled = filled[~filled["synthetic"]]
    return filled.rename(columns={pop: "pop"})[["id", "x3035", "y3035", "pop"]]


def build() -> None:
    """Write data/build/lbm_{level}.parquet (`id, lbm`) for all six levels."""
    fetch()
    BUILD.mkdir(parents=True, exist_ok=True)

    for level in LEVELS_ADMIN:
        codes = pd.read_parquet(BUILD / f"admin_{level}.parquet", columns=["id"])["id"]
        area = read_scores(level)
        out, n_unmatched = admin_scores(area, codes)
        n = len(out)
        n_lbm_only = int((~area["code"].isin(codes)).sum())
        print(
            f"[lbm] {level}: matched {n - n_unmatched:,}/{n:,} 2025 codes ({(n - n_unmatched) / n:.1%}); "
            f"unmatched (null) {n_unmatched:,}; LBM {YEAR} codes not in 2025 list {n_lbm_only:,}; "
            f"non-null {out['lbm'].notna().mean():.1%}"
        )
        path = BUILD / f"lbm_{level}.parquet"
        out.to_parquet(path, index=False)
        print(f"[lbm] wrote {path}")

    grid = read_scores("grid").rename(columns={"code": "id"})
    cells = population_cells()
    populated = cells[cells["pop"] > 0]
    in_lbm = populated["id"].isin(grid["id"])
    pop_cov = populated.loc[in_lbm, "pop"].sum() / populated["pop"].sum()
    lbm_in_cbs = grid["id"].isin(cells["id"]).mean()
    print(
        f"[lbm] grid {YEAR}: {len(grid):,} LBM cells, {lbm_in_cbs:.1%} have a 2025 CBS cell; "
        f"populated CBS cells with an LBM score {in_lbm.mean():.1%} ({pop_cov:.1%} of population)"
    )
    for level in LEVELS_HEX:
        out = hex_scores(grid, cells, level)
        path = BUILD / f"lbm_{level}.parquet"
        out.to_parquet(path, index=False)
        print(f"[lbm] {level}: {len(out):,} hexes, lbm {out['lbm'].min():.2f}..{out['lbm'].max():.2f}")
        print(f"[lbm] wrote {path}")

    if write_breaks():
        print(f"[lbm] wrote class breaks to {LAYERS_JSON}")


def register(subparsers) -> None:
    p = subparsers.add_parser("lbm", help="Leefbaarometer 2024 scores per level")
    p.set_defaults(func=lambda args: build())
