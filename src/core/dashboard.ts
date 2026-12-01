/**
 * Studio Dashboard summary (Phase 3). One bounded read for the Dashboard modules: counts per workspace, work in
 * progress, upcoming schedules and recent edits. Never reads whole drafts or bodies: "edited since publish" is
 * `updated_at > published_at` (saves bump updated_at, publishing does not), titles come from a JSON extract on at
 * most LIMIT rows per list.
 */
export const DASHBOARD_LIMIT = 8;

export type DashKind = "build" | "devlog" | "game" | "page";
export interface DashItem { kind: DashKind; id: string; title: string; state: string; updatedAt: number; href: string }
export interface DashSchedule { id: string; kind: Exclude<DashKind, "page">; ownerId: string; title: string; runAt: number; tz: string; href: string }
export interface DashCounts {
  projects: { total: number; draft: number; changes: number; live: number; scheduled: number; trash: number };
  posts: { total: number; draft: number; changes: number; published: number; scheduled: number; trash: number };
  games: { total: number; draft: number; changes: number; live: number; scheduled: number; trash: number };
  pages: { changes: number };
  media: { total: number; private: number };
}
export interface DashboardSummary { at: number; counts: DashCounts; wip: DashItem[]; upcoming: DashSchedule[]; recent: DashItem[] }

const HREF: Record<DashKind, (id: string) => string> = {
  build: (id) => `#build/${id}`, devlog: (id) => `#entry/${id}`, game: (id) => `#game/${id}`, page: (id) => `#page/${id}`,
};

const BUILD_STATE = "CASE WHEN published_json IS NULL THEN 'draft' WHEN updated_at > COALESCE(published_at, 0) THEN 'changes' ELSE 'live' END";
const GAME_STATE = BUILD_STATE;
const POST_STATE = "CASE WHEN status = 'published' AND draft_json IS NOT NULL THEN 'changes' WHEN status = 'published' AND (publish_at IS NULL OR publish_at <= ?) THEN 'published' WHEN status = 'published' THEN 'scheduled' ELSE 'draft' END";

interface Row { kind: DashKind; id: string; title: string | null; state: string; updated_at: number }

