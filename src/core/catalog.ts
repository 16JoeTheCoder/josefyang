/**
 * Published catalog provider (contract `josefyang-catalog/1`, docs/CATALOG-CONTRACT.md). Read-only, published games only.
 * Summary = one lean JSON projection query (no description, screenshots or trailer); detail = one row plus ≤ 5 updates.
 * Nothing private leaves here: no drafts, emails, media ids or storage internals beyond the public media URL itself.
 */
import { gameDefaults } from "./game-fields";
import { hubUrl, isPlayUrl, leadOf, rankGames } from "./games";
import { listPosts } from "./posts";

export const CATALOG_FORMAT = "josefyang-catalog/1";
export const CATALOG_MAX_AGE = 60;
export const CATALOG_LIMIT = 100;

export interface CatalogImage { src: string; srcset: string; w: number | null; h: number | null; alt: string }
export interface CatalogSummary {
  id: string; slug: string; url: string; detail: string; title: string; tagline: string;
  status: "development" | "playable" | "released"; featured: boolean; priority: number; order: number;
  launchUrl: string | null; playLabel: string; platforms: { browser: boolean; android: boolean; ios: boolean }; genres: string[];
  icon: CatalogImage | null; cover: CatalogImage | null; publishedAt: string | null; updatedAt: string | null;
}
export interface CatalogDetail extends CatalogSummary {
  description: string; releaseNotes: string; screenshots: { image: CatalogImage; caption: string }[];
  trailer: { src: string; alt: string; poster: CatalogImage | null } | null; seo: { title: string; description: string };
  updates: { title: string; url: string; date: string; excerpt: string }[]; updatesFeed: string;
}

interface Img { mediaId?: string | null; key?: string; widths?: number[]; original?: string; w?: number; h?: number; alt?: string }
const text = (v: unknown) => (v && typeof v === "object" && "value" in v ? String((v as { value: unknown }).value ?? "") : "");
const parse = <T>(s: string | null | undefined, fb: T): T => { if (!s) return fb; try { return JSON.parse(s) as T; } catch { return fb; } };

export function image(base: string, v: Img | null | undefined): CatalogImage | null {
  if (!v?.mediaId || !v.key || !/^m\/[a-z0-9]+$/.test(v.key)) return null;
  const ws = [...(v.widths ?? [])].sort((a, b) => a - b);
  const pick = ws.filter((w) => w <= 1600).at(-1) ?? ws[0];
  const src = pick ? `${base}/${v.key}/${pick}.webp` : `${base}/${v.key}/${v.original ?? "orig"}`;
  return { src, srcset: ws.map((w) => `${base}/${v.key}/${w}.webp ${w}w`).join(", "), w: v.w ?? null, h: v.h ?? null, alt: v.alt ?? "" };
}

/** Only an absolute https URL with a real host is a launch URL. */
export function launchUrl(u: unknown): string | null {
  if (typeof u !== "string" || !isPlayUrl(u)) return null;
  try { const p = new URL(u); return p.protocol === "https:" && p.hostname.includes(".") ? p.href : null; } catch { return null; }
}

export interface CatalogEnv { siteOrigin: string; mediaBase: string; gameHost?: string; apiOrigin: string }

const SUMMARY_SQL = `SELECT id, slug, sort, published_at, json_object(
    'name', json(COALESCE(json_extract(published_json, '$.game.name'), 'null')), 'tagline', json(COALESCE(json_extract(published_json, '$.game.tagline'), 'null')),
    'url', json_extract(published_json, '$.game.url'), 'status', json_extract(published_json, '$.game.status'),
    'platforms', json(COALESCE(json_extract(published_json, '$.game.platforms'), 'null')), 'genres', json(COALESCE(json_extract(published_json, '$.game.genres'), 'null')),
    'playLabel', json(COALESCE(json_extract(published_json, '$.game.playLabel'), 'null')), 'featured', json_extract(published_json, '$.game.featured'),
    'priority', json_extract(published_json, '$.game.priority'),
    'icon', json(COALESCE(json_extract(published_json, '$.game.icon'), 'null')), 'cover', json(COALESCE(json_extract(published_json, '$.game.cover'), 'null'))) AS card
  FROM games WHERE deleted_at IS NULL AND published_json IS NOT NULL`;

type Card = { name?: unknown; tagline?: unknown; url?: string; status?: string; platforms?: Record<string, boolean> | string; genres?: { name: { value: string } }[] | string; playLabel?: unknown; featured?: unknown; priority?: number; icon?: Img | string; cover?: Img | string };
const obj = <T>(v: T | string | undefined, fb: T): T => (typeof v === "string" ? parse(v, fb) : v ?? fb);

