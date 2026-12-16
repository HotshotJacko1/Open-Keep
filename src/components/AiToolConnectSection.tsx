// Copyright (c) 2026. Licensed under AGPLv3.
//
// Desktop app only: set up an AI tool to start Open Keep itself as its MCP
// server (`Open Keep.exe --mcp`). One click for Claude Desktop (Windows), a
// command to copy for the rest. No token involved: those copies read it from
// the app through the system keyring. A Linux desktop without one gets the
// token in the copied setup instead.
import React, { useEffect, useState } from "react";
import { type Message, msg, t } from "@/i18n";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Check, Copy } from "lucide-react";
import { showError, showSuccess } from "@/utils/toast";
import { addToClaudeDesktop, getRelayCommand, relaySetupSnippets, type RelayCommand } from "@/lib/mcp-desktop";
import { getDesktopInfo } from "@/lib/desktop-info";
import { desktopOs } from "@/lib/platform";

type Snippets = ReturnType<typeof relaySetupSnippets>;

const OTHER_TOOLS: { key: keyof Snippets; label: Message; hint: Message }[] = [
  { key: "claudeCode", label: msg("Claude Code"), hint: msg("Run in a terminal") },
  { key: "codex", label: msg("Codex or ChatGPT desktop"), hint: msg("Run in a terminal") },
  { key: "json", label: msg("Any other MCP app"), hint: msg("Add to its MCP servers list") },
];

const AiToolConnectSection: React.FC<{ token: string }> = ({ token }) => {
  const [command, setCommand] = useState<RelayCommand | null>(null);
  const [noKeyring, setNoKeyring] = useState(false);
  const [adding, setAdding] = useState(false);
  const [copied, setCopied] = useState<keyof Snippets | null>(null);
  // Add to Claude Desktop writes Claude Desktop's Windows settings files (mcp/setup.rs): Windows only.
  const offerClaudeDesktop = desktopOs() !== "linux";

  useEffect(() => {
    getRelayCommand()
      .then(setCommand)
      .catch((err) => console.warn("Could not get the MCP command:", err));
    getDesktopInfo()
      .then((info) => setNoKeyring(!info.keyringAvailable))
      .catch((err) => console.warn("Could not read the desktop info:", err));
  }, []);

  const snippets = command ? relaySetupSnippets(command, noKeyring ? token : undefined) : null;

  const connectClaudeDesktop = async () => {
    setAdding(true);
    try {
      const { changed } = await addToClaudeDesktop();
      showSuccess(
        changed
          ? t("Added to Claude Desktop. Quit and reopen Claude Desktop to use it.")
          : t("Open Keep is already in Claude Desktop. If it doesn't show up, quit and reopen Claude Desktop.")
      );
    } catch (err) {
      showError(typeof err === "string" ? err : t("Couldn't add Open Keep to Claude Desktop."));
    } finally {
      setAdding(false);
    }
  };

  const copy = async (key: keyof Snippets) => {
    if (!snippets) return;
    try {
      await navigator.clipboard.writeText(snippets[key]);
      setCopied(key);
      window.setTimeout(() => setCopied((c) => (c === key ? null : c)), 2000);
    } catch {
      showError(t("Couldn't copy to the clipboard."));
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <Label className="text-text-primary dark:text-text-primary">{t("Connect an AI tool")}</Label>
      <p className="text-xs text-muted-foreground">
        {noKeyring
          ? t("The AI tool starts Open Keep's own MCP server, so there's nothing else to install. With no system keyring, the setup below includes your pairing token: set the tool up again if you make a new one.")
          : t("The AI tool starts Open Keep's own MCP server, so there's nothing else to install and no token to paste.")}
      </p>
      {offerClaudeDesktop && (
        <>
          <Button
            variant="outline"
            className="justify-start text-text-primary dark:text-text-primary"
            onClick={connectClaudeDesktop}
            disabled={adding}
          >
            {t("Add to Claude Desktop")}
          </Button>
          <p className="text-xs text-muted-foreground">
            {t("If you installed the Open Keep extension in Claude Desktop before, remove it in Claude Desktop's Settings > Extensions, or Open Keep will appear twice.")}
          </p>
        </>
      )}
      <div className="flex flex-col divide-y rounded-md border">
        {OTHER_TOOLS.map(({ key, label, hint }) => (
          <div key={key} className="flex items-center justify-between gap-2 px-3 py-2">
            <div className="min-w-0">
              <p className="text-sm text-text-primary dark:text-text-primary">{t(label)}</p>
              <p className="text-xs text-muted-foreground">{t(hint)}</p>
            </div>
            <Button
              variant="ghost"
              size="sm"
              className="shrink-0 text-text-primary dark:text-text-primary"
              disabled={!snippets}
              onClick={() => copy(key)}
              aria-label={t("Copy setup for {{tool}}", { tool: t(label) })}
            >
              {copied === key ? <Check className="h-3.5 w-3.5 me-1" /> : <Copy className="h-3.5 w-3.5 me-1" />}
              {key === "json" ? t("Copy config") : t("Copy command")}
            </Button>
          </div>
        ))}
      </div>
    </div>
  );
};

export default AiToolConnectSection;
