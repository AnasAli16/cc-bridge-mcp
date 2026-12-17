// End-to-end check without Adobe apps: starts the built server on a spare port
// with a temporary home, then plays a fake Premiere panel.
//   node server/test/smoke.mjs        (after node scripts/build.mjs)
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import WebSocket from "ws";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const serverJs = path.resolve(here, "../../dist/server/cc-bridge.mjs");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "ccb-smoke-"));
const PORT = 47899;
const HUB = `ws://127.0.0.1:${PORT}`;
let failed = 0;
const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed++;
};

const env = { ...process.env, CCBRIDGE_HOME: home, CCBRIDGE_PORT: String(PORT) };
const client = new Client({ name: "smoke", version: "0" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverJs], env, stderr: "ignore" }));
const { tools } = await client.listTools();
check(tools.length > 50, `server lists ${tools.length} tools`);
check(tools.some((t) => t.name === "cc_bridge_guide"), "guide tool present");

// wait for the hub and the token
for (let i = 0; i < 50 && !fs.existsSync(path.join(home, "token")); i++) await new Promise((r) => setTimeout(r, 100));
const token = fs.readFileSync(path.join(home, "token"), "utf8").trim();

function panel(tok, headers = {}) {
  return new Promise((resolve) => {
    const ws = new WebSocket(HUB, { headers });
    ws.on("open", () => ws.send(JSON.stringify({ type: "hello", role: "app", token: tok, app: "premiere", appVersion: "fake" })));
    ws.on("message", (d) => {
      const m = JSON.parse(d);
      if (m.type === "welcome" || m.type === "denied") resolve({ ws, type: m.type });
      if (m.type === "call") ws.send(JSON.stringify({ type: "result", id: m.id, ok: true, result: { fake: true, method: m.method } }));
    });
    ws.on("error", () => resolve({ type: "refused" }));
    ws.on("unexpected-response", () => resolve({ type: "refused" }));
  });
}

check((await panel("wrong")).type === "denied", "wrong key is denied");
check((await panel(token, { Origin: "https://evil.example" })).type === "refused", "web page origin is refused");
const good = await panel(token, { Origin: "file://" });
check(good.type === "welcome", "panel with the key connects");

const r = await client.callTool({ name: "premiere_status", arguments: {} });
check(!r.isError && r.content[0].text.includes('"fake": true'), "tool call reaches the panel");
const g = await client.callTool({ name: "cc_bridge_guide", arguments: {} });
check(g.content[0].text.includes("CC Bridge MCP: guide for Claude"), "guide text served");

good.ws.close();
await client.close();
fs.rmSync(home, { recursive: true, force: true });
console.log(failed ? `${failed} check(s) failed` : "all checks passed");
process.exit(failed ? 1 : 0);
