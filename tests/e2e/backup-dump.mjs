// Phase 2 backup proof, step 1: dump the local D1 (.wrangler/state) with the production backupSql() and check that
// every R2 object the rows reference exists locally. Usage: node tests/e2e/backup-dump.mjs <outdir>
import { getPlatformProxy } from "wrangler";
import { writeFileSync } from "node:fs";
const out = process.argv[2];
const { backupSql } = await import(new URL("../../src/core/backup.ts", import.meta.url).href);
const p = await getPlatformProxy({ configPath: "wrangler.jsonc", persist: { path: ".wrangler/state/v3" } });
const { sql, keys, counts } = await backupSql(p.env.DB);
const missing = [];
for (const k of keys) if (!(await p.env.MEDIA.head(k))) missing.push(k);
writeFileSync(`${out}/backup.sql`, sql);
writeFileSync(`${out}/source.json`, JSON.stringify({ counts, objects: keys.length, missingObjects: missing }, null, 1));
await p.dispose();
