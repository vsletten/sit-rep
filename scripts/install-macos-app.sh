#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

SRC_APP="$ROOT_DIR/dist/SIT-REP.app"
if [ ! -d "$SRC_APP" ] || [ "${1:-}" = "--rebuild" ]; then
  bash "$ROOT_DIR/scripts/build-macos-app.sh"
fi

DATA_DIR="$HOME/Library/Application Support/SIT-REP"
mkdir -p "$DATA_DIR"

# Seed existing workspace sitrep.db (with WAL cleanly merged) on first install
if [ -f "$ROOT_DIR/sitrep.db" ] && [ ! -f "$DATA_DIR/sitrep.db" ]; then
  echo "[install-macos-app] Migrating existing sitrep.db snapshot to $DATA_DIR/sitrep.db ..."
  node --no-warnings -e '
    import { DatabaseSync } from "node:sqlite";
    const src = process.argv[1];
    const dest = process.argv[2];
    const db = new DatabaseSync(src);
    const escaped = dest.replace(/'"'"'/g, "'"'"''"'"'");
    db.exec(`VACUUM INTO '"'"'${escaped}'"'"'`);
    db.close();
  ' "$ROOT_DIR/sitrep.db" "$DATA_DIR/sitrep.db"
fi

TARGET_DIR="/Applications"
if [ ! -w "$TARGET_DIR" ]; then
  TARGET_DIR="$HOME/Applications"
  mkdir -p "$TARGET_DIR"
fi
DEST_APP="$TARGET_DIR/SIT-REP.app"

echo "[install-macos-app] Installing SIT-REP.app to $DEST_APP ..."
rm -rf "$DEST_APP"
ditto "$SRC_APP" "$DEST_APP"
xattr -cr "$DEST_APP" >/dev/null 2>&1 || true

LSREGISTER="/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"
if [ -x "$LSREGISTER" ]; then
  "$LSREGISTER" -f "$DEST_APP" >/dev/null 2>&1 || true
fi

echo "[install-macos-app] Installed: $DEST_APP"
echo "[install-macos-app] Launch from Spotlight, Finder -> Applications, or run: open \"$DEST_APP\""
