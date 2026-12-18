// Builds everything into dist/:
//   dist/server/                     the MCP server, plain files (also copied into claude-plugin/server)
//   dist/panels/<app>/               UXP panel folders
//   dist/CCBridge-<App>.ccx          installable panels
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

// The server is plain, readable ES modules with no dependencies: it is copied,
// not bundled, so the Claude plugin directory can review every file.
const MAX_FILE = 256 * 1024;
function copyTree(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const s = path.join(from, e.name), d = path.join(to, e.name);
    if (e.isDirectory()) copyTree(s, d);
    else {
      if (fs.statSync(s).size > MAX_FILE) throw new Error(`${s} is over 256 KiB`);
      fs.copyFileSync(s, d);
    }
  }
}
function buildServer() {
  const src = path.join(root, "server", "src");
  fs.writeFileSync(path.join(src, "version.mjs"), `// Written by scripts/build.mjs from package.json.\nexport const VERSION = "${VERSION}";\n`);
  for (const out of [path.join(dist, "server"), path.join(root, "claude-plugin", "server")]) {
    rm(out);
    copyTree(src, out);
    fs.copyFileSync(path.join(root, "docs", "GUIDE.md"), path.join(out, "GUIDE.md"));
  }
  console.log("server  -> dist/server, claude-plugin/server");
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
