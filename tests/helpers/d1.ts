/**
 * Minimal D1 stand-in over node:sqlite for unit tests (Phase 2). Mirrors the parts we rely on: prepare/bind,
 * first/all/run, and batch = one transaction (all statements run; any error rolls the whole batch back).
 * It is not D1: no network, no replicas, single process. HTTP-level checks run against `wrangler dev` instead.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

type V = string | number | null | bigint | Uint8Array;
const norm = (v: unknown): V => (v === undefined ? null : typeof v === "boolean" ? (v ? 1 : 0) : (v as V));
const isRead = (sql: string) => /^\s*(SELECT|WITH|PRAGMA)\b/i.test(sql);

export class Stmt {
  constructor(private db: DatabaseSync, readonly sql: string, private binds: unknown[] = []) {}
  bind(...b: unknown[]) { return new Stmt(this.db, this.sql, b); }
  private prep() { return this.db.prepare(this.sql); }
  exec(): { results: Record<string, unknown>[]; success: true; meta: { changes: number; last_row_id: number } } {
    const st = this.prep();
    const args = this.binds.map(norm);
    if (isRead(this.sql)) return { results: st.all(...args) as Record<string, unknown>[], success: true, meta: { changes: 0, last_row_id: 0 } };
    const r = st.run(...args);
    return { results: [], success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  }
  async first<T>(col?: string): Promise<T | null> { const r = this.exec().results[0]; return (r ? (col ? r[col] : { ...r }) : null) as T | null; }
  async all<T>() { const r = this.exec(); return { ...r, results: r.results.map((x) => ({ ...x })) as T[] }; }
  async run() { return this.exec(); }
}

export class TestD1 {
  readonly raw: DatabaseSync;
  constructor() { this.raw = new DatabaseSync(":memory:"); this.raw.exec("PRAGMA foreign_keys = ON"); }
  prepare(sql: string) { return new Stmt(this.raw, sql); }
  async batch(stmts: Stmt[]) {
    this.raw.exec("BEGIN");
    try { const out = stmts.map((s) => s.exec()); this.raw.exec("COMMIT"); return out; }
    catch (e) { this.raw.exec("ROLLBACK"); throw e; }
  }
  async exec(sql: string) { this.raw.exec(sql); return { count: 0, duration: 0 }; }
  /** Applies migrations/0001… up to and including `upto` (e.g. "0006"). */
  migrate(upto = "9999", from = "0000") {
    const dir = join(__dirname, "../../migrations");
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) {
      const n = f.slice(0, 4);
      if (n > from && n <= upto) this.raw.exec(readFileSync(join(dir, f), "utf8"));
    }
    return this;
  }
  q<T = Record<string, unknown>>(sql: string, ...b: unknown[]): T[] { return this.raw.prepare(sql).all(...b.map(norm)).map((x) => ({ ...x })) as T[]; }
  one<T = Record<string, unknown>>(sql: string, ...b: unknown[]): T | undefined { return this.q<T>(sql, ...b)[0]; }
  run(sql: string, ...b: unknown[]) { this.raw.prepare(sql).run(...b.map(norm)); }
}

export const asD1 = (t: TestD1) => t as unknown as D1Database;
