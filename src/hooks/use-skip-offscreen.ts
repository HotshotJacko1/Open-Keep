// Copyright (c) 2026. Licensed under AGPLv3.
import { useLayoutEffect, type RefObject } from "react";

/*
 * Lets the browser skip the insides of note cards that are off screen
 * (content-visibility: auto). Without it, opening a note re-lays out every card
 * behind the editor several times over, which froze phones for seconds once a
 * Google Keep import had brought in hundreds of notes.
 *
 * A skipped card needs a known height: guessed ones would rebalance the grid's
 * columns, making cards jump about while scrolling. So each card is first laid
 * out in full, the browser remembers that size (contain-intrinsic-size: auto),
 * and only then may it be skipped. It is measured again when its content or
 * its width changes.
 *
 * Chrome remembers the width too, whatever contain-intrinsic-width says, and a
 * skipped card's min-content width is that remembered one. After list view
 * that is the full list width, so anything sized to fit its content grows:
 * the flex item holding the grid has to keep min-width: 0 (min-w-0 in Index),
 * or the grid becomes two list-wide columns with the second off screen.
 */

// Both features are needed: WebViews between Chrome 85 and 97 have the first
// without `auto` sizes, and would collapse the cards. Chromium and WebKit only:
// in CSS columns this is easy to get wrong -- skipping the cards' selection
// ticks too locked Chrome up -- and Firefox hasn't been tested. Both have
// AppleWebKit in their user agent, as does the iPhone app's web view.
const supported =
  typeof navigator !== "undefined" &&
  /AppleWebKit\//.test(navigator.userAgent) &&
  typeof CSS !== "undefined" &&
  typeof ResizeObserver !== "undefined" &&
  !!CSS.supports?.("content-visibility", "auto") &&
  CSS.supports("contain-intrinsic-size", "auto 200px");

// Chromium draws a skipped card shortly before it scrolls into view. WebKit only
// does once it's on screen, so on iPhones cards scrolled in empty. There, the
// cards within two screens of the visible ones are never skipped.
const drawAhead = supported && !/Chrome\//.test(navigator.userAgent);
const near = new WeakSet<Element>();
const nearObservers = new WeakMap<Element, IntersectionObserver>();
let lastRoot: Element | null = null;

const nearObserverFor = (el: HTMLElement): IntersectionObserver | null => {
  // The margin only counts when the root is the element that scrolls. The cards
  // share one, so it's only looked up for the first.
  if (!lastRoot?.contains(el)) {
    let root = el.parentElement;
    while (root && !/auto|scroll/.test(getComputedStyle(root).overflowY)) root = root.parentElement;
    lastRoot = root;
  }
  const root = lastRoot;
  if (!root) return null;
  let nearObserver = nearObservers.get(root);
  if (!nearObserver) {
    nearObserver = new IntersectionObserver(
      (entries) => {
        for (const { target, isIntersecting } of entries) {
          if (isIntersecting) near.add(target);
          else near.delete(target);
          const card = target as HTMLElement;
          // One still being measured is set when that's done.
          if (!pending.has(card)) card.style.setProperty("content-visibility", isIntersecting ? "visible" : "auto");
        }
      },
      { root, rootMargin: "200% 0px" }
    );
    nearObservers.set(root, nearObserver);
  }
  return nearObserver;
};

const pending = new Set<HTMLElement>();
let frame = 0;

const flush = () => {
  frame = 0;
  for (const el of pending) {
    if (!near.has(el)) el.style.setProperty("content-visibility", "auto");
  }
  pending.clear();
};

/** Lay `el` out in full, and allow skipping it again once that size is remembered. */
const measure = (el: HTMLElement) => {
  el.style.setProperty("contain-intrinsic-size", "auto 200px");
  el.style.setProperty("content-visibility", "visible");
  pending.add(el);
  // The browser records the size at the end of a frame, so wait for a whole one.
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(flush);
  });
};

// One observer for every card: the view mode, the sidebar and the window all
// change card widths without the cards themselves re-rendering.
const widths = new WeakMap<Element, number>();
const observer = supported
  ? new ResizeObserver((entries) => {
      const resized = entries.filter(({ target, contentRect }) => {
        const before = widths.get(target);
        widths.set(target, contentRect.width);
        return before !== undefined && Math.abs(before - contentRect.width) >= 0.5;
      });
      if (resized.length === 0) return;
      // Not in this callback: changing an observed element's height here makes
      // the browser report a "ResizeObserver loop" error.
      requestAnimationFrame(() => {
        for (const { target } of resized) {
          if (target.isConnected) measure(target as HTMLElement);
        }
      });
    })
  : null;

/** `contentKeys`: everything the element's height depends on, apart from its width. */
export function useSkipOffscreen(
  ref: RefObject<HTMLElement | null>,
  enabled: boolean,
  contentKeys: readonly unknown[]
) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!observer || !enabled || !el) return;
    observer.observe(el);
    const nearObserver = drawAhead ? nearObserverFor(el) : null;
    nearObserver?.observe(el);
    return () => {
      observer.unobserve(el);
      nearObserver?.unobserve(el);
      near.delete(el);
      widths.delete(el);
      pending.delete(el);
    };
  }, [ref, enabled]);

  useLayoutEffect(() => {
    if (observer && enabled && ref.current) measure(ref.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the caller says what the height depends on
  }, [ref, enabled, ...contentKeys]);
}
