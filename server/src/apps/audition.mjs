// Adobe Audition tools: ExtendScript run by the CC Bridge extension inside
// Audition. Times are in seconds (Audition counts samples; we convert).
import { z } from "../lib/schema.mjs";

const doc = z.string().optional().describe("Which open file: its name, its path, or its number from audition_status. Default: the active file.");

// Helpers shared by every Audition tool (ES3).
export const AU_PRELUDE = `
function auList() {
  var out = [], ds = app.documents;
  for (var i = 0; i < ds.length; i++) {
    var t = ds[i].reflect.name;
    if (t !== "CompoundDocument" && t !== "Document") out.push(ds[i]);
  }
  return out;
}
function auWave(d) {
  // A video file opens as a compound document; its audio is a sub-document.
  if (d && d.reflect.name !== "WaveDocument" && d.subDocuments) {
    for (var i = 0; i < d.subDocuments.length; i++) if (d.subDocuments[i].reflect.name === "WaveDocument") return d.subDocuments[i];
  }
  return d;
}
function auDoc(ref) {
  var list = auList();
  if (ref === undefined || ref === null || ref === "") {
    var a = auWave(app.activeDocument);
    if (a) return a;
    if (list.length === 1) return list[0];
    throw new Error(list.length ? "No active file; name one (see audition_status)." : "No file is open in Audition.");
  }
  var n = parseInt(ref, 10);
  if (String(n) === String(ref)) {
    if (n < 1 || n > list.length) throw new Error("There is no file number " + ref + " (" + list.length + " open).");
    return list[n - 1];
  }
  var low = String(ref).toLowerCase(), hits = [];
  for (var i = 0; i < list.length; i++) {
    var d = list[i];
    if (String(d.path).toLowerCase() === low.replace(/\\//g, "\\\\") || String(d.path).toLowerCase() === low || String(d.displayName).toLowerCase() === low) hits.push(d);
  }
  if (hits.length === 1) return hits[0];
  if (hits.length > 1) throw new Error("More than one open file is called " + ref + "; use its number from audition_status.");
  throw new Error("No open file matches " + ref + ".");
}
function auSec(d, samples) { return Math.round(samples / d.sampleRate * 1000) / 1000; }
function auWait(d, ms) {
  var t0 = new Date().getTime();
  while (d.isBusy && new Date().getTime() - t0 < (ms || 600000)) $.sleep(200);
}
function auInfo(d, i) {
  var o = { number: i, name: d.displayName, type: d.reflect.name, path: d.path || null, unsavedChanges: !!d.dirty };
  try { o.duration = auSec(d, d.duration); } catch (e) {}
  try { o.sampleRate = d.sampleRate; } catch (e) {}
  try { o.bitDepth = d.audioFormat.bitDepth; } catch (e) {}
  try { o.fileFormat = d.fileFormat.title; } catch (e) {}
  try { o.markers = d.markers.length; } catch (e) {}
  try { o.playhead = auSec(d, d.playheadPosition); } catch (e) {}
  return o;
}
var AU_FORMATS = { wav: "WAVE_PCM", bwf: "WAVE_PCM", mp3: "MP3_AUDIO", aif: "AIFF", aiff: "AIFF", flac: "FLAC_FREE_LOSSLESS_AUDIO_CODEC",
  ogg: "XIPH_OGG_CONTAINER", aac: "MPEG_2AAC", m4a: "MPEG_2AAC", wma: "WINDOWS_MEDIA_AUDIO_WMA", mp2: "MP2_AUDIO", ape: "MONKEYS_AUDIO_APE" };
function auFormat(path) {
  var ext = String(path).split(".").pop().toLowerCase(), key = AU_FORMATS[ext];
  if (!key) throw new Error("Unknown audio extension ." + ext + ". Use one of: wav, mp3, aif, flac, ogg, m4a, wma, mp2, ape.");
  return new AudioFileFormat(AudioFileFormat["FORMAT_" + key]);
}
function auCheck(res, what) {
  if (!res || res === true) return;
  var bad = [];
  for (var k in res) if (res[k] === true && k !== "subDocument") bad.push(k);
  if (res.error || bad.length) throw new Error(what + " failed: " + bad.join(", "));
}
`;

