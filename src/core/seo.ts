/**
 * Central SEO (Phase 3): sitemaps from live data only, and the admin report of what each public record renders in
 * search and social cards, computed from published bytes (drafts are listed as not indexed). Local checks only: no
 * crawling. Previews stay noindex (Base.astro + middleware) and are never in a sitemap.
 */
import { buildMetaDefaults } from "./build-fields";
import { withDefaults, type ImageValue } from "./fields";
import { gameDocFromJson } from "./games";
import { fallbackSrc, mediaBase } from "./media";
import { settingsDefaults, type SiteSettings } from "./settings";

const parse = <T>(s: string | null | undefined, fb: T): T => { if (!s) return fb; try { return JSON.parse(s) as T; } catch { return fb; } };
const list = (s: string | null | undefined): string[] => { const v = parse<unknown>(s, []); return Array.isArray(v) ? v.map(String) : []; };

export const FIXED_PAGES: { id: "home" | "projects" | "failures" | "devlog" | "about" | "games"; path: string; title: string }[] = [
  { id: "home", path: "/", title: "" },
  { id: "projects", path: "/projects", title: "Projects" },
  { id: "failures", path: "/failures", title: "Failures" },
  { id: "devlog", path: "/devlog", title: "Devlog" },
  { id: "about", path: "/about", title: "About" },
  { id: "games", path: "/games", title: "Games" },
];

export interface SitemapUrl { loc: string; lastmod?: string }
const iso = (t: number | string | null | undefined) => { if (t === null || t === undefined) return undefined; const d = new Date(t); return Number.isNaN(+d) ? undefined : d.toISOString().slice(0, 10); };

