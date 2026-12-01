/**
 * `npm run pack:check -- <zip-or-folder>`: validates a project pack or a section archive with the exact code the
 * admin's worker runs (src/core/archive.ts). Bundled by scripts/pack-cli.vite.config.ts (the registry uses import.meta.glob).
 * `--write-prompt` regenerates the module list inside docs/AUTHORING-PROMPT.md from the registry.
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { zipSync } from "fflate";
import { ARCHIVE_LIMITS, validateArchive } from "../src/core/archive";
import { withModuleReference } from "../src/core/authoring";
import { modules } from "../src/core/registry";

/** A pack folder as the zip a person would make: its top-level files plus media/<file>. Nothing is filtered, so the validator sees what a zip would hold. */
function zipFolder(dir: string): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) {
      for (const m of readdirSync(p)) if (statSync(join(p, m)).isFile()) files[`${n}/${m}`] = new Uint8Array(readFileSync(join(p, m)));
    } else files[n] = new Uint8Array(readFileSync(p));
  }
  return zipSync(files, { level: 0 });
}

async function main(argv: string[]): Promise<number> {
  if (argv[0] === "--write-prompt") {
    const file = resolve(process.cwd(), "docs/AUTHORING-PROMPT.md");
    writeFileSync(file, withModuleReference(readFileSync(file, "utf8"), modules));
    console.log(`Updated the module list in ${file}`);
    return 0;
  }
  const target = argv[0];
  if (!target || target.startsWith("-")) {
    console.error("Usage: npm run pack:check -- <path-to-zip-or-folder>\n       npm run pack:prompt   (rewrite the module list in docs/AUTHORING-PROMPT.md)");
    return 2;
  }
  const path = resolve(process.cwd(), target);
  let data: Uint8Array;
  try {
    data = statSync(path).isDirectory() ? zipFolder(path) : new Uint8Array(readFileSync(path));
  } catch (e) {
    console.error(`Cannot read ${target}: ${e instanceof Error ? e.message : String(e)}`);
    return 2;
  }
  const r = await validateArchive(data);
  for (const w of r.warnings) console.warn(`warning: ${w}`);
  if (!r.ok) {
    console.error(`${target}: NOT valid${r.kind ? ` (${r.kind})` : ""}`);
    for (const p of r.problems) console.error(`  - ${p}`);
    return 1;
  }
  const bytes = Object.values(r.files).reduce((n, b) => n + b.length, 0);
  const note = `${(bytes / 1024 / 1024).toFixed(1)} MB unpacked of ${ARCHIVE_LIMITS.totalBytes / 1024 / 1024} MB`;
  if (r.project?.summary) {
    const s = r.project.summary;
    console.log(`${target}: OK project "${s.slug}": ${s.sections} sections, ${s.images} images, ${s.videos} videos, ${note}`);
  } else if (r.section?.summary) {
    const s = r.section.summary;
    console.log(`${target}: OK section ${s.moduleId} (${s.moduleName}): ${s.images} images, ${s.videos} videos, ${note}`);
  }
  return 0;
}

main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error(e); process.exit(2); });
