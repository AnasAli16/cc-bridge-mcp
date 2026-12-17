// Shared settings: ~/.ccbridge holds the secret token the panels must present
// and an optional config.json.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

export const VERSION = process.env.CCBRIDGE_BUILD_VERSION || "dev";
export const HOME = process.env.CCBRIDGE_HOME || path.join(os.homedir(), ".ccbridge");
export const TOKEN_FILE = path.join(HOME, "token");
export const CONFIG_FILE = path.join(HOME, "config.json");

const DEFAULTS = {
  port: 47821,
  // Lets Claude run its own scripts inside the apps (premiere_run_script,
  // *_run_jsx). Every call still needs the user's approval in Claude.
  allowScripts: true,
};

export function loadConfig() {
  let file = {};
  try {
    file = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8"));
  } catch {}
  const cfg = { ...DEFAULTS, ...file };
  if (process.env.CCBRIDGE_PORT) cfg.port = Number(process.env.CCBRIDGE_PORT);
  if (process.env.CCBRIDGE_ALLOW_SCRIPTS) cfg.allowScripts = process.env.CCBRIDGE_ALLOW_SCRIPTS === "1";
  return cfg;
}

// The token is created once and kept; panels read the same file.
export function loadToken() {
  fs.mkdirSync(HOME, { recursive: true });
  try {
    const t = fs.readFileSync(TOKEN_FILE, "utf8").trim();
    if (/^[a-f0-9]{48}$/.test(t)) return t;
  } catch {}
  const t = crypto.randomBytes(24).toString("hex");
  fs.writeFileSync(TOKEN_FILE, t, { mode: 0o600 });
  return t;
}

export function safeEqual(a, b) {
  const x = Buffer.from(String(a || ""));
  const y = Buffer.from(String(b || ""));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
