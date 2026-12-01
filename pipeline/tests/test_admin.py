import json

import numpy as np
import pandas as pd
import pytest

from nederhex import admin


def test_strip_suffix():
    assert admin.strip_suffix("GemiddeldInkomenPerInwoner_79") == "GemiddeldInkomenPerInwoner"
    assert admin.strip_suffix("k_40HuishoudensMetLaagsteInkomen_85") == "k_40HuishoudensMetLaagsteInkomen"
    assert admin.strip_suffix("AfstandTotTreinstationsTotaal_90") == "AfstandTotTreinstationsTotaal"
    assert admin.strip_suffix("WijkenEnBuurten") == "WijkenEnBuurten"
    assert admin.strip_suffix("ID") == "ID"


def _v3_pages():
    # ODataFeed TypedDataSet shape: padded codes, suffixed keys, split over two pages.
    page1 = {
        "value": [
            {"ID": 0, "WijkenEnBuurten": "NL00      ", "SoortRegio_2": "Land      ", "AantalInwoners_5": 100},
            {"ID": 1, "WijkenEnBuurten": "GM0363    ", "SoortRegio_2": "Gemeente  ", "AantalInwoners_5": 60},
        ],
        "odata.nextLink": "https://example/next",
    }
    page2 = {
        "value": [
            {"ID": 2, "WijkenEnBuurten": "WK0363AA  ", "SoortRegio_2": "Wijk      ", "AantalInwoners_5": 40},
            {"ID": 3, "WijkenEnBuurten": "BU0363AA01", "SoortRegio_2": "Buurt     ", "AantalInwoners_5": 25},
        ]
    }
    return [page1, page2]


def test_kwb_long_to_wide():
    # v3 TypedDataSet is already one row per region over several pages; this
    # concatenates the pages, strips codes and suffixes and indexes by code.
    df = admin.kwb_to_wide(_v3_pages())
    assert list(df.index) == ["NL00", "GM0363", "WK0363AA", "BU0363AA01"]
    assert "AantalInwoners" in df.columns
    assert "AantalInwoners_5" not in df.columns
    assert df.loc["WK0363AA", "SoortRegio"] == "Wijk"
    assert df.loc["BU0363AA01", "AantalInwoners"] == 25


def _geo_fixture():
    gm = pd.DataFrame({"statcode": ["GM0001", "GM0002"], "statnaam": ["Alpha", "Beta"]})
    wk = pd.DataFrame(
        {
            "statcode": ["WK000101", "WK000102", "WK000201"],
            "statnaam": ["Wa", "Wb", "Wc"],
            "gm_code": ["GM0001", "GM0001", "GM0002"],
        }
    )
    bu = pd.DataFrame(
        {
            "statcode": ["BU00010101", "BU00010102", "BU00010201", "BU00020101", "BU00020102"],
            "statnaam": ["B1", "B2", "B3", "B4", "B5"],
            "gm_code": ["GM0001", "GM0001", "GM0001", "GM0002", "GM0002"],
        }
    )
    return gm, wk, bu


def test_admin_hierarchy():
    gm, wk, bu = _geo_fixture()
    h = admin.hierarchy(gm, wk, bu)
    assert len(h["gm"]) == 2 and len(h["wk"]) == 3 and len(h["bu"]) == 5
    b = h["bu"].set_index("id")
    assert b["wk_id"].notna().all() and b["gm_id"].notna().all()
    assert b.loc["BU00010201", "wk_id"] == "WK000102"
    assert b.loc["BU00010201", "wk_name"] == "Wb"
    assert b.loc["BU00020102", "gm_id"] == "GM0002"
    assert (h["bu"]["gm_name"].isin(["Alpha", "Beta"])).all()
    assert (b["bu_id"] == b.index).all()
    assert (b["name"] == b["bu_name"]).all()
    w = h["wk"].set_index("id")
    assert w.loc["WK000201", "gm_name"] == "Beta"
    assert w["bu_id"].isna().all()
    g = h["gm"].set_index("id")
    assert g.loc["GM0001", "name"] == "Alpha"
    assert g["wk_id"].isna().all() and g["bu_id"].isna().all()
    assert set(h["bu"]["level"]) == {"bu"}


