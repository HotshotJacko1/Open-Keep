// Copyright (c) 2026. Licensed under AGPLv3.
import { describe, expect, it } from "vitest";
import { handleInvalidLinkClick } from "./editor-extensions";

const click = (href: string | null) =>
  handleInvalidLinkClick(null, 0, {
    target: { closest: () => (href === null ? null : { href }) },
  } as unknown as MouseEvent);

describe("handleInvalidLinkClick", () => {
  it("claims clicks on links window.open would throw on (OPENKEEP-1M)", () => {
    expect(click("http://a.sattar](http//A.Sattar?utm_source=chatgpt.com)")).toBe(true);
    expect(click("http://")).toBe(true);
  });

  it("leaves links that can be opened to the Link extension", () => {
    expect(click("https://openkeep.net/")).toBe(false);
    expect(click("mailto:someone@example.com")).toBe(false);
    expect(click("tel:+441234567890")).toBe(false);
  });

  it("ignores clicks outside a link", () => {
    expect(click(null)).toBe(false);
  });
});
