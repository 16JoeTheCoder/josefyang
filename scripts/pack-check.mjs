// npm run pack:check -- <zip-or-folder>   |   npm run pack:prompt
// Builds scripts/pack-cli.ts (only when src/ or scripts/ changed) and runs it with the same arguments.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const out = join(root, "node_modules/.cache/pack-cli/pack-cli.mjs");

function newest(dir) {
  let t = 0;
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    const s = statSync(p);
    t = Math.max(t, s.isDirectory() ? newest(p) : s.mtimeMs);
  }
  return t;
}

const stale = !existsSync(out) || statSync(out).mtimeMs < Math.max(newest(join(root, "src/core")), newest(join(root, "src/modules")), statSync(join(root, "scripts/pack-cli.ts")).mtimeMs, statSync(join(root, "scripts/pack-cli.vite.config.ts")).mtimeMs);
if (stale) {
  const { build } = await import("vite");
  await build({ root, configFile: join(root, "scripts/pack-cli.vite.config.ts") });
}
const r = spawnSync(process.execPath, [out, ...process.argv.slice(2)], { stdio: "inherit", cwd: process.cwd() });
process.exit(r.status ?? 2);
