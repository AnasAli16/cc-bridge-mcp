// Runs ExtendScript in Illustrator and After Effects without a panel:
//   Illustrator    Windows: COM automation via cscript;  macOS: AppleScript "do javascript".
//   After Effects  Windows: AfterFX.exe -r <file>;       macOS: AppleScript DoScriptFile.
// The script writes its JSON result to a UTF-8 file, so Arabic and other text
// come back intact.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { buildJsx, parseEnvelope } from "./jsx.mjs";
import { HOME } from "./config.mjs";

const TARGETS = {
  photoshop: {
    label: "Photoshop",
    progId: "Photoshop.Application",
    winProcess: "Photoshop.exe",
    macId: "com.adobe.Photoshop",
    macVerb: "do javascript",
  },
  illustrator: {
    label: "Illustrator",
    progId: "Illustrator.Application",
    winProcess: "Illustrator.exe",
    macId: "com.adobe.illustrator",
    macVerb: "do javascript",
  },
  aftereffects: {
    label: "After Effects",
    winProcess: "AfterFX.exe",
    macMatch: /^(.*\/Adobe After Effects [^/]*\.app)\//,
    async: true, // -r hands the script over and returns at once
  },
};

function run(cmd, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        err.stdout = stdout;
        err.stderr = stderr;
        return reject(err);
      }
      resolve(String(stdout));
    });
  });
}

// Path of the running app (AE: the AfterFX.exe or .app of the version that is open).
async function runningPath(t) {
  if (process.platform === "win32") {
    const ps = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const name = t.winProcess.replace(/\.exe$/i, "");
    const out = await run(ps, ["-NoProfile", "-NonInteractive", "-Command", `(Get-Process ${name} -ErrorAction SilentlyContinue | Select-Object -First 1).Path`], 20000);
    return out.trim() || null;
  }
  const out = await run("ps", ["-axo", "comm="], 15000);
  for (const line of out.split("\n")) {
    const m = line.match(t.macMatch);
    if (m) return m[1];
  }
  return null;
}

async function isRunning(t) {
  if (t.macMatch && process.platform === "darwin") return !!(await runningPath(t));
  if (process.platform === "win32") {
    const out = await run("tasklist", ["/FI", `IMAGENAME eq ${t.winProcess}`, "/NH", "/FO", "CSV"], 15000);
    return out.toLowerCase().includes(t.winProcess.toLowerCase());
  }
  if (process.platform === "darwin") {
    const out = await run("osascript", ["-e", `application id "${t.macId}" is running`], 15000);
    return out.trim() === "true";
  }
  return false;
}

// cscript helper: attach to the running app and run a .jsx file.
const WIN_RUNNER = `
var a = WScript.Arguments;
var app;
try { app = GetObject("", a(0)); } catch (e) { app = new ActiveXObject(a(0)); }
try { app.DoJavaScriptFile(a(1), null, 1); }
catch (e1) {
  try { app.DoJavaScriptFile(a(1)); }
  catch (e2) { WScript.StdErr.Write("COM: " + (e2.message || e2.description || e2)); WScript.Quit(2); }
}
`;

function tmpDir() {
  const d = path.join(HOME, "tmp");
  fs.mkdirSync(d, { recursive: true });
  return d;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function runNativeJsx(app, body, args = {}, { timeoutMs = 120000, undo } = {}) {
  const t = TARGETS[app];
  if (!t) throw new Error(`Unknown app ${app}`);
  if (!["win32", "darwin"].includes(process.platform)) throw new Error("CC Bridge needs Windows or macOS.");
  if (!(await isRunning(t))) throw new Error(`${t.label} is not open. Open ${t.label} and try again.`);

  const id = crypto.randomBytes(6).toString("hex");
  const dir = tmpDir();
  const jsxFile = path.join(dir, `${app}-${id}.jsx`);
  const resultFile = path.join(dir, `${app}-${id}.json`);
  // UTF-8 with BOM so ExtendScript reads non-ASCII text correctly.
  fs.writeFileSync(jsxFile, "\uFEFF" + buildJsx(body, args, { resultFile, undo }), "utf8");
  try {
    if (t.async) {
      const exe = await runningPath(t);
      if (!exe) throw new Error(`${t.label} is not open. Open ${t.label} and try again.`);
      if (process.platform === "win32") {
        await run(exe, ["-r", jsxFile], 60000).catch((e) => {
          throw new Error(`${t.label} did not take the script: ${(e.stderr || e.message || "").trim()}`);
        });
      } else {
        const script = `tell application ${JSON.stringify(exe)} to DoScriptFile ${JSON.stringify(jsxFile)}`;
        await run("osascript", ["-e", script], timeoutMs).catch((e) => {
          throw new Error(`${t.label} did not run the script: ${(e.stderr || e.message || "").trim()}`);
        });
      }
      const until = Date.now() + timeoutMs;
      let size = -1;
      while (Date.now() < until) {
        if (fs.existsSync(resultFile)) {
          const s = fs.statSync(resultFile).size;
          if (s > 0 && s === size) break; // finished writing
          size = s;
        }
        await sleep(150);
      }
      if (!fs.existsSync(resultFile))
        throw new Error(
          `${t.label} returned nothing in ${Math.round(timeoutMs / 1000)} s. A dialog may be open in ${t.label}, or it may still be busy. ` +
            `If it shows a scripting error about writing files, turn on Edit › Preferences › Scripting & Expressions › "Allow Scripts to Write Files and Access Network" (After Effects › Settings on Mac).`
        );
    } else if (process.platform === "win32") {
      const runner = path.join(dir, "ccbridge-runner.js");
      if (!fs.existsSync(runner) || fs.readFileSync(runner, "utf8") !== WIN_RUNNER) fs.writeFileSync(runner, WIN_RUNNER);
      const cscript = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "cscript.exe");
      await run(cscript, ["//nologo", "//E:jscript", runner, t.progId, jsxFile], timeoutMs).catch((e) => {
        throw new Error(`${t.label} did not run the script: ${(e.stderr || e.message || "").trim()}`);
      });
    } else {
      const script = `tell application id "${t.macId}" to ${t.macVerb} ((POSIX file ${JSON.stringify(jsxFile)}) as alias)`;
      await run("osascript", ["-e", script], timeoutMs).catch((e) => {
        throw new Error(`${t.label} did not run the script: ${(e.stderr || e.message || "").trim()}`);
      });
    }
    if (!fs.existsSync(resultFile)) throw new Error(`${t.label} ran the script but returned nothing (is a dialog open in ${t.label}?).`);
    return parseEnvelope(fs.readFileSync(resultFile, "utf8").replace(/^\uFEFF/, ""), t.label);
  } finally {
    for (const f of [jsxFile, resultFile]) fs.rm(f, { force: true }, () => {});
  }
}

export function nativeLabel(app) {
  return TARGETS[app]?.label || app;
}
export const tmpdir = os.tmpdir;
