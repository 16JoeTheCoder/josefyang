/**
 * Project registry: every src/projects/<slug>/project.ts is picked up automatically (no list to edit).
 * Folders starting with "_" are skipped. Samples show only while SHOW_SAMPLES is "1".
 */
import type { ProjectKit, ProjectMeta } from "./types";

const kits = import.meta.glob<ProjectKit>(["./*/project.ts", "!./_*/project.ts"], { eager: true, import: "default" });
const pages = import.meta.glob<{ default: unknown }>(["./*/Page.astro", "!./_*/Page.astro"]);
const template = () => import("./_template/Page.astro");

const slugOf = (path: string) => path.split("/")[1]!;
const all = Object.entries(kits).map(([path, kit]) => ({ ...kit, meta: { ...kit.meta, slug: slugOf(path) } }));

export const samplesOn = (flag: string | undefined) => flag === "1";

export function listProjects(showSamples: boolean): ProjectMeta[] {
  return all.filter((k) => showSamples || !k.meta.sample).map((k) => k.meta).sort((a, b) => a.order - b.order || b.year - a.year);
}

/** Meta plus write-up, for the home HUD (callouts read specs and the log). */
export function listKits(showSamples: boolean): ProjectKit[] {
  const order = listProjects(showSamples).map((m) => m.slug);
  return order.map((slug) => all.find((k) => k.meta.slug === slug)!);
}

export async function loadProject(slug: string, showSamples: boolean) {
  const kit = all.find((k) => k.meta.slug === slug && (showSamples || !k.meta.sample));
  if (!kit) return null;
  const own = pages[`./${slug}/Page.astro`];
  const mod = (await (own ?? template)()) as { default: unknown };
  return { kit, Page: mod.default, bespoke: !!own };
}

export function nextProject(slug: string, showSamples: boolean): ProjectMeta | undefined {
  const list = listProjects(showSamples);
  const i = list.findIndex((p) => p.slug === slug);
  return list.length > 1 ? list[(i + 1) % list.length] : undefined;
}
