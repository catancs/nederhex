import { describe, expect, it } from "vitest";
import v2 from "../test-fixtures/layers-v2.json";
import type { LayersFile } from "../types";
import { cardModel, noDataReason, type RankInput } from "./card";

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

  describe("rank lines", () => {
    // 342 municipalities valued 0..341 (index i has value i); index 339 is 3rd highest.
    // Province: 26 municipalities (indices 316..341), of which 341 is the highest.
    const gmValues = Array.from({ length: 342 }, (_, i) => i);
    const none = () => false;
    const gmRank = (index: number, values: ArrayLike<number | null> | undefined = gmValues, name = "Utrecht"): RankInput => ({
      values,
      index,
      excluded: none,
      group: { kind: "prov", name, within: (i) => i >= 316 },
    });
    const gm = (lang: "en" | "nl", r: RankInput, id = "pop", v = 339) =>
      cardModel({ contract, stats: {}, layer: layer(id), level: "gm", id: "GM0344", props: { id: "GM0344", name: "Utrecht", [layer(id).field]: v }, lang, rank: r });

    it("a municipality: national and province lines", () => {
      expect(gm("en", gmRank(339)).rankLines).toEqual(["3rd of 342 municipalities", "3rd of 26 in Utrecht province"]);
      expect(gm("nl", gmRank(339)).rankLines).toEqual(["3e van 342 gemeenten", "3e van 26 in provincie Utrecht"]);
      // a place that is 1st in its province but not nationally
      const prov = (i: number) => i === 5 || (i >= 316 && i < 341);
      const r: RankInput = { values: gmValues.map((v, i) => (i === 5 ? 1000 : v)), index: 5, excluded: none, group: { kind: "prov", name: "Utrecht", within: prov } };
      expect(gm("en", r, "pop", 1000).rankLines).toEqual(["1st of 342 municipalities", "1st of 26 in Utrecht province"]);
      expect(gm("nl", r, "pop", 1000).rankLines).toEqual(["1e van 342 gemeenten", "1e van 26 in provincie Utrecht"]);
      expect(gm("en", gmRank(339, gmValues, "Friesland")).rankLines[1]).toBe("3rd of 26 in Friesland province");
    });

    it("no rank while the active layer's values are not loaded", () => {
      expect(gm("en", { ...gmRank(339), values: undefined }).rankLines).toEqual([]);
      expect(gm("en", null as unknown as RankInput).rankLines).toEqual([]);
      // the place has no value: no rank, the no-data reason as before
      const m = cardModel({ contract, stats: {}, layer: layer("income"), level: "gm", id: "GM1", props: { id: "GM1", name: "X" }, lang: "en", rank: gmRank(339) });
      expect(m.rankLines).toEqual([]);
    });

    it("a hexagon: one national line with thousands separators", () => {
      const n = 3870;
      const values = Array.from({ length: n + 100 }, (_, i) => (i >= n ? null : n - i)); // index 1203 is 1,204th
      const r: RankInput = { values, index: 1203, excluded: none, group: { kind: "gm", name: "Zeist", within: () => true } };
      const en = cardModel({ contract, stats: {}, layer: layer("pop"), level: "h9", id: "h9_0_0", props: { id: "h9_0_0", pop: n - 1203 }, lang: "en", rank: r });
      expect(en.rankLines).toEqual(["1,204th of 3,870 hexagons of 9 km²"]);
      const nl = cardModel({ contract, stats: {}, layer: layer("pop"), level: "h9", id: "h9_0_0", props: { id: "h9_0_0", pop: n - 1203 }, lang: "nl", rank: r });
      expect(nl.rankLines).toEqual(["1.204e van 3.870 hexagonen van 9 km²"]);
      // a sparse hex has no value for a CBS layer: no rank
      const sparse = cardModel({ contract, stats: {}, layer: layer("pop"), level: "h9", id: "h9_0_0", props: { id: "h9_0_0", sparse: true }, lang: "en", rank: { ...r, values: values.map((v, i) => (i === 1203 ? null : v)), excluded: (i) => i === 1203 } });
      expect(sparse.rankLines).toEqual([]);
    });

    it("districts and neighbourhoods rank within their municipality", () => {
      const values = Array.from({ length: 50 }, (_, i) => i);
      const r: RankInput = { values, index: 30, excluded: none, group: { kind: "gm", name: "Zeist", within: (i) => i >= 22 && i < 34 } };
      const wk = (lang: "en" | "nl", level: "wk" | "bu") =>
        cardModel({ contract, stats: {}, layer: layer("pop"), level, id: "X", props: { id: "X", name: "X", pop: 30 }, lang, rank: r }).rankLines;
      expect(wk("en", "wk")).toEqual(["20th of 50 districts", "4th of 12 districts in Zeist"]);
      expect(wk("nl", "wk")).toEqual(["20e van 50 wijken", "4e van 12 wijken in Zeist"]);
      expect(wk("en", "bu")[1]).toBe("4th of 12 neighbourhoods in Zeist");
      expect(wk("nl", "bu")[1]).toBe("4e van 12 buurten in Zeist");
    });

    it("ties read joint, distances rank lowest first", () => {
      const tied = gmValues.map((v) => (v === 338 ? 339 : v));
      expect(gm("en", gmRank(339, tied)).rankLines[0]).toBe("3rd of 342 municipalities (joint)");
      expect(gm("nl", gmRank(339, tied)).rankLines[0]).toBe("3e van 342 gemeenten (gedeeld)");
      // d_train: 1st is the nearest; the note sits on the national line
      const low = gm("en", gmRank(316), "d_train", 316).rankLines;
      expect(low).toEqual(["317th of 342 municipalities (lowest first)", "1st of 26 in Utrecht province"]);
      expect(gm("nl", gmRank(316), "d_train", 316).rankLines).toEqual(["317e van 342 gemeenten (laagste eerst)", "1e van 26 in provincie Utrecht"]);
      const both = gm("en", gmRank(316, gmValues.map((v) => (v === 315 ? 316 : v))), "d_train", 316).rankLines[0];
      expect(both).toBe("316th of 342 municipalities (joint, lowest first)");
    });
  });
});
