import { openSync, readSync, existsSync, readFileSync } from "node:fs";
import { PMTiles } from "pmtiles";
import { describe, expect, it } from "vitest";
import { hexCentre, LookupAttempts, lookupFeature } from "./featureLookup";

// pyproj EPSG:3035 -> EPSG:4326 of pipeline hexgrid.centers for these ids
const CENTRES: [string, number, number][] = [
  ["h81_461_95", 3.40166, 51.255504],
  ["h81_494_99", 7.253532, 53.192883],
  ["h9_1442_287", 5.67206, 52.276119],
  ["h1_4146_863", 3.352745, 51.315717],
  ["h1_4328_726", 5.819965, 50.985434],
  ["h1_4444_891", 7.226325, 53.182599],
];

describe("featureLookup", () => {
  it("hexCentre matches pyproj for EPSG:3035 hex centres", () => {
    for (const [id, lon, lat] of CENTRES) {
      const c = hexCentre(id)!;
      expect(c[0], id).toBeCloseTo(lon, 5);
      expect(c[1], id).toBeCloseTo(lat, 5);
    }
    expect(hexCentre("gm_1_2")).toBeNull();
  });

  const archive = new URL("../public/data/nederhex.pmtiles", import.meta.url);
  const searchFile = new URL("../public/data/search.json", import.meta.url);
  it.skipIf(!existsSync(archive) || !existsSync(searchFile))("finds off-screen places in the real archive", async () => {
    const fd = openSync(archive, "r");
    const pm = new PMTiles({
      getKey: () => "nederhex",
      async getBytes(offset: number, length: number) {
        const buf = Buffer.alloc(length);
        const n = readSync(fd, buf, 0, length, offset);
        return { data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + n) };
      },
    });
    const entries = JSON.parse(readFileSync(searchFile, "utf8")) as { id: string; bbox: [number, number, number, number] }[];
    const bbox = (id: string) => entries.find((e) => e.id === id)!.bbox;
    const get = (z: number, x: number, y: number) => pm.getZxy(z, x, y);
    const gm = await lookupFeature(get, "gm", "GM0796", bbox("GM0796"));
    expect(gm?.id).toBe("GM0796");
    expect(typeof gm?.density).toBe("number");
    const bu = entries.find((e) => e.id.startsWith("BU0014"))!;
    expect((await lookupFeature(get, "bu", bu.id, bu.bbox))?.id).toBe(bu.id);
    for (const [id] of CENTRES) {
      const lvl = id.split("_")[0];
      const hex = await lookupFeature(get, lvl, id);
      expect(hex?.id, id).toBe(id);
    }
    expect(await lookupFeature(get, "gm", "GM9999", bbox("GM0796"))).toBeNull();
  });
});

describe("LookupAttempts", () => {
  it("allows a bounded number of attempts per place, one at a time", () => {
    const a = new LookupAttempts(3);
    expect(a.begin("gm/GM1")).toBe(true);
    expect(a.begin("gm/GM1")).toBe(false); // one in flight
    a.fail("gm/GM1");
    expect(a.exhausted("gm/GM1")).toBe(false);
    expect(a.begin("gm/GM1")).toBe(true);
    a.fail("gm/GM1");
    expect(a.begin("gm/GM1")).toBe(true);
    a.fail("gm/GM1");
    expect(a.exhausted("gm/GM1")).toBe(true);
    expect(a.begin("gm/GM1")).toBe(false);
    // another place starts fresh
    expect(a.begin("h1/h1_1_2")).toBe(true);
    a.done("h1/h1_1_2");
    expect(a.begin("h1/h1_1_2")).toBe(false);
  });
});
