import json

import numpy as np
import pandas as pd

from nederhex import leefbaarometer as lbm

# A point near central Amsterdam in EPSG:3035; all test cells share it so they land in one hex.
X3035, Y3035 = 3_973_000.0, 3_257_000.0


def _pop_cells(ids, pops):
    return pd.DataFrame({"id": ids, "x3035": X3035, "y3035": Y3035, "pop": pops})


def test_lbm_pop_weighted():
    scores = pd.DataFrame({"id": ["E1210N4870", "E1211N4870"], "lbm": [4.0, 5.0]})
    pop = _pop_cells(["E1210N4870", "E1211N4870"], [10.0, 30.0])
    out = lbm.hex_scores(scores, pop, "h1")
    assert list(out.columns) == ["id", "lbm"]
    assert len(out) == 1
    assert out["lbm"].iloc[0] == 4.75


def test_lbm_hex_ignores_cells_without_pop_or_score():
    scores = pd.DataFrame({"id": ["E1210N4870", "E1211N4870", "E1212N4870"], "lbm": [4.0, 5.0, np.nan]})
    pop = _pop_cells(["E1210N4870", "E1211N4870", "E1212N4870", "E1213N4870"], [10.0, np.nan, 50.0, 99.0])
    out = lbm.hex_scores(scores, pop, "h1")
    assert out["lbm"].iloc[0] == 4.0


def test_lbm_unmatched_codes_null():
    area = pd.DataFrame({"code": ["BU00140000", "BU99990000"], "lbm": [4.2, 3.9]})
    out, n_unmatched = lbm.admin_scores(area, ["BU00140000", "BU00140001"])
    assert list(out.columns) == ["id", "lbm"]
    by_id = out.set_index("id")["lbm"]
    assert by_id["BU00140000"] == 4.2
    assert np.isnan(by_id["BU00140001"])
    assert n_unmatched == 1
    assert len(out) == 2  # LBM-only codes are not added


def test_class_breaks_shape():
    assert len(lbm.CLASS_BREAKS) == 8
    assert lbm.CLASS_BREAKS == sorted(lbm.CLASS_BREAKS)
    assert len(lbm.CLASS_LABELS) == len(lbm.CLASS_BREAKS) + 1
    assert lbm.CLASS_LABELS[0]["nl"] == "Zeer onvoldoende"
    assert lbm.CLASS_LABELS[-1]["nl"] == "Uitstekend"
    for lab in lbm.CLASS_LABELS:
        assert lab["nl"] and lab["en"]


def test_write_breaks_only_touches_lbm(tmp_path):
    doc = {
        "version": 1,
        "layers": [
            {"id": "elev_med", "scale": "fixed", "breaks": [0, 1]},
            {"id": "lbm", "scale": "fixed", "breaks": None},
        ],
    }
    p = tmp_path / "layers.json"
    p.write_text(json.dumps(doc, indent=2) + "\n", encoding="utf-8")
    assert lbm.write_breaks(p) is True
    out = json.loads(p.read_text(encoding="utf-8"))
    assert out["layers"][0] == doc["layers"][0]
    entry = out["layers"][1]
    assert entry["scale"] == "fixed"
    assert entry["breaks"] == lbm.CLASS_BREAKS
    assert entry["class_labels"] == lbm.CLASS_LABELS
    assert lbm.write_breaks(p) is False  # idempotent
