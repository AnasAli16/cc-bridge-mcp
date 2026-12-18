// Minimal WebSocket (RFC 6455) server and client, enough for the CC Bridge hub:
// text and binary messages, fragmentation, ping/pong and close. No extensions.
// Its API mirrors the parts of the "ws" package that bridge.mjs uses.
import { EventEmitter } from "node:events";
import crypto from "node:crypto";
import http from "node:http";

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const acceptKey = (key) => crypto.createHash("sha1").update(key + GUID).digest("base64");

export class WebSocket extends EventEmitter {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;

  /** Client: new WebSocket("ws://host:port/path", { headers }). */
  constructor(url, opts = {}) {
    super();
    // A socket error must never crash the server; callers add their own listeners.
    this.on("error", () => {});
    this.readyState = WebSocket.CONNECTING;
    this._buf = Buffer.alloc(0);
    this._frags = [];
    this._fragOp = 0;
    this._maxPayload = opts.maxPayload || 64 * 1024 * 1024;
    if (url) this._connect(url, opts);
  }

  // ---- client handshake ----
  _connect(url, opts) {
    const u = new URL(url);
    if (u.protocol !== "ws:") throw new Error("Only ws:// is supported");
    this._mask = true;
    const key = crypto.randomBytes(16).toString("base64");
    const req = http.request({
      host: u.hostname,
      port: u.port || 80,
      path: u.pathname + u.search,
      headers: {
        ...(opts.headers || {}),
        Connection: "Upgrade",
        Upgrade: "websocket",
        "Sec-WebSocket-Version": "13",
        "Sec-WebSocket-Key": key,
      },
    });
    req.on("upgrade", (res, socket, head) => {
      if (res.headers["sec-websocket-accept"] !== acceptKey(key)) {
        socket.destroy();
        return this._fail(new Error("Bad WebSocket handshake"));
      }
      this._attach(socket, head);
      this.emit("open");
    });
    req.on("response", (res) => {
      this.emit("unexpected-response", req, res);
      res.resume();
      this._fail(new Error(`Unexpected server response: ${res.statusCode}`));
    });
    req.on("error", (e) => this._fail(e));
    req.end();
  }

  _fail(err) {
    if (this.readyState === WebSocket.CLOSED) return;
    this.readyState = WebSocket.CLOSED;
    this.emit("error", err);
    this.emit("close", 1006, "");
  }

  _attach(socket, head) {
    this._socket = socket;
    this.readyState = WebSocket.OPEN;
    socket.setNoDelay(true);
    socket.on("data", (d) => this._onData(d));
    socket.on("error", (e) => this.emit("error", e));
    socket.on("close", () => {
      const was = this.readyState;
      this.readyState = WebSocket.CLOSED;
      if (was !== WebSocket.CLOSED) this.emit("close", this._closeCode || 1006, this._closeReason || "");
    });
    if (head && head.length) this._onData(head);
  }

  // ---- framing ----
  _onData(chunk) {
    this._buf = this._buf.length ? Buffer.concat([this._buf, chunk]) : chunk;
    for (;;) {
      const b = this._buf;
      if (b.length < 2) return;
      const fin = (b[0] & 0x80) !== 0;
      const op = b[0] & 0x0f;
      const masked = (b[1] & 0x80) !== 0;
      let len = b[1] & 0x7f;
      let off = 2;
      if (len === 126) {
        if (b.length < 4) return;
        len = b.readUInt16BE(2);
        off = 4;
      } else if (len === 127) {
        if (b.length < 10) return;
        const big = b.readBigUInt64BE(2);
        if (big > BigInt(this._maxPayload)) return this._protocolError(1009, "Message too big");
        len = Number(big);
        off = 10;
      }
      if (len > this._maxPayload) return this._protocolError(1009, "Message too big");
      const maskLen = masked ? 4 : 0;
      if (b.length < off + maskLen + len) return;
      let payload = b.subarray(off + maskLen, off + maskLen + len);
      if (masked) {
        const m = b.subarray(off, off + 4);
        payload = Buffer.from(payload);
        for (let i = 0; i < payload.length; i++) payload[i] ^= m[i & 3];
      }
      this._buf = b.subarray(off + maskLen + len);
      this._onFrame(fin, op, payload);
      if (this.readyState === WebSocket.CLOSED) return;
    }
  }

