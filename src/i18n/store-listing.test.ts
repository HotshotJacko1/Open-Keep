import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LANGUAGES } from "./languages";

/** Google Play's limits, in characters. */
const LIMITS = { Name: 30, "Short description": 80, "Full description": 4000 };

const listings = readFileSync("docs/store/play-store-listing.md", "utf8")
  .replace(/\r\n/g, "\n")
  .split(/^## /m)
  .slice(1)
  .map((section) => {
    const [heading, ...parts] = section.split(/^### /m);
    const texts = new Map(parts.map((part) => [part.slice(0, part.indexOf("\n")).trim(), part.slice(part.indexOf("\n")).trim()]));
    return { heading: heading.split("\n")[0], texts };
  });

const bullets = (text: string) => text.split("\n").filter((line) => line.startsWith("• ")).length;

describe("Google Play listing", () => {
  it("is written in every language the app has", () => {
    const codes = listings.map(({ heading }) => /\((\w+)/.exec(heading)![1]).map((code) => (code === "iw" ? "he" : code));
    expect(codes.sort()).toEqual(Object.keys(LANGUAGES).sort());
  });

  it.each(listings)("fits Play's limits: $heading", ({ texts }) => {
    expect([...texts.keys()]).toEqual(Object.keys(LIMITS));
    for (const [name, limit] of Object.entries(LIMITS)) {
      expect(texts.get(name), name).not.toBe("");
      expect(texts.get(name)!.length, name).toBeLessThanOrEqual(limit);
    }
  });

  it.each(listings)("lists every feature: $heading", ({ texts }) => {
    expect(bullets(texts.get("Full description")!)).toBe(bullets(listings[0].texts.get("Full description")!));
  });
});
