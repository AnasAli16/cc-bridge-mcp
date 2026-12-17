// CC Bridge for Photoshop (UXP).
// Runs the CC Bridge server calls with the photoshop UXP API.
const uxp = require("uxp");
const ps = require("photoshop");
const { app, core, action, constants } = ps;
const lfs = uxp.storage.localFileSystem;
const { startBridge } = require("./bridge-client.js");

const PLUGIN_VERSION = "1.0.0";

// ---------- helpers ----------
const modal = (name, fn) => core.executeAsModal(fn, { commandName: name });

function fileUrl(p) {
  const s = String(p).replace(/\\/g, "/");
  return "file:" + (s.startsWith("/") ? s : "/" + s);
}
async function fileEntry(p) {
  return lfs.getEntryWithUrl(fileUrl(p));
}
async function newFileEntry(p) {
  return lfs.createEntryWithUrl(fileUrl(p), { overwrite: true });
}

function getDoc(name) {
  if (!app.documents.length) throw new Error("No document is open in Photoshop.");
  if (!name) {
    if (!app.activeDocument) throw new Error("No active document.");
    return app.activeDocument;
  }
  const d = app.documents.find((x) => x.name === name || x.title === name);
  if (!d) throw new Error(`No open document named "${name}". Open: ${app.documents.map((x) => x.name).join(", ")}`);
  return d;
}

function walk(layers, prefix = "", out = []) {
  for (const l of layers) {
    const p = prefix ? `${prefix}/${l.name}` : l.name;
    out.push({ layer: l, path: p });
    if (l.layers && l.layers.length) walk(l.layers, p, out);
  }
  return out;
}

function findLayer(doc, ref) {
  const all = walk(doc.layers);
  let hit = all.filter((e) => e.path === ref);
  if (!hit.length) hit = all.filter((e) => e.layer.name === ref);
  if (!hit.length) hit = all.filter((e) => e.layer.name.toLowerCase() === String(ref).toLowerCase());
  if (!hit.length) throw new Error(`No layer named "${ref}".`);
  if (hit.length > 1) throw new Error(`"${ref}" matches several layers; use the path: ${hit.map((h) => h.path).join(", ")}`);
  return hit[0].layer;
}

function describeLayer(l, p) {
  const b = l.bounds || {};
  const row = {
    path: p,
    id: l.id,
    kind: String(l.kind),
    visible: l.visible,
    opacity: l.opacity,
    bounds: { left: b.left, top: b.top, right: b.right, bottom: b.bottom },
  };
  try {
    if (l.kind === constants.LayerKind.TEXT && l.textItem) {
      row.text = l.textItem.contents;
      try {
        row.font = l.textItem.characterStyle.font;
        row.size = l.textItem.characterStyle.size;
      } catch (e) {}
    }
  } catch (e) {}
  return row;
}

function docInfo(d) {
  return {
    name: d.name,
    path: d.path || null,
    width: d.width,
    height: d.height,
    resolution: d.resolution,
    mode: String(d.mode),
    layers: walk(d.layers).length,
    active: app.activeDocument && app.activeDocument.id === d.id,
  };
}

async function selectLayer(l) {
  await action.batchPlay([{ _obj: "select", _target: [{ _ref: "layer", _id: l.id }], makeVisible: false }], {});
}

