/**
 * Portable consumer adapter for josefyang-catalog/1 (docs/CATALOG-CONTRACT.md). Framework-free; works in a Worker,
 * Node 18+ or a browser. Copy it into the player catalog (josefyang-games) when adoption is approved.
 *
 * Freshness budget (all ages in ms, measured from the provider's own response):
 *   provider HTTP cache  max-age 60 s   (browser/consumer HTTP caches may hold a response this long)
 *   consumer memory TTL  ttl     60 s   (this adapter re-validates after this)
 *   last-known-good      until hardBound 180 s after the last successful contact, minus the response Age
 * After the hard bound the adapter reports { state: "unavailable" } (a temporary outage), never an empty catalog.
 * An empty published catalog is { state: "ok", data.items: [] }.
 */
export const CATALOG_FORMAT = "josefyang-catalog/1";

export function createCatalogClient({ base = "https://josefyang.com", ttl = 60_000, hardBound = 180_000, fetch: f = globalThis.fetch, now = () => Date.now() } = {}) {
  /** path -> { data, etag, verifiedAt } ; verifiedAt = when the provider last confirmed this body (200 or 304), Age removed. */
  const cache = new Map();

  async function get(path) {
    const hit = cache.get(path);
    const t = now();
    if (hit && t - hit.verifiedAt < ttl) return { state: "ok", data: hit.data, age: t - hit.verifiedAt, source: "memory" };
    try {
      const res = await f(base + path, { headers: hit?.etag ? { "If-None-Match": hit.etag } : {}, redirect: "follow" });
      const age = Math.max(0, Number(res.headers.get("Age") ?? 0) * 1000) || 0;
      if (res.status === 304 && hit) {
        hit.verifiedAt = now() - age;
        return { state: "ok", data: hit.data, age, source: "revalidated" };
      }
      if (res.status === 404) { cache.delete(path); return { state: "missing" }; }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data.format !== CATALOG_FORMAT) throw new Error(`Unexpected format ${data.format}`);
      cache.set(path, { data, etag: res.headers.get("ETag"), verifiedAt: now() - age });
      return { state: "ok", data, age, source: "network" };
    } catch (error) {
      // Last known good only inside the hard bound; afterwards a clear temporary-unavailable state.
      if (hit && now() - hit.verifiedAt <= hardBound) return { state: "stale", data: hit.data, age: now() - hit.verifiedAt, error: String(error) };
      return { state: "unavailable", error: String(error) };
    }
  }

  return {
    /** Summary list: { state, data: { lead, order, ranked, items } }. */
    list: () => get("/api/public/v1/catalog"),
    /** One game: follows 301 for renamed slugs; { state: "missing" } when unpublished or unknown. */
    detail: (slug) => get(`/api/public/v1/catalog/${encodeURIComponent(slug)}`),
    /** Today's hub layout from a list response: the lead, then the manual order without it. */
    legacyLayout(data) {
      const byId = new Map(data.items.map((g) => [g.id, g]));
      const lead = data.lead ? byId.get(data.lead) : null;
      return { lead, grid: data.order.filter((id) => id !== data.lead).map((id) => byId.get(id)) };
    },
    /** Future ranking (priority, then manual order). */
    ranked: (data) => data.ranked.map((id) => data.items.find((g) => g.id === id)),
  };
}
