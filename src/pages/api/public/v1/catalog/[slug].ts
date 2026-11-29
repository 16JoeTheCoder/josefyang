/** Published catalog detail (josefyang-catalog/1). Old slugs of renamed games 301 to the current detail URL. */
import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { catalogDetail } from "../../../../../core/catalog";
import { resolveAlias } from "../../../../../core/guard";
import { cors, jsonError } from "../../../../../core/public-api";
import { catalogEnv, respond } from "./index";

const notAllowed: APIRoute = ({ request }) => jsonError(request, 405, "method not allowed", { Allow: "GET, OPTIONS" });
export const POST = notAllowed;
export const PUT = notAllowed;
export const PATCH = notAllowed;
export const DELETE = notAllowed;
export const OPTIONS: APIRoute = ({ request }) => new Response(null, { status: 204, headers: cors(request) });

export const GET: APIRoute = async ({ request, url, params }) => {
  const slug = params.slug ?? "";
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 60) return jsonError(request, 400, "Bad slug");
  const game = await catalogDetail(env.DB, catalogEnv(url), slug);
  if (game) return respond(request, { format: "josefyang-catalog/1", game });
  const alias = await resolveAlias(env.DB, "game", slug);
  if (alias) return new Response(null, { status: 301, headers: { Location: `${url.origin}/api/public/v1/catalog/${alias.slug}`, "Cache-Control": `public, max-age=60`, ...cors(request) } });
  return jsonError(request, 404, "No published game with this address");
};
