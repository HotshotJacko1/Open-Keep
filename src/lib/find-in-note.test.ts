// Copyright (c) 2026. Licensed under AGPLv3.
import { describe, expect, it } from "vitest";
import { findMatches } from "./find-in-note";

const found = (text: string, query: string) =>
  findMatches(text, query).map(([start, end]) => text.slice(start, end));

describe("findMatches", () => {
  it("finds every match in order, ignoring case", () => {
    expect(findMatches("Milk, oat milk, MILK", "milk")).toEqual([[0, 4], [10, 14], [16, 20]]);
  });

  it("finds nothing for an empty query or one that isn't there", () => {
    expect(findMatches("Milk", "")).toEqual([]);
    expect(findMatches("Milk", "  ")).toEqual([]);
    expect(findMatches("Milk", "eggs")).toEqual([]);
  });

  it("ignores the space a phone keyboard adds after a suggested word", () => {
    expect(found("Buy milk", "milk ")).toEqual(["milk"]);
    expect(found("Buy oat milk", "oat milk")).toEqual(["oat milk"]);
  });

  it("doesn't count overlapping matches twice", () => {
    expect(findMatches("aaaa", "aa")).toEqual([[0, 2], [2, 4]]);
  });

  it("treats the query as plain text, not a pattern", () => {
    expect(found("Cost (£3.50)", "(£3.")).toEqual(["(£3."]);
    expect(findMatches("Cost 3x50", "3.50")).toEqual([]);
  });

  it("keeps its place after letters that get longer in lowercase, and emoji", () => {
    expect(found("İİ milk", "milk")).toEqual(["milk"]);
    expect(found("İİ İstanbul", "istanbul")).toEqual(["İstanbul"]);
    expect(found("1🟢2🟢 pushups", "🟢")).toEqual(["🟢", "🟢"]);
    expect(found("1🟢2🟢 pushups", "push")).toEqual(["push"]);
  });

  it("matches a typed space with a non-breaking one", () => {
    expect(found("oat\u00a0milk", "oat milk")).toEqual(["oat\u00a0milk"]);
  });

  it("doesn't match across lines", () => {
    expect(findMatches("oat\nmilk", "oat milk")).toEqual([]);
  });
});
