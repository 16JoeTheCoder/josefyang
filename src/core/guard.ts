/**
 * Revision guards for editorial writes (Phase 2, plan.md "Design").
 *
 * Every write that changes a record is `UPDATE … WHERE id = ? AND updated_at = ?` and stores a fresh `save_token`.
 * Statements that depend on that write (media usage, exposure, aliases, versions, schedule changes) run in the same
 * D1 batch and end with the token guard, so a losing writer's zero-row CAS changes nothing at all. D1 runs a batch
 * as one transaction, which only gives atomicity; the token is what stops dependent statements of a stale writer.
 */
export type Owner = "build" | "game" | "devlog" | "page";
export const TABLE: Record<Owner, string> = { build: "builds", game: "games", devlog: "devlog", page: "pages" };

export interface Guard { table: string; id: string; token: string; col?: string }
export const guardFor = (owner: Owner, id: string, token: string): Guard => ({ table: TABLE[owner], id, token });

/** Appends `AND EXISTS (row still carries the winner's token)`. `sql` must end in a WHERE clause (use `WHERE 1`). */
export function guarded(db: D1Database, sql: string, binds: unknown[], g: Guard): D1PreparedStatement {
  return db.prepare(`${sql} AND EXISTS (SELECT 1 FROM ${g.table} WHERE ${g.col ?? "id"} = ? AND save_token = ?)`).bind(...binds, g.id, g.token);
}

const KEY_RE = /"key"\s*:\s*"(m\/[a-z0-9]+)"/g;
/** R2 key prefixes (m/<hash>) referenced anywhere in these JSON strings. */
export function refKeys(...jsons: (string | null | undefined)[]): string[] {
  const out = new Set<string>();
  for (const s of jsons) if (s) for (const m of s.matchAll(KEY_RE)) out.add(m[1]!);
  return [...out];
}

/** Makes exactly the assets referenced by the committed live bytes public (released stays released). */
export function exposeMedia(db: D1Database, g: Guard, at: number, ids: string[], keys: string[]): D1PreparedStatement {
  return guarded(db, "UPDATE media SET public_at = ? WHERE public_at IS NULL AND (id IN (SELECT value FROM JSON_EACH(?)) OR key_prefix IN (SELECT value FROM JSON_EACH(?)))",
    [at, JSON.stringify([...new Set(ids)]), JSON.stringify(keys)], g);
}

/** Usage rows for the live copy (`live:` prefix), separate from the draft rows that saves rewrite. */
export function liveUsage(db: D1Database, g: Guard, owner: Owner, id: string, refs: { mediaId: string; path: string }[]): D1PreparedStatement[] {
  return [
    guarded(db, "DELETE FROM media_usage WHERE owner_type = ? AND owner_id = ? AND field_path LIKE 'live:%'", [owner, id], g),
    guarded(db, "INSERT OR IGNORE INTO media_usage (media_id, owner_type, owner_id, field_path) " +
      "SELECT media.id, ?, ?, 'live:' || JSON_EXTRACT(ref.value, '$.path') FROM JSON_EACH(?) ref JOIN media ON media.id = JSON_EXTRACT(ref.value, '$.mediaId') WHERE 1",
      [owner, id, JSON.stringify(refs)], g),
  ];
}

/** Draft usage rows (everything except live: rows), rewritten on each save. */
export function draftUsage(db: D1Database, g: Guard, owner: Owner | "settings", id: string, refs: { mediaId: string; path: string }[]): D1PreparedStatement[] {
  return [
    guarded(db, "DELETE FROM media_usage WHERE owner_type = ? AND owner_id = ? AND field_path NOT LIKE 'live:%'", [owner, id], g),
    guarded(db, "INSERT OR IGNORE INTO media_usage (media_id, owner_type, owner_id, field_path) " +
      "SELECT media.id, ?, ?, JSON_EXTRACT(ref.value, '$.path') FROM JSON_EACH(?) ref JOIN media ON media.id = JSON_EXTRACT(ref.value, '$.mediaId') WHERE 1",
      [owner, id, JSON.stringify(refs)], g),
  ];
}

