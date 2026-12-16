/**
 * "Export for AI": one zip an AI coding agent can build a project page from.
 * PROMPT.md (the job) + BRIEF.md (Josef's write-up) + the page spec, block catalogue, template kit and the images.
 */
import { strToU8, zipSync } from "fflate";
import type { Note, NoteStore } from "./store";

export const slugify = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/[\s_]+/g, "-").replace(/-+/g, "-").slice(0, 60);
const ext = (name: string) => (name.match(/\.(\w{2,5})$/)?.[1] ?? "webp").toLowerCase();
export const imageName = (i: number, n: Note["images"][number]) => `images/${String(i + 1).padStart(2, "0")}-${slugify(n.caption || n.alt || "image") || "image"}.${n.src ? "webp" : ext(n.original)}`;

export function briefMd(n: Note): string {
  const slug = n.slug || slugify(n.title) || "untitled";
  return [
    `# ${n.title || "Untitled project"}`, "",
    `- Slug: \`${slug}\` (page URL /projects/${slug})`, `- Status: ${n.status}`, `- Last edited: ${new Date(n.updatedAt).toISOString().slice(0, 10)}`, "",
    "## Write-up (Josef's own words; keep the facts, keep the voice)", "", n.body.trim() || "_No write-up yet._", "",
    "## Images", "",
    ...(n.images.length ? n.images.map((im, i) => `${i + 1}. \`${imageName(i, im)}\`: ${im.caption || "(no caption)"}. Alt: ${im.alt || "(write one)"}${im.w ? `. ${im.w}x${im.h}` : ""}`) : ["_None yet._"]), "",
  ].join("\n");
}

export function promptMd(n: Note): string {
  const slug = n.slug || slugify(n.title) || "untitled";
  return `# Build the project page for "${n.title || slug}"

You are adding one project page to josefyang.com (Astro 7 on Cloudflare Workers, GSAP 3 + ScrollTrigger + SplitText, Lenis).
The site is Lego-style: every project is a folder in \`src/projects/<slug>/\` that the site picks up automatically.

## Your job
1. Read BRIEF.md (the write-up and images), PAGE-SPEC.md (the format) and BLOCKS.md (what already exists).
2. Fill in \`src/projects/${slug}/PAGE.md\` from TEMPLATE/PAGE.md: plan the page scene by scene. Pick ONE custom scene that fits this project.
3. Create \`src/projects/${slug}/project.ts\` from TEMPLATE/project.ts. \`sample\` must be absent (this is real).
4. Only if the plan needs a custom scene: add \`src/projects/${slug}/Page.astro\` (copy TEMPLATE/Page.astro, then add the scene). Otherwise the shared template renders it.
5. Images: upload them in the admin Media library, then use their R2 keys; or keep them in \`public/projects/${slug}/\`. Every image needs alt text.

## Rules
- Use Josef's words from BRIEF.md. Do not invent facts, numbers, results or quotes. If something is missing, leave a TODO in PAGE.md and ask.
- Tokens only: colours and fonts from \`src/styles/dark.css\`. No hex values, no new fonts, no purple/blue gradients.
- Motion: reuse \`data-m\` behaviours from BLOCKS.md first. Custom GSAP goes in the page's own <script> and imports from \`src/blocks/motion.ts\`.
- Animate transform, opacity and clip-path only. Never \`transition: all\`. Respect prefers-reduced-motion (everything visible, no pins).
- Each scene fits the viewport at 1440x900 and 390x844, or is a deliberate scroll scene.
- Check your work: \`npm run demo\`, then \`scripts/shot.sh /projects/${slug}\` and look at both screenshots.

## Done when
- \`npx astro check\` and \`npm test\` pass.
- The page looks right at both sizes, with and without reduced motion.
- PAGE.md matches what you built.
`;
}

/** Builds the zip. Images are fetched from the store's URLs; a failed image is listed in MISSING.txt instead of failing the export. */
export async function exportZip(n: Note, store: NoteStore): Promise<{ blob: Blob; name: string; missing: string[] }> {
  const [spec, blocks, tPage, tProject, tPageMd] = await Promise.all([
    import("../../projects/PAGE-SPEC.md?raw"), import("../../blocks/README.md?raw"),
    import("../../projects/_template/Page.astro?raw"), import("../../projects/_template/project.ts?raw"), import("../../projects/_template/PAGE.md?raw"),
  ]);
  const files: Record<string, Uint8Array> = {
    "PROMPT.md": strToU8(promptMd(n)), "BRIEF.md": strToU8(briefMd(n)), "PAGE-SPEC.md": strToU8(spec.default), "BLOCKS.md": strToU8(blocks.default),
    "TEMPLATE/Page.astro": strToU8(tPage.default), "TEMPLATE/project.ts": strToU8(tProject.default), "TEMPLATE/PAGE.md": strToU8(tPageMd.default),
  };
  const missing: string[] = [];
  await Promise.all(n.images.map(async (im, i) => {
    const name = imageName(i, im);
    try { const r = await fetch(store.src(im, true)); if (!r.ok) throw 0; files[name] = new Uint8Array(await r.arrayBuffer()); } catch { missing.push(name); }
  }));
  if (missing.length) files["MISSING.txt"] = strToU8(`These images could not be fetched:\n${missing.join("\n")}\n`);
  const slug = n.slug || slugify(n.title) || "project";
  return { blob: new Blob([zipSync(files, { level: 6 })], { type: "application/zip" }), name: `${slug}-for-ai.zip`, missing };
}

/** 0..1 readiness and the checklist behind it (shown as a ring and in the export panel). */
export function readiness(n: Note) {
  const words = n.body.trim() ? n.body.trim().split(/\s+/).length : 0;
  const checks = [
    { ok: n.title.trim().length > 1, label: "A title" },
    { ok: words >= 150, label: `150+ words (${words} so far)` },
    { ok: /^##\s+\S/m.test(n.body), label: "At least one section heading" },
    { ok: /page idea|animation|scene|vibe/i.test(n.body), label: "A note on how the page should feel" },
    { ok: n.images.length > 0, label: "At least one image" },
    { ok: n.images.length > 0 && n.images.every((i) => i.alt.trim()), label: "Alt text on every image" },
  ];
  return { score: checks.filter((c) => c.ok).length / checks.length, checks, words };
}
