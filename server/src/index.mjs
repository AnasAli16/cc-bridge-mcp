#!/usr/bin/env node
// CC Bridge MCP server: connects Claude to Premiere Pro, After Effects,
// Photoshop and Illustrator on this computer.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { Bridge } from "./bridge.mjs";
import { loadConfig, VERSION, HOME } from "./config.mjs";
import { runNativeJsx } from "./native.mjs";
import { premiereTools } from "./apps/premiere.mjs";
import { aeTools, AE_PRELUDE } from "./apps/aftereffects.mjs";
import { psTools } from "./apps/photoshop.mjs";
import { aiTools, AI_PRELUDE } from "./apps/illustrator.mjs";
import GUIDE from "../../docs/GUIDE.md";

const cfg = loadConfig();
const bridge = new Bridge(cfg.port);

const INSTRUCTIONS = `CC Bridge connects you to Adobe Premiere Pro (premiere_*), After Effects (ae_*), Photoshop (photoshop_*) and Illustrator (illustrator_*) open on this computer.
Before the first task in a conversation, call cc_bridge_guide once: it explains how each app is reached, the rules (look before you change, seconds, one undo step per edit, never save unless asked, confirm destructive edits) and what to tell the user when an app is not connected.
Start each task with the app's *_status tool. Answer in the user's language.${cfg.allowScripts ? "" : "\nScript tools are turned off by the user's settings."}`;

const server = new McpServer({ name: "cc-bridge", version: VERSION }, { instructions: INSTRUCTIONS });

// Premiere returns some paths in Windows long form (\\?\D:\...); show them plainly.
function plainPaths(v) {
  if (typeof v === "string") return v.startsWith("\\\\?\\") ? v.slice(4) : v;
  if (Array.isArray(v)) return v.map(plainPaths);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plainPaths(x)]));
  return v;
}
function text(value) {
  value = plainPaths(value);
  return { content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }] };
}
function fail(e) {
  return { isError: true, content: [{ type: "text", text: e?.message || String(e) }] };
}

function register(app, t, run) {
  if (t.script && !cfg.allowScripts) return;
  server.registerTool(
    t.name,
    {
      description: t.description,
      inputSchema: t.input,
      annotations: { readOnlyHint: !!t.readOnly, destructiveHint: !t.readOnly, openWorldHint: false },
    },
    async (args) => {
      try {
        return text(await run(args));
      } catch (e) {
        return fail(e);
      }
    }
  );
}

// Premiere's file APIs want native Windows paths ("D:\a\b", not "D:/a/b").
function nativePaths(v) {
  if (process.platform !== "win32") return v;
  if (typeof v === "string") return /^[a-zA-Z]:\//.test(v) ? v.replace(/\//g, "\\") : v;
  if (Array.isArray(v)) return v.map(nativePaths);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === "code" ? x : nativePaths(x)]));
  return v;
}

// ---- Premiere Pro & Photoshop: panel methods ----
for (const t of premiereTools) {
  register("premiere", t, async (args) => {
    args = nativePaths(args);
    // A missing file makes Premiere show a modal dialog; catch it here instead.
    if (t.method === "projectAction" && args.action === "open" && args.path && !fs.existsSync(args.path))
      throw new Error(`Project file not found: ${args.path}`);
    if (t.method === "importFiles")
      for (const p of args.paths || []) if (!fs.existsSync(p)) throw new Error(`File not found: ${p}`);
    if (t.method === "exportSequence" && args.outputPath) {
      fs.mkdirSync(path.dirname(args.outputPath), { recursive: true });
      if (!fs.existsSync(args.presetPath)) throw new Error(`Preset not found: ${args.presetPath}`);
    }
    return bridge.call("premiere", t.method, args, t.timeoutMs);
  });
}
for (const t of psTools) {
  register("photoshop", t, async (args) => {
    if (t.method === "exportImage" && args.path) fs.mkdirSync(path.dirname(args.path), { recursive: true });
    return bridge.call("photoshop", t.method, args, t.timeoutMs);
  });
}

// ---- After Effects: ExtendScript sent to the running app ----
function runAe(body, args, undo, timeoutMs) {
  return runNativeJsx("aftereffects", AE_PRELUDE + body, args, { undo, timeoutMs: timeoutMs || 120000 });
}
for (const t of aeTools) {
  register("aftereffects", t, (args) =>
    t.raw ? runAe(args.code, args.args || {}, t.undo, t.timeoutMs) : runAe(t.jsx, args, t.undo, t.timeoutMs)
  );
}

// ---- Illustrator: ExtendScript through COM / AppleScript ----
for (const t of aiTools) {
  register("illustrator", t, (args) =>
    t.raw
      ? runNativeJsx("illustrator", AI_PRELUDE + args.code, args.args || {}, { timeoutMs: t.timeoutMs })
      : runNativeJsx("illustrator", AI_PRELUDE + t.jsx, args, { timeoutMs: t.timeoutMs })
  );
}

// ---- General ----
server.registerTool(
  "cc_bridge_guide",
  {
    description:
      "The CC Bridge manual: how each Adobe app is reached, working rules, every tool family, and what to do when something fails. Read it once before the first task.",
    inputSchema: {},
    annotations: { readOnlyHint: true },
  },
  async () => text(GUIDE)
);

