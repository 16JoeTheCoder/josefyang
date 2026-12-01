/**
 * Phase 3 Studio contracts on a real SQLite engine: migration 0010, bounded Dashboard summary, guarded media
 * replacement (per-record CAS, live/schedule/version retention, per-use alt and crop), import leases and sitemaps.
 */
import { describe, expect, it } from "vitest";
import { TestD1, asD1 } from "./helpers/d1";
import { dashboardSummary } from "../src/core/dashboard";
import { atPath, leaseState, mediaPage, mediaUses, releaseLeases, replaceUses, swapValue, mediaOut } from "../src/core/media-lib";
import { sitemapUrls, sitemapXml } from "../src/core/seo";

const T0 = Date.UTC(2026, 11, 1, 3, 0, 0);
const fresh = () => new TestD1().migrate();
const img = (id: string, key: string, over: Record<string, unknown> = {}) => ({ mediaId: id, key, widths: [480, 960], original: "orig.png", w: 1600, h: 900, focal: { x: 0.2, y: 0.8 }, zoom: 1.3, mode: "fill", alt: "Use alt", ...over });
function addMedia(db: TestD1, id: string, key: string, o: { name?: string; alt?: string; publicAt?: number | null; lease?: string | null; leaseUntil?: number | null; mp4?: boolean; created?: number } = {}) {
  db.run("INSERT INTO media (id, original_key, key_prefix, variants_json, alt_default, created_at, public_at, name, lease_token, lease_until) VALUES (?, ?, ?, '{\"widths\":[480,960]}', ?, ?, ?, ?, ?, ?)",
    id, `${key}/orig.${o.mp4 ? "mp4" : "png"}`, key, o.alt ?? "", o.created ?? 1, o.publicAt ?? null, o.name ?? id, o.lease ?? null, o.leaseUntil ?? null);
}
function addBuild(db: TestD1, id: string, slug: string, doc: unknown, o: { live?: unknown; updated?: number; publishedAt?: number | null; deleted?: number | null } = {}) {
  db.run("INSERT INTO builds (id, slug, kind, status, template_id, template_ver, draft_json, published_json, updated_at, published_at, title, deleted_at) VALUES (?, ?, 'hardware', 'in_progress', 'build-default', 1, ?, ?, ?, ?, ?, ?)",
    id, slug, JSON.stringify(doc), o.live === undefined ? null : JSON.stringify(o.live), o.updated ?? 100, o.publishedAt ?? null, slug, o.deleted ?? null);
}

describe("migration 0010", () => {
  it("adds name and lease columns and backfills the name from variants_json", () => {
    const db = new TestD1().migrate("0009");
    db.run("INSERT INTO media (id, original_key, variants_json, created_at) VALUES ('m1', 'm/a/orig.png', '{\"name\":\"photo.png\"}', 1), ('m2', 'm/b/orig.png', 'not json', 1)");
    db.migrate("9999", "0009");
    expect(db.q<{ id: string; name: string | null; lease_token: string | null }>("SELECT id, name, lease_token FROM media ORDER BY id")).toEqual([
      { id: "m1", name: "photo.png", lease_token: null }, { id: "m2", name: null, lease_token: null },
    ]);
  });
});

describe("dashboard summary", () => {
  it("counts by state, lists work in progress, upcoming schedules and recent edits, bounded", async () => {
    const db = fresh();
    addBuild(db, "b1", "draft-one", { slug: "draft-one", meta: { title: { value: "Draft one" } }, sections: [] }, { updated: 200 });
    addBuild(db, "b2", "live-one", { slug: "live-one", meta: { title: { value: "Live one" } }, sections: [] }, { live: {}, updated: 100, publishedAt: 150 });
    addBuild(db, "b3", "changed", { slug: "changed", meta: { title: { value: "Changed" } }, sections: [] }, { live: {}, updated: 300, publishedAt: 250 });
    addBuild(db, "b4", "gone", { slug: "gone", meta: {}, sections: [] }, { deleted: 5 });
    for (let i = 0; i < 12; i++) db.run("INSERT INTO devlog (id, slug, title, body, status, created_at, updated_at) VALUES (?, ?, ?, '', 'draft', 1, ?)", `d${i}`, `post-${i}`, `Post ${i}`, 400 + i);
    db.run("INSERT INTO schedules (id, owner_type, owner_id, payload_json, draft_rev, base_live_gen, run_at, tz, state, created_at, updated_at) VALUES ('s1', 'build', 'b1', '{}', 200, 0, ?, 'Asia/Jakarta', 'pending', 1, 1)", T0 + 3_600_000);
    const s = await dashboardSummary(asD1(db), T0);
    expect(s.counts.projects).toEqual({ total: 3, draft: 1, changes: 1, live: 2, scheduled: 1, trash: 1 });
    expect(s.counts.posts.draft).toBe(12);
    expect(s.wip.length).toBe(8);
    expect(s.recent.length).toBe(8);
    expect(s.recent[0]).toMatchObject({ kind: "devlog", id: "d11", href: "#entry/d11" });
    expect(s.upcoming).toEqual([expect.objectContaining({ kind: "build", ownerId: "b1", title: "Draft one", href: "#build/b1", tz: "Asia/Jakarta" })]);
    expect(s.wip.some((w) => w.id === "b2")).toBe(false);
  });
});

