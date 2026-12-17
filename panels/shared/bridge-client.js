// CC Bridge panel client, shared by every app panel (copied in at build time).
// Connects to the CC Bridge hub with the token from ~/.ccbridge/token and runs
// the hub's calls with the app's handlers.
const uxp = require("uxp");

const HUB = "ws://127.0.0.1:47821";

let tokenError = "";
function homeDirs() {
  const out = [];
  const add = (h) => { if (h && out.indexOf(h) < 0) out.push(String(h).replace(/[\\/]+$/, "")); };
  try { add(require("os").homedir()); } catch (e) { tokenError += "os.homedir: " + e.message + "; "; }
  try { const env = (typeof process !== "undefined" && process.env) || {}; add(env.USERPROFILE); add(env.HOME); } catch (e) {}
  return out;
}
function readToken() {
  tokenError = "";
  const fs = require("fs");
  for (const home of homeDirs()) {
    const unix = home.replace(/\\/g, "/");
    const candidates = [home + "/.ccbridge/token", "file:" + (unix.startsWith("/") ? "" : "/") + unix + "/.ccbridge/token"];
    for (const p of candidates) {
      try {
        const t = String(fs.readFileSync(p, { encoding: "utf-8" })).trim();
        if (t) return t;
      } catch (e) {
        tokenError += p + ": " + (e && e.message) + "; ";
      }
    }
  }
  if (!tokenError) tokenError = "home folder not found";
  return null;
}

function startBridge({ app, version, handlers }) {
  const $ = (id) => document.getElementById(id);
  const setState = (on, text, hint) => {
    const dot = $("dot");
    if (dot) dot.className = on ? "dot on" : "dot";
    if ($("state")) $("state").textContent = text;
    if (hint != null && $("hint")) $("hint").textContent = hint;
  };
  const log = (line) => {
    const el = $("log");
    if (!el) return;
    el.textContent = `${new Date().toLocaleTimeString()}  ${line}\n` + el.textContent.slice(0, 6000);
  };

  let ws = null;
  let retry = null;
  let lastTokenError = null;
  let lastClose = "";
  const schedule = () => {
    clearTimeout(retry);
    retry = setTimeout(connect, 3000);
  };

  function connect() {
    clearTimeout(retry);
    const token = readToken();
    if (!token) {
      setState(false, "Waiting for Claude", "Start Claude once so CC Bridge can create its key.");
      if (tokenError !== lastTokenError) { log("key: " + tokenError); lastTokenError = tokenError; }
      return schedule();
    }
    try {
      ws = new WebSocket(HUB);
    } catch (e) {
      log("connect failed: " + (e && e.message));
      return schedule();
    }
    ws.onopen = () => {
      const appVersion = (uxp.host && uxp.host.version) || "";
      ws.send(JSON.stringify({ type: "hello", role: "app", token, app, appVersion, pluginVersion: version }));
    };
    ws.onmessage = async (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch (e) {
        return;
      }
      if (msg.type === "welcome") {
        setState(true, "Connected to Claude", `${uxp.host && uxp.host.name} ${uxp.host && uxp.host.version} · CC Bridge ${version}`);
        log("connected");
        return;
      }
      if (msg.type === "denied") {
        setState(false, "Key mismatch", "Restart Claude, then this panel reconnects.");
        log("denied: " + msg.reason);
        return;
      }
      if (msg.type !== "call") return;
      const fn = handlers[msg.method];
      let reply;
      try {
        if (!fn) throw new Error(`Unknown method ${msg.method}`);
        log(`▶ ${msg.method}`);
        const result = await fn(msg.params || {});
        reply = { type: "result", id: msg.id, ok: true, result: result === undefined ? null : result };
      } catch (e) {
        log(`✖ ${msg.method}: ${e && e.message}`);
        reply = { type: "result", id: msg.id, ok: false, error: (e && e.message) || String(e) };
      }
      try {
        ws.send(JSON.stringify(reply));
      } catch (e) {
        log("send failed: " + e.message);
      }
    };
    ws.onclose = (ev) => {
      const why = ev && (ev.code || ev.reason) ? ev.code + " " + (ev.reason || "") : "";
      if (why && why !== lastClose) { log("closed: " + why); }
      lastClose = why;
      setState(false, "Waiting for Claude", "The CC Bridge server starts with Claude; this panel reconnects by itself.");
      schedule();
    };
    ws.onerror = () => {};
  }

  try {
    uxp.entrypoints.setup({ panels: { ccBridgePanel: { show() {} } } });
  } catch (e) {
    log("setup: " + (e && e.message));
  }
  log(`CC Bridge ${version} starting`);
  connect();
}

module.exports = { startBridge };
