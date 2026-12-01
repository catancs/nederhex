# Nederhex

A static, bilingual (NL/EN) map of the Netherlands as equal-area hexagons
(81, 9 and 1 km2), with gemeenten, wijken and buurten one toggle away. Every
value is computed from official open data (CBS, Kadaster, AHN, Leefbaarometer).

Work in progress.

## Layout

- `layers.json`: the layer contract shared by pipeline and site.
- `pipeline/`: Python data pipeline (package `nederhex`).
- `data/raw/`, `data/build/`: downloaded and intermediate data (not committed).

## Pipeline

```sh
cd pipeline
uv sync
uv run pytest -q
uv run nederhex all
```

## Licence

Code: MIT. Data: see the attribution of each source.