  _onFrame(fin, op, payload) {
    if (op === 0x8) {
      // close
      const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1005;
      const reason = payload.length > 2 ? payload.subarray(2).toString("utf8") : "";
      this._closeCode = code;
      this._closeReason = reason;
      if (this.readyState === WebSocket.OPEN) this._sendFrame(0x8, payload.subarray(0, 2));
      this.readyState = WebSocket.CLOSING;
      this._socket.end();
      return;
    }
    if (op === 0x9) return this._sendFrame(0xa, payload); // ping -> pong
    if (op === 0xa) return this.emit("pong", payload);
    if (op === 0x1 || op === 0x2) {
      if (fin) return this.emit("message", payload, op === 0x2);
      this._fragOp = op;
      this._frags = [payload];
      return;
    }
    if (op === 0x0) {
      this._frags.push(payload);
      if (this._frags.reduce((n, f) => n + f.length, 0) > this._maxPayload) return this._protocolError(1009, "Message too big");
      if (fin) {
        const data = Buffer.concat(this._frags);
        this._frags = [];
        this.emit("message", data, this._fragOp === 0x2);
      }
    }
  }

  _protocolError(code, reason) {
    this.close(code, reason);
    this._socket?.destroy();
  }

  _sendFrame(op, data) {
    if (!this._socket || this._socket.destroyed) return;
    const len = data.length;
    const head = [0x80 | op];
    const maskBit = this._mask ? 0x80 : 0;
    let ext = Buffer.alloc(0);
    if (len < 126) head.push(maskBit | len);
    else if (len < 65536) {
      head.push(maskBit | 126);
      ext = Buffer.alloc(2);
      ext.writeUInt16BE(len);
    } else {
      head.push(maskBit | 127);
      ext = Buffer.alloc(8);
      ext.writeBigUInt64BE(BigInt(len));
    }
    let body = data;
    let mask = Buffer.alloc(0);
    if (this._mask) {
      mask = crypto.randomBytes(4);
      body = Buffer.from(data);
      for (let i = 0; i < body.length; i++) body[i] ^= mask[i & 3];
    }
    this._socket.write(Buffer.concat([Buffer.from(head), ext, mask, body]));
  }

  send(data) {
    if (this.readyState !== WebSocket.OPEN) throw new Error("WebSocket is not open");
    const isText = typeof data === "string";
    this._sendFrame(isText ? 0x1 : 0x2, isText ? Buffer.from(data, "utf8") : Buffer.from(data));
  }

  ping() {
    if (this.readyState === WebSocket.OPEN) this._sendFrame(0x9, Buffer.alloc(0));
  }

  close(code = 1000, reason = "") {
    if (this.readyState !== WebSocket.OPEN) return;
    const r = Buffer.from(String(reason).slice(0, 120), "utf8");
    const p = Buffer.alloc(2 + r.length);
    p.writeUInt16BE(code);
    r.copy(p, 2);
    this._closeCode = code;
    this._closeReason = String(reason);
    this._sendFrame(0x8, p);
    this.readyState = WebSocket.CLOSING;
    const s = this._socket;
    setTimeout(() => s && !s.destroyed && s.destroy(), 1000).unref();
  }

  terminate() {
    this._socket?.destroy();
  }
}

/** Server: new WebSocketServer({ host, port, maxPayload, verifyClient({ req }) }). */
export class WebSocketServer extends EventEmitter {
  constructor({ host = "127.0.0.1", port, maxPayload, verifyClient } = {}) {
    super();
    this.clients = new Set();
    this._server = http.createServer((req, res) => {
      res.writeHead(426, { "Content-Type": "text/plain" });
      res.end("WebSocket only");
    });
    this._server.on("upgrade", (req, socket, head) => {
      const key = req.headers["sec-websocket-key"];
      const ok =
        String(req.headers.upgrade || "").toLowerCase() === "websocket" &&
        key &&
        req.headers["sec-websocket-version"] === "13" &&
        (!verifyClient || verifyClient({ req, origin: req.headers.origin }));
      if (!ok) {
        socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
        return;
      }
      socket.write(
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
          `Sec-WebSocket-Accept: ${acceptKey(key)}\r\n\r\n`
      );
      const ws = new WebSocket(null, { maxPayload });
      ws._mask = false;
      ws._attach(socket, head);
      this.clients.add(ws);
      ws.on("close", () => this.clients.delete(ws));
      this.emit("connection", ws, req);
    });
    this._server.on("error", (e) => this.emit("error", e));
    this._server.listen(port, host, () => this.emit("listening"));
  }

  close(cb) {
    for (const c of this.clients) c.terminate();
    this._server.close(cb);
  }
}

export default WebSocket;
