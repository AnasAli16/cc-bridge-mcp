// Gathers what an installer ships into dist/stage/<platform>/.
//   node scripts/stage.mjs win [--node <path to node.exe>]
//   node scripts/stage.mjs mac --node-arm64 <path> --node-x64 <path>
// Run `node scripts/build.mjs` first.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
const [platform, ...rest] = process.argv.slice(2);
const opt = (n) => {
  const i = rest.indexOf(`--${n}`);
  return i >= 0 ? rest[i + 1] : null;
};
if (!["win", "mac"].includes(platform)) {
  console.error("usage: node scripts/stage.mjs win|mac [...]");
  process.exit(2);
}
const out = path.join(dist, "stage", platform);
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const copy = (from, name = path.basename(from)) => {
  if (!fs.existsSync(from)) throw new Error(`missing ${from}`);
  fs.copyFileSync(from, path.join(out, name));
};

fs.cpSync(path.join(dist, "server"), path.join(out, "server"), { recursive: true });
copy(path.join(root, "installer", "setup.mjs"));
copy(path.join(root, "claude-plugin", "skills", "cc-bridge", "SKILL.md"));
copy(path.join(root, "docs", "GUIDE.md"));
copy(path.join(root, "LICENSE"), "LICENSE.txt");
for (const f of fs.readdirSync(dist)) if (/^CCBridge-.*\.(ccx|zxp)$/.test(f)) copy(path.join(dist, f));

if (platform === "win") {
  copy(opt("node") || process.execPath, "node.exe");
} else {
  const arm = opt("node-arm64"), x64 = opt("node-x64");
  if (!arm || !x64) throw new Error("mac needs --node-arm64 and --node-x64");
  copy(arm, "node-arm64");
  copy(x64, "node-x64");
  for (const f of ["node-arm64", "node-x64"]) fs.chmodSync(path.join(out, f), 0o755);
}
console.log("staged ->", path.relative(root, out), fs.readdirSync(out).join(", "));
