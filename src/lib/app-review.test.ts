import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const requestReview = vi.fn();
const isNativePlatform = vi.fn();

vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform } }));
vi.mock("@capacitor-community/in-app-review", () => ({ InAppReview: { requestReview } }));

const load = async (flavor: string) => {
    vi.resetModules();
    vi.stubEnv("VITE_APP_FLAVOR", flavor);
    return (await import("./app-review")).requestAppReview;
};

beforeEach(() => {
    requestReview.mockReset().mockResolvedValue(undefined);
    isNativePlatform.mockReset().mockReturnValue(true);
});

afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
});

describe("requestAppReview", () => {
    it.each(["", "play"])("asks the store in the native app (flavor %j)", async (flavor) => {
        await (await load(flavor))();
        expect(requestReview).toHaveBeenCalledOnce();
    });

    it.each(["fdroid", "selfhost"])("never asks in the %s build", async (flavor) => {
        await (await load(flavor))();
        expect(requestReview).not.toHaveBeenCalled();
    });

    it("does nothing on web and desktop", async () => {
        isNativePlatform.mockReturnValue(false);
        await (await load("play"))();
        expect(requestReview).not.toHaveBeenCalled();
    });

    it("doesn't throw when the store can't be reached", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        requestReview.mockRejectedValue(new Error("Request review task Failed"));
        await expect((await load("play"))()).resolves.toBeUndefined();
        expect(warn).toHaveBeenCalledOnce();
    });
});
