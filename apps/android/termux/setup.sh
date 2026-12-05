#!/data/data/com.termux/files/usr/bin/bash
# Installs (or updates) Anamnesies in Termux. Run once in Termux:
#   bash /storage/emulated/0/Android/data/com.termux/files/anamnesies/setup.sh
# Expects next to it: anamnesies.tar.gz (the repository with the phone build of the frontend in
# apps/web/.next-phone) and openshell (the OpenShell CLI for aarch64-linux-android). Both are put there
# by apps/android/deploy.sh over adb. The log goes to setup.log next to this script.
set -euo pipefail
SRC="$(cd "$(dirname "$0")" && pwd)"
APP="$HOME/anamnesies"
exec > >(tee "$SRC/setup.log") 2>&1
step() { echo; echo "=== $* ==="; }

step "Termux-Pakete"
yes | pkg upgrade -y -o Dpkg::Options::=--force-confnew || true
pkg install -y python python-pip nodejs-lts postgresql rust binutils clang make pkg-config \
  libjpeg-turbo libpng zlib freetype openssl libffi curl procps
# prebuilt where Termux ships them (saves building on the phone); missing ones are built by pip
for p in python-pillow python-cryptography python-pydantic-core python-rpds-py python-watchfiles; do
  pkg install -y "$p" >/dev/null 2>&1 && echo "  $p: from Termux" || echo "  $p: will be built by pip"
done

step "OpenShell"
install -m 755 "$SRC/openshell" "$PREFIX/bin/openshell"
openshell --version

step "Anamnesies nach $APP"
# unpacked fresh, so files deleted in the repository disappear here too (the frontend's source
# hash must match the shipped build); installed packages and the data are carried over
# (.openshell/data holds the database, uploads and settings of the app on the phone)
[ -x "$APP/apps/android/termux/stop.sh" ] && "$APP/apps/android/termux/stop.sh" >/dev/null 2>&1 || true
rm -rf "$APP.new" && mkdir -p "$APP.new"
tar -xzf "$SRC/anamnesies.tar.gz" -C "$APP.new"
for keep in .openshell node_modules apps/api/.venv apps/api/data data; do
  if [ -e "$APP/$keep" ]; then mkdir -p "$(dirname "$APP.new/$keep")"; mv "$APP/$keep" "$APP.new/$keep"; fi
done
rm -rf "$APP" && mv "$APP.new" "$APP"
chmod +x "$APP/apps/api/plm-python" "$APP/apps/web/plm-node" "$APP/apps/android/termux/"*.sh
# remote access from other devices, if switched on with termux/remote.sh (a setting of this phone)
"$APP/apps/android/termux/remote.sh" apply
# openshell.json runs "plm-python" and "plm-node"; OpenShell's Termux adapter looks only in $PREFIX/bin and PATH
ln -sf "$APP/apps/api/plm-python" "$PREFIX/bin/plm-python"
ln -sf "$APP/apps/web/plm-node" "$PREFIX/bin/plm-node"

step "Node-Pakete (npm ci)"
cd "$APP"
lock=$(sha256sum package-lock.json | cut -d' ' -f1)
if [ ! -d node_modules/next ] || [ "$(cat node_modules/.anamnesies-lock 2>/dev/null)" != "$lock" ]; then
  npm ci --no-audit --no-fund
  echo "$lock" > node_modules/.anamnesies-lock
fi

step "Python-Pakete (kann beim ersten Mal lange dauern)"
cd "$APP/apps/api"
./plm-python scripts/openshell_api.py --setup

step "Autostart: Termux startet Anamnesies"
mkdir -p "$PREFIX/etc/profile.d"
cat > "$PREFIX/etc/profile.d/anamnesies.sh" <<'HOOK'
# Anamnesies: a new Termux session starts the app in the background (see ~/anamnesies/apps/android/termux/start.sh)
[ -x "$HOME/anamnesies/apps/android/termux/start.sh" ] && "$HOME/anamnesies/apps/android/termux/start.sh" --launcher
HOOK

step "Fertig"
echo "ANAMNESIES-SETUP-OK"
