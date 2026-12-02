import numpy as np
import pytest

from nederhex import packing


def test_roundtrip_nulls_and_sparse():
    rng = np.random.default_rng(7)
    for resolution, lo, hi in [(1.0, 0.0, 30_000.0), (0.1, -6.0, 320.0), (0.01, 1.0, 5.0), (0.001, 3.0, 5.0)]:
        v = rng.uniform(lo, hi, 5000)
        v[rng.random(5000) < 0.2] = np.nan
        codes, offset, step = packing.quantise(v, resolution)
        assert codes.dtype == np.uint16
        assert step == pytest.approx(resolution)
        back = packing.dequantise(codes, offset, step)
        nan = np.isnan(v)
        assert np.array_equal(np.isnan(back), nan)
        assert (codes[nan] == packing.NULL).all()
        assert (codes[~nan] < packing.NULL).all()
        assert np.abs(back[~nan] - v[~nan]).max() <= resolution / 2 + 1e-9
    # Sparse bitset: little bit order, bit i = byte[i >> 3] & (1 << (i & 7)).
    for n in (0, 1, 7, 8, 9, 1001):
        flags = rng.random(n) < 0.3
        buf = packing.pack_bitset(flags)
        assert len(buf) == (n + 7) // 8
        assert np.array_equal(packing.unpack_bitset(buf, n), flags)
    buf = packing.pack_bitset(np.array([False, True, False, False, False, False, False, False, True]))
    assert buf == bytes([0b10, 0b1])


def test_quantise_reproduces_old_rounding():
    # On the resolution grid the dequantised value equals round(v, decimals),
    # which is what the old tiles carried (lbm keeps 3 decimals for its breaks).
    v = np.array([3.6749, 3.6751, 4.1149, np.nan, 3.0])
    codes, offset, step = packing.quantise(v, 0.001)
    back = packing.dequantise(codes, offset, step)
    assert back[:3] == pytest.approx(np.round(v[:3], 3), abs=1e-12)
    assert back[4] == pytest.approx(3.0, abs=1e-12)
    # Ties round like np.round(v, 1) (v * 10, not v / 0.1).
    ties = np.array([0.35, 1.45, 2.675, 268.05, 0.15, 12.25, 7.85])
    codes, offset, step = packing.quantise(ties, 0.1)
    assert packing.dequantise(codes, offset, step) == pytest.approx(np.round(ties, 1), abs=1e-9)


def test_quantise_widens_step_minimally_when_range_overflows():
    v = np.array([971.0, 934_526.0, 50_000.0])
    codes, offset, step = packing.quantise(v, 1.0)
    span = 934_526.0 - 971.0
    k = int(np.ceil(span / packing.MAX_CODE))
    assert step == pytest.approx(k)
    assert (codes <= packing.MAX_CODE).all()
    assert np.abs(packing.dequantise(codes, offset, step) - v).max() <= step / 2 + 1e-9
    # One grid step narrower would not fit.
    assert span / (k - 1) > packing.MAX_CODE


def test_quantise_all_null():
    codes, offset, step = packing.quantise(np.array([np.nan, np.nan]), 0.1)
    assert (codes == packing.NULL).all()
    assert np.isnan(packing.dequantise(codes, offset, step)).all()


def test_ids_roundtrip():
    q = np.array([4146, -3, 0, 32000])
    r = np.array([863, 7, -32000, 1])
    buf = packing.encode_ids(q, r)
    assert len(buf) == 4 * len(q)
    dq, dr = packing.decode_ids(buf)
    assert dq.tolist() == q.tolist() and dr.tolist() == r.tolist()
    with pytest.raises(ValueError):
        packing.encode_ids(np.array([40000]), np.array([0]))


def test_quantise32_exact_counts():
    v = np.array([971.0, 934_526.0, np.nan, 50_000.4, 2.5])
    codes, offset, step = packing.quantise32(v, 1.0)
    assert codes.dtype == np.dtype("<u4") and step == 1.0
    assert codes[2] == packing.NULL32 == 4294967295
    back = packing.dequantise(codes, offset, step)
    assert np.isnan(back[2])
    assert back[[0, 1, 3, 4]].tolist() == np.round(v[[0, 1, 3, 4]]).tolist()
