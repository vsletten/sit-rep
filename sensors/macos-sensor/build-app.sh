#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$SCRIPT_DIR/dist/SitRepSensor.app"
MACOS_DIR="$APP_DIR/Contents/MacOS"
RES_DIR="$APP_DIR/Contents/Resources"

mkdir -p "$MACOS_DIR" "$RES_DIR"
cp "$SCRIPT_DIR/Info.plist" "$APP_DIR/Contents/Info.plist"

echo "[build-app] Compiling SitRepSensor native arm64 binary..."
swiftc \
  -module-cache-path /tmp/sitrep-swift-cache \
  -O \
  -framework AppKit \
  -framework CoreWLAN \
  -framework CoreBluetooth \
  -framework CoreLocation \
  -framework Network \
  "$SCRIPT_DIR/Sources/SitRepSensor/main.swift" \
  -o "$MACOS_DIR/SitRepSensor"

codesign --force --deep --sign - "$APP_DIR" >/dev/null 2>&1 || true
echo "[build-app] Built $APP_DIR"
