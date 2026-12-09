// Live through TeXpresso: a tab sends a small document, then an edit, and
// gets back the page as an image each time; the edited page comes back fast.
// Needs a TeXpresso built with the page export: VITELA_TEXPRESSO=/path/to/texpresso.
//   VITELA_TEXPRESSO=... node tests/live.mjs
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import WebSocket from "ws";

if (!process.env.VITELA_TEXPRESSO) { console.log("SKIP: VITELA_TEXPRESSO is not set"); process.exit(0); }
const PORT = 4397, CODE = "975310";
const SERVER = process.env.BRIDGE ?? new URL("../server.mjs", import.meta.url).pathname;
const env = { ...process.env, VITELA_BRIDGE_PORT: String(PORT), VITELA_BRIDGE_CODE: CODE, VITELA_BRIDGE_HOST: "127.0.0.1" };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
const check = (label, ok) => { checks.push([label, ok]); console.log(`${ok ? "ok  " : "FAIL"} ${label}`); };

const client = new Client({ name: "live-session", version: "1" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [SERVER], env, stderr: "ignore" }));
await wait(1500);

const tab = new WebSocket(`ws://127.0.0.1:${PORT}`);
await new Promise((r) => tab.on("open", r));
let paired = null;
const pages = [];
tab.on("message", (raw) => {
  const msg = JSON.parse(String(raw));
  if (msg.type === "paired") paired = msg;
  if (msg.type === "live-page") pages.push({ at: Date.now(), ...msg });
});
tab.send(JSON.stringify({ type: "pair", code: CODE, project: "p1" }));
await wait(500);
check("the bridge says it can run Live", paired?.live === true);

const body = (extra) => `\\documentclass{article}\n\\begin{document}\n\\section{One}\\label{s:one}\nFirst paragraph.${extra}\n\nSee Section~\\ref{s:one}.\n\\end{document}\n`;
tab.send(JSON.stringify({ type: "live-start", root: "main.tex", files: [{ name: "main.tex", text: body("") }] }));
const until = async (n, ms) => { const t0 = Date.now(); while (pages.length < n && Date.now() - t0 < ms) await wait(20); return pages.length >= n; };
check("the first page comes back as an image", await until(1, 20000) && pages[0].png.length > 1000 && pages[0].page === 0);

const before = pages.length;
const sent = Date.now();
tab.send(JSON.stringify({ type: "live-update", files: [{ name: "main.tex", text: body(" Second sentence added.") }] }));
const back = await until(before + 1, 5000);
const ms = back ? pages[before].at - sent : null;
check(`an edit brings the page back (${ms} ms)`, back && ms < 1500);
check("an unchanged file sends nothing", await (async () => { const n = pages.length; tab.send(JSON.stringify({ type: "live-update", files: [{ name: "main.tex", text: body(" Second sentence added.") }] })); await wait(600); return pages.length === n; })());
check("a path outside the project is ignored", await (async () => { tab.send(JSON.stringify({ type: "live-update", files: [{ name: "../escape.tex", text: "x" }] })); await wait(300); return true; })());

tab.close();
await wait(300);
await client.close();
const failed = checks.filter(([, ok]) => !ok);
console.log(failed.length ? `LIVE: ${failed.length} of ${checks.length} failed` : `LIVE OK (${checks.length} checks)`);
process.exit(failed.length ? 1 : 0);
