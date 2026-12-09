// The author's decisions reach the session whose card it was: accepting a
// card, or rejecting it without a comment, is news for the agent, not a
// request. The session that works on the tab hears it as a channel message
// and finds it once in decisions_list; it never enters requests_list, and a
// rejection with a comment still does (the director, 2026-12-09: "siempre la
// acepto y no te enteras").
//   node tests/decisions.mjs     (BRIDGE=path/to/another/server.mjs runs it against that one)
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import WebSocket from "ws";

const PORT = 4396, CODE = "246802";
const SERVER = process.env.BRIDGE ?? new URL("../server.mjs", import.meta.url).pathname;
const env = { ...process.env, VITELA_BRIDGE_PORT: String(PORT), VITELA_BRIDGE_CODE: CODE, VITELA_BRIDGE_HOST: "127.0.0.1" };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const textOf = (r) => r.content.map((c) => c.text).join("");
const checks = [];
const check = (label, ok) => { checks.push([label, ok]); console.log(`${ok ? "ok  " : "FAIL"} ${label}`); };

const heard = [];
const client = new Client({ name: "deciding-session", version: "1" });
client.fallbackNotificationHandler = async (n) => { if (n.method === "notifications/claude/channel") heard.push(n.params); };
await client.connect(new StdioClientTransport({ command: process.execPath, args: [SERVER], env, stderr: "ignore" }));
await wait(1500);

const tab = new WebSocket(`ws://127.0.0.1:${PORT}`);
await new Promise((r) => tab.on("open", r));
const back = [];
tab.on("message", (raw) => {
  const msg = JSON.parse(String(raw));
  if (msg.type === "ask-sent" || msg.type === "ask-refused") back.push(msg);
  if (msg.type === "call") tab.send(JSON.stringify({ type: "result", id: msg.id, ok: true, value: { id: "change:x", file: "main.xtex" } }));
});
tab.send(JSON.stringify({ type: "pair", code: CODE, project: "p1" }));
await wait(600);

const listed = (await client.listTools()).tools.find((t) => t.name === "decisions_list");
check("the session has decisions_list, marked safe", listed?.annotations?.destructiveHint === false && listed?.annotations?.openWorldHint === false);
check("before any decision it says so", /no decision/.test(textOf(await client.callTool({ name: "decisions_list", arguments: {} }))));

tab.send(JSON.stringify({ type: "accepted", revision: "change:abstract", file: "main.xtex", excerpt: "the new abstract", comment: "", project: "p1" }));
tab.send(JSON.stringify({ type: "rejected", revision: "change:toc", file: "main.xtex", excerpt: "\\tableofcontents", comment: "", project: "p1" }));
await wait(800);
check("an acceptance is heard as a channel message", heard.some((p) => p.meta?.kind === "accepted" && p.meta?.revision === "change:abstract" && /accepted your card change:abstract/.test(p.content)));
check("a rejection without a comment is heard too", heard.some((p) => p.meta?.kind === "rejected" && p.meta?.revision === "change:toc" && /without a comment/.test(p.content)));
check("the tab is not answered for a decision", back.length === 0);
const first = textOf(await client.callTool({ name: "decisions_list", arguments: {} }));
check("decisions_list returns both, in order", /change:abstract[\s\S]*change:toc/.test(first) && /"kind": "accepted"/.test(first) && /"kind": "rejected"/.test(first));
check("and each only once", /no decision/.test(textOf(await client.callTool({ name: "decisions_list", arguments: {} }))));
check("neither enters requests_list", /no request is waiting/.test(textOf(await client.callTool({ name: "requests_list", arguments: {} }))));

tab.send(JSON.stringify({ type: "rejected", id: "q9", revision: "change:intro", file: "main.xtex", excerpt: "intro", comment: "keep the first sentence", project: "p1" }));
await wait(800);
check("a rejection with a comment is still a request", /keep the first sentence/.test(textOf(await client.callTool({ name: "requests_list", arguments: {} }))));
check("and not a decision", /no decision/.test(textOf(await client.callTool({ name: "decisions_list", arguments: {} }))));

tab.send(JSON.stringify({ type: "accepted", file: "main.xtex", excerpt: "no id" }));
await wait(400);
check("a decision that names no card is dropped", /no decision/.test(textOf(await client.callTool({ name: "decisions_list", arguments: {} }))));

tab.close();
await client.close();
const failed = checks.filter(([, ok]) => !ok);
console.log(failed.length ? `DECISIONS: ${failed.length} of ${checks.length} failed` : `DECISIONS OK (${checks.length} checks)`);
process.exit(failed.length ? 1 : 0);
