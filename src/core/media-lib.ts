/**
 * Media Library (Phase 3): paged search, uses grouped by where they live, guarded replacement and import leases.
 *
 * Replacement never touches live bytes, schedules or versions: it rewrites the chosen draft uses of each record under
 * that record's revision (CAS + save_token, like every other save) and reports a result per record. A live use is
 * therefore "staged": it changes when that record is published. Leases mark uploads made for an archive import that
 * has not committed; cancel or the sweep removes them only while they are private and nothing references them.
 */
import { buildFields } from "./build-fields";
import { mediaRefs as blockMediaRefs } from "./blocks";
import { buildMedia, sectionMedia } from "./content";
import { mediaRefs, type Fields } from "./fields";
import { gameFields } from "./game-fields";
import { draftUsage, guardFor, guarded, snapshotStmt, type Guard } from "./guard";
import type { Section } from "./module";
import { settingsFields, type SettingsKey } from "./settings";
import { postDraft } from "./taxonomy";

void buildFields;
const parse = <T>(s: string | null | undefined, fb: T): T => { if (!s) return fb; try { return JSON.parse(s) as T; } catch { return fb; } };
const now = () => Date.now();
const uid = () => crypto.randomUUID();

/* ---------- rows ---------- */

export interface MediaRow {
  id: string; original_key: string; variants_json: string; width: number | null; height: number | null; alt_default: string | null;
  bytes: number | null; created_at: number; uses?: number; public_at?: number | null; legacy_exposed?: number; name?: string | null;
  lease_token?: string | null; lease_until?: number | null;
}

export function mediaOut(r: MediaRow) {
  const v = parse<{ widths?: number[]; transparent?: boolean; name?: string }>(r.variants_json, {});
  const parts = r.original_key.split("/");
  return {
    id: r.id, key: parts.slice(0, 2).join("/"), original: parts[2] ?? "", widths: v.widths ?? [], transparent: !!v.transparent, name: r.name ?? v.name ?? "",
    w: r.width, h: r.height, alt: r.alt_default ?? "", bytes: r.bytes, createdAt: r.created_at, uses: r.uses ?? 0, public: r.public_at != null,
    legacyExposed: !!r.legacy_exposed, kind: /\.mp4$/i.test(r.original_key) ? "video" as const : "image" as const,
  };
}
export type MediaOut = ReturnType<typeof mediaOut>;

/* ---------- paged search ---------- */

export const PAGE_MAX = 60;
export interface MediaQuery { page: number; limit: number; q: string; type: "" | "image" | "video"; unused?: boolean }

export function parseMediaQuery(params: URLSearchParams): MediaQuery {
  const n = (k: string, d: number, max: number) => { const v = Math.floor(Number(params.get(k))); return Number.isFinite(v) && v > 0 ? Math.min(v, max) : d; };
  const type = params.get("type");
  return { page: n("page", 1, 10_000), limit: n("limit", 24, PAGE_MAX), q: (params.get("q") ?? "").trim().slice(0, 80), type: type === "image" || type === "video" ? type : "", unused: params.get("unused") === "1" };
}

export async function mediaPage(db: D1Database, q: MediaQuery) {
  const where = ["m.lease_until IS NULL"];
  const binds: unknown[] = [];
  if (q.q) {
    const like = `%${q.q.replace(/[\\%_]/g, (c) => "\\" + c)}%`;
    where.push("(COALESCE(m.name, '') LIKE ? ESCAPE '\\' OR COALESCE(m.alt_default, '') LIKE ? ESCAPE '\\' OR m.original_key LIKE ? ESCAPE '\\')");
    binds.push(like, like, like);
  }
  if (q.type === "video") where.push("m.original_key LIKE '%.mp4'");
  if (q.type === "image") where.push("m.original_key NOT LIKE '%.mp4'");
  if (q.unused) where.push("NOT EXISTS (SELECT 1 FROM media_usage u WHERE u.media_id = m.id)");
  const w = where.join(" AND ");
  const [rows, total] = await db.batch([
    db.prepare(`SELECT m.*, (SELECT COUNT(*) FROM media_usage u WHERE u.media_id = m.id) AS uses FROM media m WHERE ${w} ORDER BY m.created_at DESC, m.id LIMIT ? OFFSET ?`)
      .bind(...binds, q.limit, (q.page - 1) * q.limit),
    db.prepare(`SELECT COUNT(*) AS n FROM media m WHERE ${w}`).bind(...binds),
  ]);
  const n = (total!.results[0] as { n: number } | undefined)?.n ?? 0;
  return { items: (rows!.results as unknown as MediaRow[]).map(mediaOut), total: n, page: q.page, limit: q.limit, pages: Math.max(1, Math.ceil(n / q.limit)) };
}

