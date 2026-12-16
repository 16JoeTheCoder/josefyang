#!/usr/bin/env bash
# Agent self-check: screenshot a local page at desktop and phone size with agent-browser (see SETUP.md "Seeing your own UI").
# Usage: scripts/shot.sh /path [outdir]   (needs `npm run demo` running on :4321)
set -euo pipefail
path="${1:-/}"; out="${2:-shots}"; mkdir -p "$out"
if [ -z "${AGENT_BROWSER_EXECUTABLE_PATH:-}" ]; then
  [ -x /tmp/chromium ] || { echo "No Chromium. Run once: (cd ~/tools && npm i @sparticuz/chromium && node -e \"import('@sparticuz/chromium').then(m=>m.default.executablePath()).then(console.log)\")"; exit 1; }
  export AGENT_BROWSER_EXECUTABLE_PATH=/tmp/chromium
fi
name="$(echo "$path" | tr '/?=&' '____' | sed 's/^_*//;s/^$/home/')"
for size in "1440 900 desktop" "390 844 phone"; do
  set -- $size
  agent-browser set viewport "$1" "$2" >/dev/null
  agent-browser open "http://127.0.0.1:4321$path" >/dev/null
  agent-browser wait "${WAIT:-2500}" >/dev/null
  agent-browser screenshot "$out/$name-$3.png" ${FULL:+--full} >/dev/null
  echo "$out/$name-$3.png"
done
agent-browser console | grep -iE "error|warn" || true
