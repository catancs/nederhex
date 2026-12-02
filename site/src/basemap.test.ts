import { describe, expect, it } from "vitest";
import basemap from "./basemap.json";

describe("bundled basemap style", () => {
  it("uses OpenFreeMap's primary endpoints, never a backup one", () => {
    const s = basemap as unknown as { sources: Record<string, { url?: string; tiles?: string[] }>; sprite: string; glyphs: string };
    const urls = [...Object.values(s.sources).flatMap((src) => [src.url ?? "", ...(src.tiles ?? [])]), s.sprite, s.glyphs].filter(Boolean);
    for (const u of urls) {
      expect(u, u).toMatch(/^https:\/\/tiles\.openfreemap\.org\//);
      expect(u, u).not.toMatch(/backup/i);
    }
    expect(s.sources.openmaptiles.url).toBe("https://tiles.openfreemap.org/planet");
  });
});