export function snapshotStmt(db: D1Database, g: Guard, owner: Owner | "settings", id: string, data: unknown, reason: string, at: number): D1PreparedStatement {
  return guarded(db, "INSERT INTO versions (owner_type, owner_id, snapshot_json, reason, created_at) SELECT ?, ?, ?, ?, ? WHERE 1",
    [owner, id, typeof data === "string" ? data : JSON.stringify(data), reason, at], g);
}

/** Cancels the pending schedule of this item (manual publish, unpublish, Trash). */
export function cancelSchedules(db: D1Database, g: Guard, owner: Owner, id: string, reason: string, at: number): D1PreparedStatement[] {
  return [
    guarded(db, "DELETE FROM media_usage WHERE owner_type = 'schedule' AND owner_id IN (SELECT id FROM schedules WHERE owner_type = ? AND owner_id = ? AND state = 'pending')", [owner, id], g),
    guarded(db, "UPDATE schedules SET state = 'canceled', result = ?, updated_at = ?, lease_token = NULL WHERE owner_type = ? AND owner_id = ? AND state = 'pending'", [reason, at, owner, id], g),
  ];
}

/** A live slug is never an alias; a renamed live slug becomes one for this item. */
export function aliasStmts(db: D1Database, g: Guard, owner: Exclude<Owner, "page">, id: string, oldLive: string | null, newLive: string, at: number): D1PreparedStatement[] {
  const out = [guarded(db, "DELETE FROM slug_aliases WHERE owner_type = ? AND slug = ?", [owner, newLive], g)];
  if (oldLive && oldLive !== newLive && !oldLive.includes("-deleted-")) {
    out.push(guarded(db, "INSERT OR REPLACE INTO slug_aliases (owner_type, slug, owner_id, created_at) SELECT ?, ?, ?, ? WHERE 1", [owner, oldLive, id, at], g));
  }
  return out;
}

const LIVE: Record<Exclude<Owner, "page">, string> = {
  build: "t.published_json IS NOT NULL",
  game: "t.published_json IS NOT NULL",
  devlog: "t.status = 'published' AND (t.publish_at IS NULL OR t.publish_at <= ?)",
};

/** Current live slug of the record an old address points at, or null. */
export async function resolveAlias(db: D1Database, owner: Exclude<Owner, "page">, slug: string, nowIso = new Date().toISOString()): Promise<{ id: string; slug: string } | null> {
  const sql = `SELECT t.id, t.slug FROM slug_aliases a JOIN ${TABLE[owner]} t ON t.id = a.owner_id
    WHERE a.owner_type = ? AND a.slug = ? AND t.deleted_at IS NULL AND ${LIVE[owner]} LIMIT 1`;
  const stmt = owner === "devlog" ? db.prepare(sql).bind(owner, slug, nowIso) : db.prepare(sql).bind(owner, slug);
  return (await stmt.first<{ id: string; slug: string }>()) ?? null;
}

/** Slug for a record coming back from Trash: its own address when free, else a numbered one. */
export async function freeSlug(db: D1Database, owner: Exclude<Owner, "page">, id: string, wanted: string): Promise<string> {
  const base = wanted.replace(/-deleted-\d+$/, "") || "item";
  for (let n = 0; n < 50; n++) {
    const slug = n === 0 ? base : `${base.slice(0, 52)}-restored${n === 1 ? "" : `-${n}`}`;
    const taken = await db.prepare(`SELECT 1 FROM ${TABLE[owner]} WHERE slug = ? AND id != ?`).bind(slug, id).first();
    if (!taken) return slug;
  }
  return `${base.slice(0, 40)}-${id.slice(0, 8)}`;
}