/* ---------- uses grouped by where they live ---------- */

export type UseGroup = "live" | "draft" | "scheduled" | "revision" | "trash";
export interface MediaUse {
  group: UseGroup; ownerType: string; ownerId: string; fieldPath: string; title: string; href: string;
  /** Draft revision of the owner (for a reviewed replacement); null where replacement does not apply. */
  updatedAt: number | null; replaceable: boolean; note?: string;
}

const PAGE_TITLE: Record<string, string> = { home: "Home", projects: "Projects", failures: "Failures", devlog: "Devlog page", entry: "Devlog entry layout", about: "About", games: "Games journey" };
const ownerHref = (type: string, id: string) => type === "page" ? `#page/${id}` : type === "build" ? `#build/${id}` : type === "game" ? `#game/${id}` : type === "devlog" ? `#entry/${id}` : type === "settings" ? (id === "hub" ? "#gamehub" : "#settings") : "#media";

export async function mediaUses(db: D1Database, id: string) {
  const m = await db.prepare("SELECT * FROM media WHERE id = ?").bind(id).first<MediaRow>();
  if (!m) return null;
  const key = mediaOut(m).key;
  const [usage, versions, versionCount] = await db.batch([
    db.prepare(`SELECT u.owner_type, u.owner_id, u.field_path,
        CASE u.owner_type
          WHEN 'build' THEN (SELECT JSON_OBJECT('t', COALESCE(JSON_EXTRACT(b.draft_json, '$.meta.title.value'), b.title), 'r', b.updated_at, 'd', b.deleted_at) FROM builds b WHERE b.id = u.owner_id)
          WHEN 'game' THEN (SELECT JSON_OBJECT('t', COALESCE(JSON_EXTRACT(g.draft_json, '$.game.name.value'), g.slug), 'r', g.updated_at, 'd', g.deleted_at) FROM games g WHERE g.id = u.owner_id)
          WHEN 'devlog' THEN (SELECT JSON_OBJECT('t', COALESCE(JSON_EXTRACT(d.draft_json, '$.title'), d.title), 'r', d.updated_at, 'd', d.deleted_at, 's', d.status) FROM devlog d WHERE d.id = u.owner_id)
          WHEN 'page' THEN (SELECT JSON_OBJECT('t', p.id, 'r', p.updated_at) FROM pages p WHERE p.id = u.owner_id)
          WHEN 'settings' THEN (SELECT JSON_OBJECT('t', s.key, 'r', s.updated_at) FROM settings s WHERE s.key = u.owner_id)
          WHEN 'schedule' THEN (SELECT JSON_OBJECT('t', s.owner_type || ':' || s.owner_id, 'r', s.run_at, 'o', s.owner_type, 'i', s.owner_id, 'z', s.tz) FROM schedules s WHERE s.id = u.owner_id)
        END AS info
      FROM media_usage u WHERE u.media_id = ? ORDER BY u.owner_type, u.owner_id, u.field_path LIMIT 500`).bind(id),
    db.prepare("SELECT id, owner_type, owner_id, reason, created_at FROM versions WHERE INSTR(snapshot_json, ?) > 0 ORDER BY created_at DESC LIMIT 20").bind(`"${key}"`),
    db.prepare("SELECT COUNT(*) AS n FROM versions WHERE INSTR(snapshot_json, ?) > 0").bind(`"${key}"`),
  ]);
  const uses: MediaUse[] = [];
  for (const r of usage!.results as unknown as { owner_type: string; owner_id: string; field_path: string; info: string | null }[]) {
    const info = parse<{ t?: string; r?: number; d?: number | null; s?: string; o?: string; i?: string; z?: string }>(r.info, {});
    const base = { ownerType: r.owner_type, ownerId: r.owner_id, fieldPath: r.field_path };
    if (r.owner_type === "schedule") {
      uses.push({ ...base, group: "scheduled", title: `Scheduled release (${info.o ?? "?"})`, href: ownerHref(info.o ?? "", info.i ?? ""), updatedAt: null, replaceable: false, note: info.r ? new Date(info.r).toISOString() : undefined });
      continue;
    }
    const title = r.owner_type === "page" ? PAGE_TITLE[r.owner_id] ?? r.owner_id : r.owner_type === "settings" ? `Settings: ${r.owner_id}` : info.t || "Untitled";
    const href = ownerHref(r.owner_type, r.owner_id);
    if (info.d) { uses.push({ ...base, group: "trash", title, href, updatedAt: null, replaceable: false }); continue; }
    const isLive = r.field_path.startsWith("live:") || (r.owner_type === "devlog" && info.s === "published" && !r.field_path.startsWith("draft."));
    if (isLive) { uses.push({ ...base, group: "live", title, href, updatedAt: null, replaceable: false, note: "Changes here are staged: replace the draft use, then publish." }); continue; }
    uses.push({ ...base, group: "draft", title, href, updatedAt: info.r ?? null, replaceable: true });
  }
  const revisions = (versions!.results as unknown as { id: number; owner_type: string; owner_id: string; reason: string; created_at: number }[])
    .map((v) => ({ id: v.id, ownerType: v.owner_type, ownerId: v.owner_id, reason: v.reason, createdAt: v.created_at, href: ownerHref(v.owner_type, v.owner_id) }));
  return { media: mediaOut({ ...m, uses: uses.length }), uses, revisions, revisionCount: (versionCount!.results[0] as { n: number } | undefined)?.n ?? 0 };
}