describe("media library", () => {
  it("pages and searches by name or alt, hides uncommitted leases", async () => {
    const db = fresh();
    for (let i = 0; i < 30; i++) addMedia(db, `m${i}`, `m/k${i}`, { name: i % 2 ? `rover-${i}.png` : `arm-${i}.png`, alt: i === 4 ? "A red rover" : "", created: i });
    addMedia(db, "clip", "m/clip", { mp4: true, created: 99 });
    addMedia(db, "leased", "m/leased", { lease: "tok12345", leaseUntil: T0 + 1000, created: 100 });
    const p1 = await mediaPage(asD1(db), { page: 1, limit: 10, q: "", type: "" });
    expect(p1.total).toBe(31);
    expect(p1.items.map((m) => m.id).slice(0, 2)).toEqual(["clip", "m29"]);
    expect((await mediaPage(asD1(db), { page: 4, limit: 10, q: "", type: "" })).items.length).toBe(1);
    const rover = await mediaPage(asD1(db), { page: 1, limit: 50, q: "rover", type: "image" });
    expect(rover.total).toBe(16);
    expect((await mediaPage(asD1(db), { page: 1, limit: 50, q: "", type: "video" })).items.map((m) => m.id)).toEqual(["clip"]);
    expect((await mediaPage(asD1(db), { page: 1, limit: 50, q: "100%", type: "" })).total).toBe(0);
  });

  it("swapValue keeps the use's alt, crop and mode; atPath only touches the chosen spot", () => {
    const repl = mediaOut({ id: "n", original_key: "m/new/orig.png", variants_json: '{"widths":[480]}', width: 800, height: 800, alt_default: "New alt", bytes: 1, created_at: 1 });
    const out = swapValue(img("o", "m/old"), "o", repl) as Record<string, unknown>;
    expect(out).toMatchObject({ mediaId: "n", key: "m/new", widths: [480], alt: "Use alt", focal: { x: 0.2, y: 0.8 }, zoom: 1.3, mode: "fill" });
    expect((swapValue(img("o", "m/old", { alt: "" }), "o", repl) as { alt: string }).alt).toBe("New alt");
    const doc = { meta: { a: img("o", "m/old"), b: img("o", "m/old") } };
    const r = atPath(doc, "meta.a", (v) => swapValue(v, "o", repl));
    expect(r.hit).toBe(true);
    expect((r.doc.meta.b as { mediaId: string }).mediaId).toBe("o");
    expect(doc.meta.a.mediaId).toBe("o");
  });

  it("replaces one draft use under the reviewed revision, keeps live bytes, schedules and versions; reports conflicts per record", async () => {
    const db = fresh();
    addMedia(db, "old", "m/old", { publicAt: 1 });
    addMedia(db, "new", "m/new");
    const live = { slug: "a", meta: { selectorImage: img("old", "m/old") }, sections: [] };
    addBuild(db, "b1", "a", { slug: "a", meta: { selectorImage: img("old", "m/old"), floorImage: img("old", "m/old") }, sections: [] }, { live, updated: 100, publishedAt: 90 });
    addBuild(db, "b2", "b", { slug: "b", meta: { selectorImage: img("old", "m/old") }, sections: [] }, { updated: 200 });
    db.run("INSERT INTO media_usage (media_id, owner_type, owner_id, field_path) VALUES ('old','build','b1','meta.selectorImage'),('old','build','b1','meta.floorImage'),('old','build','b1','live:meta.selectorImage'),('old','build','b2','meta.selectorImage')");
    db.run("INSERT INTO schedules (id, owner_type, owner_id, payload_json, draft_rev, base_live_gen, run_at, tz, state, created_at, updated_at) VALUES ('s1','build','b1',?,100,0,?,'Asia/Jakarta','pending',1,1)", JSON.stringify(live), T0);
    db.run("INSERT INTO versions (owner_type, owner_id, snapshot_json, reason, created_at) VALUES ('build','b1',?,'publish',1)", JSON.stringify(live));

    const uses = await mediaUses(asD1(db), "old");
    expect(uses!.uses.filter((u) => u.group === "live").length).toBe(1);
    expect(uses!.uses.filter((u) => u.group === "draft").map((u) => u.updatedAt)).toEqual([100, 100, 200]);
    expect(uses!.revisionCount).toBe(1);

    // One use of b1 at its reviewed revision, plus b2 at a stale revision.
    const r = await replaceUses(asD1(db), "old", "new", [
      { owner_type: "build", owner_id: "b1", field_path: "meta.selectorImage", updatedAt: 100 },
      { owner_type: "build", owner_id: "b2", field_path: "meta.selectorImage", updatedAt: 150 },
      { owner_type: "build", owner_id: "b1", field_path: "live:meta.selectorImage", updatedAt: 100 },
    ]);
    expect(r.results.find((x) => x.ownerId === "b2")?.status).toBe("conflict");
    const b1 = r.results.find((x) => x.ownerId === "b1");
    expect(b1?.status).toBe("skipped");
    // Live use in the same request: the record is refused as a whole, nothing changed.
    expect(db.q<{ draft_json: string }>("SELECT draft_json FROM builds WHERE id = 'b1'")[0]!.draft_json).toContain('"m/old"');

    const ok = await replaceUses(asD1(db), "old", "new", [{ owner_type: "build", owner_id: "b1", field_path: "meta.selectorImage", updatedAt: 100 }]);
    expect(ok.results).toEqual([expect.objectContaining({ ownerId: "b1", status: "ok", replaced: 1 })]);
    const row = db.q<{ draft_json: string; published_json: string; updated_at: number }>("SELECT draft_json, published_json, updated_at FROM builds WHERE id = 'b1'")[0]!;
    const draft = JSON.parse(row.draft_json);
    expect(draft.meta.selectorImage).toMatchObject({ mediaId: "new", key: "m/new", alt: "Use alt", focal: { x: 0.2, y: 0.8 }, zoom: 1.3 });
    expect(draft.meta.floorImage.mediaId).toBe("old");
    expect(row.published_json).toContain('"m/old"');
    expect(row.updated_at).toBeGreaterThan(100);
    expect(db.q("SELECT payload_json FROM schedules WHERE id = 's1'")[0]).toEqual({ payload_json: JSON.stringify(live) });
    expect(db.q<{ n: number }>("SELECT COUNT(*) AS n FROM versions WHERE owner_id = 'b1' AND reason = 'publish'")[0]!.n).toBe(1);
    const usage = db.q<{ media_id: string; field_path: string }>("SELECT media_id, field_path FROM media_usage WHERE owner_id = 'b1' ORDER BY field_path");
    expect(usage).toEqual([
      { media_id: "old", field_path: "live:meta.selectorImage" }, { media_id: "old", field_path: "meta.floorImage" }, { media_id: "new", field_path: "meta.selectorImage" },
    ]);
    // Replaying the same reviewed revision is now stale.
    const again = await replaceUses(asD1(db), "old", "new", [{ owner_type: "build", owner_id: "b1", field_path: "meta.floorImage", updatedAt: 100 }]);
    expect(again.results[0]?.status).toBe("conflict");
  });

  it("refuses a kind mismatch and replaces inside a live post's staged draft only", async () => {
    const db = fresh();
    addMedia(db, "old", "m/old", { publicAt: 1 });
    addMedia(db, "new", "m/new");
    addMedia(db, "vid", "m/vid", { mp4: true });
    expect((await replaceUses(asD1(db), "old", "vid", [{ owner_type: "build", owner_id: "x", field_path: "meta.a" }])).error).toMatch(/image/);
    db.run("INSERT INTO devlog (id, slug, title, body, status, created_at, updated_at, hero_media_id, media_ids) VALUES ('d1','p','P','', 'published', 1, 50, ?, '[]')", JSON.stringify(img("old", "m/old")));
    const r = await replaceUses(asD1(db), "old", "new", [{ owner_type: "devlog", owner_id: "d1", field_path: "hero", updatedAt: 50 }]);
    expect(r.results[0]?.status).toBe("ok");
    const row = db.q<{ hero_media_id: string; draft_json: string }>("SELECT hero_media_id, draft_json FROM devlog WHERE id = 'd1'")[0]!;
    expect(row.hero_media_id).toContain('"old"');
    expect(JSON.parse(JSON.parse(row.draft_json).hero_media_id).mediaId).toBe("new");
    expect(db.q("SELECT media_id, field_path FROM media_usage WHERE owner_id = 'd1' ORDER BY field_path")).toEqual([
      { media_id: "new", field_path: "draft.hero" }, { media_id: "old", field_path: "hero" },
    ]);
  });
});

