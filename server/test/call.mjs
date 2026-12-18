// Dev helper: call one tool through a fresh MCP server instance.
//   node test/call.mjs <tool> '<json args>'
//   node test/call.mjs --hold        (keeps a server running so it owns the hub)
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
// CCBRIDGE_TEST_SERVER / CCBRIDGE_TEST_NODE test an installed copy instead of the source.
const serverJs = process.env.CCBRIDGE_TEST_SERVER || path.resolve(here, "../src/index.mjs");
const nodeExe = process.env.CCBRIDGE_TEST_NODE || process.execPath;
const c = new Client({ name: "dev", version: "1" });
await c.connect(new StdioClientTransport({ command: nodeExe, args: [serverJs], stderr: "inherit" }));

if (process.argv[2] === "--hold") {
  console.log("holding the hub; Ctrl+C to stop");
  setInterval(() => {}, 1 << 30);
} else {
  const [tool, json] = process.argv.slice(2);
  const r = await c.callTool({ name: tool, arguments: json ? JSON.parse(json) : {} }, undefined, { timeout: 3600000 });
  console.log(r.isError ? "ERROR: " : "", r.content.map((x) => x.text).join("\n"));
  await c.close();
  process.exit(0);
}
