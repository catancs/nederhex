"""Binary packing for the split data export (see export.py for the layout).

- Values: Uint16 little-endian (Uint32 via `quantise32` where Uint16 cannot
  hold the range at the resolution, null 4294967295), `NULL` (65535) for a missing value, value =
  offset + code * step. `quantise` puts the offset on the resolution grid, so
  with step == resolution the decoded value equals the value rounded to that
  resolution. When the range needs more than `MAX_CODE` steps, the step is
  widened to the smallest whole multiple of the resolution that fits; the
  error is then at most step / 2.
- Ids: Int16 little-endian (q, r) pairs, feature index = position.
- Bitsets: little bit order, bit i = byte[i >> 3] & (1 << (i & 7)).
"""

import hashlib
import math
from pathlib import Path

import numpy as np

NULL = 65535
MAX_CODE = 65534
NULL32 = 4294967295
MAX_CODE32 = 4294967294


def _clean(x: float) -> float:
    """Drop float noise such as 0.30000000000000004 from offsets and steps."""
    return float(f"{x:.12g}")


def quantise(values: np.ndarray, resolution: float) -> tuple[np.ndarray, float, float]:
    """Uint16 codes (NULL = 65535)."""
    return _quantise(values, resolution, MAX_CODE, NULL, "<u2")


def quantise32(values: np.ndarray, resolution: float) -> tuple[np.ndarray, float, float]:
    """Uint32 codes (NULL32 = 4294967295), for ranges Uint16 cannot hold at
    the resolution (index.json `"type": "u32"`)."""
    return _quantise(values, resolution, MAX_CODE32, NULL32, "<u4")


def _quantise(values, resolution: float, max_code: int, null: int, dtype: str):
    v = np.asarray(values, dtype="float64")
    ok = np.isfinite(v)
    codes = np.full(v.shape, null, dtype=dtype)
    if not ok.any():
        return codes, 0.0, _clean(resolution)
    # Values in resolution units. Multiply by an integer scale where there is
    # one (0.1 -> 10), as np.round(v, decimals) does, so ties round the same way.
    scale = 1.0 / resolution
    grid = v[ok] * round(scale) if abs(scale - round(scale)) < 1e-9 else v[ok] / resolution
    lo = math.floor(round(float(grid.min()), 6))
    span = float(grid.max()) - lo
    k = max(1, math.ceil(round(span / max_code, 9)))
    # k == 1: round before shifting, so ties round as np.round(v, decimals).
    c = np.round(grid) - lo if k == 1 else np.round((grid - lo) / k)
    c = np.clip(c, 0, max_code)
    codes[ok] = c.astype(dtype)
    return codes, _clean(lo * resolution), _clean(k * resolution)


def dequantise(codes: np.ndarray, offset: float, step: float) -> np.ndarray:
    c = np.asarray(codes)
    out = offset + c.astype("float64") * step
    out[c == (NULL32 if c.dtype.itemsize == 4 else NULL)] = np.nan
    return out


def encode_ids(q: np.ndarray, r: np.ndarray) -> bytes:
    q = np.asarray(q, dtype="int64")
    r = np.asarray(r, dtype="int64")
    lim = np.iinfo(np.int16)
    if len(q) and (min(q.min(), r.min()) < lim.min or max(q.max(), r.max()) > lim.max):
        raise ValueError("hex coordinate outside Int16")
    pairs = np.empty((len(q), 2), dtype="<i2")
    pairs[:, 0], pairs[:, 1] = q, r
    return pairs.tobytes()


def decode_ids(buf: bytes) -> tuple[np.ndarray, np.ndarray]:
    pairs = np.frombuffer(buf, dtype="<i2").reshape(-1, 2)
    return pairs[:, 0].astype("int64"), pairs[:, 1].astype("int64")


def pack_bitset(flags: np.ndarray) -> bytes:
    return np.packbits(np.asarray(flags, dtype=bool), bitorder="little").tobytes()


def unpack_bitset(buf: bytes, n: int) -> np.ndarray:
    bits = np.unpackbits(np.frombuffer(buf, dtype=np.uint8), bitorder="little")
    return bits[:n].astype(bool)


def tree_hash(root: Path, overrides: dict[str, bytes] | None = None) -> str:
    """sha256 over every file below root (sorted relative paths, each as
    path, NUL, length, NUL, content); `overrides` replaces a file's content."""
    overrides = overrides or {}
    h = hashlib.sha256()
    for p in sorted(root.rglob("*"), key=lambda p: p.relative_to(root).as_posix()):
        if not p.is_file():
            continue
        rel = p.relative_to(root).as_posix()
        data = overrides.get(rel, p.read_bytes())
        h.update(rel.encode() + b"\0" + str(len(data)).encode() + b"\0")
        h.update(data)
    return h.hexdigest()
