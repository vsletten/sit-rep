#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

APP_NAME="SIT-REP.app"
OUT_DIR="$ROOT_DIR/dist"
APP_DIR="$OUT_DIR/$APP_NAME"
CONTENTS_DIR="$APP_DIR/Contents"
MACOS_DIR="$CONTENTS_DIR/MacOS"
RES_DIR="$CONTENTS_DIR/Resources"
RUNTIME_DIR="$RES_DIR/runtime"
WEB_RES_DIR="$RES_DIR/web"
ASSETS_RES_DIR="$RES_DIR/assets"

echo "[build-macos-app] 1/6 Building production web command center..."
npm run build:web

echo "[build-macos-app] 2/6 Preparing clean $APP_DIR bundle..."
rm -rf "$APP_DIR"
mkdir -p "$MACOS_DIR" "$RUNTIME_DIR" "$WEB_RES_DIR" "$ASSETS_RES_DIR"
cp "$ROOT_DIR/macos-app/Info.plist" "$CONTENTS_DIR/Info.plist"

echo "[build-macos-app] 3/6 Bundling standalone server & pcap worker..."
ESBUILD_BIN="$(node -e '
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
const vitePkgReal = fs.realpathSync("./node_modules/vite/package.json");
const viteReq = createRequire(vitePkgReal);
const esbuildEntry = viteReq.resolve("esbuild");
const bin = path.resolve(path.dirname(esbuildEntry), "..", "bin", "esbuild");
if (!fs.existsSync(bin)) throw new Error("esbuild binary not found at " + bin);
process.stdout.write(bin);
')"

"$ESBUILD_BIN" "$ROOT_DIR/packages/server/src/index.ts" \
  --bundle \
  --platform=node \
  --format=esm \
  --banner:js="import { createRequire as __sitrepCreateRequire } from 'node:module'; const require = __sitrepCreateRequire(import.meta.url);" \
  --external:bufferutil \
  --external:utf-8-validate \
  --outfile="$RUNTIME_DIR/server.mjs"

"$ESBUILD_BIN" "$ROOT_DIR/sensors/pcap-worker/pcap-worker.mjs" \
  --bundle \
  --platform=node \
  --format=esm \
  --outfile="$RUNTIME_DIR/pcap-worker.mjs"

NODE_BIN_SRC="$(command -v node)"
cp -L "$NODE_BIN_SRC" "$RUNTIME_DIR/sitrep-node"
chmod 755 "$RUNTIME_DIR/sitrep-node"

echo "[build-macos-app] 4/6 Copying web UI & offline RF/sensor databases..."
cp -R "$ROOT_DIR/packages/web/dist/." "$WEB_RES_DIR/"
cp -R "$ROOT_DIR/assets/." "$ASSETS_RES_DIR/"

echo "[build-macos-app] 5/6 Generating Retina AppIcon.icns & compiling native arm64 SitRepApp..."
ICON_GEN_BIN="/tmp/sitrep-generate-icon-$$"
swiftc \
  -module-cache-path /tmp/sitrep-swift-cache \
  -O \
  -framework AppKit \
  -framework CoreGraphics \
  "$ROOT_DIR/macos-app/generate-icon.swift" \
  -o "$ICON_GEN_BIN"
"$ICON_GEN_BIN" "$RES_DIR/AppIcon.icns"
rm -f "$ICON_GEN_BIN"

swiftc \
  -module-cache-path /tmp/sitrep-swift-cache \
  -O \
  -framework AppKit \
  -framework WebKit \
  -framework CoreWLAN \
  -framework CoreBluetooth \
  -framework CoreLocation \
  -framework Network \
  -framework UniformTypeIdentifiers \
  "$ROOT_DIR/macos-app/Sources/SitRepApp/main.swift" \
  -o "$MACOS_DIR/SitRepApp"

echo "[build-macos-app] 6/6 Signing standalone macOS app bundle & running self-test..."
codesign --force --sign - "$RUNTIME_DIR/sitrep-node" >/dev/null 2>&1 || true
codesign --force --deep --sign - "$APP_DIR" >/dev/null 2>&1 || true

"$MACOS_DIR/SitRepApp" --self-test
echo "[build-macos-app] Ready: $APP_DIR"
