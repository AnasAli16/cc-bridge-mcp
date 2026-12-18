---
name: cc-bridge
description: Work inside Adobe Premiere Pro, After Effects, Photoshop, Illustrator, Media Encoder and Audition on this computer through the CC Bridge MCP tools (premiere_*, ae_*, photoshop_*, illustrator_*, media_encoder_*, audition_*). Use for editing timelines, exporting, encoding and converting media files, compositions, renders, layers, templates, text, smart objects, artwork exports, and audio cleanup and export. Also for بريمير / أفتر إفكت / فوتوشوب / إليستريتور / ميديا إنكودر / أوديشن / صوت / نورمالايز / إزالة الضجيج / مونتاج / تايملاين / تصدير / ترميز / تحويل صيغة / ريندر / طبقات.
---

# CC Bridge

The CC Bridge MCP server (`cc-bridge`) drives the Adobe apps open on this computer.

1. Before the first task in a conversation, call **`cc_bridge_guide`** and read it. It is the full
   manual: how each app is reached, the working rules, every tool family, and the fixes for common
   failures.
2. Start each task with the app's status tool (`premiere_status`, `ae_status`, `photoshop_status`,
   `illustrator_status`), or `cc_bridge_status` to see every app at once.
3. Read the structure before you change it. Ask when the request is ambiguous. Never save the user's
   project unless they ask. Confirm destructive edits.
4. If an app is "not connected", tell the user exactly what the error says to open. Premiere Pro:
   Window › UXP Plugins › CC Bridge. Photoshop: Plugins › CC Bridge. After Effects and Illustrator only
   need to be open. Audition: Window › Extensions › CC Bridge, once. Media Encoder is opened by
   the tools; if it is open but not connected, the user restarts it once.

Answer in the user's language.
