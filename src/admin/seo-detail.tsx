/** SEO detail: how one record looks in a search result and as a social card. Rendered from published data only. */
import type { SeoRow } from "../core/seo";

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);

export function SeoDetail({ row, onClose }: { row: SeoRow; onClose: () => void }) {
  const url = row.canonical ?? "";
  const crumb = url ? url.replace(/^https?:\/\//, "").replace(/\//g, " › ").replace(/ › $/, "") : "Not indexable yet";
  return (
    <aside class="seo-detail" aria-label={`Search and social preview for ${row.name}`}>
      <div class="seo-detail-head">
        <div><h2>{row.name}</h2><span class="muted small">{row.host}</span></div>
        <button type="button" class="mini" onClick={onClose}>Close</button>
      </div>
      <section aria-label="Search result preview">
        <h3 class="small muted">Search result</h3>
        <div class="serp">
          <span class="u">{crumb}</span>
          <span class="t">{clip(row.title, 70) || "(no title)"}</span>
          <span class="d">{clip(row.description, 170) || "No description: search engines will choose their own text."}</span>
        </div>
      </section>
      <section aria-label="Social card preview">
        <h3 class="small muted">Social card (1.91:1)</h3>
        <div class="card-prev">
          <div class="im">{row.image ? <img src={row.image} alt="" loading="lazy" /> : "No social image"}</div>
          <div class="tx"><span class="h">{row.host}</span><span class="t">{clip(row.title, 80)}</span><span class="d">{clip(row.description, 110)}</span></div>
        </div>
        <p class="small muted">{row.imageSource === "own" ? "This record's own image." : row.imageSource === "site" ? "Using the site default image from Settings." : "No image anywhere: cards show text only."}</p>
      </section>
      {row.aliases.length > 0 && <section><h3 class="small muted">Old addresses (301 to the canonical)</h3><ul class="seo-notes">{row.aliases.map((a) => <li><code>{a}</code></li>)}</ul></section>}
      <ul class="seo-notes">
        <li>Rendered from published data. {row.live ? "Draft edits do not appear here until you publish." : "This record is not published, so it is not indexed and has no canonical address."}</li>
        <li>Drafts, Trash, scheduled-future posts and previews are never in the sitemap. Previews are noindex.</li>
        <li>These are local checks. Real search engines may rewrite titles and snippets, and cached cards update slowly.</li>
      </ul>
      <a href={row.edit}>Edit this record</a>
    </aside>
  );
}
