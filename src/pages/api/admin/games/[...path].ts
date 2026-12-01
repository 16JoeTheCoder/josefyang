/**
 * Admin API for the game hub (docs/GAME-CONTRACT.md). Lives under /api/admin/*, so the middleware already enforces the
 * Access JWT check plus Origin and Content-Type rules. The small json/fail/body helpers are copied from the main router on purpose.
 */
import type { APIContext, APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { purgeAffected } from "../../../../core/purge";
import { fieldsToZod, mediaRefs, publishProblems, type Problem } from "../../../../core/fields";
import { gameDefaults, gameFields, hubFields, type GameDoc } from "../../../../core/game-fields";
import { HUB_KEY, gameDocFromJson, hubFromJson, hubUrl, leadOf, rankGames, type GameRow } from "../../../../core/games";
import { draftUsage, guardFor } from "../../../../core/guard";
import { gameLive } from "../../../../core/publishing";
import { capture, isUnique, offlineStmts, restoreTrashed, scheduleBody, STALE } from "../../../../core/lifecycle";
import { scheduleOut, type ScheduleRow } from "../../../../core/schedule";
import { slugify } from "../../../../lib/dates";

type Ctx = APIContext;
const db = () => env.DB;
const now = () => Date.now();
const uid = () => crypto.randomUUID();

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
const fail = (status: number, error: string, extra: Record<string, unknown> = {}) => json({ error, ...extra }, status);

async function body<T extends z.ZodType>(ctx: Ctx, schema: T): Promise<z.infer<T> | Response> {
  let raw: unknown;
  try { raw = await ctx.request.json(); } catch { return fail(400, "Body must be JSON"); }
  const res = schema.safeParse(raw);
  if (!res.success) return fail(400, `${res.error.issues[0]?.path.join(".")} ${res.error.issues[0]?.message}`);
  return res.data;
}
const isResp = (x: unknown): x is Response => x instanceof Response;
async function optBody<T extends z.ZodType>(ctx: Ctx, schema: T): Promise<z.infer<T> | Response> {
  let raw: unknown = {};
  try { const text = await ctx.request.text(); if (text.trim()) raw = JSON.parse(text); } catch { return fail(400, "Body must be JSON"); }
  const res = schema.safeParse(raw);
  if (!res.success) return fail(400, `${res.error.issues[0]?.path.join(".")} ${res.error.issues[0]?.message}`);
  return res.data;
}

/** Slugs the game host cannot serve at its root (they are real routes or asset folders). */
const RESERVED = new Set(["games", "game", "hub", "api", "admin", "media", "fonts", "preview", "favicon", "robots", "_astro", "devlog"]);
const slugSchema = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, numbers and dashes").max(60)
  .refine((s) => !RESERVED.has(s), "That address is reserved");
const docSchema = z.object({ slug: slugSchema, game: fieldsToZod(gameFields) });
const hubSchema = fieldsToZod(hubFields);

/* ---------- helpers ---------- */

/** Problems that block publishing: over-long text, images without alt text, and an unusable game address. */
function gameProblems(doc: GameDoc): Problem[] {
  const g = doc.game;
  const out = publishProblems(gameFields, g, "game");
  if (!g.name.value.trim()) out.push({ path: "game.name", label: "Game name", message: "Give the game a name." });
  if (g.url && !/^https:\/\/[^\s/]+\.[^\s/]+/.test(g.url)) out.push({ path: "game.url", label: "Game address", message: "Must be the game's own https:// address." });
  if (!g.url && g.status !== "development") out.push({ path: "game.url", label: "Game address", message: "Add the game's address before marking it Playable or Released." });
  if (g.trailer.mediaId && !g.trailerPoster.mediaId) out.push({ path: "game.trailerPoster", label: "Trailer poster", message: "Add a poster image for the trailer." });
  return out;
}

/** After a live change: drop the cached catalog pages (bounded, incl. an old address) and the main journey; no warming. */
function purge(ctx: Ctx, extraSlugs: string[] = []) {
  if (env.CACHE_PAGES !== "1") return;
  ctx.locals.cfContext.waitUntil((async () => {
    const rows = await db().prepare("SELECT slug FROM games WHERE published_json IS NOT NULL AND deleted_at IS NULL").all<{ slug: string }>();
    const slugs = [...new Set([...extraSlugs, ...rows.results.map((r) => r.slug)])];
    await purgeAffected(ctx.url.origin, env.GAME_HOST, [], slugs);
  })());
}

/* ---------- games ---------- */

type Row = GameRow & { live_gen: number; draft_sort: number | null };

function out(r: Row, schedule: unknown = null) {
  const d = gameDocFromJson(r.draft_json, r.slug);
  return {
    id: r.id, slug: d.slug, game: d.game, sort: r.sort, draftSort: r.draft_sort ?? r.sort, updatedAt: r.updated_at, publishedAt: r.published_at,
    dirty: r.draft_json !== r.published_json, liveSlug: r.published_json ? r.slug : null, liveGen: r.live_gen ?? 0, schedule,
    previewUrl: `/preview/hub/${d.slug}`, liveUrl: r.published_json ? hubUrl(env.GAME_HOST || undefined, new URL(env.SITE_URL || "https://josefyang.com").origin, r.slug) : null,
  };
}

const getRow = (id: string) => db().prepare("SELECT * FROM games WHERE id = ? AND deleted_at IS NULL").bind(id).first<Row>();

async function pending() {
  const r = await db().prepare("SELECT * FROM schedules WHERE owner_type = 'game' AND state = 'pending'").all<ScheduleRow>();
  return new Map((r.results ?? []).map((x) => [x.owner_id, scheduleOut(x)]));
}

async function list() {
  const [res, p] = await Promise.all([db().prepare("SELECT * FROM games WHERE deleted_at IS NULL ORDER BY COALESCE(draft_sort, sort) ASC, id ASC").all<Row>(), pending()]);
  return json(res.results.map((r) => out(r, p.get(r.id) ?? null)));
}

async function create(ctx: Ctx) {
  const b = await body(ctx, z.object({ name: z.string().trim().min(1).max(32) }));
  if (isResp(b)) return b;
  let slug = slugify(b.name) || "game";
  if (RESERVED.has(slug)) slug = `${slug}-game`;
  const taken = await db().prepare("SELECT slug FROM games WHERE slug LIKE ?").bind(`${slug}%`).all<{ slug: string }>();
  if (taken.results.some((r) => r.slug === slug)) slug = `${slug}-${taken.results.length + 1}`;
  const max = await db().prepare("SELECT COALESCE(MAX(MAX(sort), MAX(COALESCE(draft_sort, 0))), 0) AS m FROM games WHERE deleted_at IS NULL").first<{ m: number }>();
  const doc: GameDoc = { slug, game: { ...gameDefaults(b.name), name: { value: b.name } } };
  const id = uid();
  const pos = (max?.m ?? 0) + 1;
  await db().prepare("INSERT INTO games (id, slug, draft_json, sort, draft_sort, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(id, slug, JSON.stringify(doc), pos, pos, now()).run();
  return json({ id, slug }, 201);
}

async function save(ctx: Ctx, id: string) {
  const b = await body(ctx, z.object({ doc: docSchema, updatedAt: z.number() }));
  if (isResp(b)) return b;
  const row = await getRow(id);
  if (!row) return fail(404, "Game not found");
  if (row.updated_at !== b.updatedAt) return fail(409, "Changed in another tab. Reload?");
  const clash = await db().prepare("SELECT id FROM games WHERE slug = ? AND id != ?").bind(b.doc.slug, id).first();
  if (clash) return fail(422, "Another game already uses this address");
  const doc = b.doc as unknown as GameDoc;
  const t = Math.max(now(), row.updated_at + 1);
  const token = uid();
  const g = guardFor("game", id, token);
  const [res] = await db().batch([
    db().prepare("UPDATE games SET draft_json = ?, updated_at = ?, save_token = ? WHERE id = ? AND updated_at = ? AND deleted_at IS NULL").bind(JSON.stringify(doc), t, token, id, row.updated_at),
    ...draftUsage(db(), g, "game", id, mediaRefs(gameFields, doc.game, "game")),
  ]);
  if (!res?.meta.changes) return fail(409, "Changed in another tab. Reload?");
  return json({ updatedAt: t, problems: gameProblems(doc) });
}

/** Exact bytes that would go live for this row's draft (validated against the schema), or an error response. */
async function publishBytes(row: Row) {
  const raw = gameDocFromJson(row.draft_json, row.slug);
  const v = docSchema.safeParse(raw);
  if (!v.success) return fail(422, `${v.error.issues[0]?.path.join(".")} ${v.error.issues[0]?.message}`);
  const doc = v.data as unknown as GameDoc;
  const problems = gameProblems(doc);
  if (problems.length) return fail(422, "Fix these before publishing", { problems });
  const clash = await db().prepare("SELECT id FROM games WHERE slug = ? AND id != ?").bind(doc.slug, row.id).first();
  if (clash) return fail(422, "Another game already uses this address");
  return { doc, bytes: JSON.stringify(doc) };
}

async function publish(ctx: Ctx, id: string) {
  const b = await optBody(ctx, z.object({ updatedAt: z.number().optional() }));
  if (isResp(b)) return b;
  const row = await getRow(id);
  if (!row) return fail(404, "Game not found");
  if (b.updatedAt !== undefined && b.updatedAt !== row.updated_at) return fail(409, STALE);
  const ready = await publishBytes(row);
  if (isResp(ready)) return ready;
  const t = now();
  const oldLive = row.published_json ? row.slug : null;
  let res: D1Result | undefined;
  try {
    [res] = await db().batch(gameLive(db(), { id, bytes: ready.bytes, at: t, token: uid(), cas: { sql: "AND updated_at = ?", binds: [row.updated_at] }, writeDraft: true, oldLive, reason: "publish", cancel: "replaced by a manual publish" }));
  } catch (e) { if (isUnique(e)) return fail(422, "Another game already uses this address"); throw e; }
  if (!res?.meta.changes) return fail(409, STALE);
  purge(ctx, oldLive && oldLive !== ready.doc.slug ? [oldLive] : []);
  return json({ publishedAt: t, slug: ready.doc.slug });
}

async function unpublish(ctx: Ctx, id: string) {
  const row = await getRow(id);
  if (!row) return fail(404, "Game not found");
  const res = await db().batch(offlineStmts(db(), "games", "game", id, row.live_gen ?? 0, uid(), now(), false));
  if (!res[1]?.meta.changes && row.published_json) return fail(409, STALE);
  purge(ctx, [row.slug]);
  return json({ ok: true });
}

async function remove(ctx: Ctx, id: string) {
  const row = await getRow(id);
  if (!row) return fail(404, "Game not found");
  const res = await db().batch(offlineStmts(db(), "games", "game", id, row.live_gen ?? 0, uid(), now(), true));
  if (!res[2]?.meta.changes) return fail(409, STALE);
  purge(ctx, [row.slug]);
  return json({ ok: true, trashed: true });
}

async function schedule(ctx: Ctx, id: string) {
  const b = await body(ctx, scheduleBody);
  if (isResp(b)) return b;
  const row = await getRow(id);
  if (!row) return fail(404, "Game not found");
  if (row.updated_at !== b.updatedAt) return fail(409, STALE);
  const ready = await publishBytes(row);
  if (isResp(ready)) return ready;
  return capture(db(), "game", id, row.updated_at, row.live_gen ?? 0, ready.bytes, mediaRefs(gameFields, ready.doc.game, "game"), b);
}

/** Release Review for a game: the reviewed revision, blockers, the catalog/journey destinations and the live state. */
async function review(ctx: Ctx, id: string) {
  const row = await getRow(id);
  if (!row) return fail(404, "Game not found");
  const ready = await publishBytes(row);
  let blocking: Problem[] = [];
  if (ready instanceof Response) {
    const j = await ready.clone().json().catch(() => ({})) as { error?: string; problems?: Problem[] };
    blocking = j.problems?.length ? j.problems : [{ path: "", label: "Game", message: j.error ?? "Can't be released" }];
  }
  const d = gameDocFromJson(row.draft_json, row.slug);
  const origin = ctx.url.origin;
  const detail = hubUrl(env.GAME_HOST || undefined, origin, d.slug);
  const host = (u: string) => { try { return new URL(u, origin).host; } catch { return ""; } };
  const p = (await pending()).get(id) ?? null;
  const liveUrl = row.published_json ? hubUrl(env.GAME_HOST || undefined, origin, row.slug) : null;
  return json({
    owner: "game", id, title: d.game.name.value || d.slug, revision: row.updated_at, blocking,
    live: { isLive: !!row.published_json, publishedAt: row.published_at, url: liveUrl },
    destinations: [
      { label: "Game detail (player catalog)", url: detail, host: host(detail) },
      { label: "Player catalog list", url: hubUrl(env.GAME_HOST || undefined, origin), host: host(hubUrl(env.GAME_HOST || undefined, origin)) },
      { label: "Catalog provider (josefyang-catalog/1)", url: `${origin}/api/public/v1/catalog/${d.slug}`, host: host(origin) },
    ],
    preview: `/preview/hub/${d.slug}`,
    slugChange: row.published_json && row.slug !== d.slug ? { from: row.slug, to: d.slug } : null,
    schedule: p, tz: "Asia/Jakarta",
    notes: [
      "The main Games journey (/games) is a Pages layout; it changes only when you publish that page.",
      "Catalog order is staged: Publish order makes the new order live.",
      ...(row.published_json && row.slug !== d.slug ? [`The old address /${row.slug} will redirect to the new one.`] : []),
    ],
  });
}

/* ---------- staged catalog order (games.sort = live order, draft_sort = editor order) ---------- */

async function getOrder() {
  const [o, draft, live] = await db().batch([
    db().prepare("SELECT rev, published_rev FROM catalog_order WHERE id = 'games'"),
    db().prepare("SELECT id FROM games WHERE deleted_at IS NULL ORDER BY COALESCE(draft_sort, sort), id"),
    db().prepare("SELECT id FROM games WHERE deleted_at IS NULL AND published_json IS NOT NULL ORDER BY sort, id"),
  ]);
  const r = (o?.results[0] ?? { rev: 1, published_rev: 1 }) as { rev: number; published_rev: number };
  return { rev: r.rev, publishedRev: r.published_rev, draft: (draft?.results ?? []).map((x) => (x as { id: string }).id), live: (live?.results ?? []).map((x) => (x as { id: string }).id) };
}

async function order(ctx: Ctx) {
  const b = await body(ctx, z.object({ ids: z.array(z.string().max(64)).max(200), rev: z.number().int().optional() }));
  if (isResp(b)) return b;
  const cur = await getOrder();
  const rev = b.rev ?? cur.rev;
  const token = uid();
  const t = now();
  const owns = "EXISTS (SELECT 1 FROM catalog_order WHERE id = 'games' AND token = ?)";
  const [res] = await db().batch([
    db().prepare("UPDATE catalog_order SET rev = rev + 1, token = ?, updated_at = ? WHERE id = 'games' AND rev = ?").bind(token, t, rev),
    ...b.ids.map((id, i) => db().prepare(`UPDATE games SET draft_sort = ? WHERE id = ? AND deleted_at IS NULL AND ${owns}`).bind(i + 1, id, token)),
  ]);
  if (!res?.meta.changes) return fail(409, "Someone changed the order meanwhile. Reload the list.");
  return json({ rev: rev + 1 });
}

async function publishOrder(ctx: Ctx) {
  const b = await optBody(ctx, z.object({ rev: z.number().int().optional() }));
  if (isResp(b)) return b;
  const cur = await getOrder();
  const rev = b.rev ?? cur.rev;
  const token = uid();
  const t = now();
  const [res] = await db().batch([
    db().prepare("UPDATE catalog_order SET published_rev = rev, published_at = ?, token = ? WHERE id = 'games' AND rev = ?").bind(t, token, rev),
    db().prepare("UPDATE games SET sort = draft_sort WHERE deleted_at IS NULL AND draft_sort IS NOT NULL AND EXISTS (SELECT 1 FROM catalog_order WHERE id = 'games' AND token = ?)").bind(token),
  ]);
  if (!res?.meta.changes) return fail(409, "The order changed after you looked at it. Reload, then publish the order.");
  purge(ctx);
  return json({ publishedRev: rev });
}

/** How a future catalog would rank published games (priority, then manual order, then id), next to today's lead rule. */
async function ranking() {
  const rows = (await db().prepare("SELECT id, slug, published_json, sort FROM games WHERE deleted_at IS NULL AND published_json IS NOT NULL ORDER BY sort, id").all<{ id: string; slug: string; published_json: string; sort: number }>()).results ?? [];
  const items = rows.map((r, i) => { const d = gameDocFromJson(r.published_json, r.slug); return { id: r.id, name: d.game.name.value, priority: d.game.priority ?? 0, featured: !!d.game.featured, order: i + 1 }; });
  return json({ lead: leadOf(items), legacyOrder: items.map((x) => x.id), ranked: rankGames(items) });
}

/* ---------- hub copy (settings row "games_hub") ---------- */

async function getHub() {
  const r = await db().prepare("SELECT draft_json, published_json, updated_at FROM settings WHERE key = ?").bind(HUB_KEY)
    .first<{ draft_json: string; published_json: string | null; updated_at: number }>();
  return json({ value: hubFromJson(r?.draft_json), updatedAt: r?.updated_at ?? 0, dirty: !r || r.draft_json !== r.published_json });
}

async function saveHub(ctx: Ctx) {
  const b = await body(ctx, z.object({ value: z.unknown(), updatedAt: z.number() }));
  if (isResp(b)) return b;
  const v = hubSchema.safeParse(hubFromJson(JSON.stringify(b.value)));
  if (!v.success) return fail(422, `${v.error.issues[0]?.path.join(".")} ${v.error.issues[0]?.message}`);
  const row = await db().prepare("SELECT updated_at FROM settings WHERE key = ?").bind(HUB_KEY).first<{ updated_at: number }>();
  if ((row?.updated_at ?? 0) !== b.updatedAt) return fail(409, "Changed in another tab. Reload?");
  const t = Math.max(now(), b.updatedAt + 1);
  const res = row
    ? await db().prepare("UPDATE settings SET draft_json = ?, updated_at = ? WHERE key = ? AND updated_at = ?").bind(JSON.stringify(v.data), t, HUB_KEY, b.updatedAt).run()
    : await db().prepare("INSERT INTO settings (key, draft_json, updated_at) SELECT ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM settings WHERE key = ?)").bind(HUB_KEY, JSON.stringify(v.data), t, HUB_KEY).run();
  if (!res.meta.changes) return fail(409, "Changed in another tab. Reload?");
  return json({ updatedAt: t, problems: publishProblems(hubFields, v.data, "hub") });
}

async function publishHub(ctx: Ctx) {
  const r = await db().prepare("SELECT draft_json, updated_at FROM settings WHERE key = ?").bind(HUB_KEY).first<{ draft_json: string; updated_at: number }>();
  const value = hubFromJson(r?.draft_json);
  const problems = publishProblems(hubFields, value, "hub");
  if (problems.length) return fail(422, "Fix these before publishing", { problems });
  const t = now();
  await db().prepare("INSERT INTO settings (key, draft_json, published_json, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET published_json = excluded.draft_json")
    .bind(HUB_KEY, JSON.stringify(value), JSON.stringify(value), r?.updated_at ?? t).run();
  purge(ctx);
  return json({ publishedAt: t });
}

/* ---------- router ---------- */

type Handler = (ctx: Ctx, m: RegExpMatchArray) => Promise<Response> | Response;
const routes: [string, RegExp, Handler][] = [
  ["GET", /^hub$/, () => getHub()],
  ["PATCH", /^hub$/, (c) => saveHub(c)],
  ["POST", /^hub\/publish$/, (c) => publishHub(c)],
  ["GET", /^order$/, async () => json(await getOrder())],
  ["POST", /^order$/, (c) => order(c)],
  ["POST", /^order\/publish$/, (c) => publishOrder(c)],
  ["GET", /^ranking$/, () => ranking()],
  ["GET", /^$/, () => list()],
  ["POST", /^$/, (c) => create(c)],
  ["GET", /^([\w-]+)$/, async (_c, m) => { const r = await getRow(m[1]!); return r ? json(out(r, (await pending()).get(r.id) ?? null)) : fail(404, "Game not found"); }],
  ["PATCH", /^([\w-]+)$/, (c, m) => save(c, m[1]!)],
  ["DELETE", /^([\w-]+)$/, (c, m) => remove(c, m[1]!)],
  ["GET", /^([\w-]+)\/review$/, (c, m) => review(c, m[1]!)],
  ["POST", /^([\w-]+)\/publish$/, (c, m) => publish(c, m[1]!)],
  ["POST", /^([\w-]+)\/unpublish$/, (c, m) => unpublish(c, m[1]!)],
  ["POST", /^([\w-]+)\/schedule$/, (c, m) => schedule(c, m[1]!)],
  ["POST", /^([\w-]+)\/restore$/, async (c, m) => { const r = await restoreTrashed(db(), "game", m[1]!); if (r.ok) purge(c); return r; }],
];

const handle: APIRoute = async (ctx) => {
  const path = (ctx.params.path ?? "").replace(/\/$/, "");
  for (const [method, re, h] of routes) {
    if (method !== ctx.request.method) continue;
    const m = path.match(re);
    if (m) {
      try { return await h(ctx, m); } catch (err) {
        console.error("[api/games]", ctx.request.method, path, err);
        return fail(500, "Something went wrong on the server. Nothing was saved.");
      }
    }
  }
  return fail(404, "No such route");
};

export const GET = handle;
export const POST = handle;
export const PATCH = handle;
export const DELETE = handle;
