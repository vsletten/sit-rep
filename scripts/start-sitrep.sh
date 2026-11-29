#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if [ ! -d "packages/web/dist" ]; then
  echo "[sit-rep] Building Tactical Web Command Center..."
  npm run build:web
fi

if [ ! -d "sensors/macos-sensor/dist/SitRepSensor.app" ]; then
  echo "[sit-rep] Building macOS native SitRepSensor.app..."
  bash sensors/macos-sensor/build-app.sh
fi

echo "[sit-rep] Launching SitRepSensor.app menu bar collector..."
open "sensors/macos-sensor/dist/SitRepSensor.app" || true

echo "[sit-rep] Starting SIT-REP server at http://127.0.0.1:4310 ..."
exec node --experimental-strip-types packages/server/src/index.ts
