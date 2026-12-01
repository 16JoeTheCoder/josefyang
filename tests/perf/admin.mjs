// Admin cold/warm load sample: compressed JS, total transfer, request count, API calls and chunk names.
// Usage (repo root, a built Worker running with DEV_ADMIN_BYPASS=1):
//   node tests/perf/admin.mjs http://localhost:8788 out.json [hash-route]
// Compressed sizes are measured by Brotli-compressing each served JS body locally (wrangler dev serves uncompressed).
import { createRequire } from "node:module";
import { execSync } from "node:child_process";
const require = createRequire(execSync("npm root -g").toString().trim() + "/");
const { chromium } = require("playwright");
import zlib from "node:zlib";
import fs from "node:fs";

const base = process.argv[2] ?? "http://localhost:8788";
const out = process.argv[3];
const route = process.argv[4] ?? "";
const browser = await chromium.launch();

async function sample(warm) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  if (warm) { await page.goto(base + "/admin" + route, { waitUntil: "networkidle" }); }
  const reqs = [];
  page.on("response", async (res) => {
    const url = res.url();
    if (!url.startsWith(base)) return;
    let body = Buffer.alloc(0);
    try { body = await res.body(); } catch { /* redirects */ }
    reqs.push({ url: url.slice(base.length), status: res.status(), type: res.request().resourceType(), raw: body.length, br: zlib.brotliCompressSync(body).length, fromCache: res.fromServiceWorker() });
  });
  const t0 = Date.now();
  await page.goto(base + "/admin" + route, { waitUntil: "networkidle" });
  await page.waitForSelector(".admin-shell, .dash", { timeout: 15000 }).catch(() => {});
  const ms = Date.now() - t0;
  await ctx.close();
  const js = reqs.filter((r) => r.type === "script" || r.url.endsWith(".js"));
  const api = reqs.filter((r) => r.url.startsWith("/api/"));
  return { warm, ms, requests: reqs.length, jsCount: js.length, jsRaw: js.reduce((a, r) => a + r.raw, 0), jsBr: js.reduce((a, r) => a + r.br, 0), totalBr: reqs.reduce((a, r) => a + r.br, 0), api: api.map((r) => ({ url: r.url, br: r.br })), scripts: js.map((r) => ({ url: r.url, raw: r.raw, br: r.br })) };
}

const result = { base, route, at: new Date().toISOString(), cold: await sample(false), warmReload: await sample(true) };
await browser.close();
console.log(JSON.stringify({ cold: { ms: result.cold.ms, requests: result.cold.requests, jsBr: result.cold.jsBr, jsRaw: result.cold.jsRaw, totalBr: result.cold.totalBr, api: result.cold.api }, warm: { requests: result.warmReload.requests, jsBr: result.warmReload.jsBr } }, null, 1));
if (out) fs.writeFileSync(out, JSON.stringify(result, null, 1));