/* ---------- guarded replacement ---------- */

export interface ReplaceUse { owner_type: string; owner_id: string; field_path: string; updatedAt?: number }
export interface ReplaceResult { ownerType: string; ownerId: string; status: "ok" | "conflict" | "missing" | "skipped"; message: string; updatedAt?: number; replaced?: number }

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);

/** Swaps the media value at one use, keeping the use's own alt, crop (focal, zoom) and fit mode. */
export function swapValue(v: unknown, oldId: string, repl: MediaOut): unknown {
  if (!isObj(v) || v.mediaId !== oldId) return v;
  const out: Obj = { ...v, mediaId: repl.id, key: repl.key, original: repl.original, w: repl.w ?? undefined, h: repl.h ?? undefined };
  if ("widths" in v || repl.kind === "image") out.widths = repl.widths;
  if ("transparent" in v || repl.kind === "image") out.transparent = repl.transparent;
  if (!String(v.alt ?? "").trim() && repl.alt) out.alt = repl.alt;
  return out;
}

/** Applies `fn` to the value at a field path like "sections[2].content.image" or "meta.floorImage" (returns a copy). */
export function atPath<T>(doc: T, path: string, fn: (v: unknown) => unknown): { doc: T; hit: boolean } {
  const clone = structuredClone(doc) as unknown;
  const keys = path.replace(/\[(\d+)\]/g, ".$1").split(".").filter(Boolean);
  let cur: unknown = clone;
  for (let i = 0; i < keys.length - 1; i++) cur = isObj(cur) || Array.isArray(cur) ? (cur as Obj)[keys[i]!] : undefined;
  const last = keys.at(-1);
  if (last === undefined || !(isObj(cur) || Array.isArray(cur))) return { doc: clone as T, hit: false };
  const before = (cur as Obj)[last];
  const after = fn(before);
  (cur as Obj)[last] = after;
  return { doc: clone as T, hit: after !== before };
}

