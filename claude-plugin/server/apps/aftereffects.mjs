// After Effects tools. Each runs an ExtendScript program inside After Effects
// through the CC Bridge panel (AE's own scripting model, the most complete).
import { z } from "../lib/schema.mjs";

export const AE_PRELUDE = `
function __comps() { var r = []; for (var i = 1; i <= app.project.numItems; i++) { var it = app.project.item(i); if (it instanceof CompItem) r.push(it); } return r; }
function __path(it) { var p = [it.name]; var f = it.parentFolder; while (f && f !== app.project.rootFolder) { p.unshift(f.name); f = f.parentFolder; } return p.join('/'); }
function findComp(name) {
  if (!name) { var a = app.project.activeItem; if (a && a instanceof CompItem) return a; throw new Error('No active composition; pass the comp name.'); }
  var c = __comps(); for (var i = 0; i < c.length; i++) if (c[i].name == name || __path(c[i]) == name) return c[i];
  throw new Error('No composition named "' + name + '".');
}
function findItem(ref) {
  var hits = [];
  for (var i = 1; i <= app.project.numItems; i++) { var it = app.project.item(i); if (it.name == ref || __path(it) == ref || String(it.id) == String(ref)) hits.push(it); }
  if (!hits.length) throw new Error('No project item named "' + ref + '".');
  if (hits.length > 1) { var p = []; for (var j = 0; j < hits.length; j++) p.push(__path(hits[j]) + ' (id ' + hits[j].id + ')'); throw new Error('"' + ref + '" matches several items: ' + p.join(', ')); }
  return hits[0];
}
function findLayer(comp, ref) {
  if (typeof ref === 'number') { if (ref < 1 || ref > comp.numLayers) throw new Error('No layer ' + ref); return comp.layer(ref); }
  for (var i = 1; i <= comp.numLayers; i++) if (comp.layer(i).name == ref) return comp.layer(i);
  throw new Error('No layer named "' + ref + '" in ' + comp.name + '.');
}
function ensureFolder(path) {
  var parts = String(path).split('/'); var f = app.project.rootFolder;
  for (var i = 0; i < parts.length; i++) {
    if (!parts[i]) continue; var found = null;
    for (var j = 1; j <= f.numItems; j++) { var it = f.item(j); if (it instanceof FolderItem && it.name == parts[i]) { found = it; break; } }
    if (!found) { found = app.project.items.addFolder(parts[i]); found.parentFolder = f; }
    f = found;
  }
  return f;
}
function layerType(l) {
  if (l instanceof TextLayer) return 'text';
  if (l instanceof ShapeLayer) return 'shape';
  if (l instanceof CameraLayer) return 'camera';
  if (l instanceof LightLayer) return 'light';
  if (l.nullLayer) return 'null';
  if (l.adjustmentLayer) return 'adjustment';
  if (l.source instanceof CompItem) return 'precomp';
  if (l.source && l.source.mainSource instanceof SolidSource) return 'solid';
  return l.hasVideo ? 'footage' : 'audio';
}
function r3(n) { return Math.round(n * 1000) / 1000; }
function findProp(layer, path) {
  var parts = String(path).split('/'); var p = layer;
  for (var i = 0; i < parts.length; i++) { var n = parts[i]; var q = p.property(n); if (!q) throw new Error('No property "' + n + '" (path ' + path + ')'); p = q; }
  return p;
}
`;

const comp = z.string().optional().describe("Composition name. Omit for the active composition.");
const layerRef = z.union([z.string(), z.number().int().min(1)]).describe("Layer name or index (1 = top).");

