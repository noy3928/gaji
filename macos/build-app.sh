#!/bin/bash
# Builds build/Gaji.app from the web bundle and the Swift shell.
# Pass --install to also copy it into /Applications.
set -euo pipefail
cd "$(dirname "$0")/.."

APP=build/Gaji.app
npm run build

rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp -R dist "$APP/Contents/Resources/web"

swiftc -O -swift-version 5 macos/main.swift -o "$APP/Contents/MacOS/Gaji" -framework Cocoa -framework WebKit

ICONSET=build/Gaji.iconset
rm -rf "$ICONSET" && mkdir -p "$ICONSET"
swift macos/icon.swift build/icon-1024.png
for s in 16 32 128 256 512; do
  sips -z $s $s build/icon-1024.png --out "$ICONSET/icon_${s}x${s}.png" >/dev/null
  sips -z $((s * 2)) $((s * 2)) build/icon-1024.png --out "$ICONSET/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/Gaji.icns"

cat > "$APP/Contents/Info.plist" <<'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>가지</string>
  <key>CFBundleDisplayName</key><string>가지</string>
  <key>CFBundleExecutable</key><string>Gaji</string>
  <key>CFBundleIdentifier</key><string>local.gaji.mindmap</string>
  <key>CFBundleIconFile</key><string>Gaji</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.1.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>CFBundleDocumentTypes</key>
  <array>
    <dict>
      <key>CFBundleTypeName</key><string>Markdown</string>
      <key>CFBundleTypeRole</key><string>Editor</string>
      <key>LSHandlerRank</key><string>Alternate</string>
      <key>LSItemContentTypes</key>
      <array><string>net.daringfireball.markdown</string><string>public.plain-text</string></array>
      <key>CFBundleTypeExtensions</key>
      <array><string>md</string></array>
    </dict>
  </array>
  <key>NSPrincipalClass</key><string>NSApplication</string>
</dict>
</plist>
EOF

codesign --force --sign - "$APP"
echo "Built $APP"

if [[ "${1:-}" == "--install" ]]; then
  rm -rf /Applications/Gaji.app
  cp -R "$APP" /Applications/Gaji.app
  echo "Installed /Applications/Gaji.app"
fi
