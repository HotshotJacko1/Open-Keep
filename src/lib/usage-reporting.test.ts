// Copyright (c) 2026. Licensed under AGPLv3.
//
// The daily usage report says which kind of Open Keep sent it, so use and
// retention can be counted per platform (who could buy Cloud on Play, say).
import { describe, it, expect, vi, beforeEach } from "vitest";

const upsert = vi.hoisted(() => vi.fn(async (_row: Record<string, unknown>, _options: unknown) => ({ error: null })));

vi.mock("@/integrations/supabase/client", () => ({
    supabase: {
        from: () => ({
            upsert,
            select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
        }),
    },
}));
vi.mock("@capacitor/core", () => ({ Capacitor: { getPlatform: () => "android" } }));
vi.mock("@/lib/platform", () => ({ desktopOs: () => null }));

class MemoryStorage {
    private map = new Map<string, string>();
    getItem(key: string) { return this.map.get(key) ?? null; }
    setItem(key: string, value: string) { this.map.set(key, String(value)); }
    removeItem(key: string) { this.map.delete(key); }
    clear() { this.map.clear(); }
}
const storage = new MemoryStorage();
vi.stubGlobal("localStorage", storage);

const { usagePlatformOf, reportLaunch } = await import("@/lib/usage-reporting");

describe("Which kind of Open Keep the usage report names", () => {
    it.each([
        ["android", null, "play", "android"],
        ["android", null, "fdroid", "android-fdroid"],
        ["ios", null, "play", "ios"],
        ["web", null, "play", "web"],
        ["web", null, "selfhost", "web"],
        // The desktop app is the web build, so Capacitor says "web" there.
        ["web", "windows", "play", "windows"],
        ["web", "linux", "play", "linux"],
    ] as const)("%s, desktop %s, flavor %s → %s", (capacitor, desktop, flavor, expected) => {
        expect(usagePlatformOf(capacitor, desktop, flavor)).toBe(expected);
    });

    beforeEach(() => {
        upsert.mockClear();
        storage.clear();
        storage.setItem("feedback-prompt-seeded", "true");
    });

    it("sends the platform with the daily last_login, once a day", async () => {
        await reportLaunch("user-1");
        await reportLaunch("user-1");
        expect(upsert).toHaveBeenCalledTimes(1);
        const [row, options] = upsert.mock.calls[0];
        expect(row).toMatchObject({ user_id: "user-1", platform: "android" });
        expect(typeof row.last_login).toBe("string");
        expect(options).toEqual({ onConflict: "user_id" });
    });
});