/** Devlog refs with the same paths the admin router records (hero, images[i], blocks[n] / blocks[n].k). */
export function devlogMediaRefs(d: { blocks: unknown; hero: { mediaId?: string | null } | null; images: { mediaId?: string | null }[] }, prefix = "") {
  return [
    ...blockMediaRefs((d.blocks ?? null) as never).map((m) => ({ mediaId: m.mediaId, path: prefix + m.path })),
    ...(d.hero?.mediaId ? [{ mediaId: d.hero.mediaId, path: prefix + "hero" }] : []),
    ...d.images.flatMap((im, i) => im.mediaId ? [{ mediaId: im.mediaId, path: prefix + "images[" + i + "]" }] : []),
  ];
}

/** Swap inside a block document at the n-th walked node (the counter matches blocks.ts mediaRefs). */
function swapBlock(doc: unknown, n: number, k: number | null, fn: (v: unknown) => unknown): { doc: unknown; hit: boolean } {
  const clone = structuredClone(doc) as { content?: unknown[] } | null;
  let i = 0, hit = false;
  const walk = (nodes: unknown[] | undefined) => {
    for (const node of nodes ?? []) {
      if (!isObj(node)) continue;
      i++;
      if (i === n && isObj(node.attrs)) {
        const attrs = node.attrs as Obj;
        if (k === null) { const before = { ...attrs }; const after = fn(before); if (after !== before) { node.attrs = after; hit = true; } }
        else if (Array.isArray(attrs.images)) { const before = attrs.images[k]; const after = fn(before); if (after !== before) { (attrs.images as unknown[])[k] = after; hit = true; } }
      }
      walk(node.content as unknown[] | undefined);
    }
  };
  walk(clone?.content);
  return { doc: clone, hit };
}

interface DevlogRowLite { id: string; status: string; updated_at: number; draft_json: string | null; hero_media_id: string | null; media_ids: string; blocks_json: string | null; deleted_at: number | null }

function devlogUsageStmts(db: D1Database, id: string, refs: { mediaId: string; path: string }[], token: string): D1PreparedStatement[] {
  const current = "EXISTS (SELECT 1 FROM devlog WHERE id = ? AND save_token = ?)";
  return [
    db.prepare("DELETE FROM media_usage WHERE owner_type = 'devlog' AND owner_id = ? AND " + current).bind(id, id, token),
    db.prepare("INSERT OR IGNORE INTO media_usage (media_id, owner_type, owner_id, field_path) SELECT media.id, 'devlog', ?, JSON_EXTRACT(ref.value, '$.path') FROM JSON_EACH(?) ref " +
      "JOIN media ON media.id = JSON_EXTRACT(ref.value, '$.mediaId') WHERE " + current).bind(id, JSON.stringify(refs), id, token),
  ];
}

const docRefs = {
  page: (sections: Section[]) => sectionMedia(sections),
  build: (doc: { meta?: unknown; sections?: Section[] }) => [...buildMedia(doc.meta), ...sectionMedia(doc.sections ?? [])],
  game: (doc: { game?: unknown }) => mediaRefs(gameFields, doc.game, "game"),
  settings: (key: string, value: unknown) => settingsFields[key as SettingsKey] ? mediaRefs(settingsFields[key as SettingsKey] as Fields, value, key) : [],
};

/**
 * Replace `oldId` with `withId` at the chosen draft uses. Each record is its own guarded batch: a record that changed
 * since the reviewed revision is reported as a conflict and left untouched; the others still apply.
 */
