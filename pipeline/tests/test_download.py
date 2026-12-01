import hashlib

from nederhex import config, download, manifest


class FakeResp:
    def __init__(self, body):
        self.body = body

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def raise_for_status(self):
        pass

    def iter_content(self, n):
        yield self.body


def test_download_records_and_skips(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "MANIFEST_JSON", tmp_path / "build" / "manifest.json")
    calls = []

    def fake_get(url, **kw):
        calls.append(url)
        return FakeResp(b"hello")

    monkeypatch.setattr(download.requests, "get", fake_get)
    dest = tmp_path / "raw" / "f.bin"
    assert download.download("http://x/f.bin", dest, "src") == dest
    assert dest.read_bytes() == b"hello"
    download.download("http://x/f.bin", dest, "src")
    assert calls == ["http://x/f.bin"]
    entries = manifest.load()
    assert len(entries) == 1
    e = entries[0]
    assert e["source_id"] == "src" and e["size"] == 5
    assert e["sha256"] == hashlib.sha256(b"hello").hexdigest()
    assert not (tmp_path / "raw" / "f.bin.part").exists()
