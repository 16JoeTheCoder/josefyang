/**
 * Scheduled releases (Phase 2). A schedule captures the exact validated bytes of one approved draft revision; later
 * saves never touch it. Release is bounded (≤ LIMIT rows per tick, index on state + run_at), idempotent (a row is
 * released at most once: state must still be 'pending' under the claimer's lease), retryable (an expired lease is
 * claimed again; MAX_ATTEMPTS then 'failed') and independent of the HTML cache (purging is only a speed-up).
 *
 * Collision rule: if the live copy changed after capture (manual publish, unpublish, Trash and placement publish all
 * bump live_gen), the schedule is 'superseded' instead of overwriting newer live content.
 */
import { guardFor, draftUsage } from "./guard";
import { buildLive, devlogDependents, devlogRefs, gameLive, DEVLOG_COLUMNS, type DevlogDoc } from "./publishing";

export type ScheduleOwner = "build" | "game" | "devlog";
export const SCHEDULE_TABLE: Record<ScheduleOwner, string> = { build: "builds", game: "games", devlog: "devlog" };
export const RELEASE_LIMIT = 20;
export const LEASE_MS = 120_000;
export const MAX_ATTEMPTS = 5;
/** The hourly release cron runs at minute 7 (wrangler.jsonc "7 * * * *"). */
export const CRON_MINUTE = 7;
export const DEFAULT_TZ = "Asia/Jakarta";

export interface ScheduleRow {
  id: string; owner_type: ScheduleOwner; owner_id: string; payload_json: string; draft_rev: number; base_live_gen: number;
  run_at: number; tz: string; state: "pending" | "done" | "canceled" | "superseded" | "failed"; attempts: number;
  lease_token: string | null; lease_until: number | null; result: string | null; created_at: number; updated_at: number; done_at: number | null;
}

const uid = () => crypto.randomUUID();

/** First release tick at or after `runAt` (UTC ms): the expected latest time the item goes live, cache aside. */
export function nextTick(runAt: number): number {
  const d = new Date(runAt);
  d.setUTCSeconds(0, 0);
  if (d.getUTCMinutes() > CRON_MINUTE || (d.getUTCMinutes() === CRON_MINUTE && d.getTime() < runAt)) d.setUTCHours(d.getUTCHours() + 1);
  d.setUTCMinutes(CRON_MINUTE);
  return d.getTime();
}

export function scheduleOut(r: ScheduleRow) {
  return {
    id: r.id, ownerType: r.owner_type, ownerId: r.owner_id, runAt: new Date(r.run_at).toISOString(), tz: r.tz, state: r.state,
    attempts: r.attempts, result: r.result, createdAt: r.created_at, doneAt: r.done_at, draftRev: r.draft_rev,
    // Expected window: from the chosen time until the next hourly release tick (plus up to 60 s of HTML cache).
    window: { from: new Date(r.run_at).toISOString(), until: new Date(nextTick(r.run_at)).toISOString() },
  };
}

/**
 * Capture: insert one pending schedule for the approved draft revision, replacing any older pending one, all gated on
 * the item still being at that revision. Returns null when the draft moved on (409 for the caller).
 */
export interface CaptureOpts {
  owner: ScheduleOwner; id: string; payload: string; draftRev: number; baseLiveGen: number; runAt: number; tz: string;
  refs: { mediaId: string; path: string }[]; at: number;
}

/** The capture statements (index 2 is the INSERT). Usable inside a larger batch, e.g. after the save that made draftRev. */
export function captureStatements(db: D1Database, o: CaptureOpts): { sid: string; stmts: D1PreparedStatement[] } {
  const t = SCHEDULE_TABLE[o.owner];
  const sid = uid();
  const rev = `EXISTS (SELECT 1 FROM ${t} WHERE id = ? AND updated_at = ? AND deleted_at IS NULL)`;
  return { sid, stmts: [
    db.prepare(`DELETE FROM media_usage WHERE owner_type = 'schedule' AND owner_id IN (SELECT id FROM schedules WHERE owner_type = ? AND owner_id = ? AND state = 'pending') AND ${rev}`)
      .bind(o.owner, o.id, o.id, o.draftRev),
    db.prepare(`UPDATE schedules SET state = 'canceled', result = 'replaced by a newer schedule', updated_at = ? WHERE owner_type = ? AND owner_id = ? AND state = 'pending' AND ${rev}`)
      .bind(o.at, o.owner, o.id, o.id, o.draftRev),
    db.prepare(`INSERT INTO schedules (id, owner_type, owner_id, payload_json, draft_rev, base_live_gen, run_at, tz, state, created_at, updated_at)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ? WHERE ${rev}`)
      .bind(sid, o.owner, o.id, o.payload, o.draftRev, o.baseLiveGen, o.runAt, o.tz, o.at, o.at, o.id, o.draftRev),
    db.prepare(`INSERT OR IGNORE INTO media_usage (media_id, owner_type, owner_id, field_path)
      SELECT media.id, 'schedule', ?, JSON_EXTRACT(ref.value, '$.path') FROM JSON_EACH(?) ref JOIN media ON media.id = JSON_EXTRACT(ref.value, '$.mediaId')
      WHERE EXISTS (SELECT 1 FROM schedules WHERE id = ? AND state = 'pending')`).bind(sid, JSON.stringify(o.refs), sid),
  ] };
}

