// Copyright (c) 2026. Licensed under AGPLv3.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// iOS fails the first request to a server on the local network while it asks
// whether the app may use that network. Connecting has to wait for the answer.

const device = vi.hoisted(() => ({
    platform: "ios",
    request: vi.fn<() => Promise<unknown>>(),
    listeners: new Set<(state: { isActive: boolean }) => void>(),
}));

vi.mock("@capacitor/core", () => ({
    Capacitor: { isNativePlatform: () => true, getPlatform: () => device.platform },
    registerPlugin: () => ({}),
    CapacitorHttp: { request: device.request },
}));
vi.mock("@capacitor/app", () => ({
    App: {
        addListener: async (_event: string, listener: (state: { isActive: boolean }) => void) => {
            device.listeners.add(listener);
            return { remove: async () => { device.listeners.delete(listener); } };
        },
    },
}));
vi.mock("@/lib/note-storage", () => ({ encryptData: vi.fn(), decryptData: vi.fn() }));
vi.mock("@/lib/image-storage", () => ({}));
vi.mock("@/lib/platform", () => ({ isDesktopApp: () => false, hasNativeStorage: () => true }));

import { probeWebDav } from "./webdav";

const home = { serverUrl: "http://192.168.1.10:8080/", folder: "Notes", username: "a", password: "b" };
const setActive = (isActive: boolean) => device.listeners.forEach((listener) => listener({ isActive }));
const offline = () => Promise.reject(new Error("The Internet connection appears to be offline."));
const notThereYet = async () => ({ status: 404, headers: {}, data: "" });

/** Follows a probe without leaving a rejection unhandled while timers advance. */
const follow = (probe: Promise<void>) => {
    const result = { done: false, error: null as Error | null };
    void probe.then(() => { result.done = true; }, (error: Error) => { result.done = true; result.error = error; });
    return result;
};

describe("connecting to WebDAV during iOS's local network prompt", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        device.platform = "ios";
        device.listeners.clear();
        device.request.mockReset();
    });
    afterEach(() => { vi.useRealTimers(); });

    it("waits for the answer, however long it takes, then connects", async () => {
        let allowed = false;
        device.request.mockImplementation(() => (allowed ? notThereYet() : offline()));
        const result = follow(probeWebDav(home));
        await vi.advanceTimersByTimeAsync(300);
        setActive(false);
        await vi.advanceTimersByTimeAsync(120_000);
        expect(result.done).toBe(false);
        expect(device.request).toHaveBeenCalledTimes(1);

        setActive(true);
        await vi.advanceTimersByTimeAsync(1500); // the permission isn't there at once
        allowed = true;
        await vi.advanceTimersByTimeAsync(1500);
        expect(result).toEqual({ done: true, error: null });
        expect(device.listeners.size).toBe(0);
    });

    it("says where to allow it when the answer was no", async () => {
        device.request.mockImplementation(offline);
        const result = follow(probeWebDav(home));
        await vi.advanceTimersByTimeAsync(300);
        setActive(false);
        await vi.advanceTimersByTimeAsync(2000);
        setActive(true);
        await vi.advanceTimersByTimeAsync(10_000);
        expect(result.error?.message).toContain("Local Network");
        expect(device.listeners.size).toBe(0);
    });

    it("gives up after a few seconds when iOS doesn't ask", async () => {
        device.request.mockImplementation(offline);
        const result = follow(probeWebDav({ ...home, serverUrl: "https://cloud.example.com/" }));
        await vi.advanceTimersByTimeAsync(4000);
        expect(result.error?.message).toBe("Couldn't reach the WebDAV server. (The Internet connection appears to be offline.)");
        expect(device.request).toHaveBeenCalledTimes(3);
    });

    it("doesn't repeat a request that timed out", async () => {
        device.request.mockImplementation(() => new Promise((_, reject) => setTimeout(() => reject(new Error("timed out")), 60_000)));
        const result = follow(probeWebDav(home));
        await vi.advanceTimersByTimeAsync(61_000);
        expect(result.done).toBe(true);
        expect(device.request).toHaveBeenCalledTimes(1);
    });

    it("doesn't retry a wrong password, or on Android", async () => {
        device.request.mockResolvedValue({ status: 401, headers: {}, data: "" });
        await expect(probeWebDav(home)).rejects.toThrow("didn't accept that username and password");
        device.platform = "android";
        device.request.mockReset().mockImplementation(offline);
        await expect(probeWebDav(home)).rejects.toThrow("Couldn't reach the WebDAV server.");
        expect(device.request).toHaveBeenCalledTimes(1);
    });
});
