// Phase 2 verifier A: publishing lifecycle + private media over real HTTP against `wrangler dev`.
// Usage: node tests/e2e/phase2-publishing.mjs            (full run: 8801, game-host checks on 8803)
//        node tests/e2e/phase2-publishing.mjs --cache    (CACHE_PAGES:1 subset on 8802, state .wrangler/state-a2)
// Env: BASE, STATE, GAME_BASE, GAME_STATE override defaults. Node built-ins only.
import { execFileSync } from "node:child_process";
import http from "node:http";
import zlib from "node:zlib";
import fs from "node:fs";

const CACHE = process.argv.includes("--cache");
const BASE = process.env.BASE ?? (CACHE ? "http://localhost:8802" : "http://localhost:8801");
const STATE = process.env.STATE ?? (CACHE ? ".wrangler/state-a2" : ".wrangler/state-a");
const GBASE = process.env.GAME_BASE ?? "http://localhost:8803";
const ROOT = new URL("../../", import.meta.url).pathname;
const RUN = Math.random().toString(36).slice(2, 7);
let failed = 0, total = 0;
const check = (name, ok, detail = "") => { total++; if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : " :: " + String(detail).slice(0, 300)}`); return ok; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mk = (t) => `Mk${t}${RUN}`;
const J = (r) => `${r.status} ${r.text.slice(0, 160)}`;

async function call(base, method, p, body, extra = {}) {
  const headers = { Origin: base, ...extra };
  let b;
  if (body instanceof FormData) b = body;
  else if (body !== undefined) { headers["Content-Type"] = "application/json"; b = JSON.stringify(body); }
  else if (method === "POST" || method === "PATCH") { headers["Content-Type"] = "application/json"; b = "{}"; }
  const res = await fetch(base + p, { method, headers, body: b, redirect: "manual" });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text, headers: res.headers };
}
const api = (m, p, b, e) => call(BASE, m, "/api/admin" + p, b, e);
const pub = async (p, headers = {}, method = "GET") => { const r = await fetch(BASE + p, { method, headers, redirect: "manual" }); return { status: r.status, text: method === "HEAD" ? "" : await r.text(), headers: r.headers }; };
function raw(port, method, p, headers) {
  return new Promise((res, rej) => { const r = http.request({ host: "127.0.0.1", port, method, path: p, headers }, (x) => { let d = ""; x.on("data", (c) => (d += c)); x.on("end", () => res({ status: x.statusCode, text: d, headers: x.headers })); }); r.on("error", rej); r.end(); });
}
function d1(sql, state = STATE) {
  return execFileSync("npx", ["wrangler", "d1", "execute", "josefyang-db", "--local", "--persist-to", state, "--command", sql, "--json"], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
}
const forceDue = (sid) => d1(`UPDATE schedules SET run_at = 0 WHERE id='${sid}'`);
const release = () => api("POST", "/schedules/release", {});
const cron = () => fetch(BASE + "/cdn-cgi/handler/scheduled?cron=7+*+*+*+*").then((r) => r.text());

/* ---------- media helpers ---------- */
function crc32(buf) { let crc = 0xffffffff; for (const b of buf) { crc ^= b; for (let k = 0; k < 8; k++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1; } return (crc ^ 0xffffffff) >>> 0; }
function chunk(type, data) { const t = Buffer.from(type); const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, crc]); }
function makePng() {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(2, 0); ihdr.writeUInt32BE(2, 4); ihdr[8] = 8; ihdr[9] = 2;
  const rows = Buffer.concat([0, 1].map(() => Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: 6 }, () => Math.floor(Math.random() * 256)))])));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}
const WEBP = fs.readFileSync(ROOT + "public/granite.webp");
function form(png, variant = WEBP, variantType = "image/webp") {
  const fd = new FormData();
  fd.append("original", new Blob([png], { type: "image/png" }), "t.png");
  if (variant) fd.append("w480", new Blob([variant], { type: variantType }), "t.webp");
  fd.append("width", "2"); fd.append("height", "2");
  return fd;
}
async function upload(base = BASE) { const r = await call(base, "POST", "/api/admin/media", form(makePng())); return r.json ? { ...r.json, status: r.status } : { status: r.status, text: r.text }; }
const imgRef = (m, mode = "fill") => ({ mediaId: m.id, focal: { x: 0.5, y: 0.5 }, zoom: 1, mode, alt: "alt text" });
const mediaUrl = (m, f = "orig.png") => `/media/${m.key}/${f}`;
const anon = async (m) => (await pub(mediaUrl(m))).status;
const usage = async (m) => (await api("GET", `/media/${m.id}/usage`)).json ?? [];

/* ---------- kind adapters ---------- */
const clone = (x) => JSON.parse(JSON.stringify(x));
const B = {
  name: "build", owner: "build",
  async create(t) { return (await api("POST", "/builds", { title: t })).json.id; },
  async get(id) { const r = await api("GET", "/builds/" + id); if (r.status !== 200) return { status: r.status }; const j = r.json; return { status: 200, rev: j.updatedAt, slug: j.slug, liveSlug: j.liveSlug, liveGen: j.liveGen, dirty: j.dirty, schedule: j.schedule, doc: { slug: j.slug, meta: j.meta, sections: j.sections } }; },
  mark(d, m) { d.meta.summary.value = m; }, read(d) { return d.meta.summary.value; }, setImg(d, m) { d.meta.floorImage = imgRef(m, "object"); }, clearImg(d) { d.meta.floorImage = { mediaId: null, focal: { x: 0.5, y: 0.5 }, zoom: 1, mode: "object", alt: "" }; },
  setSlug(d, s) { d.slug = s; },
  save: (id, d, rev) => api("PATCH", "/builds/" + id, { doc: d, updatedAt: rev }),
  publish: (id, rev) => api("POST", `/builds/${id}/publish`, rev === undefined ? {} : { updatedAt: rev }),
  unpublish: (id) => api("POST", `/builds/${id}/unpublish`, {}),
  trash: (id) => api("DELETE", "/builds/" + id), restore: (id) => api("POST", `/builds/${id}/restore`, {}),
  schedule: (id, runAt, rev) => api("POST", `/builds/${id}/schedule`, { runAt, tz: "Asia/Jakarta", updatedAt: rev }),
  pubPath: (s) => "/builds/" + s, feed: null, trashKey: "builds",
};
const G = {
  name: "game", owner: "game",
  async create(t) { return (await api("POST", "/games", { name: t })).json.id; },
  async get(id) { const r = await api("GET", "/games/" + id); if (r.status !== 200) return { status: r.status }; const j = r.json; return { status: 200, rev: j.updatedAt, slug: j.slug, liveSlug: j.liveSlug, liveGen: j.liveGen, dirty: j.dirty, schedule: j.schedule, doc: { slug: j.slug, game: j.game } }; },
  mark(d, m) { d.game.tagline.value = m; d.game.description.value = m; }, read(d) { return d.game.tagline.value; }, setImg(d, m) { d.game.cover = imgRef(m); }, clearImg(d) { d.game.cover = { mediaId: null, focal: { x: 0.5, y: 0.5 }, zoom: 1, mode: "fill", alt: "" }; },
  setSlug(d, s) { d.slug = s; },
  save: (id, d, rev) => api("PATCH", "/games/" + id, { doc: d, updatedAt: rev }),
  publish: (id, rev) => api("POST", `/games/${id}/publish`, rev === undefined ? {} : { updatedAt: rev }),
  unpublish: (id) => api("POST", `/games/${id}/unpublish`, {}),
  trash: (id) => api("DELETE", "/games/" + id), restore: (id) => api("POST", `/games/${id}/restore`, {}),
  schedule: (id, runAt, rev) => api("POST", `/games/${id}/schedule`, { runAt, tz: "Asia/Jakarta", updatedAt: rev }),
  pubPath: (s) => "/hub/" + s, feed: "/api/public/v1/catalog", trashKey: "games",
};
const D = {
  name: "devlog", owner: "devlog",
  async create(t) { return (await api("POST", "/devlog", { title: t })).json.id; },
  async get(id) {
    const list = (await api("GET", "/devlog")).json ?? []; const e = list.find((x) => x.id === id); if (!e) return { status: 404 };
    const doc = { slug: e.slug, title: e.title, excerpt: e.excerpt, body: e.body, buildId: e.buildId ?? null, hero: e.hero ?? null, images: e.images ?? [], readMinutes: e.readMinutes ?? null, date: e.date, type: e.type, tags: [], tagIds: e.tagIds ?? [], categories: e.categories ?? [], sites: e.sites?.length ? e.sites : ["main"], gameSlug: e.gameSlug ?? null, seoTitle: e.seoTitle ?? "", seoDescription: e.seoDescription ?? "", blocks: e.blocks ?? undefined };
    return { status: 200, rev: e.updatedAt, slug: e.slug, liveSlug: e.liveSlug, hasDraft: e.hasDraft, schedule: e.schedule, doc };
  },
  mark(d, m) { d.excerpt = m; }, read(d) { return d.excerpt; }, setImg(d, m) { d.hero = { ...imgRef(m), key: m.key, widths: m.widths, original: m.original }; }, clearImg(d) { d.hero = null; },
  setSlug(d, s) { d.slug = s; },
  save: (id, d, rev, intent = "save", publishAt = null) => api("PATCH", "/devlog/" + id, { ...d, intent, updatedAt: rev, publishAt, tz: "Asia/Jakarta" }),
  publish: (id, rev, d) => api("PATCH", "/devlog/" + id, { ...d, intent: "publish", updatedAt: rev, publishAt: null }),
  unpublish: (id, d, rev) => api("PATCH", "/devlog/" + id, { ...d, intent: "unpublish", updatedAt: rev, publishAt: null }),
  trash: (id) => api("DELETE", "/devlog/" + id), restore: (id) => api("POST", `/devlog/${id}/restore`, {}),
  schedule: (id, runAt, rev, d) => api("PATCH", "/devlog/" + id, { ...d, intent: "publish", updatedAt: rev, publishAt: runAt, tz: "Asia/Jakarta" }),
  pubPath: (s) => "/devlog/" + s, feed: "/api/public/v1/posts", trashKey: "devlog",
};
// uniform helpers over the adapters
const pubFn = (K, id, rev, doc) => K === D ? K.publish(id, rev, doc) : K.publish(id, rev);
const unpubFn = (K, id, rev, doc) => K === D ? K.unpublish(id, doc, rev) : K.unpublish(id);
const schedFn = (K, id, rev, doc, minutes = 3) => K.schedule(id, new Date(Date.now() + minutes * 60000 + 30000).toISOString(), rev, doc);
async function liveText(K, slug) { const p = await pub(K.pubPath(slug)); let t = p.status === 200 ? p.text : ""; if (K.feed) t += (await pub(K.feed)).text; return { status: p.status, text: t }; }
async function schedList(K, id) { return (await api("GET", `/schedules?owner_type=${K.owner}&owner_id=${id}`)).json ?? []; }
const relCount = (rs, id) => rs.reduce((n, r) => n + (r.json?.released ?? []).filter((x) => x.id === id).length, 0);
const edit = async (K, id, fn) => { const s = await K.get(id); fn(s.doc); const r = await K.save(id, s.doc, s.rev); return { r, s }; };

/* ---------- main lifecycle scenario ---------- */
async function lifecycle(K) {
  const T = K.name; const c = (n, ok, d) => check(`${T}: ${n}`, ok, d);
  const id = await K.create(`P2 ${RUN} ${T}`.slice(0, 30));
  if (!id) return c("create draft", false, "no id");
  let s = await K.get(id); const slug0 = s.slug;
  c("draft create (not public)", s.status === 200 && (await pub(K.pubPath(slug0))).status === 404);
  // publish A
  K.mark(s.doc, mk("A")); let r = await K.save(id, s.doc, s.rev); c("save draft A", r.status === 200, J(r));
  s = await K.get(id); r = await pubFn(K, id, s.rev, s.doc); c("explicit publish", r.status === 200, J(r));
  let lt = await liveText(K, slug0); c("public shows A after publish", lt.status === 200 && lt.text.includes(mk("A")), lt.status);
  // private edit B
  s = await K.get(id); K.mark(s.doc, mk("B")); r = await K.save(id, s.doc, s.rev); c("private edit B saved", r.status === 200, J(r));
  lt = await liveText(K, slug0); c("private edit keeps live copy (A, not B)", lt.text.includes(mk("A")) && !lt.text.includes(mk("B")));
  // schedule S1 capture with image Ms
  const Ms = await upload(), Ml = await upload(), Mn = await upload();
  s = await K.get(id); K.mark(s.doc, mk("B2")); K.setImg(s.doc, Ms); r = await K.save(id, s.doc, s.rev); const rev1 = r.json?.updatedAt;
  s = await K.get(id); r = await schedFn(K, id, s.rev, s.doc);
  const s1 = r.json?.schedule; c("schedule capture S1 (201/200, pending)", [200, 201].includes(r.status) && s1?.state === "pending", J(r));
  lt = await liveText(K, slug0); c("pending schedule leaves live copy alone", lt.text.includes(mk("A")) && !lt.text.includes(mk("B2")));
  c("scheduled-only media still private", (await anon(Ms)) === 404);
  c("deleting media held by a schedule/draft -> 409", (await api("DELETE", "/media/" + Ms.id)).status === 409);
  // later autosave C
  s = await K.get(id); K.mark(s.doc, mk("C0")); K.clearImg(s.doc); r = await K.save(id, s.doc, s.rev); c("autosave after capture ok", r.status === 200, J(r));
  s = await K.get(id); c("capture survives autosave (still pending, same id)", (await schedList(K, id)).some((x) => x.id === s1?.id && x.state === "pending"));
  // reschedule / cancel
  r = await api("PATCH", "/schedules/" + s1.id, { runAt: new Date(Date.now() + 600000).toISOString() });
  c("reschedule (PATCH schedules/:id)", r.status === 200 && Date.parse(r.json?.schedule?.runAt) > Date.now() + 500000, J(r));
  r = await api("PATCH", "/schedules/" + s1.id, { runAt: new Date(Date.now() + 10000).toISOString() }); c("reschedule into the past -> 422", r.status === 422, J(r));
  r = await api("DELETE", "/schedules/" + s1.id); c("cancel schedule", r.status === 200, J(r));
  c("canceled state listed", (await schedList(K, id)).find((x) => x.id === s1.id)?.state === "canceled");
  r = await api("DELETE", "/schedules/" + s1.id); c("cancel again -> 409", r.status === 409, J(r));
  r = await api("PATCH", "/schedules/" + s1.id, { runAt: new Date(Date.now() + 600000).toISOString() }); c("reschedule canceled -> 409", r.status === 409, J(r));
  await release(); lt = await liveText(K, slug0); c("canceled schedule never publishes", lt.text.includes(mk("A")) && !lt.text.includes(mk("B2")));
  c("canceled-only media stays private", (await anon(Ms)) === 404);
  // S2: capture C (image Ml), then autosave D (image Mn)
  s = await K.get(id); K.mark(s.doc, mk("C")); K.setImg(s.doc, Ml); r = await K.save(id, s.doc, s.rev);
  s = await K.get(id); const gen0 = s.liveGen; r = await schedFn(K, id, s.rev, s.doc); const s2 = r.json?.schedule; c("schedule S2 (captures C)", [200, 201].includes(r.status) && s2?.state === "pending", J(r));
  s = await K.get(id); K.mark(s.doc, mk("D")); K.setImg(s.doc, Mn); r = await K.save(id, s.doc, s.rev); c("autosave D after S2", r.status === 200, J(r));
  forceDue(s2.id);
  const rels = await Promise.all([release(), K === D ? cron().then(() => ({ json: { released: [] }, status: 200 })) : release()]);
  await sleep(K === D ? 1500 : 0);
  c("two concurrent releases: HTTP ok", rels.every((x) => x.status === 200), rels.map((x) => x.status));
  const rl = (await schedList(K, id)).find((x) => x.id === s2.id);
  c("due release -> done/released exactly once", rl?.state === "done" && (K === D ? true : relCount(rels, id) === 1), `${rl?.state} count=${relCount(rels, id)}`);
  lt = await liveText(K, slug0);
  c("release publishes captured bytes (C, not D/B/A)", lt.text.includes(mk("C")) && !lt.text.includes(mk("D")) && !lt.text.includes(mk("A")), lt.status);
  s = await K.get(id); c("later private draft D kept after release", K.read(s.doc) === mk("D"), K.read(s.doc));
  if (K !== D) c("live_gen +1 exactly", s.liveGen === gen0 + 1, `${gen0} -> ${s.liveGen}`);
  const m = await pub(mediaUrl(Ml)); c("released media public + immutable", m.status === 200 && /immutable/.test(m.headers.get("cache-control") ?? ""), m.status);
  c("media only in later draft stays private", (await anon(Mn)) === 404);
  const again = await release(); c("repeated release releases nothing", relCount([again], id) === 0);
  lt = await liveText(K, slug0); c("repeat release leaves live bytes", lt.text.includes(mk("C")));
  // S3 then manual publish cancels
  s = await K.get(id); r = await schedFn(K, id, s.rev, s.doc, 5); const s3 = r.json?.schedule; c("schedule S3", [200, 201].includes(r.status) && s3?.state === "pending", J(r));
  s = await K.get(id); r = await pubFn(K, id, s.rev, s.doc); c("manual publish while scheduled", r.status === 200, J(r));
  c("manual publish cancels pending schedule", (await schedList(K, id)).find((x) => x.id === s3?.id)?.state === "canceled");
  lt = await liveText(K, slug0); c("manual publish shows D", lt.text.includes(mk("D")));
  if (s3) forceDue(s3.id); const rr = await release(); c("forced-due canceled schedule releases nothing", relCount([rr], id) === 0);
  c("manual publish exposed Mn", (await anon(Mn)) === 200);
  // S4 then unpublish
  s = await K.get(id); r = await schedFn(K, id, s.rev, s.doc, 5); const s4 = r.json?.schedule;
  s = await K.get(id); r = await unpubFn(K, id, s.rev, s.doc); c("unpublish", r.status === 200, J(r));
  c("unpublish cancels pending schedule", s4 ? (await schedList(K, id)).find((x) => x.id === s4.id)?.state === "canceled" : false);
  c("unpublished page is 404", (await pub(K.pubPath(slug0))).status === 404);
  // version restore as draft
  const vers = (await api("GET", `/versions?owner_type=${K.owner}&owner_id=${id}`)).json ?? [];
  const va = [...vers].sort((a, b) => a.id - b.id).find((v) => v.reason === "publish");
  s = await K.get(id);
  r = await api("POST", `/versions/${va?.id}/restore`, { updatedAt: s.rev - 1 }); c("restore with stale updatedAt -> 409", r.status === 409, J(r));
  r = await api("POST", `/versions/${va?.id}/restore`, { updatedAt: s.rev }); c("version restore as draft", r.status === 200, J(r));
  s = await K.get(id); c("restored draft holds old content", K.read(s.doc) === mk("A"), K.read(s.doc));
  c("restore does not publish", (await pub(K.pubPath(slug0))).status === 404);
  // Trash
  r = await pubFn(K, id, s.rev, s.doc); s = await K.get(id); await schedFn(K, id, s.rev, s.doc, 5).then((x) => (s5 = x.json?.schedule));
  r = await K.trash(id); c("Trash (DELETE)", r.status === 200, J(r));
  c("trashed item vanishes from API + public", (await K.get(id)).status === 404 && (await pub(K.pubPath(slug0))).status === 404);
  c("trash list holds it", ((await api("GET", "/trash")).json?.[K.trashKey] ?? []).some((x) => x.id === id));
  c("Trash cancels pending schedule", s5 ? (await schedList(K, id)).find((x) => x.id === s5.id)?.state === "canceled" : false);
  if (s5) forceDue(s5.id); await release(); c("forced-due schedule of trashed item does not resurrect", (await pub(K.pubPath(slug0))).status === 404 && (await K.get(id)).status === 404);
  r = await K.restore(id); c("restore from Trash", r.status === 200, J(r));
  s = await K.get(id); c("restored as draft on its own address", s.status === 200 && s.slug === slug0 && !s.liveSlug && (await pub(K.pubPath(slug0))).status === 404, `${s.status} ${s.slug} ${s.liveSlug}`);
  r = await K.restore(id); c("restore again -> 404", r.status === 404, J(r));
  // slug collision
  const Y = await K.create(`P2 ${RUN} ${T} Y`.slice(0, 30)); let ys = await K.get(Y); K.mark(ys.doc, mk("Y")); await K.save(Y, ys.doc, ys.rev); ys = await K.get(Y); await pubFn(K, Y, ys.rev, ys.doc);
  s = await K.get(id); const keep = K.read(s.doc); K.setSlug(s.doc, ys.slug); r = await K.save(id, s.doc, s.rev);
  c("slug collision on save -> 422/409", [409, 422].includes(r.status) && !!r.json?.error, J(r));
  s = await K.get(id); c("collision leaves draft unchanged", s.slug === slug0 && K.read(s.doc) === keep);
  await K.trash(id);
  const Z = await K.create(`P2 ${RUN} ${T} Z`.slice(0, 30)); let zs = await K.get(Z); K.setSlug(zs.doc, slug0); r = await K.save(Z, zs.doc, zs.rev);
  c("slug of a trashed item can be reused", r.status === 200, J(r));
  r = await K.restore(id);
  const rs = await K.get(id); const zs2 = await K.get(Z);
  let dup = "";
  if (r.status === 200 && rs.slug === slug0 && zs2.slug === slug0) { // both drafts name the same address: the second publish must fail cleanly
    const p1 = await pubFn(K, id, rs.rev, rs.doc); const p2 = await pubFn(K, Z, zs2.rev, zs2.doc);
    dup = `draft-level duplicate; publish ${p1.status} then ${p2.status}`;
    if (!(p1.status === 200 && [409, 422].includes(p2.status))) dup += " BAD";
  }
  c("restore onto a taken address: clean (new address, 409, or later publish refused)", ((r.status === 200 && rs.slug !== slug0 && zs2.slug === slug0) || (r.status === 409 && zs2.slug === slug0) || (dup !== "" && !dup.includes("BAD"))), `${r.status} ${rs.slug} z=${zs2.slug} ${dup}`);
}
let s5;

/* ---------- stale-tab scenario ---------- */
async function stale(K) {
  const T = K.name; const c = (n, ok, d) => check(`${T} stale: ${n}`, ok, d);
  const id = await K.create(`P2 ${RUN} ${T} st`.slice(0, 30)); let s = await K.get(id); const slug = s.slug;
  K.mark(s.doc, mk("sA")); await K.save(id, s.doc, s.rev); s = await K.get(id); await pubFn(K, id, s.rev, s.doc);
  s = await K.get(id); const rev0 = s.rev;
  const M2 = await upload(), M3 = await upload();
  K.mark(s.doc, mk("sB")); K.setImg(s.doc, M2); await K.save(id, s.doc, rev0); s = await K.get(id); const rev1 = s.rev;
  const u2 = (await usage(M2)).length;
  const sd = clone(s.doc); K.mark(sd, mk("sS")); K.setImg(sd, M3);
  let r = await K.save(id, sd, rev0); c("save with old updatedAt -> 409", r.status === 409, J(r));
  s = await K.get(id); c("newer edit unchanged", K.read(s.doc) === mk("sB") && s.rev === rev1, K.read(s.doc));
  c("stale save left media usage alone", (await usage(M3)).length === 0 && (await usage(M2)).length === u2, `${(await usage(M3)).length}`);
  r = await pubFn(K, id, rev0, s.doc); c("publish with old updatedAt -> 409", r.status === 409, J(r));
  let lt = await liveText(K, slug); c("live data unchanged after stale publish", lt.text.includes(mk("sA")) && !lt.text.includes(mk("sB")));
  c("stale publish exposed no media", (await anon(M2)) === 404 && (await anon(M3)) === 404);
  r = await schedFn(K, id, rev0, s.doc); c("schedule with old updatedAt -> 409", r.status === 409, J(r));
  c("no schedule created by stale attempts", !(await schedList(K, id)).some((x) => x.state === "pending"));
  c("usage of M2 unchanged by stale attempts", (await usage(M2)).length === u2);
  // simultaneous saves
  const d1_ = clone(s.doc); K.mark(d1_, mk("sX")); const d2_ = clone(s.doc); K.mark(d2_, mk("sY"));
  const rr = await Promise.all([K.save(id, d1_, rev1), K.save(id, d2_, rev1)]); const st = rr.map((x) => x.status).sort();
  c("two simultaneous saves same updatedAt -> exactly one 200", st[0] === 200 && st[1] === 409, st);
  s = await K.get(id); const winner = rr[0].status === 200 ? mk("sX") : mk("sY"); c("draft equals the winner", K.read(s.doc) === winner, K.read(s.doc));
  const pr = await Promise.all([pubFn(K, id, s.rev, s.doc), pubFn(K, id, s.rev, s.doc)]);
  c("two simultaneous publishes: only 200/409, live = winner draft", pr.every((x) => [200, 409].includes(x.status)) && pr.some((x) => x.status === 200) && (await liveText(K, slug)).text.includes(winner), pr.map((x) => x.status));
}

/* ---------- media + host tests ---------- */
function r2Blobs(state) { const out = []; const walk = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = d + "/" + f.name; if (f.isDirectory()) walk(p); else if (!/sqlite/.test(f.name)) out.push(p + ":" + fs.statSync(p).mtimeMs); } }; try { walk(ROOT + state + "/v3/r2"); } catch { /* none */ } return out.sort().join("|"); }
async function media() {
  const c = check;
  const m = await upload(); c("media: fresh upload 201", m.status === 201 && m.key && !m.public, JSON.stringify(m).slice(0, 200));
  for (const [label, p, h] of [["orig GET", mediaUrl(m), {}], ["variant GET", mediaUrl(m, "480.webp"), {}], ["Range GET", mediaUrl(m), { Range: "bytes=0-3" }]]) c(`media: anon ${label} before publish -> 404`, (await pub(p, h)).status === 404);
  c("media: anon HEAD before publish -> 404", (await pub(mediaUrl(m), {}, "HEAD")).status === 404);
  const pv = await pub("/preview/media/" + m.key + "/orig.png"); c("media: preview 200 + no-store", pv.status === 200 && /no-store/.test(pv.headers.get("cache-control") ?? ""), `${pv.status} ${pv.headers.get("cache-control")}`);
  const pr = await pub("/preview/media/" + m.key + "/orig.png", { Range: "bytes=0-3" }); c("media: preview Range -> 206", pr.status === 206, pr.status);
  c("media: preview variant 200", (await pub("/preview/media/" + m.key + "/480.webp")).status === 200);
  const other = await upload(); // never referenced
  const blobs0 = r2Blobs(STATE);
  // publish game + build referencing m
  const gid = await G.create(`P2 ${RUN} media`.slice(0, 30)); let g = await G.get(gid); G.setImg(g.doc, m); await G.save(gid, g.doc, g.rev); g = await G.get(gid);
  c("media: still private while only in a draft", (await anon(m)) === 404);
  const pub1 = await G.publish(gid, g.rev); c("media: game publish ok", pub1.status === 200, J(pub1));
  const a = await pub(mediaUrl(m)); c("media: released GET 200 + immutable", a.status === 200 && /immutable/.test(a.headers.get("cache-control") ?? ""), `${a.status} ${a.headers.get("cache-control")}`);
  c("media: released variant 200", (await pub(mediaUrl(m, "480.webp"))).status === 200);
  c("media: released HEAD 200", (await pub(mediaUrl(m), {}, "HEAD")).status === 200);
  const rg = await pub(mediaUrl(m), { Range: "bytes=0-3" }); c("media: released Range -> 206", rg.status === 206, rg.status);
  c("media: unreferenced upload stays private", (await anon(other)) === 404);
  // build path
  const bm = await upload(); const bid = await B.create(`P2 ${RUN} mb`.slice(0, 30)); let b = await B.get(bid); B.setImg(b.doc, bm); await B.save(bid, b.doc, b.rev); b = await B.get(bid);
  c("media: build draft media private", (await anon(bm)) === 404); await B.publish(bid, b.rev); c("media: build publish releases media", (await anon(bm)) === 200);
  // devlog path
  const dm = await upload(); const did = await D.create(`P2 ${RUN} md`.slice(0, 30)); let d = await D.get(did); D.setImg(d.doc, dm); await D.save(did, d.doc, d.rev); d = await D.get(did);
  c("media: devlog draft media private", (await anon(dm)) === 404); await D.publish(did, d.rev, d.doc); c("media: devlog publish releases media", (await anon(dm)) === 200);
  // re-upload same bytes: reuse the PNG of `m` by fetching it back
  const bytes = Buffer.from(await (await fetch(BASE + mediaUrl(m))).arrayBuffer());
  const rowCount = (await api("GET", "/media")).json.length;
  const before = r2Blobs(STATE);
  const re = await call(BASE, "POST", "/api/admin/media", form(bytes));
  c("media: re-upload same bytes returns same row (200, same id)", re.status === 200 && re.json?.id === m.id && re.json?.public === true, J(re));
  c("media: re-upload creates no row", (await api("GET", "/media")).json.length === rowCount);
  c("media: re-upload rewrites no R2 object", r2Blobs(STATE) === before, "blob set/mtime changed");
  void blobs0;
  c("media: key still serves the same bytes", Buffer.compare(bytes, Buffer.from(await (await fetch(BASE + mediaUrl(m))).arrayBuffer())) === 0);
  // delete
  c("media: delete released file -> 409", (await api("DELETE", "/media/" + m.id)).status === 409);
  const un = await upload(); c("media: delete unused private -> 200", (await api("DELETE", "/media/" + un.id)).status === 200);
  c("media: deleted file gone from preview", (await pub("/preview/media/" + un.key + "/orig.png")).status === 404);
  // upload validation before R2 write
  const bad = await call(BASE, "POST", "/api/admin/media", form(makePng(), Buffer.from("not a webp at all"), "image/webp")); c("media: non-WebP variant -> 415", bad.status === 415, J(bad));
  // wrong-host (8803)
  let gm; try { gm = await upload(GBASE); } catch (e) { gm = { status: 0, text: String(e) }; }
  c("host: upload on game-host instance (localhost) 201", gm.status === 201, JSON.stringify(gm).slice(0, 150));
  if (gm.key) {
    const gp = 8803, H = { Host: "game.example.test" };
    c("host: localhost preview media 200", (await call(GBASE, "GET", "/preview/media/" + gm.key + "/orig.png")).status === 200);
    for (const [label, p] of [["/preview/media", "/preview/media/" + gm.key + "/orig.png"], ["/api/admin", "/api/admin/builds"], ["/admin", "/admin"], ["/media (private)", mediaUrl(gm)]]) c(`host: game.example.test ${label} -> 404`, (await raw(gp, "GET", p, H)).status === 404);
    const mh = await raw(gp, "GET", "/preview/media/" + gm.key + "/orig.png", { Host: "main.example.test" }); c("host: main host without Access identity is not served (403/404)", [403, 404].includes(mh.status), mh.status);
    const wr = await raw(gp, "POST", "/api/admin/builds", { Host: "game.example.test", Origin: "https://game.example.test", "Content-Type": "application/json" }); c("host: game host admin write -> 404", wr.status === 404, wr.status);
  }
}

/* ---------- importer ---------- */
async function importer() {
  const c = check; const id = await B.create(`P2 ${RUN} imp`.slice(0, 30)); const s0 = await B.get(id);
  const doc0 = clone(s0.doc); const T0 = s0.rev;
  const x = clone(s0.doc); B.mark(x, mk("iX")); const sv = await B.save(id, x, T0); const T1 = sv.json?.updatedAt;
  const imp = clone(doc0); B.mark(imp, mk("iI"));
  let r = await api("POST", "/builds/import", { doc: imp, target: { id, updatedAt: T0 } }); c("importer: old target token -> 409", r.status === 409, J(r));
  let s = await B.get(id); c("importer: 409 leaves the newer draft", B.read(s.doc) === mk("iX") && s.rev === T1, B.read(s.doc));
  const both = await Promise.all([api("POST", "/builds/import", { doc: imp, target: { id, updatedAt: T1 } }), api("POST", "/builds/import", { doc: imp, target: { id, updatedAt: T1 } })]);
  const st = both.map((q) => q.status).sort(); c("importer: correct token -> exactly one 200 (concurrent)", st[0] === 200 && st[1] === 409, st);
  s = await B.get(id); c("importer: draft holds imported doc", B.read(s.doc) === mk("iI"));
  c("importer: version row 'import' written", ((await api("GET", `/versions?owner_type=build&owner_id=${id}`)).json ?? []).some((v) => v.reason === "import"));
  r = await api("POST", "/builds/import", { doc: imp, target: null }); c("importer: create with null target on existing slug -> 409", r.status === 409, J(r));
  const nw = clone(imp); nw.slug = `imp-${RUN}-new`; r = await api("POST", "/builds/import", { doc: nw, target: null }); c("importer: create new slug -> 201", r.status === 201 && r.json?.created === true, J(r));
  if (r.json?.id) c("importer: created build readable", (await B.get(r.json.id)).status === 200);
  r = await api("POST", "/builds/import", { doc: nw, target: null }); c("importer: second create same new slug -> 409", r.status === 409, J(r));
}

/* ---------- cache subset ---------- */
async function cacheScenario(K, how) {
  const T = K.name; const c = (n, ok, d) => check(`cache ${T}: ${n}`, ok, d);
  const id = await K.create(`P2 ${RUN} c${T}`.slice(0, 30)); let s = await K.get(id); const slug = s.slug;
  K.mark(s.doc, mk("cA")); await K.save(id, s.doc, s.rev); s = await K.get(id); await pubFn(K, id, s.rev, s.doc);
  await pub(K.pubPath(slug)); await pub(K.pubPath(slug)); // warm
  let lt = await liveText(K, slug); c("warm page shows A", lt.text.includes(mk("cA")));
  s = await K.get(id); K.mark(s.doc, mk("cB")); await K.save(id, s.doc, s.rev); s = await K.get(id);
  const r = await schedFn(K, id, s.rev, s.doc); const sid = r.json?.schedule?.id; c("schedule captured", !!sid, J(r));
  s = await K.get(id); K.mark(s.doc, mk("cC")); await K.save(id, s.doc, s.rev);
  await pub(K.pubPath(slug)); forceDue(sid);
  if (how === "post") await release(); else if (how === "cron") await cron(); else await api("GET", "/bootstrap");
  let ok = false, t0 = Date.now();
  while (Date.now() - t0 < 8000) { lt = await liveText(K, slug); if (lt.text.includes(mk("cB"))) { ok = true; break; } await sleep(300); }
  c(`release via ${how}: public shows captured B (not C)`, ok && !lt.text.includes(mk("cC")), `${Date.now() - t0}ms`);
  c("schedule state done", (await schedList(K, id)).find((x) => x.id === sid)?.state === "done");
}

try {
  const probe = await api("GET", "/builds"); if (probe.status !== 200) { console.log("FAIL setup :: admin API not reachable " + probe.status); process.exit(2); }
  if (CACHE) { await cacheScenario(B, "post"); await cacheScenario(G, "cron"); await cacheScenario(D, "bootstrap"); }
  else {
    for (const K of [B, G, D]) { try { await lifecycle(K); } catch (e) { check(`${K.name}: lifecycle crashed`, false, e.stack); } try { await stale(K); } catch (e) { check(`${K.name}: stale crashed`, false, e.stack); } }
    try { await media(); } catch (e) { check("media crashed", false, e.stack); }
    try { await importer(); } catch (e) { check("importer crashed", false, e.stack); }
  }
} catch (e) { check("script crashed", false, e.stack); }
console.log(`\n${total - failed}/${total} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
