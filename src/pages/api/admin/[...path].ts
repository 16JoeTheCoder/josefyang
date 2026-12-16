/**
 * Admin API (architecture §13). One router; every route sits under /api/admin/*, which the middleware
 * protects with the Access JWT check, Origin and Content-Type rules. All input goes through Zod.
 */
import type { APIContext, APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { MAX_DOC_BYTES, blockDocSchema, emptyDoc, mediaRefs as blockMediaRefs, plainText, readMinutesFor } from "../../../core/blocks";
import { buildMetaDefaults } from "../../../core/build-fields";
import { purgeAffected } from "../../../core/purge";
import { upgradeHomeLayout } from "../../../core/layout-upgrade";
import {
  buildDocShape, buildMedia, buildMetaSchema, buildProblems, sectionMedia, sectionProblems, sectionsShape, slugSchema,
  validateSections, validateSettings,
} from "../../../core/content";
import { BUILD_LAYOUT, PAGE_IDS, defaultSections, devlogFromRow, now, sectionsFromModules, uid, type DevlogRow } from "../../../core/db";
import { mediaRefs, publishProblems, withDefaults, type Problem } from "../../../core/fields";
import type { Section } from "../../../core/module";
import { getModule, modules } from "../../../core/registry";
import { gameDefaults, gameFields } from "../../../core/game-fields";
import { settingsDefaults, settingsFields, type SettingsKey } from "../../../core/settings";
import { slugify } from "../../../lib/dates";
import { postDraft, FAILURE_CATEGORY_ID, TAXONOMY_SQL, type TaxonomyTerm } from "../../../core/taxonomy";
import { draftUsage, exposeMedia, freeSlug, guardFor, guarded, liveUsage, refKeys, snapshotStmt, cancelSchedules, type Guard } from "../../../core/guard";
import { buildLive, devlogDependents, DEVLOG_COLUMNS, type DevlogDoc } from "../../../core/publishing";
import { cancelSchedule, listSchedules, releaseDue, reschedule, scheduleOut, type ScheduleOwner, type ScheduleRow } from "../../../core/schedule";
import { captureStatements, DEFAULT_TZ } from "../../../core/schedule";
import { capture, isUnique, offlineStmts, restoreTrashed, scheduleBody, STALE } from "../../../core/lifecycle";
import { commitLeaseStmt, leaseState, leaseToken, LEASE_TTL, mediaOut, mediaPage, mediaUses, parseMediaQuery, releaseLeases, replaceUses, type MediaRow } from "../../../core/media-lib";
import { dashboardSummary } from "../../../core/dashboard";
import { seoReport } from "../../../core/seo";
import { PAGE_ROUTES_PUBLIC, catalogPostUrl, hostOf, type Review } from "../../../core/review";
import { devlogRefs as devlogDocRefs } from "../../../core/publishing";
import { createNote, listNotes, notePatch, noteHistory, patchNote, readNote, readRevision, restoreRevision, trashNote } from "../../../core/notebook";

type Ctx = APIContext;
const db = () => env.DB;

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
const fail = (status: number, error: string, extra: Record<string, unknown> = {}) => json({ error, ...extra }, status);

async function body<T extends z.ZodType>(ctx: Ctx, schema: T): Promise<z.infer<T> | Response> {
  let raw: unknown;
  try { raw = await ctx.request.json(); } catch { return fail(400, "Body must be JSON"); }
  const res = schema.safeParse(raw);
  if (!res.success) return fail(400, `${res.error.issues[0]?.path.join(".")} ${res.error.issues[0]?.message}`);
  return res.data;
}
const isResp = (x: unknown): x is Response => x instanceof Response;
/** Body for action routes that used to take `{}`: an empty or non-JSON body counts as `{}`. */
async function optBody<T extends z.ZodType>(ctx: Ctx, schema: T): Promise<z.infer<T> | Response> {
  let raw: unknown = {};
  try { const text = await ctx.request.text(); if (text.trim()) raw = JSON.parse(text); } catch { return fail(400, "Body must be JSON"); }
  const res = schema.safeParse(raw);
  if (!res.success) return fail(400, `${res.error.issues[0]?.path.join(".")} ${res.error.issues[0]?.message}`);
  return res.data;
}
const revBody = z.object({ updatedAt: z.number().optional() });
const parse = <T>(s: string | null | undefined, fb: T): T => { if (!s) return fb; try { return JSON.parse(s) as T; } catch { return fb; } };

/* ---------- shared helpers ---------- */

async function snapshot(ownerType: string, ownerId: string, data: unknown, reason: string) {
  await db().prepare("INSERT INTO versions (owner_type, owner_id, snapshot_json, reason, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(ownerType, ownerId, JSON.stringify(data), reason, now()).run();
}

/** At most one 'interval' snapshot per 10 minutes of editing (architecture §12.5). */
async function intervalSnapshot(ownerType: string, ownerId: string, data: unknown) {
  const last = await db().prepare("SELECT created_at FROM versions WHERE owner_type = ? AND owner_id = ? ORDER BY created_at DESC LIMIT 1")
    .bind(ownerType, ownerId).first<{ created_at: number }>();
  if (!last || now() - last.created_at > 10 * 60_000) await snapshot(ownerType, ownerId, data, "interval");
}

/** Publishing purges a bounded set of affected paths in this data centre; the 60 s TTL bounds everything else (src/core/purge.ts). */
function purge(ctx: Ctx, extra: string[] = []) {
  if (env.CACHE_PAGES !== "1") return;
  ctx.locals.cfContext.waitUntil(purgeAffected(ctx.url.origin, env.GAME_HOST, extra));
}

/* ---------- pages ---------- */

async function getPage(id: string) {
  const row = await db().prepare("SELECT draft_json, published_json, updated_at, published_at FROM pages WHERE id = ?").bind(id)
    .first<{ draft_json: string; published_json: string | null; updated_at: number; published_at: number | null }>();
  const sections = row ? parse<Section[]>(row.draft_json, []) : defaultSections(id);
  return { id, sections, updatedAt: row?.updated_at ?? 0, publishedAt: row?.published_at ?? null, dirty: !row || row.draft_json !== row.published_json };
}

/** Draft write for a page row under its revision (INSERT for the first save; a racing INSERT hits the primary key). */
async function writePageDraft(id: string, expected: number, sections: Section[], extra: (g: Guard, t: number) => D1PreparedStatement[] = () => []) {
  const t = Math.max(now(), expected + 1);
  const token = uid();
  const g = guardFor("page", id, token);
  const js = JSON.stringify(sections);
  const main = expected === 0
    ? db().prepare("INSERT INTO pages (id, draft_json, updated_at, save_token) SELECT ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM pages WHERE id = ?)").bind(id, js, t, token, id)
    : db().prepare("UPDATE pages SET draft_json = ?, updated_at = ?, save_token = ? WHERE id = ? AND updated_at = ?").bind(js, t, token, id, expected);
  const [res] = await db().batch([main, ...draftUsage(db(), g, "page", id, sectionMedia(sections)), ...extra(g, t)]);
  return res?.meta.changes ? t : null;
}

async function savePage(ctx: Ctx, id: string) {
  const b = await body(ctx, z.object({ sections: sectionsShape, updatedAt: z.number() }));
  if (isResp(b)) return b;
  const v = validateSections(b.sections as Section[]);
  if (!v.ok) return fail(422, v.error);
  const t = await writePageDraft(id, b.updatedAt, v.sections);
  if (t === null) return fail(409, "Changed in another tab. Reload?");
  await intervalSnapshot("page", id, v.sections);
  return json({ updatedAt: t, problems: sectionProblems(v.sections) });
}

/** Opt-in Phase 1 Home layout upgrade: rewrites the draft only (idempotent); publishing stays a separate step. */
async function upgradePageLayout(_ctx: Ctx, id: string) {
  if (id !== "home") return fail(404, "No layout upgrade for this page");
  const p = await getPage(id);
  const v = validateSections(p.sections);
  if (!v.ok) return fail(422, v.error);
  const up = upgradeHomeLayout(v.sections);
  if (!up.changed) return json({ changed: false, notes: [], updatedAt: p.updatedAt, sections: v.sections });
  const t = await writePageDraft(id, p.updatedAt, up.sections, (g, at) => [snapshotStmt(db(), g, "page", id, up.sections, "layout upgrade", at)]);
  if (t === null) return fail(409, "Changed in another tab. Reload?");
  return json({ changed: true, notes: up.notes, updatedAt: t, sections: up.sections });
}

async function publishPage(ctx: Ctx, id: string) {
  const b = await optBody(ctx, revBody);
  if (isResp(b)) return b;
  const raw = await getPage(id);
  if (b.updatedAt !== undefined && b.updatedAt !== raw.updatedAt) return fail(409, STALE);
  // Publish the migrated sections (older saved modules, e.g. a v1 hero, are upgraded the same way the renderer does).
  const v = validateSections(raw.sections);
  if (!v.ok) return fail(422, v.error);
  const problems = sectionProblems(v.sections);
  if (problems.length) return fail(422, "Fix these before publishing", { problems });
  const bytes = JSON.stringify(v.sections);
  const t = now();
  const token = uid();
  const g = guardFor("page", id, token);
  const main = raw.updatedAt === 0
    ? db().prepare("INSERT INTO pages (id, draft_json, published_json, updated_at, published_at, save_token) SELECT ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM pages WHERE id = ?)").bind(id, bytes, bytes, t, t, token, id)
    : db().prepare("UPDATE pages SET published_json = ?, draft_json = ?, published_at = ?, save_token = ? WHERE id = ? AND updated_at = ?").bind(bytes, bytes, t, token, id, raw.updatedAt);
  const refs = sectionMedia(v.sections);
  const [res] = await db().batch([main, exposeMedia(db(), g, t, refs.map((r) => r.mediaId), refKeys(bytes)), ...liveUsage(db(), g, "page", id, refs), snapshotStmt(db(), g, "page", id, bytes, "publish", t)]);
  if (!res?.meta.changes) return fail(409, STALE);
  purge(ctx);
  return json({ publishedAt: t });
}

/* ---------- builds ---------- */

interface BuildRow { id: string; slug: string; draft_json: string; published_json: string | null; updated_at: number; published_at: number | null; template_id: string; template_ver: number; live_gen: number; deleted_at?: number | null }

function buildOut(r: BuildRow) {
  const doc = parse<{ slug?: string; meta?: unknown; sections?: Section[] }>(r.draft_json, {});
  return {
    id: r.id, slug: doc.slug ?? r.slug, meta: withDefaults(buildMetaDefaults(), doc.meta), sections: doc.sections ?? [],
    templateId: r.template_id, templateVer: r.template_ver, updatedAt: r.updated_at, publishedAt: r.published_at,
    dirty: r.draft_json !== r.published_json, liveSlug: r.published_json ? r.slug : null, liveGen: r.live_gen ?? 0,
  };
}

/** Pending schedules of one kind, by owner id (lists show "Scheduled"). */
async function pendingFor(owner: ScheduleOwner) {
  const r = await db().prepare("SELECT * FROM schedules WHERE owner_type = ? AND state = 'pending'").bind(owner).all<ScheduleRow>();
  return new Map((r.results ?? []).map((row) => [row.owner_id, scheduleOut(row)]));
}

async function listBuilds() {
  const [res, pending] = await Promise.all([db().prepare("SELECT * FROM builds WHERE deleted_at IS NULL ORDER BY updated_at DESC").all<BuildRow>(), pendingFor("build")]);
  return res.results.map((r) => ({ ...buildOut(r), schedule: pending.get(r.id) ?? null }));
}

async function createBuild(ctx: Ctx) {
  const b = await body(ctx, z.object({ title: z.string().min(1).max(40), templateId: z.string().default("build-default") }));
  if (isResp(b)) return b;
  const tpl = await db().prepare("SELECT id, version, sections_json FROM templates WHERE id = ? ORDER BY version DESC LIMIT 1").bind(b.templateId)
    .first<{ id: string; version: number; sections_json: string }>();
  if (!tpl) return fail(404, "Template not found");
  const tplSections = parse<{ moduleId: string; moduleVersion: number; defaults: unknown }[]>(tpl.sections_json, []);
  const sections: Section[] = tplSections.map((s) => {
    const m = getModule(s.moduleId);
    return { sectionId: s.moduleId, moduleId: s.moduleId, moduleVersion: m?.version ?? 1, content: withDefaults(m?.defaults ?? {}, s.defaults) };
  });
  let slug = slugify(b.title) || "build";
  const taken = await db().prepare("SELECT slug FROM builds WHERE slug LIKE ?").bind(`${slug}%`).all<{ slug: string }>();
  if (taken.results.some((r) => r.slug === slug)) slug = `${slug}-${taken.results.length + 1}`;
  const meta = { ...buildMetaDefaults(b.title), title: { value: b.title } };
  const id = uid();
  const t = now();
  await db().prepare("INSERT INTO builds (id, slug, kind, status, featured, template_id, template_ver, draft_json, updated_at, title) VALUES (?, ?, 'hardware', 'in_progress', 0, ?, ?, ?, ?, ?)")
    .bind(id, slug, tpl.id, tpl.version, JSON.stringify({ slug, meta, sections }), t, b.title).run();
  return json({ id, slug }, 201);
}

async function getBuildRow(id: string) {
  return db().prepare("SELECT * FROM builds WHERE id = ? AND deleted_at IS NULL").bind(id).first<BuildRow>();
}

/** Validates a build document; returns the clean doc or an error response. */
async function checkBuildDoc(raw: { slug: string; meta: unknown; sections: unknown }, id: string | null) {
  const meta = buildMetaSchema.safeParse(withDefaults(buildMetaDefaults(), raw.meta));
  if (!meta.success) return fail(422, `Build: ${meta.error.issues[0]?.path.join(".")} ${meta.error.issues[0]?.message}`);
  const v = validateSections(raw.sections as Section[]);
  if (!v.ok) return fail(422, v.error);
  const clash = await db().prepare("SELECT id FROM builds WHERE slug = ? AND id != ?").bind(raw.slug, id ?? "").first();
  if (clash) return fail(422, "Another build already uses this slug");
  return { slug: raw.slug, meta: meta.data, sections: v.sections };
}

/** Guarded draft write: the row must still be at `expected`; usage rows follow only the winning write. */
async function writeBuildDraft(id: string, expected: number, doc: { slug: string; meta: unknown; sections: Section[] }, extra: (g: Guard, t: number) => D1PreparedStatement[] = () => [], templateVer?: number) {
  const t = Math.max(now(), expected + 1);
  const token = uid();
  const g = guardFor("build", id, token);
  const [res] = await db().batch([
    db().prepare(`UPDATE builds SET draft_json = ?, updated_at = ?, save_token = ?${templateVer ? ", template_ver = ?" : ""} WHERE id = ? AND deleted_at IS NULL AND updated_at = ?`)
      .bind(JSON.stringify(doc), t, token, ...(templateVer ? [templateVer] : []), id, expected),
    ...draftUsage(db(), g, "build", id, [...buildMedia(doc.meta), ...sectionMedia(doc.sections)]),
    ...extra(g, t),
  ]);
  return res?.meta.changes ? t : null;
}

async function saveBuild(ctx: Ctx, id: string) {
  const b = await body(ctx, z.object({ doc: buildDocShape, updatedAt: z.number() }));
  if (isResp(b)) return b;
  const row = await getBuildRow(id);
  if (!row) return fail(404, "Build not found");
  if (row.updated_at !== b.updatedAt) return fail(409, "Changed in another tab. Reload?");
  const doc = await checkBuildDoc(b.doc, id);
  if (isResp(doc)) return doc;
  const t = await writeBuildDraft(id, b.updatedAt, doc);
  if (t === null) return fail(409, "Changed in another tab. Reload?");
  await intervalSnapshot("build", id, doc);
  return json({ updatedAt: t, problems: [...buildProblems(doc.meta), ...sectionProblems(doc.sections)] });
}

/** The exact bytes that would go live for this row's draft, or an error response. */
async function buildPublishBytes(row: BuildRow) {
  const out = buildOut(row);
  const doc = await checkBuildDoc({ slug: out.slug, meta: out.meta, sections: out.sections }, row.id);
  if (isResp(doc)) return doc;
  const problems = [...buildProblems(doc.meta), ...sectionProblems(doc.sections.length ? doc.sections : sectionsFromModules(BUILD_LAYOUT))];
  if (problems.length) return fail(422, "Fix these before publishing", { problems });
  return { doc, bytes: JSON.stringify(doc) };
}

async function publishBuild(ctx: Ctx, id: string) {
  const b = await optBody(ctx, revBody);
  if (isResp(b)) return b;
  const row = await getBuildRow(id);
  if (!row) return fail(404, "Build not found");
  if (b.updatedAt !== undefined && b.updatedAt !== row.updated_at) return fail(409, STALE);
  const ready = await buildPublishBytes(row);
  if (isResp(ready)) return ready;
  const t = now();
  const oldLive = row.published_json ? row.slug : null;
  let res: D1Result | undefined;
  try {
    [res] = await db().batch(buildLive(db(), { id, bytes: ready.bytes, at: t, token: uid(), cas: { sql: "AND updated_at = ?", binds: [row.updated_at] }, writeDraft: true, oldLive, reason: "publish", cancel: "replaced by a manual publish" }));
  } catch (e) { if (isUnique(e)) return fail(422, "Another build already uses this slug"); throw e; }
  if (!res?.meta.changes) return fail(409, STALE);
  purge(ctx, [`/builds/${ready.doc.slug}`, ...(oldLive && oldLive !== ready.doc.slug ? [`/builds/${oldLive}`] : [])]);
  return json({ publishedAt: t, slug: ready.doc.slug });
}

const changed = (res: D1Result[], i: number) => !!res[i]?.meta.changes;

async function unpublishBuild(ctx: Ctx, id: string) {
  const row = await getBuildRow(id);
  if (!row) return fail(404, "Build not found");
  const res = await db().batch(offlineStmts(db(), "builds", "build", id, row.live_gen ?? 0, uid(), now(), false));
  if (changed(res, 1)) purge(ctx, [`/builds/${row.slug}`]);
  else if (row.published_json) return fail(409, STALE);
  return json({ ok: true });
}

async function deleteBuild(ctx: Ctx, id: string) {
  const row = await getBuildRow(id);
  if (!row) return fail(404, "Build not found");
  // Trash is recoverable: the draft, its usage rows and Devlog links stay; the live copy is kept as a version.
  const res = await db().batch(offlineStmts(db(), "builds", "build", id, row.live_gen ?? 0, uid(), now(), true));
  if (!changed(res, 2)) return fail(409, STALE);
  purge(ctx, row.published_json ? [`/builds/${row.slug}`] : []);
  return json({ ok: true, trashed: true });
}

/** Schedule the current saved draft of a build exactly as it is now. */
async function scheduleBuild(_ctx: Ctx, id: string, b: z.infer<typeof scheduleBody>) {
  const row = await getBuildRow(id);
  if (!row) return fail(404, "Build not found");
  if (row.updated_at !== b.updatedAt) return fail(409, STALE);
  const ready = await buildPublishBytes(row);
  if (isResp(ready)) return ready;
  return capture(db(), "build", id, row.updated_at, row.live_gen ?? 0, ready.bytes, [...buildMedia(ready.doc.meta), ...sectionMedia(ready.doc.sections)], b);
}

/** Import commit (project pack v1): one guarded write against the revision the dry run reviewed. */
async function importBuild(ctx: Ctx) {
  const b = await body(ctx, z.object({ doc: buildDocShape, target: z.object({ id: z.string().max(64), updatedAt: z.number() }).nullable(), lease: z.string().max(64).optional() }));
  if (isResp(b)) return b;
  const doc = await checkBuildDoc(b.doc, b.target?.id ?? null);
  if (isResp(doc)) return doc.status === 422 && !b.target ? fail(409, `Another project now uses /builds/${b.doc.slug}. Check the pack again.`) : doc;
  if (b.target) {
    const lease = leaseToken(b.lease);
    const t = await writeBuildDraft(b.target.id, b.target.updatedAt, doc, (g, at) => [snapshotStmt(db(), g, "build", b.target!.id, doc, "import", at), ...(lease ? [commitLeaseStmt(db(), g, lease)] : [])]);
    if (t === null) return fail(409, "This project changed after you checked the pack. Nothing was imported; check the pack again.");
    return json({ id: b.target.id, slug: doc.slug, updatedAt: t, created: false, problems: [...buildProblems(doc.meta), ...sectionProblems(doc.sections)] });
  }
  const tpl = await db().prepare("SELECT id, version FROM templates WHERE id = 'build-default' ORDER BY version DESC LIMIT 1").first<{ id: string; version: number }>();
  if (!tpl) return fail(404, "Template not found");
  const id = uid();
  const t = now();
  const token = uid();
  const g = guardFor("build", id, token);
  try {
    await db().batch([
      db().prepare("INSERT INTO builds (id, slug, kind, status, featured, template_id, template_ver, draft_json, updated_at, title, save_token) VALUES (?, ?, 'hardware', 'in_progress', 0, ?, ?, ?, ?, ?, ?)")
        .bind(id, doc.slug, tpl.id, tpl.version, JSON.stringify(doc), t, String((doc.meta as { title?: { value?: string } }).title?.value ?? doc.slug).slice(0, 40), token),
      ...draftUsage(db(), g, "build", id, [...buildMedia(doc.meta), ...sectionMedia(doc.sections)]),
      ...(leaseToken(b.lease) ? [commitLeaseStmt(db(), g, leaseToken(b.lease)!)] : []),
    ]);
  } catch (e) {
    if (isUnique(e, "builds.slug")) return fail(409, `Another project now uses /builds/${doc.slug}. Check the pack again.`);
    throw e;
  }
  void ctx;
  return json({ id, slug: doc.slug, updatedAt: t, created: true, problems: [...buildProblems(doc.meta), ...sectionProblems(doc.sections)] }, 201);
}

/** Template upgrade (architecture §12.6): one build at a time; dry run returns the diff, apply writes it. */
async function upgradeBuild(ctx: Ctx, id: string) {
  const b = await body(ctx, z.object({ apply: z.boolean() }));
  if (isResp(b)) return b;
  const row = await getBuildRow(id);
  if (!row) return fail(404, "Build not found");
  const tpl = await db().prepare("SELECT version, sections_json FROM templates WHERE id = ? ORDER BY version DESC LIMIT 1").bind(row.template_id)
    .first<{ version: number; sections_json: string }>();
  if (!tpl) return fail(404, "Template not found");
  const doc = buildOut(row);
  const target = parse<{ moduleId: string; defaults: unknown }[]>(tpl.sections_json, []);
  const have = new Map(doc.sections.map((s) => [s.moduleId, s]));
  const added = target.filter((s) => !have.has(s.moduleId)).map((s) => s.moduleId);
  const removed = doc.sections.filter((s) => !target.some((t) => t.moduleId === s.moduleId)).map((s) => s.moduleId);
  const migrated = doc.sections.filter((s) => (getModule(s.moduleId)?.version ?? s.moduleVersion) > s.moduleVersion).map((s) => s.moduleId);
  const diff = { from: row.template_ver, to: tpl.version, added, removed, migrated };
  if (!b.apply) return json(diff);
  const sections: Section[] = target.map((t) => {
    const ex = have.get(t.moduleId);
    const m = getModule(t.moduleId);
    if (ex) return ex;
    return { sectionId: t.moduleId, moduleId: t.moduleId, moduleVersion: m?.version ?? 1, content: withDefaults(m?.defaults ?? {}, t.defaults) };
  });
  const v = validateSections(sections);
  if (!v.ok) return fail(422, v.error);
  const before = { slug: doc.slug, meta: doc.meta, sections: doc.sections };
  const t = await writeBuildDraft(id, row.updated_at, { slug: doc.slug, meta: doc.meta, sections: v.sections },
    (g, at) => [snapshotStmt(db(), g, "build", id, before, "restore", at)], tpl.version);
  if (t === null) return fail(409, STALE);
  void ctx;
  return json({ ...diff, applied: true });
}

/* ---------- templates ---------- */

const templateShape = z.object({
  id: slugSchema,
  name: z.string().min(1).max(60),
  sections: z.array(z.object({ moduleId: z.string(), moduleVersion: z.number().int().positive().optional(), defaults: z.unknown().optional() })).min(1).max(20),
});

async function importTemplate(ctx: Ctx) {
  const b = await body(ctx, templateShape);
  if (isResp(b)) return b;
  const errors: string[] = [];
  b.sections.forEach((s, i) => {
    const m = getModule(s.moduleId);
    if (!m) { errors.push(`Section ${i + 1}: unknown module "${s.moduleId}"`); return; }
    if (!m.pages.includes("build")) errors.push(`Section ${i + 1}: "${s.moduleId}" can't be used on build pages`);
    const v = validateSections([{ sectionId: s.moduleId, moduleId: s.moduleId, moduleVersion: s.moduleVersion ?? m.version, content: s.defaults ?? {} }]);
    if (!v.ok) errors.push(`Section ${i + 1}: ${v.error}`);
  });
  if (errors.length) return fail(422, "Template rejected", { errors });
  const cur = await db().prepare("SELECT MAX(version) AS v FROM templates WHERE id = ?").bind(b.id).first<{ v: number | null }>();
  const version = (cur?.v ?? 0) + 1;
  const sections = b.sections.map((s) => ({ moduleId: s.moduleId, moduleVersion: getModule(s.moduleId)!.version, defaults: s.defaults ?? {} }));
  await db().prepare("INSERT INTO templates (id, version, name, sections_json, created_at) VALUES (?, ?, ?, ?, ?)").bind(b.id, version, b.name, JSON.stringify(sections), now()).run();
  return json({ id: b.id, version }, 201);
}

/* ---------- settings ---------- */

async function getSettings() {
  const rows = await db().prepare("SELECT key, draft_json, published_json, updated_at FROM settings").all<{ key: string; draft_json: string; published_json: string | null; updated_at: number }>();
  const out: Record<string, { value: unknown; updatedAt: number; dirty: boolean }> = {};
  for (const k of Object.keys(settingsFields)) {
    const r = rows.results.find((x) => x.key === k);
    out[k] = { value: withDefaults(settingsDefaults[k as SettingsKey], parse(r?.draft_json, {})), updatedAt: r?.updated_at ?? 0, dirty: !r || r.draft_json !== r.published_json };
  }
  return out;
}

async function saveSetting(ctx: Ctx, key: string) {
  const b = await body(ctx, z.object({ value: z.unknown(), updatedAt: z.number() }));
  if (isResp(b)) return b;
  const v = validateSettings(key, b.value);
  if (!v.ok) return fail(422, v.error);
  const row = await db().prepare("SELECT updated_at FROM settings WHERE key = ?").bind(key).first<{ updated_at: number }>();
  if ((row?.updated_at ?? 0) !== b.updatedAt) return fail(409, "Changed in another tab. Reload?");
  const t = Math.max(now(), b.updatedAt + 1);
  const token = uid();
  const g: Guard = { table: "settings", col: "key", id: key, token };
  const js = JSON.stringify(v.value);
  const main = row
    ? db().prepare("UPDATE settings SET draft_json = ?, updated_at = ?, save_token = ? WHERE key = ? AND updated_at = ?").bind(js, t, token, key, b.updatedAt)
    : db().prepare("INSERT INTO settings (key, draft_json, updated_at, save_token) SELECT ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM settings WHERE key = ?)").bind(key, js, t, token, key);
  const [res] = await db().batch([main, ...draftUsage(db(), g, "settings", key, mediaRefs(v.fields, v.value, key))]);
  if (!res?.meta.changes) return fail(409, "Changed in another tab. Reload?");
  return json({ updatedAt: t, problems: publishProblems(v.fields, v.value, key) });
}

/** Revision signature of all settings rows (a publish only applies if nothing was saved since it read them). */
const SETTINGS_SIG = "(SELECT COALESCE(GROUP_CONCAT(key || ':' || updated_at, ','), '') FROM (SELECT key, updated_at FROM settings WHERE key != '__publish' ORDER BY key))";

const SETTINGS_GUARD = "EXISTS (SELECT 1 FROM settings WHERE key = '__publish' AND save_token = ?)";

async function publishSettings(ctx: Ctx) {
  const sig = (await db().prepare(`SELECT ${SETTINGS_SIG} AS sig`).first<{ sig: string }>())?.sig ?? "";
  const all = await getSettings();
  const problems = Object.entries(all).flatMap(([k, s]) => publishProblems(settingsFields[k as SettingsKey], s.value, k));
  if (problems.length) return fail(422, "Fix these before publishing", { problems });
  const t = now();
  const token = uid();
  // A lock row takes the token only if the signature still matches; every other statement is gated on that token.
  const g: Guard = { table: "settings", col: "key", id: "__publish", token };
  const values = Object.fromEntries(Object.entries(all).map(([k, s]) => [k, s.value]));
  const refs = Object.entries(all).flatMap(([k, s]) => mediaRefs(settingsFields[k as SettingsKey], s.value, k));
  const cvKey = String((all.cv?.value as { fileKey?: string } | undefined)?.fileKey ?? "");
  const [lock] = await db().batch([
    db().prepare(`INSERT INTO settings (key, draft_json, updated_at, save_token) SELECT '__publish', '{}', ?, ? WHERE ${SETTINGS_SIG} = ?
      ON CONFLICT(key) DO UPDATE SET save_token = excluded.save_token, updated_at = excluded.updated_at`).bind(t, token, sig),
    // The token guard must sit in both WHERE clauses: appended after `DO UPDATE SET x = …` it would become part of
    // the SET expression and store a boolean (the Phase 2 bug fixed in Phase 3, D45).
    ...Object.entries(all).map(([k, s]) => db().prepare(
      `INSERT INTO settings (key, draft_json, published_json, updated_at) SELECT ?, ?, ?, ? WHERE ${SETTINGS_GUARD}
       ON CONFLICT(key) DO UPDATE SET published_json = excluded.draft_json WHERE ${SETTINGS_GUARD}`)
      .bind(k, JSON.stringify(s.value), JSON.stringify(s.value), s.updatedAt || t, token, token)),
    exposeMedia(db(), g, t, refs.map((r) => r.mediaId), refKeys(JSON.stringify(values))),
    ...(cvKey.startsWith("cv/") ? [guarded(db(), "INSERT OR IGNORE INTO public_files (key, public_at) SELECT ?, ? WHERE 1", [cvKey, t], g)] : []),
    snapshotStmt(db(), g, "settings", "all", values, "publish", t),
  ]);
  if (!lock?.meta.changes) return fail(409, STALE);
  purge(ctx);
  return json({ publishedAt: t });
}

/* ---------- devlog ---------- */

const taxonomies = z.enum(["category", "tag"]);
const taxonomyFields = z.object({
  name: z.string().trim().min(1).max(60),
  slug: slugSchema.optional(),
  description: z.string().trim().max(280).default(""),
});
const taxonomyCreate = taxonomyFields.extend({ kind: taxonomies });
const taxonomyUpdate = taxonomyFields.partial();

async function listTaxonomy() {
  return (await db().prepare(TAXONOMY_SQL).all<TaxonomyTerm>()).results;
}

async function saveTaxonomy(ctx: Ctx, id?: string) {
  const fields = id ? await body(ctx, taxonomyUpdate) : await body(ctx, taxonomyCreate);
  if (isResp(fields)) return fields;
  const previous = id ? await db().prepare("SELECT id, kind, name, slug, description FROM devlog_taxonomy WHERE id = ?").bind(id).first<TaxonomyTerm>() : null;
  if (id && !previous) return fail(404, "Term not found");
  const termId = id ?? uid();
  const kind = previous?.kind ?? (fields as z.infer<typeof taxonomyCreate>).kind;
  const name = fields.name ?? previous!.name;
  if (kind === "tag" && name.length > 30) return fail(422, "Tag names can be at most 30 characters");
  const slug = id === FAILURE_CATEGORY_ID
    ? previous!.slug
    : (fields.slug ?? previous?.slug ?? slugify(name).replace(/-$/, "")) || kind + "-" + termId.slice(0, 8);
  const description = fields.description ?? previous?.description ?? "";
  const clash = await db().prepare("SELECT 1 FROM devlog_taxonomy WHERE kind = ? AND (name = ? OR slug = ?) AND id != ?")
    .bind(kind, name, slug, termId).first();
  if (clash) return fail(422, "This name or slug is already used by another " + kind);
  try {
    if (id) {
      await db().prepare("UPDATE devlog_taxonomy SET name = ?, slug = ?, description = ? WHERE id = ?")
        .bind(name, slug, description, id).run();
      purge(ctx);
    } else {
      await db().prepare("INSERT INTO devlog_taxonomy (id, kind, name, slug, description) VALUES (?, ?, ?, ?, ?)")
        .bind(termId, kind, name, slug, description).run();
    }
  } catch (error) {
    if (/UNIQUE constraint failed/i.test(String(error))) return fail(422, "This name or slug is already used by another " + kind);
    throw error;
  }
  return json({ id: termId, kind, name, slug, description } satisfies TaxonomyTerm, id ? 200 : 201);
}

async function deleteTaxonomy(ctx: Ctx, id: string) {
  if (id === FAILURE_CATEGORY_ID) return fail(422, "The Failure category is built into the archive");
  const result = await db().prepare("DELETE FROM devlog_taxonomy WHERE id = ?").bind(id).run();
  if (!result.meta.changes) return fail(404, "Term not found");
  purge(ctx);
  return json({ ok: true });
}

const postMediaShape = z.object({
  mediaId: z.string().nullable(), key: z.string().optional(), widths: z.array(z.number()).optional(), original: z.string().optional(),
  w: z.number().optional(), h: z.number().optional(), transparent: z.boolean().optional(),
  focal: z.object({ x: z.number(), y: z.number() }), zoom: z.number(), mode: z.enum(["fill", "fit", "object"]), alt: z.string().max(200),
});
const devlogShape = z.object({
  slug: slugSchema.or(z.literal("")),
  title: z.string().max(90),
  excerpt: z.string().max(220),
  body: z.string().max(20000),
  buildId: z.string().nullable(),
  hero: postMediaShape.nullable(),
  images: z.array(postMediaShape).max(12),
  readMinutes: z.number().int().min(1).max(60).nullable(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  // Accept the existing body shape, but change visibility only when explicitly asked.
  status: z.enum(["draft", "published"]).optional(),
  intent: z.enum(["save", "publish", "unpublish"]).default("save"),
  updatedAt: z.number(),
  blocks: blockDocSchema.nullable().optional(),
  type: z.enum(["note", "article"]).default("note"),
  tags: z.array(z.string().trim().min(1).max(30)).max(8).default([]),
  tagIds: z.array(z.string().min(1).max(300)).max(8).optional(),
  categories: z.array(z.string().min(1).max(140)).max(12).default([]),
  sites: z.array(z.enum(["main", "games"])).min(1, "Show the post on at least one site").default(["main"]),
  gameSlug: z.string().trim().max(60).regex(/^[a-z0-9-]*$/, "Game slug: lowercase letters, numbers and dashes").nullable().default(null),
  publishAt: z.string().max(40).nullable().default(null).refine((v) => v === null || !Number.isNaN(Date.parse(v)), "Bad schedule date"),
  seoTitle: z.string().trim().max(90).default(""),
  seoDescription: z.string().max(200).default(""),
  tz: z.string().max(64).optional(),
});

function devlogRefs(d: Pick<z.infer<typeof devlogShape>, "blocks" | "hero" | "images">, prefix = "") {
  return [
    ...blockMediaRefs(d.blocks ?? null).map((m) => ({ mediaId: m.mediaId, path: prefix + m.path })),
    ...(d.hero?.mediaId ? [{ mediaId: d.hero.mediaId, path: prefix + "hero" }] : []),
    ...d.images.flatMap((im, i) => im.mediaId ? [{ mediaId: im.mediaId, path: prefix + "images[" + i + "]" }] : []),
  ];
}

function devlogUsage(id: string, refs: ReturnType<typeof devlogRefs>, token: string): D1PreparedStatement[] {
  const current = "EXISTS (SELECT 1 FROM devlog WHERE id = ? AND save_token = ?)";
  return [
    db().prepare("DELETE FROM media_usage WHERE owner_type = 'devlog' AND owner_id = ? AND " + current).bind(id, id, token),
    db().prepare("INSERT OR IGNORE INTO media_usage (media_id, owner_type, owner_id, field_path) " +
      "SELECT media.id, 'devlog', ?, JSON_EXTRACT(ref.value, '$.path') FROM JSON_EACH(?) ref " +
      "JOIN media ON media.id = JSON_EXTRACT(ref.value, '$.mediaId') WHERE " + current)
      .bind(id, JSON.stringify(refs), id, token),
  ];
}

async function listDevlog() {
  const [posts, terms] = await db().batch([db().prepare("SELECT * FROM devlog WHERE deleted_at IS NULL ORDER BY entry_date DESC, created_at DESC"), db().prepare(TAXONOMY_SQL)]);
  const taxonomy = new Map((terms!.results as unknown as TaxonomyTerm[]).map((term) => [term.id, term]));
  const pending = await pendingFor("devlog");
  return (posts!.results as unknown as DevlogRow[]).map((r) => {
    const entry = devlogFromRow(postDraft(r), [], taxonomy);
    return {
      ...entry,
      tagIds: entry.tagTerms.map((term) => term.id),
      hasDraft: !!r.draft_json,
      liveSlug: r.status === "published" ? r.slug : null,
      livePublishAt: r.status === "published" ? r.publish_at ?? null : null,
      publishedAt: r.published_at ?? null,
      schedule: pending.get(r.id) ?? null,
    };
  }).sort((a, b) => b.date.localeCompare(a.date));
}

async function createDevlog(ctx: Ctx) {
  const b = await body(ctx, z.object({ title: z.string().trim().min(1).max(90), buildId: z.string().nullable().optional(), type: z.enum(["note", "article"]).optional() }));
  if (isResp(b)) return b;
  const id = uid();
  let slug = slugify(b.title).replace(/-$/, "") || "entry";
  if (await db().prepare("SELECT 1 FROM devlog WHERE slug = ?").bind(slug).first()) slug = slug.slice(0, 51).replace(/-$/, "") + "-" + id.slice(0, 8);
  const t = now();
  await db().prepare("INSERT INTO devlog (id, slug, title, excerpt, body, build_id, status, created_at, entry_date, updated_at, type, blocks_json) VALUES (?, ?, ?, '', '', ?, 'draft', ?, ?, ?, ?, ?)")
    .bind(id, slug, b.title, b.buildId ?? null, t, new Date(t).toISOString().slice(0, 10), t, b.type ?? "note", JSON.stringify(emptyDoc())).run();
  return json({ id, slug }, 201);
}

/** Stable game id for a post's game slug: the live game, an old (aliased) address, or null (the raw slug is kept). */
async function gameIdFor(slug: string | null): Promise<string | null> {
  if (!slug) return null;
  const direct = await db().prepare("SELECT id FROM games WHERE slug = ? AND deleted_at IS NULL").bind(slug).first<{ id: string }>();
  if (direct) return direct.id;
  const alias = await db().prepare("SELECT a.owner_id AS id FROM slug_aliases a JOIN games g ON g.id = a.owner_id WHERE a.owner_type = 'game' AND a.slug = ? AND g.deleted_at IS NULL").bind(slug).first<{ id: string }>();
  return alias?.id ?? null;
}

async function saveDevlog(ctx: Ctx, id: string) {
  const b = await body(ctx, devlogShape);
  if (isResp(b)) return b;
  const [row, terms] = await Promise.all([
    db().prepare("SELECT * FROM devlog WHERE id = ? AND deleted_at IS NULL").bind(id).first<DevlogRow & { live_gen: number }>(),
    listTaxonomy(),
  ]);
  if (!row) return fail(404, "Entry not found");
  if (row.updated_at !== b.updatedAt) return fail(409, "Changed in another tab. Reload?");
  if (b.blocks && new TextEncoder().encode(JSON.stringify(b.blocks)).length > MAX_DOC_BYTES) return fail(413, "This post is too long");

  const categoryIds = [...new Set(b.categories)];
  if (categoryIds.some((category) => !terms.some((term) => term.kind === "category" && term.id === category))) return fail(422, "A selected category was removed. Reopen this post and select a category.");
  const tags = terms.filter((term) => term.kind === "tag");
  const tagIds = [...new Set(b.tagIds ?? [])];
  if (b.tagIds) {
    if (tagIds.some((id) => !tags.some((term) => term.id === id))) return fail(422, "A selected tag was removed. Reopen this post and select a tag.");
  } else {
    for (const name of b.tags) {
      const tag = tags.find((term) => term.name.toLowerCase() === name.toLowerCase());
      if (!tag) return fail(422, "This tag is missing from the catalog: " + name);
      if (!tagIds.includes(tag.id)) tagIds.push(tag.id);
    }
  }

  // A publish with a time in the future captures this exact version as a schedule; the live post is untouched.
  const scheduled = b.intent === "publish" && !!b.publishAt && Date.parse(b.publishAt) > now() + 60_000;
  if (b.intent === "publish") {
    const missingAlt = [b.hero, ...b.images].some((im) => im?.mediaId && !im.alt.trim()) || blockMediaRefs(b.blocks ?? null).some((m) => !m.alt.trim());
    if (missingAlt) return fail(422, "Add alt text to every photo before publishing");
    if (!b.title.trim()) return fail(422, "Give the post a title before publishing");
    if (!b.slug) return fail(422, "Give the post a web address before publishing");
  }
  const intent = scheduled ? "save" : b.intent;

  const isStaged = intent === "save" && row.status === "published";
  if (!isStaged || scheduled) {
    const clash = await db().prepare("SELECT 1 FROM devlog WHERE slug = ? AND id != ?").bind(b.slug, id).first();
    if (clash) return fail(422, "Another entry already uses this slug");
  }
  // A post may keep a link to a project that is now in Trash; choosing a new one needs a live project row.
  if (b.buildId && b.buildId !== postDraft(row).build_id && !await db().prepare("SELECT 1 FROM builds WHERE id = ? AND deleted_at IS NULL").bind(b.buildId).first()) {
    return fail(422, "The selected build is no longer available");
  }

  const text = b.blocks ? plainText(b.blocks) : b.body;
  const doc = {
    slug: b.slug || null, title: b.title, excerpt: b.excerpt, body: text, build_id: b.buildId,
    hero_media_id: b.hero ? JSON.stringify(b.hero) : null, media_ids: JSON.stringify(b.images),
    read_minutes: b.blocks ? readMinutesFor(text) : b.readMinutes, entry_date: b.date,
    blocks_json: b.blocks ? JSON.stringify(b.blocks) : null, type: b.type, tags_json: "[]", tag_ids_json: JSON.stringify(tagIds),
    categories_json: JSON.stringify(categoryIds), sites_json: JSON.stringify([...new Set(b.sites)]),
    game_slug: b.gameSlug || null, game_id: await gameIdFor(b.gameSlug || null),
    publish_at: b.publishAt ? new Date(b.publishAt).toISOString() : null,
    seo_title: b.seoTitle || null, seo_description: b.seoDescription || null,
  };
  const t = Math.max(now(), row.updated_at + 1);
  const token = uid();
  const status = intent === "publish" ? "published" : intent === "save" ? (isStaged ? "published" : "draft") : "draft";
  const publishedAt = status === "published" ? row.published_at ?? t : null;
  const goesLive = intent === "publish";
  const goesOffline = intent === "unpublish" && row.status === "published";
  const update = isStaged
    ? db().prepare("UPDATE devlog SET draft_json = ?, updated_at = ?, save_token = ? WHERE id = ? AND updated_at = ?")
      .bind(JSON.stringify(doc), t, token, id, row.updated_at)
    : db().prepare("UPDATE devlog SET " + Object.keys(doc).map((column) => column + " = ?").join(", ") +
        `, draft_json = NULL, status = ?, published_at = ?, updated_at = ?, save_token = ?${goesLive || goesOffline ? ", live_gen = live_gen + 1" : ""} WHERE id = ? AND updated_at = ?`)
      .bind(...Object.values(doc), status, publishedAt, t, token, id, row.updated_at);

  // A stale writer must leave both the document and its media references alone.
  const refs = isStaged ? [...devlogRefs(devlogFromRow(row, [], new Map())), ...devlogRefs(b, "draft.")] : devlogRefs(b);
  const g = guardFor("devlog", id, token);
  const statements = [update, ...devlogUsage(id, refs, token)];
  if (goesLive) statements.push(...devlogDependents(db(), { id, token, at: t, doc: doc as DevlogDoc, oldLive: row.status === "published" ? row.slug : null, reason: "publish", cancel: "replaced by a manual publish" }));
  if (goesOffline) {
    statements.push(snapshotStmt(db(), g, "devlog", id, Object.fromEntries(DEVLOG_COLUMNS.map((c) => [c, (row as unknown as Record<string, unknown>)[c] ?? null])), "unpublish", t));
    statements.push(...cancelSchedules(db(), g, "devlog", id, "taken offline", t));
  }
  let sid: string | null = null;
  if (scheduled) {
    const cap = captureStatements(db(), {
      owner: "devlog", id, payload: JSON.stringify(doc), draftRev: t, baseLiveGen: row.live_gen ?? 0, runAt: Date.parse(b.publishAt!),
      tz: b.tz || DEFAULT_TZ, refs: devlogRefs(b), at: t,
    });
    sid = cap.sid;
    statements.push(...cap.stmts.map((st) => st));
  }
  let result: D1Result | undefined;
  try { [result] = await db().batch(statements); } catch (error) {
    if (isUnique(error, "devlog.slug")) return fail(422, "Another entry already uses this slug");
    throw error;
  }
  if (!result?.meta.changes) return fail(409, "Changed in another tab. Reload?");

  if (goesLive || goesOffline) purge(ctx, [...new Set([row.slug, doc.slug].filter((x): x is string => !!x).map((x) => "/devlog/" + x))]);
  const schedule = sid ? await db().prepare("SELECT * FROM schedules WHERE id = ?").bind(sid).first<ScheduleRow>() : null;
  const live = isStaged || (scheduled && row.status === "published");
  return json({
    updatedAt: t, hasDraft: isStaged,
    status: live ? row.status : status,
    liveSlug: live ? row.slug : status === "published" ? doc.slug : null,
    livePublishAt: live ? row.publish_at ?? null : status === "published" ? doc.publish_at : null,
    publishedAt: live ? row.published_at ?? null : publishedAt,
    schedule: schedule ? scheduleOut(schedule) : sid ? null : (await pendingFor("devlog")).get(id) ?? null,
  });
}

/** Devlog doc of the current draft (columns overlaid with a staged draft), for Trash and schedules. */
function devlogDraftDoc(row: DevlogRow): DevlogDoc {
  const d = postDraft(row) as unknown as Record<string, unknown>;
  return Object.fromEntries(DEVLOG_COLUMNS.map((c) => [c, (d[c] as string | number | null | undefined) ?? null])) as DevlogDoc;
}

async function scheduleDevlog(ctx: Ctx, id: string) {
  const b = await body(ctx, scheduleBody);
  if (isResp(b)) return b;
  const row = await db().prepare("SELECT * FROM devlog WHERE id = ? AND deleted_at IS NULL").bind(id).first<DevlogRow & { live_gen: number }>();
  if (!row) return fail(404, "Entry not found");
  if (row.updated_at !== b.updatedAt) return fail(409, STALE);
  const doc = devlogDraftDoc(row);
  if (!String(doc.title ?? "").trim() || !doc.slug) return fail(422, "Give the post a title and a web address before scheduling");
  return capture(db(), "devlog", id, row.updated_at, row.live_gen ?? 0, JSON.stringify(doc), [], b);
}

async function trashDevlog(ctx: Ctx, id: string) {
  const row = await db().prepare("SELECT * FROM devlog WHERE id = ? AND deleted_at IS NULL").bind(id).first<DevlogRow>();
  if (!row) return fail(404, "Entry not found");
  const t = Math.max(now(), row.updated_at + 1);
  const token = uid();
  const g = guardFor("devlog", id, token);
  const wasLive = row.status === "published";
  const [res] = await db().batch([
    // The current draft moves to draft_json (it is what Restore brings back); the live columns stay as a version.
    db().prepare(`UPDATE devlog SET deleted_at = ?, status = 'draft', draft_json = ?, slug = COALESCE(slug, id) || '-deleted-' || ?, live_gen = live_gen + 1,
        updated_at = ?, save_token = ? WHERE id = ? AND deleted_at IS NULL AND updated_at = ?`)
      .bind(t, JSON.stringify(devlogDraftDoc(row)), t, t, token, id, row.updated_at),
    ...(wasLive ? [snapshotStmt(db(), g, "devlog", id, Object.fromEntries(DEVLOG_COLUMNS.map((c) => [c, (row as unknown as Record<string, unknown>)[c] ?? null])), "trash (live copy)", t)] : []),
    ...cancelSchedules(db(), g, "devlog", id, "moved to Trash", t),
  ]);
  if (!res?.meta.changes) return fail(409, STALE);
  if (wasLive) purge(ctx, row.slug ? ["/devlog/" + row.slug] : []);
  return json({ ok: true, trashed: true });
}

async function restoreDevlog(_ctx: Ctx, id: string) {
  const row = await db().prepare("SELECT * FROM devlog WHERE id = ? AND deleted_at IS NOT NULL").bind(id).first<DevlogRow>();
  if (!row) return fail(404, "Not in Trash");
  const doc = parse<DevlogDoc>(row.draft_json, {});
  const wanted = String(doc.slug ?? row.slug ?? id).replace(/-deleted-\d+$/, "");
  const slug = await freeSlug(db(), "devlog", id, wanted);
  const cols = DEVLOG_COLUMNS.filter((c) => c in doc && c !== "slug");
  const t = Math.max(now(), row.updated_at + 1);
  try {
    const res = await db().prepare(`UPDATE devlog SET ${cols.map((c) => c + " = ?").join(", ")}${cols.length ? ", " : ""}slug = ?, draft_json = NULL, deleted_at = NULL,
        updated_at = ?, save_token = ? WHERE id = ? AND deleted_at IS NOT NULL AND updated_at = ?`)
      .bind(...cols.map((c) => doc[c] ?? null), slug, t, uid(), id, row.updated_at).run();
    if (!res.meta.changes) return fail(409, STALE);
  } catch (e) { if (isUnique(e)) return fail(409, "That address was just taken. Try again."); throw e; }
  return json({ ok: true, slug, note: slug === wanted ? "Restored as a draft. Publish it when ready." : `Restored as a draft at /devlog/${slug} because the old address is in use.` });
}

/* ---------- milestones ---------- */

const milestoneShape = z.object({
  date: z.string().regex(/^\d{4}-\d{2}(-\d{2})?$/, "Date: YYYY-MM or YYYY-MM-DD"),
  label: z.string().max(20),
  title: z.string().min(1).max(60),
  body: z.string().max(160),
  status: z.enum(["draft", "published"]),
});

/* ---------- media ---------- */

const MAX_UPLOAD = 20 * 1024 * 1024;
const MAX_VIDEO = 25 * 1024 * 1024;
const OK_TYPES: Record<string, string> = { "video/mp4": "mp4", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/avif": "avif", "image/heic": "heic", "image/heif": "heic", "application/pdf": "pdf" };

async function sniff(file: File): Promise<string | null> {
  const b = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const s = (i: number, str: string) => [...str].every((c, k) => b[i + k] === c.charCodeAt(0));
  if (b[0] === 0xff && b[1] === 0xd8) return "image/jpeg";
  if (b[0] === 0x89 && s(1, "PNG")) return "image/png";
  if (s(0, "RIFF") && s(8, "WEBP")) return "image/webp";
  if (s(4, "ftyp")) {
    if (s(8, "avif") || s(8, "avis")) return "image/avif";
    if (["isom", "iso2", "iso5", "iso6", "mp41", "mp42", "avc1", "M4V "].some((br) => s(8, br))) return "video/mp4";
    return "image/heic";
  }
  if (s(0, "%PDF")) return "application/pdf";
  return null;
}

async function sha(buf: ArrayBuffer) {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", buf));
  return [...h.slice(0, 8)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

/**
 * Upload: the browser already made the WebP variants (architecture §10); we check and store them.
 * Phase 2: every part is validated before the first R2 write, an existing key is never rewritten (released URLs are
 * immutable), and a new upload is private until a publish references it. A failed upload can leave row-less objects;
 * they are invisible (no row = never served) and the weekly cron removes them after 24 h.
 */
async function uploadMedia(ctx: Ctx) {
  const form = await ctx.request.formData().catch(() => null);
  if (!form) return fail(400, "Expected multipart form data");
  const original = form.get("original");
  if (!(original instanceof File)) return fail(400, "Missing original file");
  const type = await sniff(original);
  if (!type || type === "application/pdf") return fail(415, "Upload a JPEG, PNG, WebP, AVIF or HEIC image, or an MP4 video");
  const isVideo = type === "video/mp4";
  if (original.size > (isVideo ? MAX_VIDEO : MAX_UPLOAD)) return fail(413, isVideo ? "Videos can be up to 25 MB" : "Files can be up to 20 MB");
  const variants: { w: number; file: File }[] = [];
  for (const [name, v] of isVideo ? [] : form.entries()) {
    const m = /^w(\d{3,4})$/.exec(name);
    if (!m || !(v instanceof File)) continue;
    if (v.size > MAX_UPLOAD || (await sniff(v)) !== "image/webp") return fail(415, "Variants must be WebP");
    variants.push({ w: Number(m[1]), file: v });
  }
  if (variants.length > 8) return fail(400, "Too many variants");
  const w = Number(form.get("width")) || null;
  const h = Number(form.get("height")) || null;
  if ((w !== null && (w < 1 || w > 20000)) || (h !== null && (h < 1 || h > 20000))) return fail(400, "Bad image size");
  const buf = await original.arrayBuffer();
  const key = `m/${await sha(buf)}`;
  const ext = OK_TYPES[type]!;
  const alt = String(form.get("alt") ?? "").slice(0, 200);
  const transparent = form.get("transparent") === "1";
  const existing = await db().prepare("SELECT m.*, (SELECT COUNT(*) FROM media_usage u WHERE u.media_id = m.id) AS uses FROM media m WHERE key_prefix = ? OR original_key = ? LIMIT 1")
    .bind(key, `${key}/orig.${ext}`).first<MediaRow>();
  if (existing) {
    // Same bytes as a row still pending under an import lease: a second claimant (another import or a plain upload)
    // makes it an ordinary private upload, so canceling the first import can't delete a file the second one uses (D46).
    if (existing.lease_until != null) {
      await db().prepare("UPDATE media SET lease_until = NULL WHERE id = ? AND lease_until IS NOT NULL").bind(existing.id).run();
      existing.lease_until = null;
    }
    return json(mediaOut(existing), 200);
  }
  const widths = variants.map((x) => x.w).sort((a, b) => a - b);
  await Promise.all([
    env.MEDIA.put(`${key}/orig.${ext}`, buf, { httpMetadata: { contentType: type } }),
    ...variants.map(async (x) => env.MEDIA.put(`${key}/${x.w}.webp`, await x.file.arrayBuffer(), { httpMetadata: { contentType: "image/webp" } })),
  ]);
  const id = uid();
  const t = now();
  const lease = leaseToken(form.get("lease"));
  await db().prepare("INSERT INTO media (id, original_key, key_prefix, variants_json, width, height, alt_default, bytes, created_at, name, lease_token, lease_until) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM media WHERE key_prefix = ?)")
    .bind(id, `${key}/orig.${ext}`, key, JSON.stringify({ widths, transparent, name: original.name.slice(0, 120) }), w, h, alt, original.size, t, original.name.slice(0, 120), lease, lease ? t + LEASE_TTL : null, key).run();
  const row = await db().prepare("SELECT m.*, 0 AS uses FROM media m WHERE key_prefix = ? LIMIT 1").bind(key).first<MediaRow>();
  return json(mediaOut(row!), 201);
}

async function listMedia() {
  const r = await db().prepare("SELECT m.*, (SELECT COUNT(*) FROM media_usage u WHERE u.media_id = m.id) AS uses FROM media m WHERE m.lease_until IS NULL ORDER BY created_at DESC").all<MediaRow>();
  return r.results.map(mediaOut);
}

async function usage(id: string) {
  const r = await db().prepare("SELECT owner_type, owner_id, field_path FROM media_usage WHERE media_id = ? ORDER BY owner_type, owner_id").bind(id).all();
  return r.results;
}

async function deleteMedia(id: string) {
  const m = await db().prepare("SELECT * FROM media WHERE id = ?").bind(id).first<MediaRow>();
  if (!m) return fail(404, "Not found");
  if (m.public_at != null) return fail(409, "Released files stay so old links keep working.");
  const used = await db().prepare("SELECT COUNT(*) AS n FROM media_usage WHERE media_id = ?").bind(id).first<{ n: number }>();
  if (used && used.n > 0) return fail(409, `Still used in ${used.n} place${used.n === 1 ? "" : "s"}. Replace it first.`);
  const out = mediaOut(m);
  // Retained versions and pending schedules can bring a file back, so they protect it too.
  const needle = out.key;
  const kept = await db().prepare("SELECT (SELECT COUNT(*) FROM versions WHERE INSTR(snapshot_json, ?) > 0) + (SELECT COUNT(*) FROM schedules WHERE state = 'pending' AND INSTR(payload_json, ?) > 0) AS n")
    .bind(needle, needle).first<{ n: number }>();
  if (kept && kept.n > 0) return fail(409, "An older version or a scheduled release still uses this file, so it is kept.");
  await db().prepare("DELETE FROM media WHERE id = ? AND public_at IS NULL").bind(id).run();
  await env.MEDIA.delete([m.original_key, ...out.widths.map((w) => `${out.key}/${w}.webp`)]);
  return json({ ok: true });
}

async function uploadCv(ctx: Ctx) {
  const form = await ctx.request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return fail(400, "Missing file");
  if (file.size > MAX_UPLOAD) return fail(413, "Files can be up to 20 MB");
  if ((await sniff(file)) !== "application/pdf") return fail(415, "The CV must be a PDF");
  const buf = await file.arrayBuffer();
  const key = `cv/${await sha(buf)}/josef-yang-cv.pdf`;
  await env.MEDIA.put(key, buf, { httpMetadata: { contentType: "application/pdf", contentDisposition: 'attachment; filename="josef-yang-cv.pdf"' } });
  return json({ fileKey: key }, 201);
}

/* ---------- versions + health ---------- */

/** Restore a version into the draft (never publishes, never touches a pending schedule), under the draft revision. */
async function restoreVersion(ctx: Ctx, vid: number) {
  const b = await optBody(ctx, revBody);
  if (isResp(b)) return b;
  const v = await db().prepare("SELECT * FROM versions WHERE id = ?").bind(vid).first<{ owner_type: string; owner_id: string; snapshot_json: string }>();
  if (!v) return fail(404, "Version not found");
  const note = "Restored into the draft. Publish to make it live.";
  const check = (rev: number) => b.updatedAt !== undefined && b.updatedAt !== rev;
  if (v.owner_type === "page") {
    const cur = await getPage(v.owner_id);
    if (check(cur.updatedAt)) return fail(409, STALE);
    const vs = validateSections(parse<Section[]>(v.snapshot_json, []));
    if (!vs.ok) return fail(422, vs.error);
    const t = await writePageDraft(v.owner_id, cur.updatedAt, vs.sections, (g, at) => [snapshotStmt(db(), g, "page", v.owner_id, cur.sections, "restore", at)]);
    return t === null ? fail(409, STALE) : json({ restored: true, updatedAt: t, note });
  }
  if (v.owner_type === "build") {
    const cur = await getBuildRow(v.owner_id);
    if (!cur) return fail(404, "Build not found");
    if (check(cur.updated_at)) return fail(409, STALE);
    const snap = parse<{ slug?: string; meta?: unknown; sections?: Section[] }>(v.snapshot_json, {});
    const vs = validateSections(snap.sections ?? []);
    if (!vs.ok) return fail(422, vs.error);
    const doc = { slug: snap.slug ?? cur.slug, meta: withDefaults(buildMetaDefaults(), snap.meta), sections: vs.sections };
    const t = await writeBuildDraft(v.owner_id, cur.updated_at, doc, (g, at) => [snapshotStmt(db(), g, "build", v.owner_id, cur.draft_json, "restore", at)]);
    return t === null ? fail(409, STALE) : json({ restored: true, updatedAt: t, note });
  }
  if (v.owner_type === "game") {
    const cur = await db().prepare("SELECT id, draft_json, updated_at FROM games WHERE id = ? AND deleted_at IS NULL").bind(v.owner_id).first<{ id: string; draft_json: string; updated_at: number }>();
    if (!cur) return fail(404, "Game not found");
    if (check(cur.updated_at)) return fail(409, STALE);
    const t = Math.max(now(), cur.updated_at + 1);
    const token = uid();
    const g = guardFor("game", v.owner_id, token);
    const doc = parse<{ game?: unknown }>(v.snapshot_json, {});
    const [res] = await db().batch([
      db().prepare("UPDATE games SET draft_json = ?, updated_at = ?, save_token = ? WHERE id = ? AND updated_at = ? AND deleted_at IS NULL").bind(v.snapshot_json, t, token, v.owner_id, cur.updated_at),
      ...draftUsage(db(), g, "game", v.owner_id, mediaRefs(gameFields, withDefaults(gameDefaults(), doc.game), "game")),
      snapshotStmt(db(), g, "game", v.owner_id, cur.draft_json, "restore", t),
    ]);
    return res?.meta.changes ? json({ restored: true, updatedAt: t, note }) : fail(409, STALE);
  }
  if (v.owner_type === "devlog") {
    const row = await db().prepare("SELECT * FROM devlog WHERE id = ? AND deleted_at IS NULL").bind(v.owner_id).first<DevlogRow>();
    if (!row) return fail(404, "Entry not found");
    if (check(row.updated_at)) return fail(409, STALE);
    const snap = parse<DevlogDoc>(v.snapshot_json, {});
    const doc = Object.fromEntries(DEVLOG_COLUMNS.filter((c) => c in snap).map((c) => [c, snap[c] ?? null])) as DevlogDoc;
    const t = Math.max(now(), row.updated_at + 1);
    const token = uid();
    const g = guardFor("devlog", v.owner_id, token);
    const live = row.status === "published";
    const cols = Object.keys(doc);
    const main = live
      ? db().prepare("UPDATE devlog SET draft_json = ?, updated_at = ?, save_token = ? WHERE id = ? AND updated_at = ?").bind(JSON.stringify({ ...devlogDraftDoc(row), ...doc }), t, token, v.owner_id, row.updated_at)
      : db().prepare(`UPDATE devlog SET ${cols.map((c) => c + " = ?").join(", ")}${cols.length ? ", " : ""}updated_at = ?, save_token = ? WHERE id = ? AND updated_at = ?`)
        .bind(...cols.map((c) => doc[c as keyof DevlogDoc] ?? null), t, token, v.owner_id, row.updated_at);
    let res: D1Result | undefined;
    try {
      [res] = await db().batch([main, snapshotStmt(db(), g, "devlog", v.owner_id, devlogDraftDoc(row), "restore", t)]);
    } catch (e) { if (isUnique(e)) return fail(422, "Another entry now uses this version's address. Change the address, then restore again."); throw e; }
    return res?.meta.changes ? json({ restored: true, updatedAt: t, note }) : fail(409, STALE);
  }
  if (v.owner_type === "settings") {
    const t = now();
    const all = parse<Record<string, unknown>>(v.snapshot_json, {});
    await db().batch(Object.entries(all).map(([k, val]) => db().prepare("UPDATE settings SET draft_json = ?, updated_at = MAX(?, updated_at + 1), save_token = ? WHERE key = ?").bind(JSON.stringify(val), t, uid(), k)));
    return json({ restored: true, updatedAt: t, note });
  }
  return fail(400, "Can't restore this kind of version");
}

async function trashList() {
  const q = (sql: string) => db().prepare(sql).all<{ id: string; title: string; slug: string; deletedAt: number }>().then((r) => r.results ?? []);
  const [builds, games, devlog] = await Promise.all([
    q("SELECT id, title, slug, deleted_at AS deletedAt FROM builds WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC LIMIT 100"),
    q("SELECT id, COALESCE(JSON_EXTRACT(draft_json, '$.game.name.value'), slug) AS title, slug, deleted_at AS deletedAt FROM games WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC LIMIT 100"),
    q("SELECT id, COALESCE(JSON_EXTRACT(draft_json, '$.title'), title) AS title, slug, deleted_at AS deletedAt FROM devlog WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC LIMIT 100"),
  ]);
  const clean = (x: { slug: string }) => ({ ...x, slug: x.slug.replace(/-deleted-\d+$/, "") });
  return { builds: builds.map(clean), games: games.map(clean), devlog: devlog.map(clean) };
}

/** Bounded release of due schedules on admin load (cron is the main driver); purges what changed. */
async function releaseNow(ctx: Ctx) {
  try {
    const r = await releaseDue(db());
    if (r.released.length && env.CACHE_PAGES === "1") {
      const main = r.released.flatMap((x) => x.owner === "build" ? [x.slug, x.oldSlug].filter(Boolean).map((s) => `/builds/${s}`) : x.owner === "devlog" ? [x.slug, x.oldSlug].filter(Boolean).map((s) => `/devlog/${s}`) : []);
      const games = r.released.flatMap((x) => x.owner === "game" ? [x.slug, x.oldSlug].filter((s): s is string => !!s) : []);
      ctx.locals.cfContext.waitUntil(purgeAffected(ctx.url.origin, env.GAME_HOST, main, games));
    }
    return r;
  } catch (e) { console.error("[schedule] release on bootstrap failed", e); return null; }
}

/* ---------- Phase 3: Studio (review, dashboard, archives, media library) ---------- */

const problemsOf = async (r: Response): Promise<Problem[]> => {
  const j = await r.clone().json().catch(() => ({})) as { error?: string; problems?: Problem[] };
  return j.problems?.length ? j.problems : [{ path: "", label: "Release", message: j.error ?? "Can't be released" }];
};

/** Release Review for a project: the exact revision, what blocks it, where it lands and what is live now. */
async function reviewBuild(ctx: Ctx, id: string) {
  const row = await getBuildRow(id);
  if (!row) return fail(404, "Build not found");
  const out = buildOut(row);
  const ready = await buildPublishBytes(row);
  const origin = ctx.url.origin;
  const r: Review = {
    owner: "build", id, title: out.meta.title.value || "Untitled project", revision: row.updated_at,
    blocking: isResp(ready) ? await problemsOf(ready) : [],
    live: { isLive: !!row.published_json, publishedAt: row.published_at, url: row.published_json ? `${origin}/builds/${row.slug}` : null },
    destinations: [
      { label: "Project page", url: `${origin}/builds/${out.slug}`, host: hostOf(origin) },
      { label: "Projects selector" + (out.meta.featured ? " and Home floor" : "") + (out.meta.status === "failed" ? " and Failures" : ""), url: `${origin}/projects`, host: hostOf(origin) },
    ],
    preview: `/preview/builds/${out.slug}`,
    slugChange: row.published_json && row.slug !== out.slug ? { from: row.slug, to: out.slug } : null,
    schedule: (await pendingFor("build")).get(id) ?? null, tz: DEFAULT_TZ,
    notes: row.published_json && row.slug !== out.slug ? [`The old address /builds/${row.slug} will redirect to the new one.`] : [],
  };
  return json(r);
}

async function reviewPage(ctx: Ctx, id: string) {
  const p = await getPage(id);
  const v = validateSections(p.sections);
  const blocking = v.ok ? sectionProblems(v.sections) : [{ path: "", label: "Page", message: v.error }];
  const origin = ctx.url.origin;
  const route = PAGE_ROUTES_PUBLIC[id] ?? "/";
  const row = await db().prepare("SELECT published_json IS NOT NULL AS live, published_at FROM pages WHERE id = ?").bind(id).first<{ live: number; published_at: number | null }>();
  const r: Review = {
    owner: "page", id, title: id, revision: p.updatedAt, blocking,
    live: { isLive: !!row?.live, publishedAt: row?.published_at ?? null, url: row?.live ? origin + route : null },
    destinations: [{ label: id === "entry" ? "Every Devlog entry page" : "Page", url: origin + route, host: hostOf(origin) }],
    preview: id === "entry" ? null : `/preview${route === "/" ? "" : route}`, slugChange: null, schedule: null, tz: DEFAULT_TZ,
    notes: p.updatedAt === 0 ? ["This page has never been saved; publishing makes the default layout live."] : [],
  };
  return json(r);
}

async function reviewDevlog(ctx: Ctx, id: string) {
  const row = await db().prepare("SELECT * FROM devlog WHERE id = ? AND deleted_at IS NULL").bind(id).first<DevlogRow & { live_gen: number }>();
  if (!row) return fail(404, "Entry not found");
  const doc = devlogDraftDoc(row);
  const entry = devlogFromRow(postDraft(row), [], new Map());
  const blocking: Problem[] = [];
  if (!String(doc.title ?? "").trim()) blocking.push({ path: "title", label: "Title", message: "Give the post a title" });
  if (!doc.slug) blocking.push({ path: "slug", label: "Web address", message: "Give the post a web address" });
  const missingAlt = [entry.hero, ...entry.images].some((im) => im?.mediaId && !String(im.alt ?? "").trim()) || blockMediaRefs(entry.blocks ?? null).some((m) => !m.alt.trim());
  if (missingAlt) blocking.push({ path: "media", label: "Photos", message: "Add alt text to every photo" });
  if (doc.slug) {
    const clash = await db().prepare("SELECT 1 FROM devlog WHERE slug = ? AND id != ?").bind(doc.slug, id).first();
    if (clash) blocking.push({ path: "slug", label: "Web address", message: "Another entry already uses this address" });
  }
  const origin = ctx.url.origin;
  const sites = parse<string[]>(String(doc.sites_json ?? "[\"main\"]"), ["main"]);
  const slug = String(doc.slug ?? "");
  const gameOnly = !sites.includes("main");
  const live = row.status === "published";
  const liveUrl = live && row.slug ? (parse<string[]>(row.sites_json, ["main"]).includes("main") ? `${origin}/devlog/${row.slug}` : catalogPostUrl(env.GAME_HOST || undefined, origin, row.slug)) : null;
  const destinations = [
    ...(sites.includes("main") ? [{ label: "Devlog post (main site)", url: `${origin}/devlog/${slug}`, host: hostOf(origin) }] : []),
    ...(sites.includes("games") ? [{ label: gameOnly ? "Game catalog post (canonical)" : "Game catalog feed", url: catalogPostUrl(env.GAME_HOST || undefined, origin, slug), host: hostOf(catalogPostUrl(env.GAME_HOST || undefined, origin, slug)) }] : []),
  ];
  const r: Review = {
    owner: "devlog", id, title: String(doc.title ?? "") || "Untitled post", revision: row.updated_at, blocking,
    live: { isLive: live, publishedAt: row.published_at ?? null, url: liveUrl },
    destinations, preview: slug ? `/preview/devlog/${slug}` : null,
    slugChange: live && row.slug && row.slug !== slug ? { from: row.slug, to: slug } : null,
    schedule: (await pendingFor("devlog")).get(id) ?? null, tz: DEFAULT_TZ,
    notes: [
      ...(gameOnly ? ["Game-only: kept out of the main Devlog list and RSS; /devlog/" + slug + " redirects to the catalog copy."] : []),
      ...(live && row.slug && row.slug !== slug ? [`The old address /devlog/${row.slug} will redirect to the new one.`] : []),
      "Also served to the public posts feed (josefyang-posts/1) for its sites.",
    ],
  };
  return json(r);
}

/** Duplicate a project as a new draft (never published, not featured). */
async function duplicateBuild(_ctx: Ctx, id: string) {
  const row = await getBuildRow(id);
  if (!row) return fail(404, "Build not found");
  const src = buildOut(row);
  const title = `Copy of ${src.meta.title.value}`.slice(0, 40);
  const base = `${src.slug}`.slice(0, 60).replace(/-$/, "") + "-copy";
  let slug = base;
  for (let n = 2; await db().prepare("SELECT 1 FROM builds WHERE slug = ?").bind(slug).first(); n++) slug = `${base}-${n}`;
  const doc = { slug, meta: { ...src.meta, title: { value: title }, featured: false }, sections: src.sections };
  const nid = uid();
  const t = now();
  const token = uid();
  const g = guardFor("build", nid, token);
  await db().batch([
    db().prepare("INSERT INTO builds (id, slug, kind, status, featured, template_id, template_ver, draft_json, updated_at, title, save_token) VALUES (?, ?, 'hardware', 'in_progress', 0, ?, ?, ?, ?, ?, ?)")
      .bind(nid, slug, row.template_id, row.template_ver, JSON.stringify(doc), t, title, token),
    ...draftUsage(db(), g, "build", nid, [...buildMedia(doc.meta), ...sectionMedia(doc.sections)]),
  ]);
  return json({ id: nid, slug }, 201);
}

/** Duplicate a post's current draft as a new draft post. */
async function duplicateDevlog(_ctx: Ctx, id: string) {
  const row = await db().prepare("SELECT * FROM devlog WHERE id = ? AND deleted_at IS NULL").bind(id).first<DevlogRow>();
  if (!row) return fail(404, "Entry not found");
  const doc = devlogDraftDoc(row);
  const nid = uid();
  const title = `Copy of ${String(doc.title ?? "")}`.slice(0, 90);
  let slug = (String(doc.slug ?? "entry").slice(0, 50).replace(/-$/, "") || "entry") + "-copy";
  if (await db().prepare("SELECT 1 FROM devlog WHERE slug = ?").bind(slug).first()) slug = slug.slice(0, 51) + "-" + nid.slice(0, 8);
  const t = now();
  const copy: Record<string, unknown> = { ...doc, slug, title, publish_at: null, entry_date: new Date(t).toISOString().slice(0, 10) };
  const cols = DEVLOG_COLUMNS.filter((c) => c in copy);
  const token = uid();
  await db().batch([
    db().prepare(`INSERT INTO devlog (id, ${cols.join(", ")}, status, created_at, updated_at, save_token) VALUES (?, ${cols.map(() => "?").join(", ")}, 'draft', ?, ?, ?)`)
      .bind(nid, ...cols.map((c) => copy[c] ?? null), t, t, token),
    ...devlogUsage(nid, devlogDocRefs(copy as DevlogDoc), token),
  ]);
  return json({ id: nid, slug }, 201);
}

const sectionImportShape = z.object({
  section: z.object({ moduleId: z.string().min(1).max(64), content: z.unknown() }),
  mode: z.enum(["insert", "replace"]),
  /** replace: the stable section id whose content is replaced (same module). */
  targetSectionId: z.string().max(80).optional(),
  /** insert: the new section goes after this id; "" = at the top; omitted or null = at the end. */
  afterSectionId: z.string().max(80).nullable().optional(),
  updatedAt: z.number(),
  lease: z.string().max(64).optional(),
});

/** Section archive commit (josefyang-section/1): changes only the inserted or replaced section of the draft. */
async function importSection(ctx: Ctx, id: string) {
  const b = await body(ctx, sectionImportShape);
  if (isResp(b)) return b;
  const row = await getBuildRow(id);
  if (!row) return fail(404, "Build not found");
  if (row.updated_at !== b.updatedAt) return fail(409, "This project changed after you checked the section. Nothing was imported; check it again.");
  const m = getModule(b.section.moduleId);
  if (!m) return fail(422, `There is no module called "${b.section.moduleId}".`);
  if (!m.pages.includes("build")) return fail(422, `"${m.name}" can't be used on project pages.`);
  const cur = buildOut(row);
  let sections = [...cur.sections];
  let sectionId: string;
  if (b.mode === "replace") {
    const i = sections.findIndex((s) => s.sectionId === b.targetSectionId);
    if (i < 0) return fail(409, "The section to replace is no longer in this project. Check the section again.");
    if (sections[i]!.moduleId !== m.id) return fail(422, `That section uses "${sections[i]!.moduleId}"; this archive holds "${m.id}". Insert it instead.`);
    sectionId = sections[i]!.sectionId;
    sections[i] = { ...sections[i]!, moduleVersion: m.version, content: withDefaults(m.defaults, b.section.content) };
  } else {
    const ids = new Set(sections.map((s) => s.sectionId));
    sectionId = m.id;
    for (let n = 2; ids.has(sectionId); n++) sectionId = `${m.id}-${n}`;
    const add: Section = { sectionId, moduleId: m.id, moduleVersion: m.version, content: withDefaults(m.defaults, b.section.content) };
    if (b.afterSectionId === "") sections = [add, ...sections];
    else if (b.afterSectionId) {
      const i = sections.findIndex((s) => s.sectionId === b.afterSectionId);
      if (i < 0) return fail(409, "The section to insert after is no longer in this project. Check the section again.");
      sections.splice(i + 1, 0, add);
    } else sections.push(add);
  }
  const doc = await checkBuildDoc({ slug: cur.slug, meta: cur.meta, sections }, id);
  if (isResp(doc)) return doc;
  const refs = sectionMedia(doc.sections.filter((s) => s.sectionId === sectionId));
  if (refs.length) {
    const ids = [...new Set(refs.map((r) => r.mediaId))];
    const found = await db().prepare("SELECT COUNT(*) AS n FROM media WHERE id IN (SELECT value FROM JSON_EACH(?))").bind(JSON.stringify(ids)).first<{ n: number }>();
    if ((found?.n ?? 0) !== ids.length) return fail(422, "A file this section uses was not uploaded. Nothing was imported; try again.");
  }
  const lease = leaseToken(b.lease);
  const t = await writeBuildDraft(id, row.updated_at, doc, (g, at) => [
    snapshotStmt(db(), g, "build", id, { slug: cur.slug, meta: cur.meta, sections: cur.sections }, `before section ${b.mode}`, at),
    ...(lease ? [commitLeaseStmt(db(), g, lease)] : []),
  ]);
  if (t === null) return fail(409, "This project changed after you checked the section. Nothing was imported; check it again.");
  return json({ updatedAt: t, sectionId, mode: b.mode, problems: [...buildProblems(doc.meta), ...sectionProblems(doc.sections)] });
}

async function replaceMedia(ctx: Ctx, id: string) {
  const b = await body(ctx, z.object({
    withId: z.string().max(64),
    uses: z.array(z.object({ owner_type: z.string().max(20), owner_id: z.string().max(64), field_path: z.string().max(200), updatedAt: z.number().optional() })).max(200).optional(),
    usages: z.array(z.object({ owner_type: z.string().max(20), owner_id: z.string().max(64), field_path: z.string().max(200) })).max(200).optional(),
  }));
  if (isResp(b)) return b;
  const uses = b.uses ?? b.usages ?? [];
  if (!uses.length) return fail(400, "Choose at least one use to replace.");
  const r = await replaceUses(db(), id, b.withId, uses);
  if (r.error) return fail(422, r.error);
  const ok = r.results.filter((x) => x.status === "ok").reduce((n, x) => n + (x.replaced ?? 0), 0);
  return json({ replaced: ok, results: r.results, note: ok ? "Drafts updated. Live pages change only when you publish them." : "Nothing was replaced." });
}

const BOOT_PARTS: Record<string, () => Promise<unknown>> = {
  pages: () => Promise.all(PAGE_IDS.map(getPage)),
  builds: () => listBuilds(),
  settings: () => getSettings(),
  devlog: () => listDevlog(),
  taxonomy: () => listTaxonomy(),
  milestones: async () => (await db().prepare("SELECT * FROM milestones ORDER BY date ASC").all()).results,
  templates: async () => (await db().prepare("SELECT id, version, name, sections_json, created_at, (SELECT COUNT(*) FROM builds b WHERE b.template_id = t.id AND b.template_ver = t.version AND b.deleted_at IS NULL) AS used FROM templates t ORDER BY id, version").all()).results,
  media: () => listMedia(),
  modules: async () => Object.keys(modules),
  trash: () => trashList(),
};

/** Bootstrap: no `parts` = the legacy full payload; `?parts=a,b` = only those (each workspace asks for what it shows). */
async function bootstrap(ctx: Ctx) {
  await releaseNow(ctx);
  const asked = ctx.url.searchParams.get("parts");
  const names = asked ? [...new Set(asked.split(","))].filter((p) => Object.hasOwn(BOOT_PARTS, p)) : Object.keys(BOOT_PARTS);
  const values = await Promise.all(names.map((n) => BOOT_PARTS[n]!()));
  return json(Object.fromEntries(names.map((n, i) => [n, values[i]])));
}

/** Build list summaries: the list columns only (no sections). */
async function buildSummaries() {
  const all = await listBuilds();
  return all.map(({ sections: _s, ...rest }) => rest);
}

/** Analytics destinations (Phase 3): honest report links per host. Native metrics need server-only read credentials. */
function analyticsInfo(ctx: Ctx) {
  const main = ctx.url.host;
  const game = env.GAME_HOST || null;
  return {
    available: false,
    native: { configured: false, reason: "No server-side read token is configured. The Web Analytics beacon token cannot read metrics." },
    beacon: !!env.CF_ANALYTICS_TOKEN,
    hosts: [main, ...(game ? [game] : [])],
    reports: [
      { id: "cf-web", kind: "traffic", title: "Cloudflare Web Analytics", what: "Page views, visits, top paths, referrers and countries from the privacy-first beacon (no cookies). Data appears within minutes; it counts real browsers that run JavaScript.", url: "https://dash.cloudflare.com/?to=/:account/web-analytics", hosts: [main, ...(game ? [game] : [])], needs: env.CF_ANALYTICS_TOKEN ? null : "Set CF_ANALYTICS_TOKEN (the site's beacon token) to start collecting." },
      { id: "gsc-main", kind: "search", title: `Search Console: ${main}`, what: "Search clicks, impressions, average position and queries from Google Search. Data lags about 2 to 3 days.", url: `https://search.google.com/search-console/performance/search-analytics?resource_id=${encodeURIComponent("sc-domain:" + main.replace(/^www\./, ""))}`, hosts: [main], needs: "The domain must be verified in Search Console by its owner." },
      ...(game ? [{ id: "gsc-game", kind: "search", title: `Search Console: ${game}`, what: "Search performance of the player catalog host (covered by the domain property when it is verified as a Domain property).", url: `https://search.google.com/search-console/performance/search-analytics?resource_id=${encodeURIComponent("sc-domain:" + main.replace(/^www\./, ""))}&page=${encodeURIComponent("*" + game + "*")}`, hosts: [game], needs: "Covered once the domain property is verified." }] : []),
    ],
    message: "Page views live in Cloudflare Web Analytics. Search clicks live in Search Console.",
    dashboard: "https://dash.cloudflare.com/?to=/:account/web-analytics",
  };
}

/* ---------- router ---------- */

type Handler = (ctx: Ctx, m: RegExpMatchArray) => Promise<Response> | Response;
const routes: [string, RegExp, Handler][] = [
  // Notebook (admin "Projects")
  ["GET", /^notebook$/, async (c) => json({ notes: await listNotes(db(), c.url.searchParams.get("trash") === "1") })],
  ["POST", /^notebook$/, async (c) => {
    const b = await optBody(c, z.object({ title: z.string().max(140).default(""), body: z.string().max(200_000).default("") }));
    return isResp(b) ? b : json({ note: await createNote(db(), b.title, b.body) }, 201);
  }],
  ["GET", /^notebook\/([\w-]+)$/, async (_c, m) => { const n = await readNote(db(), m[1]!); return n ? json({ note: n }) : fail(404, "Not found"); }],
  ["PATCH", /^notebook\/([\w-]+)$/, async (c, m) => {
    const b = await body(c, notePatch);
    if (isResp(b)) return b;
    const r = await patchNote(db(), m[1]!, b);
    if (!r) return fail(404, "Not found");
    return "conflict" in r ? json({ error: "This project changed in another tab.", note: r.conflict }, 409) : json(r);
  }],
  ["DELETE", /^notebook\/([\w-]+)$/, async (c, m) => { await trashNote(db(), m[1]!, c.url.searchParams.get("restore") !== "1"); return json({ ok: true }); }],
  ["GET", /^notebook\/([\w-]+)\/history$/, async (_c, m) => json({ revisions: await noteHistory(db(), m[1]!) })],
  ["GET", /^notebook\/([\w-]+)\/history\/(\d+)$/, async (_c, m) => { const r = await readRevision(db(), m[1]!, Number(m[2])); return r ? json({ revision: r }) : fail(404, "Not found"); }],
  ["POST", /^notebook\/([\w-]+)\/history\/(\d+)\/restore$/, async (_c, m) => { const n = await restoreRevision(db(), m[1]!, Number(m[2])); return n ? json({ note: n }) : fail(404, "Not found"); }],
  ["GET", /^bootstrap$/, (c) => bootstrap(c)],
  ["GET", /^seo$/, async (c) => json(await seoReport(db(), { origin: c.url.origin, gameHost: env.GAME_HOST || undefined }))],
  ["GET", /^dashboard$/, async (c) => { await releaseNow(c); return json(await dashboardSummary(db())); }],
  ["GET", /^builds\/([\w-]+)\/review$/, (c, m) => reviewBuild(c, m[1]!)],
  ["GET", /^pages\/([a-z-]+)\/review$/, (c, m) => PAGE_IDS.includes(m[1]!) ? reviewPage(c, m[1]!) : fail(404, "Unknown page")],
  ["GET", /^devlog\/([\w-]+)\/review$/, (c, m) => reviewDevlog(c, m[1]!)],
  ["POST", /^builds\/([\w-]+)\/duplicate$/, (c, m) => duplicateBuild(c, m[1]!)],
  ["POST", /^devlog\/([\w-]+)\/duplicate$/, (c, m) => duplicateDevlog(c, m[1]!)],
  ["POST", /^builds\/([\w-]+)\/sections\/import$/, (c, m) => importSection(c, m[1]!)],
  ["GET", /^media\/leases\/([\w-]+)$/, async (_c, m) => json(await leaseState(db(), m[1]!))],
  ["DELETE", /^media\/leases\/([\w-]+)$/, async (_c, m) => { const n = await releaseLeases(env, { token: m[1]! }); return json({ deleted: n, ...(await leaseState(db(), m[1]!)) }); }],
  ["GET", /^media\/([\w-]+)\/uses$/, async (_c, m) => { const r = await mediaUses(db(), m[1]!); return r ? json(r) : fail(404, "Not found"); }],
  ["GET", /^devlog\/([\w-]+)$/, async (_c, m) => { const e = (await listDevlog()).find((x) => x.id === m[1]); return e ? json(e) : fail(404, "Entry not found"); }],
  ["GET", /^trash$/, async () => json(await trashList())],
  ["POST", /^schedules\/release$/, async (c) => json(await releaseNow(c))],
  ["GET", /^schedules$/, async (c) => json(await listSchedules(db(), c.url.searchParams.get("owner_type") ?? "", c.url.searchParams.get("owner_id") ?? ""))],
  ["PATCH", /^schedules\/([\w-]+)$/, async (c, m) => {
    const b = await body(c, z.object({ runAt: z.string().max(40).refine((v) => !Number.isNaN(Date.parse(v)), "Bad date"), tz: z.string().max(64).default(DEFAULT_TZ) }));
    if (isResp(b)) return b;
    const runAt = Date.parse(b.runAt);
    if (runAt < now() + 60_000) return fail(422, "Pick a time at least a minute from now, or publish now.");
    const r = await reschedule(db(), m[1]!, runAt, b.tz, now());
    return r ? json({ schedule: scheduleOut(r) }) : fail(409, "This schedule was already released or canceled.");
  }],
  ["DELETE", /^schedules\/([\w-]+)$/, async (_c, m) => (await cancelSchedule(db(), m[1]!, now())) ? json({ ok: true }) : fail(409, "This schedule was already released or canceled.")],
  ["GET", /^pages\/([a-z-]+)$/, (_c, m) => PAGE_IDS.includes(m[1]!) ? getPage(m[1]!).then(json) : fail(404, "Unknown page")],
  ["PATCH", /^pages\/([a-z-]+)$/, (c, m) => PAGE_IDS.includes(m[1]!) ? savePage(c, m[1]!) : fail(404, "Unknown page")],
  ["POST", /^pages\/([a-z-]+)\/upgrade-layout$/, (c, m) => PAGE_IDS.includes(m[1]!) ? upgradePageLayout(c, m[1]!) : fail(404, "Unknown page")],
  ["POST", /^pages\/([a-z-]+)\/publish$/, (c, m) => PAGE_IDS.includes(m[1]!) ? publishPage(c, m[1]!) : fail(404, "Unknown page")],
  ["GET", /^builds$/, async (c) => json(c.url.searchParams.get("view") === "summary" ? await buildSummaries() : await listBuilds())],
  ["POST", /^builds$/, (c) => createBuild(c)],
  ["POST", /^builds\/import$/, (c) => importBuild(c)],
  ["GET", /^builds\/([\w-]+)$/, async (_c, m) => { const r = await getBuildRow(m[1]!); return r ? json({ ...buildOut(r), schedule: (await pendingFor("build")).get(r.id) ?? null }) : fail(404, "Build not found"); }],
  ["PATCH", /^builds\/([\w-]+)$/, (c, m) => saveBuild(c, m[1]!)],
  ["DELETE", /^builds\/([\w-]+)$/, (c, m) => deleteBuild(c, m[1]!)],
  ["POST", /^builds\/([\w-]+)\/publish$/, (c, m) => publishBuild(c, m[1]!)],
  ["POST", /^builds\/([\w-]+)\/unpublish$/, (c, m) => unpublishBuild(c, m[1]!)],
  ["POST", /^builds\/([\w-]+)\/upgrade$/, (c, m) => upgradeBuild(c, m[1]!)],
  ["POST", /^builds\/([\w-]+)\/restore$/, (_c, m) => restoreTrashed(db(), "build", m[1]!)],
  ["POST", /^builds\/([\w-]+)\/schedule$/, async (c, m) => { const b = await body(c, scheduleBody); return isResp(b) ? b : scheduleBuild(c, m[1]!, b); }],
  ["GET", /^templates$/, async () => json((await db().prepare("SELECT * FROM templates ORDER BY id, version").all()).results)],
  ["POST", /^templates$/, (c) => importTemplate(c)],
  ["GET", /^settings$/, async () => json(await getSettings())],
  ["PATCH", /^settings\/(\w+)$/, (c, m) => saveSetting(c, m[1]!)],
  ["POST", /^settings\/publish$/, (c) => publishSettings(c)],
  ["POST", /^cv$/, (c) => uploadCv(c)],
  ["GET", /^taxonomy$/, async () => json(await listTaxonomy())],
  ["POST", /^taxonomy$/, (c) => saveTaxonomy(c)],
  ["PATCH", /^taxonomy\/([\w-]+)$/, (c, m) => saveTaxonomy(c, m[1]!)],
  ["DELETE", /^taxonomy\/([\w-]+)$/, (c, m) => deleteTaxonomy(c, m[1]!)],
  ["GET", /^devlog$/, async (c) => {
    const all = await listDevlog();
    if (c.url.searchParams.get("view") !== "summary") return json(all);
    const limit = Math.min(500, Math.max(1, Number(c.url.searchParams.get("limit")) || 500));
    // List rows only: no body, blocks or gallery (the editor loads one post with GET devlog/<id>).
    return json(all.slice(0, limit).map(({ body: _b, blocks: _k, images: _i, ...rest }) => rest));
  }],
  ["POST", /^devlog$/, (c) => createDevlog(c)],
  ["PATCH", /^devlog\/([\w-]+)$/, (c, m) => saveDevlog(c, m[1]!)],
  ["DELETE", /^devlog\/([\w-]+)$/, (c, m) => trashDevlog(c, m[1]!)],
  ["POST", /^devlog\/([\w-]+)\/restore$/, (c, m) => restoreDevlog(c, m[1]!)],
  ["POST", /^devlog\/([\w-]+)\/schedule$/, (c, m) => scheduleDevlog(c, m[1]!)],
  ["GET", /^milestones$/, async () => json((await db().prepare("SELECT * FROM milestones ORDER BY date ASC").all()).results)],
  ["POST", /^milestones$/, async (c) => {
    const b = await body(c, milestoneShape);
    if (isResp(b)) return b;
    const id = uid();
    await db().prepare("INSERT INTO milestones (id, date, label, title, body, status) VALUES (?, ?, ?, ?, ?, ?)").bind(id, b.date, b.label, b.title, b.body, b.status).run();
    purge(c);
    return json({ id }, 201);
  }],
  ["PATCH", /^milestones\/([\w-]+)$/, async (c, m) => {
    const b = await body(c, milestoneShape);
    if (isResp(b)) return b;
    await db().prepare("UPDATE milestones SET date = ?, label = ?, title = ?, body = ?, status = ? WHERE id = ?").bind(b.date, b.label, b.title, b.body, b.status, m[1]!).run();
    purge(c);
    return json({ ok: true });
  }],
  ["DELETE", /^milestones\/([\w-]+)$/, async (c, m) => { await db().prepare("DELETE FROM milestones WHERE id = ?").bind(m[1]!).run(); purge(c); return json({ ok: true }); }],
  ["GET", /^media$/, async (c) => json(c.url.searchParams.has("page") ? await mediaPage(db(), parseMediaQuery(c.url.searchParams)) : await listMedia())],
  ["POST", /^media$/, (c) => uploadMedia(c)],
  ["GET", /^media\/([\w-]+)\/usage$/, async (_c, m) => json(await usage(m[1]!))],
  ["POST", /^media\/([\w-]+)\/replace$/, (c, m) => replaceMedia(c, m[1]!)],
  ["DELETE", /^media\/([\w-]+)$/, (_c, m) => deleteMedia(m[1]!)],
  ["GET", /^versions$/, async (c) => {
    const type = c.url.searchParams.get("owner_type") ?? "";
    const id = c.url.searchParams.get("owner_id") ?? "";
    const r = await db().prepare("SELECT id, reason, created_at FROM versions WHERE owner_type = ? AND owner_id = ? ORDER BY created_at DESC LIMIT 50").bind(type, id).all();
    return json(r.results);
  }],
  ["POST", /^versions\/(\d+)\/restore$/, (c, m) => restoreVersion(c, Number(m[1]))],
  ["GET", /^health$/, async () => {
    const r = await db().prepare("SELECT * FROM health ORDER BY at DESC LIMIT 100").all();
    const tables = await db().prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table'").first<{ n: number }>();
    return json({ errors: r.results, checks: { d1Tables: tables?.n ?? 0, r2: !!env.MEDIA, accessConfigured: !!(env.CF_ACCESS_AUD && env.CF_ACCESS_TEAM_DOMAIN), analytics: !!env.CF_ANALYTICS_TOKEN, cache: env.CACHE_PAGES === "1" } });
  }],
  ["DELETE", /^health$/, async () => { await db().prepare("DELETE FROM health").run(); return json({ ok: true }); }],
  ["GET", /^analytics$/, (c) => json(analyticsInfo(c))],
];

const handle: APIRoute = async (ctx) => {
  const path = (ctx.params.path ?? "").replace(/\/$/, "");
  for (const [method, re, h] of routes) {
    if (method !== ctx.request.method) continue;
    const m = path.match(re);
    if (m) {
      try { return await h(ctx, m); } catch (err) {
        console.error("[api]", ctx.request.method, path, err);
        return fail(500, "Something went wrong on the server. Nothing was saved.");
      }
    }
  }
  return fail(404, "No such route");
};

export const GET = handle;
export const POST = handle;
export const PATCH = handle;
export const DELETE = handle;
