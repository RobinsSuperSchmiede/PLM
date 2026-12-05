#!/data/data/com.termux/files/usr/bin/bash
# Access to Anamnesies on this phone from other devices in the local network (OpenShell runtime.remote).
#   remote.sh on [device]   switch it on (post-quantum TLS 1.3 with X25519MLKEM768, only private
#                           networks, a token per device), restart,
#                           and pair a device (default: pc) – prints its token and link once
#   remote.sh pair <device> pair another device
#   remote.sh off           switch it off again and restart
#   remote.sh               status
# The setting lives in ~/.config/anamnesies/remote.json; setup.sh applies it after every update, so
# openshell.json in the repository (and the desktop app) stays without remote access.
set -euo pipefail
APP="$HOME/anamnesies"
CONF="$HOME/.config/anamnesies/remote.json"
HERE="$(cd "$(dirname "$0")" && pwd)"

apply() {
  python - "$APP/openshell.json" "$CONF" <<'PY'
import json, os, sys
path, conf = sys.argv[1], sys.argv[2]
data = json.load(open(path, encoding="utf-8"))
runtime = data.setdefault("runtime", {})
if os.path.isfile(conf):
    runtime["remote"] = json.load(open(conf, encoding="utf-8"))
else:
    runtime.pop("remote", None)
json.dump(data, open(path, "w", encoding="utf-8"), indent=2, ensure_ascii=False)
PY
}

restart() {
  "$HERE/stop.sh" >/dev/null 2>&1 || true
  "$HERE/start.sh"
  echo "warte auf Anamnesies …"
  for _ in $(seq 1 180); do curl -s -o /dev/null --max-time 2 http://127.0.0.1:3000/api/auth && break; sleep 2; done
}

case "${1:-status}" in
  apply) apply ;;
  on)
    mkdir -p "$(dirname "$CONF")"
    cat > "$CONF" <<'JSON'
{
  "enabled": true,
  "bind": "0.0.0.0",
  "port": 7420,
  "allow": ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "100.64.0.0/10"],
  "shared_token": false,
  "security": "post-quantum",
  "expose": [{ "service": "frontend", "port": 8443 }]
}
JSON
    apply
    restart
    cd "$APP" && openshell remote pair "${2:-pc}" --no-qr
    ;;
  pair) cd "$APP" && openshell remote pair "${2:?device name}" --no-qr ;;
  off)
    rm -f "$CONF"
    apply
    restart
    echo "Fernzugang ist aus."
    ;;
  *) cd "$APP" && openshell remote ;;
esac
