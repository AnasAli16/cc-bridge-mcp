// Photoshop tools, run by the CC Bridge panel inside Photoshop (UXP API).
import { z } from "../lib/schema.mjs";

const document = z.string().optional().describe("Document name. Omit for the active document.");

export const psTools = [
  {
    name: "photoshop_status",
    method: "status",
    readOnly: true,
    description: "Check Photoshop is connected and list its open documents (size, resolution, mode, layer count). Call this first.",
    input: {},
  },
  {
    name: "photoshop_open",
    method: "open",
    description: "Open an image or PSD in Photoshop.",
    input: { path: z.string().describe("Absolute file path.") },
  },
  {
    name: "photoshop_list_layers",
    method: "listLayers",
    readOnly: true,
    description: "List every layer with its group path, kind, visibility, opacity, bounds, and text/font/size for text layers.",
    input: { document },
  },
  {
    name: "photoshop_set_text",
    method: "setText",
    description: "Change the text of text layers (by name or group path); optionally font (PostScript name) and size.",
    input: {
      document,
      edits: z
        .array(z.object({ layer: z.string(), text: z.string(), font: z.string().optional(), size: z.number().optional() }))
        .min(1),
    },
  },
  {
    name: "photoshop_set_layer",
    method: "setLayer",
    description: "Show/hide, set opacity (0-100), rename, or move (pixels) a layer.",
    input: {
      document,
      layer: z.string(),
      visible: z.boolean().optional(),
      opacity: z.number().min(0).max(100).optional(),
      name: z.string().optional(),
      moveBy: z.object({ x: z.number(), y: z.number() }).optional(),
    },
  },
  {
    name: "photoshop_replace_smart_object",
    method: "replaceSmartObject",
    description: "Replace the contents of a smart object layer with an image file (thumbnails, templates).",
    input: { document, layer: z.string(), file: z.string().describe("Absolute path of the new image.") },
  },
  {
    name: "photoshop_place_image",
    method: "placeImage",
    description: "Place an image file into the document as a new smart object layer.",
    input: { document, file: z.string(), name: z.string().optional() },
  },
  {
    name: "photoshop_resize",
    method: "resize",
    description: "Resize the image in pixels (give width or height to keep the aspect ratio).",
    input: { document, width: z.number().int().optional(), height: z.number().int().optional(), resolution: z.number().optional() },
  },
  {
    name: "photoshop_export",
    method: "exportImage",
    timeoutMs: 300000,
    description: "Save a copy of the document as PNG, JPG (quality 1-12) or PSD to a path.",
    input: {
      document,
      path: z.string(),
      format: z.enum(["png", "jpg", "psd"]).optional(),
      quality: z.number().int().min(1).max(12).optional(),
    },
  },
  {
    name: "photoshop_save",
    method: "save",
    description: "Save the document in place.",
    input: { document },
  },
  {
    name: "photoshop_close",
    method: "close",
    description: "Close a document, saving or discarding changes.",
    input: { document, save: z.boolean().optional() },
  },
  {
    name: "photoshop_list_actions",
    method: "listActions",
    readOnly: true,
    description: "List the action sets and actions in the Actions panel.",
    input: {},
  },
  {
    name: "photoshop_play_action",
    method: "playAction",
    timeoutMs: 600000,
    description: "Play a recorded action from the Actions panel.",
    input: { set: z.string(), action: z.string() },
  },
  {
    name: "photoshop_run_script",
    method: "runScript",
    script: true,
    timeoutMs: 600000,
    description:
      "Run your own JavaScript in Photoshop with the UXP photoshop API, for anything the other tools do not cover. The code is the body of an async function with ps, app, core, action, constants, helpers and require in scope; `return` a JSON-friendly value. Wrap document changes in helpers.modal('label', async () => { ... }) (core.executeAsModal). batchPlay is action.batchPlay.",
    input: { code: z.string() },
  },
];
