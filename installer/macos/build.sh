#!/usr/bin/env bash
# Builds "dist/Sunlit.app" and "dist/Sunlit-<version>.dmg" from the command line.
# Needs only the Xcode Command Line Tools (swiftc, codesign, hdiutil, iconutil). No Xcode GUI.
#
# Usage:
#   installer/macos/build.sh                       ad-hoc signed app + DMG (fine for testing)
#   installer/macos/build.sh --no-dmg              app only
#   installer/macos/build.sh --sign "Developer ID Application: NAME (TEAMID)" --notarize PROFILE
#
# Build-time settings (env):
#   HF_OAUTH_CLIENT_ID   Hugging Face OAuth app id → device-code sign-in instead of paste-a-key
#   VERSION              defaults to the extension's manifest version
#
# TODO(founder) for a release that opens without warnings on other Macs:
#   1. Join the Apple Developer Program, create a "Developer ID Application" certificate in Xcode
#      or at developer.apple.com, and check it with:  security find-identity -v -p codesigning
#   2. Store notarization credentials once:
#        xcrun notarytool store-credentials sunlit-notary --apple-id YOU@EXAMPLE.COM --team-id TEAMID
#      (it asks for an app-specific password from appleid.apple.com)
#   3. Build:  installer/macos/build.sh --sign "Developer ID Application: NAME (TEAMID)" --notarize sunlit-notary
#   Without this, an ad-hoc signed app downloaded from the web needs System Settings → Privacy &
#   Security → "Open Anyway" the first time.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
SRC="$HERE/Sunlit"
BUILD="$HERE/build"
DIST="$ROOT/dist"
APP_NAME="Sunlit"
APP="$DIST/$APP_NAME.app"

SIGN_ID="-"
NOTARY_PROFILE=""
MAKE_DMG=1
while [ $# -gt 0 ]; do
  case "$1" in
    --sign) SIGN_ID="$2"; shift 2 ;;
    --notarize) NOTARY_PROFILE="$2"; shift 2 ;;
    --no-dmg) MAKE_DMG=0; shift ;;
    -h|--help) sed -n '2,22p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
done
if [ -n "$NOTARY_PROFILE" ] && [ "$SIGN_ID" = "-" ]; then
  echo "--notarize needs --sign with a Developer ID identity." >&2; exit 1
fi

VERSION="${VERSION:-$(/usr/bin/python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["version"])' "$ROOT/extension/manifest.json")}"
BUILD_NO="$(git -C "$ROOT" rev-list --count HEAD 2>/dev/null || echo 1)"
echo "==> Sunlit $VERSION ($BUILD_NO)"

rm -rf "$BUILD" "$APP"
mkdir -p "$BUILD" "$DIST"

