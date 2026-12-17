#!/bin/bash
# Builds dist/CCBridge-MCP-Setup-<version>-macOS.pkg on a Mac.
# Needs dist/stage/mac (node scripts/stage.mjs mac --node-arm64 … --node-x64 …).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
VERSION="$(node -p "require('$ROOT/package.json').version")"
STAGE="$ROOT/dist/stage/mac"
WORK="$ROOT/dist/pkgwork"
rm -rf "$WORK"; mkdir -p "$WORK/root/Library/Application Support/CC Bridge MCP"
cp -R "$STAGE/." "$WORK/root/Library/Application Support/CC Bridge MCP/"
cp "$ROOT/installer/macos/uninstall.command" "$WORK/root/Library/Application Support/CC Bridge MCP/"
chmod 755 "$ROOT/installer/macos/scripts/postinstall"

pkgbuild --root "$WORK/root" --scripts "$ROOT/installer/macos/scripts" \
  --identifier com.ccbridge.mcp --version "$VERSION" --install-location / \
  "$WORK/cc-bridge.pkg"

mkdir -p "$WORK/res"
cp "$ROOT/installer/macos/welcome.html" "$ROOT/installer/macos/conclusion.html" "$WORK/res/"
cp "$ROOT/LICENSE" "$WORK/res/LICENSE.txt"
cat > "$WORK/distribution.xml" <<XML
<?xml version="1.0" encoding="utf-8"?>
<installer-gui-script minSpecVersion="2">
  <title>CC Bridge MCP $VERSION</title>
  <welcome file="welcome.html"/>
  <license file="LICENSE.txt"/>
  <conclusion file="conclusion.html"/>
  <options customize="never" require-scripts="false" hostArchitectures="arm64,x86_64"/>
  <domains enable_localSystem="true"/>
  <choices-outline><line choice="default"/></choices-outline>
  <choice id="default" title="CC Bridge MCP"><pkg-ref id="com.ccbridge.mcp"/></choice>
  <pkg-ref id="com.ccbridge.mcp" version="$VERSION">cc-bridge.pkg</pkg-ref>
</installer-gui-script>
XML
productbuild --distribution "$WORK/distribution.xml" --resources "$WORK/res" --package-path "$WORK" \
  "$ROOT/dist/CCBridge-MCP-Setup-$VERSION-macOS.pkg"
echo "built dist/CCBridge-MCP-Setup-$VERSION-macOS.pkg"
