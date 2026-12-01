"""Streaming downloads with sha256 and manifest recording."""

import hashlib
from pathlib import Path

import requests

from . import manifest

CHUNK = 1 << 20


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(CHUNK), b""):
            h.update(chunk)
    return h.hexdigest()


def download(url: str, dest: Path, source_id: str) -> Path:
    """Download url to dest unless it exists; record it in the manifest. Returns dest."""
    dest = Path(dest)
    if not dest.exists():
        dest.parent.mkdir(parents=True, exist_ok=True)
        part = dest.with_name(dest.name + ".part")
        with requests.get(url, stream=True, timeout=60) as r:
            r.raise_for_status()
            with open(part, "wb") as f:
                for chunk in r.iter_content(CHUNK):
                    f.write(chunk)
        part.replace(dest)
    else:
        size = dest.stat().st_size
        for e in manifest.load():
            if e["source_id"] == source_id and e["size"] == size and e["url"] == url and Path(e["path"]).name == dest.name:
                return dest  # already recorded; skip rehashing large files
    digest = sha256_file(dest)
    manifest.record(source_id, url, dest, digest, dest.stat().st_size)
    return dest
