# CC Bridge (Claude plugin)

Connects Claude to **Adobe Premiere Pro, After Effects, Photoshop, Illustrator, Media Encoder and Audition**
on your computer, so Claude can edit timelines, encode and join media files, build compositions and renders,
change layers and text in templates, export artwork, and clean up and export audio, all from plain-language
requests.

Full documentation, the Windows and macOS installers, and the source: https://github.com/AnasAli16/cc-bridge-mcp

## What this plugin runs
- **An MCP server** (`server/index.mjs`, plain JavaScript with no dependencies), started with `node`.
  Node.js 20 or later must be installed.
- **A skill** (`skills/cc-bridge`) that tells Claude to read the CC Bridge guide before working in an Adobe app.

## What it connects to and sends
Everything stays on your computer. Nothing is sent to the internet, and the server fetches nothing.
- It listens on `127.0.0.1:47821` (this computer only) for the CC Bridge panels inside Premiere Pro and
  Photoshop. Every panel must present the private key that the server keeps in `~/.ccbridge/token`, and
  connections from web pages are refused.
- It runs ExtendScript in After Effects (with `AfterFX.exe -r` on Windows, or AppleScript on macOS) and
  in Illustrator (through COM on Windows, or AppleScript on macOS). Script and result files go to
  `~/.ccbridge/tmp`, and each one is deleted after use.
- In Media Encoder (hidden) and Audition (a small panel), a CC Bridge extension installed by the CC Bridge
  installer connects to the same local server and runs ExtendScript there. When a tool needs Media Encoder or Audition and it is
  closed, the server opens it.
- It reads Adobe Media Encoder's preset files to list export presets, and Audition's Favorites file to
  list Favorites.
- Settings live in `~/.ccbridge/config.json`. Set `"allowScripts": false` there to remove the tools that run
  Claude-written scripts inside the apps.

## Panels
The Premiere Pro and Photoshop panels (`.ccx`) and the Media Encoder / Audition extension (`.zxp`) are
on the [Releases](https://github.com/AnasAli16/cc-bridge-mcp/releases/latest) page. The Windows and
macOS installers set up everything, panels and extension included.

## License
MIT. Adobe and the Adobe product names are trademarks of Adobe Inc.; this project is not affiliated with Adobe.
