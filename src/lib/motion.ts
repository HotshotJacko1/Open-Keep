// Copyright (c) 2026. Licensed under AGPLv3.

/**
 * Material 3 Expressive springs, for things that move or change shape.
 *
 * The damping and stiffness are Google's own (ExpressiveMotionTokens in
 * androidx.compose.material3). CSS has no springs, so each one is worked out
 * here as a `linear()` curve and the time it takes to settle. Colours and
 * fades must not overshoot: they keep the plain md3-standard curve.
 *
 * tailwind.config.ts turns these into `ease-spring*` / `duration-spring*` and
 * the --ease-spring* variables; scripts that animate use springTiming().
 * No imports: the Tailwind config loads this file in Node.
 */
const SPRINGS = {
  /** Small controls: buttons, switches, menus. */
  fast: { damping: 0.6, stiffness: 800, duration: 350 },
  /** Part of the screen: drawer, sheets, dialogs, note cards. */
  default: { damping: 0.8, stiffness: 380, duration: 400 },
  /** The whole screen: opening a note or a page. */
  slow: { damping: 0.8, stiffness: 200, duration: 550 },
} as const;

export type SpringName = keyof typeof SPRINGS;

/** For browsers without linear() (before Chrome 113 and Safari 17.2): M3 emphasized decelerate. */
export const SPRING_FALLBACK = "cubic-bezier(0.05, 0.7, 0.1, 1)";

const STEPS = 32;

/** How far along the spring is after `ms`: 0 at the start, 1 at rest, over 1 while it overshoots. */
export function springProgress(name: SpringName, ms: number): number {
  const { damping, stiffness } = SPRINGS[name];
  const t = ms / 1000;
  const omega = Math.sqrt(stiffness);
  const decay = damping * omega;
  const wave = omega * Math.sqrt(1 - damping * damping);
  return 1 - Math.exp(-decay * t) * (Math.cos(wave * t) + (decay / wave) * Math.sin(wave * t));
}

export const springDuration = (name: SpringName): number => SPRINGS[name].duration;

export function springEasing(name: SpringName): string {
  const points = Array.from({ length: STEPS + 1 }, (_, i) =>
    i === STEPS ? 1 : Number(springProgress(name, (springDuration(name) * i) / STEPS).toFixed(4)));
  return `linear(${points.join(", ")})`;
}

const timings = new Map<SpringName, { duration: number; easing: string }>();

/** Duration and easing for element.animate(), which can't read CSS variables. */
export function springTiming(name: SpringName): { duration: number; easing: string } {
  let timing = timings.get(name);
  if (!timing) {
    const isSupported = typeof CSS !== "undefined" && CSS.supports?.("transition-timing-function", "linear(0, 1)");
    timing = { duration: springDuration(name), easing: isSupported ? springEasing(name) : SPRING_FALLBACK };
    timings.set(name, timing);
  }
  return { ...timing };
}