# ── 1. Compile (universal: Apple silicon runs Sunlit; Intel Macs get a friendly "not supported") ──
for arch in arm64 x86_64; do
  echo "==> Compiling ($arch)"
  xcrun swiftc -O -swift-version 5 -target "$arch-apple-macos13.0" \
    -module-name Sunlit "$SRC"/Sources/*.swift -o "$BUILD/Sunlit-$arch" 2>&1 \
    | grep -v "^$" || true
  [ -x "$BUILD/Sunlit-$arch" ] || { echo "Compile failed ($arch)" >&2; exit 1; }
done
lipo -create "$BUILD/Sunlit-arm64" "$BUILD/Sunlit-x86_64" -output "$BUILD/Sunlit"

# ── 2. Bundle ──
echo "==> Assembling $APP_NAME.app"
C="$APP/Contents"
mkdir -p "$C/MacOS" "$C/Resources/server" "$C/Resources/fonts"
cp "$BUILD/Sunlit" "$C/MacOS/Sunlit"
sed -e "s/__VERSION__/$VERSION/" -e "s/__BUILD__/$BUILD_NO/" \
    -e "s/__HF_OAUTH_CLIENT_ID__/${HF_OAUTH_CLIENT_ID:-}/" "$SRC/Info.plist" > "$C/Info.plist"
plutil -lint "$C/Info.plist" >/dev/null
# The server code only (no voices, caches or tests). The app copies it into Application Support.
for f in "$ROOT"/server/*.py "$ROOT/server/requirements.txt"; do cp "$f" "$C/Resources/server/"; done
# Fonts: Atkinson Hyperlegible for all UI text, Young Serif for the wordmark and big headings.
cp "$ROOT/extension/fonts/AtkinsonHyperlegible-Regular.ttf" "$ROOT/extension/fonts/AtkinsonHyperlegible-Bold.ttf" \
   "$ROOT/extension/fonts/AtkinsonHyperlegible-OFL.txt" "$C/Resources/fonts/"
YS_FALLBACK="$HOME/.claude/skills/canvas-design/canvas-fonts"
for f in YoungSerif-Regular.ttf YoungSerif-OFL.txt; do
  if [ -f "$ROOT/extension/fonts/$f" ]; then cp "$ROOT/extension/fonts/$f" "$C/Resources/fonts/"
  elif [ -f "$YS_FALLBACK/$f" ]; then cp "$YS_FALLBACK/$f" "$C/Resources/fonts/"
  else echo "    warning: $f not found; the wordmark falls back to the system serif" >&2
  fi
done
cp "$ROOT/extension/ui/logo.svg" "$C/Resources/logo.svg"

# ── 3. Icon + DMG art, drawn by the app itself from the Sunlit mark (Brand.swift) ──
echo "==> Rendering icon and DMG background"
"$C/MacOS/Sunlit" --render-assets "$BUILD/assets" >/dev/null
iconutil -c icns "$BUILD/assets/AppIcon.iconset" -o "$C/Resources/AppIcon.icns"
tiffutil -cathidpicheck "$BUILD/assets/dmg-background.png" "$BUILD/assets/dmg-background@2x.png" \
  -out "$BUILD/assets/dmg-background.tiff" 2>/dev/null

# ── 4. Sign ──
echo "==> Signing (${SIGN_ID/#-/ad-hoc})"
if [ "$SIGN_ID" = "-" ]; then
  codesign --force --sign - --options runtime "$APP"
else
  codesign --force --sign "$SIGN_ID" --options runtime --timestamp \
    --entitlements "$SRC/Sunlit.entitlements" "$APP"
fi
codesign --verify --strict "$APP"

# ── 5. DMG ──
if [ "$MAKE_DMG" = 1 ]; then
  DMG="$DIST/Sunlit-$VERSION.dmg"
  RW="$BUILD/rw.dmg"
  STAGE="$BUILD/dmg"
  echo "==> Building $(basename "$DMG")"
  rm -rf "$STAGE" "$DMG" "$RW"
  mkdir -p "$STAGE/.background"
  cp -R "$APP" "$STAGE/"
  ln -s /Applications "$STAGE/Applications"
  cp "$BUILD/assets/dmg-background.tiff" "$STAGE/.background/background.tiff"
  hdiutil create -quiet -volname "$APP_NAME" -srcfolder "$STAGE" -fs HFS+ -format UDRW -ov "$RW"
  MOUNT_DIR="$(hdiutil attach -readwrite -noverify -noautoopen "$RW" | awk -F'\t' '/Apple_HFS/ {print $NF}')"
  # Window layout: background art, big icons, app on the left, Applications on the right.
  # Finder scripting can be refused (Automation permission); the DMG still works without it.
  if ! osascript >/dev/null 2>&1 <<OSA
tell application "Finder"
  tell disk "$APP_NAME"
    open
    set current view of container window to icon view
    set toolbar visible of container window to false
    set statusbar visible of container window to false
    try
      set pathbar visible of container window to false
    end try
    set the bounds of container window to {200, 120, 860, 568}
    set opts to the icon view options of container window
    set arrangement of opts to not arranged
    set icon size of opts to 128
    set text size of opts to 14
    set background picture of opts to file ".background:background.tiff"
    -- Icon centres; Finder draws each name about 85 pt lower, on the cream tags in the art.
    set position of item "$APP_NAME.app" of container window to {170, 200}
    set position of item "Applications" of container window to {490, 200}
    -- Park hidden files off-screen for people who show hidden files.
    repeat with hiddenName in {".background", ".fseventsd", ".DS_Store"}
      try
        set position of item hiddenName of container window to {900, 900}
      end try
    end repeat
    close
    open
    update without registering applications
    delay 1
    close
  end tell
end tell
OSA
  then
    echo "    (Finder layout skipped: allow Terminal to control Finder in System Settings → Privacy & Security → Automation for the styled window)"
  fi
  SetFile -a C "$MOUNT_DIR" 2>/dev/null || true
  rm -rf "$MOUNT_DIR/.fseventsd"
  sync
  hdiutil detach -quiet "$MOUNT_DIR" || hdiutil detach -force -quiet "$MOUNT_DIR"
  hdiutil convert -quiet "$RW" -format UDZO -imagekey zlib-level=9 -o "$DMG"
  rm -f "$RW"
  if [ "$SIGN_ID" != "-" ]; then
    codesign --force --sign "$SIGN_ID" --timestamp "$DMG"
  fi
  if [ -n "$NOTARY_PROFILE" ]; then
    echo "==> Notarizing (this takes a few minutes)"
    xcrun notarytool submit "$DMG" --keychain-profile "$NOTARY_PROFILE" --wait
    xcrun stapler staple "$DMG"
    xcrun stapler staple "$APP"
  fi
  echo "==> $DMG ($(du -h "$DMG" | cut -f1))"
fi
echo "==> $APP"
