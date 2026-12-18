// CC Bridge for Premiere Pro (UXP).
// Runs the CC Bridge server calls with the premierepro API.
const ppro = require("premierepro");
const uxp = require("uxp");
const { startBridge } = require("./bridge-client.js");

const PLUGIN_VERSION = "1.0.0";
const TICKS_PER_SECOND = 254016000000;

// ---------- helpers ----------
// Premiere uses a large negative value for "not set" (e.g. no in/out point).
const sec = (t) => (t && t.seconds >= 0 ? Math.round(t.seconds * 1000) / 1000 : null);
const tick = (s) => ppro.TickTime.createWithSeconds(Number(s));

async function getProject(required = true) {
  const p = await ppro.Project.getActiveProject();
  if (!p && required) throw new Error("No project is open in Premiere Pro.");
  return p;
}

// Run edits as one undoable step.
function transact(project, label, build) {
  let ok = false;
  let err = null;
  project.lockedAccess(() => {
    ok = project.executeTransaction((compound) => {
      try {
        const actions = build() || [];
        for (const a of actions) if (a) compound.addAction(a);
      } catch (e) {
        err = e;
      }
    }, label);
  });
  if (err) throw err;
  if (!ok) throw new Error(`Premiere refused the edit "${label}".`);
}

function typeName(t) {
  const P = ppro.ProjectItem;
  if (t === P.TYPE_BIN) return "bin";
  if (t === P.TYPE_ROOT) return "root";
  if (t === P.TYPE_CLIP) return "clip";
  if (t === P.TYPE_FILE) return "file";
  if (t === P.TYPE_COMPOUND) return "compound";
  if (t === P.TYPE_STYLE) return "style";
  return String(t);
}
const isBin = (item) => item.type === ppro.ProjectItem.TYPE_BIN || item.type === ppro.ProjectItem.TYPE_ROOT;

// Walk the project; returns [{item, path, depth}]
async function walk(folder, prefix = "", depth = 1, maxDepth = 50, out = []) {
  const items = await folder.getItems();
  for (const item of items) {
    const p = prefix ? `${prefix}/${item.name}` : item.name;
    out.push({ item, path: p, depth });
    if (isBin(item) && depth < maxDepth) {
      await walk(ppro.FolderItem.cast(item), p, depth + 1, maxDepth, out);
    }
  }
  return out;
}

async function resolveItem(project, ref, { bins = false } = {}) {
  const all = await walk(await project.getRootItem());
  const pool = all.filter((e) => (bins ? isBin(e.item) : true));
  const norm = String(ref).replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  let hit = pool.filter((e) => e.path === norm);
  if (!hit.length) hit = pool.filter((e) => e.item.name === norm);
  if (!hit.length) hit = pool.filter((e) => e.item.name.toLowerCase() === norm.toLowerCase());
  if (!hit.length) throw new Error(`No project item named "${ref}".`);
  if (hit.length > 1) {
    throw new Error(`"${ref}" matches several items; use the full path: ${hit.map((h) => h.path).join(", ")}`);
  }
  return hit[0];
}

async function ensureBin(project, binPath) {
  const parts = String(binPath).replace(/\\/g, "/").split("/").map((s) => s.trim()).filter(Boolean);
  let folder = await project.getRootItem();
  for (const part of parts) {
    let items = await folder.getItems();
    let found = items.find((i) => isBin(i) && i.name === part);
    if (!found) {
      const parent = folder;
      transact(project, `Create bin ${part}`, () => [parent.createBinAction(part, false)]);
      items = await folder.getItems();
      found = items.find((i) => isBin(i) && i.name === part);
      if (!found) throw new Error(`Could not create bin "${part}".`);
    }
    folder = ppro.FolderItem.cast(found);
  }
  return folder;
}

async function getSequence(project, name) {
  if (!name) {
    const s = await project.getActiveSequence();
    if (!s) throw new Error("There is no active sequence. Open one or pass its name.");
    return s;
  }
  const seqs = await project.getSequences();
  const s = seqs.find((q) => q.name === name) || seqs.find((q) => q.name.toLowerCase() === String(name).toLowerCase());
  if (!s) throw new Error(`No sequence named "${name}". Sequences: ${seqs.map((q) => q.name).join(", ") || "(none)"}`);
  return s;
}

async function clipFile(projectItem) {
  try {
    const c = ppro.ClipProjectItem.cast(projectItem);
    return c ? await c.getMediaFilePath() : null;
  } catch {
    return null;
  }
}

