// Copyright (c) 2026. Licensed under AGPLv3.
import { describe, expect, it } from "vitest";

import { encryptionOffWording, pinRequiredText } from "./sync-conflict-wording";

/**
 * A first connect (no last-synced time for the provider) has no history to talk
 * about: nothing "changed", and no other device "turned encryption off". A device
 * whose key came from the system keyring hits both panels on its first connect.
 */
describe("sync conflict wording", () => {
  it("asks for the PIN on a first connect without saying anything changed", () => {
    const text = pinRequiredText("Dropbox", true);
    expect(text).toContain("Dropbox");
    expect(text).not.toMatch(/changed|last checked/);
  });

  it("asks to keep syncing once this device has synced before", () => {
    expect(pinRequiredText("Dropbox", false)).toMatch(/keep syncing with Dropbox/);
    expect(pinRequiredText("Dropbox", true)).toMatch(/start syncing with Dropbox/);
  });

  it("doesn't blame another device for an unencrypted cloud copy on a first connect", () => {
    const wording = encryptionOffWording("WebDAV", true);
    const all = Object.values(wording).join("\n");
    expect(all).not.toMatch(/another device|other one|no longer|back on|again/i);
    expect(wording.title).toContain("WebDAV");
    expect(wording.explanation).toContain("WebDAV");
  });

  it("says another device turned encryption off once this device has synced before", () => {
    const wording = encryptionOffWording("WebDAV", false);
    expect(wording.title).toBe("Encryption was turned off on another device");
    expect(wording.turnOnForAllButton).toBe("Turn Encryption Back On for All Devices");
  });
});
