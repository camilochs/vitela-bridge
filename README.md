# vitela-bridge

The agent bridge for [Vitela](https://vitela.artificialfallibility.com), the editor for ExactTeX.

It is a small program that runs on your machine. Your coding agent talks to it over the
[Model Context Protocol](https://modelcontextprotocol.io) (MCP); it talks to the Vitela tab open in your
browser. Every tool the agent calls runs inside that tab — the project, the compiler and the TeX engine are
all there — and the answer comes back. Nothing leaves your machine.

One rule makes it safe to hand an agent the keys: **the agent never edits text.** A change it proposes lands
in your document as an ExactTeX revision, signed `agent`, that you accept or reject in Vitela's review margin
like any other suggestion.

The full guide, with screenshots: <https://vitela.artificialfallibility.com/agent>.

## Install

Node 20 or newer. No install step: `npx` fetches and runs it.

**Claude Code**

```sh
claude mcp add vitela-bridge -- npx -y github:camilochs/vitela-bridge
```

**Codex**

```sh
codex mcp add vitela-bridge -- npx -y github:camilochs/vitela-bridge
```

**Cursor, Windsurf, Zed, Claude Desktop and other MCP clients** — add to the client's MCP configuration:

```json
{
  "mcpServers": {
    "vitela-bridge": {
      "command": "npx",
      "args": ["-y", "github:camilochs/vitela-bridge"]
    }
  }
}
```

## Pair

1. Start your agent. The bridge starts with it. Ask the agent for the pairing code once — or for the
   pairing link (`bridge_status` returns both: `code`, and `link` of the form
   `https://vitela.artificialfallibility.com/app?pair=123456`, which pairs the tab by itself when opened).
2. Open Vitela, press **Agent** in the header, type the code (or open the link). The card says
   *Connected* and closes.
3. Work. The agent reads the project, runs the check, compiles, verifies the bibliography, and
   proposes changes you accept or reject in the margin. **Reply** on a card writes a note the agent
   reads; it withdraws that proposal and sends a better one.

The code is stable on this machine — made once, kept in `~/.config/vitela-bridge/code`, reused on every
start — and Vitela remembers it in the browser, so after the first time pressing **Agent** connects by
itself. To get a new code, delete that file or set `VITELA_BRIDGE_CODE`.

## Several sessions, one bridge

One machine runs one shared bridge, and every tab pairs with it using the same code — so two agent
sessions can drive two papers at once, with no ports or codes to juggle.

1. Start each session as usual; both spawn the bridge with the same port and code. The first to start
   holds the port and becomes the shared bridge; the next finds the port busy and attaches to it.
   Nothing to configure.
2. Open a Vitela tab per paper and pair each with the same code (Agent button, or `…/app?pair=123456`).
3. In each session, open its paper with `project_open(id)`. The bridge binds that session to the tab
   showing that paper; from then on the session's tools go to that tab. A lone session with a lone tab
   needs no `project_open`.

`bridge_status` says whether a session is the shared bridge or attached to it, and how many tabs the
bridge holds. The bridge lives with the session that started it: when that session ends, an attached
session takes the port with the same code, and the tabs come back by themselves.

## A bridge that stays current

An agent session can stay open for weeks, and it keeps the bridge it started with. I had a shared
bridge nine days old with twelve sessions attached to it, and a feature already published in Vitela
did not show in the tab until I replaced the processes by hand.

Now a bridge watches its own file. When the file changes and the new code loads, the process replaces
itself as soon as no call is in flight: the same process, the same connection to the agent, and the
agent is told that the tool list changed. Nothing is restarted. This is `bridge_status` in one Claude
Code session, before and after I added a tool to the file:

```
build: 852ec1007a50   me: s62526
build: b2daf3351335   me: s62526
```

`bridge_status` gives the `build`, and a `newer` line while a newer file waits for a quiet moment or
does not load; a file that does not load is never taken. A git checkout that is not on `main` is left
alone, so working on the bridge does not reach the sessions that use it. This needs a Node that can
replace a running process (`process.execve`, not on Windows); without it the bridge says a restart is
needed. A bridge started before this existed has to be restarted once.

## Editing through cards

The bridge tells the agent how to edit when it connects (the MCP server's instructions), and every refusal says what to do instead. The rules, for a human reader:

1. **Few, large cards.** One card per block the author reads as a unit: a paragraph, a section, the front matter, everything before or after a figure. Never a burst of small cards for one change; never one per sentence. A cut or rewrite of a paper is two substitutions, one before the figure and one after it.
2. **A set when several pieces are one change** (`revision_propose_set`): one card, one Accept. Not a way to bundle unrelated edits.
3. **Anchor on exact live text**, first occurrence; an anchor inside a pending card is refused.
4. **What a card cannot carry**, and the way round: a bare `%` on the last line of a piece (end the piece a line earlier, or escape it as `\%` — a comment line inside a long piece is fine); a `->` inside a substitution (cut the piece around the figure, or send a deletion and an addition as one set); braces that do not balance (cut where they close); an anchor inside a command's argument or a braced group (propose the enclosing block whole, or `force: true` when the cut must start there — force reaches every piece of a set).
5. **Pages and errors are measured in Vitela**: `compile` after the author accepts. Nothing is compiled elsewhere first.
6. **A reply on a card is feedback**: `revisions_list` carries it as `notes`; withdraw and propose again, improved.
7. **One paragraph, one line.** The agent writes each paragraph on a single line, with no breaks inside it. The editor wraps it, and I can edit it afterwards without repairing ragged lines. A line break stays only where TeX reads one: table rows, aligned math, verbatim, a line that ends in `%` or `\\`.

## Asking from the tab

With an agent connected, selecting text in Vitela's editor offers **Ask the agent**. I write what should change, and the request goes to the session that works on that tab. The answer comes back as a card, which shows the request it answers. If I reject one of the agent's cards, Vitela asks why; the comment goes to the agent, and it proposes again.

This works with any MCP client: the agent reads what I asked with `requests_list`. In Claude Code the request can also start a turn on its own, when the session is launched with the bridge as a channel. Channels are a research preview, so for now that means the development flag:

```
claude --dangerously-load-development-channels server:vitela-bridge
```

Claude Code asks once to confirm the flag, and then shows:

```
Channels (experimental) messages from server:vitela-bridge inject directly in this session
```

With another client, or without the flag, the request waits in Vitela's corner, and in `requests_list` while that session runs, until I tell the agent to look. I can also tell it to stay listening: it calls `requests_wait`, which returns when a request arrives. The agent has to be in that call at that moment, and some clients cut long calls. A card answers a request when the agent passes its id as `request` in `revision_propose` or `revision_propose_set`. When I accept one of its cards, or reject it without a comment, the agent is told the same way, and finds it once in `decisions_list`.

## Live with TeXpresso

Vitela's Live recompiles the whole paper in the tab after each pause. On my 70-page tutorial that is several seconds. With [TeXpresso](https://github.com/let-def/texpresso) beside the bridge, Live shows the page I am writing as I type: on a 55-page paper an edit on page 20 came back in 73 to 93 ms.

TeXpresso needs a small change that hands the page it draws to another program ([proposed upstream](https://github.com/let-def/texpresso/pull/173)). Until it is merged, build it from my copy, on macOS or Linux:

```
brew install mupdf-tools sdl2 pkg-config      # on macOS
git clone -b vitela-export https://github.com/camilochs/texpresso
cd texpresso && make texpresso texpresso-xetex
```

Then start the bridge with `VITELA_TEXPRESSO=/path/to/texpresso/build/texpresso`, or put `texpresso` and `texpresso-xetex` together on your `PATH`. The bridge then tells the tab it can run Live, and Live uses it by itself. TeXpresso runs XeLaTeX: when a line of the paper is written for pdfLaTeX, Vitela proposes the change as a card.

## Tools

| Tool | What it does in the tab |
|---|---|
| `bridge_status` | Whether a tab is paired, the pairing code, the link that pairs a tab when opened — and, with several sessions, whether this one is the shared bridge or attached to it, and how many tabs it holds |
| `projects_list`, `project_open` | The projects in the tab; switch to one. With several sessions, `project_open` binds this session to the tab showing that paper |
| `files_list`, `file_read` | The open project's files and assets; read one |
| `check` | The ExactTeX check: diagnostics, coverage, bibliography state |
| `compile` | Compile to PDF; page count and diagnostics |
| `claims`, `verify` | The document's external claims; verify them against the public registries and write the dated record |
| `report` | The submission report's data |
| `revision_propose` | Propose an addition, deletion or substitution as a revision the author accepts or rejects — prose, or a whole structure (a typed table, a figure, a TikZ picture) with `placement: "block"`; braces travel as long as they balance. Signed with the client and version (read from the MCP handshake) and the `model` and `provider` the agent states — e.g. `agent · claude-code 2.1.250 · claude-fable-5-1 (Anthropic)` — so every proposal is traceable. Checked before it is written: an error the document does not already have refuses the proposal and answers with the diagnostic, leaving the file untouched; an advisory travels back beside the answer; `force: true` writes it anyway. Refused at the door, nothing written: a bare `%`, a `->` inside a substitution, an anchor inside a command's argument, a space right after a macro's opening brace (TeX drops it — put the space before the macro), and a file that cannot carry a revision (a .cls, a .sty); suggestions live in .xtex, .tex and .bib files |
| `revision_propose_set` | Propose several edits as one change: one card, one group in the sidecar, one Accept for all of them. The check runs over the result of the whole set, and an edit that cannot be placed fails the set — nothing half-applied |
| `asset_put` | Write an image or PDF into the project (base64, up to 8 MB) so a proposed figure can point at it |
| `page_image` | One page of the compiled PDF as an image, so the agent can judge what only the eye can judge |
| `revision_withdraw` | Take back a proposal the agent made: the construct leaves and the document returns to what it said before |
| `revisions_prune` | Drop sidecar records whose construct is no longer in the text |
| `requests_list` | What the author asked from the tab and no card has answered yet: requests about a selected text, and rejections with their comment |
| `decisions_list` | What the author decided on the agent's cards since it last asked: each acceptance, and each rejection without a comment. Nothing to answer |
| `requests_wait` | Stay listening: the call stays open until the author asks something, or until `seconds` pass (50 by default) |
| `revisions_list` | Pending revisions and their authors, and the notes the author left on a card with **Reply** — feedback to read, then withdraw and re-propose |

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `VITELA_BRIDGE_PORT` | `4329` | The local port the tab connects to |
| `VITELA_BRIDGE_HOST` | `127.0.0.1` | Bind address. `0.0.0.0` to reach a tab on another machine of your own network (a dev server over a tailnet, for instance) |
| `VITELA_BRIDGE_CODE` | stable per machine | Fix the pairing code; otherwise it is made once and kept in `~/.config/vitela-bridge/code` |
| `VITELA_BRIDGE_CERT`, `VITELA_BRIDGE_KEY` | unset | A certificate and key. When both are set the bridge listens as `wss://`, which a page served over HTTPS can reach |
| `VITELA_BRIDGE_PUBLIC` | unset | The address (`host:port`) the tab should use for this bridge. `bridge_status` adds it to the pairing link as `&bridge=` |
| `VITELA_TEXPRESSO` | `texpresso` on `PATH` | The TeXpresso that Live runs (see Live with TeXpresso) |
| `VITELA_LIVE_SCALE` | `2` | The scale of the page images Live sends to the tab |

## From another machine

A Vitela tab served over HTTPS (production, in a browser on your laptop) can only open an encrypted
socket, and "localhost" there is the laptop, not the machine running the agent. Three things make it work
over a tailnet:

1. A certificate for the agent's machine. With Tailscale: `tailscale cert <machine>.<tailnet>.ts.net`
   (it needs HTTPS enabled for the tailnet). Keep the two files somewhere stable.
2. The bridge bound to the network and given the certificate, in `.mcp.json`:

   ```json
   "env": {
     "VITELA_BRIDGE_HOST": "0.0.0.0",
     "VITELA_BRIDGE_CERT": "/path/to/machine.tailnet.ts.net.crt",
     "VITELA_BRIDGE_KEY": "/path/to/machine.tailnet.ts.net.key",
     "VITELA_BRIDGE_PUBLIC": "machine.tailnet.ts.net:4329"
   }
   ```

3. The link from `bridge_status`, opened on the laptop:
   `https://vitela.artificialfallibility.com/app?pair=123456&bridge=machine.tailnet.ts.net:4329`.
   The tab keeps the bridge address, so the next time the Agent button connects on its own.

The certificate expires; renew it with the same command and restart the agent. If the port is already
held by another session's bridge, this one attaches to it (see *Several sessions, one bridge*);
`bridge_status` says which role it has.

The tab connects to the bridge on the machine that serves the page for a plain-`http` dev server, and on
`127.0.0.1` for `localhost` and for the published site.

## License

MIT.

If the bridge is useful to you, a star on this repository helps others find it — and tells us it is worth the care.