async function trackItems(seq, kind, trackNo) {
  const track = kind === "audio" ? await seq.getAudioTrack(trackNo - 1) : await seq.getVideoTrack(trackNo - 1);
  if (!track) throw new Error(`Track ${kind === "audio" ? "A" : "V"}${trackNo} does not exist.`);
  return await track.getTrackItems(ppro.Constants.TrackItemType.CLIP, false);
}

async function describeTrackItem(ti, index) {
  const pi = await ti.getProjectItem();
  return {
    index,
    name: await ti.getName(),
    start: sec(await ti.getStartTime()),
    end: sec(await ti.getEndTime()),
    inPoint: sec(await ti.getInPoint()),
    outPoint: sec(await ti.getOutPoint()),
    disabled: await ti.isDisabled(),
    file: pi ? await clipFile(pi) : null,
  };
}

async function sequenceInfo(seq, active) {
  let frame = null;
  try {
    const r = await seq.getFrameSize();
    frame = { width: r.width, height: r.height };
  } catch {}
  return {
    name: seq.name,
    duration: sec(await seq.getEndTime()),
    frameSize: frame,
    videoTracks: await seq.getVideoTrackCount(),
    audioTracks: await seq.getAudioTrackCount(),
    active: !!active && active.guid.toString() === seq.guid.toString(),
  };
}

