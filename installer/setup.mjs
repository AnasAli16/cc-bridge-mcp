#!/usr/bin/env node
// CC Bridge setup, run by the Windows and macOS installers with the bundled Node:
//
//   node setup.mjs install   --dir <install folder> [--scripts on|off]
//   node setup.mjs uninstall --dir <install folder>
//
// install:   creates ~/.ccbridge (key + settings), installs the Adobe panels with
//            Adobe's plugin installer, adds CC Bridge to Claude Desktop and Claude
//            Code, and installs the CC Bridge skill for Claude Code.
// uninstall: removes the panels and the Claude entries (keeps ~/.ccbridge).
import { execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const argv = process.argv.slice(2);
const action = argv[0];
const opt = (name, def) => {
  const i = argv.indexOf(`--${name}`);
  return i > 0 && argv[i + 1] ? argv[i + 1] : def;
};
const DIR = path.resolve(opt("dir", path.dirname(process.argv[1])));
const NAME = "cc-bridge";
const isWin = process.platform === "win32";
const isMac = process.platform === "darwin";

// Everything is also written to ~/.ccbridge/setup.log (the installer runs hidden).
const LOG = path.join(os.homedir(), ".ccbridge", "setup.log");
fs.mkdirSync(path.dirname(LOG), { recursive: true });
fs.appendFileSync(LOG, `\n=== ${new Date().toISOString()} ${argv.join(" ")}\n`);
const say = (s) => {
  console.log(`[cc-bridge] ${s}`);
  fs.appendFileSync(LOG, s + "\n");
};
const warn = (s) => say(`! ${s}`);
const log = (s) => fs.appendFileSync(LOG, s + "\n"); // log file only
const sleepMs = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// ---------- ~/.ccbridge ----------
function ensureHome() {
  const home = path.join(os.homedir(), ".ccbridge");
  fs.mkdirSync(home, { recursive: true });
  const tokenFile = path.join(home, "token");
  let ok = false;
  try {
    ok = /^[a-f0-9]{48}$/.test(fs.readFileSync(tokenFile, "utf8").trim());
  } catch {}
  if (!ok) fs.writeFileSync(tokenFile, crypto.randomBytes(24).toString("hex"), { mode: 0o600 });
  const cfgFile = path.join(home, "config.json");
  let cfg = {};
  try {
    cfg = JSON.parse(fs.readFileSync(cfgFile, "utf8"));
  } catch {}
  const scripts = opt("scripts", null);
  if (scripts) cfg.allowScripts = scripts !== "off";
  if (cfg.allowScripts === undefined) cfg.allowScripts = true;
  fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 2));
  say(`settings in ${home} (scripts ${cfg.allowScripts ? "allowed" : "off"})`);
}

// ---------- JSON files, edited with a backup ----------
function editJson(file, change) {
  let data = {};
  let raw = null;
  if (fs.existsSync(file)) {
    raw = fs.readFileSync(file, "utf8");
    try {
      data = raw.trim() ? JSON.parse(raw) : {};
    } catch (e) {
      warn(`${file} is not valid JSON; left unchanged (${e.message})`);
      return false;
    }
  }
  const before = JSON.stringify(data);
  change(data);
  if (JSON.stringify(data) === before) return true;
  if (raw !== null) fs.writeFileSync(`${file}.ccbridge-backup`, raw);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.ccbridge-tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
  return true;
}

function serverEntry() {
  const node = path.join(DIR, isWin ? "node.exe" : "node");
  return { command: node, args: [path.join(DIR, "server", "index.mjs")] };
}

// Claude Desktop (normal install, plus the Microsoft Store build's private folder).
function claudeDesktopConfigs() {
  const files = [];
  if (isWin) {
    const appdata = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
    files.push(path.join(appdata, "Claude", "claude_desktop_config.json"));
    const pkgs = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "Packages");
    try {
      for (const d of fs.readdirSync(pkgs))
        if (/^(AnthropicPBC\.)?Claude_/i.test(d) || /^Claude_/i.test(d))
          files.push(path.join(pkgs, d, "LocalCache", "Roaming", "Claude", "claude_desktop_config.json"));
    } catch {}
  } else if (isMac) {
    files.push(path.join(os.homedir(), "Library", "Application Support", "Claude", "claude_desktop_config.json"));
  }
  return files;
}