// ---------- handlers ----------
const handlers = {
  async status() {
    return {
      photoshopVersion: app.version,
      documents: app.documents.map(docInfo),
    };
  },

  async open({ path }) {
    const e = await fileEntry(path);
    const d = await modal("Open", () => app.open(e));
    return docInfo(d);
  },

  async listLayers({ document }) {
    const d = getDoc(document);
    return { document: d.name, layers: walk(d.layers).map((e) => describeLayer(e.layer, e.path)) };
  },

  async setText({ document, edits }) {
    const d = getDoc(document);
    const done = [];
    await modal("Set text", async () => {
      for (const ed of edits) {
        const l = findLayer(d, ed.layer);
        if (l.kind !== constants.LayerKind.TEXT) throw new Error(`"${ed.layer}" is not a text layer.`);
        l.textItem.contents = ed.text;
        if (ed.size) l.textItem.characterStyle.size = ed.size;
        if (ed.font) l.textItem.characterStyle.font = ed.font;
        done.push(ed.layer);
      }
    });
    return { updated: done };
  },

  async setLayer({ document, layer, visible, opacity, name, moveBy }) {
    const d = getDoc(document);
    const l = findLayer(d, layer);
    await modal("Edit layer", async () => {
      if (visible != null) l.visible = visible;
      if (opacity != null) l.opacity = opacity;
      if (name) l.name = name;
      if (moveBy) await l.translate(moveBy.x || 0, moveBy.y || 0);
    });
    return describeLayer(l, layer);
  },

  async replaceSmartObject({ document, layer, file }) {
    const d = getDoc(document);
    const l = findLayer(d, layer);
    const e = await fileEntry(file);
    const token = lfs.createSessionToken(e);
    await modal("Replace contents", async () => {
      if (app.activeDocument.id !== d.id) app.activeDocument = d;
      await selectLayer(l);
      await action.batchPlay(
        [{ _obj: "placedLayerReplaceContents", null: { _path: token, _kind: "local" }, _options: { dialogOptions: "dontDisplay" } }],
        {}
      );
    });
    return { replaced: layer, with: file };
  },

  async placeImage({ document, file, name }) {
    const d = getDoc(document);
    const e = await fileEntry(file);
    const token = lfs.createSessionToken(e);
    await modal("Place image", async () => {
      if (app.activeDocument.id !== d.id) app.activeDocument = d;
      await action.batchPlay(
        [{ _obj: "placeEvent", null: { _path: token, _kind: "local" }, _options: { dialogOptions: "dontDisplay" } }],
        {}
      );
      if (name) d.activeLayers[0].name = name;
    });
    return { placed: file, layer: d.activeLayers[0] && d.activeLayers[0].name };
  },

  async resize({ document, width, height, resolution }) {
    const d = getDoc(document);
    await modal("Resize", async () => {
      let w = width;
      let h = height;
      if (w && !h) h = Math.round((d.height * w) / d.width);
      if (h && !w) w = Math.round((d.width * h) / d.height);
      await d.resizeImage(w || d.width, h || d.height, resolution || undefined);
    });
    return docInfo(d);
  },

  async exportImage({ document, path, format = "png", quality = 10 }) {
    const d = getDoc(document);
    const e = await newFileEntry(path);
    await modal("Export", async () => {
      if (format === "png") await d.saveAs.png(e, { compression: 6 }, true);
      else if (format === "jpg") await d.saveAs.jpg(e, { quality }, true);
      else if (format === "psd") await d.saveAs.psd(e, {}, true);
      else throw new Error("format must be png, jpg or psd");
    });
    return { saved: path, format };
  },

  async save({ document }) {
    const d = getDoc(document);
    await modal("Save", () => d.save());
    return { saved: d.name };
  },

  async close({ document, save = false }) {
    const d = getDoc(document);
    const n = d.name;
    await modal("Close", () => d.close(save ? constants.SaveOptions.SAVECHANGES : constants.SaveOptions.DONOTSAVECHANGES));
    return { closed: n, saved: save };
  },

  async listActions() {
    return app.actionTree.map((s) => ({ set: s.name, actions: s.actions.map((a) => a.name) }));
  },

  async playAction({ set, action: name }) {
    const s = app.actionTree.find((x) => x.name === set);
    if (!s) throw new Error(`No action set "${set}".`);
    const a = s.actions.find((x) => x.name === name);
    if (!a) throw new Error(`No action "${name}" in "${set}".`);
    await modal("Play action", () => a.play());
    return { played: `${set} / ${name}` };
  },

  async runScript({ code }) {
    const helpers = { modal, fileEntry, newFileEntry, getDoc, findLayer, walk, describeLayer, docInfo, selectLayer };
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
    const fn = new AsyncFunction("ps", "app", "core", "action", "constants", "helpers", "require", code);
    return await fn(ps, app, core, action, constants, helpers, require);
  },
};

startBridge({ app: "photoshop", version: PLUGIN_VERSION, handlers });