def test_admin_hierarchy_rejects_orphan_buurt():
    gm, wk, bu = _geo_fixture()
    bu.loc[0, "statcode"] = "BU00019901"  # wijk WK000199 does not exist
    with pytest.raises(ValueError):
        admin.hierarchy(gm, wk, bu)


def _kwb_fixture(**over):
    row = {
        "AantalInwoners": 200,
        "k_0Tot15Jaar": 40,
        "k_65JaarOfOuder": 30,
        "HuishoudensTotaal": 100,
        "Eenpersoonshuishoudens": 25,
        "GemiddeldeHuishoudensgrootte": 2.0,
        "Woningvoorraad": 110,
        "GemiddeldeWOZWaardeVanWoningen": 350,
        "WoningenMetZonnestroom": 33,
        "AardgasvrijeWoningen": 12,
        "OppervlakteLand": 12345,
    }
    row.update(over)
    return pd.DataFrame([row], index=pd.Index(["BU00010101"], name="code"))


def test_admin_sentinels_null():
    out = admin.kwb_fields(_kwb_fixture(GemiddeldeWOZWaardeVanWoningen=-99997, AantalInwoners=-99997))
    assert np.isnan(out.loc["BU00010101", "woz"])
    assert np.isnan(out.loc["BU00010101", "pop"])
    assert np.isnan(out.loc["BU00010101", "p_0_15"])
    assert not (out.select_dtypes("number") <= -99990).any().any()


def test_derived_shares_and_zero_denominators():
    out = admin.kwb_fields(_kwb_fixture())
    r = out.loc["BU00010101"]
    assert r["p_0_15"] == pytest.approx(20.0)
    assert r["p_65plus"] == pytest.approx(15.0)
    assert r["p_single"] == pytest.approx(25.0)
    assert r["n_0_15"] == 40 and r["n_single"] == 25
    zero = admin.kwb_fields(_kwb_fixture(AantalInwoners=0, HuishoudensTotaal=0, k_0Tot15Jaar=0, Eenpersoonshuishoudens=0))
    z = zero.loc["BU00010101"]
    assert np.isnan(z["p_0_15"]) and np.isnan(z["p_single"])
    assert not np.isinf(zero.select_dtypes("number").to_numpy(dtype=float)).any()


def test_land_km2_from_hectares():
    out = admin.kwb_fields(_kwb_fixture(OppervlakteLand=12345))
    assert out.loc["BU00010101", "land_km2"] == pytest.approx(123.45)


def test_parse_income_sheet():
    rows = [
        ("Tabel 2",),
        ("title",),
        (None, None, None, "Aantal", "Gestandaardiseerd inkomen", None),
        (None, None, None, "huishoudens", "Gemiddeld", "Mediaan"),
        ("Regiocode", "Regionaam", "Verslagjaar"),
        (None, None, None, "x 1000", "x 1000 euro"),
        ("NL01", "Nederland", 2011, 7347.6, 25.6, 22.8),
        ("NL01", "Nederland", 2023, 8000.0, 40.1, 35.0),
        ("NL01", "Nederland", "2024*", 8100.0, 42.0, 36.0),
        ("BU00010101", "B1", 2023, 0.3, ".", "."),
        ("BU00010102", "B2", 2023, 1.0, 31.5, 30.0),
        ("WK000101  ", "Wa", 2023, 1.3, 33.0, 31.0),
    ]
    s = admin.parse_income_sheet(rows, year=2023)
    assert s.loc["NL01"] == pytest.approx(40.1)
    assert np.isnan(s.loc["BU00010101"])
    assert s.loc["BU00010102"] == pytest.approx(31.5)
    assert s.loc["WK000101"] == pytest.approx(33.0)
    assert len(s) == 4


