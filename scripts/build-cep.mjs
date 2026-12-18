// Builds and signs the CEP extension for Audition and Media Encoder:
//   dist/panels/cep/                         the extension folder, version stamped
//   dist/CCBridge-AuditionMediaEncoder.zxp   signed package (installed by the installers)
//
// Signing uses Adobe's ZXPSignCmd (https://github.com/Adobe-CEP/CEP-Resources).
//   node scripts/build-cep.mjs --zxpsign <ZXPSignCmd> [--cert <file.p12> --password <pw>]
// Without --cert, a new self-signed certificate is made for this build.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
const VERSION = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;

const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const zxpsign = arg("zxpsign") || path.join(root, ".tools", "zxpsign", process.platform === "win32" ? "ZXPSignCmd.exe" : "ZXPSignCmd");
if (!fs.existsSync(zxpsign)) {
  console.error(`ZXPSignCmd not found at ${zxpsign}; pass --zxpsign <path>.`);
  process.exit(1);
}
const run = (...a) => execFileSync(zxpsign, a, { encoding: "utf8" }).trim();

// 1. Copy the extension and stamp the version.
const out = path.join(dist, "panels", "cep");
fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(path.join(root, "panels", "cep"), out, { recursive: true });
const mf = path.join(out, "CSXS", "manifest.xml");
fs.writeFileSync(
  mf,
  fs.readFileSync(mf, "utf8").replace(/ExtensionBundleVersion="[^"]*"/, `ExtensionBundleVersion="${VERSION}"`).replace(/(<Extension Id="[^"]+" Version=")[^"]*"/g, `$1${VERSION}"`)
);
const mainJs = path.join(out, "main.js");
fs.writeFileSync(mainJs, fs.readFileSync(mainJs, "utf8").replace(/PLUGIN_VERSION = "[^"]*"/, `PLUGIN_VERSION = "${VERSION}"`));

// 2. Certificate: the one given, else a fresh self-signed one.
let cert = arg("cert");
let password = arg("password");
let tmp = null;
if (!cert) {
  const local = path.join(root, ".tools", "zxpsign", "ccbridge.p12");
  const localPw = path.join(root, ".tools", "zxpsign", "cert-password.txt");
  if (fs.existsSync(local) && fs.existsSync(localPw)) {
    cert = local;
    password = fs.readFileSync(localPw, "utf8").trim();
  } else {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ccbridge-cert-"));
    cert = path.join(tmp, "cert.p12");
    password = crypto.randomBytes(18).toString("hex");
    console.log(run("-selfSignedCert", "SA", "Riyadh", "CC Bridge MCP", "CC Bridge", password, cert, "-validityDays", "3650"));
  }
}

// 3. Sign and verify.
const zxp = path.join(dist, "CCBridge-AuditionMediaEncoder.zxp");
fs.rmSync(zxp, { force: true });
console.log(run("-sign", out, zxp, cert, password));
console.log(run("-verify", zxp));
if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
console.log("cep     ->", path.relative(root, zxp));
