// Illustrator tools: ExtendScript run through COM (Windows) or AppleScript
// (macOS). No panel is needed; Illustrator just has to be open.
import { z } from "../lib/schema.mjs";

export const AI_PRELUDE = `
function getDoc(name) {
  if (!app.documents.length) throw new Error('No document is open in Illustrator.');
  if (!name) return app.activeDocument;
  for (var i = 0; i < app.documents.length; i++) if (app.documents[i].name == name) return app.documents[i];
  throw new Error('No open document named "' + name + '".');
}
function docInfo(d) {
  var abs = [];
  for (var i = 0; i < d.artboards.length; i++) { var r = d.artboards[i].artboardRect; abs.push({ index: i, name: d.artboards[i].name, width: Math.round(r[2] - r[0]), height: Math.round(r[1] - r[3]) }); }
  return { name: d.name, path: d.saved && d.fullName ? d.fullName.fsName : (d.path && d.path.fsName ? d.fullName.fsName : null), artboards: abs, layers: d.layers.length, textFrames: d.textFrames.length, active: d === app.activeDocument };
}
function findText(d, ref) {
  if (typeof ref === 'number') { if (ref < 0 || ref >= d.textFrames.length) throw new Error('No text frame ' + ref); return d.textFrames[ref]; }
  var hits = [];
  for (var i = 0; i < d.textFrames.length; i++) { var t = d.textFrames[i]; if (t.name == ref || t.contents == ref) hits.push(t); }
  if (!hits.length) throw new Error('No text frame named or reading "' + ref + '". Use illustrator_list_text.');
  if (hits.length > 1) throw new Error('"' + ref + '" matches ' + hits.length + ' text frames; use its index.');
  return hits[0];
}
`;

const doc = z.string().optional().describe("Document name. Omit for the active document.");

