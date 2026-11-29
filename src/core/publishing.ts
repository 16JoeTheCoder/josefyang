/**
 * Live writes shared by manual publish and scheduled release (Phase 2). Each function returns the statements of one
 * D1 batch: the main UPDATE (which carries the caller's compare-and-set) followed by token-guarded dependents.
 * See src/core/guard.ts for the rule and plan.md "Design" for the lifecycle.
 */
import { buildMedia, sectionMedia } from "./content";
import { mediaRefs as fieldMediaRefs } from "./fields";
import { gameFields } from "./game-fields";
import { mediaRefs as blockMediaRefs, parseBlocksJson } from "./blocks";
import {
  aliasStmts, cancelSchedules, exposeMedia, guardFor, liveUsage, refKeys, snapshotStmt, type Guard, type Owner,
} from "./guard";
import type { Section } from "./module";

const parse = <T>(s: string | null | undefined, fb: T): T => { if (!s) return fb; try { return JSON.parse(s) as T; } catch { return fb; } };

/** Common dependents of any live change: exposure, live usage, aliases, a version row, pending schedule cancel. */
function dependents(db: D1Database, g: Guard, owner: Exclude<Owner, "page">, id: string, o: {
  at: number; refs: { mediaId: string; path: string }[]; keys: string[]; oldLive: string | null; newLive: string;
  snapshot: unknown; reason: string; cancel: string | null;
}): D1PreparedStatement[] {
  return [
    exposeMedia(db, g, o.at, o.refs.map((r) => r.mediaId), o.keys),
    // Devlog keeps its own usage rows (live paths + "draft." paths, rewritten on every guarded save).
    ...(owner === "devlog" ? [] : liveUsage(db, g, owner, id, o.refs)),
    ...aliasStmts(db, g, owner, id, o.oldLive, o.newLive, o.at),
    snapshotStmt(db, g, owner, id, o.snapshot, o.reason, o.at),
    ...(o.cancel ? cancelSchedules(db, g, owner, id, o.cancel, o.at) : []),
  ];
}

export interface LiveOpts {
  id: string;
  /** Exact validated bytes that go live. */
  bytes: string;
  at: number;
  token: string;
  /** Extra compare-and-set condition (SQL starting with AND) and its binds. */
  cas: { sql: string; binds: unknown[] };
  /** Manual publish also stores the bytes as the draft (its CAS proved the draft is exactly what was validated). */
  writeDraft: boolean;
  oldLive: string | null;
  reason: string;
  /** Pending schedules to cancel (manual publish); null for a scheduled release (it is the schedule). */
  cancel: string | null;
}

interface BuildMetaLite { kind: string; status: string; featured: boolean; homeOrder: number | null; summary: { value: string }; skills: { name: { value: string } }[]; title: { value: string }; startedOn: string }

export function buildLive(db: D1Database, o: LiveOpts): D1PreparedStatement[] {
  const doc = parse<{ slug: string; meta: BuildMetaLite; sections: Section[] }>(o.bytes, { slug: "", meta: {} as BuildMetaLite, sections: [] });
  const m = doc.meta;
  const g = guardFor("build", o.id, o.token);
  const main = db.prepare(`UPDATE builds SET published_json = ?, ${o.writeDraft ? "draft_json = ?, " : ""}published_at = ?, live_gen = live_gen + 1, save_token = ?,
      slug = ?, kind = ?, status = ?, featured = ?, home_order = ?, summary = ?, skills_json = ?, title = ?, started_on = ?
      WHERE id = ? AND deleted_at IS NULL ${o.cas.sql}`)
    .bind(o.bytes, ...(o.writeDraft ? [o.bytes] : []), o.at, o.token, doc.slug, m.kind, m.status, m.featured ? 1 : 0, m.homeOrder ?? null,
      m.summary?.value ?? "", JSON.stringify((m.skills ?? []).map((s) => s.name.value)), m.title?.value ?? "", m.startedOn || null, o.id, ...o.cas.binds);
  const out = [main];
  if (m.status === "bench") {
    // One build on the bench (architecture §6.4): the others move back to in progress. Their drafts change only when they
    // also say bench, and then their revision moves on, so an open editor gets a clear conflict instead of a silent overwrite.
    out.push(db.prepare(`UPDATE builds SET status = 'in_progress', live_gen = live_gen + 1,
        published_json = CASE WHEN JSON_VALID(published_json) THEN JSON_SET(published_json, '$.meta.status', 'in_progress') ELSE published_json END,
        draft_json = CASE WHEN JSON_VALID(draft_json) AND JSON_EXTRACT(draft_json, '$.meta.status') = 'bench' THEN JSON_SET(draft_json, '$.meta.status', 'in_progress') ELSE draft_json END,
        updated_at = CASE WHEN JSON_VALID(draft_json) AND JSON_EXTRACT(draft_json, '$.meta.status') = 'bench' THEN updated_at + 1 ELSE updated_at END
        WHERE id != ? AND status = 'bench' AND deleted_at IS NULL AND EXISTS (SELECT 1 FROM builds WHERE id = ? AND save_token = ?)`)
      .bind(o.id, o.id, o.token));
  }
  const refs = [...buildMedia(doc.meta), ...sectionMedia(doc.sections ?? [])];
  out.push(...dependents(db, g, "build", o.id, { at: o.at, refs, keys: refKeys(o.bytes), oldLive: o.oldLive, newLive: doc.slug, snapshot: o.bytes, reason: o.reason, cancel: o.cancel }));
  return out;
}

