/** Published catalog summary (josefyang-catalog/1). Read-only; see docs/CATALOG-CONTRACT.md. */
import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { CATALOG_LIMIT, CATALOG_MAX_AGE, catalogList, etagFor } from "../../../../../core/catalog";
import { mediaBase } from "../../../../../core/media";
import { cors, jsonError } from "../../../../../core/public-api";

export const catalogEnv = (url: URL) => {
  const siteOrigin = (env.SITE_URL || url.origin).replace(/\/$/, "");
  return { siteOrigin, apiOrigin: url.origin, gameHost: env.GAME_HOST || undefined, mediaBase: env.MEDIA_BASE_URL ? mediaBase(env.MEDIA_BASE_URL) : `${siteOrigin}/media` };
};

export async function respond(request: Request, data: unknown): Promise<Response> {
  const etag = await etagFor(data);
  const headers = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": `public, max-age=${CATALOG_MAX_AGE}`, ETag: etag, ...cors(request) };
  const inm = request.headers.get("If-None-Match");
  if (inm && inm.split(",").map((s) => s.trim()).includes(etag)) return new Response(null, { status: 304, headers });
  return new Response(JSON.stringify({ ...(data as object), generatedAt: new Date().toISOString() }), { headers });
}

const notAllowed: APIRoute = ({ request }) => jsonError(request, 405, "method not allowed", { Allow: "GET, OPTIONS" });
export const POST = notAllowed;
export const PUT = notAllowed;
export const PATCH = notAllowed;
export const DELETE = notAllowed;
export const OPTIONS: APIRoute = ({ request }) => new Response(null, { status: 204, headers: cors(request) });

export const GET: APIRoute = async ({ request, url }) => {
  const raw = url.searchParams.get("limit");
  const limit = raw === null ? CATALOG_LIMIT : Number(raw);
  if (!Number.isInteger(limit) || limit < 1 || limit > CATALOG_LIMIT) return jsonError(request, 400, `limit must be 1–${CATALOG_LIMIT}`);
  return respond(request, await catalogList(env.DB, catalogEnv(url), limit));
};