describe("import leases", () => {
  it("cancel deletes only private, unreferenced uploads of that lease; commit protects them; sweep removes expired ones", async () => {
    const db = fresh();
    const deleted: string[] = [];
    const env = { DB: asD1(db), MEDIA: { delete: async (k: string[]) => { deleted.push(...k); } } as unknown as R2Bucket };
    addMedia(db, "a", "m/a", { lease: "lease0001", leaseUntil: T0 });
    addMedia(db, "b", "m/b", { lease: "lease0001", leaseUntil: T0 });
    addMedia(db, "c", "m/c", { lease: "lease0002", leaseUntil: T0 - 10 });
    addMedia(db, "d", "m/d", { lease: "lease0002", leaseUntil: null });
    addMedia(db, "e", "m/e");
    db.run("INSERT INTO media_usage (media_id, owner_type, owner_id, field_path) VALUES ('b','build','x','meta.a')");
    expect(await leaseState(asD1(db), "lease0002")).toEqual({ token: "lease0002", total: 2, committed: 1, pending: 1 });
    expect(await releaseLeases(env, { token: "lease0001" })).toBe(1);
    expect(db.q("SELECT id FROM media ORDER BY id")).toEqual([{ id: "b" }, { id: "c" }, { id: "d" }, { id: "e" }]);
    expect(deleted).toContain("m/a/orig.png");
    expect(await releaseLeases(env, { before: T0 })).toBe(1);
    expect(db.q("SELECT id FROM media ORDER BY id")).toEqual([{ id: "b" }, { id: "d" }, { id: "e" }]);
  });
});