server.registerTool(
  "cc_bridge_status",
  {
    description: "Show which Adobe apps CC Bridge can reach right now: connected panels (Premiere Pro, Photoshop) and whether After Effects and Illustrator are open.",
    inputSchema: {},
    annotations: { readOnlyHint: true },
  },
  async () => {
    try {
      const s = await bridge.status();
      const probe = async (app) => {
        try {
          return "open, version " + (await runNativeJsx(app, "return app.version;", {}, { timeoutMs: 20000 }));
        } catch (e) {
          return e.message;
        }
      };
      const [afterEffects, illustrator] = await Promise.all([probe("aftereffects"), probe("illustrator")]);
      return text({ version: VERSION, scriptsAllowed: cfg.allowScripts, ...s, afterEffects, illustrator });
    } catch (e) {
      return fail(e);
    }
  }
);

server.registerTool(
  "premiere_list_export_presets",
  {
    description:
      "List export preset files (.epr) on this computer (Media Encoder system presets and the user's own) for premiere_export_sequence.",
    inputSchema: { search: z.string().optional().describe('Only presets whose name or format contains this, e.g. "H.264".') },
    annotations: { readOnlyHint: true },
  },
  async ({ search }) => {
    try {
      return text(listPresets(search));
    } catch (e) {
      return fail(e);
    }
  }
);

server.registerResource(
  "guide",
  "ccbridge://guide",
  { title: "CC Bridge guide", description: "How to use CC Bridge with Adobe apps", mimeType: "text/markdown" },
  async (uri) => ({ contents: [{ uri: uri.href, text: GUIDE }] })
);

// ---- export presets on disk ----
function presetRoots() {
  const roots = [];
  if (process.platform === "win32") {
    const adobe = path.join(process.env.ProgramFiles || "C:\\Program Files", "Adobe");
    if (fs.existsSync(adobe))
      for (const d of fs.readdirSync(adobe))
        if (/^Adobe (Media Encoder|Premiere Pro) \d{4}$/.test(d)) roots.push(path.join(adobe, d, "MediaIO", "systempresets"));
  } else if (process.platform === "darwin") {
    for (const d of fs.existsSync("/Applications") ? fs.readdirSync("/Applications") : [])
      if (/^Adobe (Media Encoder|Premiere Pro) \d{4}$/.test(d)) {
        const app = fs.readdirSync(path.join("/Applications", d)).find((x) => x.endsWith(".app"));
        if (app) roots.push(path.join("/Applications", d, app, "Contents", "MediaIO", "systempresets"));
      }
  }
  const docs = path.join(os.homedir(), "Documents", "Adobe");
  for (const a of ["Adobe Media Encoder", "Premiere Pro"]) roots.push(path.join(docs, a));
  return roots.filter((r) => fs.existsSync(r));
}

function listPresets(search) {
  const out = [];
  const needle = search?.toLowerCase();
  const walk = (dir, depth) => {
    if (depth > 6 || out.length >= 400) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else if (e.name.toLowerCase().endsWith(".epr")) {
        const name = presetName(p) || e.name.replace(/\.epr$/i, "");
        const format = formatFromFolder(path.basename(dir));
        if (!needle || `${name} ${format || ""} ${e.name}`.toLowerCase().includes(needle))
          out.push(format ? { name, format, path: p } : { name, path: p });
      }
    }
  };
  for (const r of presetRoots()) walk(r, 0);
  return { count: out.length, presets: out.sort((a, b) => a.name.localeCompare(b.name)) };
}

function presetName(file) {
  try {
    const head = fs.readFileSync(file, "utf8").slice(0, 20000);
    const m = head.match(/<PresetName>([^<]+)<\/PresetName>/);
    if (!m) return null;
    let v = m[1].trim();
    const i = v.indexOf("PresetName=");
    if (v.startsWith("($$$/") && i > 0) v = v.slice(i + "PresetName=".length).replace(/\)$/, "");
    return v.trim();
  } catch {
    return null;
  }
}

const FORMATS = {
  H264: "H.264", HEVC: "HEVC (H.265)", H265: "HEVC (H.265)", MooV: "QuickTime", WAVE: "Waveform Audio",
  "MP3 ": "MP3", AIFF: "AIFF", "PNG ": "PNG", JPEG: "JPEG", TIFF: "TIFF", AVIV: "AVI", "DPX ": "DPX",
  "WMV ": "Windows Media", mbd: "MPEG2 Blu-ray", hbd: "H.264 Blu-ray", dvd: "MPEG2-DVD", AAC: "AAC Audio",
  MXFw: "MXF OP1a", mpg2: "MPEG2", MPG2: "MPEG2", GIF: "Animated GIF", TPIC: "Targa", DIBB: "BMP",
};
function formatFromFolder(dirName) {
  const m = dirName.match(/^[0-9A-F]{8}_([0-9A-F]{8})$/i);
  if (!m) return null;
  const cc = Buffer.from(m[1], "hex").toString("latin1");
  return FORMATS[cc] || FORMATS[cc.trim()] || cc.trim();
}

// ---- start ----
fs.mkdirSync(HOME, { recursive: true });
await server.connect(new StdioServerTransport());
bridge.ensure().catch((e) => console.error("[cc-bridge] hub failed:", e.message));
