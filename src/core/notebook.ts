/**
 * Notebook (admin "Projects"): plain write-ups with images, autosaved with a revision counter.
 * A PATCH must carry the rev it was based on; a stale rev gets 409 + the server copy, so two tabs never overwrite each other.
 */
import { z } from "zod";
import { now, uid } from "./db";

export const NOTE_STATUSES = ["idea", "writing", "ready", "built"] as const;
const SNAPSHOT_GAP = 2 * 60 * 1000;
const KEEP_REVISIONS = 200;

export const noteImage = z.object({
  id: z.string().max(64), key: z.string().max(200), original: z.string().max(200).default(""),
  widths: z.array(z.number().int()).max(12).default([]), w: z.number().nullable().default(null), h: z.number().nullable().default(null),
  alt: z.string().max(300).default(""), caption: z.string().max(500).default(""),
});
export type NoteImage = z.infer<typeof noteImage>;

export const notePatch = z.object({
  rev: z.number().int().min(1),
  title: z.string().max(140).optional(),
  slug: z.string().max(80).regex(/^[a-z0-9-]*$/).optional(),
  status: z.enum(NOTE_STATUSES).optional(),
  body: z.string().max(200_000).optional(),
  images: z.array(noteImage).max(60).optional(),
  /** "big-delete" forces a snapshot of the state before this change. */
  reason: z.enum(["autosave", "big-delete", "status"]).default("autosave"),
});

export interface NoteRow { id: string; slug: string; title: string; status: string; body: string; images_json: string; rev: number; created_at: number; updated_at: number; trashed_at: number | null }
export const noteOut = (r: NoteRow) => ({ id: r.id, slug: r.slug, title: r.title, status: r.status, body: r.body, images: JSON.parse(r.images_json) as NoteImage[], rev: r.rev, createdAt: r.created_at, updatedAt: r.updated_at, trashedAt: r.trashed_at });
export type Note = ReturnType<typeof noteOut>;

const get = (db: D1Database, id: string) => db.prepare("SELECT * FROM notes WHERE id = ?").bind(id).first<NoteRow>();

export async function listNotes(db: D1Database, trashed = false) {
  const r = await db.prepare(`SELECT id, slug, title, status, rev, updated_at, created_at, length(body) AS chars, json_array_length(images_json) AS images, substr(body, 1, 160) AS excerpt FROM notes WHERE trashed_at IS ${trashed ? "NOT " : ""}NULL ORDER BY updated_at DESC LIMIT 500`).all<Record<string, unknown>>();
  return r.results;
}

export async function createNote(db: D1Database, title: string, body: string) {
  const id = uid(), t = now();
  await db.prepare("INSERT INTO notes (id, title, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").bind(id, title, body, t, t).run();
  return noteOut((await get(db, id))!);
}

export async function readNote(db: D1Database, id: string) {
  const r = await get(db, id);
  return r ? noteOut(r) : null;
}

const snapshot = (db: D1Database, r: NoteRow, reason: string) =>
  db.prepare("INSERT INTO note_revisions (note_id, rev, title, status, body, images_json, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(r.id, r.rev, r.title, r.status, r.body, r.images_json, reason, now());

/** Applies a patch. Returns the saved note, or { conflict } with the server copy when the rev is stale. */
export async function patchNote(db: D1Database, id: string, p: z.infer<typeof notePatch>) {
  const cur = await get(db, id);
  if (!cur || cur.trashed_at) return null;
  if (p.rev !== cur.rev) return { conflict: noteOut(cur) };
  const last = await db.prepare("SELECT created_at FROM note_revisions WHERE note_id = ? ORDER BY id DESC LIMIT 1").bind(id).first<{ created_at: number }>();
  const changed = (p.body !== undefined && p.body !== cur.body) || (p.title !== undefined && p.title !== cur.title) || p.images !== undefined || (p.status !== undefined && p.status !== cur.status);
  const stmts: D1PreparedStatement[] = [];
  if (changed && (p.reason !== "autosave" || !last || now() - last.created_at > SNAPSHOT_GAP)) stmts.push(snapshot(db, cur, p.reason));
  const next = {
    title: p.title ?? cur.title, slug: p.slug ?? cur.slug, status: p.status ?? cur.status, body: p.body ?? cur.body,
    images_json: p.images ? JSON.stringify(p.images) : cur.images_json,
  };
  stmts.push(db.prepare("UPDATE notes SET title = ?, slug = ?, status = ?, body = ?, images_json = ?, rev = rev + 1, updated_at = ? WHERE id = ? AND rev = ?")
    .bind(next.title, next.slug, next.status, next.body, next.images_json, now(), id, cur.rev));
  stmts.push(db.prepare("DELETE FROM note_revisions WHERE note_id = ? AND id NOT IN (SELECT id FROM note_revisions WHERE note_id = ? ORDER BY id DESC LIMIT ?)").bind(id, id, KEEP_REVISIONS));
  await db.batch(stmts);
  return { note: noteOut((await get(db, id))!) };
}

export async function trashNote(db: D1Database, id: string, trashed: boolean) {
  await db.prepare("UPDATE notes SET trashed_at = ?, updated_at = ? WHERE id = ?").bind(trashed ? now() : null, now(), id).run();
}

export async function noteHistory(db: D1Database, id: string) {
  const r = await db.prepare("SELECT id, rev, title, status, reason, created_at, length(body) AS chars, json_array_length(images_json) AS images FROM note_revisions WHERE note_id = ? ORDER BY id DESC LIMIT 100").bind(id).all();
  return r.results;
}

export async function readRevision(db: D1Database, id: string, revId: number) {
  return db.prepare("SELECT * FROM note_revisions WHERE note_id = ? AND id = ?").bind(id, revId).first<Record<string, unknown>>();
}

/** Restores a snapshot. The current state is snapshotted first, so a restore can itself be undone. */
export async function restoreRevision(db: D1Database, id: string, revId: number) {
  const [cur, rev] = await Promise.all([get(db, id), readRevision(db, id, revId)]);
  if (!cur || !rev) return null;
  await db.batch([
    snapshot(db, cur, "before-restore"),
    db.prepare("UPDATE notes SET title = ?, status = ?, body = ?, images_json = ?, rev = rev + 1, updated_at = ?, trashed_at = NULL WHERE id = ?")
      .bind(rev.title, rev.status, rev.body, rev.images_json, now(), id),
  ]);
  return noteOut((await get(db, id))!);
}
