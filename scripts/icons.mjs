// Draws the CC Bridge icon (orange "C" ring bridging to a dot, on a dark tile)
// and writes panel PNGs and the Windows .ico. Run: node scripts/icons.mjs
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function render(size, { tile = true } = {}) {
  const ss = 4, N = size * ss;
  const px = new Float64Array(size * size * 4);
  const bg = [0x1e, 0x20, 0x2b], fg = [0xff, 0x7a, 0x1a];
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const u = (x + 0.5) / N, v = (y + 0.5) / N; // 0..1
      let col = null, a = 0;
      if (tile) {
        const r = 0.22, dx = Math.max(Math.abs(u - 0.5) - (0.5 - r), 0), dy = Math.max(Math.abs(v - 0.5) - (0.5 - r), 0);
        if (dx * dx + dy * dy <= r * r) { col = bg; a = 1; }
      }
      const cx = u - 0.46, cy = v - 0.5, d = Math.hypot(cx, cy), ang = Math.atan2(cy, cx);
      const ring = d >= 0.2 && d <= 0.31 && Math.abs(ang) > 0.75; // C opening to the right
      const dot = Math.hypot(u - 0.76, v - 0.5) <= 0.075;
      if (ring || dot) { col = fg; a = 1; }
      if (!col) continue;
      const i = (Math.floor(y / ss) * size + Math.floor(x / ss)) * 4;
      px[i] += col[0]; px[i + 1] += col[1]; px[i + 2] += col[2]; px[i + 3] += a;
    }
  const out = Buffer.alloc(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const cov = px[i * 4 + 3];
    if (!cov) continue;
    out[i * 4] = Math.round(px[i * 4] / cov);
    out[i * 4 + 1] = Math.round(px[i * 4 + 1] / cov);
    out[i * 4 + 2] = Math.round(px[i * 4 + 2] / cov);
    out[i * 4 + 3] = Math.round((cov / (ss * ss)) * 255);
  }
  return png(size, out);
}

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (const b of buf) { c = (crc ^ b) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, rgba) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}
function ico(images) {
  const head = Buffer.alloc(6); head.writeUInt16LE(1, 2); head.writeUInt16LE(images.length, 4);
  const dir = []; let off = 6 + 16 * images.length;
  for (const { size, data } of images) {
    const e = Buffer.alloc(16);
    e[0] = size >= 256 ? 0 : size; e[1] = size >= 256 ? 0 : size;
    e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6); e.writeUInt32LE(data.length, 8); e.writeUInt32LE(off, 12);
    dir.push(e); off += data.length;
  }
  return Buffer.concat([head, ...dir, ...images.map((i) => i.data)]);
}

const icons = path.join(root, "panels", "icons");
fs.mkdirSync(icons, { recursive: true });
fs.writeFileSync(path.join(icons, "icon.png"), render(23, { tile: false }));
fs.writeFileSync(path.join(icons, "icon@2x.png"), render(46, { tile: false }));
fs.writeFileSync(path.join(icons, "plugin.png"), render(48));
fs.writeFileSync(path.join(icons, "plugin@2x.png"), render(96));
fs.writeFileSync(path.join(root, "installer", "windows", "icon.ico"), ico([16, 24, 32, 48, 64, 128, 256].map((s) => ({ size: s, data: render(s) }))));
fs.mkdirSync(path.join(root, "docs", "img"), { recursive: true });
fs.writeFileSync(path.join(root, "docs", "img", "logo.png"), render(512));
console.log("icons written");
