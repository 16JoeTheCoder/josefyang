/** seoReport: what each public record renders, computed from published bytes (SQLite stand-in, no network). */
import { describe, expect, it } from "vitest";
import { TestD1, asD1 } from "./helpers/d1";
import { seoReport, type SeoRow } from "../src/core/seo";

const O = { origin: "https://josefyang.com", now: Date.UTC(2026, 11, 1) };
const fresh = () => new TestD1().migrate();
const t = (value: string) => ({ value });
const LONG = "A description that is comfortably within the recommended search snippet length for a page.";

function addBuild(db: TestD1, id: string, slug: string, meta: Record<string, unknown>, live: boolean, draftMeta: Record<string, unknown> = meta) {
  const doc = (m: Record<string, unknown>) => JSON.stringify({ slug, meta: m, sections: [] });
  db.run("INSERT INTO builds (id, slug, kind, status, template_id, template_ver, draft_json, published_json, updated_at, title) VALUES (?, ?, 'hardware', 'in_progress', 'build-default', 1, ?, ?, 1, ?)", id, slug, doc(draftMeta), live ? doc(meta) : null, slug);
}
function addPost(db: TestD1, id: string, slug: string, o: { sites?: string[]; status?: string; title?: string; excerpt?: string } = {}) {
  db.run("INSERT INTO devlog (id, slug, title, body, status, excerpt, sites_json, created_at, updated_at) VALUES (?, ?, ?, '', ?, ?, ?, 1, 1)", id, slug, o.title ?? slug, o.status ?? "published", o.excerpt ?? LONG, JSON.stringify(o.sites ?? ["main"]));
}
const row = (rows: SeoRow[], kind: string, id: string) => rows.find((r) => r.kind === kind && r.id === id)!;

