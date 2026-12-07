import type { ExpressionSpecification } from "maplibre-gl";

/**
 * Text for basemap place and road labels in the UI language.
 *
 * English uses `name_en`, which OpenMapTiles derives from OpenStreetMap's own
 * tags, not `name:en`, which the tiles also fill from Wikidata labels. Wikidata
 * vandalism (Hellevoetsluis became "kazakshtan" on 2026-08-30, reverted on
 * 2026-09-26) lingered in the tiles' older Wikidata snapshot; `name_en` stayed correct.
 * Dutch keeps `name:nl` (exonyms such as "Aken" across the border), with the
 * local name as fallback.
 */
export function labelExpression(lang: string): ExpressionSpecification {
  if (lang === "nl") return ["coalesce", ["get", "name:nl"], ["get", "name"]];
  return ["coalesce", ["get", "name_en"], ["get", "name:latin"], ["get", "name"]];
}
