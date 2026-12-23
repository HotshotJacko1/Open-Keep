// Copyright (c) 2026. Licensed under AGPLv3.
import { afterEach, beforeEach, expect, test, vi } from "vitest";

// Just enough of React: effects run at once, and the last cleanup is kept.
const react = vi.hoisted(() => ({ cleanup: undefined as (() => void) | undefined }));
vi.mock("react", () => ({
  useRef: (initial: unknown) => ({ current: initial }),
  useEffect: (effect: () => (() => void) | undefined) => { react.cleanup = effect() ?? react.cleanup; },
  useState: (initial: unknown) => [initial, () => {}],
  useCallback: (fn: unknown) => fn,
}));

let mod: typeof import("./use-back-to-close");
let states: unknown[];
let onPop: (event: { state: unknown }) => void;

/** Opens something, and returns how the app closes it. */
const show = (key: string, onClose: () => void, isMenu = false) => {
  react.cleanup = undefined;
  mod.useBackToClose(key, true, onClose, undefined, isMenu);
  return react.cleanup!;
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

beforeEach(async () => {
  states = [null];
  vi.stubGlobal("window", {
    addEventListener: (_: string, listener: typeof onPop) => { onPop = listener; },
    history: {
      get state() { return states[states.length - 1]; },
      pushState: (state: unknown) => { states.push(state); },
      go: (by: number) => setTimeout(() => {
        states.length += by;
        onPop({ state: states[states.length - 1] });
      }, 0),
    },
  });
  vi.resetModules();
  mod = await import("./use-back-to-close");
});

afterEach(() => vi.unstubAllGlobals());

test("a dialog opened from a menu item stays open when the menu closes", async () => {
  const closeEditor = vi.fn();
  const closeMenu = show("menu", vi.fn(), true);
  show("editor", closeEditor);
  closeMenu();
  await settle();
  expect(closeEditor).not.toHaveBeenCalled();
  expect(states).toHaveLength(2);

  window.history.go(-1);
  await settle();
  expect(closeEditor).toHaveBeenCalledOnce();
  expect(mod.hasBackToClose()).toBe(false);
});

test("a dialog's children, and its open menu, close with it", async () => {
  const closeChild = vi.fn();
  const closeMenu = vi.fn();
  const closeParent = show("parent", vi.fn());
  show("child", closeChild);
  show("menu", closeMenu, true);
  closeParent();
  await settle();
  expect(closeChild).toHaveBeenCalledOnce();
  expect(closeMenu).toHaveBeenCalledOnce();
  expect(states).toHaveLength(1);
});

test("Back closes only the menu, not the dialog under it", async () => {
  const closeDialog = vi.fn();
  const closeMenu = vi.fn();
  show("dialog", closeDialog);
  show("menu", closeMenu, true);
  window.history.go(-1);
  await settle();
  expect(closeMenu).toHaveBeenCalledOnce();
  expect(closeDialog).not.toHaveBeenCalled();
});
