// The author's requests reach the right session: a tab sends a request about
// selected text and a rejection with a comment; the session that works on
// that tab hears both as channel notifications and finds them in
// requests_list, and a proposal that names a request takes it off the list.
// Two sessions share the bridge, so the test also checks that the request
// goes to the session the tab chose, not to the other one.
//   node tests/asks.mjs     (BRIDGE=path/to/another/server.mjs runs it against that one)
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import WebSocket from "ws";

const PORT = 4394, CODE = "135791";
const SERVER = process.env.BRIDGE ?? new URL("../server.mjs", import.meta.url).pathname;
const env = { ...process.env, VITELA_BRIDGE_PORT: String(PORT), VITELA_BRIDGE_CODE: CODE, VITELA_BRIDGE_HOST: "127.0.0.1" };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function session(name, more = {}) {
  const heard = [];
  const client = new Client({ name, version: "1" });
  client.fallbackNotificationHandler = async (n) => { if (n.method === "notifications/claude/channel") heard.push(n.params); };
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [SERVER], env: { ...env, ...more }, stderr: "ignore" }));
  return { client, heard, name };
}
const textOf = (r) => r.content.map((c) => c.text).join("");
const checks = [];
const check = (label, ok) => { checks.push([label, ok]); console.log(`${ok ? "ok  " : "FAIL"} ${label}`); };

const hub = await session("hub-session");
await wait(1200);
const other = await session("other-session");
await wait(1500);

// A fake tab: pairs, answers every call with a card id, records the sessions.
let rows = [], paired = null;
const replies = [];
const tab = new WebSocket(`ws://127.0.0.1:${PORT}`);
await new Promise((r) => tab.on("open", r));
tab.on("message", (raw) => {
  const msg = JSON.parse(String(raw));
  if (msg.type === "sessions") rows = msg.list;
  if (msg.type === "paired") paired = msg;
  if (msg.type === "ask-sent" || msg.type === "ask-refused") replies.push(msg);
  if (msg.type === "call") tab.send(JSON.stringify({ type: "result", id: msg.id, ok: true, value: { id: "change:shorter", file: "main.xtex" } }));
});
tab.send(JSON.stringify({ type: "pair", code: CODE, project: "p1" }));
await wait(600);

check("the bridge says it takes requests", paired?.asks === true);
check("the bridge says it keeps itself current (level 3)", paired?.level === 3);
// Codex runs a tool without asking the author when the tool says it is not
// destructive and stays on this machine: reading, opening, proposing and
// answering requests must say so, or a request stops at a prompt.
const listed0 = (await hub.client.listTools()).tools;
const safe = (n) => { const a = listed0.find((t) => t.name === n)?.annotations; return a?.destructiveHint === false && a?.openWorldHint === false; };
check("the tools an answer uses are marked safe", ["bridge_status", "project_open", "file_read", "requests_list", "requests_wait", "revision_propose", "revision_propose_set", "revisions_list"].every(safe) && !safe("file_delete"));

// With two sessions and no choice, the tab is told to choose.
tab.send(JSON.stringify({ type: "ask", id: "q1", file: "main.xtex", text: "a long sentence", request: "shorten it" }));
await wait(400);
check("two sessions, none chosen: the request is refused with a reason", replies.at(-1)?.type === "ask-refused");

// The tab chooses the second session; the request goes there only.
const chosen = rows.find((r) => r.name !== "agent" && r.name.startsWith("other")) ?? rows.find((r) => !r.here && r.id !== rows[0]?.id) ?? rows[1];
tab.send(JSON.stringify({ type: "choose", session: chosen?.id }));
await wait(300);
tab.send(JSON.stringify({ type: "ask", id: "q1", file: "main.xtex", text: "a long sentence", request: "shorten it" }));
await wait(800);
check("the request is accepted for the chosen session", replies.at(-1)?.type === "ask-sent" && replies.at(-1)?.session === chosen?.id);
check("the chosen session hears it as a channel message", other.heard.some((p) => p.meta?.kind === "ask" && p.meta?.request_id === "q1" && /shorten it/.test(p.content) && /a long sentence/.test(p.content)));
check("the other session hears nothing", hub.heard.length === 0);
check("meta keys are identifiers only", other.heard.every((p) => Object.keys(p.meta).every((k) => /^[A-Za-z0-9_]+$/.test(k))));
const listed = textOf(await other.client.callTool({ name: "requests_list", arguments: {} }));
check("requests_list carries it", /"id": "q1"/.test(listed) && /shorten it/.test(listed));

// A card that names the request answers it.
await other.client.callTool({ name: "revision_propose", arguments: { file: "main.xtex", kind: "sub", anchor: "a long sentence", text: "a sentence", request: "q1" } });
check("a proposal naming the request takes it off the list", /no request is waiting/.test(textOf(await other.client.callTool({ name: "requests_list", arguments: {} }))));

// A rejection with a comment.
tab.send(JSON.stringify({ type: "rejected", id: "q1", file: "main.xtex", revision: "change:shorter", excerpt: "a long sentence -> a sentence", comment: "keep the word long", request: "shorten it" }));
await wait(800);
check("a rejection with its comment reaches the session", other.heard.some((p) => p.meta?.kind === "rejected" && p.meta?.revision === "change:shorter" && /keep the word long/.test(p.content)));
check("and waits in requests_list", /keep the word long/.test(textOf(await other.client.callTool({ name: "requests_list", arguments: {} }))));

