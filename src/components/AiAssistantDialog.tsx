// Copyright (c) 2026. Licensed under AGPLv3.
//
// Settings surface for the Open Keep MCP Bridge. Pairing, the two consent
// switches, and the "AI Activity" log all live here; the actual bridge
// logic is owned by useMcpBridge (src/hooks/use-mcp-bridge.ts), mounted
// once in Index.tsx and passed down as the `aiBridge` prop.
import React, { useState, useEffect } from "react";
import { dateLocale, type Message, msg, t } from "@/i18n";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Bot, Undo2, Circle, Copy, Check, Eye, EyeOff, RefreshCw, ArrowLeft, ExternalLink } from "lucide-react";
import { McpBridgeState } from "@/hooks/use-mcp-bridge";
import { useBackToClose } from "@/hooks/use-back-to-close";
import { isDesktopApp } from "@/lib/platform";
import AiToolConnectSection from "@/components/AiToolConnectSection";

interface AiAssistantDialogProps {
  isOpen: boolean;
  onClose: () => void;
  aiBridge: McpBridgeState;
}

const STATUS_COPY: Record<McpBridgeState["connectionState"], { label: Message; className: string }> = {
  connected: { label: msg("Connected"), className: "text-success" },
  connecting: { label: msg("Connecting…"), className: "text-muted-foreground" },
  disconnected: { label: msg("Not connected"), className: "text-muted-foreground" },
  standby: { label: msg("Standing by"), className: "text-muted-foreground" },
  rejected: { label: msg("Pairing failed"), className: "text-destructive" },
};

// Shown under the status while it is "rejected". A failed handshake is never
// retried automatically (a squatter on the port would love that), so this
// says what to fix and the Retry button re-dials once the user has fixed it.
const REJECT_COPY: Record<NonNullable<McpBridgeState["rejectReason"]>, Message> = {
  untrusted: msg(
    "A program on this computer couldn't prove it has this pairing token, so Open Keep stopped talking to it and sent it nothing. Re-paste the token into your AI tool, restart the tool, then retry.",
  ),
  incompatible: msg(
    "The Open Keep MCP server in your AI tool is a different version from this app. Update the Open Keep extension/server, then retry.",
  ),
};

// "12s ago", "3m ago", "2h ago" in the app's language. Finer than @/i18n's
// timeAgo, which says "this minute" for the first minute.
function timeAgo(ts: number): string {
  const format = new Intl.RelativeTimeFormat(dateLocale(), { style: "narrow" });
  const seconds = Math.max(1, Math.floor((Date.now() - ts) / 1000));
  if (seconds < 60) return format.format(-seconds, "second");
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return format.format(-minutes, "minute");
  const hours = Math.floor(minutes / 60);
  return format.format(-hours, "hour");
}

