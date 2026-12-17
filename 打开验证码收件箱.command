#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
umask 077
export PATH="/opt/homebrew/opt/node@22/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
if [ ! -f server/data/sms-preview/desktop.key ]; then
  echo '请先双击「启动LayerForge小程序」初始化本机体验。'
  exit 1
fi
app="$PWD/.local/LayerForge 验证码.app"
exe="$app/Contents/MacOS/LayerForgeInbox"
if [ ! -x "$exe" ] || [ scripts/desktop-inbox.swift -nt "$exe" ]; then
  mkdir -p "$app/Contents/MacOS"
  cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>app.layerforge.local-inbox</string>
  <key>CFBundleName</key><string>LayerForge 验证码</string>
  <key>CFBundleDisplayName</key><string>LayerForge 验证码</string>
  <key>CFBundleExecutable</key><string>LayerForgeInbox</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>NSHighResolutionCapable</key><true/>
</dict></plist>
PLIST
  xcrun swiftc -target "$(uname -m)-apple-macos13.0" -module-cache-path "$PWD/.local/swift-cache" scripts/desktop-inbox.swift -o "$exe.tmp"
  mv "$exe.tmp" "$exe"
  /usr/bin/codesign --force --sign - "$app"
fi
if [ "${1:-}" != "--build" ]; then
  open "$app"
fi