export const auTools = [
  {
    name: "audition_status",
    readOnly: true,
    description: "Audition's version and its open files (number, name, path, duration in seconds, sample rate, format, unsaved changes, markers), and which file is active.",
    input: {},
    jsx: `
var list = auList(), out = [];
for (var i = 0; i < list.length; i++) out.push(auInfo(list[i], i + 1));
var act = null; try { act = auWave(app.activeDocument); } catch (e) {}
return { version: app.version, files: out, active: act ? act.displayName : null };`,
  },
  {
    name: "audition_open",
    description: "Open an audio (or video) file in Audition and make it active.",
    input: { path: z.string().describe("Absolute path.") },
    jsx: `
var p = new DocumentOpenParameter();
p.path = ARGS.path;
var d = auWave(app.openDocument(p));
if (!d) throw new Error("Audition could not open " + ARGS.path);
auWait(d, 120000);
try { d.activate(); } catch (e) {}
return auInfo(d);`,
  },
  {
    name: "audition_list_markers",
    readOnly: true,
    description: "List a file's markers: start and length in seconds, name, type, description.",
    input: { document: doc },
    jsx: `
var d = auDoc(ARGS.document), out = [], ms = d.markers;
for (var i = 0; i < ms.length; i++) out.push({ start: auSec(d, ms[i].start), length: auSec(d, ms[i].length), name: ms[i].name, type: ms[i].type, description: ms[i].description });
return { file: d.displayName, markers: out };`,
  },
  {
    name: "audition_add_markers",
    description: "Add markers to a file (times in seconds). A duration makes a range marker.",
    input: {
      document: doc,
      markers: z
        .array(
          z.object({
            time: z.number().min(0),
            duration: z.number().min(0).optional(),
            name: z.string().optional(),
            type: z.enum(["cue", "subclip", "track", "cart"]).optional().describe("Default cue."),
            description: z.string().optional(),
          })
        )
        .min(1),
    },
    jsx: `
var d = auDoc(ARGS.document), added = 0;
for (var i = 0; i < ARGS.markers.length; i++) {
  var m = ARGS.markers[i];
  var ok = d.addMarker(Math.round(m.time * d.sampleRate), Math.round((m.duration || 0) * d.sampleRate), m.name || ("Marker " + (i + 1)), m.type || "cue", m.description || "");
  if (!ok) throw new Error("Audition refused marker " + (i + 1) + " (" + added + " added before it).");
  added++;
}
return { file: d.displayName, added: added, markers: d.markers.length };`,
  },
  {
    name: "audition_apply_favorite",
    description:
      "Apply one of Audition's Favorites (saved effects, e.g. \"Normalize to -0.1 dB\", \"De-Noise\", \"Fade In\", \"Convert to Mono\"; see audition_list_favorites) to the whole file, or to the selection if the user made one. The change is not saved; Ctrl+Z in Audition undoes it.",
    input: { document: doc, favorite: z.string().describe("Exact Favorite name.") },
    jsx: `
var d = auDoc(ARGS.document);
try { d.activate(); } catch (e) {}
var ok = d.applyFavorite(ARGS.favorite);
if (!ok) throw new Error("Audition did not apply the Favorite \\"" + ARGS.favorite + "\\". Check the exact name with audition_list_favorites.");
auWait(d);
return { file: d.displayName, applied: ARGS.favorite, unsavedChanges: !!d.dirty };`,
  },
  {
    name: "audition_export",
    description:
      "Write a file's audio to a new file, in the format of the output extension (wav, mp3, aif, flac, ogg, m4a, wma, mp2, ape). The open file stays as it is, still pointing at its original. The output folder is created if missing.",
    input: { document: doc, path: z.string().describe("Output path with extension.") },
    jsx: `
var d = auDoc(ARGS.document);
var e = new WaveDocumentExportParameters();
e.fileFormat = auFormat(ARGS.path);
auCheck(d.exportDocument(ARGS.path, e), "Export");
auWait(d);
return { file: d.displayName, exported: ARGS.path };`,
  },
  {
    name: "audition_save",
    description:
      "Save a file in Audition: over its own file, or with path as Save As (format from the extension; the open file then points at the new file). Saving changes the user's files: only when the user asked.",
    input: { document: doc, path: z.string().optional().describe("Save As path. Omit to save in place.") },
    jsx: `
var d = auDoc(ARGS.document);
if (ARGS.path) {
  var s = new WaveDocumentSaveAsParameters();
  s.fileFormat = auFormat(ARGS.path);
  auCheck(d.saveAsDocument(ARGS.path, s), "Save As");
} else {
  auCheck(d.saveDocument(), "Save");
}
auWait(d);
return { file: d.displayName, path: d.path, unsavedChanges: !!d.dirty };`,
  },
  {
    name: "audition_close",
    description:
      "Close a file in Audition. Audition closes without asking, so a file with unsaved changes is refused unless discardChanges is true (confirm with the user first).",
    input: { document: doc, discardChanges: z.boolean().optional() },
    jsx: `
var d = auDoc(ARGS.document), name = d.displayName;
if (d.dirty && !ARGS.discardChanges) throw new Error(name + " has unsaved changes. Save it (audition_save) or close with discardChanges: true after the user agrees.");
if (!d.closeDocument()) throw new Error("Audition could not close " + name + " right now (busy?).");
return { closed: name, open: auList().length };`,
  },
  {
    name: "audition_transport",
    description: "Play, pause or stop playback in Audition, or move the playhead of a file (seconds).",
    input: { action: z.enum(["play", "pause", "stop", "move"]), document: doc, time: z.number().min(0).optional().describe("For move.") },
    jsx: `
var t = app.transport;
if (ARGS.action === "move") {
  if (ARGS.time === undefined) throw new Error("move needs time.");
  var d = auDoc(ARGS.document);
  d.playheadPosition = Math.round(ARGS.time * d.sampleRate);
  return { file: d.displayName, playhead: auSec(d, d.playheadPosition) };
}
t[ARGS.action]();
return { playing: !!t.isPlaying, paused: !!t.isPaused };`,
  },
];
