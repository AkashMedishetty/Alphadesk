#!/bin/sh
# tools/shots.sh — build-free screen test: run a built `orbit` binary against the local demo hub
# on the GPU path (Xvfb + Mesa) and save one PNG per step.
#   tools/shots.sh <build-dir> <out-dir> "<steps>" [WxH]
# Steps (comma separated): a route ("/inbox"), "!app:<id>", "!split:<id>", "!home", "!lock",
# "!unlock", "!shade", "!switcher", "!kb", "!kbmode:docked|split|float", "!theme:dark|light",
# "!ask:<text>", "!typ:<text>", "!args:<app>:k=v;k=v" (Sys.appArgs, values URI-encoded), "!key:power|volup|voldown", "!scene:<id>", "!jarvis", "!say:<text>".
# Needs: Xvfb on :9 (Xvfb :9 -screen 0 1920x1200x24 &), the demo hub on 127.0.0.1:8787, and a
# signed-in state dir (ORBIT_TEST_STATE, default: a copy of the shared one).
set -eu
BUILD="$1"; OUT="$2"; STEPS="$3"; SIZE="${4:-960x600}"
W="${SIZE%x*}"; H="${SIZE#*x}"
STATE="${ORBIT_TEST_STATE:-$(mktemp -d)}"
[ -f "$STATE/token.json" ] || cp /tmp/claude-0/s/166896043185/scratchpad/state/token.json /tmp/claude-0/s/166896043185/scratchpad/state/me.json "$STATE/" 2>/dev/null || true
mkdir -p "$OUT"
rm -f "$OUT"/*.png
DISPLAY="${DISPLAY:-:9}" QT_QPA_PLATFORM=xcb ORBIT_RENDERER=gl ORBIT_WINDOWED=1 ORBIT_STATE_DIR="$STATE" ORBIT_UNLOCKED="${UNLOCKED:-1}" \
ORBIT_TEST_WIDTH="$W" ORBIT_TEST_HEIGHT="$H" ORBIT_SHOTS="$STEPS" ORBIT_SHOT_DIR="$OUT" ORBIT_SHOT_DELAY="${DELAY:-1800}" \
timeout 240 "$BUILD/orbit" 2>&1 | grep -v "^qt.qpa\|propagateSizeHints\|XDG_RUNTIME\|Cyclic" | head -40 || true
ls "$OUT"
