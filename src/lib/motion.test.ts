// Copyright (c) 2026. Licensed under AGPLv3.
import { expect, test } from "vitest";
import { SPRING_FALLBACK, springDuration, springEasing, springProgress, springTiming, type SpringName } from "./motion";

const NAMES: SpringName[] = ["fast", "default", "slow"];
const peak = (name: SpringName) =>
  Math.max(...Array.from({ length: springDuration(name) }, (_, ms) => springProgress(name, ms)));

test.each(NAMES)("the %s spring starts at 0 and has settled when its time is up", (name) => {
  expect(springProgress(name, 0)).toBe(0);
  expect(Math.abs(springProgress(name, springDuration(name)) - 1)).toBeLessThan(0.005);
});

// exp(-pi * z / sqrt(1 - z^2)): 9.5% at damping 0.6, 1.5% at 0.8.
test("overshoots as much as its damping says", () => {
  expect(peak("fast")).toBeCloseTo(1.095, 2);
  expect(peak("default")).toBeCloseTo(1.015, 2);
  expect(peak("slow")).toBeCloseTo(1.015, 2);
});

test.each(NAMES)("the %s curve ends exactly at rest", (name) => {
  expect(springEasing(name)).toMatch(/^linear\(0, .*, 1\)$/);
});

test("falls back to a plain curve where linear() isn't known", () => {
  expect(springTiming("fast").easing).toBe(SPRING_FALLBACK);
});
