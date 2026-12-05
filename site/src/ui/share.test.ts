import { describe, expect, it, vi } from "vitest";
import { citation, copyText, nativeShare, shareUrl, shareView, sourceName } from "./share";

const URL_EN = "https://nederhex.netlify.app/#en/hh_size/hexes/-/-/8.97/52.2351/4.9192";
const DAY = new Date(2026, 11, 2, 12);
const EM = String.fromCharCode(0x2014);
const data = { title: "Nederhex", text: "Average household size", url: URL_EN };

describe("citation", () => {
  it("formats the English citation", () => {
    const c = citation({ layerLabel: "Average household size", year: "2025", sourceLabel: "CBS", url: URL_EN, date: DAY, lang: "en" });
    expect(c).toBe(
      "Nederhex (nederhex.netlify.app), Average household size 2025, source: CBS, viewed 2 December 2026. https://nederhex.netlify.app/#en/hh_size/hexes/-/-/8.97/52.2351/4.9192",
    );
    expect(c.includes(EM)).toBe(false);
  });

  it("formats the Dutch citation", () => {
    const url = URL_EN.replace("#en/", "#nl/");
    const c = citation({ layerLabel: "Gemiddelde huishoudensgrootte", year: "2025", sourceLabel: "CBS", url, date: DAY, lang: "nl" });
    expect(c).toBe(
      `Nederhex (nederhex.netlify.app), Gemiddelde huishoudensgrootte 2025, bron: CBS, bekeken op 2 december 2026. ${url}`,
    );
    expect(c.includes(EM)).toBe(false);
  });

  it("keeps a year range as text", () => {
    const url = "https://nederhex.netlify.app/#en/elev_med/hexes/-/-/7/52.2/5.3";
    const c = citation({ layerLabel: "Median elevation", year: "2020-2022", sourceLabel: "AHN", url, date: DAY, lang: "en" });
    expect(c).toBe(`Nederhex (nederhex.netlify.app), Median elevation 2020-2022, source: AHN, viewed 2 December 2026. ${url}`);
    expect(c.includes("NaN")).toBe(false);
  });

  it("names the source without the Source/Bron prefix", () => {
    expect(sourceName("Source: CBS")).toBe("CBS");
    expect(sourceName("Bron: CBS, Kadaster")).toBe("CBS, Kadaster");
    expect(sourceName("Bron: Leefbaarometer (BZK)")).toBe("Leefbaarometer (BZK)");
    expect(sourceName("AHN")).toBe("AHN");
  });
});

describe("shareUrl", () => {
  it("drops perf=1 and keeps the path, other parameters and the hash", () => {
    expect(shareUrl("http://localhost:4173/?perf=1#en/hh_size/hexes/-/-/7/52.2/5.3")).toBe(
      "http://localhost:4173/#en/hh_size/hexes/-/-/7/52.2/5.3",
    );
    expect(shareUrl("https://nederhex.netlify.app/nl/?x=2&perf=1#nl/density")).toBe("https://nederhex.netlify.app/nl/?x=2#nl/density");
    expect(shareUrl(URL_EN)).toBe(URL_EN);
  });
});

describe("shareView", () => {
  it("returns shared when the share sheet resolves", async () => {
    const share = vi.fn(() => Promise.resolve());
    const writeText = vi.fn(() => Promise.resolve());
    expect(await shareView({ share, clipboard: { writeText } as unknown as Clipboard }, data)).toBe("shared");
    expect(share).toHaveBeenCalledWith(data);
    expect(writeText).not.toHaveBeenCalled();
  });

  it("copies the link when there is no share sheet", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    expect(await shareView({ clipboard: { writeText } as unknown as Clipboard }, data)).toBe("copied");
    expect(writeText).toHaveBeenCalledWith(URL_EN);
  });

  it("falls back when neither exists or both reject", async () => {
    expect(await shareView({}, data)).toBe("fallback");
    const share = () => Promise.reject(new Error("NotAllowedError"));
    const writeText = () => Promise.reject(new Error("blocked"));
    expect(await shareView({ share, clipboard: { writeText } as unknown as Clipboard }, data)).toBe("fallback");
    const throws = () => {
      throw new TypeError("Illegal invocation");
    };
    expect(await shareView({ share: throws as unknown as Navigator["share"] }, data)).toBe("fallback");
  });

  it("copies when the share sheet fails for another reason than a cancel", async () => {
    const share = () => Promise.reject(Object.assign(new Error("x"), { name: "NotAllowedError" }));
    const writeText = vi.fn(() => Promise.resolve());
    expect(await shareView({ share, clipboard: { writeText } as unknown as Clipboard }, data)).toBe("copied");
  });

  it("treats a cancelled share sheet as shared and does not copy", async () => {
    const share = () => Promise.reject(Object.assign(new Error("cancel"), { name: "AbortError" }));
    const writeText = vi.fn(() => Promise.resolve());
    expect(await shareView({ share, clipboard: { writeText } as unknown as Clipboard }, data)).toBe("shared");
    expect(writeText).not.toHaveBeenCalled();
  });
});

describe("copyText", () => {
  it("copies or falls back", async () => {
    expect(await copyText({ writeText: () => Promise.resolve() } as unknown as Clipboard, "x")).toBe("copied");
    expect(await copyText({ writeText: () => Promise.reject(new Error("no")) } as unknown as Clipboard, "x")).toBe("fallback");
    expect(await copyText(undefined, "x")).toBe("fallback");
  });
});

describe("nativeShare", () => {
  it("offers the share sheet only on a coarse pointer", () => {
    const share = vi.fn(() => Promise.resolve());
    const nav = { share } as unknown as Navigator;
    expect(nativeShare(nav, false)).toBeUndefined();
    expect(typeof nativeShare(nav, true)).toBe("function");
    expect(nativeShare({} as Navigator, true)).toBeUndefined();
    expect(nativeShare(undefined, true)).toBeUndefined();
  });
});
