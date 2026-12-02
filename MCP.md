# Connecting Open Keep to an AI assistant

Open Keep can expose your notes to an AI tool that speaks
[MCP](https://modelcontextprotocol.io) — Claude Desktop, Claude Code, and others.
Once connected, you can ask the AI to search your notes, pull one up, draft a new
one, tidy up your tags, and so on.

It is off by default and stays off until you switch it on.

## How it works

Your notes live on your device, and they stay there. Nothing is uploaded to run this.

```
AI tool  ──MCP──▶  Open Keep MCP server  ◀──local connection──  Open Keep
(Claude, etc.)     (runs on your computer)              (the desktop app or a browser tab)
```

The MCP server is a small relay. It holds no notes of its own — it passes each
request to Open Keep (the Windows desktop app, or a browser tab), which answers
from the notes it already has.
The connection is local to your machine (`127.0.0.1`), and it only works while:

- Open Keep is open (the desktop app, even minimised to the tray, or a tab), **and**
- you have switched access on in Settings, **and**
- both sides hold the same pairing token.

The token itself is never sent over that connection. Instead the two sides
prove to each other that they hold it (an HMAC-SHA256 challenge-response over
fresh random nonces, tied to the port in use), and the Open Keep server has to
prove it *first*: until it does, Open Keep sends it nothing derived from the token
and won't answer a single request. So another program that happens to be
listening on one of the ports learns nothing, and gets nothing.

Close Open Keep and the AI simply gets "Open Keep is not connected". Nothing
happens behind your back.

## Setup

### With the Windows desktop app (easiest)

The desktop app is its own MCP server: an AI tool starts `open-keep.exe --mcp`
from the Open Keep install, so there is nothing else to install, no Node.js, and
no token to copy (those copies read it from the app, through Windows Credential
Manager, and follow it when you generate a new one).

1. In Open Keep, go to **Settings → AI Assistant Access**.
2. Under **Connect an AI tool**:
   - **Claude Desktop:** click **Add to Claude Desktop**, then quit and reopen
     Claude Desktop. (If you installed the Open Keep extension before, remove it
     in Claude Desktop's **Settings → Extensions**, or the tools appear twice.)
   - **Claude Code:** click **Copy command** next to it and run that in a
     terminal. It looks like
     `claude mcp add --scope user open-keep -- "C:\Users\you\AppData\Local\Open Keep\open-keep.exe" --mcp`.
   - **Codex or ChatGPT desktop:** the same, with `codex mcp add open-keep -- ... --mcp`.
   - **Anything else** that can start a local MCP server (Cursor, VS Code, Gemini
     CLI, LM Studio...): **Copy config** gives the entry for its list of MCP
     servers: a `command` (the path to `open-keep.exe`) and `args: ["--mcp"]`.
3. Turn on *Let AI read notes*, and *Let AI create, edit & delete notes* if you
   want that too. The status dot turns green once the AI tool has started.

Open Keep has to be running (the tray is enough) for the AI to reach your notes.
Updating Open Keep closes these copies too, so restart your AI tool after an
update.

### Claude Desktop, with Open Keep in a browser

1. **Get your pairing token.** In Open Keep, go to **Settings → AI Assistant
   Access**. Copy the token shown there.
2. **Download the extension.** Grab `open-keep.mcpb` from the newest
   [MCP server release](https://github.com/HotshotJacko1/Open-Keep/releases?q=mcp-v&expanded=true).
3. **Install it.** In Claude Desktop, go to **Settings → Extensions → Advanced
   settings → Install Extension…** and pick the file you downloaded. (Dragging
   the file onto the Claude Desktop window works too. Double-clicking only works
   if Windows/macOS has associated `.mcpb` files with Claude Desktop, which isn't
   always the case — use the Settings route if nothing happens.) Claude Desktop
   will ask for the **pairing token** — paste what you copied in step 1.
4. **Switch access on.** Back in Open Keep, turn on *Let AI read notes*, and
   *Let AI create, edit & delete notes* if you want that too. The status dot
   should turn green.

You don't need Node.js or a terminal — Claude Desktop ships its own runtime for
extensions.

The extension is currently unsigned, so Claude Desktop will warn that the
publisher can't be verified. That's expected for now.

### Other AI tools, with Open Keep in a browser

Nothing here is Claude-specific — this is an ordinary MCP server, and any tool
that can launch a *local* one can use it. That includes ChatGPT's desktop app,
Gemini CLI, Claude Code, Cursor, Windsurf, Zed, Cline, VS Code's agent mode and
others. Tools that only accept *remote* MCP servers over HTTP can't, because the
server has to run on the same machine as your browser to reach `127.0.0.1` —
ChatGPT on the web, for instance, won't work, though its desktop app will.

One-click extensions are a Claude Desktop feature; everything else is configured
by hand. Those tools also need [Node.js](https://nodejs.org) 18 or newer
installed — Claude Desktop bundles its own runtime, nothing else does.

```bash
git clone https://github.com/HotshotJacko1/Open-Keep.git
cd Open-Keep/mcp-server
npm install
npm run build
```

Then point your client at it, passing the token from **Settings → AI Assistant
Access**:

```json
{
  "mcpServers": {
    "open-keep": {
      "command": "node",
      "args": ["/absolute/path/to/Open-Keep/mcp-server/dist/index.js"],
      "env": { "OPENKEEP_MCP_TOKEN": "paste-your-token-here" }
    }
  }
}
```

On Windows, escape the backslashes: `"C:\\Users\\you\\Open-Keep\\mcp-server\\dist\\index.js"`.

ChatGPT's desktop app uses TOML rather than JSON, in `~/.codex/config.toml`
(or Settings → MCP servers), with the same three keys:

```toml
[mcp_servers.open-keep]
command = "node"
args = ["/absolute/path/to/Open-Keep/mcp-server/dist/index.js"]
env = { OPENKEEP_MCP_TOKEN = "paste-your-token-here" }
```

You can run several tools against Open Keep at the same time — each starts its
own copy of the server and takes its own port, and they all talk to the same
Open Keep window. Give them all the same token, copied from that window.

## Commands

Nineteen tools, in four groups. Reading is governed by one switch in Open Keep;
creating, editing and deleting by a second, separate one.

### Reading notes

| Command | What it does |
| --- | --- |
| `list_all_notes` | Lists your notes as summaries — title, tags, pinned/archived, timestamps. Notes in the bin are excluded. |
| `search_notes` | Searches your notes by text, across both title and content. |
| `get_note` | Fetches the full content of one note by id. |

### Writing notes

| Command | What it does |
| --- | --- |
| `create_note` | Creates a note, or a checklist if its first line starts with `- [ ]`. Automatically tagged `ai-created`. |
| `update_note` | Replaces a note's title and/or content. A checklist's content is the whole list, one item per line. |
| `append_to_note` | Adds text to the end of a note. In a checklist, each line becomes an item. |
| `prepend_to_note` | Adds text to the start of a note. In a checklist, each line becomes an item. |
| `delete_note` | Moves a note to the bin — recoverable for 30 days, exactly like deleting it yourself. It cannot delete permanently. |

### Checklists

Items are picked out by their text. If an item isn't there, or several share that
text, the command says so and changes nothing.

| Command | What it does |
| --- | --- |
| `add_checklist_items` | Adds items to the start or end of a checklist, or under an existing item. |
| `check_checklist_items` | Ticks or unticks items. An item's sub-items go with it, as in the app. |
| `edit_checklist_item` | Changes one item's text, keeping its tick and position. |
| `remove_checklist_items` | Removes items. An item's sub-items go with it, as in the app. |

### Tags

| Command | What it does |
| --- | --- |
| `list_tags` | Lists every tag in use across your notes. |
| `get_tag_by_id` | Looks up a single tag by name. |
| `get_notes_by_tag` | Lists every note carrying a given tag. |
| `add_tags_to_note` | Adds one or more tags to a note. |
| `remove_tags_from_note` | Removes one or more tags from a note. |
| `rename_tag` | Renames a tag everywhere it appears. |
| `delete_tag` | Removes a tag from every note carrying it. Doesn't delete any notes. |

## What keeps this safe

- **Two separate switches.** Reading and writing are granted independently. Read
  access alone means nothing can be changed.
- **Nothing is deleted permanently.** `delete_note` moves a note to the bin, the
  same as deleting it by hand. Emptying the bin is still something only you can do.
- **Every change can be undone.** Each write shows up in the **AI Activity** list
  in Settings with an Undo button, and pops a toast with Undo at the moment it
  happens.
- **Changes are labelled.** Notes the AI creates get an `ai-created` tag; notes it
  edits get `ai-edited`. You can always see what it touched.
- **Checklists stay checklists.** Edits change the items they name and leave the
  rest, including ticks, order and sub-items. An edit that would go over a size
  limit is refused rather than cut short.
- **Revocable.** *Disconnect AI access* in Settings turns both switches off and
  retires the pairing token, so anything paired with it stops working.
- **Only the real server gets in.** The pairing token never crosses the local
  connection, and the MCP server must prove it holds the token before Open Keep
  reveals anything or answers any request. If whatever is listening can't prove
  it, Open Keep drops that connection, stops trying that port, and shows
  *Pairing failed* rather than quietly retrying. (Note the read/write switches
  control what a *paired* server may do; this check decides who gets paired.)

## Troubleshooting

**Status says "Not connected".** The MCP server only runs while your AI tool has
it running. Open Claude Desktop (or whichever client) and check the extension is
enabled. Also make sure at least one of the two switches is on.

**Status says "Pairing failed".** Something on one of the bridge ports couldn't
prove it holds the token in Open Keep. Usually that just means the token in your
AI tool doesn't match: copy it again from Settings → AI Assistant Access, paste
it into the tool, restart the tool, then press **Retry**. If you clicked
*Generate a new token*, the old one stopped working and needs re-pasting. Open
Keep does not retry a failed port on its own — press Retry (or change the token
or a switch) once you've fixed it. If it keeps failing and you're sure the token
matches, something other than the Open Keep server may be using the port.

If the message says the server is a **different version**, the Open Keep
extension/MCP server and the app speak different versions of the bridge
protocol (the handshake changed in protocol v2). Update the extension, reload
Open Keep, and retry.

**The AI says Open Keep isn't connected.** Open Keep is probably closed or
locked. Open the desktop app or your Open Keep tab, unlock it, and try again —
that window is what actually answers.

**Status says "Standing by".** Another Open Keep window that uses the same
pairing token (the desktop app and a browser tab, say) is connected to your AI
tool, and the AI is working with *that* window's notes. Only one window is
connected at a time. The one standing by takes over by itself when the other
closes, or straight away if you press **Use this window**. The desktop app and
the browser keep separate notes and separate tokens, so this only happens if you
copied one token into both.

**Using more than one AI tool.** Each one runs its own copy of the server, and
they take the first free port from `8420` upwards, so they don't fight over one.
Open Keep connects to all of them — you can use Claude Desktop and another MCP
client at the same time against the same window.

**Ports 8420-8424 are all in use.** Something else on your machine has taken the
whole range. Change the base port in the extension's settings in Claude Desktop;
Open Keep follows.

## Building the extension yourself

```bash
cd mcp-server
npm install
npm run pack:mcpb    # writes build/open-keep.mcpb
npm test             # 83 assertions: the server end to end, plus the app's
                     # bridge client against fake servers that can't prove the token
npm run test:relay   # the same tests against the desktop app's built-in server
                     # (build it first: cargo build in src-tauri)
```
