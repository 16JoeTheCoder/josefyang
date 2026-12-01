/**
 * Worker entry: Astro handles requests. Crons: weekly D1 backup (+ orphan upload cleanup), hourly scheduled release.
 * The release itself never depends on CACHE_PAGES; purging the edge cache afterwards is only a speed-up (60 s TTL).
 */
import { handle } from "@astrojs/cloudflare/handler";
import { backupToR2, cleanupOrphans } from "./core/backup";
import { releaseLeases } from "./core/media-lib";
import { purgeAffected } from "./core/purge";
import { releaseDue } from "./core/schedule";

const BACKUP_CRON = "0 19 * * 6";

/** Releases due schedules (bounded, idempotent), then purges what they and legacy publish_at posts touched. */
async function releaseScheduled(env: Env): Promise<string[]> {
  const now = Date.now();
  const report = await releaseDue(env.DB, now);
  const main: string[] = [];
  const games: string[] = [];
  for (const r of report.released) {
    for (const s of [r.slug, r.oldSlug]) if (s) (r.owner === "build" ? main.push(`/builds/${s}`) : r.owner === "devlog" ? main.push(`/devlog/${s}`) : games.push(s));
  }
  // Legacy rows: posts published with a future publish_at become visible at read time; drop their cached pages.
  const rows = await env.DB.prepare("SELECT slug, publish_at FROM devlog WHERE status = 'published' AND publish_at IS NOT NULL AND publish_at <= ? AND publish_at > ?")
    .bind(new Date(now).toISOString(), new Date(now - 70 * 60_000).toISOString()).all<{ slug: string | null; publish_at: string }>();
  for (const r of rows.results ?? []) if (r.slug) main.push(`/devlog/${r.slug}`);
  if (env.CACHE_PAGES === "1" && (main.length || games.length || report.released.length)) {
    const origin = (env.SITE_URL || "https://josefyang.com").replace(/\/$/, "");
    await purgeAffected(origin, env.GAME_HOST, main, games);
  }
  if (report.claimed) console.log(`[schedule] claimed ${report.claimed}, released ${report.released.length}, superseded ${report.superseded.length}, failed ${report.failed.length}, retry ${report.retry.length}`);
  return main;
}

export default {
  fetch: handle,
  async scheduled(event, env, ctx) {
    if (event.cron === BACKUP_CRON) {
      ctx.waitUntil(backupToR2(env).then((k) => console.log(`[backup] wrote ${k}`)).then(() => cleanupOrphans(env)).then((n) => console.log(`[cleanup] removed ${n} orphan objects`)));
    } else {
      ctx.waitUntil(releaseScheduled(env));
      // Expired import leases: private, unreferenced uploads of imports that never committed (bounded per tick).
      ctx.waitUntil(releaseLeases(env, { before: Date.now() }).then((n) => { if (n) console.log(`[leases] removed ${n} uncommitted import uploads`); }).catch((e) => console.error("[leases]", e)));
    }
  },
} satisfies ExportedHandler<Env>;
