import { describe, expect, it } from "vitest";
import contract from "../../../layers.json";
import nl from "./nl.json";
import en from "./en.json";
import fixture from "../test-fixtures/layers-v2.json";
import type { LayersFile } from "../types";

const c = contract as unknown as LayersFile;
const keys = (o: object) => Object.keys(o).sort();

describe("i18n", () => {
  it("test_i18n_key_parity", () => {
    expect(keys(nl)).toEqual(keys(en));
    const dicts: Record<string, Record<string, string>> = { nl, en };
    for (const lang of ["nl", "en"] as const) {
      const d = dicts[lang];
      for (const v of Object.values(d)) expect(v.trim().length).toBeGreaterThan(0);
      for (const layer of c.layers) {
        expect(layer.labels[lang]?.trim(), `${layer.id} label ${lang}`).toBeTruthy();
        expect(d[`unit.${layer.unit}`], `unit ${layer.unit} in ${lang}`).toBeTruthy();
        expect(d[`group.${layer.group}`], `group ${layer.group} in ${lang}`).toBeTruthy();
      }
      for (const layer of (fixture as unknown as LayersFile).layers) {
        expect(layer.labels[lang]?.trim(), `${layer.id} fixture label ${lang}`).toBeTruthy();
        for (const cl of layer.class_labels ?? []) expect(cl[lang]?.trim(), `${layer.id} class ${lang}`).toBeTruthy();
      }
      for (const [id, lvl] of Object.entries(c.levels)) {
        expect(lvl.labels[lang], `level ${id} ${lang}`).toBeTruthy();
      }
      // no em dashes in copy
      for (const v of Object.values(d)) expect(v.includes(String.fromCharCode(0x2014))).toBe(false);
    }
  });
});
