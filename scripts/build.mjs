// Builds everything into dist/:
//   dist/server/cc-bridge.mjs       bundled MCP server (also copied into claude-plugin/server)
//   dist/panels/<app>/               UXP panel folders
//   dist/CCBridge-<App>.ccx          installable panels
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { zipDir } from "./zip.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const VERSION = pkg.version;

export const PANELS = {
  premiere: { label: "Premiere", host: { app: "premierepro", minVersion: "25.6.0" } },
  photoshop: { label: "Photoshop", host: { app: "PS", minVersion: "26.0.0" } },
};

function manifest(app) {
  const p = PANELS[app];
  return {
    id: `com.ccbridge.${app}`,
    name: "CC Bridge",
    version: VERSION,
    main: "index.html",
    manifestVersion: p.manifestVersion || 5,
    host: p.host,
    entrypoints: [
      {
        type: "panel",
        id: "ccBridgePanel",
        label: { default: "CC Bridge" },
        minimumSize: { width: 220, height: 160 },
        maximumSize: { width: 2000, height: 2000 },
        preferredDockedSize: { width: 320, height: 300 },
        preferredFloatingSize: { width: 320, height: 300 },
      },
    ],
    requiredPermissions: {
      // Premiere rejects port wildcards for 127.0.0.1; the panel only ever
      // connects to the local CC Bridge hub.
      network: { domains: "all" },
      localFileSystem: "fullAccess",
      allowCodeGenerationFromStrings: true,
    },
    icons: [
      { width: 23, height: 23, path: "icons/icon.png", scale: [1, 2], theme: ["all"], species: ["generic"] },
      { width: 48, height: 48, path: "icons/plugin.png", scale: [1, 2], theme: ["all"], species: ["pluginList"] },
    ],
  };
}

function rm(p) {
  fs.rmSync(p, { recursive: true, force: true });
}

function buildServer() {
  const out = path.join(dist, "server", "cc-bridge.mjs");
  fs.mkdirSync(path.dirname(out), { recursive: true });
  // esbuild JS API: works on every OS (on macOS bin/esbuild is a native binary).
  const esbuild = createRequire(path.join(root, "server", "package.json"))("esbuild");
  esbuild.buildSync({
    entryPoints: [path.join(root, "server", "src", "index.mjs")],
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    loader: { ".md": "text" },
    outfile: out,
    define: { "process.env.CCBRIDGE_BUILD_VERSION": JSON.stringify(VERSION) },
    banner: { js: "import{createRequire as __cr}from'module';const require=__cr(import.meta.url);" },
    logLevel: "warning",
  });
  const pluginServer = path.join(root, "claude-plugin", "server");
  fs.mkdirSync(pluginServer, { recursive: true });
  fs.copyFileSync(out, path.join(pluginServer, "cc-bridge.mjs"));
  console.log("server  ->", path.relative(root, out));
}

function buildPanel(app) {
  const src = path.join(root, "panels", app);
  const shared = path.join(root, "panels", "shared");
  const out = path.join(dist, "panels", app);
  rm(out);
  fs.mkdirSync(path.join(out, "icons"), { recursive: true });
  fs.copyFileSync(path.join(src, "main.js"), path.join(out, "main.js"));
  for (const f of fs.readdirSync(shared)) fs.copyFileSync(path.join(shared, f), path.join(out, f));
  const icons = path.join(root, "panels", "icons");
  for (const f of fs.readdirSync(icons)) fs.copyFileSync(path.join(icons, f), path.join(out, "icons", f));
  // Stamp the version into main.js
  const mainJs = path.join(out, "main.js");
  fs.writeFileSync(mainJs, fs.readFileSync(mainJs, "utf8").replace(/PLUGIN_VERSION = "[^"]*"/, `PLUGIN_VERSION = "${VERSION}"`));
  fs.writeFileSync(path.join(out, "manifest.json"), JSON.stringify(manifest(app), null, 2));

  const ccx = path.join(dist, `CCBridge-${PANELS[app].label}.ccx`);
  rm(ccx);
  zipDir(out, ccx);
  console.log("panel   ->", path.relative(root, ccx));
}

fs.mkdirSync(dist, { recursive: true });
const only = process.argv.slice(2);
if (!only.length || only.includes("server")) buildServer();
for (const app of Object.keys(PANELS)) if (!only.length || only.includes(app)) buildPanel(app);
