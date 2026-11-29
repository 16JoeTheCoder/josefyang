/**
 * Local consumer fixture for josefyang-catalog/1 (Phase 2 verification). Stands in for the player catalog:
 * a tiny Node HTTP server that renders a catalog page ONLY through docs/catalog-client.mjs.
 *   node tests/consumer/fixture.mjs --provider http://localhost:8811 --port 8813 [--ttl 60000] [--hard 180000]
 * Routes: GET / (HTML), GET /state (JSON the driver asserts on), GET /game/<slug> (detail state),
 *         POST /__clock?add=<ms> (move the simulated clock; the adapter's `now` option), GET /__clock.
 * Each process owns one createCatalogClient, so two processes = two independently warmed consumers.
 */
import http from "node:http";
import { createCatalogClient } from "../../docs/catalog-client.mjs";

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const provider = arg("provider", "http://localhost:8811");
const port = Number(arg("port", 8813));
const ttl = Number(arg("ttl", 60000)), hardBound = Number(arg("hard", 180000));
let offset = 0;
const client = createCatalogClient({ base: provider, ttl, hardBound, now: () => Date.now() + offset });
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const card = (g) => `<li data-id="${esc(g.id)}" data-slug="${esc(g.slug)}"><a href="/game/${esc(g.slug)}">${esc(g.title)}</a> <em>${esc(g.status)}</em>${g.launchUrl ? ` <a class="play" href="${esc(g.launchUrl)}">${esc(g.playLabel)}</a>` : ""}${g.cover ? `<img src="${esc(g.cover.src)}" alt="${esc(g.cover.alt)}">` : ""}</li>`;

async function view() {
  const r = await client.list();
  if (r.state === "unavailable") return { state: "unavailable", error: r.error, slugs: [] };
  const d = r.data, byId = new Map(d.items.map((g) => [g.id, g]));
  const layout = client.legacyLayout(d);
  return { state: r.state, source: r.source, age: r.age, count: d.items.length, lead: layout.lead?.slug ?? null, grid: layout.grid.map((g) => g.slug),
    order: d.order.map((id) => byId.get(id)?.slug), ranked: client.ranked(d).map((g) => g.slug), items: d.items, error: r.error };
}

http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://x");
  const send = (code, type, body) => { res.writeHead(code, { "Content-Type": type }); res.end(body); };
  try {
    if (u.pathname === "/__clock") { if (req.method === "POST") offset += Number(u.searchParams.get("add") ?? 0); return send(200, "application/json", JSON.stringify({ offset })); }
    if (u.pathname === "/state") return send(200, "application/json", JSON.stringify(await view()));
    if (u.pathname.startsWith("/game/")) { const r = await client.detail(decodeURIComponent(u.pathname.slice(6))); return send(r.state === "missing" ? 404 : 200, "application/json", JSON.stringify(r)); }
    const v = await view();
    if (v.state === "unavailable") return send(503, "text/html; charset=utf-8", `<!doctype html><title>Games</title><p data-state="unavailable">The game catalog is temporarily unavailable.</p>`);
    const bySlug = new Map(v.items.map((g) => [g.slug, g]));
    send(200, "text/html; charset=utf-8", `<!doctype html><meta charset="utf-8"><title>Consumer fixture</title><main data-state="${v.state}">
${v.count === 0 ? `<p data-empty>No games yet.</p>` : `<section id="lead">${v.lead ? card(bySlug.get(v.lead)) : ""}</section><ol id="grid">${v.grid.map((s) => card(bySlug.get(s))).join("")}</ol>`}</main>`);
  } catch (e) { send(500, "text/plain", String(e)); }
}).listen(port, () => console.log(`consumer fixture on :${port} -> ${provider}`));
