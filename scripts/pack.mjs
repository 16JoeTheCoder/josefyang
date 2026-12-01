// Zips packs/<slug>/ (project.json + media/) or packs-sections/<name>/ (section.json + media/) into dist-packs/<name>.zip,
// then validates the zip with the same code as the admin (npm run pack:check). Usage: npm run pack -- <name>  (no name = every pack)
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { zipSync } from "fflate";

const root = join(import.meta.dirname, "..");
const dirs = { project: join(root, "packs"), section: join(root, "packs-sections") };
const listed = (d) => (existsSync(d) ? readdirSync(d).filter((n) => statSync(join(d, n)).isDirectory()).map((n) => n) : []);
const wanted = process.argv.slice(2);
const all = [...listed(dirs.project).map((n) => ({ kind: "project", name: n })), ...listed(dirs.section).map((n) => ({ kind: "section", name: n }))];
const jobs = wanted.length ? wanted.flatMap((n) => { const hit = all.filter((j) => j.name === n); return hit.length ? hit : [{ kind: "project", name: n }]; }) : all;
if (!jobs.length) { console.error("No packs found in packs/ or packs-sections/."); process.exit(1); }

let failed = false;
for (const { kind, name } of jobs) {
  const dir = join(dirs[kind], name);
  const manifest = kind === "project" ? "project.json" : "section.json";
  const fail = (m) => { console.error(`${name}: ${m}`); failed = true; };
  if (!existsSync(join(dir, manifest))) { fail(`${dir}/${manifest} is missing`); continue; }
  const files = { [manifest]: readFileSync(join(dir, manifest)) };
  const mediaDir = join(dir, "media");
  for (const f of existsSync(mediaDir) ? readdirSync(mediaDir) : []) {
    if (f.startsWith(".")) continue;
    files[`media/${f}`] = [readFileSync(join(mediaDir, f)), { level: 0 }];
  }
  mkdirSync(join(root, "dist-packs"), { recursive: true });
  const out = join(root, "dist-packs", `${name}.zip`);
  writeFileSync(out, zipSync(files));
  const r = spawnSync(process.execPath, [join(root, "scripts/pack-check.mjs"), out], { stdio: "inherit" });
  if (r.status !== 0) { fail(`dist-packs/${name}.zip failed validation (see above)`); continue; }
  console.log(`${name}: wrote dist-packs/${name}.zip (${kind})`);
}
process.exit(failed ? 1 : 0);