/** Live canonical URLs for one host. Old slugs (aliases), drafts, Trash, future posts and previews are never listed. */
export async function sitemapUrls(db: D1Database, o: { origin: string; gameHost?: string; onGameHost: boolean; now?: number }): Promise<SitemapUrl[]> {
  const nowIso = new Date(o.now ?? Date.now()).toISOString();
  const [builds, posts, games] = await db.batch([
    db.prepare("SELECT slug, published_at FROM builds WHERE published_json IS NOT NULL AND deleted_at IS NULL ORDER BY slug"),
    db.prepare("SELECT slug, sites_json, published_at, publish_at FROM devlog WHERE status = 'published' AND deleted_at IS NULL AND slug IS NOT NULL AND (publish_at IS NULL OR publish_at <= ?) ORDER BY slug").bind(nowIso),
    db.prepare("SELECT slug, published_at FROM games WHERE published_json IS NOT NULL AND deleted_at IS NULL ORDER BY slug"),
  ]);
  const P = posts!.results as unknown as { slug: string; sites_json: string; published_at: number | null; publish_at: string | null }[];
  const G = games!.results as unknown as { slug: string; published_at: number | null }[];
  const B = builds!.results as unknown as { slug: string; published_at: number | null }[];
  const gameOnly = (p: { sites_json: string }) => { const s = list(p.sites_json); return s.includes("games") && !s.includes("main"); };
  if (o.onGameHost) {
    return [
      { loc: `${o.origin}/` },
      ...G.map((g) => ({ loc: `${o.origin}/${g.slug}`, lastmod: iso(g.published_at) })),
      ...P.filter(gameOnly).map((p) => ({ loc: `${o.origin}/devlog/${p.slug}`, lastmod: iso(p.publish_at ?? p.published_at) })),
    ];
  }
  const out: SitemapUrl[] = [
    ...FIXED_PAGES.map((p) => ({ loc: `${o.origin}${p.path}` })),
    ...B.map((b) => ({ loc: `${o.origin}/builds/${b.slug}`, lastmod: iso(b.published_at) })),
    ...P.filter((p) => list(p.sites_json).includes("main")).map((p) => ({ loc: `${o.origin}/devlog/${p.slug}`, lastmod: iso(p.publish_at ?? p.published_at) })),
  ];
  // No game host configured (local): the catalog lives on this host under /hub.
  if (!o.gameHost) {
    out.push({ loc: `${o.origin}/hub` }, ...G.map((g) => ({ loc: `${o.origin}/hub/${g.slug}`, lastmod: iso(g.published_at) })), ...P.filter(gameOnly).map((p) => ({ loc: `${o.origin}/hub/devlog/${p.slug}` })));
  }
  return out;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export function sitemapXml(urls: SitemapUrl[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${esc(u.loc)}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ""}</url>`).join("\n")}\n</urlset>\n`;
}

/* ---------- admin report ---------- */

export type SeoKind = "page" | "build" | "devlog" | "game";
export interface SeoIssue { level: "fix" | "check"; message: string }
export interface SeoRow {
  kind: SeoKind; id: string; name: string; live: boolean; indexable: boolean;
  title: string; titleSource: "override" | "default"; description: string; descriptionSource: "override" | "default" | "site";
  canonical: string | null; image: string | null; imageSource: "own" | "site" | "none"; host: string; aliases: string[]; edit: string; issues: SeoIssue[];
  /** The draft changes a search field that is not live yet. */
  pendingDraft: boolean;
}

const TITLE_MAX = 60, DESC_MIN = 50, DESC_MAX = 160;

function issuesFor(r: Pick<SeoRow, "title" | "description" | "imageSource" | "live">): SeoIssue[] {
  const out: SeoIssue[] = [];
  if (!r.live) return out;
  if (r.title.length > TITLE_MAX) out.push({ level: "check", message: `Title is ${r.title.length} characters; search results usually cut it near ${TITLE_MAX}.` });
  if (!r.description.trim()) out.push({ level: "fix", message: "No description: search engines will pick their own text." });
  else if (r.description.length > DESC_MAX) out.push({ level: "check", message: `Description is ${r.description.length} characters; aim for ${DESC_MIN} to ${DESC_MAX}.` });
  else if (r.description.length < DESC_MIN) out.push({ level: "check", message: `Description is short (${r.description.length} characters); aim for ${DESC_MIN} to ${DESC_MAX}.` });
  if (/\[[^\]]+\]/.test(r.title + " " + r.description)) out.push({ level: "fix", message: "Contains a [placeholder]." });
  if (r.imageSource === "none") out.push({ level: "check", message: "No social image: share cards show text only." });
  return out;
}