export async function captureSchedule(db: D1Database, o: CaptureOpts) {
  const { sid, stmts } = captureStatements(db, o);
  const results = await db.batch(stmts);
  if (!results[2]?.meta.changes) return null;
  return db.prepare("SELECT * FROM schedules WHERE id = ?").bind(sid).first<ScheduleRow>();
}

export async function reschedule(db: D1Database, id: string, runAt: number, tz: string, at: number) {
  const r = await db.prepare("UPDATE schedules SET run_at = ?, tz = ?, updated_at = ?, lease_token = NULL, lease_until = NULL WHERE id = ? AND state = 'pending'").bind(runAt, tz, at, id).run();
  return r.meta.changes ? db.prepare("SELECT * FROM schedules WHERE id = ?").bind(id).first<ScheduleRow>() : null;
}

export async function cancelSchedule(db: D1Database, id: string, at: number) {
  const [, r] = await db.batch([
    db.prepare("DELETE FROM media_usage WHERE owner_type = 'schedule' AND owner_id = ? AND EXISTS (SELECT 1 FROM schedules WHERE id = ? AND state = 'pending')").bind(id, id),
    db.prepare("UPDATE schedules SET state = 'canceled', result = 'canceled in the editor', updated_at = ?, lease_token = NULL WHERE id = ? AND state = 'pending'").bind(at, id),
  ]);
  return !!r?.meta.changes;
}

export interface ReleaseReport { claimed: number; released: { owner: ScheduleOwner; id: string; slug: string; oldSlug: string | null }[]; superseded: string[]; failed: string[]; retry: string[] }

/** One bounded release pass. Safe to run from several cron ticks and admin requests at once. */
export async function releaseDue(db: D1Database, at = Date.now(), limit = RELEASE_LIMIT): Promise<ReleaseReport> {
  const lease = uid();
  await db.prepare(`UPDATE schedules SET lease_token = ?, lease_until = ?, attempts = attempts + 1, updated_at = ?
    WHERE id IN (SELECT id FROM schedules WHERE state = 'pending' AND run_at <= ? AND (lease_until IS NULL OR lease_until < ?) ORDER BY run_at, id LIMIT ?)`)
    .bind(lease, at + LEASE_MS, at, at, at, limit).run();
  const rows = (await db.prepare("SELECT * FROM schedules WHERE lease_token = ? AND state = 'pending' ORDER BY run_at, id").bind(lease).all<ScheduleRow>()).results ?? [];
  const report: ReleaseReport = { claimed: rows.length, released: [], superseded: [], failed: [], retry: [] };
  for (const row of rows) {
    try {
      const outcome = await releaseOne(db, row, lease, at);
      if (outcome.kind === "released") report.released.push({ owner: row.owner_type, id: row.owner_id, slug: outcome.slug, oldSlug: outcome.oldSlug });
      else if (outcome.kind === "superseded") report.superseded.push(row.id);
      else if (outcome.kind === "failed") report.failed.push(row.id);
      else report.retry.push(row.id);
    } catch (error) {
      const unique = /UNIQUE constraint failed/i.test(String(error));
      const final = unique || row.attempts >= MAX_ATTEMPTS;
      await db.prepare(`UPDATE schedules SET ${final ? "state = 'failed', " : ""}result = ?, lease_until = NULL, updated_at = ? WHERE id = ? AND lease_token = ? AND state = 'pending'`)
        .bind(unique ? "address is now used by another item" : String(error).slice(0, 300), at, row.id, lease).run();
      (final ? report.failed : report.retry).push(row.id);
    }
  }
  return report;
}

type Outcome = { kind: "released"; slug: string; oldSlug: string | null } | { kind: "superseded" | "failed" | "retry" };

async function settle(db: D1Database, row: ScheduleRow, lease: string, at: number, state: "superseded" | "failed" | "canceled", result: string): Promise<Outcome> {
  await db.batch([
    db.prepare("DELETE FROM media_usage WHERE owner_type = 'schedule' AND owner_id = ? AND EXISTS (SELECT 1 FROM schedules WHERE id = ? AND lease_token = ? AND state = 'pending')").bind(row.id, row.id, lease),
    db.prepare("UPDATE schedules SET state = ?, result = ?, done_at = ?, updated_at = ?, lease_until = NULL WHERE id = ? AND lease_token = ? AND state = 'pending'").bind(state, result, at, at, row.id, lease),
  ]);
  return { kind: state === "superseded" ? "superseded" : "failed" };
}

