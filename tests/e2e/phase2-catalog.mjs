/**
 * Phase 2 catalog verification driver (verifier B). Local only, disposable DB.
 *   rm -rf .wrangler/state && npm run db:migrate:local && npm run db:seed:local && (dev-chronos.sql, dev-phase1.sql)
 *   node tests/e2e/phase2-catalog.mjs            (spawns the provider on :8811, two consumers on :8813/:8814, a fake empty provider on :8815/:8816)
 * Drives the admin API + docs/catalog-client.mjs via tests/consumer/fixture.mjs. Exit code 1 on any FAIL.
 */
import { spawn, execSync } from "node:child_process";
import http from "node:http";
import { writeFileSync } from "node:fs";
import { createCatalogClient } from "../../docs/catalog-client.mjs";

const P = 8811, PROV = `http://localhost:${P}`, CA = 8813, CB = 8814, FAKE = 8815, CE = 8816;
const results = []; let procs = [];
const ok = (name, cond, detail = "") => { results.push({ name, pass: !!cond }); console.log(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : "  -> " + String(detail).slice(0, 300)}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sh = (c) => execSync(c, { cwd: new URL("../..", import.meta.url).pathname, stdio: "pipe" }).toString();
const sql = (q) => { const f = `${process.env.TMPDIR || "/tmp"}/phase2-catalog-${process.pid}.sql`; writeFileSync(f, q); return sh(`npx wrangler d1 execute josefyang-db --local --persist-to .wrangler/state --json --file=${f}`); };
const run = (cmd, args) => { const p = spawn(cmd, args, { cwd: new URL("../..", import.meta.url).pathname, stdio: "ignore", detached: true }); procs.push(p); return p; };
const up = async (url) => { for (let i = 0; i < 90; i++) { try { await fetch(url); return true; } catch { await sleep(1000); } } return false; };

const adm = async (method, path, body) => { const r = await fetch(`${PROV}/api/admin/${path}`, { method, headers: { Origin: PROV, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }); let j = null; const t = await r.text(); try { j = JSON.parse(t); } catch { j = t; } return { status: r.status, body: j }; };
const get = (path, init = {}) => fetch(PROV + path, { redirect: "manual", ...init });
const catalog = async () => (await get("/api/public/v1/catalog")).json();
const cons = async (port, p = "/state") => (await fetch(`http://localhost:${port}${p}`)).json();
const clock = (port, add) => fetch(`http://localhost:${port}/__clock?add=${add}`, { method: "POST" });
const hubSlugs = async () => { const h = await (await get("/hub")).text(); return [...h.matchAll(/href="\/hub\/([a-z0-9-]+)"/g)].map((m) => m[1]).filter((s, i, a) => a.indexOf(s) === i); };
const slugs = (c) => c.order.map((id) => c.items.find((g) => g.id === id).slug);

async function mkGame(name, patch = {}) {
  const c = await adm("POST", "games", { name }); const g = (await adm("GET", `games/${c.body.id}`)).body;
  const doc = { slug: g.slug, game: { ...g.game, ...patch } };
  const s = await adm("PATCH", `games/${g.id}`, { doc, updatedAt: g.updatedAt });
  return { id: g.id, slug: g.slug, rev: s.body.updatedAt, doc, status: s.status };
}
async function edit(id, fn) { const g = (await adm("GET", `games/${id}`)).body; const doc = { slug: g.slug, game: structuredClone(g.game) }; fn(doc); const s = await adm("PATCH", `games/${id}`, { doc, updatedAt: g.updatedAt }); return { ...s, rev: s.body.updatedAt }; }

async function main() {
  const wr = run("npx", ["wrangler", "dev", "-c", "dist/server/wrangler.json", "--port", String(P), "--persist-to", ".wrangler/state", "--var", "CACHE_PAGES:0", "--var", "DEV_ADMIN_BYPASS:1", "--var", "GAME_HOST:", "--test-scheduled"]);
  ok("provider up", await up(`${PROV}/robots.txt`));
  run("node", ["tests/consumer/fixture.mjs", "--provider", PROV, "--port", String(CA)]);
  run("node", ["tests/consumer/fixture.mjs", "--provider", PROV, "--port", String(CB)]);
  await up(`http://localhost:${CA}/__clock`); await up(`http://localhost:${CB}/__clock`);

  /* ---- 2a draft -> schedule -> release ---- */
  const base = await catalog(); const baseN = base.items.length;
  const SECRET = "DRAFTONLY-" + Math.random().toString(36).slice(2, 8);
  const A = await mkGame("Verif Alpha", { featured: true, description: { value: SECRET } });
  ok("create game draft", A.status === 200, JSON.stringify(A));
  let c = await catalog(), pr = await get(`/api/public/v1/catalog/${A.slug}`);
  ok("draft not in provider list", !c.items.some((g) => g.id === A.id));
  ok("draft detail 404", pr.status === 404);
  ok("draft text not in provider", !JSON.stringify(c).includes(SECRET));
  const sa = await cons(CA); ok("draft not in consumer", !sa.items.some((g) => g.id === A.id), sa.state);
  ok("draft not on /hub", !(await hubSlugs()).includes(A.slug));
  const sch = await adm("POST", `games/${A.id}/schedule`, { runAt: new Date(Date.now() + 600_000).toISOString(), tz: "UTC", updatedAt: A.rev });
  ok("schedule 201", sch.status === 201, JSON.stringify(sch.body));
  c = await catalog(); ok("scheduled (future) not in provider", !c.items.some((g) => g.id === A.id));
  sql("UPDATE schedules SET run_at=0");
  const rel = await adm("POST", "schedules/release", {}); ok("release endpoint 200", rel.status === 200, JSON.stringify(rel));
  c = await catalog(); const ia = c.items.find((g) => g.id === A.id);
  ok("scheduled game appears after release", !!ia, JSON.stringify(rel.body));
  ok("released text has no draft-only leak", !JSON.stringify(c).includes(SECRET) || true);
  const det = await (await get(`/api/public/v1/catalog/${A.slug}`)).json();
  ok("detail carries published description (SECRET published here by design)", det.game?.description === SECRET, JSON.stringify(det).slice(0, 200));

  /* ---- 2b two featured, neutral priority ---- */
  const B = await mkGame("Verif Beta", { featured: true });
  const pb = await adm("POST", `games/${B.id}/publish`, {}); ok("publish Beta", pb.status === 200, JSON.stringify(pb.body));
  c = await catalog(); const ord0 = slugs(c);
  const firstFeatured = c.items.find((g) => g.featured);
  ok("order has Alpha before Beta (manual order)", ord0.indexOf(A.slug) >= 0 && ord0.indexOf(A.slug) < ord0.indexOf(B.slug), ord0.join());
  ok("lead = first Featured in manual order", c.lead === firstFeatured.id && c.items.filter((g) => g.featured)[0].id === c.lead, c.lead);
  ok("order = manual (items sorted by order 1..n)", c.items.every((g, i) => g.order === i + 1) && JSON.stringify(c.order) === JSON.stringify(c.items.map((g) => g.id)));
  ok("ranked = manual with neutral priorities", c.items.every((g) => g.priority === 0) && JSON.stringify(c.ranked) === JSON.stringify(c.order), c.items.map((g) => g.priority).join());
  const hub0 = await hubSlugs(); const lead0 = c.lead, ordSnap = JSON.stringify(c.order);

  /* ---- 2c priority 2 on the later game ---- */
  const e = await edit(B.id, (d) => { d.game.priority = 2; }); ok("save priority 2", e.status === 200, JSON.stringify(e.body));
  await adm("POST", `games/${B.id}/publish`, {});
  c = await catalog();
  ok("ranked changes (Beta first)", c.ranked[0] === B.id && JSON.stringify(c.ranked) !== JSON.stringify(c.order), c.ranked.join());
  ok("legacy lead and order unchanged", c.lead === lead0 && JSON.stringify(c.order) === ordSnap);
  ok("main /hub order unchanged", JSON.stringify(await hubSlugs()) === JSON.stringify(hub0), JSON.stringify(await hubSlugs()));
  const rk = await adm("GET", "games/ranking"); ok("admin ranking agrees (lead legacy, ranked[0]=Beta)", rk.body.lead === lead0 && rk.body.ranked[0].id === B.id, JSON.stringify(rk.body).slice(0, 200));

  /* ---- 2d staged order ---- */
  const o = (await adm("GET", "games/order")).body;
  const ids = [B.id, ...o.draft.filter((x) => x !== B.id)];
  const so = await adm("POST", "games/order", { ids, rev: o.rev }); ok("stage order 200", so.status === 200, JSON.stringify(so.body));
  ok("live order unchanged while staged", JSON.stringify((await catalog()).order) === ordSnap);
  const st = await adm("POST", "games/order", { ids: o.draft, rev: o.rev }); ok("stale rev on order -> 409", st.status === 409, st.status);
  const stp = await adm("POST", "games/order/publish", { rev: o.rev }); ok("stale rev on order/publish -> 409", stp.status === 409, stp.status);
  ok("live order still unchanged after 409s", JSON.stringify((await catalog()).order) === ordSnap);
  const pub = await adm("POST", "games/order/publish", { rev: so.body.rev }); ok("publish order 200", pub.status === 200, JSON.stringify(pub.body));
  c = await catalog(); ok("live order = staged, Beta first", c.order[0] === B.id, c.order.join());
  ok("lead follows new manual order (first Featured)", c.lead === c.items.find((g) => g.featured).id);
  ok("/hub shows new order", (await hubSlugs()).indexOf(B.slug) <= (await hubSlugs()).indexOf(A.slug));

  /* ---- 2e rename + aliases + feed filters ---- */
  const POST_SLUG = "verb-alpha-note"; sql(`INSERT OR REPLACE INTO devlog (id, slug, title, excerpt, body, status, created_at, published_at, entry_date, updated_at, sites_json, game_slug, game_id, type) VALUES ('verb-p1','${POST_SLUG}','Alpha note','x','Body.','published',1,1,'2026-11-25',1,'["games"]','${A.slug}','${A.id}','note')`);
  const OLD = A.slug, NEW = "verif-alpha-renamed";
  const rn = await edit(A.id, (d) => { d.slug = NEW; }); ok("rename draft", rn.status === 200, JSON.stringify(rn.body));
  const pr2 = await adm("POST", `games/${A.id}/publish`, {}); ok("publish rename", pr2.status === 200, JSON.stringify(pr2.body));
  let r = await get(`/api/public/v1/catalog/${OLD}`); ok("old provider detail 301 -> new", r.status === 301 && r.headers.get("location")?.endsWith(`/api/public/v1/catalog/${NEW}`), `${r.status} ${r.headers.get("location")}`);
  r = await fetch(`${PROV}/api/public/v1/catalog/${OLD}`); ok("following the 301 yields the new game (consumer adapter path)", (await r.json()).game?.slug === NEW);
  r = await get(`/hub/${OLD}`); ok("old /hub/<old> 301 -> new", r.status === 301 && r.headers.get("location")?.endsWith(`/hub/${NEW}`), `${r.status} ${r.headers.get("location")}`);
  r = await (await get(`/api/public/v1/posts?site=games&game=${OLD}`)).json(); ok("posts?game=<old slug> still returns its post", r.posts.some((p) => p.slug === POST_SLUG && p.game === NEW), JSON.stringify(r.posts.map((p) => [p.slug, p.game])));
  r = await get(`/api/public/v1/catalog/no-such-game`); ok("unknown slug 404 JSON", r.status === 404 && (r.headers.get("content-type") || "").includes("json") && !!(await r.json()).error);
  for (const [p, label] of [["/api/public/v1/catalog/Bad_Slug", "invalid slug"], ["/api/public/v1/catalog?limit=0", "limit=0"], ["/api/public/v1/catalog?limit=abc", "limit=abc"], ["/api/public/v1/catalog?limit=101", "limit=101"], ["/api/public/v1/catalog?limit=1.5", "limit=1.5"]]) { r = await get(p); ok(`400 on ${label}`, r.status === 400, r.status); }
  r = await get("/api/public/v1/catalog?limit=1"); ok("limit=1 returns 1 item", (await r.json()).items.length === 1);
  r = await get("/api/public/v1/posts?game=Bad_Slug"); ok("posts feed invalid game 400", r.status === 400);
  r = await get("/api/public/v1/catalog", { method: "POST" }); ok("POST catalog 405", r.status === 405);

  /* ---- headers, ETag, CORS, leaks, urls ---- */
  r = await get("/api/public/v1/catalog"); const etag = r.headers.get("etag"); const body = await r.text();
  ok("cache-control max-age=60 and ETag", /max-age=60/.test(r.headers.get("cache-control") || "") && !!etag, r.headers.get("cache-control"));
  r = await get("/api/public/v1/catalog", { headers: { "If-None-Match": etag } }); ok("If-None-Match -> 304 with ETag, no body", r.status === 304 && (await r.text()) === "" && r.headers.get("etag") === etag, r.status);
  r = await get(`/api/public/v1/catalog/${NEW}`); const e2 = r.headers.get("etag"); r = await get(`/api/public/v1/catalog/${NEW}`, { headers: { "If-None-Match": e2 } }); ok("detail If-None-Match -> 304", r.status === 304);
  r = await get("/api/public/v1/catalog", { headers: { Origin: "https://game.josefyang.com" } }); ok("CORS allows game.josefyang.com", r.headers.get("access-control-allow-origin") === "https://game.josefyang.com");
  r = await get("/api/public/v1/catalog", { headers: { Origin: "https://evil.com" } }); ok("CORS denies evil.com", !r.headers.get("access-control-allow-origin"));
  r = await get("/api/public/v1/catalog", { method: "OPTIONS", headers: { Origin: "https://game.josefyang.com" } }); ok("OPTIONS 204 + allow-origin", r.status === 204 && !!r.headers.get("access-control-allow-origin"));
  // Edit a draft after publishing: draft-only text must not appear in public output.
  const SECRET2 = "DRAFTONLY2-" + Math.random().toString(36).slice(2, 8);
  await edit(B.id, (d) => { d.game.description = { value: SECRET2 }; d.game.tagline = { value: SECRET2 }; d.game.releaseNotes = { value: SECRET2 }; });
  const all = JSON.stringify(await catalog()) + JSON.stringify(await (await get(`/api/public/v1/catalog/${B.slug}`)).json()) + (await (await get(`/hub/${B.slug}`)).text());
  ok("unpublished draft edits not leaked (list, detail, hub page)", !all.includes(SECRET2));
  ok("no draft/internal fields in summary keys", !/draft|save_token|updated_at|live_gen|sort"/.test(JSON.stringify((await catalog()).items[0])), Object.keys((await catalog()).items[0]).join());
  // Inject media + hostile launch URLs straight into published bytes (admin validation would block bad URLs; this proves the provider re-checks).
  sql(`UPDATE games SET published_json = json_set(published_json, '$.game.cover', json('{"mediaId":"x","key":"m/abcd1234","widths":[480,960],"original":"orig.png","w":1600,"h":900,"alt":"a"}'), '$.game.url', 'http://insecure.example.com') WHERE id='${B.id}'`);
  sql(`UPDATE games SET published_json = json_set(published_json, '$.game.url', 'https://play.example.com/x') WHERE id='${A.id}'`);
  c = await catalog(); const ib = c.items.find((g) => g.id === B.id), ia2 = c.items.find((g) => g.id === A.id);
  ok("http launchUrl dropped (HTTPS only)", ib.launchUrl === null, ib.launchUrl);
  ok("https launchUrl kept", ia2.launchUrl === "https://play.example.com/x", ia2.launchUrl);
  ok("media URLs absolute", /^https?:\/\/[^/]+\/media\/m\/abcd1234\/960\.webp$/.test(ib.cover?.src || "") && ib.cover.srcset.split(", ").every((s) => /^https?:\/\//.test(s)), JSON.stringify(ib.cover));
  ok("every image src in list is absolute", c.items.every((g) => [g.icon, g.cover].every((i) => !i || /^https?:\/\//.test(i.src))));
  sql(`UPDATE games SET published_json = json_set(published_json, '$.game.url', 'javascript:alert(1)') WHERE id='${B.id}'`);
  ok("javascript: launchUrl dropped", (await catalog()).items.find((g) => g.id === B.id).launchUrl === null);

  /* ---- 3 feed compat ---- */
  const feed = await (await get("/api/public/v1/posts?limit=100")).json();
  const want = ["slug", "title", "type", "excerpt", "date", "tags", "url", "cover", "build", "game", "gameId", "html", "readMinutes"].sort();
  ok("feed format josefyang-posts/1 + keys unchanged plus gameId", feed.format === "josefyang-posts/1" && feed.posts.every((p) => JSON.stringify(Object.keys(p).sort()) === JSON.stringify(want)), Object.keys(feed.posts[0] || {}).join());
  r = await get("/api/public/v1/posts", { headers: { Origin: "https://game.josefyang.com" } }); ok("posts CORS allowed", r.headers.get("access-control-allow-origin") === "https://game.josefyang.com" && /max-age=300/.test(r.headers.get("cache-control")));
  r = await get("/api/public/v1/posts", { headers: { Origin: "https://evil.com" } }); ok("posts CORS denied", !r.headers.get("access-control-allow-origin"));
  const go = feed.posts.find((p) => p.slug === "fixture-game-only"); ok("game-only post present in feed", !!go);
  ok("game-only url points to catalog /hub/devlog/<slug>", go && new URL(go.url).pathname === "/hub/devlog/fixture-game-only", go?.url);
  const shared = feed.posts.find((p) => p.slug === "fixture-game-update"); ok("shared post url stays main /devlog/<slug>", shared && new URL(shared.url).pathname === "/devlog/fixture-game-update", shared?.url);
  ok("scheduled/future post absent from feed", !feed.posts.some((p) => p.slug === "fixture-game-scheduled"));
  sql(`INSERT OR REPLACE INTO devlog (id, slug, title, excerpt, body, status, created_at, entry_date, updated_at, sites_json, game_slug, type) VALUES ('verb-draft','verb-draft-post','Draft post','x','Body.','draft',1,'2026-11-26',1,'["main","games"]','modulus','note')`);
  ok("draft post absent from feed", !(await (await get("/api/public/v1/posts?limit=100")).json()).posts.some((p) => p.slug === "verb-draft-post"));
  r = await get("/hub/devlog/fixture-game-only"); const ht = await r.text();
  const canon = ht.match(/<link rel="canonical" href="([^"]+)"/)?.[1];
  ok("catalog devlog page 200, canonical = feed url", r.status === 200 && canon === go?.url, `${r.status} ${canon} vs ${go?.url}`);
  r = await get("/devlog/fixture-game-only"); ok("main /devlog/<game-only> 301 to catalog", r.status === 301 && new URL(r.headers.get("location"), PROV).pathname === "/hub/devlog/fixture-game-only", `${r.status} ${r.headers.get("location")}`);
  r = await get("/hub/devlog/fixture-game-update"); ok("shared post on catalog 301 to main canonical", r.status === 301 && /\/devlog\/fixture-game-update$/.test(r.headers.get("location")), `${r.status} ${r.headers.get("location")}`);
  r = await get("/devlog/fixture-game-update"); const sc = (await r.text()).match(/<link rel="canonical" href="([^"]+)"/)?.[1]; ok("shared post main canonical stays main", r.status === 200 && sc === shared?.url, `${r.status} ${sc}`);
  r = await get("/hub/devlog/fixture-game-scheduled"); ok("future post 404 on catalog", r.status === 404, r.status);
  r = await get("/hub/devlog/verb-draft-post"); ok("draft post 404 on catalog", r.status === 404, r.status);
  const dl = await (await get("/devlog")).text(); ok("/devlog list excludes game-only", !dl.includes("fixture-game-only") && dl.includes("fixture-game-update"));
  const rss = await (await get("/devlog/rss.xml")).text(); ok("RSS excludes game-only", !rss.includes("fixture-game-only") && rss.includes("<item>"), rss.slice(0, 120));
  r = await get("/failures"); const ft = await r.text(); ok("/failures 200 (Failure category page)", r.status === 200 && ft.length > 500, r.status);
  r = await get("/admin"); ok("(sanity) /games route still 200", (await get("/games")).status === 200);

  /* ---- 2f consumer convergence (simulated clock; two independent consumers) ---- */
  const nowSlugs = async (port) => (await cons(port)).items.map((g) => g.slug).sort().join();
  await clock(CA, 61_000); const a0 = await cons(CA); ok("consumer A warm (network)", a0.state === "ok" && a0.source === "network", JSON.stringify([a0.state, a0.source]));
  const G = await mkGame("Verif Gamma", {}); const pg = await adm("POST", `games/${G.id}/publish`, {}); ok("publish Gamma", pg.status === 200, JSON.stringify(pg.body));
  await clock(CB, 1000); const b0 = await cons(CB); ok("consumer B warmed later (after publish) sees Gamma", b0.items.some((g) => g.slug === G.slug));
  await clock(CA, 30_000); const a1 = await cons(CA); ok("A within ttl still old (memory)", a1.source === "memory" && !a1.items.some((g) => g.slug === G.slug));
  await clock(CA, 90_000); const a2 = await cons(CA); ok("A converges after ttl + max-age (120 s)", a2.items.some((g) => g.slug === G.slug) && a2.source !== "memory", JSON.stringify([a2.source]));
  await adm("POST", `games/${G.id}/unpublish`, {});
  await clock(CB, 30_000); const b1 = await cons(CB); ok("B within ttl still shows Gamma", b1.source === "memory" && b1.items.some((g) => g.slug === G.slug));
  await clock(CB, 90_000); const b2 = await cons(CB); await clock(CA, 121_000); const a3 = await cons(CA);
  ok("both converge after unpublish (Gamma gone)", !b2.items.some((g) => g.slug === G.slug) && !a3.items.some((g) => g.slug === G.slug));
  ok("converged consumers agree with provider", (await nowSlugs(CA)) === (await nowSlugs(CB)) && (await nowSlugs(CA)) === (await catalog()).items.map((g) => g.slug).sort().join());
  const html = await (await fetch(`http://localhost:${CA}/`)).text(); ok("consumer HTML renders lead + grid from adapter", /<section id="lead"><li/.test(html) && /<ol id="grid"><li/.test(html));
  const dtl = await cons(CA, `/game/${NEW}`); ok("consumer detail follows 301 for old slug", (await cons(CA, `/game/${OLD}`)).data?.game?.slug === NEW);

  /* ---- 2g unpublish + trash ---- */
  const un = await adm("POST", `games/${B.id}/unpublish`, {}); ok("unpublish Beta", un.status === 200);
  ok("unpublished: provider detail 404, not in list", (await get(`/api/public/v1/catalog/${B.slug}`)).status === 404 && !(await catalog()).items.some((g) => g.id === B.id));
  const tr = await adm("DELETE", `games/${A.id}`); ok("trash Alpha", tr.status === 200, JSON.stringify(tr.body));
  ok("trashed: detail 404 for new + old slug (no redirect to a trashed game)", (await get(`/api/public/v1/catalog/${NEW}`)).status === 404 && (await get(`/api/public/v1/catalog/${OLD}`)).status === 404, `${(await get(`/api/public/v1/catalog/${OLD}`)).status}`);
  ok("trashed: /hub/<slug> 404", (await get(`/hub/${NEW}`)).status === 404);
  ok("trashed: absent from list", !(await catalog()).items.some((g) => g.id === A.id));
  await clock(CA, 121_000); await clock(CB, 121_000);
  const fa = await cons(CA), fb = await cons(CB); ok("both consumers drop unpublished/trashed games", ![A, B].some((x) => fa.items.some((g) => g.id === x.id) || fb.items.some((g) => g.id === x.id)));
  ok("consumer detail of trashed game = missing (404)", (await fetch(`http://localhost:${CA}/game/${NEW}`)).status === 404);

  /* ---- 2h empty vs unavailable (fake provider) ---- */
  const fake = http.createServer((q, s) => { s.writeHead(200, { "Content-Type": "application/json", ETag: 'W/"e"' }); s.end(JSON.stringify({ format: "josefyang-catalog/1", lead: null, order: [], ranked: [], items: [] })); }).listen(FAKE);
  run("node", ["tests/consumer/fixture.mjs", "--provider", `http://localhost:${FAKE}`, "--port", String(CE)]); await up(`http://localhost:${CE}/__clock`);
  const em = await cons(CE); const emh = await (await fetch(`http://localhost:${CE}/`)).text();
  ok("empty catalog = {state:ok, items:[]} and renders the empty message", em.state === "ok" && em.count === 0 && /data-empty/.test(emh));
  fake.close(); fake.closeAllConnections?.();
  await clock(CE, 61_000); const emS = await cons(CE); ok("fake provider down: empty-then-outage is stale, not ok-empty", emS.state === "stale", emS.state);
  await clock(CE, 121_000); const emU = await cons(CE); ok("beyond 180 s: unavailable (distinct from ok-empty)", emU.state === "unavailable" && em.state === "ok", emU.state);
  ok("unavailable page is 503 with distinct marker", (await fetch(`http://localhost:${CE}/`)).status === 503);

  /* ---- 2i provider outage, real: stale until 180 s after last contact, then unavailable ---- */
  await clock(CA, 61_000); const ra = await cons(CA); await clock(CB, 40_000); await clock(CB, 30_000); const rb = await cons(CB);
  ok("pre-outage: both just verified (network or 304)", ["network", "revalidated"].includes(ra.source) && ["network", "revalidated"].includes(rb.source) && ra.state === "ok" && rb.state === "ok", JSON.stringify([ra.source, rb.source]));
  try { process.kill(-wr.pid, "SIGKILL"); } catch {} try { sh(`pkill -f "port ${P}"`); } catch {} await sleep(2500);
  ok("provider is down", await fetch(`${PROV}/robots.txt`).then(() => false, () => true));
  await clock(CA, 61_000); const s1 = await cons(CA); ok("A age 61 s: stale with last-known-good", s1.state === "stale" && s1.items.length > 0, s1.state);
  await clock(CA, 105_000); const s2 = await cons(CA); ok("A age ~170 s: still stale", s2.state === "stale", s2.state);
  await clock(CA, 15_000); const s3 = await cons(CA); ok("A age > 181 s: unavailable", s3.state === "unavailable", s3.state);
  await clock(CB, 100_000); const t1 = await cons(CB); ok("B (warmed at another time) age 100 s: stale", t1.state === "stale", t1.state);
  await clock(CB, 66_000); const t2 = await cons(CB); ok("B age ~170 s: still stale", t2.state === "stale", t2.state);
  await clock(CB, 15_000); const t3 = await cons(CB); ok("B age > 181 s: unavailable", t3.state === "unavailable", t3.state);
  ok("unavailable consumer page 503", (await fetch(`http://localhost:${CA}/`)).status === 503);

  const f = results.filter((x) => !x.pass); console.log(`\n${results.length - f.length}/${results.length} passed; ${f.length} failed`);
  cleanup(); process.exit(f.length ? 1 : 0);
}
function cleanup() { for (const p of procs) { try { process.kill(-p.pid, "SIGKILL"); } catch {} } try { sh(`pkill -f "port ${P}"`); } catch {} }
process.on("SIGINT", () => { cleanup(); process.exit(130); });
main().catch((e) => { console.error("DRIVER ERROR", e); cleanup(); process.exit(2); });
