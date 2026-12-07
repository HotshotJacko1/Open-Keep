// Copyright (c) 2026. Licensed under AGPLv3.
import { describe, it, expect } from "vitest";
import type { Note } from "@/types/note";
import {
    compareByPosition,
    isValidPositionKey,
    keyBetween,
    keysBetween,
    planMove,
    planOrder,
    positionForNewNote,
    sanitizePosition,
    withLatestPosition,
} from "@/lib/note-order";
import { placeNear } from "@/lib/note-drag";

const note = (id: string, extra: Partial<Note> = {}): Note => ({
    id, title: id, content: "", tags: [], isPinned: false, isArchived: false,
    createdAt: 1, updatedAt: 1, ...extra,
});

/** Applies a plan and returns ids in Custom order. */
const applied = (notes: Note[], plan: Map<string, string>): string[] =>
    notes
        .map((n) => (plan.has(n.id) ? { ...n, position: plan.get(n.id) } : n))
        .filter((n) => !n.isDeleted)
        .sort(compareByPosition)
        .map((n) => n.id);

describe("keyBetween", () => {
    it("starts at a0 and goes either way", () => {
        expect(keyBetween(null, null)).toBe("a0");
        expect(keyBetween("a0", null)).toBe("a1");
        expect(keyBetween(null, "a0")).toBe("Zz");
        expect(keyBetween("a0", "a1")).toBe("a0V");
        expect(keyBetween("az", null)).toBe("b00");
        expect(keyBetween(null, "Z0")).toBe("Yzz");
    });

    it("always lands strictly between, and every key is valid", () => {
        const pairs: Array<[string | null, string | null]> = [
            [null, null], ["a0", null], [null, "a0"], ["a0", "a1"], ["a0", "a0V"],
            ["a0V", "a1"], ["Zz", "a0"], ["a0zzzz", "a1"], ["b00", "b01"], ["a01", "a02"],
        ];
        for (const [a, b] of pairs) {
            const key = keyBetween(a, b);
            expect(isValidPositionKey(key)).toBe(true);
            if (a !== null) expect(key > a).toBe(true);
            if (b !== null) expect(key < b).toBe(true);
        }
    });

    it("keeps keys short when adding at the top again and again", () => {
        let first: string | null = null;
        for (let i = 0; i < 5000; i++) first = keyBetween(null, first);
        expect(first!.length).toBeLessThanOrEqual(4);
    });

    it("grows slowly when inserting into the same gap again and again", () => {
        const low = "a0";
        let high = "a1";
        for (let i = 0; i < 100; i++) high = keyBetween(low, high);
        expect(high.length).toBeLessThan(25);
        expect(isValidPositionKey(high)).toBe(true);
    });

    it("rejects bad input", () => {
        expect(() => keyBetween("a1", "a0")).toThrow();
        expect(() => keyBetween("a1", "a1")).toThrow();
        expect(() => keyBetween("a10", null)).toThrow(); // trailing zero
        expect(() => keyBetween("!", null)).toThrow();
    });
});

describe("keysBetween", () => {
    it("returns n ordered keys in the gap", () => {
        for (const [a, b] of [[null, null], ["a0", null], [null, "a0"], ["a0", "a1"]] as const) {
            const keys = keysBetween(a, b, 25);
            expect(keys).toHaveLength(25);
            for (let i = 1; i < keys.length; i++) expect(keys[i - 1] < keys[i]).toBe(true);
            if (a) expect(keys[0] > a).toBe(true);
            if (b) expect(keys[keys.length - 1] < b).toBe(true);
        }
        expect(keysBetween("a0", "a1", 0)).toEqual([]);
    });
});

describe("isValidPositionKey", () => {
    it("accepts generated keys and rejects malformed ones", () => {
        expect(isValidPositionKey("a0")).toBe(true);
        expect(isValidPositionKey("a0V")).toBe(true);
        expect(isValidPositionKey("Zz")).toBe(true);
        for (const bad of [undefined, null, 3, "", "a", "a0V0", "a 0", "é0", "b0", "A" + "0".repeat(26), "a".repeat(2000)]) {
            expect(isValidPositionKey(bad)).toBe(false);
        }
    });
});