export async function dashboardSummary(db: D1Database, at = Date.now()): Promise<DashboardSummary> {
  const iso = new Date(at).toISOString();
  const L = DASHBOARD_LIMIT;
  const recentSql = `SELECT * FROM (
      SELECT 'build' AS kind, id, COALESCE(JSON_EXTRACT(draft_json, '$.meta.title.value'), title) AS title, ${BUILD_STATE} AS state, updated_at FROM builds WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT ${L})
    UNION ALL SELECT * FROM (
      SELECT 'devlog', id, COALESCE(JSON_EXTRACT(draft_json, '$.title'), title), ${POST_STATE}, updated_at FROM devlog WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT ${L})
    UNION ALL SELECT * FROM (
      SELECT 'game', id, COALESCE(JSON_EXTRACT(draft_json, '$.game.name.value'), slug), ${GAME_STATE}, updated_at FROM games WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT ${L})
    UNION ALL SELECT * FROM (
      SELECT 'page', id, id, CASE WHEN published_json IS NULL THEN 'draft' WHEN updated_at > COALESCE(published_at, 0) THEN 'changes' ELSE 'live' END, updated_at FROM pages ORDER BY updated_at DESC LIMIT ${L})
    ORDER BY updated_at DESC LIMIT ${L}`;
  const wipSql = `SELECT * FROM (
      SELECT 'build' AS kind, id, COALESCE(JSON_EXTRACT(draft_json, '$.meta.title.value'), title) AS title, ${BUILD_STATE} AS state, updated_at FROM builds
        WHERE deleted_at IS NULL AND (published_json IS NULL OR updated_at > COALESCE(published_at, 0)) ORDER BY updated_at DESC LIMIT ${L})
    UNION ALL SELECT * FROM (
      SELECT 'devlog', id, COALESCE(JSON_EXTRACT(draft_json, '$.title'), title), ${POST_STATE}, updated_at FROM devlog
        WHERE deleted_at IS NULL AND (status = 'draft' OR draft_json IS NOT NULL) ORDER BY updated_at DESC LIMIT ${L})
    UNION ALL SELECT * FROM (
      SELECT 'game', id, COALESCE(JSON_EXTRACT(draft_json, '$.game.name.value'), slug), ${GAME_STATE}, updated_at FROM games
        WHERE deleted_at IS NULL AND (published_json IS NULL OR updated_at > COALESCE(published_at, 0)) ORDER BY updated_at DESC LIMIT ${L})
    UNION ALL SELECT * FROM (
      SELECT 'page', id, id, 'changes', updated_at FROM pages WHERE published_json IS NULL OR updated_at > COALESCE(published_at, 0) ORDER BY updated_at DESC LIMIT ${L})
    ORDER BY updated_at DESC LIMIT ${L}`;
  const countSql = `SELECT
      (SELECT COUNT(*) FROM builds WHERE deleted_at IS NULL) AS b_total,
      (SELECT COUNT(*) FROM builds WHERE deleted_at IS NULL AND published_json IS NULL) AS b_draft,
      (SELECT COUNT(*) FROM builds WHERE deleted_at IS NULL AND published_json IS NOT NULL AND updated_at > COALESCE(published_at, 0)) AS b_changes,
      (SELECT COUNT(*) FROM builds WHERE deleted_at IS NULL AND published_json IS NOT NULL) AS b_live,
      (SELECT COUNT(*) FROM builds WHERE deleted_at IS NOT NULL) AS b_trash,
      (SELECT COUNT(*) FROM devlog WHERE deleted_at IS NULL) AS d_total,
      (SELECT COUNT(*) FROM devlog WHERE deleted_at IS NULL AND status = 'draft') AS d_draft,
      (SELECT COUNT(*) FROM devlog WHERE deleted_at IS NULL AND status = 'published' AND draft_json IS NOT NULL) AS d_changes,
      (SELECT COUNT(*) FROM devlog WHERE deleted_at IS NULL AND status = 'published' AND (publish_at IS NULL OR publish_at <= ?1)) AS d_published,
      (SELECT COUNT(*) FROM devlog WHERE deleted_at IS NULL AND status = 'published' AND publish_at > ?1) AS d_future,
      (SELECT COUNT(*) FROM devlog WHERE deleted_at IS NOT NULL) AS d_trash,
      (SELECT COUNT(*) FROM games WHERE deleted_at IS NULL) AS g_total,
      (SELECT COUNT(*) FROM games WHERE deleted_at IS NULL AND published_json IS NULL) AS g_draft,
      (SELECT COUNT(*) FROM games WHERE deleted_at IS NULL AND published_json IS NOT NULL AND updated_at > COALESCE(published_at, 0)) AS g_changes,
      (SELECT COUNT(*) FROM games WHERE deleted_at IS NULL AND published_json IS NOT NULL) AS g_live,
      (SELECT COUNT(*) FROM games WHERE deleted_at IS NOT NULL) AS g_trash,
      (SELECT COUNT(*) FROM pages WHERE published_json IS NULL OR updated_at > COALESCE(published_at, 0)) AS p_changes,
      (SELECT COUNT(*) FROM media) AS m_total,
      (SELECT COUNT(*) FROM media WHERE public_at IS NULL) AS m_private,
      (SELECT COUNT(*) FROM schedules WHERE state = 'pending' AND owner_type = 'build') AS s_build,
      (SELECT COUNT(*) FROM schedules WHERE state = 'pending' AND owner_type = 'devlog') AS s_devlog,
      (SELECT COUNT(*) FROM schedules WHERE state = 'pending' AND owner_type = 'game') AS s_game`;
  const upcomingSql = `SELECT s.id, s.owner_type AS kind, s.owner_id, s.run_at, s.tz,
      CASE s.owner_type
        WHEN 'build' THEN (SELECT COALESCE(JSON_EXTRACT(b.draft_json, '$.meta.title.value'), b.title) FROM builds b WHERE b.id = s.owner_id)
        WHEN 'devlog' THEN (SELECT COALESCE(JSON_EXTRACT(d.draft_json, '$.title'), d.title) FROM devlog d WHERE d.id = s.owner_id)
        ELSE (SELECT COALESCE(JSON_EXTRACT(g.draft_json, '$.game.name.value'), g.slug) FROM games g WHERE g.id = s.owner_id) END AS title
    FROM schedules s WHERE s.state = 'pending' ORDER BY s.run_at ASC LIMIT ${L}`;
  // Legacy posts that went live with a future publish_at (before Phase 2 schedules) also count as upcoming.
  const legacySql = `SELECT id, title, publish_at FROM devlog WHERE deleted_at IS NULL AND status = 'published' AND publish_at > ? ORDER BY publish_at ASC LIMIT ${L}`;

  const [recent, wip, counts, upcoming, legacy] = await db.batch([
    db.prepare(recentSql).bind(iso),
    db.prepare(wipSql).bind(iso),
    db.prepare(countSql).bind(iso),
    db.prepare(upcomingSql),
    db.prepare(legacySql).bind(iso),
  ]);
  const item = (r: Row): DashItem => ({ kind: r.kind, id: r.id, title: r.title || "Untitled", state: r.state, updatedAt: r.updated_at, href: HREF[r.kind](r.id) });
  const c = (counts!.results[0] ?? {}) as Record<string, number>;
  const up: DashSchedule[] = (upcoming!.results as unknown as { id: string; kind: "build" | "devlog" | "game"; owner_id: string; run_at: number; tz: string; title: string | null }[])
    .map((r) => ({ id: r.id, kind: r.kind, ownerId: r.owner_id, title: r.title || "Untitled", runAt: r.run_at, tz: r.tz, href: HREF[r.kind](r.owner_id) }));
  for (const r of legacy!.results as unknown as { id: string; title: string; publish_at: string }[]) {
    up.push({ id: `legacy-${r.id}`, kind: "devlog", ownerId: r.id, title: r.title || "Untitled", runAt: Date.parse(r.publish_at), tz: "Asia/Jakarta", href: HREF.devlog(r.id) });
  }
  up.sort((a, b) => a.runAt - b.runAt);
  return {
    at,
    counts: {
      projects: { total: c.b_total ?? 0, draft: c.b_draft ?? 0, changes: c.b_changes ?? 0, live: c.b_live ?? 0, scheduled: c.s_build ?? 0, trash: c.b_trash ?? 0 },
      posts: { total: c.d_total ?? 0, draft: c.d_draft ?? 0, changes: c.d_changes ?? 0, published: c.d_published ?? 0, scheduled: (c.s_devlog ?? 0) + (c.d_future ?? 0), trash: c.d_trash ?? 0 },
      games: { total: c.g_total ?? 0, draft: c.g_draft ?? 0, changes: c.g_changes ?? 0, live: c.g_live ?? 0, scheduled: c.s_game ?? 0, trash: c.g_trash ?? 0 },
      pages: { changes: c.p_changes ?? 0 },
      media: { total: c.m_total ?? 0, private: c.m_private ?? 0 },
    },
    wip: (wip!.results as unknown as Row[]).map(item),
    upcoming: up.slice(0, L),
    recent: (recent!.results as unknown as Row[]).map(item),
  };
}