function summary(e: CatalogEnv, r: { id: string; slug: string; published_at: number | null }, raw: Card, order: number): CatalogSummary {
  // Older published docs lack newer fields: fill them the same way the hub pages do (withDefaults).
  const d = gameDefaults() as unknown as Card;
  const c = Object.fromEntries(Object.keys(d).map((k) => [k, (raw as Record<string, unknown>)[k] ?? (d as Record<string, unknown>)[k]])) as Card;
  const p = obj<Record<string, boolean>>(c.platforms, {});
  const status = c.status === "playable" || c.status === "released" ? c.status : "development";
  const at = r.published_at ? new Date(r.published_at).toISOString() : null;
  return {
    id: r.id, slug: r.slug, url: hubUrl(e.gameHost, e.siteOrigin, r.slug), detail: `${e.apiOrigin}/api/public/v1/catalog/${r.slug}`,
    title: text(c.name), tagline: text(c.tagline), status, featured: c.featured === true || c.featured === 1,
    priority: Math.max(-2, Math.min(2, Math.round(Number(c.priority ?? 0)) || 0)), order,
    launchUrl: launchUrl(c.url), playLabel: text(c.playLabel) || "Play",
    platforms: { browser: !!p.browser, android: !!p.android, ios: !!p.ios },
    genres: obj<{ name: { value: string } }[]>(c.genres, []).map((g) => g?.name?.value ?? "").filter(Boolean).slice(0, 3),
    icon: image(e.mediaBase, obj<Img | null>(c.icon, null)), cover: image(e.mediaBase, obj<Img | null>(c.cover, null)),
    publishedAt: at, updatedAt: at,
  };
}

export async function catalogList(db: D1Database, e: CatalogEnv, limit = CATALOG_LIMIT) {
  const rows = (await db.prepare(`${SUMMARY_SQL} ORDER BY sort, id LIMIT ?`).bind(limit).all<{ id: string; slug: string; sort: number; published_at: number | null; card: string }>()).results ?? [];
  const items = rows.map((r, i) => summary(e, r, parse<Card>(r.card, {}), i + 1));
  return {
    format: CATALOG_FORMAT,
    // Today's hub: lead = first Featured in manual order (else first); grid = manual order without the lead.
    lead: leadOf(items),
    order: items.map((x) => x.id),
    // For future catalogs: priority (higher first), then manual order, then id. Neutral priorities = manual order.
    ranked: rankGames(items).map((x) => x.id),
    items,
  };
}

export async function catalogDetail(db: D1Database, e: CatalogEnv, slug: string): Promise<CatalogDetail | null> {
  const r = await db.prepare("SELECT id, slug, sort, published_at, published_json FROM games WHERE slug = ? AND deleted_at IS NULL AND published_json IS NOT NULL LIMIT 1")
    .bind(slug).first<{ id: string; slug: string; sort: number; published_at: number | null; published_json: string }>();
  if (!r) return null;
  const pos = await db.prepare("SELECT COUNT(*) AS n FROM games WHERE deleted_at IS NULL AND published_json IS NOT NULL AND (sort < ? OR (sort = ? AND id < ?))")
    .bind(r.sort, r.sort, r.id).first<{ n: number }>();
  const g = parse<{ game?: Record<string, unknown> }>(r.published_json, {}).game ?? {};
  const base = summary(e, r, g as Card, (pos?.n ?? 0) + 1);
  const trailer = g.trailer as Img | undefined;
  const posts = await listPosts(db, { mode: "published", site: "games", game: r.slug, limit: 5, mediaBase: e.mediaBase, siteUrl: e.siteOrigin, gameHost: e.gameHost }).catch(() => []);
  return {
    ...base,
    description: text(g.description), releaseNotes: text(g.releaseNotes),
    screenshots: ((g.screenshots ?? []) as { image?: Img; caption?: unknown }[]).flatMap((s) => { const im = image(e.mediaBase, s.image); return im ? [{ image: im, caption: text(s.caption) }] : []; }),
    trailer: trailer?.mediaId && trailer.key && trailer.original ? { src: `${e.mediaBase}/${trailer.key}/${trailer.original}`, alt: trailer.alt ?? "", poster: image(e.mediaBase, g.trailerPoster as Img) } : null,
    seo: { title: text(g.seoTitle) || base.title, description: text(g.seoDescription) || base.tagline },
    updates: posts.map((p) => ({ title: p.title, url: p.url, date: p.date, excerpt: p.excerpt })),
    updatesFeed: `${e.apiOrigin}/api/public/v1/posts?site=games&game=${encodeURIComponent(r.slug)}`,
  };
}

/** Weak ETag over the body without its generation time, so an unchanged catalog revalidates with 304. */
export async function etagFor(body: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(body));
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return `W/"${[...h.slice(0, 12)].map((x) => x.toString(16).padStart(2, "0")).join("")}"`;
}