describe("compareByPosition", () => {
    it("puts unplaced notes first, newest first, then by position, ties by id", () => {
        const notes = [
            note("p2", { position: "a2" }),
            note("old", { updatedAt: 1 }),
            note("p1b", { position: "a1" }),
            note("new", { updatedAt: 5 }),
            note("p1a", { position: "a1" }),
            note("bad", { position: "!!", updatedAt: 3 }),
        ];
        expect([...notes].sort(compareByPosition).map((n) => n.id)).toEqual(["new", "bad", "old", "p1a", "p1b", "p2"]);
    });
});

describe("planOrder", () => {
    it("writes only the moved note when everything else is in order", () => {
        const order = [note("b", { position: "a1" }), note("a", { position: "a0" }), note("c", { position: "a2" })];
        const plan = planOrder(order, "b");
        expect([...plan.keys()]).toEqual(["b"]);
        expect(plan.get("b")! < "a0").toBe(true);
    });

    it("leaves a moved note that already fits alone", () => {
        const order = [note("a", { position: "a0" }), note("b", { position: "a1" }), note("c", { position: "a2" })];
        expect(planOrder(order, "b").size).toBe(0);
    });

    it("places unplaced notes around the placed ones", () => {
        const notes = [note("x"), note("a", { position: "a0" }), note("y"), note("b", { position: "a1" }), note("z")];
        const plan = planOrder(notes);
        expect([...plan.keys()].sort()).toEqual(["x", "y", "z"]);
        expect(applied(notes, plan)).toEqual(["x", "a", "y", "b", "z"]);
    });

    it("rewrites as few notes as it can when converting another order", () => {
        // Keys say a,b,c,d,e; the wanted order moves e to the front and swaps b/c.
        const wanted = ["e", "a", "c", "b", "d"].map((id, i) => note(id, { position: ["a4", "a0", "a2", "a1", "a3"][i] }));
        const plan = planOrder(wanted);
        expect(plan.size).toBe(2); // e, and one of b/c
        expect(applied(wanted, plan)).toEqual(["e", "a", "c", "b", "d"]);
    });

    it("re-places notes with duplicate keys", () => {
        const order = [note("a", { position: "a1" }), note("b", { position: "a1" }), note("c", { position: "a1" })];
        const plan = planOrder(order);
        expect(plan.size).toBe(2);
        expect(applied(order, plan)).toEqual(["a", "b", "c"]);
    });
});

describe("planMove", () => {
    const placed = [
        note("a", { position: "a0" }),
        note("b", { position: "a1" }),
        note("c", { position: "a2", isPinned: true }),
        note("d", { position: "a3" }),
        note("e", { position: "a4" }),
    ];

    it("in Custom mode, a drop changes one note", () => {
        // Others section (a, b, d, e); drag e between a and b.
        const plan = planMove(placed, "custom", ["a", "e", "b", "d"], "e");
        expect([...plan.keys()]).toEqual(["e"]);
        expect(applied(placed, plan)).toEqual(["a", "e", "b", "c", "d"]);
    });

    it("drops to the top of a filtered list", () => {
        // A label view showing only b and e; drag e above b.
        const plan = planMove(placed, "custom", ["e", "b"], "e");
        expect(applied(placed, plan)).toEqual(["a", "e", "b", "c", "d"]);
    });

    it("the first drag places notes that had no position, keeping what's on screen", () => {
        const notes = [note("n1", { updatedAt: 9 }), note("n2", { updatedAt: 8 }), ...placed];
        // On screen (Custom): n1, n2, a, b, d, e. Drag a to the top.
        const plan = planMove(notes, "custom", ["a", "n1", "n2", "b", "d", "e"], "a");
        // a's key already sorts first, so only the two new notes are written.
        expect([...plan.keys()].sort()).toEqual(["n1", "n2"]);
        expect(applied(notes, plan)).toEqual(["a", "n1", "n2", "b", "c", "d", "e"]);
    });

    it("a drag in Recent mode turns that order, with the move, into the custom order", () => {
        const notes = ["a", "b", "c", "d"].map((id, i) => note(id, { updatedAt: 10 - i, position: ["a3", "a2", "a1", "a0"][i] }));
        // Recent shows a, b, c, d (keys say the reverse). Drag d between a and b.
        const plan = planMove(notes, "recent", ["a", "d", "b", "c"], "d");
        expect(applied(notes, plan)).toEqual(["a", "d", "b", "c"]);
    });

    it("ignores the Bin and unknown notes", () => {
        const notes = [...placed, note("gone", { isDeleted: true })];
        expect(planMove(notes, "custom", ["gone", "a"], "gone").size).toBe(0);
        expect(planMove(notes, "custom", ["a", "b"], "nope").size).toBe(0);
    });
});

