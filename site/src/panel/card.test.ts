import { describe, expect, it } from "vitest";
import v2 from "../test-fixtures/layers-v2.json";
import type { LayersFile } from "../types";
import { cardModel, noDataReason } from "./card";

const contract = v2 as unknown as LayersFile;
const layer = (id: string) => contract.layers.find((l) => l.id === id)!;

describe("card", () => {
  it("test_card_no_data_reason", () => {
    const props = { id: "BU03440101", name: "Kleine buurt", pop: 40, p_65plus: null, gm_name: "Utrecht" };
    for (const [lang, phrase] of [
      ["en", "fewer than 100 residents"],
      ["nl", "minder dan 100 inwoners"],
    ] as const) {
      const r = noDataReason(layer("p_65plus"), props, "bu", lang);
      expect(r.kind).toBe("nodata");
      expect(r.text.toLowerCase()).toContain(phrase);
      const m = cardModel({ contract, stats: {}, layer: layer("p_65plus"), level: "bu", id: props.id, props, lang });
      expect(m.value).toBeNull();
      expect(m.nodata?.text.toLowerCase()).toContain(phrase);
    }
  });

  it("sparse hexes get their own class, only for grid layers", () => {
    const props = { id: "h1_0_0", sparse: true, elev_med: 1.2, gm_name: "Utrecht" };
    const r = noDataReason(layer("p_65plus"), props, "h1", "en");
    expect(r.kind).toBe("sparse");
    expect(r.title).toBe("Very few residents");
    expect(noDataReason(layer("pop"), props, "h1", "nl").title).toBe("Zeer weinig inwoners");
    const m = cardModel({ contract, stats: {}, layer: layer("elev_med"), level: "h1", id: "h1_0_0", props, lang: "en" });
    expect(m.nodata).toBeNull();
    expect(m.value).toContain("1.2");
    expect(noDataReason(layer("lu_built"), props, "h1", "en").kind).toBe("nodata");
  });

  it("other reasons and the loading state", () => {
    expect(noDataReason(layer("p_pre1945"), { homes: 8 }, "bu", "en").text).toContain("fewer than 20 homes");
    expect(noDataReason(layer("income"), { pop: 900 }, "h1", "nl").text.length).toBeGreaterThan(10);
    const loading = cardModel({ contract, stats: {}, layer: layer("density"), level: "gm", id: "GM0344", props: null, lang: "en", fallbackName: "Utrecht" });
    expect(loading.loading).toBe(true);
    expect(loading.title).toBe("Utrecht");
    const gaveUp = cardModel({ contract, stats: {}, layer: layer("density"), level: "gm", id: "GM0344", props: null, lang: "en", fallbackName: "Utrecht", unavailable: true });
    expect(gaveUp.loading).toBe(false);
    expect(gaveUp.unavailable).toBe(true);
    expect(gaveUp.failed).toBe(false);
    expect(gaveUp.title).toBe("Utrecht");
    // the details failed to load (names.json): the card says so rather than asking to zoom in
    const failed = cardModel({ contract, stats: {}, layer: layer("density"), level: "gm", id: "GM0344", props: null, lang: "en", unavailable: true, failed: true });
    expect(failed.unavailable).toBe(true);
    expect(failed.failed).toBe(true);
    expect(failed.loading).toBe(false);
  });

  it("Leefbaarometer shows the official class next to the score", () => {
    const m = cardModel({ contract, stats: {}, layer: layer("lbm"), level: "bu", id: "BU1", props: { id: "BU1", name: "X", lbm: 4.5 }, lang: "en" });
    expect(m.classLabel).toBe("Excellent");
  });
});