async function releaseOne(db: D1Database, row: ScheduleRow, lease: string, at: number): Promise<Outcome> {
  const table = SCHEDULE_TABLE[row.owner_type];
  const owner = await db.prepare(`SELECT * FROM ${table} WHERE id = ?`).bind(row.owner_id).first<Record<string, unknown>>();
  if (!owner || owner.deleted_at) return settle(db, row, lease, at, "canceled", "the item is in Trash or gone");
  if (Number(owner.live_gen ?? 0) !== row.base_live_gen) return settle(db, row, lease, at, "superseded", "the live copy changed after this was scheduled");
  const token = uid();
  const leaseCas = `AND live_gen = ? AND EXISTS (SELECT 1 FROM schedules WHERE id = ? AND state = 'pending' AND lease_token = ?)`;
  const leaseBinds = [row.base_live_gen, row.id, lease];
  const isLive = row.owner_type === "devlog" ? owner.status === "published" : owner.published_json != null;
  const oldSlug = isLive ? String(owner.slug ?? "") || null : null;
  const g = guardFor(row.owner_type, row.owner_id, token);
  const done = db.prepare(`UPDATE schedules SET state = 'done', result = 'released', done_at = ?, updated_at = ?, lease_until = NULL
    WHERE id = ? AND state = 'pending' AND lease_token = ? AND EXISTS (SELECT 1 FROM ${table} WHERE id = ? AND save_token = ?)`)
    .bind(at, at, row.id, lease, row.owner_id, token);
  const dropUsage = db.prepare(`DELETE FROM media_usage WHERE owner_type = 'schedule' AND owner_id = ? AND EXISTS (SELECT 1 FROM ${table} WHERE id = ? AND save_token = ?)`)
    .bind(row.id, row.owner_id, token);
  let stmts: D1PreparedStatement[];
  let slug: string;
  if (row.owner_type === "build" || row.owner_type === "game") {
    const live = row.owner_type === "build" ? buildLive : gameLive;
    stmts = live(db, { id: row.owner_id, bytes: row.payload_json, at, token, cas: { sql: leaseCas, binds: leaseBinds }, writeDraft: false, oldLive: oldSlug, reason: "scheduled release", cancel: null });
    slug = String((JSON.parse(row.payload_json) as { slug?: string }).slug ?? "");
  } else {
    const doc = { ...(JSON.parse(row.payload_json) as DevlogDoc), publish_at: new Date(row.run_at).toISOString() };
    slug = String(doc.slug ?? row.owner_id);
    // Keep later private edits: a never-live post's columns are its draft, so move them aside when they differ.
    let draftJson = (owner.draft_json as string | null) ?? null;
    if (owner.status !== "published") {
      const current: DevlogDoc = Object.fromEntries(DEVLOG_COLUMNS.map((c) => [c, (owner[c] as string | number | null) ?? null]));
      const differs = DEVLOG_COLUMNS.some((c) => c !== "publish_at" && (current[c] ?? null) !== (doc[c] ?? null));
      draftJson = differs ? JSON.stringify(current) : null;
    }
    const cols = DEVLOG_COLUMNS.filter((c) => c in doc);
    const main = db.prepare(`UPDATE devlog SET ${cols.map((c) => `${c} = ?`).join(", ")}, status = 'published', published_at = COALESCE(published_at, ?),
        draft_json = ?, live_gen = live_gen + 1, save_token = ? WHERE id = ? AND deleted_at IS NULL AND updated_at = ? ${leaseCas}`)
      .bind(...cols.map((c) => doc[c] ?? null), at, draftJson, token, row.owner_id, owner.updated_at, ...leaseBinds);
    const draftDoc = draftJson ? JSON.parse(draftJson) as DevlogDoc : null;
    const refs = [...devlogRefs(doc), ...(draftDoc ? devlogRefs(draftDoc, "draft.") : [])];
    stmts = [main, ...draftUsage(db, g, "devlog", row.owner_id, refs),
      ...devlogDependents(db, { id: row.owner_id, token, at, doc, oldLive: oldSlug, reason: "scheduled release", cancel: null })];
  }
  const results = await db.batch([...stmts, dropUsage, done]);
  if (!results[0]?.meta.changes) {
    // Someone saved or changed the item between our read and the batch: free the lease, the next tick tries again.
    await db.prepare("UPDATE schedules SET lease_until = NULL WHERE id = ? AND lease_token = ? AND state = 'pending'").bind(row.id, lease).run();
    return { kind: "retry" };
  }
  return { kind: "released", slug, oldSlug };
}

export async function listSchedules(db: D1Database, owner: string, id: string) {
  const r = await db.prepare("SELECT * FROM schedules WHERE owner_type = ? AND owner_id = ? ORDER BY created_at DESC LIMIT 20").bind(owner, id).all<ScheduleRow>();
  return (r.results ?? []).map(scheduleOut);
}
