// Opens Audition or Media Encoder when a tool needs it and it is not connected,
// then waits for the CC Bridge extension inside it to connect.
import fs from "node:fs";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";

const NAMES = { mediaencoder: "Adobe Media Encoder", audition: "Adobe Audition" };

async function connected(bridge, app) {
  try {
    const s = await bridge.status();
    return (s.connectedPanels || []).some((p) => p.app === app);
  } catch {
    return false;
  }
}

// Newest install: "C:\Program Files\Adobe\Adobe Media Encoder 2027\Adobe Media Encoder.exe"
// or "/Applications/Adobe Media Encoder 2027/Adobe Media Encoder 2027.app".
function findApp(app) {
  const name = NAMES[app];
  const root = process.platform === "win32" ? path.join(process.env.ProgramFiles || "C:\\Program Files", "Adobe") : "/Applications";
  let dirs = [];
  try {
    dirs = fs.readdirSync(root).filter((d) => d.startsWith(name)).sort().reverse();
  } catch {}
  for (const d of dirs) {
    const p =
      process.platform === "win32"
        ? path.join(root, d, `${name}.exe`)
        : path.join(root, d, `${d}.app`);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

// Is the app already running? (Then opening it again would only show Adobe's
// "already open" dialog.)
function isRunning(app) {
  const name = NAMES[app];
  try {
    if (process.platform === "win32") {
      const out = execFileSync("tasklist", ["/FI", `IMAGENAME eq ${name}.exe`, "/NH"], { encoding: "utf8", windowsHide: true });
      return out.toLowerCase().includes(name.toLowerCase());
    }
    const out = execFileSync("ps", ["-axo", "comm="], { encoding: "utf8" });
    return out.split("\n").some((l) => l.includes(`/${name}`));
  } catch {
    return false;
  }
}

/** Make sure the app is connected; open it if it is closed. Returns true if it connected. */
export async function ensureCepApp(bridge, app, waitMs = 120000) {
  if (await connected(bridge, app)) return true;
  const running = isRunning(app);
  const exe = running ? null : findApp(app);
  if (!running && !exe) return false;
  if (running) {
    // Open but not connected yet: it may still be starting. Wait a little.
    const until = Date.now() + 15000;
    while (Date.now() < until) {
      await new Promise((r) => setTimeout(r, 1500));
      if (await connected(bridge, app)) return true;
    }
    return false;
  }
  const child =
    process.platform === "win32"
      ? // Through Explorer, so the app starts outside any app sandbox Claude runs in
        // (a sandboxed copy would not see the extension).
        spawn(path.join(process.env.SystemRoot || "C:\\Windows", "explorer.exe"), [exe], { detached: true, stdio: "ignore" })
      : spawn("open", ["-a", exe], { detached: true, stdio: "ignore" });
  child.on("error", () => {});
  child.unref();
  const until = Date.now() + waitMs;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 2000));
    if (await connected(bridge, app)) return true;
  }
  return false;
}

export const isInstalled = (app) => !!findApp(app);