export function gameLive(db: D1Database, o: LiveOpts): D1PreparedStatement[] {
  const doc = parse<{ slug: string; game: Record<string, unknown> }>(o.bytes, { slug: "", game: {} });
  const g = guardFor("game", o.id, o.token);
  const main = db.prepare(`UPDATE games SET published_json = ?, ${o.writeDraft ? "draft_json = ?, " : ""}published_at = ?, slug = ?, live_gen = live_gen + 1, save_token = ?
      WHERE id = ? AND deleted_at IS NULL ${o.cas.sql}`)
    .bind(o.bytes, ...(o.writeDraft ? [o.bytes] : []), o.at, doc.slug, o.token, o.id, ...o.cas.binds);
  const refs = fieldMediaRefs(gameFields, doc.game, "game");
  return [main, ...dependents(db, g, "game", o.id, { at: o.at, refs, keys: refKeys(o.bytes), oldLive: o.oldLive, newLive: doc.slug, snapshot: o.bytes, reason: o.reason, cancel: o.cancel })];
}

/** Devlog live columns (the shape saveDevlog builds). */
export const DEVLOG_COLUMNS = ["slug", "title", "excerpt", "body", "build_id", "hero_media_id", "media_ids", "read_minutes", "entry_date", "blocks_json", "type",
  "tags_json", "tag_ids_json", "categories_json", "sites_json", "game_slug", "game_id", "publish_at", "seo_title", "seo_description"] as const;
export type DevlogDoc = Partial<Record<(typeof DEVLOG_COLUMNS)[number], string | number | null>>;

export function devlogRefs(doc: DevlogDoc, prefix = ""): { mediaId: string; path: string }[] {
  const hero = parse<{ mediaId?: string | null } | null>(doc.hero_media_id as string | null, null);
  const images = parse<{ mediaId?: string | null }[]>(doc.media_ids as string | null, []);
  return [
    ...blockMediaRefs(parseBlocksJson(doc.blocks_json as string | null)).map((m) => ({ mediaId: m.mediaId, path: prefix + m.path })),
    ...(hero?.mediaId ? [{ mediaId: hero.mediaId, path: prefix + "hero" }] : []),
    ...images.flatMap((im, i) => (im?.mediaId ? [{ mediaId: im.mediaId, path: prefix + "images[" + i + "]" }] : [])),
  ];
}
export const devlogKeys = (doc: DevlogDoc) => refKeys(doc.hero_media_id as string | null, doc.media_ids as string | null, doc.blocks_json as string | null);

/** Dependents of a devlog live change (the main UPDATE is written by the caller: manual save or release). */
export function devlogDependents(db: D1Database, o: { id: string; token: string; at: number; doc: DevlogDoc; oldLive: string | null; reason: string; cancel: string | null }): D1PreparedStatement[] {
  const g = guardFor("devlog", o.id, o.token);
  return dependents(db, g, "devlog", o.id, {
    at: o.at, refs: devlogRefs(o.doc), keys: devlogKeys(o.doc), oldLive: o.oldLive, newLive: String(o.doc.slug ?? o.id),
    snapshot: o.doc, reason: o.reason, cancel: o.cancel,
  });
}