// requests_wait: held open until a request arrives, each handed over once.
const wait1 = async (args, options) => textOf(await other.client.callTool({ name: "requests_wait", arguments: args }, undefined, options));
check("requests_wait hands over what was already waiting", /keep the word long/.test(await wait1({ seconds: 1 })));
const t0 = Date.now();
check("and does not hand it over twice", /nothing arrived/.test(await wait1({ seconds: 1 })) && Date.now() - t0 >= 900);
const held = wait1({ seconds: 10 });
await wait(300);
tab.send(JSON.stringify({ type: "ask", id: "q2", file: "main.xtex", text: "another sentence", request: "in plain words" }));
const t1 = Date.now();
check("a held call returns when a request arrives", /in plain words/.test(await held) && Date.now() - t1 < 3000);
// A client that gives up takes nothing with it.
const ac = new AbortController();
const dropped = wait1({ seconds: 10 }, { signal: ac.signal }).catch(() => "aborted");
await wait(300); ac.abort(); await dropped; await wait(200);
tab.send(JSON.stringify({ type: "ask", id: "q3", file: "main.xtex", text: "a third sentence", request: "after the abort" }));
await wait(300);
check("a call the client aborted takes no request with it", /after the abort/.test(await wait1({ seconds: 2 })));

// A session on an earlier bridge attaches without saying it takes requests:
// one sent to it is refused with the reason, never dropped.
const old = new WebSocket(`ws://127.0.0.1:${PORT}`);
await new Promise((r) => old.on("open", r));
const reached = [];
old.on("message", (m) => reached.push(JSON.parse(String(m)).type));
old.send(JSON.stringify({ type: "attach", code: CODE, id: "sold", name: "old-session" }));
await wait(300);
tab.send(JSON.stringify({ type: "choose", session: "sold" }));
await wait(300);
tab.send(JSON.stringify({ type: "ask", id: "q4", file: "main.xtex", text: "a fourth sentence", request: "to an old session" }));
await wait(400);
check("a session on an earlier bridge: the request is refused with the reason", replies.at(-1)?.type === "ask-refused" && replies.at(-1)?.id === "q4" && /restart/.test(replies.at(-1)?.reason ?? "") && !reached.includes("event"));
old.close();

// A session that listens (started so that a request begins a turn by
// itself) gets the request of a tab whose own session would only keep it;
// the author's explicit choice still wins.
const listener = await session("listening-session", { VITELA_BRIDGE_LISTENS: "1" });
await wait(1500);
const tab2 = new WebSocket(`ws://127.0.0.1:${PORT}`);
await new Promise((r) => tab2.on("open", r));
const replies2 = [];
tab2.on("message", (raw) => { const msg = JSON.parse(String(raw)); if (msg.type === "ask-sent" || msg.type === "ask-refused") replies2.push(msg); });
tab2.send(JSON.stringify({ type: "pair", code: CODE, project: "p2" }));
await wait(400);
tab2.send(JSON.stringify({ type: "ask", id: "q5", file: "main.xtex", text: "a fifth sentence", request: "to whoever listens" }));
await wait(600);
check("no session on the tab: the request goes to the one that listens", replies2.at(-1)?.type === "ask-sent" && listener.heard.some((p) => p.meta?.request_id === "q5"));
tab2.send(JSON.stringify({ type: "choose", session: rows.find((r) => r.name.startsWith("other"))?.id }));
await wait(300);
tab2.send(JSON.stringify({ type: "ask", id: "q6", file: "main.xtex", text: "a sixth sentence", request: "to the one I chose" }));
await wait(600);
check("the author's choice wins over the listening session", other.heard.some((p) => p.meta?.request_id === "q6") && !listener.heard.some((p) => p.meta?.request_id === "q6"));
tab2.close();
await listener.client.close();

// A Codex session: no channel, but its tool calls name its thread, and the
// bridge queues each request into that thread with `codex queue`. A stand-in
// for the codex binary records what it was asked to run.
const { mkdtempSync, writeFileSync, readFileSync, existsSync, chmodSync } = await import("node:fs");
const { join } = await import("node:path");
const { tmpdir } = await import("node:os");
const dir = mkdtempSync(join(tmpdir(), "asks-codex-"));
const fakeCodex = join(dir, "codex"), record = join(dir, "argv.json");
writeFileSync(fakeCodex, `#!${process.execPath}\nrequire("fs").writeFileSync(${JSON.stringify(record)}, JSON.stringify(process.argv.slice(2)));\n`);
chmodSync(fakeCodex, 0o755);
const codex = await session("codex-session", { VITELA_BRIDGE_CODEX: fakeCodex });
await wait(1500);
const THREAD = "01a2376b-4a55-7311-8910-bad57af146d1";
await codex.client.callTool({ name: "requests_list", arguments: {}, _meta: { threadId: THREAD } });
await wait(400);
const codexRow = rows.find((r) => r.name.startsWith("codex-session"));
check("a Codex session listens once a tool call names its thread", codexRow?.listens === true);
tab.send(JSON.stringify({ type: "choose", session: codexRow?.id }));
await wait(300);
tab.send(JSON.stringify({ type: "ask", id: "q7", file: "main.xtex", text: "a seventh sentence", request: "wake codex" }));
for (let i = 0; i < 30 && !existsSync(record); i++) await wait(100);
const argv = existsSync(record) ? JSON.parse(readFileSync(record, "utf8")) : [];
check("the request is queued into that Codex thread", argv[0] === "queue" && argv[argv.indexOf("--thread") + 1] === THREAD && /wake codex/.test(argv[argv.indexOf("--message") + 1] ?? "") && /request: "q7"/.test(argv[argv.indexOf("--message") + 1] ?? ""));
await codex.client.close();

tab.close();
await other.client.close();
await hub.client.close();
const failed = checks.filter(([, ok]) => !ok).length;
console.log(failed ? `RED: ${failed} of ${checks.length} checks failed` : `GREEN: ${checks.length} checks`);
process.exit(failed ? 1 : 0);
