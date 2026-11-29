/** Game hub data (public pages and admin API share these row mappers). */
import { gameDefaults, hubDefaults, type GameDoc, type HubCopy } from "./game-fields";
import { withDefaults } from "./fields";
import { settingsFromRows } from "./db";
import type { SiteSettings } from "./settings";
import { listPosts, type PublicPost } from "./posts";
import type { Mode } from "./types";

export const HUB_KEY = "games_hub";

export interface GameRow { id: string; slug: string; draft_json: string; published_json: string | null; sort: number; updated_at: number; published_at: number | null }
export interface GameRecord extends GameDoc { id: string; sort: number; updatedAt: number; publishedAt: number | null }

function parse<T>(s: string | null | undefined, fb: T): T {
  if (!s) return fb;
  try { return JSON.parse(s) as T; } catch { return fb; }
}

export function gameDocFromJson(json: string | null | undefined, slugFallback: string): GameDoc {
  const d = parse<Partial<GameDoc>>(json, {});
  return { slug: d.slug ?? slugFallback, game: withDefaults(gameDefaults(), d.game) };
}

export function gameFromRow(r: GameRow, mode: Mode): GameRecord | null {
  const json = mode === "draft" ? r.draft_json : r.published_json;
  if (!json) return null;
  return { ...gameDocFromJson(json, r.slug), id: r.id, sort: r.sort, updatedAt: r.updated_at, publishedAt: r.published_at };
}

export function hubFromJson(json: string | null | undefined): HubCopy {
  return withDefaults(hubDefaults, parse(json, {}));
}

export interface HubData { settings: SiteSettings; hub: HubCopy; games: GameRecord[] }

/** One batch for a hub page: site settings (for the layout), hub copy, games in hub order. */
export async function loadHub(db: D1Database, mode: Mode): Promise<HubData> {
  const [settingsRes, gamesRes, hubRes] = await db.batch([
    db.prepare("SELECT key, draft_json, published_json FROM settings"),
    db.prepare("SELECT id, slug, draft_json, published_json, sort, updated_at, published_at FROM games WHERE deleted_at IS NULL ORDER BY sort ASC, id ASC"),
    db.prepare("SELECT draft_json, published_json FROM settings WHERE key = ?").bind(HUB_KEY),
  ]);
  const settings = settingsFromRows((settingsRes?.results ?? []) as { key: string; draft_json: string; published_json: string | null }[], mode);
  const hubRow = hubRes?.results[0] as { draft_json: string; published_json: string | null } | undefined;
  const hub = hubFromJson(mode === "draft" ? hubRow?.draft_json : hubRow?.published_json);
  const games = ((gamesRes?.results ?? []) as unknown as GameRow[]).map((r) => gameFromRow(r, mode)).filter((g): g is GameRecord => g !== null);
  return { settings, hub, games };
}

/** Today's hub lead: the first Featured game in manual order, else the first game (src/pages/hub/index.astro). */
export function leadOf<T extends { id: string; featured: boolean }>(items: T[]): string | null {
  return (items.find((g) => g.featured) ?? items[0])?.id ?? null;
}

/**
 * Ranking for future catalog consumers (josefyang-catalog/1): priority (higher first, 0 = neutral), then manual order,
 * then id. With every priority neutral this is exactly the manual order, so the legacy grid is unchanged.
 */
export function rankGames<T extends { id: string; priority: number; order: number }>(items: T[]): T[] {
  return [...items].sort((a, b) => b.priority - a.priority || a.order - b.order || a.id.localeCompare(b.id));
}

/** Public URL of the catalog or one game: the game host, or the local /hub routes without GAME_HOST (src/lib/game-host.ts). */
export function hubUrl(gameHost: string | undefined, origin: string, slug?: string): string {
  const base = gameHost ? `https://${gameHost}` : origin;
  const path = gameHost ? (slug ? `/${slug}` : "/") : (slug ? `/hub/${slug}` : "/hub");
  return base + path;
}

/** Links inside hub pages: relative to the host the visitor is on. */
export function hubPath(gameHost: string | undefined, host: string, slug?: string): string {
  const onGameHost = !!gameHost && host === gameHost;
  if (onGameHost) return slug ? `/${slug}` : "/";
  return gameHost ? hubUrl(gameHost, "", slug) : (slug ? `/hub/${slug}` : "/hub");
}

export function stepLines(text: string): string[] {
  return text.split("\n").map((l) => l.trim()).filter(Boolean);
}

export function isPlayUrl(u: string): boolean {
  return /^https:\/\//.test(u);
}

/* ---------- devlog posts (src/core/posts.ts) ---------- */

/** Latest devlogs for the hub (all games) or one game. A failing feed never breaks the page. */
export async function hubPosts(db: D1Database, mode: Mode, o: { game?: string; limit: number; gameHost?: string; siteUrl?: string }): Promise<PublicPost[]> {
  try {
    return await listPosts(db, { mode, site: "games", game: o.game, limit: o.limit, gameHost: o.gameHost, siteUrl: o.siteUrl, mediaBase: mode === "draft" ? "/preview/media" : undefined });
  } catch (e) {
    console.error("[games] listPosts failed", e);
    return [];
  }
}