export async function replaceUses(db: D1Database, oldId: string, withId: string, uses: ReplaceUse[]): Promise<{ results: ReplaceResult[]; error?: string }> {
  const [oldRow, newRow] = await Promise.all([
    db.prepare("SELECT * FROM media WHERE id = ?").bind(oldId).first<MediaRow>(),
    db.prepare("SELECT * FROM media WHERE id = ?").bind(withId).first<MediaRow>(),
  ]);
  if (!oldRow) return { results: [], error: "The file being replaced no longer exists." };
  if (!newRow) return { results: [], error: "Replacement file not found." };
  if (oldId === withId) return { results: [], error: "Pick a different file to replace it with." };
  const repl = mediaOut(newRow);
  if (mediaOut(oldRow).kind !== repl.kind) return { results: [], error: repl.kind === "video" ? "This spot holds an image; pick an image." : "This spot holds a video; pick an MP4 video." };
  const swap = (v: unknown) => swapValue(v, oldId, repl);
  const owners = new Map<string, ReplaceUse[]>();
  for (const u of uses) owners.set(`${u.owner_type}|${u.owner_id}`, [...(owners.get(`${u.owner_type}|${u.owner_id}`) ?? []), u]);
  const results: ReplaceResult[] = [];
  for (const [k, list] of owners) {
    const [type, id] = k.split("|") as [string, string];
    const expected = list.find((u) => typeof u.updatedAt === "number")?.updatedAt;
    const r = (status: ReplaceResult["status"], message: string, extra: Partial<ReplaceResult> = {}) => results.push({ ownerType: type, ownerId: id, status, message, ...extra });
    if (list.some((u) => u.field_path.startsWith("live:") || type === "schedule")) { r("skipped", "Live copies and scheduled releases are never rewritten. Replace the draft use, then publish or reschedule."); continue; }
    const t0 = now();
    const token = uid();
    if (type === "page" || type === "build" || type === "game") {
      const table = type === "page" ? "pages" : type === "build" ? "builds" : "games";
      const row = await db.prepare(`SELECT draft_json, updated_at FROM ${table} WHERE id = ?${type === "page" ? "" : " AND deleted_at IS NULL"}`).bind(id).first<{ draft_json: string; updated_at: number }>();
      if (!row) { r("missing", "This record is gone or in Trash."); continue; }
      if (expected !== undefined && row.updated_at !== expected) { r("conflict", "It changed after you reviewed it. Nothing was replaced here; review again."); continue; }
      let doc: unknown = parse(row.draft_json, type === "page" ? [] : {});
      let hits = 0;
      for (const u of list) {
        const p = type === "page" ? u.field_path.replace(/^sections\[(\d+)\]/, "$1") : u.field_path;
        const res = atPath(doc, p, swap);
        doc = res.doc;
        if (res.hit) hits++;
      }
      if (!hits) { r("skipped", "The file is no longer at that spot in the draft."); continue; }
      const t = Math.max(t0, row.updated_at + 1);
      const g: Guard = guardFor(type, id, token);
      const refs = type === "page" ? docRefs.page(doc as Section[]) : type === "build" ? docRefs.build(doc as { meta?: unknown; sections?: Section[] }) : docRefs.game(doc as { game?: unknown });
      const [res] = await db.batch([
        db.prepare(`UPDATE ${table} SET draft_json = ?, updated_at = ?, save_token = ? WHERE id = ? AND updated_at = ?`).bind(JSON.stringify(doc), t, token, id, row.updated_at),
        ...draftUsage(db, g, type, id, refs),
        snapshotStmt(db, g, type, id, row.draft_json, "before media replace", t),
      ]);
      if (!res?.meta.changes) r("conflict", "It changed while replacing. Nothing was replaced here; review again.");
      else r("ok", `Replaced ${hits} use${hits === 1 ? "" : "s"} in the draft.`, { updatedAt: t, replaced: hits });
    } else if (type === "settings") {
      const row = await db.prepare("SELECT draft_json, updated_at FROM settings WHERE key = ?").bind(id).first<{ draft_json: string; updated_at: number }>();
      if (!row) { r("missing", "This setting has no saved draft."); continue; }
      if (expected !== undefined && row.updated_at !== expected) { r("conflict", "It changed after you reviewed it. Nothing was replaced here; review again."); continue; }
      let value: unknown = parse(row.draft_json, {});
      let hits = 0;
      for (const u of list) { const res = atPath(value, (u.field_path.startsWith(id + ".") ? u.field_path.slice(id.length + 1) : u.field_path), swap); value = res.doc; if (res.hit) hits++; }
      if (!hits) { r("skipped", "The file is no longer at that spot in the draft."); continue; }
      const t = Math.max(t0, row.updated_at + 1);
      const g: Guard = { table: "settings", col: "key", id, token };
      const [res] = await db.batch([
        db.prepare("UPDATE settings SET draft_json = ?, updated_at = ?, save_token = ? WHERE key = ? AND updated_at = ?").bind(JSON.stringify(value), t, token, id, row.updated_at),
        ...draftUsage(db, g, "settings", id, docRefs.settings(id, value)),
      ]);
      if (!res?.meta.changes) r("conflict", "It changed while replacing. Nothing was replaced here; review again.");
      else r("ok", `Replaced ${hits} use${hits === 1 ? "" : "s"} in the draft.`, { updatedAt: t, replaced: hits });
    } else if (type === "devlog") {
      const row = await db.prepare("SELECT id, status, updated_at, draft_json, hero_media_id, media_ids, blocks_json, deleted_at FROM devlog WHERE id = ?").bind(id).first<DevlogRowLite>();
      if (!row || row.deleted_at) { r("missing", "This post is gone or in Trash."); continue; }
      if (expected !== undefined && row.updated_at !== expected) { r("conflict", "It changed after you reviewed it. Nothing was replaced here; review again."); continue; }
      const current = postDraft(row);
      let hero: unknown = parse(current.hero_media_id, null);
      let images: unknown[] = parse(current.media_ids, []);
      let blocks: unknown = parse(current.blocks_json, null);
      let hits = 0;
      for (const u of list) {
        const p = u.field_path.replace(/^draft\./, "");
        let m: RegExpExecArray | null;
        if (p === "hero") { const after = swap(hero); if (after !== hero) { hero = after; hits++; } }
        else if ((m = /^images\[(\d+)\]$/.exec(p))) { const i = Number(m[1]); const after = swap(images[i]); if (after !== images[i]) { images = images.map((x, j) => (j === i ? after : x)); hits++; } }
        else if ((m = /^blocks\[(\d+)\](?:\.(\d+))?$/.exec(p))) { const res = swapBlock(blocks, Number(m[1]), m[2] === undefined ? null : Number(m[2]), swap); blocks = res.doc; if (res.hit) hits++; }
      }
      if (!hits) { r("skipped", "The file is no longer at that spot in the draft."); continue; }
      const changes = { hero_media_id: hero ? JSON.stringify(hero) : null, media_ids: JSON.stringify(images), blocks_json: blocks ? JSON.stringify(blocks) : null };
      const t = Math.max(t0, row.updated_at + 1);
      const edited = { blocks, hero: hero as { mediaId?: string } | null, images: images as { mediaId?: string }[] };
      const g = guardFor("devlog", id, token);
      const stmts: D1PreparedStatement[] = [];
      if (row.status === "published") {
        // A live post keeps its live columns; the replacement lands in its staged draft.
        const draft = { ...parse<Obj>(row.draft_json, {}), ...changes };
        const live = { blocks: parse(row.blocks_json, null), hero: parse<{ mediaId?: string } | null>(row.hero_media_id, null), images: parse<{ mediaId?: string }[]>(row.media_ids, []) };
        stmts.push(db.prepare("UPDATE devlog SET draft_json = ?, updated_at = ?, save_token = ? WHERE id = ? AND updated_at = ?").bind(JSON.stringify(draft), t, token, id, row.updated_at));
        stmts.push(...devlogUsageStmts(db, id, [...devlogMediaRefs(live as never), ...devlogMediaRefs(edited as never, "draft.")], token));
      } else {
        stmts.push(db.prepare("UPDATE devlog SET hero_media_id = ?, media_ids = ?, blocks_json = ?, updated_at = ?, save_token = ? WHERE id = ? AND updated_at = ?")
          .bind(changes.hero_media_id, changes.media_ids, changes.blocks_json, t, token, id, row.updated_at));
        stmts.push(...devlogUsageStmts(db, id, devlogMediaRefs(edited as never), token));
      }
      stmts.push(snapshotStmt(db, g, "devlog", id, { hero_media_id: current.hero_media_id, media_ids: current.media_ids, blocks_json: current.blocks_json }, "before media replace", t));
      const [res] = await db.batch(stmts);
      if (!res?.meta.changes) r("conflict", "It changed while replacing. Nothing was replaced here; review again.");
      else r("ok", `Replaced ${hits} use${hits === 1 ? "" : "s"} in the draft.`, { updatedAt: t, replaced: hits });
    } else r("skipped", "This kind of use can't be replaced here.");
  }
  return { results };
}