// ---------- handlers ----------
const handlers = {
  async status() {
    const project = await getProject(false);
    if (!project) return { connected: true, project: null, note: "No project is open." };
    const active = await project.getActiveSequence();
    const seqs = await project.getSequences();
    return {
      connected: true,
      premiereVersion: uxp.host && uxp.host.version,
      project: { name: project.name, path: project.path },
      activeSequence: active ? active.name : null,
      sequences: seqs.map((s) => s.name),
    };
  },

  async listProjectItems({ bin, depth = 5, search }) {
    const project = await getProject();
    let folder = await project.getRootItem();
    let prefix = "";
    if (bin) {
      const b = await resolveItem(project, bin, { bins: true });
      folder = ppro.FolderItem.cast(b.item);
      prefix = b.path;
    }
    const all = await walk(folder, prefix, 1, depth);
    const needle = search && search.toLowerCase();
    const out = [];
    for (const e of all) {
      if (needle && !e.item.name.toLowerCase().includes(needle)) continue;
      const row = { path: e.path, type: typeName(e.item.type) };
      if (!isBin(e.item)) {
        try {
          const c = ppro.ClipProjectItem.cast(e.item);
          if (c) {
            if (await c.isSequence()) row.type = "sequence";
            else {
              row.file = await c.getMediaFilePath();
              if (await c.isOffline()) row.offline = true;
            }
          }
        } catch {}
      }
      out.push(row);
      if (out.length >= 1000) {
        out.push({ note: "Stopped at 1000 items; narrow with bin or search." });
        break;
      }
    }
    return { project: project.name, count: out.length, items: out };
  },

  async importFiles({ paths, bin, asNumberedStills = false }) {
    const project = await getProject();
    const fs = require("fs");
    const files = [];
    const MEDIA = /\.(mp4|mov|mxf|avi|mkv|m4v|mts|m2ts|r3d|braw|ari|mpg|mpeg|wmv|webm|wav|mp3|aif|aiff|m4a|aac|flac|ogg|png|jpg|jpeg|tif|tiff|psd|ai|gif|bmp|heic|exr|dpx|mogrt|srt|vtt)$/i; // folders: media only; project files only when named
    const visit = (p) => {
      let st;
      try {
        st = fs.lstatSync(p);
      } catch {
        throw new Error(`Not found: ${p}`);
      }
      if (st.isDirectory()) {
        for (const name of fs.readdirSync(p)) {
          const child = `${p.replace(/[\\/]+$/, "")}\\${name}`;
          let cs;
          try { cs = fs.lstatSync(child); } catch { continue; }
          if (cs.isDirectory()) visit(child);
          else if (MEDIA.test(name)) files.push(child);
        }
      } else files.push(p);
    };
    for (const p of paths) visit(p);
    if (!files.length) throw new Error("No media files found in the given paths.");
    const target = bin ? await ensureBin(project, bin) : await project.getRootItem();
    const ok = await project.importFiles(files, true, ppro.ProjectItem.cast(target), asNumberedStills);
    if (!ok) throw new Error("Premiere could not import the files.");
    return { imported: files.length, bin: bin || "(root)", files };
  },

  async createBin({ path }) {
    const project = await getProject();
    await ensureBin(project, path);
    return { created: path };
  },

  async moveItems({ items, bin }) {
    const project = await getProject();
    const dest = await ensureBin(project, bin);
    const resolved = [];
    for (const r of items) resolved.push(await resolveItem(project, r));
    transact(project, `Move to ${bin}`, () =>
      resolved.map((e) => e.item.getParentBin().createMoveItemAction(e.item, dest))
    );
    return { moved: resolved.map((e) => e.path), to: bin };
  },

  async renameItem({ item, newName }) {
    const project = await getProject();
    const e = await resolveItem(project, item);
    transact(project, `Rename ${e.item.name}`, () => [
      isBin(e.item) ? ppro.FolderItem.cast(e.item).createRenameBinAction(newName) : e.item.createSetNameAction(newName),
    ]);
    return { renamed: e.path, to: newName };
  },

  async listSequences() {
    const project = await getProject();
    const active = await project.getActiveSequence();
    const out = [];
    for (const s of await project.getSequences()) out.push(await sequenceInfo(s, active));
    return out;
  },

  async createSequence({ name, clips, presetPath, bin }) {
    const project = await getProject();
    let seq;
    const target = bin ? ppro.ProjectItem.cast(await ensureBin(project, bin)) : undefined;
    if (clips && clips.length) {
      const items = [];
      for (const c of clips) items.push(ppro.ClipProjectItem.cast((await resolveItem(project, c)).item));
      seq = await project.createSequenceFromMedia(name, items, target);
    } else if (presetPath) {
      seq = await project.createSequenceWithPresetPath(name, presetPath);
    } else {
      seq = await project.createSequence(name);
    }
    if (!seq) throw new Error("Premiere did not create the sequence.");
    if (target && !(clips && clips.length)) {
      try {
        const pi = await seq.getProjectItem();
        const root = await project.getRootItem();
        transact(project, "Move sequence", () => [root.createMoveItemAction(pi, ppro.FolderItem.cast(target))]);
      } catch {}
    }
    await project.openSequence(seq);
    return await sequenceInfo(seq, seq);
  },

  async openSequence({ sequence }) {
    const project = await getProject();
    const seq = await getSequence(project, sequence);
    await project.openSequence(seq);
    await project.setActiveSequence(seq);
    return { active: seq.name };
  },

  async getTimeline({ sequence }) {
    const project = await getProject();
    const seq = await getSequence(project, sequence);
    const v = await seq.getVideoTrackCount();
    const a = await seq.getAudioTrackCount();
    const video = [];
    const audio = [];
    for (let i = 1; i <= v; i++) {
      const items = await trackItems(seq, "video", i);
      const clips = [];
      for (let k = 0; k < items.length; k++) clips.push(await describeTrackItem(items[k], k));
      video.push({ track: `V${i}`, clips });
    }
    for (let i = 1; i <= a; i++) {
      const items = await trackItems(seq, "audio", i);
      const clips = [];
      for (let k = 0; k < items.length; k++) clips.push(await describeTrackItem(items[k], k));
      audio.push({ track: `A${i}`, clips });
    }
    return {
      sequence: seq.name,
      duration: sec(await seq.getEndTime()),
      inPoint: sec(await seq.getInPoint()),
      outPoint: sec(await seq.getOutPoint()),
      playhead: sec(await seq.getPlayerPosition()),
      video,
      audio,
    };
  },

  async addToTimeline({ items, sequence, at = "end", videoTrack = 1, audioTrack = 1, mode = "overwrite" }) {
    const project = await getProject();
    const seq = await getSequence(project, sequence);
    const editor = ppro.SequenceEditor.getEditor(seq);
    let t;
    if (at === "end") t = sec(await seq.getEndTime()) || 0;
    else if (at === "playhead") t = sec(await seq.getPlayerPosition()) || 0;
    else t = Number(at);
    const placed = [];
    for (const ref of items) {
      const e = await resolveItem(project, ref);
      const when = tick(t);
      transact(project, `Add ${e.item.name}`, () => [
        mode === "insert"
          ? editor.createInsertProjectItemAction(e.item, when, videoTrack - 1, audioTrack - 1, false)
          : editor.createOverwriteItemAction(e.item, when, videoTrack - 1, audioTrack - 1),
      ]);
      // Find where the new clip ends to place the next one after it.
      let end = null;
      for (const [kind, no] of [["video", videoTrack], ["audio", audioTrack]]) {
        try {
          for (const ti of await trackItems(seq, kind, no)) {
            const s = sec(await ti.getStartTime());
            if (Math.abs(s - t) < 0.02) end = Math.max(end || 0, sec(await ti.getEndTime()));
          }
        } catch {}
      }
      placed.push({ item: e.path, start: t, end });
      t = end != null && end > t ? end : sec(await seq.getEndTime());
    }
    return { sequence: seq.name, mode, placed };
  },

  async removeClips({ sequence, clips, name, ripple = false }) {
    const project = await getProject();
    const seq = await getSequence(project, sequence);
    const targets = [];
    if (name) {
      for (const kind of ["video", "audio"]) {
        const n = kind === "video" ? await seq.getVideoTrackCount() : await seq.getAudioTrackCount();
        for (let i = 1; i <= n; i++) {
          for (const ti of await trackItems(seq, kind, i)) if ((await ti.getName()) === name) targets.push(ti);
        }
      }
    }
    for (const c of clips || []) {
      const list = await trackItems(seq, c.kind, c.track);
      if (!list[c.index]) throw new Error(`No clip ${c.index} on ${c.kind === "audio" ? "A" : "V"}${c.track}.`);
      targets.push(list[c.index]);
    }
    if (!targets.length) throw new Error("No clips matched.");
    const editor = ppro.SequenceEditor.getEditor(seq);
    // The selection is only valid inside its callback, so build the action there.
    transact(project, "Remove clips", () => {
      let action = null;
      ppro.TrackItemSelection.createEmptySelection((sel) => {
        for (const ti of targets) sel.addItem(ti, true);
        action = editor.createRemoveItemsAction(sel, ripple, ppro.Constants.MediaType.ANY, false);
      });
      if (!action) throw new Error("Could not build a clip selection.");
      return [action];
    });
    return { removed: targets.length, ripple };
  },

  async trimClip({ sequence, kind, track, index, moveTo, start, end, inPoint, outPoint, disabled }) {
    const project = await getProject();
    const seq = await getSequence(project, sequence);
    const list = await trackItems(seq, kind, track);
    const ti = list[index];
    if (!ti) throw new Error(`No clip ${index} on ${kind === "audio" ? "A" : "V"}${track}.`);
    const curStart = sec(await ti.getStartTime());
    transact(project, "Edit clip", () => {
      const acts = [];
      if (moveTo != null) acts.push(ti.createMoveAction(tick(moveTo - curStart)));
      if (start != null) acts.push(ti.createSetStartAction(tick(start)));
      if (end != null) acts.push(ti.createSetEndAction(tick(end)));
      if (inPoint != null) acts.push(ti.createSetInPointAction(tick(inPoint)));
      if (outPoint != null) acts.push(ti.createSetOutPointAction(tick(outPoint)));
      if (disabled != null) acts.push(ti.createSetDisabledAction(disabled));
      if (!acts.length) throw new Error("Nothing to change.");
      return acts;
    });
    return await describeTrackItem(ti, index);
  },

  async setInOut({ sequence, inPoint, outPoint }) {
    const project = await getProject();
    const seq = await getSequence(project, sequence);
    transact(project, "Set in/out", () => {
      const acts = [];
      if (inPoint != null) acts.push(seq.createSetInPointAction(tick(inPoint)));
      if (outPoint != null) acts.push(seq.createSetOutPointAction(tick(outPoint)));
      return acts;
    });
    return { sequence: seq.name, inPoint: sec(await seq.getInPoint()), outPoint: sec(await seq.getOutPoint()) };
  },

  async setPlayhead({ sequence, time }) {
    const project = await getProject();
    const seq = await getSequence(project, sequence);
    await seq.setPlayerPosition(tick(time));
    return { sequence: seq.name, playhead: sec(await seq.getPlayerPosition()) };
  },

  async addMarkers({ sequence, clip, markers }) {
    const project = await getProject();
    const owner = clip
      ? ppro.ClipProjectItem.cast((await resolveItem(project, clip)).item)
      : await getSequence(project, sequence);
    const m = await ppro.Markers.getMarkers(owner);
    transact(project, "Add markers", () =>
      markers.map((k) =>
        m.createAddMarkerAction(k.name || "", "Comment", tick(k.time), tick(k.duration || 0), k.comment || "")
      )
    );
    const colored = markers.filter((k) => k.color != null);
    if (colored.length) {
      const m2 = await ppro.Markers.getMarkers(owner);
      const all = m2.getMarkers();
      transact(project, "Marker colours", () =>
        colored
          .map((k) => {
            const mk = all.find((x) => Math.abs(x.getStart().seconds - k.time) < 0.02);
            return mk ? mk.createSetColorByIndexAction(k.color) : null;
          })
          .filter(Boolean)
      );
    }
    return { added: markers.length, on: clip || owner.name };
  },

  async listMarkers({ sequence, clip }) {
    const project = await getProject();
    const owner = clip
      ? ppro.ClipProjectItem.cast((await resolveItem(project, clip)).item)
      : await getSequence(project, sequence);
    const m = await ppro.Markers.getMarkers(owner);
    return m.getMarkers().map((k) => ({
      time: sec(k.getStart()),
      duration: sec(k.getDuration()),
      name: k.getName(),
      comment: k.getComments(),
      type: k.getType(),
      color: k.getColorIndex(),
    }));
  },

  async exportSequence({ sequence, outputPath, presetPath, mode = "media_encoder", full = true }) {
    const project = await getProject();
    const seq = await getSequence(project, sequence);
    let out = outputPath;
    try {
      const ext = await ppro.EncoderManager.getExportFileExtension(seq, presetPath);
      if (ext) {
        const e = ext.startsWith(".") ? ext : `.${ext}`;
        if (!out.toLowerCase().endsWith(e.toLowerCase())) out = out.replace(/\.[^.\\/]+$/, "") + e;
      }
    } catch {}
    const mgr = ppro.EncoderManager.getManager();
    const type = mode === "now" ? ppro.Constants.ExportType.IMMEDIATELY : ppro.Constants.ExportType.QUEUE_TO_AME;
    const ok = await mgr.exportSequence(seq, type, out, presetPath, full);
    if (!ok) throw new Error("Premiere did not start the export (check the preset and output folder).");
    return {
      sequence: seq.name,
      output: out,
      mode,
      note: mode === "now" ? "Rendered by Premiere." : "Queued in Adobe Media Encoder; start the queue there if it does not start by itself.",
    };
  },

  // Adobe Media Encoder, through Premiere's EncoderManager: any media file,
  // no sequence needed.
  async encodeFiles({ files, presetPath, start = true }) {
    const mgr = ppro.EncoderManager.getManager();
    if (!mgr.isAMEInstalled) throw new Error("Adobe Media Encoder is not installed.");
    const none = ppro.TickTime.createWithSeconds(-1);
    const queued = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const last = i === files.length - 1;
      const ok = await mgr.encodeFile(f.path, f.output, presetPath, none, none, 0, false, start && last);
      if (!ok) throw new Error(`Media Encoder did not accept ${f.path}${queued.length ? ` (${queued.length} file(s) were queued before it)` : ""}.`);
      queued.push({ source: f.path, output: f.output });
    }
    return { queued, started: !!start };
  },

  async startEncoder({ launchOnly = false }) {
    const mgr = ppro.EncoderManager.getManager();
    if (launchOnly) return { launched: await mgr.launchEncoder() };
    return { started: await mgr.startBatchEncode() };
  },

  async projectAction({ action, path }) {
    if (action === "save") {
      const p = await getProject();
      if (!(await p.save())) throw new Error("Save failed.");
      return { saved: p.path };
    }
    if (!path) throw new Error(`${action} needs a path.`);
    if (action === "save_as") {
      const p = await getProject();
      if (!(await p.saveAs(path))) throw new Error("Save As failed.");
      return { savedAs: path };
    }
    if (action === "open") {
      const p = await ppro.Project.open(path);
      if (!p) throw new Error("Could not open the project.");
      return { opened: p.name, path: p.path };
    }
    if (action === "create") {
      const p = await ppro.Project.createProject(path);
      if (!p) throw new Error("Could not create the project.");
      return { created: p.name, path: p.path };
    }
    throw new Error(`Unknown action ${action}`);
  },

  async runScript({ code }) {
    const project = await getProject(false);
    const helpers = { tick, sec, transact, walk, resolveItem, ensureBin, getSequence, trackItems, describeTrackItem, TICKS_PER_SECOND };
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
    const fn = new AsyncFunction("ppro", "project", "helpers", "require", code);
    return await fn(ppro, project, helpers, require);
  },
};

// ---------- entry ----------
startBridge({ app: "premiere", version: PLUGIN_VERSION, handlers });
