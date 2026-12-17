#!/bin/bash
# Removes CC Bridge MCP: the Adobe panels, the Claude entries and this folder.
DIR="/Library/Application Support/CC Bridge MCP"
echo "Removing CC Bridge MCP…"
"$DIR/node" "$DIR/setup.mjs" uninstall --dir "$DIR"
sudo rm -rf "$DIR"
sudo pkgutil --forget com.ccbridge.mcp >/dev/null 2>&1
echo "Done. Your settings in ~/.ccbridge were kept; delete that folder to remove them too."
