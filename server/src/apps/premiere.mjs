// Premiere Pro tools. Each tool is forwarded to the CC Bridge UXP panel
// running inside Premiere, which runs it with the premierepro UXP API.
import { z } from "../lib/schema.mjs";

const seqName = z
  .string()
  .optional()
  .describe("Sequence name. Omit to use the active sequence.");

export const premiereTools = [
  {
    name: "premiere_status",
    method: "status",
    readOnly: true,
    description:
      "Check that Premiere Pro is connected and show the open project (name, path), its sequences and the active sequence. Call this first.",
    input: {},
  },
  {
    name: "premiere_list_project_items",
    method: "listProjectItems",
    readOnly: true,
    description:
      "List the Project panel: bins, clips and sequences with their bin path, type and (for media) file path. Use bin to list one bin only.",
    input: {
      bin: z.string().optional().describe('Bin path such as "Rushes/Day 1". Omit for the whole project.'),
      depth: z.number().int().min(1).max(20).optional().describe("How many bin levels to go down (default 5)."),
      search: z.string().optional().describe("Only items whose name contains this text (case ignored)."),
    },
  },
  {
    name: "premiere_import_files",
    method: "importFiles",
    timeoutMs: 300000,
    description:
      "Import media files (or every media file in a folder) into the project, optionally into a bin (created if missing).",
    input: {
      paths: z.array(z.string()).min(1).describe("Absolute paths of files or folders on this computer."),
      bin: z.string().optional().describe('Target bin path, e.g. "Rushes/Day 1". Created if it does not exist.'),
      asNumberedStills: z.boolean().optional().describe("Import an image sequence as one clip."),
    },
  },
  {
    name: "premiere_create_bin",
    method: "createBin",
    description: 'Create a bin (and any missing parent bins), e.g. "Rushes/Day 1".',
    input: { path: z.string().describe("Bin path, folders separated by /.") },
  },
  {
    name: "premiere_move_items",
    method: "moveItems",
    description: "Move project items (by name or item path) into a bin (created if missing).",
    input: {
      items: z.array(z.string()).min(1).describe('Item names or paths like "Rushes/clip01.mp4".'),
      bin: z.string().describe("Destination bin path."),
    },
  },
  {
    name: "premiere_rename_item",
    method: "renameItem",
    description: "Rename a project item (clip, bin or sequence).",
    input: { item: z.string().describe("Item name or path."), newName: z.string() },
  },
  {
    name: "premiere_list_sequences",
    method: "listSequences",
    readOnly: true,
    description: "List the project's sequences with duration, frame size and which one is active.",
    input: {},
  },
  {
    name: "premiere_create_sequence",
    method: "createSequence",
    description:
      "Create a sequence. With clips, the sequence takes its settings from the first clip and the clips are placed in order (like New Sequence From Clip). Without clips, uses the preset file or Premiere's default.",
    input: {
      name: z.string(),
      clips: z.array(z.string()).optional().describe("Project items (names or paths) to build the sequence from, in order."),
      presetPath: z.string().optional().describe("Absolute path of a .sqpreset file (only when no clips are given)."),
      bin: z.string().optional().describe("Bin to put the sequence in."),
    },
  },
  {
    name: "premiere_open_sequence",
    method: "openSequence",
    description: "Open a sequence in the timeline and make it the active sequence.",
    input: { sequence: z.string().describe("Sequence name.") },
  },
  {
    name: "premiere_get_timeline",
    method: "getTimeline",
    readOnly: true,
    description:
      "Read a sequence's timeline: each video and audio track with its clips (name, start, end, in/out in source, source file), plus in/out points and playhead. Times are in seconds.",
    input: { sequence: seqName },
  },
  {
    name: "premiere_add_to_timeline",
    method: "addToTimeline",
    description:
      "Put project items on a sequence's timeline, one after another, starting at a time (seconds) or at the end of the sequence. Insert shifts later clips; overwrite replaces what is there.",
    input: {
      items: z.array(z.string()).min(1).describe("Project items (names or paths), placed in this order."),
      sequence: seqName,
      at: z
        .union([z.number().min(0), z.literal("end"), z.literal("playhead")])
        .optional()
        .describe('Start time in seconds, "end" (default) or "playhead".'),
      videoTrack: z.number().int().min(1).optional().describe("Video track number, V1 = 1 (default 1)."),
      audioTrack: z.number().int().min(1).optional().describe("Audio track number, A1 = 1 (default 1)."),
      mode: z.enum(["insert", "overwrite"]).optional().describe("Default overwrite."),
    },
  },
  {
    name: "premiere_remove_clips",
    method: "removeClips",
    description:
      "Remove clips from the timeline, chosen by track and clip index (as listed by premiere_get_timeline) or by name. Ripple closes the gap.",
    input: {
      sequence: seqName,
      clips: z
        .array(
          z.object({
            kind: z.enum(["video", "audio"]),
            track: z.number().int().min(1).describe("Track number, V1/A1 = 1."),
            index: z.number().int().min(0).describe("Clip index on that track, from premiere_get_timeline."),
          })
        )
        .optional(),
      name: z.string().optional().describe("Remove every clip with this name instead."),
      ripple: z.boolean().optional().describe("Close the gaps (default false)."),
    },
  },
  {
    name: "premiere_trim_clip",
    method: "trimClip",
    description:
      "Change a timeline clip: move it, or set its start/end on the timeline, or its in/out in the source. Times in seconds.",
    input: {
      sequence: seqName,
      kind: z.enum(["video", "audio"]),
      track: z.number().int().min(1),
      index: z.number().int().min(0),
      moveTo: z.number().min(0).optional().describe("New start time on the timeline (keeps duration)."),
      start: z.number().min(0).optional(),
      end: z.number().min(0).optional(),
      inPoint: z.number().min(0).optional().describe("Source in point."),
      outPoint: z.number().min(0).optional().describe("Source out point."),
      disabled: z.boolean().optional(),
    },
  },
  {
    name: "premiere_set_in_out",
    method: "setInOut",
    description: "Set the sequence in and/or out point (seconds), e.g. before exporting a range.",
    input: { sequence: seqName, inPoint: z.number().min(0).optional(), outPoint: z.number().min(0).optional() },
  },
  {
    name: "premiere_set_playhead",
    method: "setPlayhead",
    description: "Move the playhead of a sequence to a time in seconds.",
    input: { sequence: seqName, time: z.number().min(0) },
  },
  {
    name: "premiere_add_markers",
    method: "addMarkers",
    description: "Add markers to a sequence (or to a clip in the project). Times in seconds.",
    input: {
      sequence: seqName,
      clip: z.string().optional().describe("Add to this project clip instead of a sequence."),
      markers: z
        .array(
          z.object({
            time: z.number().min(0),
            name: z.string().optional(),
            comment: z.string().optional(),
            duration: z.number().min(0).optional(),
            color: z.number().int().min(0).max(7).optional().describe("Marker colour index 0-7."),
          })
        )
        .min(1),
    },
  },
  {
    name: "premiere_list_markers",
    method: "listMarkers",
    readOnly: true,
    description: "List the markers of a sequence or of a project clip.",
    input: { sequence: seqName, clip: z.string().optional() },
  },
  {
    name: "premiere_export_sequence",
    method: "exportSequence",
    timeoutMs: 3600000,
    description:
      "Export a sequence with an export preset (.epr). mode 'now' renders in Premiere and waits; 'media_encoder' queues it in Adobe Media Encoder. Uses the in/out range unless full is true.",
    input: {
      sequence: seqName,
      outputPath: z.string().describe("Absolute output file path. The extension is fixed to match the preset."),
      presetPath: z.string().describe("Absolute path of an .epr export preset (see premiere_list_export_presets)."),
      mode: z.enum(["now", "media_encoder"]).optional().describe("Default media_encoder."),
      full: z.boolean().optional().describe("Export the whole sequence even if in/out are set (default true)."),
    },
  },
  {
    name: "premiere_project",
    method: "projectAction",
    timeoutMs: 180000,
    description: "Save, save as, open or create a Premiere project.",
    input: {
      action: z.enum(["save", "save_as", "open", "create"]),
      path: z.string().optional().describe("Absolute .prproj path for save_as, open and create."),
    },
  },
  {
    name: "premiere_run_script",
    method: "runScript",
    script: true,
    timeoutMs: 600000,
    description:
      "Escape hatch: run JavaScript inside Premiere with the UXP premierepro API, for anything the other tools do not cover. The code is the body of an async function with `ppro` (require('premierepro')), `project` (active project or null) and `helpers` in scope; `return` a JSON-serialisable value. Edits must go through project.lockedAccess(() => project.executeTransaction(ca => ca.addAction(...), 'label')).",
    input: { code: z.string().describe("Body of an async function.") },
  },
];
