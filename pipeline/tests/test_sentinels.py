import numpy as np
import pandas as pd

from nederhex.sentinels import clean_cbs


def test_clean_cbs():
    df = pd.DataFrame(
        {
            "a": [-99997, -99995, 0, 5],
            "b": [-99991.0, 1.5, -99990.0, -12.0],
            "name": ["x", "-99997", "z", "w"],
        }
    )
    out = clean_cbs(df)
    assert out["a"].isna().tolist() == [True, True, False, False]
    assert out["a"].iloc[2:].tolist() == [0, 5]
    assert out["b"].isna().tolist() == [True, False, True, False]
    assert out["b"].iloc[3] == -12.0  # ordinary negatives survive
    assert out["name"].tolist() == ["x", "-99997", "z", "w"]
    # input not mutated
    assert df["a"].iloc[0] == -99997


def test_clean_cbs_keeps_nan_and_returns_float():
    df = pd.DataFrame({"a": [np.nan, -99997, 3]})
    out = clean_cbs(df)
    assert out["a"].isna().sum() == 2
    assert out["a"].iloc[2] == 3