/* ---------- import leases ---------- */

export const LEASE_TTL = 2 * 3_600_000;
export const leaseToken = (v: unknown) => (typeof v === "string" && /^[\w-]{8,64}$/.test(v) ? v : null);

/** Commit clears the expiry (the token stays as provenance); `guard` ties it to the winning write. */
export function commitLeaseStmt(db: D1Database, g: Guard, token: string): D1PreparedStatement {
  return guarded(db, "UPDATE media SET lease_until = NULL WHERE lease_token = ? AND lease_until IS NOT NULL", [token], g);
}

export async function leaseState(db: D1Database, token: string) {
  const r = await db.prepare("SELECT COUNT(*) AS total, SUM(CASE WHEN lease_until IS NULL THEN 1 ELSE 0 END) AS committed FROM media WHERE lease_token = ?").bind(token).first<{ total: number; committed: number | null }>();
  const total = r?.total ?? 0, committed = r?.committed ?? 0;
  return { token, total, committed, pending: total - committed };
}

const DOOMED = `public_at IS NULL AND lease_until IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM media_usage u WHERE u.media_id = media.id)
  AND NOT EXISTS (SELECT 1 FROM schedules s WHERE s.state = 'pending' AND INSTR(s.payload_json, '"' || media.key_prefix || '"') > 0)`;

