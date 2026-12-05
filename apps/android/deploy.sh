#!/usr/bin/env bash
# Puts Anamnesies on an Android phone over adb (for Termux, see termux/setup.sh):
#   apps/android/deploy.sh <openshell for aarch64-linux-android> [staging folder]
# 1. copies the repository (git ls-files, no .env/databases) into the staging folder, installs the
#    Node packages there and builds the frontend into apps/web/.next-phone (Next.js cannot build on Android);
#    an existing staging folder with a build is reused (delete it to rebuild),
# 2. packs it as anamnesies.tar.gz and pushes it, the openshell binary and termux/setup.sh to the phone
#    (Termux's own external folder, readable by Termux without extra permissions),
# 3. builds and installs the Anamnesies app (build.sh).
# Then run once in Termux:  bash /storage/emulated/0/Android/data/com.termux/files/anamnesies/setup.sh
set -euo pipefail
export MSYS_NO_PATHCONV=1
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
OPENSHELL="${1:?usage: deploy.sh <openshell aarch64-linux-android binary> [staging folder]}"
STAGE="${2:-${TMPDIR:-/tmp}/anamnesies-phone}"
REMOTE=/storage/emulated/0/Android/data/com.termux/files/anamnesies

if [ ! -f "$STAGE/apps/web/.next-phone/BUILD_ID" ]; then
  rm -rf "$STAGE" && mkdir -p "$STAGE"
  (cd "$ROOT" && git ls-files -co --exclude-standard -z | xargs -0 cp --parents -t "$STAGE")
  rm -f "$STAGE/apps/api/.env"
  (cd "$STAGE" && npm ci --no-audit --no-fund)
  (cd "$STAGE/apps/web" && NEXT_DIST_DIR=.next-phone NEXT_TELEMETRY_DISABLED=1 node scripts/openshell-web.mjs build)
fi
# the phone scripts and the API's start scripts always in their current version
cp -r "$ROOT/apps/android/termux" "$STAGE/apps/android/"
cp "$ROOT/apps/api/scripts/openshell_api.py" "$ROOT/apps/api/scripts/openshell_postgres.py" "$STAGE/apps/api/scripts/"

tar -czf "$STAGE.tar.gz" -C "$STAGE" --exclude=./node_modules --exclude='*/node_modules' --exclude='*/.venv' \
  --exclude='*/.next' --exclude='*/.next-desktop' --exclude='*/.next-prod' --exclude='*/.next-phone/cache' \
  --exclude='*/.env' --exclude='*.sqlite3' --exclude='./data' --exclude='./apps/api/data' --exclude='./apps/android/build' .
# adb.exe on Windows needs Windows paths for local files
win() { if command -v cygpath >/dev/null; then cygpath -w "$1"; else echo "$1"; fi; }
adb shell mkdir -p "$REMOTE"
adb push "$(win "$STAGE.tar.gz")" "$REMOTE/anamnesies.tar.gz"
adb push "$(win "$OPENSHELL")" "$REMOTE/openshell"
adb push "$(win "$HERE/termux/setup.sh")" "$REMOTE/setup.sh"

env -u MSYS_NO_PATHCONV bash "$HERE/build.sh"
adb install -r "$(win "$HERE/build/anamnesies.apk")"
echo
echo "Jetzt einmal in Termux:  bash $REMOTE/setup.sh"
