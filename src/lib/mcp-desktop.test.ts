// Copyright (c) 2026. Licensed under AGPLv3.
import { describe, expect, it } from "vitest";
import { relaySetupSnippets } from "@/lib/mcp-desktop";

const command = { command: "/home/a/Open Keep.AppImage", args: ["--mcp"] };

describe("AI tool setup snippets", () => {
    it("leaves the token out when the keyring hands it over", () => {
        const s = relaySetupSnippets(command);
        expect(s.claudeCode).toBe('claude mcp add --scope user open-keep -- "/home/a/Open Keep.AppImage" --mcp');
        expect(s.codex).toBe('codex mcp add open-keep -- "/home/a/Open Keep.AppImage" --mcp');
        expect(JSON.parse(s.json)).toEqual({ "open-keep": command });
    });

    it("passes the token as OPENKEEP_MCP_TOKEN with no keyring", () => {
        const s = relaySetupSnippets(command, "tok123");
        expect(s.claudeCode).toBe('claude mcp add --scope user -e OPENKEEP_MCP_TOKEN=tok123 open-keep -- "/home/a/Open Keep.AppImage" --mcp');
        expect(s.codex).toBe('codex mcp add open-keep --env OPENKEEP_MCP_TOKEN=tok123 -- "/home/a/Open Keep.AppImage" --mcp');
        expect(JSON.parse(s.json)).toEqual({ "open-keep": { ...command, env: { OPENKEEP_MCP_TOKEN: "tok123" } } });
    });
});
