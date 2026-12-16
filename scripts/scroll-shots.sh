#!/usr/bin/env bash
# Agent self-check: step down a page one viewport at a time and screenshot each stop (pinned scenes included).
# Usage: scripts/scroll-shots.sh /path WIDTH HEIGHT [outdir] [step-in-viewports]
set -euo pipefail
path="$1"; w="$2"; h="$3"; out="${4:-shots}"; step="${5:-1}"; mkdir -p "$out"
export AGENT_BROWSER_EXECUTABLE_PATH="${AGENT_BROWSER_EXECUTABLE_PATH:-/tmp/chromium}"
agent-browser set viewport "$w" "$h" >/dev/null
agent-browser open "http://127.0.0.1:4321$path" >/dev/null
agent-browser wait 2500 >/dev/null
total=$(agent-browser eval 'document.documentElement.scrollHeight' | tr -dc 0-9)
n=0; y=0
while [ "$y" -lt "$total" ]; do
  agent-browser eval "window.scrollTo(0,$y)" >/dev/null
  agent-browser wait 1400 >/dev/null
  f="$out/${w}-$(printf %02d $n).png"; agent-browser screenshot "$f" >/dev/null; echo "$f y=$y"
  n=$((n+1)); y=$(( y + h * step )); [ "$n" -gt 40 ] && break
done
echo "height=$total"
