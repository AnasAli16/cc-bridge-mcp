// CC Bridge background extension for Audition and Media Encoder (CEP).
// It has no window. It connects to the CC Bridge hub on this computer with the
// key from ~/.ccbridge/token and runs the ExtendScript the server sends.
// Activity is logged to ~/.ccbridge/<app>-extension.log.
(function () {
  "use strict";
  var PLUGIN_VERSION = "1.0.0";
  var HUB = "ws://127.0.0.1:47821";

  var cep = window.__adobe_cep__;
  var env = {};
  try {
    env = JSON.parse(cep.getHostEnvironment());
  } catch (e) {}
  var APP = env.appName === "AME" ? "mediaencoder" : "audition";

  var fs = require("fs");
  var os = require("os");
  var path = require("path");
  var dir = path.join(os.homedir(), ".ccbridge");
  var logFile = path.join(dir, APP + "-extension.log");

  function log(line) {
    try {
      var old = fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8") : "";
      if (old.length > 50000) old = old.slice(-25000);
      fs.writeFileSync(logFile, old + new Date().toISOString() + "  " + line + "\n");
    } catch (e) {}
  }

  function readToken() {
    try {
      return fs.readFileSync(path.join(dir, "token"), "utf8").trim() || null;
    } catch (e) {
      return null;
    }
  }

  function evalScript(code) {
    return new Promise(function (resolve) {
      cep.evalScript(code, function (r) {
        resolve(r);
      });
    });
  }

  // Only one method: run an ExtendScript program built by the server; it
  // returns a JSON envelope {ok, result | error} as text.
  var handlers = {
    evalScript: function (p) {
      return evalScript(String(p.code || ""));
    },
  };

  var ws = null;
  var retry = null;
  var lastState = "";
  // Logged, and shown in the panel (Audition); the Media Encoder extension has no window.
  function state(s) {
    if (s !== lastState) log(s);
    lastState = s;
    var on = s === "connected to Claude";
    var dot = document.getElementById("dot");
    var label = document.getElementById("state");
    if (dot) dot.className = on ? "dot on" : "dot";
    if (label) label.textContent = on ? "Connected to Claude" : s.charAt(0).toUpperCase() + s.slice(1);
  }
  function schedule() {
    clearTimeout(retry);
    retry = setTimeout(connect, 3000);
  }

  function connect() {
    clearTimeout(retry);
    var token = readToken();
    if (!token) {
      state("waiting for the key (start Claude once)");
      return schedule();
    }
    try {
      ws = new WebSocket(HUB);
    } catch (e) {
      return schedule();
    }
    ws.onopen = function () {
      ws.send(
        JSON.stringify({
          type: "hello",
          role: "app",
          token: token,
          app: APP,
          appVersion: env.appVersion || "",
          pluginVersion: PLUGIN_VERSION,
        })
      );
    };
    ws.onmessage = function (ev) {
      var msg;
      try {
        msg = JSON.parse(ev.data);
      } catch (e) {
        return;
      }
      if (msg.type === "welcome") return state("connected to Claude");
      if (msg.type === "denied") return state("key mismatch: restart Claude");
      if (msg.type !== "call") return;
      var fn = handlers[msg.method];
      Promise.resolve()
        .then(function () {
          if (!fn) throw new Error("Unknown method " + msg.method);
          return fn(msg.params || {});
        })
        .then(
          function (result) {
            return { type: "result", id: msg.id, ok: true, result: result === undefined ? null : result };
          },
          function (e) {
            log(msg.method + " failed: " + (e && e.message));
            return { type: "result", id: msg.id, ok: false, error: (e && e.message) || String(e) };
          }
        )
        .then(function (reply) {
          try {
            ws.send(JSON.stringify(reply));
          } catch (e) {}
        });
    };
    ws.onclose = function () {
      state("waiting for Claude (the CC Bridge server starts with Claude)");
      schedule();
    };
    ws.onerror = function () {};
  }

  log("started in " + (env.appName || "?") + " " + (env.appVersion || ""));
  connect();
})();
