/** /robots.txt per host (Phase 3): private lanes disallowed, the host's own sitemap advertised. */
import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";

export const GET: APIRoute = ({ url }) => {
  const gameHost = env.GAME_HOST || undefined;
  const origin = gameHost && url.host === gameHost ? `https://${gameHost}` : url.origin;
  const body = ["User-agent: *", "Disallow: /admin", "Disallow: /preview", "Disallow: /api/admin", "Disallow: /legacy", "", `Sitemap: ${origin}/sitemap.xml`, ""].join("\n");
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
};
