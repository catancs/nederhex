"""CBS sentinel handling: -99997 (secret), -99995, -99991, ... become null."""

import numpy as np
import pandas as pd

from .config import CBS_SENTINEL_MAX


def clean_cbs(df: pd.DataFrame) -> pd.DataFrame:
    """Return a copy where numeric values <= -99990 are NaN. Non-numeric columns are untouched."""
    out = df.copy()
    for col in out.columns:
        s = out[col]
        if pd.api.types.is_numeric_dtype(s) and not pd.api.types.is_bool_dtype(s):
            mask = s <= CBS_SENTINEL_MAX
            if mask.any():
                out[col] = s.astype("float64").mask(mask, np.nan)
    return out
