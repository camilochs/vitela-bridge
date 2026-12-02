// An installed bridge keeps itself current. A copy outside any git checkout
// (as npx installs it) fetches the published server.mjs. A download that
// does not load is thrown away and the file on disk stays as it was. One
// that loads replaces the file, and the running session renews from it in
// place: same connection to its client, the new build reported.
//   node tests/update.mjs
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORT = 4398, CODE = "864200";
const here = new URL("..", import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), "vitela-bridge-update-"));
const SERVER = join(dir, "server.mjs");
const original = readFileSync(`${here}server.mjs`, "utf8");
writeFileSync(SERVER, original);
symlinkSync(`${here}node_modules`, join(dir, "node_modules"));
const hash = (text) => createHash("sha256").update(text).digest("hex").slice(0, 12);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(test, ms) { const end = Date.now() + ms; while (Date.now() < end) { if (await test()) return true; await wait(250); } return false; }
const checks = [];
const check = (label, ok) => { checks.push([label, ok]); console.log(`${ok ? "ok  " : "FAIL"} ${label}`); };

// The "published" file, served locally: first one that does not load.
let published = original.replace("const LEVEL = 3;", "const LEVEL = 3; this is not javascript");
const web = createServer((req, res) => { res.writeHead(200, { "content-type": "text/plain" }); res.end(published); });
await new Promise((r) => web.listen(0, "127.0.0.1", r));
const env = {
  ...process.env, VITELA_BRIDGE_PORT: String(PORT), VITELA_BRIDGE_CODE: CODE, VITELA_BRIDGE_HOST: "127.0.0.1", VITELA_BRIDGE_CERT: "", VITELA_BRIDGE_KEY: "",
  VITELA_BRIDGE_WATCH_MS: "300", VITELA_BRIDGE_UPDATE_URL: `http://127.0.0.1:${web.address().port}/server.mjs`, VITELA_BRIDGE_UPDATE_FIRST_MS: "300", VITELA_BRIDGE_UPDATE_MS: "1500",
};
const client = new Client({ name: "update-session", version: "1" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [SERVER], env, stderr: "ignore" }));
const build = async () => JSON.parse((await client.callTool({ name: "bridge_status", arguments: {} })).content[0].text).build;
const first = await build();
check("the copy runs the build it was installed with", first === hash(original));

await wait(4000);
check("a published file that does not load leaves the file on disk alone", readFileSync(SERVER, "utf8") === original);

published = original + "\n// a newer build\n";
check("one that loads is put in place", await until(() => readFileSync(SERVER, "utf8") === published, 10_000));
// The session renews when it is quiet (a hub waits 20 s so its attached
// sessions go first): ask seldom, or the asking keeps it busy.
let renewed = false;
for (let i = 0; i < 20 && !renewed; i++) { await wait(3000); renewed = (await build().catch(() => null)) === hash(published); }
check("and the running session renews from it, same connection", renewed);

await client.close();
web.close();
const failed = checks.filter(([, ok]) => !ok).length;
console.log(failed ? `RED: ${failed} of ${checks.length} checks failed` : `GREEN: ${checks.length} checks`);
process.exit(failed ? 1 : 0);
