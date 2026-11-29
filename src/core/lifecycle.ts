/** Lifecycle actions shared by the admin routers (Phase 2): take offline, Trash, restore, schedule capture. */
import { z } from "zod";
import { cancelSchedules, freeSlug, guardFor, guarded } from "./guard";
import { captureStatements, scheduleOut, DEFAULT_TZ, type ScheduleOwner, type ScheduleRow } from "./schedule";

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
const fail = (status: number, error: string) => json({ error }, status);
const parse = <T>(s: string | null | undefined, fb: T): T => { if (!s) return fb; try { return JSON.parse(s) as T; } catch { return fb; } };
const now = () => Date.now();
const uid = () => crypto.randomUUID();
export const STALE = "This changed in another tab or by a scheduled release. Your edits are still here: reload to see the latest, then publish again.";
export const scheduleBody = z.object({ runAt: z.string().max(40).refine((v) => !Number.isNaN(Date.parse(v)), "Bad date"), tz: z.string().max(64).default(DEFAULT_TZ), updatedAt: z.number() });
export const isUnique = (e: unknown, col?: string) => new RegExp(`UNIQUE constraint failed${col ? `: ${col}` : ""}`, "i").test(String(e));

/**
 * Takes the live copy down (unpublish or Trash) as long as the live generation is still the one we read. The version
 * rows are copied from the row itself in the same transaction, so they always hold exactly what was taken down.
 */
export function offlineStmts(db: D1Database, table: "builds" | "games", owner: "build" | "game", id: string, liveGen: number, token: string, t: number, trash: boolean) {
  const g = guardFor(owner, id, token);
  const cond = `id = ? AND deleted_at IS NULL AND live_gen = ?${trash ? "" : " AND published_json IS NOT NULL"}`;
  return [
    db.prepare(`INSERT INTO versions (owner_type, owner_id, snapshot_json, reason, created_at) SELECT ?, id, published_json, ?, ? FROM ${table} WHERE published_json IS NOT NULL AND ${cond}`)
      .bind(owner, trash ? "trash (live copy)" : "unpublish", t, id, liveGen),
    ...(trash ? [db.prepare(`INSERT INTO versions (owner_type, owner_id, snapshot_json, reason, created_at) SELECT ?, id, draft_json, 'trash (draft)', ? FROM ${table} WHERE ${cond}`).bind(owner, t, id, liveGen)] : []),
    db.prepare(`UPDATE ${table} SET published_json = NULL, published_at = NULL, live_gen = live_gen + 1, save_token = ?${trash ? ", deleted_at = ?, slug = slug || '-deleted-' || ?" : ""} WHERE ${cond}`)
      .bind(token, ...(trash ? [t, t] : []), id, liveGen),
    guarded(db, "DELETE FROM media_usage WHERE owner_type = ? AND owner_id = ? AND field_path LIKE 'live:%'", [owner, id], g),
    ...cancelSchedules(db, g, owner, id, trash ? "moved to Trash" : "taken offline", t),
  ];
}
/** Restore from Trash: back as a draft (never published), on its own address when it is free. */
export async function restoreTrashed(db: D1Database, owner: "build" | "game", id: string) {
  const table = owner === "build" ? "builds" : "games";
  const row = await db.prepare(`SELECT id, slug, draft_json, updated_at FROM ${table} WHERE id = ? AND deleted_at IS NOT NULL`).bind(id).first<{ id: string; slug: string; draft_json: string; updated_at: number }>();
  if (!row) return fail(404, "Not in Trash");
  const wanted = parse<{ slug?: string }>(row.draft_json, {}).slug ?? row.slug;
  const slug = await freeSlug(db, owner, id, wanted);
  const t = Math.max(now(), row.updated_at + 1);
  try {
    const res = await db.prepare(`UPDATE ${table} SET deleted_at = NULL, slug = ?, draft_json = CASE WHEN JSON_VALID(draft_json) THEN JSON_SET(draft_json, '$.slug', ?) ELSE draft_json END,
        updated_at = ?, save_token = ? WHERE id = ? AND deleted_at IS NOT NULL AND updated_at = ?`).bind(slug, slug, t, uid(), id, row.updated_at).run();
    if (!res.meta.changes) return fail(409, STALE);
  } catch (e) { if (isUnique(e)) return fail(409, "That address was just taken. Try again."); throw e; }
  return json({ ok: true, slug, note: slug === wanted.replace(/-deleted-\d+$/, "") ? "Restored as a draft. Publish it when ready." : `Restored as a draft at a new address (${slug}) because the old one is in use.` });
}

export async function capture(db: D1Database, owner: ScheduleOwner, id: string, rev: number, liveGen: number, payload: string, refs: { mediaId: string; path: string }[], b: z.infer<typeof scheduleBody>) {
  const runAt = Date.parse(b.runAt);
  if (runAt < now() + 60_000) return fail(422, "Pick a time at least a minute from now, or publish now.");
  if (runAt > now() + 366 * 86_400_000) return fail(422, "Pick a time within the next year.");
  const { sid, stmts } = captureStatements(db, { owner, id, payload, draftRev: rev, baseLiveGen: liveGen, runAt, tz: b.tz, refs, at: now() });
  const res = await db.batch(stmts);
  if (!res[2]?.meta.changes) return fail(409, STALE);
  const row = await db.prepare("SELECT * FROM schedules WHERE id = ?").bind(sid).first<ScheduleRow>();
  return json({ schedule: scheduleOut(row!) }, 201);
}

