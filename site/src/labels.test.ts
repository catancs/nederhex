import { describe, expect, it } from "vitest";
import { labelExpression } from "./labels";

describe("labelExpression", () => {
  it("uses the curated OpenMapTiles English name, not the raw name:en tag", () => {
    // name:en is freely editable in OpenStreetMap and was vandalised for Hellevoetsluis ("kazakshtan");
    // name_en is computed by OpenMapTiles and stayed correct
    const expr = JSON.stringify(labelExpression("en"));
    expect(expr).toContain('"name_en"');
    expect(expr).not.toContain('"name:en"');
  });

  it("keeps Dutch names for NL, with the local name as fallback", () => {
    expect(labelExpression("nl")).toEqual(["coalesce", ["get", "name:nl"], ["get", "name"]]);
  });
});
