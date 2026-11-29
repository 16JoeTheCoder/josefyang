/**
 * Phase 2 publishing contracts on a real SQLite engine (node:sqlite D1 shim, tests/helpers/d1.ts):
 * migrations over old data, guarded dependents, schedule capture/release/collision/retry, aliases, catalog, backup.
 */
import { describe, expect, it } from "vitest";
import { TestD1, asD1 } from "./helpers/d1";
import { buildLive, gameLive } from "../src/core/publishing";
import { captureSchedule, releaseDue, reschedule, cancelSchedule, nextTick, LEASE_MS, type ScheduleRow } from "../src/core/schedule";
import { resolveAlias } from "../src/core/guard";
import { leadOf, rankGames } from "../src/core/games";
import { catalogDetail, catalogList, launchUrl } from "../src/core/catalog";
import { listPosts } from "../src/core/posts";
import { backupSql, TABLES } from "../src/core/backup";

const T0 = Date.UTC(2026, 10, 28, 3, 0, 0);
const img = (key: string, id: string) => ({ mediaId: id, key, widths: [480, 960], original: "orig.png", w: 1600, h: 900, focal: { x: 0.5, y: 0.5 }, zoom: 1, mode: "fill", alt: "A" });

function gameDoc(slug: string, over: Record<string, unknown> = {}) {
  return { slug, game: { name: { value: slug.toUpperCase() }, tagline: { value: "t" }, description: { value: "d" }, url: "", status: "development", featured: false, priority: 0, ...over } };
}
function addGame(db: TestD1, id: string, slug: string, sort: number, live: Record<string, unknown> | null, draft = live ?? gameDoc(slug)) {
  db.run("INSERT INTO games (id, slug, draft_json, published_json, sort, draft_sort, updated_at, published_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    id, slug, JSON.stringify(draft), live ? JSON.stringify(live) : null, sort, sort, 100, live ? 50 : null);
}
function addMedia(db: TestD1, id: string, key: string, publicAt: number | null = null) {
  db.run("INSERT INTO media (id, original_key, key_prefix, variants_json, created_at, public_at) VALUES (?, ?, ?, '{\"widths\":[480,960]}', 1, ?)", id, `${key}/orig.png`, key, publicAt);
}
const fresh = () => new TestD1().migrate();

describe("migration 0009 over existing data", () => {
  it("data from before 0007: associations, order, media classes, CV history", () => {
    const db = new TestD1().migrate("0006");
    db.run("INSERT INTO games (id, slug, draft_json, published_json, sort, updated_at) VALUES ('gA','alpha','{}','{}',0,5),('gB','beta','{}',NULL,0,3),('gC','gamma','{}','{}',2,1)");
    db.run(`INSERT INTO devlog (id, slug, title, body, status, created_at, updated_at, game_slug, tags_json, hero_media_id) VALUES
      ('d1','one','One','', 'published', 1, 1, 'alpha', '["Physics"]', '{"mediaId":"m1","key":"m/aaaa000000000001"}'),
      ('d2','two','Two','', 'draft', 2, 2, 'lost-game', '[]', NULL),
      ('d3','three','Three','', 'draft', 3, 3, NULL, '[]', NULL)`);
    db.run("INSERT INTO media (id, original_key, variants_json, created_at) VALUES ('m1','m/aaaa000000000001/orig.png','{}',1),('m2','m/aaaa000000000002/orig.png','{}',1),('m3','m/aaaa000000000003/orig.png','{}',1)");
    db.run(`INSERT INTO versions (owner_type, owner_id, snapshot_json, reason, created_at) VALUES ('build','b','{"meta":{"x":{"key":"m/aaaa000000000003"}}}','publish',1),
      ('settings','all','{"cv":{"fileKey":"cv/old1/josef-yang-cv.pdf"}}','publish',2)`);
    db.run(`INSERT INTO settings (key, draft_json, published_json, updated_at) VALUES ('cv','{"fileKey":"cv/new2/josef-yang-cv.pdf"}','{"fileKey":"cv/new2/josef-yang-cv.pdf"}',9)`);
    db.migrate("9999", "0006");
    expect(db.q("SELECT id, game_id, game_slug FROM devlog ORDER BY id")).toEqual([
      { id: "d1", game_id: "gA", game_slug: "alpha" }, { id: "d2", game_id: null, game_slug: "lost-game" }, { id: "d3", game_id: null, game_slug: null }]);
    // Visible order before (sort, updated_at) was gamma? no: sort 0 ties broken by updated_at: beta(3), alpha(5), then gamma(2).
    expect(db.q("SELECT id, sort, draft_sort FROM games ORDER BY sort").map((r) => r.id)).toEqual(["gB", "gA", "gC"]);
    expect(db.q("SELECT id, public_at IS NOT NULL AS pub, legacy_exposed, key_prefix FROM media ORDER BY id")).toEqual([
      { id: "m1", pub: 1, legacy_exposed: 1, key_prefix: "m/aaaa000000000001" },
      { id: "m2", pub: 0, legacy_exposed: 1, key_prefix: "m/aaaa000000000002" },
      { id: "m3", pub: 1, legacy_exposed: 1, key_prefix: "m/aaaa000000000003" }]);
    expect(db.q("SELECT key FROM public_files ORDER BY key").map((r) => r.key)).toEqual(["cv/new2/josef-yang-cv.pdf", "cv/old1/josef-yang-cv.pdf"]);
    expect(db.one("SELECT tag_ids_json FROM devlog WHERE id = 'd1'")?.tag_ids_json).toMatch(/legacy-tag-/); // 0007 still ran on old rows
  });

  it("data through 0007 (staged drafts, taxonomy) and a fresh database", () => {
    const db = new TestD1().migrate("0008");
    db.run(`INSERT INTO devlog (id, slug, title, body, status, created_at, updated_at, draft_json, save_token, categories_json) VALUES
      ('s1','live','Live','', 'published', 1, 7, '{"title":"Staged"}', 'tok', '["category-failure"]')`);
    db.migrate("9999", "0008");
    expect(db.one("SELECT draft_json, live_gen, deleted_at, categories_json FROM devlog")).toEqual({ draft_json: '{"title":"Staged"}', live_gen: 0, deleted_at: null, categories_json: '["category-failure"]' });
    const f = fresh();
    expect(f.one("SELECT rev, published_rev FROM catalog_order WHERE id = 'games'")).toEqual({ rev: 1, published_rev: 1 });
    expect(f.q("SELECT name FROM sqlite_master WHERE name = 'idx_schedules_one_pending'")).toHaveLength(1);
  });
});

describe("guarded live writes", () => {
  it("a losing compare-and-set changes nothing: no exposure, aliases, versions or usage", async () => {
    const db = fresh();
    addMedia(db, "m1", "m/bbbb000000000001");
    addGame(db, "g1", "old", 1, gameDoc("old"));
    const bytes = JSON.stringify(gameDoc("new", { cover: img("m/bbbb000000000001", "m1") }));
    const stale = gameLive(asD1(db), { id: "g1", bytes, at: T0, token: "t1", cas: { sql: "AND updated_at = ?", binds: [99] }, writeDraft: true, oldLive: "old", reason: "publish", cancel: "x" });
    const res = await asD1(db).batch(stale);
    expect(res[0]!.meta.changes).toBe(0);
    expect(db.one("SELECT public_at FROM media")?.public_at).toBeNull();
    expect(db.q("SELECT * FROM slug_aliases")).toHaveLength(0);
    expect(db.q("SELECT * FROM versions")).toHaveLength(0);
    expect(db.q("SELECT * FROM media_usage")).toHaveLength(0);
    // The winner publishes the exact bytes, exposes the referenced asset, records the alias and a version.
    await asD1(db).batch(gameLive(asD1(db), { id: "g1", bytes, at: T0, token: "t2", cas: { sql: "AND updated_at = ?", binds: [100] }, writeDraft: true, oldLive: "old", reason: "publish", cancel: "x" }));
    expect(db.one("SELECT published_json, draft_json, slug, live_gen FROM games")).toEqual({ published_json: bytes, draft_json: bytes, slug: "new", live_gen: 1 });
    expect(db.one("SELECT public_at FROM media")?.public_at).toBe(T0);
    expect(db.q("SELECT slug, owner_id FROM slug_aliases")).toEqual([{ slug: "old", owner_id: "g1" }]);
    expect(await resolveAlias(asD1(db), "game", "old")).toEqual({ id: "g1", slug: "new" });
    expect(db.q("SELECT field_path FROM media_usage")).toEqual([{ field_path: "live:game.cover" }]);
  });

  it("bench rule moves another bench build's draft forward only when its draft says bench", async () => {
    const db = fresh();
    const doc = (slug: string, status: string) => JSON.stringify({ slug, meta: { title: { value: slug }, status, kind: "hardware", featured: false, summary: { value: "" }, skills: [], startedOn: "" }, sections: [] });
    db.run("INSERT INTO builds (id, slug, kind, status, template_id, template_ver, draft_json, published_json, updated_at) VALUES ('a','a','hardware','bench','build-default',1,?,?,10),('b','b','hardware','in_progress','build-default',1,?,NULL,10)",
      doc("a", "bench"), doc("a", "bench"), doc("b", "bench"));
    await asD1(db).batch(buildLive(asD1(db), { id: "b", bytes: doc("b", "bench"), at: T0, token: "tb", cas: { sql: "AND updated_at = ?", binds: [10] }, writeDraft: true, oldLive: null, reason: "publish", cancel: null }));
    const a = db.one<{ status: string; updated_at: number; draft_json: string; published_json: string }>("SELECT * FROM builds WHERE id = 'a'")!;
    expect(a.status).toBe("in_progress");
    expect(JSON.parse(a.published_json).meta.status).toBe("in_progress");
    expect(a.updated_at).toBe(11); // an open editor on "a" now gets a clear conflict
  });
});

describe("schedules", () => {
  async function setup() {
    const db = fresh();
    addMedia(db, "m1", "m/cccc000000000001");
    addGame(db, "g1", "ring", 1, null);
    const payload = JSON.stringify(gameDoc("ring", { cover: img("m/cccc000000000001", "m1") }));
    const s = await captureSchedule(asD1(db), { owner: "game", id: "g1", payload, draftRev: 100, baseLiveGen: 0, runAt: T0 + 3600_000, tz: "Asia/Jakarta", refs: [{ mediaId: "m1", path: "game.cover" }], at: T0 });
    return { db, payload, s: s! };
  }

  it("captures the exact bytes; later private saves do not change what is released", async () => {
    const { db, payload, s } = await setup();
    expect(s.state).toBe("pending");
    expect(db.one("SELECT public_at FROM media")?.public_at).toBeNull(); // staged until release
    db.run("UPDATE games SET draft_json = ?, updated_at = 200 WHERE id = 'g1'", JSON.stringify(gameDoc("ring", { tagline: { value: "later private edit" } })));
    expect((await releaseDue(asD1(db), T0)).claimed).toBe(0); // not due yet
    const r = await releaseDue(asD1(db), T0 + 3600_000);
    expect(r.released).toEqual([{ owner: "game", id: "g1", slug: "ring", oldSlug: null }]);
    const g = db.one<{ published_json: string; draft_json: string; updated_at: number }>("SELECT * FROM games")!;
    expect(g.published_json).toBe(payload);
    expect(JSON.parse(g.draft_json).game.tagline.value).toBe("later private edit");
    expect(g.updated_at).toBe(200); // release never conflicts with the editor
    expect(db.one("SELECT public_at FROM media")?.public_at).toBe(T0 + 3600_000);
    expect(db.q("SELECT * FROM media_usage WHERE owner_type = 'schedule'")).toHaveLength(0);
    // Repeated and late ticks are no-ops.
    expect((await releaseDue(asD1(db), T0 + 7200_000)).claimed).toBe(0);
    expect(db.q("SELECT reason FROM versions").map((v) => v.reason)).toEqual(["scheduled release"]);
  });

  it("one pending schedule per item, stale captures refused, reschedule and cancel", async () => {
    const { db, s } = await setup();
    expect(await captureSchedule(asD1(db), { owner: "game", id: "g1", payload: "{}", draftRev: 99, baseLiveGen: 0, runAt: T0, tz: "UTC", refs: [], at: T0 })).toBeNull();
    const s2 = await captureSchedule(asD1(db), { owner: "game", id: "g1", payload: JSON.stringify(gameDoc("ring")), draftRev: 100, baseLiveGen: 0, runAt: T0 + 60_000, tz: "UTC", refs: [], at: T0 });
    expect(db.q("SELECT id, state FROM schedules ORDER BY created_at, state")).toEqual(expect.arrayContaining([{ id: s.id, state: "canceled" }, { id: s2!.id, state: "pending" }]));
    expect((await reschedule(asD1(db), s2!.id, T0 + 120_000, "UTC", T0))?.run_at).toBe(T0 + 120_000);
    expect(await cancelSchedule(asD1(db), s2!.id, T0)).toBe(true);
    expect(await cancelSchedule(asD1(db), s2!.id, T0)).toBe(false);
    expect(await reschedule(asD1(db), s2!.id, T0, "UTC", T0)).toBeNull();
  });

  it("a live change after capture supersedes the schedule instead of overwriting it", async () => {
    const { db, s } = await setup();
    db.run("UPDATE games SET published_json = '{\"slug\":\"ring\"}', live_gen = live_gen + 1 WHERE id = 'g1'"); // manual publish elsewhere
    const r = await releaseDue(asD1(db), T0 + 3600_000);
    expect(r.superseded).toEqual([s.id]);
    expect(db.one("SELECT published_json FROM games")?.published_json).toBe('{"slug":"ring"}');
  });

  it("concurrent ticks release once; a crashed claim is retried after its lease; missed runs catch up", async () => {
    const { db } = await setup();
    const late = T0 + 30 * 86_400_000; // a month of missed cron runs
    // Simulate a tick that claimed the row and died.
    db.run("UPDATE schedules SET lease_token = 'dead', lease_until = ?, attempts = 1", late + LEASE_MS);
    expect((await releaseDue(asD1(db), late)).claimed).toBe(0);
    const [a, b] = await Promise.all([releaseDue(asD1(db), late + LEASE_MS + 1), releaseDue(asD1(db), late + LEASE_MS + 1)]);
    expect(a.released.length + b.released.length).toBe(1);
    expect(db.one("SELECT state, attempts FROM schedules")).toEqual({ state: "done", attempts: 2 });
    expect(db.one("SELECT live_gen FROM games")?.live_gen).toBe(1);
  });

  it("an address taken meanwhile fails the release cleanly (nothing half-applied)", async () => {
    const { db, s } = await setup();
    addGame(db, "g2", "ring-x", 2, gameDoc("ring-x"));
    db.run("UPDATE games SET slug = 'ring-old' WHERE id = 'g1'");
    db.run("UPDATE games SET slug = 'ring' WHERE id = 'g2'");
    const r = await releaseDue(asD1(db), T0 + 3600_000);
    expect(r.failed).toEqual([s.id]);
    expect(db.one("SELECT published_json, live_gen FROM games WHERE id = 'g1'")).toEqual({ published_json: null, live_gen: 0 });
    expect(db.one("SELECT public_at FROM media")?.public_at).toBeNull();
  });

  it("devlog release keeps later private edits of a never-live post in its draft", async () => {
    const db = fresh();
    db.run("INSERT INTO devlog (id, slug, title, excerpt, body, status, created_at, updated_at, entry_date, sites_json) VALUES ('p','post','Approved','', 'b', 'draft', 1, 10, '2026-11-28', '[\"main\"]')");
    const payload = JSON.stringify({ slug: "post", title: "Approved", excerpt: "", body: "b", entry_date: "2026-11-28", sites_json: '["main"]', type: "note" });
    await captureSchedule(asD1(db), { owner: "devlog", id: "p", payload, draftRev: 10, baseLiveGen: 0, runAt: T0, tz: "UTC", refs: [], at: T0 - 1 });
    db.run("UPDATE devlog SET title = 'Private rewrite', updated_at = 11 WHERE id = 'p'");
    await releaseDue(asD1(db), T0);
    const row = db.one<{ title: string; status: string; publish_at: string; draft_json: string }>("SELECT * FROM devlog")!;
    expect(row.status).toBe("published");
    expect(row.title).toBe("Approved");
    expect(row.publish_at).toBe(new Date(T0).toISOString());
    expect(JSON.parse(row.draft_json).title).toBe("Private rewrite");
  });

  it("expected window: the next :07 tick", () => {
    expect(new Date(nextTick(Date.UTC(2026, 0, 1, 10, 5))).toISOString()).toBe("2026-01-01T10:07:00.000Z");
    expect(new Date(nextTick(Date.UTC(2026, 0, 1, 10, 8))).toISOString()).toBe("2026-01-01T11:07:00.000Z");
  });
});

describe("catalog contract", () => {
  it("neutral priority keeps manual order; multiple Featured keep the legacy lead", () => {
    const items = [{ id: "a", featured: false, priority: 0, order: 1 }, { id: "b", featured: true, priority: 0, order: 2 }, { id: "c", featured: true, priority: 0, order: 3 }];
    expect(leadOf(items)).toBe("b");
    expect(rankGames(items).map((x) => x.id)).toEqual(["a", "b", "c"]);
    expect(rankGames([...items, { id: "d", featured: false, priority: 2, order: 4 }]).map((x) => x.id)).toEqual(["d", "a", "b", "c"]);
  });

  it("lists published games only, absolute media, no draft fields; detail and updates; unknown is null", async () => {
    const db = fresh();
    addMedia(db, "m1", "m/dddd000000000001", 1);
    addGame(db, "g1", "alpha", 2, gameDoc("alpha", { featured: true, url: "https://alpha.example.com", cover: img("m/dddd000000000001", "m1") }), gameDoc("alpha", { tagline: { value: "SECRET DRAFT" } }));
    addGame(db, "g2", "beta", 1, gameDoc("beta"));
    addGame(db, "g3", "draft-only", 3, null);
    db.run("UPDATE games SET deleted_at = 5, published_json = '{}' WHERE id = 'g2'");
    db.run("INSERT INTO devlog (id, slug, title, excerpt, body, status, created_at, updated_at, entry_date, sites_json, game_slug, game_id) VALUES ('p','ring','Ring','e','b','published',1,1,'2026-11-01','[\"games\"]','alpha','g1')");
    const env = { siteOrigin: "https://josefyang.com", apiOrigin: "https://josefyang.com", mediaBase: "https://josefyang.com/media", gameHost: "game.josefyang.com" };
    const list = await catalogList(asD1(db), env);
    expect(list.items.map((x) => x.slug)).toEqual(["alpha"]);
    expect(list.lead).toBe("g1");
    expect(JSON.stringify(list)).not.toMatch(/SECRET|mediaId|draft/);
    expect(list.items[0]!.cover!.src).toBe("https://josefyang.com/media/m/dddd000000000001/960.webp");
    expect(list.items[0]!.url).toBe("https://game.josefyang.com/alpha");
    const d = await catalogDetail(asD1(db), env, "alpha");
    expect(d!.updates).toEqual([{ title: "Ring", url: "https://game.josefyang.com/devlog/ring", date: "2026-11-01", excerpt: "e" }]);
    expect(await catalogDetail(asD1(db), env, "beta")).toBeNull();
    expect(launchUrl("http://x.com")).toBeNull();
    expect(launchUrl("https://alpha.example.com")).toBe("https://alpha.example.com/");
  });
});

describe("posts feed compatibility (josefyang-posts/1)", () => {
  it("game filter follows renames and keeps unknown legacy slugs; game-only canonical is the catalog", async () => {
    const db = fresh();
    addGame(db, "g1", "new-name", 1, gameDoc("new-name"));
    db.run("INSERT INTO slug_aliases (owner_type, slug, owner_id, created_at) VALUES ('game', 'old-name', 'g1', 1)");
    db.run(`INSERT INTO devlog (id, slug, title, excerpt, body, status, created_at, updated_at, entry_date, sites_json, game_slug, game_id, publish_at) VALUES
      ('a','shared','Shared','', 'b','published',1,1,'2026-11-03','["main","games"]','old-name','g1',NULL),
      ('b','only','Only','', 'b','published',2,1,'2026-11-02','["games"]','old-name','g1',NULL),
      ('c','legacy','Legacy','', 'b','published',3,1,'2026-11-01','["games"]','mystery',NULL,NULL),
      ('d','future','Future','', 'b','published',4,1,'2026-11-04','["games"]','new-name','g1','2099-01-01T00:00:00.000Z'),
      ('e','gone','Gone','', 'b','draft',5,1,'2026-11-05','["games"]','new-name','g1',NULL)`);
    const o = { mode: "published" as const, site: "games" as const, gameHost: "game.josefyang.com", now: new Date(T0) };
    const byOld = await listPosts(asD1(db), { ...o, game: "old-name" });
    const byNew = await listPosts(asD1(db), { ...o, game: "new-name" });
    expect(byOld.map((p) => p.slug)).toEqual(["shared", "only"]);
    expect(byNew.map((p) => p.slug)).toEqual(["shared", "only"]);
    expect(byNew.map((p) => p.url)).toEqual(["https://josefyang.com/devlog/shared", "https://game.josefyang.com/devlog/only"]);
    expect(byNew[0]!.game).toBe("new-name");
    expect((await listPosts(asD1(db), { ...o, game: "mystery" })).map((p) => [p.slug, p.game, p.gameId])).toEqual([["legacy", "mystery", null]]);
    expect(Object.keys(byNew[0]!).sort()).toEqual(["build", "cover", "date", "excerpt", "game", "gameId", "html", "readMinutes", "slug", "tags", "title", "type", "url"]);
  });
});

describe("backup and restore", () => {
  it("restores every table into a fresh database with foreign keys intact", async () => {
    const db = fresh();
    addMedia(db, "m1", "m/eeee000000000001", 1);
    addGame(db, "g1", "alpha", 1, gameDoc("alpha"));
    db.run("INSERT INTO builds (id, slug, kind, status, template_id, template_ver, draft_json, updated_at) VALUES ('b1','b1','hardware','bench','build-default',1,'{}',1)");
    db.run("INSERT INTO devlog (id, slug, title, body, status, created_at, updated_at, build_id) VALUES ('d1','d1','D','', 'draft', 1, 1, 'b1')");
    db.run("INSERT INTO media_usage (media_id, owner_type, owner_id, field_path) VALUES ('m1','game','g1','live:game.cover')");
    db.run("INSERT INTO slug_aliases VALUES ('game','old','g1',1)");
    db.run("INSERT INTO public_files VALUES ('cv/x/josef-yang-cv.pdf', 1)");
    await captureSchedule(asD1(db), { owner: "game", id: "g1", payload: "{}", draftRev: 100, baseLiveGen: 0, runAt: T0, tz: "UTC", refs: [], at: T0 });
    db.run("UPDATE games SET deleted_at = 9 WHERE id = 'g1'"); // retained in Trash
    const { sql, keys, counts } = await backupSql(asD1(db));
    expect(keys).toEqual(["cv/x/josef-yang-cv.pdf", "m/eeee000000000001/orig.png"]);
    const restored = fresh();
    restored.raw.exec(sql);
    for (const t of TABLES) expect(restored.q(`SELECT COUNT(*) AS n FROM ${t}`)[0]!.n, t).toBe(counts[t]);
    expect(restored.q("PRAGMA foreign_key_check")).toEqual([]);
    expect(restored.one("SELECT deleted_at FROM games")?.deleted_at).toBe(9);
    expect((restored.one<ScheduleRow>("SELECT * FROM schedules"))?.state).toBe("pending");
  });
});
