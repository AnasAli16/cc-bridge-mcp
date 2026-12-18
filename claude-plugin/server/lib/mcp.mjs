// Minimal MCP server over stdio (JSON-RPC 2.0, one message per line):
// initialize, ping, tools/list, tools/call, resources/list, resources/read.
// API shaped like the official SDK's McpServer, for the parts CC Bridge uses.
import { shapeToJsonSchema, parseArgs } from "./schema.mjs";

const SUPPORTED = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

export class McpServer {
  constructor(info, { instructions } = {}) {
    this.info = info;
    this.instructions = instructions;
    this.tools = new Map();
    this.resources = new Map();
  }

  registerTool(name, { description, inputSchema, annotations }, handler) {
    this.tools.set(name, { name, description, inputSchema, annotations, handler });
  }

  registerResource(name, uri, meta, handler) {
    this.resources.set(uri, { name, uri, ...meta, handler });
  }

  async connect() {
    const write = (msg) => process.stdout.write(JSON.stringify(msg) + "\n");
    let buf = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line) this._handleLine(line, write);
      }
    });
    // When the client closes stdin, finish the calls in progress, then exit.
    process.stdin.on("end", () => {
      const done = () => (this._inflight ? setTimeout(done, 100) : process.exit(0));
      done();
    });
  }

  async _handleLine(line, write) {
    this._inflight = (this._inflight || 0) + 1;
    try {
      await this._handleLineInner(line, write);
    } finally {
      this._inflight--;
    }
  }

  async _handleLineInner(line, write) {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return write({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
    }
    for (const m of Array.isArray(msg) ? msg : [msg]) {
      if (m.id === undefined || m.id === null) continue; // notification
      try {
        const result = await this._dispatch(m.method, m.params || {});
        write({ jsonrpc: "2.0", id: m.id, result });
      } catch (e) {
        write({ jsonrpc: "2.0", id: m.id, error: { code: e.code || -32603, message: e.message || String(e) } });
      }
    }
  }

  async _dispatch(method, params) {
    switch (method) {
      case "initialize": {
        const asked = params.protocolVersion;
        return {
          protocolVersion: SUPPORTED.includes(asked) ? asked : SUPPORTED[0],
          capabilities: { tools: { listChanged: false }, resources: { listChanged: false } },
          serverInfo: this.info,
          ...(this.instructions && { instructions: this.instructions }),
        };
      }
      case "ping":
        return {};
      case "tools/list":
        return {
          tools: [...this.tools.values()].map((t) => ({
            name: t.name,
            description: t.description,
            inputSchema: shapeToJsonSchema(t.inputSchema),
            ...(t.annotations && { annotations: t.annotations }),
          })),
        };
      case "tools/call": {
        const t = this.tools.get(params.name);
        if (!t) throw Object.assign(new Error(`Unknown tool: ${params.name}`), { code: -32602 });
        let args;
        try {
          args = parseArgs(t.inputSchema, params.arguments);
        } catch (e) {
          return { isError: true, content: [{ type: "text", text: `Invalid arguments: ${e.message}` }] };
        }
        return await t.handler(args);
      }
      case "resources/list":
        return {
          resources: [...this.resources.values()].map(({ name, uri, title, description, mimeType }) => ({
            name,
            uri,
            title,
            description,
            mimeType,
          })),
        };
      case "resources/read": {
        const r = this.resources.get(params.uri);
        if (!r) throw Object.assign(new Error(`Unknown resource: ${params.uri}`), { code: -32002 });
        return await r.handler(new URL(params.uri));
      }
      case "resources/templates/list":
        return { resourceTemplates: [] };
      case "prompts/list":
        return { prompts: [] };
    }
    throw Object.assign(new Error(`Method not found: ${method}`), { code: -32601 });
  }
}