/** Deletes the private, unreferenced uploads of one uncommitted lease (cancel) or of every expired lease (sweep). */
export async function releaseLeases(env: { DB: D1Database; MEDIA: R2Bucket }, o: { token?: string; before?: number }): Promise<number> {
  const cond = o.token ? "lease_token = ?" : "lease_until < ?";
  const bind = o.token ?? o.before ?? now();
  const rows = (await env.DB.prepare(`SELECT * FROM media WHERE ${cond} AND ${DOOMED} LIMIT 200`).bind(bind).all<MediaRow>()).results ?? [];
  if (!rows.length) return 0;
  const ids = rows.map((r) => r.id);
  const del = await env.DB.prepare(`DELETE FROM media WHERE id IN (SELECT value FROM JSON_EACH(?)) AND ${DOOMED}`).bind(JSON.stringify(ids)).run();
  const gone = new Set(ids);
  if (del.meta.changes !== ids.length) {
    // Something started referencing one of them in between: only delete objects whose row is really gone.
    const left = (await env.DB.prepare("SELECT id FROM media WHERE id IN (SELECT value FROM JSON_EACH(?))").bind(JSON.stringify(ids)).all<{ id: string }>()).results ?? [];
    for (const x of left) gone.delete(x.id);
  }
  const keys = rows.filter((r) => gone.has(r.id)).flatMap((r) => { const o2 = mediaOut(r); return [r.original_key, ...o2.widths.map((w) => `${o2.key}/${w}.webp`)]; });
  if (keys.length) await env.MEDIA.delete(keys);
  return gone.size;
}
