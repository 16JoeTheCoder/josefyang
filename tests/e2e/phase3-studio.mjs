// Phase 3 verifier: Studio server contracts over real HTTP against `wrangler dev` (local D1/R2 via miniflare).
// Usage (repo root, after `npm run build`, local D1 migrated + seeded):
//   npx wrangler dev -c dist/server/wrangler.json --port 8801 --inspector-port 9701 --persist-to .wrangler/state-a --var DEV_ADMIN_BYPASS:1 --var CACHE_PAGES:0 --var GAME_HOST:
//   node tests/e2e/phase3-studio.mjs          (BASE overrides http://localhost:8801)
// Node built-ins only. Covers: dashboard + bootstrap parts, two-tab Release Review stale proof, schedule capture kept
// after autosave, staged media privacy, import leases (cancel + commit), section import insert/replace/stale,
// duplicate project/post, guarded one-use replacement, sitemap/robots/seo/analytics.
import fs from "node:fs";
import zlib from "node:zlib";

const BASE = process.env.BASE ?? "http://localhost:8801";
const ROOT = new URL("../../", import.meta.url).pathname;
const RUN = Math.random().toString(36).slice(2, 7);
let failed = 0, total = 0;
const check = (name, ok, detail = "") => { total++; if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : " :: " + String(detail).slice(0, 300)}`); return ok; };
async function call(method, p, body) {
  const headers = { Origin: BASE };
  let b;
  if (body instanceof FormData) b = body;
  else if (body !== undefined) { headers["Content-Type"] = "application/json"; b = JSON.stringify(body); }
  const res = await fetch(BASE + p, { method, headers, body: b, redirect: "manual" });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text, headers: res.headers };
}
const api = (m, p, b) => call(m, "/api/admin" + p, b);
const J = (r) => `${r.status} ${r.text.slice(0, 200)}`;

function crc32(buf) { let c = 0xffffffff; for (const x of buf) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; } return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data) { const t = Buffer.from(type); const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, crc]); }
function png() {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(2, 0); ihdr.writeUInt32BE(2, 4); ihdr[8] = 8; ihdr[9] = 2;
  const rows = Buffer.concat([0, 1].map(() => Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: 6 }, () => Math.floor(Math.random() * 256)))])));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}
const WEBP = fs.readFileSync(ROOT + "public/granite.webp");
async function upload(lease, bytes = png()) {
  const fd = new FormData();
  fd.append("original", new Blob([bytes], { type: "image/png" }), `p3-${RUN}.png`);
  fd.append("w480", new Blob([WEBP], { type: "image/webp" }), "t.webp");
  fd.append("width", "2"); fd.append("height", "2");
  if (lease) fd.append("lease", lease);
  return (await api("POST", "/media", fd)).json;
}
const img = (m, mode = "fill") => ({ mediaId: m.id, key: m.key, widths: m.widths, original: m.original, focal: { x: 0.3, y: 0.7 }, zoom: 1.2, mode, alt: "Alt " + RUN });
const getBuild = async (id) => (await api("GET", "/builds/" + id)).json;
const docOf = (b) => ({ slug: b.slug, meta: b.meta, sections: b.sections });

try {
  /* dashboard + bootstrap parts */
  const d = await api("GET", "/dashboard");
  check("dashboard 200 with counts, wip, upcoming, recent", d.status === 200 && d.json.counts && Array.isArray(d.json.wip) && d.json.recent.length <= 8, J(d));
  const parts = await api("GET", "/bootstrap?parts=builds");
  check("bootstrap?parts=builds returns only builds", parts.status === 200 && Object.keys(parts.json).join() === "builds", Object.keys(parts.json ?? {}).join());
  const sum = await api("GET", "/builds?view=summary");
  check("builds summary has no sections", sum.status === 200 && sum.json.every((b) => !("sections" in b)), J(sum));
  const dsum = await api("GET", "/devlog?view=summary&limit=2");
  check("devlog summary has no bodies and honours limit", dsum.status === 200 && dsum.json.length <= 2 && dsum.json.every((e) => !("blocks" in e) && !("body" in e)), J(dsum));

  /* two-tab Release Review */
  const created = await api("POST", "/builds", { title: `P3 review ${RUN}` });
  const id = created.json.id;
  let b = await getBuild(id);
  b.meta.summary.value = "Version A, reviewed in tab A.";
  b.meta.selectorImage = { ...img(await upload()), alt: "" };
  let s = await api("PATCH", "/builds/" + id, { doc: docOf(b), updatedAt: b.updatedAt });
  const reviewA = await api("GET", `/builds/${id}/review`);
  check("review returns the saved revision and destinations", reviewA.status === 200 && reviewA.json.revision === s.json.updatedAt && reviewA.json.destinations.some((x) => x.url.endsWith(`/builds/${b.slug}`)), J(reviewA));
  check("review lists blockers (image without alt text)", reviewA.json.blocking.length > 0, J(reviewA));
  // Make it publishable: clear placeholder meta, then review again.
  b = await getBuild(id);
  b.meta.selectorImage.alt = "Alt " + RUN;
  Object.assign(b.meta, { year: { value: "2026" }, built: { value: "Dec 2026" }, madeWith: { value: "Preact" }, summary: { value: "Version A, reviewed in tab A." } });
  s = await api("PATCH", "/builds/" + id, { doc: docOf(b), updatedAt: b.updatedAt });
  const rA = (await api("GET", `/builds/${id}/review`)).json;
  // Tab B saves after A's review.
  b = await getBuild(id);
  b.meta.summary.value = "Version B, saved in tab B.";
  const sB = await api("PATCH", "/builds/" + id, { doc: docOf(b), updatedAt: b.updatedAt });
  check("tab B saves", sB.status === 200, J(sB));
  const stale = await api("POST", `/builds/${id}/publish`, { updatedAt: rA.revision });
  check("confirming A's stale review is rejected (409)", stale.status === 409, J(stale));
  const afterStale = await getBuild(id);
  check("nothing went live after the stale confirm", afterStale.publishedAt === null && afterStale.meta.summary.value === "Version B, saved in tab B.", JSON.stringify({ p: afterStale.publishedAt }));
  const staleSched = await api("POST", `/builds/${id}/schedule`, { runAt: new Date(Date.now() + 86_400_000).toISOString(), tz: "Asia/Jakarta", updatedAt: rA.revision });
  const schedRows = await api("GET", `/schedules?owner_type=build&owner_id=${id}`);
  check("stale schedule confirm rejected and no schedule created", staleSched.status === 409 && !schedRows.json.some((x) => x.state === "pending"), J(staleSched));
  const rB = (await api("GET", `/builds/${id}/review`)).json;
  const blockers = rB.blocking.map((p) => p.label).join("; ");
  if (rB.blocking.length) console.log("NOTE blockers on the fresh project:", blockers);
  if (!rB.blocking.length) {
    const ok = await api("POST", `/builds/${id}/publish`, { updatedAt: rB.revision });
    check("reviewing again and confirming publishes", ok.status === 200, J(ok));
    const live = await call("GET", `/builds/${b.slug}`);
    check("live page shows version B", live.status === 200 && live.text.includes("Version B"), live.status);
  }

  /* schedule capture survives a later autosave */
  b = await getBuild(id);
  b.meta.summary.value = "Scheduled version S.";
  s = await api("PATCH", "/builds/" + id, { doc: docOf(b), updatedAt: b.updatedAt });
  const rS = (await api("GET", `/builds/${id}/review`)).json;
  const sched = await api("POST", `/builds/${id}/schedule`, { runAt: new Date(Date.now() + 2 * 86_400_000).toISOString(), tz: "Asia/Jakarta", updatedAt: rS.revision });
  check("schedule of the reviewed revision is captured", sched.status === 201 && sched.json.schedule.draftRev === rS.revision, J(sched));
  b = await getBuild(id);
  b.meta.summary.value = "Edited after scheduling.";
  await api("PATCH", "/builds/" + id, { doc: docOf(b), updatedAt: b.updatedAt });
  const rows = (await api("GET", `/schedules?owner_type=build&owner_id=${id}`)).json;
  const pend = rows.find((x) => x.state === "pending");
  check("captured schedule keeps its revision after a later autosave", pend && pend.draftRev === rS.revision, JSON.stringify(pend));
  if (pend) await api("DELETE", `/schedules/${pend.id}`);

  /* staged media privacy */
  const m = await upload();
  const anon = await call("GET", `/media/${m.key}/${m.original}`);
  const prev = await call("GET", `/preview/media/${m.key}/${m.original}`);
  check("new upload is private: /media 404, /preview/media 200 no-store", anon.status === 404 && prev.status === 200 && /no-store/.test(prev.headers.get("cache-control") ?? ""), `${anon.status} ${prev.status}`);

  /* import leases: cancel */
  const lease1 = `lease-${RUN}-cancel`;
  const l1 = await upload(lease1);
  let ls = (await api("GET", `/media/leases/${lease1}`)).json;
  check("leased upload is pending", ls.pending === 1, JSON.stringify(ls));
  const page = (await api("GET", `/media?page=1&limit=60&q=${encodeURIComponent(l1.name)}`)).json;
  check("pending leased upload hidden from the library", !page.items.some((x) => x.id === l1.id), JSON.stringify(page.items.map((x) => x.id)));
  const cancel = await api("DELETE", `/media/leases/${lease1}`);
  check("cancel deletes the uncommitted upload", cancel.status === 200 && cancel.json.deleted === 1 && cancel.json.total === 0, J(cancel));
  const gone = await call("GET", `/preview/media/${l1.key}/${l1.original}`);
  check("canceled upload is no longer served", gone.status === 404, gone.status);

  /* the same bytes claimed by two imports: canceling the first keeps the file for the second (D46) */
  const same = png();
  const la = `lease-${RUN}-a`, lb = `lease-${RUN}-b`;
  const ua = await upload(la, same);
  const ub = await upload(lb, same);
  await api("DELETE", `/media/leases/${la}`);
  const still = await call("GET", `/preview/media/${ub.key}/${ub.original}`);
  check("canceling one import keeps a file another upload also claimed", ua.id === ub.id && still.status === 200, `${ua.id} ${ub.id} ${still.status}`);

  /* section import with a lease: insert, replace, stale */
  const lease2 = `lease-${RUN}-commit`;
  const l2 = await upload(lease2);
  b = await getBuild(id);
  const before = b.sections.map((x) => x.sectionId);
  const ins = await api("POST", `/builds/${id}/sections/import`, { section: { moduleId: "showcase-intro", content: {} }, mode: "insert", afterSectionId: before[0], updatedAt: b.updatedAt, lease: lease2 });
  check("section insert commits", ins.status === 200 && ins.json.sectionId, J(ins));
  b = await getBuild(id);
  const after = b.sections.map((x) => x.sectionId);
  check("insert lands after the chosen section and keeps others", after[1] === ins.json.sectionId && before.every((x) => after.includes(x)) && after.length === before.length + 1, after.join());
  ls = (await api("GET", `/media/leases/${lease2}`)).json;
  check("commit marks the lease committed", ls.committed === 1 && ls.pending === 0, JSON.stringify(ls));
  const fields = (await api("GET", `/builds/${id}`)).json.sections.find((x) => x.sectionId === ins.json.sectionId);
  const imgKey = Object.entries(fields.content).find(([, v]) => v && typeof v === "object" && "mediaId" in v)?.[0];
  if (imgKey) {
    const rep = await api("POST", `/builds/${id}/sections/import`, { section: { moduleId: "showcase-intro", content: { [imgKey]: img(l2) } }, mode: "replace", targetSectionId: ins.json.sectionId, updatedAt: b.updatedAt });
    check("section replace keeps the stable id", rep.status === 200 && rep.json.sectionId === ins.json.sectionId, J(rep));
    const b2 = await getBuild(id);
    check("replace changed only that section", b2.sections.map((x) => x.sectionId).join() === after.join() && b2.sections.find((x) => x.sectionId === ins.json.sectionId).content[imgKey].mediaId === l2.id, "");
    const staleImp = await api("POST", `/builds/${id}/sections/import`, { section: { moduleId: "showcase-intro", content: {} }, mode: "insert", updatedAt: b.updatedAt });
    check("section import against an old revision is rejected", staleImp.status === 409, J(staleImp));
  }
  const wrongMod = await api("POST", `/builds/${id}/sections/import`, { section: { moduleId: "home-hero", content: {} }, mode: "insert", updatedAt: (await getBuild(id)).updatedAt });
  check("module not allowed on project pages is refused", wrongMod.status === 422, J(wrongMod));
  const liveNow = await call("GET", `/builds/${b.slug}`);
  check("live page unchanged by draft section imports", liveNow.status !== 200 || !liveNow.text.includes(l2.key), liveNow.status);

  /* duplicates */
  const dup = await api("POST", `/builds/${id}/duplicate`, {});
  const dupB = dup.status === 201 ? await getBuild(dup.json.id) : null;
  check("duplicate project is a new unfeatured draft", dupB && dupB.publishedAt === null && dupB.slug !== b.slug && dupB.meta.featured === false && dupB.sections.length === after.length, J(dup));
  const post = await api("POST", "/devlog", { title: `P3 post ${RUN}` });
  const dupP = await api("POST", `/devlog/${post.json.id}/duplicate`, {});
  const posts = (await api("GET", "/devlog?view=summary")).json;
  check("duplicate post is a draft copy", dupP.status === 201 && posts.find((x) => x.id === dupP.json.id)?.status === "draft", J(dupP));
  const one = await api("GET", `/devlog/${post.json.id}`);
  check("GET devlog/:id returns the full post", one.status === 200 && "blocks" in one.json, J(one));

  /* guarded one-use replacement */
  const rep1 = await upload();
  const cur = await getBuild(dup.json.id);
  const uses = (await api("GET", `/media/${cur.meta.selectorImage.mediaId}/uses`)).json;
  const use = uses.uses.find((u) => u.ownerId === dup.json.id && u.group === "draft" && u.fieldPath === "meta.selectorImage");
  check("uses lists the duplicate's draft use with its revision", use && use.updatedAt === cur.updatedAt, JSON.stringify(uses.uses.slice(0, 3)));
  const r1 = await api("POST", `/media/${cur.meta.selectorImage.mediaId}/replace`, { withId: rep1.id, uses: [{ owner_type: "build", owner_id: dup.json.id, field_path: "meta.selectorImage", updatedAt: cur.updatedAt }] });
  const curAfter = await getBuild(dup.json.id);
  check("one-use replacement ok, keeps alt and crop", r1.status === 200 && r1.json.results[0].status === "ok" && curAfter.meta.selectorImage.mediaId === rep1.id && curAfter.meta.selectorImage.zoom === 1.2, J(r1));
  const r2 = await api("POST", `/media/${rep1.id}/replace`, { withId: m.id, uses: [{ owner_type: "build", owner_id: dup.json.id, field_path: "meta.selectorImage", updatedAt: cur.updatedAt }] });
  check("replacement with a stale revision reports a conflict", r2.status === 200 && r2.json.results[0].status === "conflict", J(r2));

  /* settings publish (page SEO override goes live; regression for the upsert guard bug, D45) */
  const st = (await api("GET", "/settings")).json;
  const ps = { ...st.pageSeo.value, aboutTitle: { value: `About Josef ${RUN}` } };
  const sv = await api("PATCH", "/settings/pageSeo", { value: ps, updatedAt: st.pageSeo.updatedAt });
  const pubS = await api("POST", "/settings/publish", {});
  const about = await call("GET", "/about");
  check("settings publish makes a page title override live", sv.status === 200 && pubS.status === 200 && about.text.includes(`<title>About Josef ${RUN}</title>`), `${J(pubS)} ${about.text.match(/<title>[^<]*/)?.[0]}`);
  const nav = await call("GET", "/");
  check("other published settings stay intact after publish", nav.status === 200 && nav.text.includes(st.site.value.logo.value), nav.status);

  /* sitemap, robots, seo, analytics */
  const sm = await call("GET", "/sitemap.xml");
  check("sitemap lists live projects only", sm.status === 200 && !sm.text.includes(`/builds/${dupB?.slug}<`), sm.status);
  const rb = await call("GET", "/robots.txt");
  check("robots disallows private lanes and names the sitemap", rb.status === 200 && rb.text.includes("Disallow: /admin") && rb.text.includes("Sitemap: "), rb.text);
  const seo = await api("GET", "/seo");
  check("seo report lists pages, projects, posts and games", seo.status === 200 && ["page", "build", "devlog", "game"].every((k) => seo.json.rows.some((r) => r.kind === k)), J(seo));
  const an = await api("GET", "/analytics");
  check("analytics separates traffic and search, native unconfigured", an.status === 200 && an.json.reports.some((r) => r.kind === "traffic") && an.json.reports.some((r) => r.kind === "search") && an.json.native.configured === false, J(an));
  const prevNoindex = await call("GET", `/preview/builds/${b.slug}`);
  check("previews are noindex", /noindex/.test(prevNoindex.headers.get("x-robots-tag") ?? ""), prevNoindex.headers.get("x-robots-tag"));
} catch (e) {
  check("script crashed", false, e.stack);
}
console.log(`\n${total - failed}/${total} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
