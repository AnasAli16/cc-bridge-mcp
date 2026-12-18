// Hub between the MCP server and the CC Bridge panels inside Adobe apps.
//
// Panels (UXP) cannot listen on a port, so they connect as WebSocket clients
// to a hub on 127.0.0.1. The first MCP server process owns the hub; other MCP
// server processes (more Claude sessions) connect as "controllers" and relay.
//
// Security:
//   - binds to 127.0.0.1 only;
//   - refuses any connection that carries a web page Origin (http/https), so a
//     website open in a browser cannot reach it;
//   - every client must send the secret token from ~/.ccbridge/token in its
//     first message within 5 s, or it is disconnected.
//
// Messages (JSON):
//   client -> hub : {type:"hello", role:"app"|"controller", token, app?, appVersion?, pluginVersion?}
//   hub -> client : {type:"welcome"} | {type:"denied", reason}
//   hub -> app    : {type:"call", id, method, params}
//   app -> hub    : {type:"result", id, ok, result | error}
//   ctrl -> hub   : {type:"call", id, app, method, params, timeoutMs} | {type:"status", id}
//   hub -> ctrl   : {type:"result", id, ok, result | error}

import { WebSocketServer, WebSocket } from "./lib/ws.mjs";
import { loadToken, safeEqual } from "./config.mjs";

const HOST = "127.0.0.1";

function log(...a) {
  console.error("[cc-bridge]", ...a);
}

export const APP_LABEL = {
  premiere: "Premiere Pro",
  aftereffects: "After Effects",
  photoshop: "Photoshop",
  illustrator: "Illustrator",
  audition: "Audition",
  mediaencoder: "Media Encoder",
};
const PANEL_MENU = {
  premiere: "Window › UXP Plugins › CC Bridge",
  photoshop: "Plugins › CC Bridge",
};

export class Bridge {
  constructor(port) {
    this.port = port;
    this.token = loadToken();
    this.mode = "none"; // hub | controller | none
    this.apps = new Map();
    this.pending = new Map();
    this.seq = 1;
    this.wss = null;
    this.ctrl = null;
    this.starting = null;
  }

  async ensure() {
    if (this.mode === "hub") return;
    if (this.mode === "controller" && this.ctrl?.readyState === WebSocket.OPEN) return;
    if (!this.starting) this.starting = this._start().finally(() => (this.starting = null));
    await this.starting;
  }

  async _start() {
    try {
      await this._listen();
      this.mode = "hub";
      log(`hub listening on ws://${HOST}:${this.port}`);
    } catch (e) {
      if (e.code !== "EADDRINUSE") throw e;
      await this._connectController();
      this.mode = "controller";
      log("another CC Bridge server owns the hub; relaying through it");
    }
  }

  _listen() {
    return new Promise((resolve, reject) => {
      const wss = new WebSocketServer({
        host: HOST,
        port: this.port,
        maxPayload: 64 * 1024 * 1024,
        verifyClient: ({ req }) => {
          const origin = req.headers.origin || "";
          // Adobe UXP panels send "file://"; web pages send http(s)://… (or "null"
          // from a local file). Only the panels, and local programs that send no
          // Origin, may connect, and they still need the token.
          const ok = origin === "" || origin === "file://";
          if (!ok) console.error("[cc-bridge] refused connection from origin " + origin);
          return ok;
        },
      });
      wss.once("error", reject);
      wss.once("listening", () => {
        wss.off("error", reject);
        wss.on("error", (e) => log("hub error", e.message));
        this.wss = wss;
        wss.on("connection", (ws) => this._onConnection(ws));
        resolve();
      });
    });
  }

