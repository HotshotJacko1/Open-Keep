// Copyright (c) 2026. Licensed under AGPLv3.
import { describe, expect, it, vi } from "vitest";
import { ChecklistHistory, type ChecklistSnapshot } from "./checklist-history";
import type { ChecklistItem } from "@/utils/markdown";

const item = (id: string, content = "", extra: Partial<ChecklistItem> = {}): ChecklistItem => ({
  id, content, checked: false, indentation: "", ...extra,
});
const snap = (items: ChecklistItem[], leading: string[] = []): ChecklistSnapshot => ({ items, leading });

const started = (first: ChecklistSnapshot) => {
  const history = new ChecklistHistory();
  history.reset(first);
  return history;
};

describe("ChecklistHistory", () => {
  it("undoes and redoes a tick", () => {
    const a = snap([item("1", "Milk")]);
    const b = snap([item("1", "Milk", { checked: true })]);
    const history = started(a);
    history.record(b);
    expect(history.getAvailability()).toEqual({ canUndo: true, canRedo: false });
    expect(history.undo()).toBe(a);
    expect(history.getAvailability()).toEqual({ canUndo: false, canRedo: true });
    expect(history.redo()).toBe(b);
    expect(history.redo()).toBeNull();
  });

  it("brings back a removed item and the lines before the list", () => {
    const a = snap([item("1", "Milk"), item("2", "Eggs")], ["Shopping"]);
    const b = snap([item("2", "Eggs")], ["Shopping", "stray"]);
    const history = started(a);
    history.record(b);
    expect(history.undo()).toBe(a);
  });

  it("groups quick typing in one item, and starts a new step after a pause", () => {
    const a = snap([item("1")]);
    const history = started(a);
    history.record(snap([item("1", "M")]), 1000);
    const word = snap([item("1", "Mi")]);
    history.record(word, 1200);
    history.record(snap([item("1", "Milk")]), 5000);
    expect(history.undo()).toBe(word);
    expect(history.undo()).toBe(a);
    expect(history.undo()).toBeNull();
  });

  it("doesn't group typing across items or across a tick", () => {
    const history = started(snap([item("1"), item("2")]));
    const one = snap([item("1", "M"), item("2")]);
    history.record(one, 1000);
    const two = snap([item("1", "M"), item("2", "E")]);
    history.record(two, 1100);
    const ticked = snap([item("1", "M"), item("2", "E", { checked: true })]);
    history.record(ticked, 1200);
    history.record(snap([item("1", "M"), item("2", "Eg", { checked: true })]), 1300);
    expect(history.undo()).toBe(ticked);
    expect(history.undo()).toBe(two);
    expect(history.undo()).toBe(one);
  });

  it("ignores the state undo put back, and states that change nothing", () => {
    const a = snap([item("1", "Milk")]);
    const history = started(a);
    history.record(snap([item("1", "Milk", { checked: true })]));
    const back = history.undo()!;
    history.record({ items: back.items, leading: [] });
    expect(history.getAvailability()).toEqual({ canUndo: false, canRedo: true });
    history.record(snap([item("1", "Milk")]));
    expect(history.getAvailability()).toEqual({ canUndo: false, canRedo: true });
  });

  it("drops redo once something new is done", () => {
    const history = started(snap([item("1", "Milk")]));
    history.record(snap([item("1", "Milk", { checked: true })]));
    history.undo();
    history.record(snap([item("1", "Milk"), item("2", "Eggs")]));
    expect(history.redo()).toBeNull();
  });

  it("can't undo into the note that was open before", () => {
    const history = started(snap([item("1", "Other note")]));
    history.record(snap([item("1", "Other note", { checked: true })]));
    history.reset(snap([item("9", "This note")]));
    expect(history.undo()).toBeNull();
    expect(history.getAvailability()).toEqual({ canUndo: false, canRedo: false });
  });

  it("tells subscribers only when availability changes", () => {
    const history = started(snap([item("1")]));
    const listener = vi.fn();
    const unsubscribe = history.subscribe(listener);
    history.record(snap([item("1", "a")]), 1000);
    history.record(snap([item("1", "ab")]), 1100);
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    history.undo();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("keeps at most 100 steps", () => {
    const history = started(snap([item("1", "0")]));
    for (let i = 1; i <= 150; i++) history.record(snap([item("1", String(i))]), i * 10_000);
    let steps = 0;
    while (history.undo()) steps++;
    expect(steps).toBe(100);
  });
});
