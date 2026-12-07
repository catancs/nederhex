import type { ExpressionSpecification } from "maplibre-gl";

/**
 * Text for basemap place and road labels in the UI language.
 *
 * English uses `name_en`, which OpenMapTiles computes when it builds the tiles,
 * not the raw OpenStreetMap `name:en` tag: that tag is freely editable and was
 * vandalised for Hellevoetsluis ("kazakshtan") while `name_en` stayed correct.
 * Dutch keeps `name:nl` (exonyms such as "Aken" across the border), with the
 * local name as fallback.
 */
export function labelExpression(lang: string): ExpressionSpecification {
  if (lang === "nl") return ["coalesce", ["get", "name:nl"], ["get", "name"]];
  return ["coalesce", ["get", "name_en"], ["get", "name:latin"], ["get", "name"]];
}