def test_parse_income_sheet_rejects_layout_change():
    rows = [
        (None, None, None, "Aantal", "Besteedbaar inkomen", None),
        (None, None, None, "huishoudens", "Mediaan", None),
        ("BU00010102", "B2", 2023, 1.0, 31.5, 30.0),
    ]
    with pytest.raises(ValueError):
        admin.parse_income_sheet(rows, year=2023)


def test_cell_centroid():
    x, y = admin.cell_centroid(pd.Series(["E1210N4870", "E0136N3713"]))
    assert list(x) == [121050.0, 13650.0]
    assert list(y) == [487050.0, 371350.0]


def test_parent_500m_id():
    assert admin.parent_500m(pd.Series(["E1213N4879", "E1210N4870", "E0009N0004"])).tolist() == [
        "E1210N4875",
        "E1210N4870",
        "E0005N0000",
    ]


def test_impute_pre1945_calibrates_to_500m_parent():
    # Parent P1 has 30 pre-1945 homes; published children hold 20; the
    # residual 10 is spread over the two suppressed children, capped at 4 each
    # (a suppressed count is 0 to 4) and at the cell's homes.
    c100 = pd.DataFrame(
        {
            "crs28992res100m": ["E1210N4870", "E1211N4870", "E1212N4870", "E1213N4870", "E1220N4870"],
            "aantal_woningen": [40, 10, 3, -99997, 20],
            "aantal_woningen_bouwjaar_voor_1945": [20, -99997, -99997, -99997, -99997],
        }
    )
    c500 = pd.DataFrame(
        {
            "crs28992res500m": ["E1210N4870", "E1220N4870"],
            "aantal_woningen_bouwjaar_voor_1945": [30, -99997],
        }
    )
    out = admin.impute_pre1945(c100, c500)
    assert out.tolist()[:3] == [20.0, 4.0, 3.0]
    assert np.isnan(out.iloc[3])  # homes suppressed: cell not usable
    assert out.iloc[4] == 0.0  # parent suppressed (< 5 in all 25 cells)
    assert (out.dropna() >= 0).all()


def test_pre1945_by_buurt_sums_usable_cells():
    cells = pd.DataFrame(
        {
            "bu_id": ["BU1", "BU1", "BU1", "BU2", None],
            "aantal_woningen": [10.0, 30.0, np.nan, 20.0, 40.0],
            "n_pre1945": [5.0, 0.0, np.nan, 2.0, 40.0],
        }
    )
    out = admin.pre1945_by_buurt(cells)
    assert out.loc["BU1", "n_pre1945"] == 5 and out.loc["BU1", "homes_grid"] == 40
    assert out.loc["BU2", "n_pre1945"] == 2 and out.loc["BU2", "homes_grid"] == 20
    assert out["homes_grid"].sum() == 60


def test_rollup_sums_buurt_counts():
    bu = pd.DataFrame(
        {"wk_id": ["W1", "W1", "W2"], "gm_id": ["G1", "G1", "G1"], "n_pre1945": [5, 10, 1], "homes_grid": [10, 30, 10]},
        index=["B1", "B2", "B3"],
    )
    wk = admin.rollup(bu, "wk_id")
    assert wk.loc["W1", "n_pre1945"] == 15 and wk.loc["W1", "homes_grid"] == 40
    gm = admin.rollup(bu, "gm_id")
    assert gm.loc["G1", "homes_grid"] == 50


def test_years_sidecar_written(tmp_path, monkeypatch):
    monkeypatch.setattr(admin.config, "BUILD", tmp_path)
    admin.write_years()
    years = json.loads((tmp_path / "admin_years.json").read_text())
    assert years["income"] == 2023 and years["p_low40"] == 2023 and years["p_top20"] == 2023
    assert years["pop"] == 2025 and years["p_pre1945"] == 2025
    assert "d_train" in years