  _onConnection(ws) {
    let role = null;
    let appName = null;
    const authTimer = setTimeout(() => {
      if (!role) ws.close(4001, "no hello");
    }, 5000);
    const alive = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) ws.ping();
    }, 15000);

    ws.on("message", async (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (!role) {
        if (msg.type !== "hello" || !safeEqual(msg.token, this.token)) {
          try {
            ws.send(JSON.stringify({ type: "denied", reason: "bad token" }));
          } catch {}
          ws.close(4003, "denied");
          return;
        }
        clearTimeout(authTimer);
        role = msg.role === "app" ? "app" : "controller";
        if (role === "app") {
          appName = String(msg.app || "");
          const old = this.apps.get(appName);
          if (old && old.ws !== ws) old.ws.close();
          this.apps.set(appName, {
            ws,
            info: { app: appName, appVersion: msg.appVersion, pluginVersion: msg.pluginVersion },
            connectedAt: new Date().toISOString(),
          });
          log(`${appName} connected (${msg.appVersion || "?"})`);
        }
        ws.send(JSON.stringify({ type: "welcome" }));
        return;
      }
      if (role === "app" && msg.type === "result") return this._settle(msg);
      if (role === "controller") {
        if (msg.type === "status") {
          ws.send(JSON.stringify({ type: "result", id: msg.id, ok: true, result: this._localStatus() }));
        } else if (msg.type === "call") {
          try {
            const result = await this._callLocal(msg.app, msg.method, msg.params, msg.timeoutMs);
            ws.send(JSON.stringify({ type: "result", id: msg.id, ok: true, result }));
          } catch (e) {
            ws.send(JSON.stringify({ type: "result", id: msg.id, ok: false, error: e.message }));
          }
        }
      }
    });

    ws.on("close", () => {
      clearTimeout(authTimer);
      clearInterval(alive);
      if (appName && this.apps.get(appName)?.ws === ws) {
        this.apps.delete(appName);
        log(`${appName} disconnected`);
      }
    });
    ws.on("error", () => {});
  }

  _connectController() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://${HOST}:${this.port}`);
      let welcomed = false;
      ws.once("open", () => ws.send(JSON.stringify({ type: "hello", role: "controller", token: this.token })));
      ws.once("error", reject);
      ws.on("message", (raw) => {
        let m;
        try {
          m = JSON.parse(raw.toString());
        } catch {
          return;
        }
        if (!welcomed) {
          if (m.type === "welcome") {
            welcomed = true;
            this.ctrl = ws;
            resolve();
          } else reject(new Error("The CC Bridge hub refused this server (token mismatch)."));
          return;
        }
        this._settle(m);
      });
      ws.on("close", () => {
        if (!welcomed) reject(new Error("Could not join the CC Bridge hub."));
        if (this.ctrl === ws) {
          this.ctrl = null;
          this.mode = "none";
        }
        for (const [id, p] of this.pending) {
          clearTimeout(p.timer);
          p.reject(new Error("Lost the connection to the CC Bridge hub; try again."));
          this.pending.delete(id);
        }
      });
    });
  }

  _settle(msg) {
    const p = this.pending.get(msg.id);
    if (!p) return;
    clearTimeout(p.timer);
    this.pending.delete(msg.id);
    if (msg.ok) p.resolve(msg.result);
    else p.reject(new Error(msg.error || "Unknown error"));
  }

  _send(ws, payload, timeoutMs) {
    const id = this.seq++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Timed out after ${Math.round(timeoutMs / 1000)} s waiting for the Adobe app.`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      ws.send(JSON.stringify({ ...payload, id }));
    });
  }

  _localStatus() {
    return {
      hub: `ws://${HOST}:${this.port}`,
      connectedPanels: [...this.apps.values()].map((a) => ({ ...a.info, connectedAt: a.connectedAt })),
    };
  }

  _callLocal(app, method, params, timeoutMs = 60000) {
    const entry = this.apps.get(app);
    if (!entry || entry.ws.readyState !== WebSocket.OPEN) return Promise.reject(new Error(notConnected(app)));
    return this._send(entry.ws, { type: "call", method, params: params || {} }, timeoutMs);
  }

  isConnected(app) {
    return this.mode === "hub" && this.apps.get(app)?.ws.readyState === WebSocket.OPEN;
  }

  async status() {
    await this.ensure();
    if (this.mode === "hub") return { mode: "hub", ...this._localStatus() };
    return { mode: "relay", ...(await this._send(this.ctrl, { type: "status" }, 5000)) };
  }

  async call(app, method, params, timeoutMs = 60000) {
    await this.ensure();
    if (this.mode === "hub") return this._callLocal(app, method, params, timeoutMs);
    return this._send(this.ctrl, { type: "call", app, method, params, timeoutMs }, timeoutMs + 2000);
  }
}

export function notConnected(app) {
  const label = APP_LABEL[app] || app;
  if (app === "audition")
    return (
      "Audition is not connected. In Audition, open Window › Extensions › CC Bridge once: the panel then stays in " +
      "the workspace and connects whenever Audition opens. If the panel says \"Waiting for Claude\", restart Claude."
    );
  if (app === "mediaencoder")
    return (
      `${label} is not connected. Open ${label}: the CC Bridge extension starts with it and connects by itself ` +
      `(no panel to open). If ${label} was already open when CC Bridge was installed, restart ${label} once. ` +
      `If it still does not connect, restart Claude so the CC Bridge server starts.`
    );
  return (
    `${label} is not connected. Open ${label}, then open the panel ${PANEL_MENU[app] || "CC Bridge"} once ` +
    `(after that it opens with ${label} and connects by itself). If the panel says "Waiting for Claude", ` +
    `restart Claude so the CC Bridge server starts.`
  );
}
