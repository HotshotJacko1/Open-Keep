// Copyright (c) 2026. Licensed under AGPLv3.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseChangelog } from "./changelog";

describe("parseChangelog", () => {
  it("leaves out the file's introduction and splits the versions", () => {
    const versions = parseChangelog(
      "# Changelog\n\nAll notable changes.\n\n## [2.0.0] - 2026-10-7\n\n### Added\n- One\n\n## [1.0.0]\n\n- Two\n",
    );
    expect(versions).toEqual([
      { version: "2.0.0", date: new Date("2026-10-07T00:00:00Z"), body: "### Added\n- One" },
      { version: "1.0.0", date: null, body: "- Two" },
    ]);
  });

  it("reads Windows line endings", () => {
    expect(parseChangelog("# Changelog\r\n\r\n## [2.0.0] - 2026-10-07\r\n\r\n- One\r\n")).toEqual([
      { version: "2.0.0", date: new Date("2026-10-07T00:00:00Z"), body: "- One" },
    ]);
  });

  it("finds every version in the app's own changelog, with its date and changes", () => {
    const text = readFileSync("public/CHANGELOG.md", "utf8");
    const versions = parseChangelog(text);
    expect(versions).toHaveLength(text.match(/^## /gm)!.length);
    for (const { version, date, body } of versions) {
      expect(date?.getTime(), version).toBeGreaterThan(0);
      expect(body, version).not.toBe("");
      expect(body).not.toContain("Keep a Changelog");
    }
  });

  it("returns nothing for a page that isn't the changelog", () => {
    expect(parseChangelog("<!doctype html><title>Open Keep</title>")).toEqual([]);
  });
});
