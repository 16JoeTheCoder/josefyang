/**
 * Weekly D1 → R2 backup (architecture §17.3, extended in Phase 2): one SQL file per run, keeping the last 8, plus a
 * manifest of the R2 objects the rows reference (backups/db-<date>.manifest.json).
 *
 * Restore (fresh disposable database): apply migrations/ first, then run the SQL file. Deletes run children-first and
 * inserts parents-first, so foreign keys hold at every step (defer_foreign_keys covers anything else).
 * Limits: media objects themselves are not copied (R2 keeps them; the manifest lets you check they exist); the dump is
 * built in memory, so a very large versions table would need paging; d1_migrations is not dumped (schema = migrations).
 */
export const TABLES = [
  "templates", "pages", "builds", "games", "devlog_taxonomy", "devlog", "milestones", "media", "media_usage", "settings", "versions",
  "schedules", "slug_aliases", "public_files", "catalog_order", "health", "notes", "note_revisions",
] as const;
const KEEP = 8;

const lit = (v: unknown): string =>
  v === null || v === undefined ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replace(/'/g, "''")}'`;

export async function backupSql(db: D1Database): Promise<{ sql: string; keys: string[]; counts: Record<string, number> }> {
  const lines: string[] = [`-- josefyang.com D1 backup ${new Date().toISOString()}`, "PRAGMA defer_foreign_keys = true;"];
  for (const t of [...TABLES].reverse()) lines.push(`DELETE FROM ${t};`);
  const counts: Record<string, number> = {};
  const keys = new Set<string>();
  for (const t of TABLES) {
    const { results } = await db.prepare(`SELECT * FROM ${t}`).all<Record<string, unknown>>();
    counts[t] = results.length;
    for (const row of results) {
      const cols = Object.keys(row);
      lines.push(`INSERT INTO ${t} (${cols.join(", ")}) VALUES (${cols.map((c) => lit(row[c])).join(", ")});`);
      if (t === "media" && typeof row.original_key === "string") keys.add(row.original_key);
      if (t === "public_files" && typeof row.key === "string") keys.add(row.key);
    }
  }
  return { sql: lines.join("\n"), keys: [...keys].sort(), counts };
}

export async function backupToR2(env: { DB: D1Database; MEDIA: R2Bucket }): Promise<string> {
  const { sql, keys, counts } = await backupSql(env.DB);
  const day = new Date().toISOString().slice(0, 10);
  const key = `backups/db-${day}.sql`;
  await env.MEDIA.put(key, sql, { httpMetadata: { contentType: "application/sql" } });
  await env.MEDIA.put(`backups/db-${day}.manifest.json`, JSON.stringify({ format: "josefyang-backup/1", at: new Date().toISOString(), counts, objects: keys }), { httpMetadata: { contentType: "application/json" } });
  const list = await env.MEDIA.list({ prefix: "backups/" });
  const dumps = list.objects.map((o) => o.key).filter((k) => k.endsWith(".sql")).sort();
  const old = dumps.slice(0, -KEEP).flatMap((k) => [k, k.replace(/\.sql$/, ".manifest.json")]);
  if (old.length) await env.MEDIA.delete(old);
  return key;
}

/**
 * Removes upload objects that never got a media row (failed or canceled uploads) once they are a day old.
 * Bounded to one listing page per run; a row-less object is never served, so this is tidiness, not privacy.
 */
export async function cleanupOrphans(env: { DB: D1Database; MEDIA: R2Bucket }, olderThanMs = 86_400_000): Promise<number> {
  const list = await env.MEDIA.list({ prefix: "m/", limit: 1000 });
  const cutoff = Date.now() - olderThanMs;
  const byPrefix = new Map<string, string[]>();
  for (const o of list.objects) {
    if (o.uploaded.getTime() > cutoff) continue;
    const prefix = o.key.split("/").slice(0, 2).join("/");
    byPrefix.set(prefix, [...(byPrefix.get(prefix) ?? []), o.key]);
  }
  if (!byPrefix.size) return 0;
  const prefixes = [...byPrefix.keys()];
  const known = new Set<string>();
  for (let i = 0; i < prefixes.length; i += 50) {
    const part = prefixes.slice(i, i + 50);
    const r = await env.DB.prepare(`SELECT key_prefix FROM media WHERE key_prefix IN (${part.map(() => "?").join(",")})`).bind(...part).all<{ key_prefix: string }>();
    for (const x of r.results ?? []) known.add(x.key_prefix);
  }
  const doomed = prefixes.filter((p) => !known.has(p)).flatMap((p) => byPrefix.get(p)!);
  if (doomed.length) await env.MEDIA.delete(doomed);
  return doomed.length;
}
