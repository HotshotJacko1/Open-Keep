// Copyright (c) 2026. Licensed under AGPLv3.
import { afterEach, beforeEach, expect, test, vi } from "vitest";

// Just enough of React to run the hook's effects on each "render", in order.
const hooks = vi.hoisted(() => ({ refs: [] as { current: unknown }[], next: 0 }));
vi.mock("react", () => ({
  useRef: (initial: unknown) => (hooks.refs[hooks.next++] ??= { current: initial }),
  useLayoutEffect: (effect: () => unknown) => { effect(); },
  useCallback: (fn: unknown) => fn,
}));

import { useFlipLayout } from "./use-flip-layout";

type FakeAnimation = { id: string; cancel: () => void };

let log: string[];

const makeCard = (id: string, y: number) => {
  const card = {
    dataset: { flipId: id },
    offsetParent: null,
    offsetLeft: 0,
    offsetTop: y,
    transform: "none",
    running: [] as FakeAnimation[],
    frames: [] as Keyframe[][],
    getAnimations: () => { log.push("read"); return card.running; },
    animate: (frames: Keyframe[]) => { log.push("write"); card.frames.push(frames); },
  };
  return card;
};

const render = (cards: ReturnType<typeof makeCard>[], key: string) => {
  hooks.next = 0;
  const container = { offsetParent: {}, offsetLeft: 0, offsetTop: 0, querySelectorAll: () => cards };
  containerRef.current ??= container;
  containerRef.current.querySelectorAll = () => cards;
  // eslint-disable-next-line react-hooks/rules-of-hooks -- React is mocked above; this stands in for a component
  useFlipLayout(containerRef as never, key);
};
let containerRef: { current: { querySelectorAll: () => unknown } | null };

beforeEach(() => {
  log = [];
  hooks.refs = [];
  containerRef = { current: null };
  vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
  vi.stubGlobal("ResizeObserver", undefined);
  vi.stubGlobal("getComputedStyle", (card: { transform: string }) => ({ transform: card.transform }));
  vi.stubGlobal("DOMMatrixReadOnly", class { m41 = 0; m42 = 30; });
});
afterEach(() => vi.unstubAllGlobals());

// Each read after a write lays the whole grid out again, so mixing them froze
// searches in big libraries for seconds.
test("reads every card before starting or cancelling any animation", () => {
  const cards = Array.from({ length: 50 }, (_, i) => makeCard(`n${i}`, i * 100));
  render(cards, "a");
  cards.forEach((card, i) => {
    card.offsetTop = (49 - i) * 100;
    card.running = [{ id: "flip-layout", cancel: () => log.push("write") }];
  });
  render([...cards, makeCard("new", 5000)], "b");

  expect(log.filter((entry) => entry === "write").length).toBeGreaterThan(50);
  expect(log.lastIndexOf("read")).toBeLessThan(log.indexOf("write"));
});

test("an interrupted card carries on from where it was drawn", () => {
  const card = makeCard("n", 0);
  render([card], "a");
  const cancel = vi.fn();
  card.offsetTop = 100;
  card.transform = "matrix(1, 0, 0, 1, 0, 30)";
  card.running = [{ id: "flip-layout", cancel }];
  render([card], "b");

  expect(cancel).toHaveBeenCalledOnce();
  expect(card.frames).toEqual([[{ transform: "translate(0px, -70px)" }, { transform: "none" }]]);
});