describe("positionForNewNote", () => {
    it("goes before every placed note, or stays unplaced if none is", () => {
        expect(positionForNewNote([note("a"), note("b")])).toBeUndefined();
        const key = positionForNewNote([note("a", { position: "a5" }), note("b", { position: "a2" }), note("c")]);
        expect(key! < "a2").toBe(true);
    });
});

describe("withLatestPosition", () => {
    it("takes the later move whichever copy won the edit", () => {
        const edited = note("x", { title: "edited", updatedAt: 20, position: "a1", positionAt: 5 });
        const moved = note("x", { updatedAt: 10, position: "a3", positionAt: 15 });
        expect(withLatestPosition(edited, moved)).toMatchObject({ title: "edited", updatedAt: 20, position: "a3", positionAt: 15 });
        expect(withLatestPosition(moved, edited)).toBe(moved);
    });

    it("never lets a copy without a position win", () => {
        const placed = note("x", { position: "a1", positionAt: 5 });
        const stripped = note("x", { updatedAt: 99 });
        expect(withLatestPosition(stripped, placed)).toMatchObject({ updatedAt: 99, position: "a1", positionAt: 5 });
        expect(withLatestPosition(placed, stripped)).toBe(placed);
    });

    it("ties keep the winner's", () => {
        const a = note("x", { position: "a1", positionAt: 5 });
        const b = note("x", { position: "a2", positionAt: 5 });
        expect(withLatestPosition(a, b)).toBe(a);
    });
});

describe("sanitizePosition", () => {
    it("drops malformed fields only", () => {
        expect(sanitizePosition({ position: "a1", positionAt: 3 })).toEqual({ position: "a1", positionAt: 3 });
        expect(sanitizePosition({ position: 7, positionAt: "soon" } as never)).toEqual({});
    });
});

describe("placeNear (where a dragged card lands)", () => {
    const ids = ["a", "b", "c", "d"];

    it("goes before or after the card under the pointer", () => {
        expect(placeNear(ids, "a", "c", "before")).toEqual(["b", "a", "c", "d"]);
        expect(placeNear(ids, "a", "c", "after")).toEqual(["b", "c", "a", "d"]);
        expect(placeNear(ids, "d", "a", "before")).toEqual(["d", "a", "b", "c"]);
    });

    it("is stable when the pointer stays in the same half", () => {
        const once = placeNear(ids, "a", "b", "after");
        expect(once).toEqual(["b", "a", "c", "d"]);
        expect(placeNear(once, "a", "b", "after")).toBe(once);
    });

    it("takes the card's place with the keyboard", () => {
        expect(placeNear(ids, "a", "c")).toEqual(["b", "c", "a", "d"]);
        expect(placeNear(ids, "c", "a")).toEqual(["c", "a", "b", "d"]);
    });

    it("leaves the list alone for itself or an unknown card", () => {
        expect(placeNear(ids, "a", "a", "after")).toBe(ids);
        expect(placeNear(ids, "a", "zz", "after")).toBe(ids);
    });
});
