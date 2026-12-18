#!/usr/bin/env node
// CC Bridge MCP server: connects Claude to Premiere Pro, After Effects,
// Photoshop and Illustrator on this computer.
import { McpServer } from "./lib/mcp.mjs";
import { z } from "./lib/schema.mjs";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { Bridge, notConnected, APP_LABEL } from "./bridge.mjs";
import { loadConfig, VERSION, HOME } from "./config.mjs";
import { runNativeJsx } from "./native.mjs";
import { premiereTools } from "./apps/premiere.mjs";
import { aeTools, AE_PRELUDE } from "./apps/aftereffects.mjs";
import { psTools } from "./apps/photoshop.mjs";
import { aiTools, AI_PRELUDE } from "./apps/illustrator.mjs";
import { ameTools, ENCODE_JSX } from "./apps/mediaencoder.mjs";
import { ensureCepApp, isInstalled } from "./apps/launch.mjs";
import { runCep, cepRawTools } from "./apps/cep.mjs";
import { auTools, AU_PRELUDE } from "./apps/audition.mjs";

// The guide ships next to this file (installed copies) or in docs/ (source tree).
const GUIDE = (() => {
  for (const rel of ["./GUIDE.md", "../../docs/GUIDE.md"]) {
    try {
      return fs.readFileSync(new URL(rel, import.meta.url), "utf8");
    } catch {}
  }
  return "The CC Bridge guide file is missing; reinstall CC Bridge.";
})();

const cfg = loadConfig();
const bridge = new Bridge(cfg.port);

