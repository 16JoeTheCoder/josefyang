#!/usr/bin/env bash
# Phase 2: backup from the local D1 (.wrangler/state) and restore into a brand-new disposable state dir, then compare.
# Run from the repo root after `npm run build` with the local D1 migrated + seeded. Never touches production.
set -euo pipefail
OUT=${1:-.wrangler/backup-proof}
rm -rf "$OUT" && mkdir -p "$OUT"
node tests/e2e/backup-dump.mjs "$OUT"
npx wrangler d1 migrations apply josefyang-db --local --persist-to "$OUT/state" >/dev/null
npx wrangler d1 execute josefyang-db --local --persist-to "$OUT/state" --file="$OUT/backup.sql" >/dev/null
for t in templates pages builds games devlog_taxonomy devlog milestones media media_usage settings versions schedules slug_aliases public_files catalog_order; do
  n=$(npx wrangler d1 execute josefyang-db --local --persist-to "$OUT/state" --json --command "SELECT COUNT(*) AS n FROM $t" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s.slice(s.indexOf("[")))[0].results[0].n))')
  echo "$t $n"
done > "$OUT/restored-counts.txt"
npx wrangler d1 execute josefyang-db --local --persist-to "$OUT/state" --json --command "PRAGMA foreign_key_check" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log("foreign_key_check rows:", JSON.parse(s.slice(s.indexOf("[")))[0].results.length))' > "$OUT/fk.txt"
cat "$OUT/source.json" "$OUT/restored-counts.txt" "$OUT/fk.txt"