export const aeTools = [
  {
    name: "ae_status",
    readOnly: true,
    description:
      "Check After Effects is connected; show the open project, its compositions (size, duration, fps, layers), the active item and the render queue. Call this first.",
    input: {},
    jsx: `
var comps = __comps(), out = [];
for (var i = 0; i < comps.length; i++) { var c = comps[i]; out.push({ name: __path(c), width: c.width, height: c.height, duration: r3(c.duration), fps: c.frameRate, layers: c.numLayers }); }
var a = app.project.activeItem;
return { version: app.version, project: app.project.file ? app.project.file.fsName : null, dirty: app.project.dirty, items: app.project.numItems,
  activeItem: a ? a.name : null, compositions: out, renderQueue: app.project.renderQueue.numItems };`,
  },
  {
    name: "ae_list_items",
    readOnly: true,
    description: "List the project panel: folders, footage, solids and compositions with their folder path, type and file.",
    input: { search: z.string().optional().describe("Only names containing this (case ignored).") },
    jsx: `
var out = [], s = ARGS.search ? String(ARGS.search).toLowerCase() : null;
for (var i = 1; i <= app.project.numItems && out.length < 1000; i++) {
  var it = app.project.item(i);
  if (s && it.name.toLowerCase().indexOf(s) < 0) continue;
  var row = { id: it.id, path: __path(it), type: it.typeName };
  if (it instanceof FootageItem && it.file) row.file = it.file.fsName;
  if (it instanceof CompItem || it instanceof FootageItem) { row.duration = r3(it.duration); row.width = it.width; row.height = it.height; }
  out.push(row);
}
return out;`,
  },
  {
    name: "ae_get_comp",
    readOnly: true,
    description:
      "Read a composition: settings, work area, and every layer (index, name, type, source, in/out/start in seconds, enabled, parent, text for text layers).",
    input: { comp },
    jsx: `
var c = findComp(ARGS.comp), layers = [];
for (var i = 1; i <= c.numLayers; i++) {
  var l = c.layer(i);
  var row = { index: i, name: l.name, type: layerType(l), inPoint: r3(l.inPoint), outPoint: r3(l.outPoint), startTime: r3(l.startTime), enabled: l.enabled };
  if (l.parent) row.parent = l.parent.index;
  if (l.source) row.source = l.source.name;
  if (l instanceof TextLayer) row.text = l.property('Source Text').value.text;
  layers.push(row);
}
return { name: c.name, width: c.width, height: c.height, duration: r3(c.duration), fps: c.frameRate, workArea: [r3(c.workAreaStart), r3(c.workAreaStart + c.workAreaDuration)], time: r3(c.time), layers: layers };`,
  },
  {
    name: "ae_import_files",
    timeoutMs: 300000,
    description: "Import files into the project, optionally into a folder (created if missing). Image sequences: set sequence true.",
    input: {
      paths: z.array(z.string()).min(1).describe("Absolute file paths."),
      folder: z.string().optional().describe('Project folder path, e.g. "Footage/Day 1".'),
      sequence: z.boolean().optional(),
    },
    undo: "Import",
    jsx: `
var f = ARGS.folder ? ensureFolder(ARGS.folder) : null, out = [];
for (var i = 0; i < ARGS.paths.length; i++) {
  var file = new File(ARGS.paths[i]); if (!file.exists) throw new Error('Not found: ' + ARGS.paths[i]);
  var io = new ImportOptions(file); if (ARGS.sequence) io.sequence = true;
  var it = app.project.importFile(io); if (f) it.parentFolder = f; out.push({ id: it.id, name: it.name });
}
return { imported: out };`,
  },
  {
    name: "ae_create_comp",
    description: "Create a composition. With items, the items are added as layers (first item on top).",
    input: {
      name: z.string(),
      width: z.number().int().optional().describe("Default 1920."),
      height: z.number().int().optional().describe("Default 1080."),
      duration: z.number().optional().describe("Seconds, default 10."),
      fps: z.number().optional().describe("Default 25."),
      items: z.array(z.string()).optional().describe("Project items to add as layers."),
      folder: z.string().optional(),
    },
    undo: "Create comp",
    jsx: `
var items = ARGS.items || [], found = [];
for (var k = 0; k < items.length; k++) found.push(findItem(items[k])); // fail before creating anything
var c = app.project.items.addComp(ARGS.name, ARGS.width || 1920, ARGS.height || 1080, 1, ARGS.duration || 10, ARGS.fps || 25);
if (ARGS.folder) c.parentFolder = ensureFolder(ARGS.folder);
for (var i = found.length - 1; i >= 0; i--) c.layers.add(found[i]);
c.openInViewer();
return { name: c.name, id: c.id, layers: c.numLayers };`,
  },
  {
    name: "ae_add_layers",
    description:
      "Add project items as layers to a composition, or add a text, solid or null layer. Times in seconds.",
    input: {
      comp,
      items: z.array(z.string()).optional().describe("Project items to add."),
      text: z.string().optional().describe("Add a text layer with this text."),
      solid: z.object({ name: z.string(), color: z.array(z.number()).length(3).describe("RGB 0-1") }).optional(),
      nullLayer: z.boolean().optional(),
      startTime: z.number().optional().describe("When the new layers start."),
    },
    undo: "Add layers",
    jsx: `
var c = findComp(ARGS.comp), added = [];
function place(l) { if (ARGS.startTime != null) l.startTime = ARGS.startTime; added.push({ index: l.index, name: l.name }); }
var items = ARGS.items || [];
for (var i = 0; i < items.length; i++) place(c.layers.add(findItem(items[i])));
if (ARGS.text != null) place(c.layers.addText(ARGS.text));
if (ARGS.solid) place(c.layers.addSolid(ARGS.solid.color, ARGS.solid.name, c.width, c.height, 1));
if (ARGS.nullLayer) place(c.layers.addNull());
return { comp: c.name, added: added };`,
  },
  {
    name: "ae_set_text",
    description: "Change the text of one or more text layers, keeping their style.",
    input: {
      comp,
      edits: z.array(z.object({ layer: layerRef, text: z.string() })).min(1),
    },
    undo: "Set text",
    jsx: `
var c = findComp(ARGS.comp), done = [];
for (var i = 0; i < ARGS.edits.length; i++) {
  var e = ARGS.edits[i], l = findLayer(c, e.layer);
  if (!(l instanceof TextLayer)) throw new Error('"' + l.name + '" is not a text layer.');
  var p = l.property('Source Text'), td = p.value; td.text = e.text;
  if (p.numKeys > 0) p.setValueAtTime(c.time, td); else p.setValue(td);
  done.push(l.name);
}
return { updated: done };`,
  },
  {
    name: "ae_set_property",
    description:
      'Set a layer property, optionally as a keyframe at a time. property is a path of names or match names, e.g. "Transform/Position", "Transform/Opacity", "Effects/Gaussian Blur/Blurriness". Values: number or array.',
    input: {
      comp,
      layer: layerRef,
      property: z.string(),
      value: z.union([z.number(), z.array(z.number()), z.string(), z.boolean()]),
      time: z.number().optional().describe("Seconds; sets a keyframe."),
    },
    undo: "Set property",
    jsx: `
var c = findComp(ARGS.comp), l = findLayer(c, ARGS.layer), p = findProp(l, ARGS.property);
if (ARGS.time != null) p.setValueAtTime(ARGS.time, ARGS.value); else p.setValue(ARGS.value);
return { layer: l.name, property: ARGS.property, value: p.value };`,
  },
  {
    name: "ae_layer_timing",
    description: "Change a layer's timing (seconds): startTime, inPoint, outPoint, or enable/disable it.",
    input: {
      comp,
      layer: layerRef,
      startTime: z.number().optional(),
      inPoint: z.number().optional(),
      outPoint: z.number().optional(),
      enabled: z.boolean().optional(),
    },
    undo: "Layer timing",
    jsx: `
var c = findComp(ARGS.comp), l = findLayer(c, ARGS.layer);
if (ARGS.startTime != null) l.startTime = ARGS.startTime;
if (ARGS.inPoint != null) l.inPoint = ARGS.inPoint;
if (ARGS.outPoint != null) l.outPoint = ARGS.outPoint;
if (ARGS.enabled != null) l.enabled = ARGS.enabled;
return { layer: l.name, startTime: r3(l.startTime), inPoint: r3(l.inPoint), outPoint: r3(l.outPoint), enabled: l.enabled };`,
  },
  {
    name: "ae_remove_layers",
    description: "Delete layers from a composition.",
    input: { comp, layers: z.array(layerRef).min(1) },
    undo: "Remove layers",
    jsx: `
var c = findComp(ARGS.comp), ls = [], names = [];
for (var i = 0; i < ARGS.layers.length; i++) ls.push(findLayer(c, ARGS.layers[i]));
for (var j = 0; j < ls.length; j++) { names.push(ls[j].name); ls[j].remove(); }
return { removed: names };`,
  },
  {
    name: "ae_render",
    timeoutMs: 3600000,
    description:
      "Render a composition. mode 'media_encoder' (default) sends it to Adobe Media Encoder's queue; 'now' renders in After Effects and waits. outputPath is the file to write; template is an output module template name (e.g. 'H.264 - Match Render Settings - 15 Mbps') for mode now.",
    input: {
      comp,
      outputPath: z.string(),
      mode: z.enum(["media_encoder", "now"]).optional(),
      template: z.string().optional(),
      workAreaOnly: z.boolean().optional().describe("Render the work area only (default: whole comp)."),
    },
    jsx: `
var c = findComp(ARGS.comp);
var rq = app.project.renderQueue.items.add(c);
if (!ARGS.workAreaOnly) { rq.timeSpanStart = 0; rq.timeSpanDuration = c.duration; }
var om = rq.outputModule(1);
if (ARGS.template) om.applyTemplate(ARGS.template);
var f = new File(ARGS.outputPath); if (!f.parent.exists) f.parent.create(); om.file = f;
if (ARGS.mode === 'now') { app.project.renderQueue.render(); return { rendered: om.file.fsName }; }
app.project.renderQueue.queueInAME(true);
return { queued: om.file.fsName, note: 'Sent to Adobe Media Encoder; it starts the queue.' };`,
  },
  {
    name: "ae_project",
    timeoutMs: 180000,
    description: "Save, save as, open or create an After Effects project.",
    input: { action: z.enum(["save", "save_as", "open", "new"]), path: z.string().optional() },
    jsx: `
var a = ARGS.action;
if (a === 'save') { if (!app.project.file) throw new Error('Project has no file yet; use save_as.'); app.project.save(); return { saved: app.project.file.fsName }; }
if (a === 'save_as') { app.project.save(new File(ARGS.path)); return { saved: app.project.file.fsName }; }
if (a === 'open') { var p = app.open(new File(ARGS.path)); return { opened: p.file ? p.file.fsName : ARGS.path }; }
if (a === 'new') { app.newProject(); return { created: true }; }
throw new Error('Unknown action');`,
  },
  {
    name: "ae_run_jsx",
    script: true,
    timeoutMs: 600000,
    description:
      "Run your own ExtendScript in After Effects for anything the other tools do not cover. The code is a function body: `return` a JSON-friendly value. ARGS holds the args object; helpers findComp, findItem, findLayer, findProp, ensureFolder, layerType are defined. Runs as one undo step.",
    input: { code: z.string(), args: z.record(z.any()).optional() },
    undo: "Claude script",
    raw: true,
  },
];
