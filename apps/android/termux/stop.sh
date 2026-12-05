#!/data/data/com.termux/files/usr/bin/bash
# Stops Anamnesies and its watcher (termux/start.sh).
APP="$HOME/anamnesies"
[ -f "$APP/.watcher.pid" ] && kill "$(cat "$APP/.watcher.pid")" 2>/dev/null; rm -f "$APP/.watcher.pid"
cd "$APP" && openshell stop
