// Adobe Media Encoder tools.
//
// Main route: the CC Bridge extension inside Media Encoder runs Media Encoder's
// own scripting API (app.getFrontend(), app.getEncoderHost()). If Media Encoder
// is closed, the server opens it and waits for the extension to connect.
// Fallback for encoding: Premiere Pro's EncoderManager (the Premiere panel).
import { z } from "../lib/schema.mjs";

const files = z.array(z.string()).min(1);

export const ameTools = [
  {
    name: "media_encoder_encode",
    timeoutMs: 300000,
    description:
      "Encode media files with Adobe Media Encoder: adds each file to Media Encoder's queue with an export preset (.epr, see media_encoder_list_presets) and starts the queue. Any video, audio or image file. Output names are the source names (plus suffix) in outputFolder, or next to each source; Media Encoder adds the extension. Opens Media Encoder if it is closed. Returns once the jobs are queued; follow them with media_encoder_status and media_encoder_check_outputs.",
    input: {
      files: files.describe("Absolute paths of the media files to encode."),
      presetPath: z.string().describe("Absolute path of an .epr export preset."),
      outputFolder: z.string().optional().describe("Folder for the encoded files (created if missing). Default: next to each source."),
      suffix: z.string().optional().describe('Added to each output name, e.g. "_h264". Default: none (but never the same file as the source: then "_encoded").'),
      start: z.boolean().optional().describe("Start the queue now (default true)."),
    },
  },
  {
    name: "media_encoder_join",
    timeoutMs: 300000,
    description:
      "Join several media files end to end into one file with Adobe Media Encoder (in the order given), encoded with an .epr preset. Media Encoder adds the extension to output. Opens Media Encoder if it is closed.",
    input: {
      files: z.array(z.string()).min(2).describe("Absolute paths, in order."),
      presetPath: z.string().describe("Absolute path of an .epr export preset."),
      output: z.string().describe("Output file path (extension optional). Its folder is created if missing."),
      start: z.boolean().optional().describe("Start the queue now (default true)."),
    },
    jsx: `
var w = app.getFrontend().stitchFiles(ARGS.files.join(";"), "", ARGS.presetPath, ARGS.output);
if (!w) throw new Error("Media Encoder did not accept the files (check the paths and the preset).");
var started = false;
if (ARGS.start !== false) started = app.getEncoderHost().runBatch();
return { queued: ARGS.output, files: ARGS.files.length, started: started };`,
  },
  {
    name: "media_encoder_status",
    readOnly: true,
    description: "Media Encoder's queue state: whether it is encoding, paused or stopped. Opens Media Encoder if it is closed.",
    input: {},
    jsx: `
var h = app.getEncoderHost();
return { status: h.getBatchEncoderStatus(), encoding: h.isBatchRunning() };`,
  },
  {
    name: "media_encoder_queue",
    description:
      "Control Media Encoder's queue: start, pause, stop (stops the current encode), or clear (removes every item from the queue, finished or not; confirm with the user first unless they asked).",
    input: { action: z.enum(["start", "pause", "stop", "clear"]) },
    jsx: `
var h = app.getEncoderHost();
var a = ARGS.action, done;
if (a === "start") done = h.runBatch();
else if (a === "pause") done = h.pauseBatch();
else if (a === "stop") done = h.stopBatch();
else done = app.getExporter().removeAllBatchItems();
return { action: a, done: done !== false, status: h.getBatchEncoderStatus() };`,
  },
  {
    name: "media_encoder_media_info",
    readOnly: true,
    description:
      "Read media files with Media Encoder: duration (seconds), frame size, frame rate, field type, audio channels and sample rate, and Media Encoder's full description (codec, colour space). Opens Media Encoder if it is closed.",
    input: { files: files.describe("Absolute paths.") },
    jsx: `
var h = app.getEncoderHost();
var n = function (v) { var x = parseFloat(v); return isNaN(x) ? null : x; };
var out = [];
for (var i = 0; i < ARGS.files.length; i++) {
  var f = ARGS.files[i];
  if (!new File(f).exists) { out.push({ file: f, error: "not found" }); continue; }
  var s = h.getSourceInfo(f);
  if (!s) { out.push({ file: f, error: "Media Encoder cannot read this file" }); continue; }
  out.push({
    file: f,
    duration: n(s.duration),
    audioDuration: n(s.audioDuration),
    width: n(s.width),
    height: n(s.height),
    frameRate: n(s.frameRate),
    fieldType: s.fieldType,
    audioChannels: n(s.numChannels),
    sampleRate: n(s.sampleRate),
    description: String(s.description || "").replace(/\\r/g, "")
  });
}
return out;`,
  },
];

/** Queue files in Media Encoder: addFileToBatch(file, format, preset, output). */
export const ENCODE_JSX = `
var fe = app.getFrontend();
var queued = [];
for (var i = 0; i < ARGS.files.length; i++) {
  var f = ARGS.files[i];
  var w = fe.addFileToBatch(f.path, "", ARGS.presetPath, f.output);
  if (!w) throw new Error("Media Encoder did not accept " + f.path + (queued.length ? " (" + queued.length + " file(s) were queued before it)" : ""));
  queued.push({ source: f.path, output: f.output });
}
var started = false;
if (ARGS.start !== false) started = app.getEncoderHost().runBatch();
return { queued: queued, started: started };`;