describe("sitemaps", () => {
  it("lists live canonicals per host only (no drafts, Trash, future posts, aliases or game-only posts on main)", async () => {
    const db = fresh();
    addBuild(db, "b1", "rover", {}, { live: {}, publishedAt: T0 - 1000 });
    addBuild(db, "b2", "draft", {});
    addBuild(db, "b3", "trashed-deleted-1", {}, { live: null, deleted: 1 });
    db.run(`INSERT INTO devlog (id, slug, title, body, status, created_at, updated_at, sites_json, publish_at) VALUES
      ('d1','main-post','M','','published',1,1,'["main"]',NULL), ('d2','game-post','G','','published',1,1,'["games"]',NULL),
      ('d3','both','B','','published',1,1,'["main","games"]',NULL), ('d4','future','F','','published',1,1,'["main"]','2099-01-01T00:00:00.000Z'),
      ('d5','draft','D','','draft',1,1,'["main"]',NULL)`);
    db.run("INSERT INTO games (id, slug, draft_json, published_json, sort, updated_at) VALUES ('g1','modulus','{}','{}',1,1),('g2','secret','{}',NULL,2,1)");
    db.run("INSERT INTO slug_aliases (owner_type, slug, owner_id, created_at) VALUES ('build','old-rover','b1',1)");
    const main = (await sitemapUrls(asD1(db), { origin: "https://josefyang.com", gameHost: "game.josefyang.com", onGameHost: false, now: T0 })).map((u) => u.loc);
    expect(main).toEqual(["https://josefyang.com/", "https://josefyang.com/projects", "https://josefyang.com/failures", "https://josefyang.com/devlog", "https://josefyang.com/about", "https://josefyang.com/games",
      "https://josefyang.com/builds/rover", "https://josefyang.com/devlog/both", "https://josefyang.com/devlog/main-post"]);
    const game = (await sitemapUrls(asD1(db), { origin: "https://game.josefyang.com", gameHost: "game.josefyang.com", onGameHost: true, now: T0 })).map((u) => u.loc);
    expect(game).toEqual(["https://game.josefyang.com/", "https://game.josefyang.com/modulus", "https://game.josefyang.com/devlog/game-post"]);
    const local = (await sitemapUrls(asD1(db), { origin: "http://localhost:8788", onGameHost: false, now: T0 })).map((u) => u.loc);
    expect(local).toContain("http://localhost:8788/hub/modulus");
    expect(sitemapXml([{ loc: "https://x/a&b" }])).toContain("<loc>https://x/a&amp;b</loc>");
  });
});