const INSTRUCTIONS = `CC Bridge connects you to Adobe Premiere Pro (premiere_*), After Effects (ae_*), Photoshop (photoshop_*), Illustrator (illustrator_*), Media Encoder (media_encoder_*) and Audition (audition_*) on this computer.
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
// ---- Audition & Media Encoder: ExtendScript through the CC Bridge extension ----
// The app is opened if it is closed; encoding falls back to Premiere's encoder API.
async function cepApp(app) {
  // Audition connects only if its panel is in the workspace, so do not wait as long.
  if (await ensureCepApp(bridge, app, app === "audition" ? 60000 : 120000)) return;
  throw new Error(
    isInstalled(app) ? notConnected(app) : `${APP_LABEL[app]} is not installed on this computer (or not in the usual folder).`
  );
}

for (const t of ameTools) {
  register("mediaencoder", t, async (args) => {
    args = nativePaths(args);
    if (args.presetPath && !fs.existsSync(args.presetPath)) throw new Error(`Preset not found: ${args.presetPath}`);
    if (t.name === "media_encoder_join") {
      for (const f of args.files) if (!fs.existsSync(f)) throw new Error(`File not found: ${f}`);
      fs.mkdirSync(path.dirname(args.output), { recursive: true });
    }
    if (t.jsx) {
      await cepApp("mediaencoder");
      return runCep(bridge, "mediaencoder", t.jsx, args, t.timeoutMs);
    }
    // media_encoder_encode
    const files = [];
    for (const src of args.files) {
      if (!fs.existsSync(src)) throw new Error(`File not found: ${src}`);
      const dir = args.outputFolder || path.dirname(src);
      fs.mkdirSync(dir, { recursive: true });
      let out = path.join(dir, path.basename(src, path.extname(src)) + (args.suffix || ""));
      // Never write over the source: same folder and no suffix gets "_encoded".
      if (!args.suffix && path.resolve(dir) === path.resolve(path.dirname(src))) out += "_encoded";
      files.push({ path: src, output: out });
    }
    const job = { files, presetPath: args.presetPath, start: args.start !== false };
    const note = "Media Encoder adds the file extension. Follow with media_encoder_status and media_encoder_check_outputs.";
    if (await ensureCepApp(bridge, "mediaencoder")) return { ...(await runCep(bridge, "mediaencoder", ENCODE_JSX, job, t.timeoutMs)), note };
    try {
      return { ...(await bridge.call("premiere", "encodeFiles", job, t.timeoutMs)), via: "Premiere Pro", note };
    } catch {
      await cepApp("mediaencoder"); // throws the useful message
    }
  });
}

for (const t of cepRawTools) {
  const prelude = t.app === "audition" ? AU_PRELUDE : "";
  register(t.app, t, async (args) => {
    await cepApp(t.app);
    return runCep(bridge, t.app, prelude + args.code, args.args || {}, t.timeoutMs);
  });
}

for (const t of auTools) {
  register("audition", t, async (args) => {
    args = nativePaths(args);
    if (t.name === "audition_open" && !fs.existsSync(args.path)) throw new Error(`File not found: ${args.path}`);
    if ((t.name === "audition_export" || t.name === "audition_save") && args.path) fs.mkdirSync(path.dirname(args.path), { recursive: true });
    await cepApp("audition");
    return runCep(bridge, "audition", AU_PRELUDE + t.jsx, args, t.timeoutMs || 600000);
  });
}

// Audition keeps its Favorites in <prefs>/Adobe/Audition/<version>/Favorites.xml.
function listFavorites() {
  const base =
    process.platform === "win32"
      ? path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "Adobe", "Audition")
      : path.join(os.homedir(), "Library", "Preferences", "Adobe", "Audition");
  let versions = [];
  try {
    versions = fs.readdirSync(base).filter((v) => /^\d+(\.\d+)*$/.test(v)).sort((a, b) => parseFloat(b) - parseFloat(a));
  } catch {}
  for (const v of versions) {
    const file = path.join(base, v, "Favorites.xml");
    if (!fs.existsSync(file)) continue;
    const xml = fs.readFileSync(file, "utf8");
    const names = [...xml.matchAll(/<key>Name<\/key>\s*<ustring>([^<]+)<\/ustring>/g)].map((m) => m[1]);
    return { version: v, favorites: names };
  }
  throw new Error("Audition's Favorites file was not found. Open Audition once, then try again.");
}

server.registerTool(
  "audition_list_favorites",
  {
    description: "List Audition's Favorites (saved effects and actions such as Normalize, De-Noise, Fade In) for audition_apply_favorite.",
    inputSchema: {},
    annotations: { readOnlyHint: true },
  },
  async () => {
    try {
      return text(listFavorites());
    } catch (e) {
      return fail(e);
    }
  }
);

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
      "List export preset files (.epr) on this computer (Media Encoder system presets and the user's own), for premiere_export_sequence and media_encoder_encode.",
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

server.registerTool(
  "media_encoder_list_presets",
  {
    description: "List Media Encoder export presets (.epr) for media_encoder_encode (same list as premiere_list_export_presets).",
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

// Files whose name starts with "<base>." in the folder, the file itself, or a folder's files.
function outputsFor(p) {
  const st = fs.existsSync(p) ? fs.statSync(p) : null;
  if (st?.isFile()) return [p];
  if (st?.isDirectory())
    return fs.readdirSync(p).map((f) => path.join(p, f)).filter((f) => fs.statSync(f).isFile());
  const dir = path.dirname(p);
  const base = path.basename(p);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.startsWith(base + ".")).map((f) => path.join(dir, f));
}

server.registerTool(
  "media_encoder_check_outputs",
  {
    description:
      "Check encoded files: for each output path (extension optional) or folder, report whether the file exists, its size, and whether it is still being written (its size changed during a 2 s check). Use after media_encoder_encode, premiere_export_sequence or ae_render.",
    inputSchema: { paths: z.array(z.string()).min(1).describe("Output files (extension optional) or folders.") },
    annotations: { readOnlyHint: true },
  },
  async ({ paths }) => {
    try {
      const before = new Map();
      for (const p of paths) for (const f of outputsFor(nativePaths(p))) before.set(f, fs.statSync(f).size);
      await new Promise((r) => setTimeout(r, 2000));
      return text(
        paths.map((p) => {
          const files = outputsFor(nativePaths(p)).map((f) => {
            const s = fs.statSync(f);
            return {
              file: f,
              sizeMB: Math.round((s.size / 1048576) * 10) / 10,
              modified: s.mtime.toISOString(),
              stillWriting: s.size === 0 || before.get(f) !== s.size,
            };
          });
          return { path: p, found: files.length > 0, files };
        })
      );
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
// Keep serving if something unexpected throws; log it for diagnosis.
process.on("uncaughtException", (e) => console.error("[cc-bridge] unexpected error:", e?.stack || e));
process.on("unhandledRejection", (e) => console.error("[cc-bridge] unexpected rejection:", e?.stack || e));
fs.mkdirSync(HOME, { recursive: true });
await server.connect();
bridge.ensure().catch((e) => console.error("[cc-bridge] hub failed:", e.message));