export const aiTools = [
  {
    name: "illustrator_status",
    readOnly: true,
    description: "Check Illustrator is open and list its open documents with artboards, layer and text counts. Call this first.",
    input: {},
    jsx: `
var docs = [];
for (var i = 0; i < app.documents.length; i++) docs.push(docInfo(app.documents[i]));
return { version: app.version, documents: docs };`,
  },
  {
    name: "illustrator_open",
    description: "Open a file (.ai, .pdf, .eps, .svg) in Illustrator.",
    input: { path: z.string() },
    jsx: `var f = new File(ARGS.path); if (!f.exists) throw new Error('Not found: ' + ARGS.path); return docInfo(app.open(f));`,
  },
  {
    name: "illustrator_list_layers",
    readOnly: true,
    description: "List a document's layers (and sublayers) with visibility, lock state and item counts.",
    input: { document: doc },
    jsx: `
var d = getDoc(ARGS.document), out = [];
function walk(ls, pre) { for (var i = 0; i < ls.length; i++) { var l = ls[i], p = pre ? pre + '/' + l.name : l.name;
  out.push({ path: p, visible: l.visible, locked: l.locked, items: l.pageItems.length }); walk(l.layers, p); } }
walk(d.layers, '');
return out;`,
  },
  {
    name: "illustrator_list_text",
    readOnly: true,
    description: "List the text frames of a document: index, name, layer, contents, font and size.",
    input: { document: doc },
    jsx: `
var d = getDoc(ARGS.document), out = [];
for (var i = 0; i < d.textFrames.length && i < 1000; i++) {
  var t = d.textFrames[i], row = { index: i, name: t.name, layer: t.layer.name, contents: t.contents };
  try { var a = t.textRange.characterAttributes; row.font = a.textFont.name; row.size = a.size; } catch (e) {}
  out.push(row);
}
return out;`,
  },
  {
    name: "illustrator_set_text",
    description: "Replace the contents of text frames (by index, name, or current text), keeping their style.",
    input: {
      document: doc,
      edits: z.array(z.object({ frame: z.union([z.number().int().min(0), z.string()]), text: z.string() })).min(1),
    },
    jsx: `
var d = getDoc(ARGS.document), done = [];
for (var i = 0; i < ARGS.edits.length; i++) { var t = findText(d, ARGS.edits[i].frame); t.contents = ARGS.edits[i].text; done.push(i); }
return { updated: done.length };`,
  },
  {
    name: "illustrator_set_layer",
    description: "Show/hide or lock/unlock a layer by name.",
    input: { document: doc, layer: z.string(), visible: z.boolean().optional(), locked: z.boolean().optional() },
    jsx: `
var d = getDoc(ARGS.document), l = d.layers.getByName(ARGS.layer);
if (ARGS.visible != null) l.visible = ARGS.visible;
if (ARGS.locked != null) l.locked = ARGS.locked;
return { layer: l.name, visible: l.visible, locked: l.locked };`,
  },
  {
    name: "illustrator_export",
    timeoutMs: 300000,
    description:
      "Export the document (or one artboard) to PNG, JPG, SVG or PDF. scale is a percentage for PNG/JPG (100 = 72 ppi, 400 ≈ 4x).",
    input: {
      document: doc,
      path: z.string().describe("Output file path."),
      format: z.enum(["png", "jpg", "svg", "pdf"]),
      artboard: z.number().int().min(0).optional().describe("Artboard index; omit for all/current."),
      scale: z.number().min(1).max(1000).optional(),
      transparent: z.boolean().optional(),
    },
    jsx: `
var d = getDoc(ARGS.document), f = new File(ARGS.path); if (!f.parent.exists) f.parent.create();
if (ARGS.artboard != null) d.artboards.setActiveArtboardIndex(ARGS.artboard);
var fmt = ARGS.format;
if (fmt === 'png') { var o = new ExportOptionsPNG24(); o.artBoardClipping = true; o.transparency = ARGS.transparent !== false; if (ARGS.scale) { o.horizontalScale = ARGS.scale; o.verticalScale = ARGS.scale; } d.exportFile(f, ExportType.PNG24, o); }
else if (fmt === 'jpg') { var j = new ExportOptionsJPEG(); j.artBoardClipping = true; j.qualitySetting = 90; if (ARGS.scale) { j.horizontalScale = ARGS.scale; j.verticalScale = ARGS.scale; } d.exportFile(f, ExportType.JPEG, j); }
else if (fmt === 'svg') { var s = new ExportOptionsSVG(); s.embedRasterImages = true; d.exportFile(f, ExportType.SVG, s); }
else if (fmt === 'pdf') {
  // Illustrator writes PDF with Save As, which rebinds the open document to the PDF.
  // When the document is saved as .ai, reopen the original afterwards.
  var orig = null; try { if (d.saved && /\\.ai$/i.test(d.fullName.fsName)) orig = new File(d.fullName.fsName); } catch (e) {}
  var p = new PDFSaveOptions(); if (ARGS.artboard != null) p.artboardRange = String(ARGS.artboard + 1); d.saveAs(f, p);
  if (orig) { d.close(SaveOptions.DONOTSAVECHANGES); app.open(orig); }
  else return { exported: f.fsName, format: fmt, note: 'The open document is now the PDF; it had no saved .ai file to reopen.' };
}
return { exported: f.fsName, format: fmt };`,
  },
  {
    name: "illustrator_save",
    description: "Save the document, or save a copy as .ai to a path.",
    input: { document: doc, path: z.string().optional() },
    jsx: `
var d = getDoc(ARGS.document);
if (ARGS.path) { d.saveAs(new File(ARGS.path), new IllustratorSaveOptions()); return { saved: ARGS.path }; }
d.save(); return { saved: d.name };`,
  },
  {
    name: "illustrator_close",
    description: "Close a document, saving or discarding changes.",
    input: { document: doc, save: z.boolean().optional() },
    jsx: `var d = getDoc(ARGS.document), n = d.name; d.close(ARGS.save ? SaveOptions.SAVECHANGES : SaveOptions.DONOTSAVECHANGES); return { closed: n };`,
  },
  {
    name: "illustrator_run_jsx",
    script: true,
    timeoutMs: 600000,
    description:
      "Run your own ExtendScript in Illustrator for anything the other tools do not cover. The code is a function body: `return` a JSON-friendly value. ARGS holds args; getDoc, docInfo, findText are defined.",
    input: { code: z.string(), args: z.record(z.any()).optional() },
    raw: true,
  },
];
