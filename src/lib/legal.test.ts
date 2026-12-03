// Copyright (c) 2026. Licensed under AGPLv3.
import { describe, expect, it } from "vitest";
import { legalDocForPath } from "./legal";

describe("legalDocForPath", () => {
  it("finds the public policy pages, with or without a trailing slash", () => {
    expect(legalDocForPath("/privacy")).toBe("privacy");
    expect(legalDocForPath("/privacy/")).toBe("privacy");
    expect(legalDocForPath("/terms")).toBe("terms");
  });

  it("leaves every other path to the app", () => {
    expect(legalDocForPath("/")).toBeNull();
    expect(legalDocForPath("/install")).toBeNull();
    expect(legalDocForPath("/privacy-policy")).toBeNull();
    expect(legalDocForPath("/terms/extra")).toBeNull();
  });
});