function setClaude(install) {
  const entry = serverEntry();
  for (const file of claudeDesktopConfigs()) {
    // Only touch a Store-build folder that exists; always create the normal one on install.
    if (!fs.existsSync(path.dirname(file)) && !file.includes(path.join("Claude", "claude_desktop_config.json"))) continue;
    if (!install && !fs.existsSync(file)) continue;
    const ok = editJson(file, (d) => {
      d.mcpServers ||= {};
      if (install) d.mcpServers[NAME] = entry;
      else delete d.mcpServers[NAME];
    });
    if (ok) say(`${install ? "added to" : "removed from"} Claude Desktop: ${file}`);
  }

  // Claude Code (user scope, every project). Prefer the CLI; else edit ~/.claude.json.
  const claudeJson = path.join(os.homedir(), ".claude.json");
  let viaCli = false;
  try {
    execFileSync("claude", ["mcp", "remove", "--scope", "user", NAME], { stdio: "ignore", shell: isWin, timeout: 30000 });
  } catch {}
  if (install) {
    try {
      execFileSync("claude", ["mcp", "add", "--scope", "user", NAME, "--", entry.command, ...entry.args], {
        stdio: "ignore",
        shell: isWin,
        timeout: 30000,
      });
      viaCli = true;
      say("added to Claude Code (claude mcp add)");
    } catch {}
  }
  if (!viaCli && fs.existsSync(claudeJson)) {
    const ok = editJson(claudeJson, (d) => {
      d.mcpServers ||= {};
      if (install) d.mcpServers[NAME] = { type: "stdio", ...entry, env: {} };
      else delete d.mcpServers[NAME];
    });
    if (ok) say(`${install ? "added to" : "removed from"} Claude Code: ${claudeJson}`);
  }

  // Skill for Claude Code: how to use CC Bridge.
  const skillDir = path.join(os.homedir(), ".claude", "skills", NAME);
  if (install) {
    const src = path.join(DIR, "SKILL.md");
    if (fs.existsSync(src) && fs.existsSync(path.join(os.homedir(), ".claude"))) {
      fs.mkdirSync(skillDir, { recursive: true });
      fs.copyFileSync(src, path.join(skillDir, "SKILL.md"));
      say(`skill installed: ${skillDir}`);
    }
  } else {
    fs.rmSync(skillDir, { recursive: true, force: true });
  }
}

// ---------- Adobe panels ----------
const UPIA = isWin
  ? path.join(
      process.env["CommonProgramFiles"] || "C:\\Program Files\\Common Files",
      "Adobe", "Adobe Desktop Common", "RemoteComponents", "UPI", "UnifiedPluginInstallerAgent", "UnifiedPluginInstallerAgent.exe"
    )
  : "/Library/Application Support/Adobe/Adobe Desktop Common/RemoteComponents/UPI/UnifiedPluginInstallerAgent/UnifiedPluginInstallerAgent.app/Contents/MacOS/UnifiedPluginInstallerAgent";
const flag = (f) => (isWin ? `/${f}` : `--${f}`);

function upia(args) {
  try {
    return { code: 0, out: execFileSync(UPIA, args, { encoding: "utf8", timeout: 180000 }) };
  } catch (e) {
    return { code: e.status ?? 1, out: `${e.stdout || ""}${e.stderr || ""}` };
  }
}

function startCreativeCloud() {
  try {
    if (isWin) {
      const exe = path.join(process.env.ProgramFiles || "C:\\Program Files", "Adobe", "Adobe Creative Cloud", "ACC", "Creative Cloud.exe");
      if (fs.existsSync(exe)) spawn(exe, [], { detached: true, stdio: "ignore" }).unref();
    } else {
      spawn("open", ["-g", "-a", "Creative Cloud"], { detached: true, stdio: "ignore" }).unref();
    }
  } catch {}
}
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function installPanels() {
  if (!fs.existsSync(UPIA)) {
    warn("Adobe's plugin installer was not found (is Creative Cloud installed?). Install the .ccx and .zxp files in the CC Bridge folder by double-clicking them.");
    return;
  }
  const panels = fs.readdirSync(DIR).filter((f) => /^CCBridge-.*\.(ccx|zxp)$/i.test(f));
  for (const ccx of panels) {
    const file = path.join(DIR, ccx);
    let r = upia([flag("install"), file]);
    // Exit 9: the Creative Cloud app is not running; start it and retry for a minute.
    const ccNotRunning = (x) => x.code === 9 || /creative cloud.*not running/i.test(x.out);
    for (let i = 0; ccNotRunning(r) && i < 12; i++) {
      if (i === 0) {
        say("starting Creative Cloud…");
        startCreativeCloud();
      }
      sleep(5000);
      r = upia([flag("install"), file]);
    }
    const line = r.out.trim().split(/\r?\n/).pop() || `exit ${r.code}`;
    if (r.code === 0 && /success/i.test(r.out)) say(`${ccx}: installed`);
    else warn(`${ccx}: ${line}`);
  }
}

function removePanels() {
  if (!fs.existsSync(UPIA)) return;
  // Adobe removes one "CC Bridge" entry per call (panels, extension, older copies).
  // A call can fail while an app holds the plugin; try again before giving up.
  let removed = 0;
  for (let i = 0, misses = 0; i < 20 && misses < 2; i++) {
    const r = upia([flag("remove"), "CC Bridge"]);
    if (r.code === 0 && /success/i.test(r.out)) {
      removed++;
      misses = 0;
      continue;
    }
    if (/-406|not (found|installed)/i.test(r.out)) break; // nothing left
    misses++;
    log("remove: " + r.out.trim().split(/\r?\n/).pop());
    sleepMs(3000);
  }
  if (removed) say(`older panels removed: ${removed}`);
}

// ---------- main ----------
if (action === "install") {
  ensureHome();
  setClaude(true);
  removePanels(); // older copies first, so the apps load the new ones
  installPanels();
  say(
    "done. Restart Claude, then open the CC Bridge panel once in Premiere Pro (Window › UXP Plugins › CC Bridge), " +
      "Photoshop (Plugins › CC Bridge) and Audition (Window › Extensions › CC Bridge). Restart Media Encoder if it is open."
  );
} else if (action === "uninstall") {
  setClaude(false);
  removePanels();
  say("removed.");
} else if (action === "panels") {
  installPanels();
} else {
  console.log("usage: node setup.mjs install|uninstall|panels --dir <folder> [--scripts on|off]");
  process.exit(2);
}
