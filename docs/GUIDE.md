# CC Bridge MCP: guide for Claude

CC Bridge connects you to the Adobe apps open on the user's computer: **Premiere Pro, After Effects,
Photoshop and Illustrator**. Read this guide once before the first task, and again when you are unsure
how a tool behaves.

## How it works
| App | Tools | How the app is reached | What the user needs |
|---|---|---|---|
| Premiere Pro | `premiere_*` | CC Bridge panel (UXP) inside Premiere | Premiere open, panel opened once from **Window › UXP Plugins › CC Bridge** |
| After Effects | `ae_*` | ExtendScript sent to the running app (`AfterFX.exe -r` on Windows, AppleScript on macOS) | AE open; no panel |
| Photoshop | `photoshop_*` | CC Bridge panel (UXP) | Photoshop open, panel opened once from **Plugins › CC Bridge** |
| Illustrator | `illustrator_*` | ExtendScript through COM (Windows) or AppleScript (macOS) | Illustrator open; no panel |

- Premiere and Photoshop panels reconnect by themselves. Once opened, a panel stays in the workspace and starts with the app.
- `cc_bridge_status` shows which apps are connected right now.
- No app runs headless. The app has to be open, but it can be minimised.
- Adobe Media Encoder is reached through Premiere (`premiere_export_sequence`, mode `media_encoder`) and
  After Effects (`ae_render`, mode `media_encoder`).
- Audition is not supported yet.

## Working rules
1. **Look before you change.** Start with the app's `*_status` tool. Then read the structure:
   `premiere_get_timeline`, `ae_get_comp`, `photoshop_list_layers` or `illustrator_list_text`.
2. **Ask when the request is ambiguous.** Editors use shorthand. In a news rundown, "CLIP 8" is a
   soundbite file, "OOV" is anchor voice-over footage, and the number is the story or file number. If you
   cannot match the user's words to one item, show the candidates and ask. Do not guess on a destructive edit.
3. **Times are in seconds.** Track and layer numbers start at 1. Item references accept a name or a
   folder/bin path. When a name is ambiguous, the tool lists the matching paths.
4. **Every edit is one undo step** (Ctrl/Cmd+Z in the app).
5. **Do not save the user's project unless they ask.** Export does not need a saved project. Saving,
   `save_as`, `open` and `close` change the user's files: confirm first unless the user asked for it.
6. **Video and its linked audio are separate clips** in `premiere_remove_clips`. To remove both, list
   both, from `premiere_get_timeline`. Use `ripple: true` to close the gap.
7. **Export paths.** The output folder is created if it does not exist. In Premiere, find a preset with
   `premiere_list_export_presets` first (search "H.264", "ProRes", "Match Source"). After an export, check
   the file exists and its duration matches what you expected.
8. **Script tools** (`premiere_run_script`, `photoshop_run_script`, `ae_run_jsx`, `illustrator_run_jsx`)
   cover anything the other tools do not. Prefer the dedicated tools; keep scripts small and read-only
   until you have checked the structure. These tools do not exist when the user has turned scripts off.

## App notes

### Premiere Pro (`premiere_*`)
- `premiere_status`: project and sequences. `premiere_list_project_items`: bins and clips with file paths.
- `premiere_get_timeline`: every track with its clips (index, name, start, end, in/out, file). Clip
  `index` is per track and is what `premiere_remove_clips` and `premiere_trim_clip` take.
- `premiere_add_to_timeline`: places items one after another (`at`: seconds, `"end"` or `"playhead"`;
  `mode`: `overwrite` or `insert`).
- `premiere_trim_clip`: `moveTo` shifts a clip; `start`/`end` trim it on the timeline;
  `inPoint`/`outPoint` trim the source.
- Markers: `premiere_add_markers` and `premiere_list_markers`, on a sequence or on a project clip.
- `premiere_export_sequence`: `mode: "now"` renders and waits. `"media_encoder"` queues the job, and
  Media Encoder starts it itself. `full: true` (the default) ignores in/out.
- `premiere_run_script`: JavaScript with the UXP `premierepro` API. Edits must go through
  `project.lockedAccess(() => project.executeTransaction(ca => ca.addAction(...), "label"))`.
  `helpers` gives you `tick(seconds)`, `sec(tickTime)`, `transact(project, label, () => [actions])`,
  `trackItems(seq, "video"|"audio", trackNo)`, `resolveItem`, `getSequence`, `walk`, `ensureBin` and
  `describeTrackItem`.

### After Effects (`ae_*`)
- `ae_status` lists the comps. `ae_get_comp` lists the layers (index, name, type, times, text).
- `ae_set_text` keeps the text style. `ae_set_property` takes a property path such as
  `"Transform/Position"` or `"Transform/Scale"`, a value (a number, or an array like `[960,540]`), and an
  optional `time` to set a keyframe.
- `ae_render`: `media_encoder` (the default) or `now`. For `now`, `template` is an output module
  template name.
- `ae_run_jsx`: ExtendScript (ES3: no `let`, `const`, arrow functions or JSON). Return plain
  objects; they are serialised for you. Helpers: `findComp`, `findItem`, `findLayer`, `findProp`,
  `ensureFolder` and `layerType`. The script runs inside one undo group.

### Photoshop (`photoshop_*`)
- Layers are found by name or by group path (`"Group/Title"`).
- `photoshop_set_text`, `photoshop_replace_smart_object` and `photoshop_place_image` cover templates
  and thumbnails. `photoshop_export` writes PNG, JPG or PSD.
- `photoshop_run_script`: UXP `photoshop` API. Wrap changes in `helpers.modal("label", async () => {...})`;
  use `action.batchPlay([...], {})` for anything the DOM does not cover.

### Illustrator (`illustrator_*`)
- Text frames are found by index (from `illustrator_list_text`), by name, or by their current text.
- `illustrator_export`: PNG, JPG, SVG or PDF, per artboard, with a `scale` percentage.
- `illustrator_run_jsx`: ExtendScript. Helpers: `getDoc`, `docInfo` and `findText`.

## When something fails
- **"… is not connected"**: the app is closed, or its panel was never opened. Tell the user the exact
  menu path from the table above.
- **"Key mismatch"** in a panel: the user should restart Claude. The panel then reconnects.
- **After Effects / Illustrator "is not open"**: ask the user to open the app. A dialog open in the
  app blocks scripts until it is closed.
- **After Effects returned nothing**: a dialog is open, AE is busy rendering, or AE blocks scripts
  from writing files. The fix is Edit › Preferences › Scripting & Expressions › "Allow Scripts to
  Write Files and Access Network" (After Effects › Settings on Mac). Tell the user; do not change it yourself.
- A tool's error message names the problem (no such layer, ambiguous name, and so on). Fix the
  argument and retry once; do not loop.

Answer the user in their language. Keep file paths and names exactly as they appear in the app.
