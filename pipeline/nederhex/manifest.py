"""Download manifest stored at data/build/manifest.json."""

import json
from datetime import datetime, timezone
from pathlib import Path

from . import config


def _path() -> Path:
    return config.MANIFEST_JSON


def load() -> list[dict]:
    p = _path()
    if not p.exists():
        return []
    return json.loads(p.read_text(encoding="utf-8"))


def save(entries: list[dict]) -> None:
    p = _path()
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(entries, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    tmp.replace(p)


def record(source_id: str, url: str, path: Path | str, sha256: str, size: int) -> dict:
    """Add or replace the entry for (source_id, path)."""
    path = Path(path)
    try:
        rel = str(path.resolve().relative_to(config.REPO))
    except ValueError:
        rel = str(path)
    entry = {
        "source_id": source_id,
        "url": url,
        "path": rel,
        "sha256": sha256,
        "size": int(size),
        "retrieved": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
    }
    entries = [e for e in load() if not (e["source_id"] == source_id and e["path"] == rel)]
    entries.append(entry)
    save(entries)
    return entry