export async function seoReport(db: D1Database, o: { origin: string; gameHost?: string; now?: number }): Promise<{ rows: SeoRow[]; sitemap: { main: string; catalog: string | null }; robots: string[] }> {
  const nowIso = new Date(o.now ?? Date.now()).toISOString();
  const [settingsRows, pages, builds, posts, games, aliases] = await db.batch([
    db.prepare("SELECT key, draft_json, published_json FROM settings WHERE key IN ('seo', 'pageSeo')"),
    db.prepare("SELECT id, published_json IS NOT NULL AS live FROM pages"),
    db.prepare("SELECT id, slug, published_json, JSON_EXTRACT(draft_json, '$.meta.seoTitle.value') AS d_title, JSON_EXTRACT(draft_json, '$.meta.seoDescription.value') AS d_desc, JSON_EXTRACT(draft_json, '$.meta.title.value') AS d_name FROM builds WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT 500"),
    db.prepare("SELECT id, slug, status, title, excerpt, seo_title, seo_description, hero_media_id, sites_json, publish_at, draft_json IS NOT NULL AS staged, JSON_EXTRACT(draft_json, '$.seo_title') AS d_title, JSON_EXTRACT(draft_json, '$.seo_description') AS d_desc FROM devlog WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT 500"),
    db.prepare("SELECT id, slug, draft_json, published_json FROM games WHERE deleted_at IS NULL ORDER BY sort LIMIT 500"),
    db.prepare("SELECT owner_type, owner_id, slug FROM slug_aliases ORDER BY created_at DESC LIMIT 2000"),
  ]);
  const sRows = settingsRows!.results as unknown as { key: string; draft_json: string; published_json: string | null }[];
  const live = (k: "seo" | "pageSeo") => withDefaults(settingsDefaults[k], parse(sRows.find((r) => r.key === k)?.published_json, {})) as SiteSettings[typeof k];
  const draftOf = (k: "seo" | "pageSeo") => withDefaults(settingsDefaults[k], parse(sRows.find((r) => r.key === k)?.draft_json, {})) as SiteSettings[typeof k];
  const seo = live("seo") as SiteSettings["seo"];
  const pageSeo = live("pageSeo") as SiteSettings["pageSeo"];
  const pageSeoDraft = draftOf("pageSeo") as SiteSettings["pageSeo"];
  const base = mediaBase(undefined);
  const abs = (v: ImageValue | null | undefined) => (v?.mediaId && v.key ? `${o.origin}${fallbackSrc(base, v)}` : null);
  const siteImage = abs(seo.ogImage);
  const mainHost = (() => { try { return new URL(o.origin).host; } catch { return ""; } })();
  const catalogOrigin = o.gameHost ? `https://${o.gameHost}` : o.origin;
  const catalogPath = (slug = "") => (o.gameHost ? `/${slug}` : slug ? `/hub/${slug}` : "/hub");
  const al = new Map<string, string[]>();
  for (const a of aliases!.results as unknown as { owner_type: string; owner_id: string; slug: string }[]) al.set(`${a.owner_type}:${a.owner_id}`, [...(al.get(`${a.owner_type}:${a.owner_id}`) ?? []), a.slug]);
  const rows: SeoRow[] = [];
  const add = (r: Omit<SeoRow, "issues">) => rows.push({ ...r, issues: issuesFor(r) });

  const pageLive = new Set((pages!.results as unknown as { id: string; live: number }[]).filter((p) => p.live).map((p) => p.id));
  for (const p of FIXED_PAGES) {
    const ot = pageSeo[`${p.id}Title`].value.trim();
    const od = pageSeo[`${p.id}Description`].value.trim();
    const title = ot || (p.title ? `${p.title}, ${seo.title.value}` : seo.title.value);
    add({
      kind: "page", id: p.id, name: p.title || "Home", live: true, indexable: true, title, titleSource: ot ? "override" : "default",
      description: od || seo.description.value, descriptionSource: od ? "override" : "site", canonical: `${o.origin}${p.path}`, image: siteImage, imageSource: siteImage ? "site" : "none",
      host: mainHost, aliases: [], edit: `#page/${p.id}`,
      pendingDraft: pageSeoDraft[`${p.id}Title`].value !== pageSeo[`${p.id}Title`].value || pageSeoDraft[`${p.id}Description`].value !== pageSeo[`${p.id}Description`].value,
    });
    void pageLive;
  }
  for (const b of builds!.results as unknown as { id: string; slug: string; published_json: string | null; d_title: string | null; d_desc: string | null; d_name: string | null }[]) {
    const doc = parse<{ meta?: unknown }>(b.published_json, {});
    const meta = withDefaults(buildMetaDefaults(), doc.meta);
    const isLive = !!b.published_json;
    const ot = meta.seoTitle.value.trim();
    const od = meta.seoDescription.value.trim();
    const img = abs(meta.socialImage);
    add({
      kind: "build", id: b.id, name: isLive ? meta.title.value : b.d_name ?? b.slug, live: isLive, indexable: isLive,
      title: ot || `${meta.title.value}, ${seo.title.value}`, titleSource: ot ? "override" : "default",
      description: od || meta.summary.value, descriptionSource: od ? "override" : "default",
      canonical: isLive ? `${o.origin}/builds/${b.slug}` : null, image: img ?? siteImage, imageSource: img ? "own" : siteImage ? "site" : "none",
      host: mainHost, aliases: al.get(`build:${b.id}`) ?? [], edit: `#build/${b.id}`,
      pendingDraft: isLive && ((b.d_title ?? "") !== meta.seoTitle.value || (b.d_desc ?? "") !== meta.seoDescription.value),
    });
  }
  for (const p of posts!.results as unknown as { id: string; slug: string | null; status: string; title: string; excerpt: string; seo_title: string | null; seo_description: string | null; hero_media_id: string | null; sites_json: string; publish_at: string | null; staged: number; d_title: string | null; d_desc: string | null }[]) {
    const isLive = p.status === "published" && !!p.slug && (!p.publish_at || p.publish_at <= nowIso);
    const sites = list(p.sites_json);
    const gameOnly = !sites.includes("main");
    const canonical = isLive ? (gameOnly ? `${catalogOrigin}${o.gameHost ? "" : "/hub"}/devlog/${p.slug}` : `${o.origin}/devlog/${p.slug}`) : null;
    const img = abs(parse<ImageValue | null>(p.hero_media_id, null));
    add({
      kind: "devlog", id: p.id, name: p.title || "Untitled post", live: isLive, indexable: isLive,
      title: (p.seo_title?.trim() || p.title) + (gameOnly ? "" : `, ${seo.title.value}`), titleSource: p.seo_title?.trim() ? "override" : "default",
      description: p.seo_description?.trim() || p.excerpt, descriptionSource: p.seo_description?.trim() ? "override" : "default",
      canonical, image: img ?? siteImage, imageSource: img ? "own" : siteImage ? "site" : "none",
      host: gameOnly ? (o.gameHost ?? mainHost) : mainHost, aliases: al.get(`devlog:${p.id}`) ?? [], edit: `#entry/${p.id}`,
      pendingDraft: !!p.staged && ((p.d_title ?? "") !== (p.seo_title ?? "") || (p.d_desc ?? "") !== (p.seo_description ?? "")),
    });
  }
  for (const g of games!.results as unknown as { id: string; slug: string; draft_json: string; published_json: string | null }[]) {
    const isLive = !!g.published_json;
    const d = gameDocFromJson(g.published_json ?? g.draft_json, g.slug);
    const draft = gameDocFromJson(g.draft_json, g.slug);
    const ot = d.game.seoTitle.value.trim();
    const od = d.game.seoDescription.value.trim();
    const img = abs(d.game.cover as ImageValue);
    add({
      kind: "game", id: g.id, name: d.game.name.value || g.slug, live: isLive, indexable: isLive,
      title: ot || d.game.name.value, titleSource: ot ? "override" : "default",
      description: od || d.game.tagline.value, descriptionSource: od ? "override" : "default",
      canonical: isLive ? `${catalogOrigin}${catalogPath(g.slug)}` : null, image: img, imageSource: img ? "own" : "none",
      host: o.gameHost ?? mainHost, aliases: al.get(`game:${g.id}`) ?? [], edit: `#game/${g.id}`,
      pendingDraft: isLive && (draft.game.seoTitle.value !== d.game.seoTitle.value || draft.game.seoDescription.value !== d.game.seoDescription.value),
    });
  }
  // Duplicate live titles (per host) are a local, checkable problem.
  const byTitle = new Map<string, SeoRow[]>();
  for (const r of rows.filter((x) => x.live)) byTitle.set(`${r.host}|${r.title.toLowerCase()}`, [...(byTitle.get(`${r.host}|${r.title.toLowerCase()}`) ?? []), r]);
  for (const group of byTitle.values()) if (group.length > 1) for (const r of group) r.issues.push({ level: "check", message: `Same title as ${group.length - 1} other live page${group.length > 2 ? "s" : ""} on this host.` });
  return {
    rows,
    sitemap: { main: `${o.origin}/sitemap.xml`, catalog: o.gameHost ? `https://${o.gameHost}/sitemap.xml` : null },
    robots: [`${o.origin}/robots.txt`, ...(o.gameHost ? [`https://${o.gameHost}/robots.txt`] : [])],
  };
}