const AiAssistantDialog: React.FC<AiAssistantDialogProps> = ({ isOpen, onClose, aiBridge }) => {
  const { connectionState, rejectReason, retryConnection, connectedCount, readEnabled, writeEnabled, setReadEnabled, setWriteEnabled, token, regenerateToken, activity, undoActivity, disconnectAccess } = aiBridge;
  const [revealed, setRevealed] = useState(false);
  const [copied, setCopied] = useState(false);
  const desktop = isDesktopApp();

  useBackToClose("ai-assistant", isOpen, onClose);

  const status = STATUS_COPY[connectionState];
  // Several AI tools can be paired at once, each running its own copy of the
  // server, so say how many rather than a bare "Connected".
  const statusLabel =
    connectionState === "connected" && connectedCount > 1
      ? t("Connected · {{count}} AI tools", { count: connectedCount })
      : t(status.label);
  // A token always exists now (the hook mints one), so "is anything actually
  // switched on" is the thing worth offering to revoke.
  const canRevoke = readEnabled || writeEnabled || connectionState === "connected";

  const copyToken = async () => {
    try {
      await navigator.clipboard.writeText(token);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard can be blocked (insecure context, permissions). Reveal the
      // token instead so it can still be copied by hand.
      setRevealed(true);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="w-[calc(100%-2rem)] sm:max-w-md max-h-[85vh] flex flex-col rounded-dialog">
        <DialogHeader className="flex flex-row items-start gap-2 space-y-0 text-start">
          <Button variant="ghost" size="icon" onClick={onClose} className="touch-target shrink-0 mt-0 h-8 w-8">
            <ArrowLeft className="h-5 w-5 text-secondary rtl:-scale-x-100" />
            <span className="sr-only">{t("Back")}</span>
          </Button>
          <div className="flex flex-col gap-1">
            <DialogTitle className="flex items-center gap-2 text-text-primary dark:text-text-primary">
              <Bot className="h-5 w-5" />
              {t("AI Assistant Access")}
            </DialogTitle>
            <DialogDescription>
              {desktop
                ? t("Let a paired AI tool (via the Open Keep MCP server, running on this computer) search, read, and manage your notes while Open Keep is open. Off by default.")
                : t("Let a paired AI tool (via the Open Keep MCP server, running on this computer) search, read, and manage your notes while this tab is open. Off by default.")}
            </DialogDescription>
          </div>
        </DialogHeader>

        <div className="flex flex-col gap-5 overflow-y-auto pe-1">
          <div className="flex items-center gap-2 text-sm">
            <Circle className={`h-2.5 w-2.5 fill-current ${status.className}`} />
            <span className={status.className}>{statusLabel}</span>
            {connectionState === "rejected" && (
              <Button variant="outline" size="sm" className="ms-auto h-7 text-text-primary dark:text-text-primary" onClick={retryConnection}>
                {t("Retry")}
              </Button>
            )}
            {connectionState === "standby" && (
              <Button variant="outline" size="sm" className="ms-auto h-7 text-text-primary dark:text-text-primary" onClick={retryConnection}>
                {t("Use this window")}
              </Button>
            )}
          </div>
          {connectionState === "rejected" && rejectReason && (
            <p className="-mt-3 text-xs text-muted-foreground">{t(REJECT_COPY[rejectReason])}</p>
          )}
          {connectionState === "standby" && (
            <p className="-mt-3 text-xs text-muted-foreground">
              {t("Another Open Keep window with this pairing token is connected to your AI tool, so the AI is working with that window's notes. This one takes over if that one closes.")}
            </p>
          )}

          {desktop && <AiToolConnectSection token={token} />}

          <div className="flex flex-col gap-2">
            <Label htmlFor="ai-pairing-token" className="text-text-primary dark:text-text-primary">{t("Your pairing token")}</Label>
            <p className="text-xs text-muted-foreground">
              {desktop
                ? t("Only needed for the separate Open Keep extension, for example to use app.openkeep.net in a browser. Tools connected above don't need it. Treat it like a password.")
                : t("Copy this and paste it into the Open Keep extension when you install it in your AI tool. Treat it like a password.")}
            </p>
            <div className="flex gap-2">
              <Input
                id="ai-pairing-token"
                type={revealed ? "text" : "password"}
                readOnly
                value={token}
                onFocus={(e) => e.currentTarget.select()}
                className="font-mono text-xs text-text-primary dark:text-text-primary"
              />
              <Button
                variant="outline"
                size="icon"
                className="shrink-0 text-text-primary dark:text-text-primary"
                aria-label={revealed ? t("Hide token") : t("Show token")}
                onClick={() => setRevealed((v) => !v)}
              >
                {revealed ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </Button>
              <Button
                variant="outline"
                size="icon"
                className="shrink-0 text-text-primary dark:text-text-primary"
                aria-label={t("Copy token")}
                onClick={copyToken}
              >
                {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              </Button>
            </div>
            <button
              type="button"
              className="self-start inline-flex items-center gap-1 text-xs text-muted-foreground hover:underline"
              onClick={() => { regenerateToken(); setCopied(false); }}
            >
              <RefreshCw className="h-3 w-3" />
              {t("Generate a new token")}
            </button>
            <a
              href="https://github.com/HotshotJacko1/Open-Keep/releases/latest"
              target="_blank"
              rel="noopener noreferrer"
              className="self-start inline-flex items-center gap-1 text-xs text-muted-foreground hover:underline"
            >
              <ExternalLink className="h-3 w-3" />
              {t("Get the extension and setup guide")}
            </a>
          </div>

          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <Label htmlFor="ai-read-toggle" className="text-text-primary dark:text-text-primary">{t("Let AI read notes")}</Label>
                <p className="text-xs text-muted-foreground">{t("Search and view your notes.")}</p>
              </div>
              <Switch id="ai-read-toggle" checked={readEnabled} onCheckedChange={setReadEnabled} />
            </div>
            <div className="flex items-center justify-between gap-4">
              <div>
                <Label htmlFor="ai-write-toggle" className="text-text-primary dark:text-text-primary">{t("Let AI create, edit & delete notes")}</Label>
                <p className="text-xs text-muted-foreground">
                  {t("Deletes are recoverable from the bin for 30 days, same as deleting by hand. Every change gets a one-click Undo below.")}
                </p>
              </div>
              <Switch id="ai-write-toggle" checked={writeEnabled} onCheckedChange={setWriteEnabled} />
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <Label className="text-text-primary dark:text-text-primary">{activity.length > 0 ? t("AI Activity ({{count}})", { count: activity.length }) : t("AI Activity")}</Label>
            {activity.length === 0 ? (
              <p className="text-xs text-muted-foreground">{t("No AI activity yet this session.")}</p>
            ) : (
              <ScrollArea className="h-40 rounded-md border">
                <div className="flex flex-col divide-y">
                  {activity.map((entry) => (
                    <div key={entry.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                      <div className="min-w-0">
                        <p className="truncate text-muted-foreground">{entry.label}</p>
                        <p className="text-xs text-muted-foreground">{timeAgo(entry.timestamp)}</p>
                      </div>
                      <Button variant="ghost" size="sm" className="shrink-0" onClick={() => undoActivity(entry.id)}>
                        <Undo2 className="h-3.5 w-3.5 me-1 rtl:-scale-x-100" />
                        {t("Undo")}
                      </Button>
                    </div>
                  ))}
                </div>
              </ScrollArea>
            )}
          </div>

          {canRevoke && (
            <div className="flex flex-col gap-1">
              <Button variant="destructive" className="w-full" onClick={() => { disconnectAccess(); setCopied(false); }}>
                {t("Disconnect AI access")}
              </Button>
              <p className="text-xs text-muted-foreground">
                {desktop
                  ? t("Turns both switches off and retires this token, so the Open Keep extension stops working until you paste in the new one. Tools connected above pick up the new token by themselves when you switch access back on.")
                  : t("Turns both switches off and retires this token, so anything paired with it stops working. A new token is issued for next time.")}
              </p>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default AiAssistantDialog;
