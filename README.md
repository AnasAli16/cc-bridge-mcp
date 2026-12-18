<p align="center"><img src="docs/img/logo.png" width="96" alt="CC Bridge"></p>

<h1 align="center">CC Bridge MCP</h1>

<p align="center">Connect Claude to <b>Adobe Premiere Pro, After Effects, Photoshop and Illustrator</b> on your computer.<br>
<a href="README.ar.md">العربية</a></p>

---

Ask Claude in plain words, and it works inside the Adobe apps you have open:

- *"Delete CLIP 8 from the bulletin sequence, close the gap, and export it to Media Encoder on my desktop."*
- *"Put every clip in the Interviews bin on a new sequence, in name order."*
- *"In the Lower Third comp, change the name to Sara Ahmed and render it with Media Encoder."*
- *"Change the headline layer of thumbnail.psd to «نشرة الأخبار», replace the photo with this file and export a JPG."*
- *"Export every artboard of the logo as a 4x PNG and an SVG."*

It works with **Claude Desktop** (Chat, Cowork and Code) and **Claude Code**, on **Windows and macOS**.

## What it can do

| App | How Claude reaches it | Tools |
|---|---|---|
| **Premiere Pro** 2025.6+ | CC Bridge panel (UXP) | project and bins, import, sequences, timeline reading, insert/overwrite, remove with ripple, trim and move, in/out, playhead, markers, export now or to **Media Encoder**, project open/save, scripts |
| **After Effects** 2025+ | ExtendScript sent to the open app | project items, comps, layers, text, any property and keyframes, layer timing, import, render now or to **Media Encoder**, project open/save, scripts |
| **Photoshop** 2025+ | CC Bridge panel (UXP) | documents, layers, text (font and size), visibility, opacity, move, smart object replace, place image, resize, export PNG/JPG/PSD, actions, scripts |
| **Illustrator** 2025+ | ExtendScript sent to the open app | documents, layers, text frames, export PNG/JPG/SVG/PDF per artboard, save, scripts |
| **Media Encoder** 2025+ | CC Bridge extension (no window; opened by Claude when needed) | encode any media files with any preset, join files, media info, queue start/pause/stop/clear, check outputs, scripts |
| **Audition** 2025+ | CC Bridge panel (open once: Window › Extensions › CC Bridge) | open files, markers, Favorites (Normalize, De-Noise, Fades…), export to WAV/MP3/FLAC/AIFF/OGG/M4A, save, playback, scripts |

The app has to be open; it can be minimised. Claude opens Media Encoder (and Audition, once its panel is in the workspace) when it needs them.

## Install

### Windows
1. Download **`CCBridge-MCP-Setup-…-Windows.exe`** from [Releases](../../releases/latest) and run it. It doesn't need administrator rights.
2. **Restart Claude.** Quit it from the tray icon, then open it again.
3. **Premiere Pro:** open **Window › UXP Plugins › CC Bridge** once.
   **Photoshop:** open **Plugins › CC Bridge** once.
   The panel stays in your workspace and starts with the app.
4. Ask Claude: *"What is open in Premiere?"*

### macOS
1. Download **`CCBridge-MCP-Setup-…-macOS.pkg`** from [Releases](../../releases/latest).
   The package isn't signed with an Apple Developer ID, so the first time you have to open it with
   **right-click › Open**, or allow it in **System Settings › Privacy & Security**.
2. Do steps 2–4 from the Windows section.
3. The first time Claude talks to After Effects or Illustrator, macOS asks whether Claude may control
   the app. Choose **OK**.

### Claude Code plugin (alternative)
You need Node.js 20 or later. In Claude Code, run:
```
/plugin marketplace add AnasAli16/cc-bridge-mcp
/plugin install cc-bridge@cc-bridge-mcp
```
Then install the panels yourself: download `CCBridge-Premiere.ccx` and `CCBridge-Photoshop.ccx`
from Releases and double-click each one.

### What the installer does
- Copies CC Bridge (with its own Node.js) to `%LOCALAPPDATA%\Programs\CC Bridge MCP` on Windows,
  or `/Library/Application Support/CC Bridge MCP` on macOS.
- Creates `~/.ccbridge/` with a private key and the settings.
- Adds a `cc-bridge` entry to Claude Desktop's `claude_desktop_config.json` and to Claude Code's user
  settings. It backs up each file first, as `*.ccbridge-backup`.
- Installs the Premiere Pro and Photoshop panels with Adobe's own plugin installer. The Creative
  Cloud app must be installed; the installer starts it if needed.
- Installs a short skill for Claude Code. Claude can also call `cc_bridge_guide` at any time to read
  the full manual ([docs/GUIDE.md](docs/GUIDE.md)).

A log is written to `~/.ccbridge/setup.log`.

## Security
- The panels connect to CC Bridge only on `127.0.0.1` (this computer), and they must present the
  private key in `~/.ccbridge/token`. A web page can't connect: the hub refuses browser origins.
- Claude asks your permission before it uses a tool, as with any MCP server.
- The script tools (`premiere_run_script`, `photoshop_run_script`, `ae_run_jsx`, `illustrator_run_jsx`)
  let Claude run its own code inside the apps for jobs the other tools don't cover. They're on by
  default. To turn them off, untick the option in the Windows installer, or set
  `"allowScripts": false` in `~/.ccbridge/config.json` and restart Claude.

## Uninstall
- **Windows:** Settings › Apps › CC Bridge MCP › Uninstall.
- **macOS:** run `/Library/Application Support/CC Bridge MCP/uninstall.command`.

This removes the panels and the Claude entries. Your `~/.ccbridge` folder is kept.

## Troubleshooting
| Problem | Fix |
|---|---|
| Claude says *"Premiere Pro is not connected"* | Open Premiere and open **Window › UXP Plugins › CC Bridge**. |
| The panel says **Waiting for Claude** | Restart Claude, which starts the CC Bridge server. |
| The panel says **Key mismatch** | Restart Claude. |
| After Effects returns nothing | Close any dialog in AE. If AE shows a scripting error about writing files, turn on **Preferences › Scripting & Expressions › Allow Scripts to Write Files and Access Network**. |
| Panels didn't install | Open Creative Cloud, then double-click the `.ccx` files in the install folder. |

## Build from source
```bash
node scripts/build.mjs          # server (plain files, no dependencies) + .ccx panels -> dist/
node scripts/build-cep.mjs      # signed Media Encoder / Audition extension (needs Adobe ZXPSignCmd)
node server/test/smoke.mjs      # end-to-end check without Adobe apps
node scripts/stage.mjs win      # then: ISCC installer/windows/CCBridge.iss
```
The macOS package is built by `.github/workflows/release.yml` when you push a `v*` tag. For panel
development, run `powershell scripts/dev-install.ps1` to reinstall the built panels.

Layout: `server/` holds the MCP server (one hub on `127.0.0.1:47821`, shared by every Claude window),
`panels/` the UXP panels, `installer/` the installers, and `claude-plugin/` the Claude Code plugin.

## License
[MIT](LICENSE). Anyone can use, change and share it.

Adobe, Premiere Pro, After Effects, Photoshop, Illustrator and Creative Cloud are trademarks of Adobe Inc.
This project isn't affiliated with or endorsed by Adobe or Anthropic.
