// Copyright (c) 2026. Licensed under AGPLv3.
import { afterEach, describe, expect, it, vi } from "vitest";

const platform = vi.hoisted(() => ({ name: "ios" }));
vi.mock("@capacitor/core", () => ({ Capacitor: { getPlatform: () => platform.name } }));

import { usesIosBranding } from "./ios-branding";
import { GoogleKeepImporter } from "@/utils/importers/google-keep";

afterEach(() => { platform.name = "ios"; });

describe("the iOS app's own branding", () => {
    it("is used on iOS only", () => {
        expect(usesIosBranding()).toBe(true);
        for (const other of ["android", "web"]) {
            platform.name = other;
            expect(usesIosBranding()).toBe(false);
        }
    });

    it("doesn't name Google Keep after an import", () => {
        expect(new GoogleKeepImporter().name).toBe("Takeout");
        platform.name = "android";
        expect(new GoogleKeepImporter().name).toBe("Google Keep");
    });
});
