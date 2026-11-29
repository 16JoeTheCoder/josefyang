/**
 * Serves R2 objects (media.josefyang.com is not configured; MEDIA_BASE_URL must stay empty for the privacy contract).
 *
 * Phase 2 private media: access is decided before any R2 read, Range, 304 or cache header.
 * - /media/<key>: released assets only (media.public_at set by a guarded publish, or a released CV in public_files).
 *   Content-hashed and immutable: cached for a year.
 * - /preview/media/<key>: the middleware verified an admin on the main host (or localhost) and set draft mode, so any
 *   known asset is served, marked private and no-store.
 * Anything else is a plain 404 (same answer as a missing object, so staged keys are not confirmed to strangers).
 */
import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";

/** Released is permanent, so positive answers can be remembered for the isolate's lifetime. */
const released = new Set<string>();

async function access(key: string, draft: boolean): Promise<"public" | "private" | null> {
  const prefix = key.startsWith("cv/") ? key : key.split("/").slice(0, 2).join("/");
  if (released.has(prefix)) return "public";
  if (key.startsWith("cv/")) {
    const row = await env.DB.prepare("SELECT 1 AS ok FROM public_files WHERE key = ?").bind(key).first();
    if (row) { released.add(prefix); return "public"; }
    return draft ? "private" : null;
  }
  const row = await env.DB.prepare("SELECT public_at FROM media WHERE key_prefix = ? LIMIT 1").bind(prefix).first<{ public_at: number | null }>();
  if (!row) return null; // no row: an unfinished or orphaned upload, never served
  if (row.public_at != null) { released.add(prefix); return "public"; }
  return draft ? "private" : null;
}

const notFound = () => new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" } });

export const GET: APIRoute = async ({ params, request, locals }) => {
  // After the /preview rewrite the rest param can be empty: read the key from the URL path as well.
  const key = params.key || new URL(request.url).pathname.replace(/^\/(preview\/)?media\//, "");
  if (!/^(m|cv)\/[a-z0-9]+\/[\w.-]+$/.test(key)) return notFound();
  const level = await access(key, locals.mode === "draft");
  if (!level) return notFound();
  const cache = level === "public" ? "public, max-age=31536000, immutable" : "private, no-store";
  // Range requests (Safari/iOS will not play video without them).
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("Range") ?? "");
  // An invalid spec (last < first) is ignored and the full body is sent (RFC 9110 §14.2).
  if (range && (range[1] || range[2]) && !(range[1] && range[2] && Number(range[1]) > Number(range[2]))) {
    const head = await env.MEDIA.head(key);
    if (!head) return notFound();
    const size = head.size;
    let start: number, end: number;
    if (range[1] === "") { const n = Math.min(Number(range[2]), size); start = size - n; end = size - 1; }
    else { start = Number(range[1]); end = range[2] === "" ? size - 1 : Math.min(Number(range[2]), size - 1); }
    const h = new Headers();
    head.writeHttpMetadata(h);
    h.set("etag", head.httpEtag);
    h.set("Cache-Control", cache);
    h.set("Accept-Ranges", "bytes");
    if (start >= size || size === 0) { h.set("Content-Range", `bytes */${size}`); return new Response(null, { status: 416, headers: h }); }
    const part = await env.MEDIA.get(key, { range: { offset: start, length: end - start + 1 } });
    if (!part || !("body" in part) || !part.body) return notFound();
    h.set("Content-Range", `bytes ${start}-${end}/${size}`);
    h.set("Content-Length", String(end - start + 1));
    return new Response(part.body, { status: 206, headers: h });
  }
  const obj = await env.MEDIA.get(key, { onlyIf: request.headers });
  if (!obj) return notFound();
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set("etag", obj.httpEtag);
  headers.set("Accept-Ranges", "bytes");
  headers.set("Cache-Control", cache);
  if (!("body" in obj) || !obj.body) return new Response(null, { status: 304, headers });
  return new Response(obj.body, { headers });
};

export const HEAD: APIRoute = async (ctx) => {
  const res = await GET(ctx);
  return new Response(null, { status: res.status, headers: res.headers });
};
