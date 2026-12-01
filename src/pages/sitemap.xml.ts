/** /sitemap.xml per host (Phase 3): live canonical URLs only. The game host lists the catalog; the main host the portfolio. */
import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { sitemapUrls, sitemapXml } from "../core/seo";

export const GET: APIRoute = async ({ url }) => {
  const gameHost = env.GAME_HOST || undefined;
  const onGameHost = !!gameHost && url.host === gameHost;
  const origin = onGameHost ? `https://${gameHost}` : url.origin;
  const urls = await sitemapUrls(env.DB, { origin, gameHost, onGameHost });
  return new Response(sitemapXml(urls), { headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=300" } });
};
