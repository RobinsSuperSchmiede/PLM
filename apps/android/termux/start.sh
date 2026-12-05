#!/data/data/com.termux/files/usr/bin/bash
# Starts Anamnesies (OpenShell, production, no window) in the background and keeps it running while
# Termux runs: a watcher restarts it when it stopped (so opening the app later, with Termux already
# open, finds it running). termux/stop.sh stops both.
# --launcher: bring the Anamnesies app to the front after starting (the app opens Termux to get here).
APP="$HOME/anamnesies"
LOG="$APP/.openshell-phone.log"
BOOT="$APP/.boot"
WATCH="$APP/.watcher.pid"
EXT=/storage/emulated/0/Android/data/com.termux/files/anamnesies
export NEXT_DIST_DIR=.next-phone NEXT_TELEMETRY_DISABLED=1

running() {
  curl -s -o /dev/null --max-time 2 http://127.0.0.1:3000/api/auth || pgrep -f "openshell start" >/dev/null
}

launch() {
  cd "$APP" || return 1
  echo "Anamnesies startet im Hintergrund (Log: $LOG)"
  nohup openshell start --headless >"$LOG" 2>&1 &
  # Start progress for the app's start screen: `openshell status --json` on 127.0.0.1:3099 until
  # the frontend answers (the app polls it; nothing listens there afterwards).
  mkdir -p "$BOOT" && echo '{"services":[]}' > "$BOOT/status.json"
  (
    python -m http.server 3099 --bind 127.0.0.1 --directory "$BOOT" >/dev/null 2>&1 &
    server=$!
    for _ in $(seq 1 1800); do
      openshell status --json > "$BOOT/status.tmp" 2>/dev/null && mv "$BOOT/status.tmp" "$BOOT/status.json"
      curl -s -o /dev/null --max-time 2 http://127.0.0.1:3000/api/auth && break
      sleep 1
    done
    sleep 5
    kill "$server" 2>/dev/null
  ) >/dev/null 2>&1 &
  # a copy of the log where adb can read it (Termux's own external folder)
  [ -d "$EXT" ] && (sleep 2; timeout 3600 tail -n +1 -F "$LOG" > "$EXT/openshell.log" 2>/dev/null) >/dev/null 2>&1 &
}

if [ "${1:-}" = "--watch" ]; then
  echo $$ > "$WATCH"
  while sleep 15; do running || launch >/dev/null; done
  exit 0
fi

started=0
if ! running; then launch; started=1; fi
if ! { [ -f "$WATCH" ] && kill -0 "$(cat "$WATCH")" 2>/dev/null; }; then
  nohup "$0" --watch >/dev/null 2>&1 &
fi
if [ "${1:-}" = "--launcher" ] && [ $started = 1 ]; then
  sleep 1
  am start -n com.anamnesies.app/.MainActivity >/dev/null 2>&1 || true
fi
