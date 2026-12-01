import json

from nederhex import config

LEVELS = {"h81", "h9", "h1", "gm", "wk", "bu"}
REQUIRED = {"id", "field", "levels", "unit", "year", "source", "scale", "palette", "group", "labels"}


def load():
    return json.loads(config.LAYERS_JSON.read_text(encoding="utf-8"))


def test_layers_contract():
    doc = load()
    layers = doc["layers"]
    ids = [l["id"] for l in layers]
    assert len(ids) == len(set(ids))
    for l in layers:
        assert REQUIRED <= set(l), l["id"]
        assert set(l["levels"]) <= LEVELS, l["id"]
        assert l["levels"], l["id"]
        assert l["labels"].get("nl") and l["labels"].get("en"), l["id"]
        assert l["scale"] in {"quantile", "fixed"}, l["id"]
        assert l["palette"] in {"seq", "div"}, l["id"]
        assert l["source"] in doc["attribution"], l["id"]
        if l["scale"] == "fixed":
            assert "breaks" in l, l["id"]


def test_layers_expected_ids():
    ids = {l["id"] for l in load()["layers"]}
    expected = {
        "pop", "density", "p_0_15", "p_65plus", "hh", "hh_size", "p_single", "woz",
        "p_pre1945", "d_train", "income", "p_low40", "p_top20", "p_solar", "p_nogas",
        "elev_med", "p_below_nap", "lu_built", "lu_agri", "lu_nature", "lbm",
    }
    assert ids == expected


def test_area_only_layers():
    by_id = {l["id"]: l for l in load()["layers"]}
    for i in ("p_solar", "p_nogas"):
        assert set(by_id[i]["levels"]) == {"gm", "wk", "bu"}
    assert by_id["elev_med"]["palette"] == "div"
    assert by_id["lbm"]["palette"] == "div"
    assert by_id["elev_med"]["scale"] == "fixed"
    assert 0 in by_id["elev_med"]["breaks"]
    assert by_id["elev_med"]["breaks"][-2:] == [100, 200]


def test_attribution():
    attr = load()["attribution"]
    assert set(attr) == {"cbs", "cbs_bbg", "ahn", "lbm", "kadaster", "osm"}
    for v in attr.values():
        assert v["nl"] and v["en"]


def test_no_em_dashes():
    assert "\u2014" not in config.LAYERS_JSON.read_text(encoding="utf-8")