describe("seoReport", () => {
  it("uses defaults, then page overrides, and reports the source", async () => {
    const db = fresh();
    db.run("INSERT INTO settings (key, draft_json, published_json, updated_at) VALUES ('pageSeo', '{}', ?, 1)", JSON.stringify({ aboutTitle: t("About Josef"), aboutDescription: t(LONG) }));
    const { rows } = await seoReport(asD1(db), O);
    expect(row(rows, "page", "about")).toMatchObject({ title: "About Josef", titleSource: "override", description: LONG, descriptionSource: "override", canonical: "https://josefyang.com/about" });
    expect(row(rows, "page", "projects")).toMatchObject({ titleSource: "default", descriptionSource: "site" });
    expect(row(rows, "page", "projects").title.startsWith("Projects, ")).toBe(true);
  });

  it("flags draft changes to a published page override as pending", async () => {
    const db = fresh();
    db.run("INSERT INTO settings (key, draft_json, published_json, updated_at) VALUES ('pageSeo', ?, '{}', 1)", JSON.stringify({ homeTitle: t("New home title") }));
    const { rows } = await seoReport(asD1(db), O);
    expect(row(rows, "page", "home").pendingDraft).toBe(true);
    expect(row(rows, "page", "about").pendingDraft).toBe(false);
  });

  it("build overrides beat defaults; draft-only builds are not indexable and have no canonical", async () => {
    const db = fresh();
    addBuild(db, "b1", "live-one", { title: t("Live one"), summary: t(LONG), seoTitle: t("Custom title"), seoDescription: t("") }, true);
    addBuild(db, "b2", "draft-one", { title: t("Draft one"), summary: t(LONG) }, false);
    const { rows } = await seoReport(asD1(db), O);
    expect(row(rows, "build", "b1")).toMatchObject({ live: true, indexable: true, title: "Custom title", titleSource: "override", canonical: "https://josefyang.com/builds/live-one", description: LONG, descriptionSource: "default" });
    expect(row(rows, "build", "b2")).toMatchObject({ live: false, indexable: false, canonical: null, issues: [] });
  });

  it("marks a published build whose draft changes SEO fields", async () => {
    const db = fresh();
    addBuild(db, "b1", "x", { title: t("X"), summary: t(LONG) }, true, { title: t("X"), summary: t(LONG), seoTitle: t("Draft SEO") });
    const { rows } = await seoReport(asD1(db), O);
    expect(row(rows, "build", "b1").pendingDraft).toBe(true);
  });

  it("canonicalises game-only posts on the catalog host, main posts on the main host", async () => {
    const db = fresh();
    addPost(db, "p1", "main-post", { sites: ["main"] });
    addPost(db, "p2", "game-post", { sites: ["games"] });
    const withHost = (await seoReport(asD1(db), { ...O, gameHost: "game.josefyang.com" })).rows;
    expect(row(withHost, "devlog", "p1").canonical).toBe("https://josefyang.com/devlog/main-post");
    expect(row(withHost, "devlog", "p2")).toMatchObject({ canonical: "https://game.josefyang.com/devlog/game-post", host: "game.josefyang.com" });
    const local = (await seoReport(asD1(db), O)).rows;
    expect(row(local, "devlog", "p2").canonical).toBe("https://josefyang.com/hub/devlog/game-post");
  });

  it("future-scheduled and draft posts are not live", async () => {
    const db = fresh();
    addPost(db, "p1", "later");
    db.run("UPDATE devlog SET publish_at = '2027-01-01T00:00:00.000Z' WHERE id = 'p1'");
    addPost(db, "p2", "wip", { status: "draft" });
    const { rows } = await seoReport(asD1(db), O);
    expect(row(rows, "devlog", "p1")).toMatchObject({ live: false, canonical: null });
    expect(row(rows, "devlog", "p2")).toMatchObject({ live: false, canonical: null });
  });

  it("flags duplicate titles per host, [placeholders], and missing description", async () => {
    const db = fresh();
    addBuild(db, "b1", "one", { title: t("Same"), summary: t(LONG), seoTitle: t("Same title") }, true);
    addBuild(db, "b2", "two", { title: t("Other"), summary: t("[Write a summary here] and some more words to be long enough"), seoTitle: t("Same title") }, true);
    addBuild(db, "b3", "three", { title: t("Three"), summary: t("") }, true);
    const { rows } = await seoReport(asD1(db), O);
    const msgs = (r: SeoRow) => r.issues.map((i) => i.message).join("|");
    expect(msgs(row(rows, "build", "b1"))).toMatch(/Same title as 1 other live page/);
    expect(row(rows, "build", "b2").issues).toContainEqual({ level: "fix", message: "Contains a [placeholder]." });
    expect(row(rows, "build", "b3").issues).toContainEqual({ level: "fix", message: "No description: search engines will pick their own text." });
  });

  it("lists aliases (old addresses) on the owning record only", async () => {
    const db = fresh();
    addBuild(db, "b1", "new-name", { title: t("New"), summary: t(LONG) }, true);
    addBuild(db, "b2", "other", { title: t("Other"), summary: t(LONG) }, true);
    db.run("INSERT INTO slug_aliases (owner_type, slug, owner_id, created_at) VALUES ('build', 'old-name', 'b1', 1)");
    const { rows } = await seoReport(asD1(db), O);
    expect(row(rows, "build", "b1").aliases).toEqual(["old-name"]);
    expect(row(rows, "build", "b2").aliases).toEqual([]);
    expect(row(rows, "build", "b1").canonical).toBe("https://josefyang.com/builds/new-name");
  });

  it("returns sitemap and robots links per host", async () => {
    const r = await seoReport(asD1(fresh()), { ...O, gameHost: "game.josefyang.com" });
    expect(r.sitemap).toEqual({ main: "https://josefyang.com/sitemap.xml", catalog: "https://game.josefyang.com/sitemap.xml" });
    expect(r.robots).toEqual(["https://josefyang.com/robots.txt", "https://game.josefyang.com/robots.txt"]);
  });
});
