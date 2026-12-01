/** SEO workspace: what every public record renders in search and social cards, with page overrides and sitemap links. */
import { useRef } from "preact/hooks";
import type { SeoKind, SeoRow } from "../../core/seo";
import type { WsProps } from "../App";
import { useGet } from "../data";
import { replaceQuery } from "../router";
import { SeoDetail } from "../seo-detail";
import { PageOverrides } from "../seo-pages";
import "../seo.css";

interface Report { rows: SeoRow[]; sitemap: { main: string; catalog: string | null }; robots: string[] }
const GROUPS: [SeoKind, string][] = [["page", "Pages"], ["build", "Projects"], ["devlog", "Posts"], ["game", "Games"]];
const key = (r: SeoRow) => `${r.kind}:${r.id}`;
const trunc = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

export default function Seo({ route, toast }: WsProps) {
  const { data, error, loading, reload } = useGet<Report>("seo");
  const opener = useRef<HTMLElement | null>(null);
  const q = route.query;
  const kind = q.get("kind") ?? "", issuesOnly = q.get("issues") === "1", liveOnly = q.get("live") === "1", text = q.get("q") ?? "", sel = q.get("row") ?? "";
  const set = (patch: Record<string, string | null>) => {
    const next: Record<string, string | null> = { kind: kind || null, issues: issuesOnly ? "1" : null, live: liveOnly ? "1" : null, q: text || null, row: sel || null, ...patch };
    replaceQuery("seo", next);
  };
  const rows = (data?.rows ?? []).filter((r) =>
    (!kind || r.kind === kind) && (!issuesOnly || r.issues.length > 0) && (!liveOnly || r.live) &&
    (!text || `${r.name} ${r.title} ${r.canonical ?? ""} ${r.aliases.join(" ")}`.toLowerCase().includes(text.toLowerCase())));
  const selected = data?.rows.find((r) => key(r) === sel) ?? null;
  const open = (r: SeoRow, el: HTMLElement) => { opener.current = el; set({ row: key(r) }); };
  const close = () => { set({ row: null }); setTimeout(() => opener.current?.focus(), 0); };
  const issueCount = (data?.rows ?? []).reduce((n, r) => n + r.issues.length, 0);

  return (
    <div class="page-pad seo">
      <h1>SEO</h1>
      <p class="muted seo-lede">What search engines and share cards see for every public page, project, post and game, computed from what is published. Drafts are not indexed.</p>
      {error && <div role="alert"><p class="warn">{error}</p><button type="button" onClick={() => void reload()}>Try again</button></div>}
      {loading && !data && <p class="muted" role="status">Loading the SEO report…</p>}
      {data && (
        <>
          <form class="seo-filters" role="search" aria-label="Filter SEO report" onSubmit={(e) => e.preventDefault()}>
            <label>Type
              <select value={kind} onChange={(e) => set({ kind: (e.target as HTMLSelectElement).value || null, row: null })}>
                <option value="">All</option>{GROUPS.map(([k, n]) => <option value={k}>{n}</option>)}
              </select>
            </label>
            <label>Search<input type="search" value={text} placeholder="Name, title or address" onInput={(e) => set({ q: (e.target as HTMLInputElement).value || null })} /></label>
            <label class="chk"><input type="checkbox" checked={issuesOnly} onChange={(e) => set({ issues: (e.target as HTMLInputElement).checked ? "1" : null })} />Issues only</label>
            <label class="chk"><input type="checkbox" checked={liveOnly} onChange={(e) => set({ live: (e.target as HTMLInputElement).checked ? "1" : null })} />Live only</label>
            <span class="small muted" role="status" aria-live="polite">{rows.length} of {data.rows.length} shown, {issueCount} issue{issueCount === 1 ? "" : "s"} in total</span>
          </form>
          <div class={`seo-grid ${selected ? "has-detail" : ""}`}>
            <div>
              {rows.length === 0 && <p class="muted">Nothing matches these filters.</p>}
              {GROUPS.map(([k, name]) => {
                const g = rows.filter((r) => r.kind === k);
                if (!g.length) return null;
                return (
                  <section key={k} aria-label={name}>
                    <div class="seo-group"><h2>{name}</h2><span class="count">{g.length}</span></div>
                    <div class="seo-scroll" tabIndex={0} role="region" aria-label={`${name} table`}>
                      <table class="seo-table">
                        <thead><tr><th>Name</th><th>State</th><th>Title</th><th>Description</th><th>Canonical</th><th>Image</th><th>Old addresses</th><th>Issues</th><th><span class="sr-only">Actions</span></th></tr></thead>
                        <tbody>{g.map((r) => <Row r={r} selected={key(r) === sel} onOpen={open} />)}</tbody>
                      </table>
                    </div>
                  </section>
                );
              })}
            </div>
            {selected && <SeoDetail row={selected} onClose={close} />}
          </div>
          <PageOverrides toast={toast} onChanged={() => void reload()} />
          <section class="seo-panel" aria-labelledby="sm-h">
            <h2 class="ed-sub" id="sm-h">Sitemap and robots</h2>
            <ul class="seo-links">
              <li><strong>{hostOf(data.sitemap.main)}</strong><a href={data.sitemap.main} target="_blank" rel="noopener">sitemap.xml</a><a href={data.robots[0]} target="_blank" rel="noopener">robots.txt</a></li>
              {data.sitemap.catalog && <li><strong>{hostOf(data.sitemap.catalog)}</strong><a href={data.sitemap.catalog} target="_blank" rel="noopener">sitemap.xml</a><a href={data.robots[1]} target="_blank" rel="noopener">robots.txt</a></li>}
            </ul>
            <p class="small muted">Sitemaps list live canonical URLs only. Old addresses (aliases), drafts, Trash and scheduled-future posts are left out, so a rename lists the new address and the old one redirects. Previews are noindex and never listed. {!data.sitemap.catalog && "No separate game host is configured here, so the catalog is listed on the main host under /hub."}</p>
          </section>
        </>
      )}
    </div>
  );
}

function hostOf(u: string) { try { return new URL(u).host; } catch { return u; } }

function Row({ r, selected, onOpen }: { r: SeoRow; selected: boolean; onOpen: (r: SeoRow, el: HTMLElement) => void }) {
  return (
    <tr class={selected ? "sel" : ""}>
      <td data-l="Name"><span class="name">{r.name}</span></td>
      <td data-l="State">
        <span class={`badge ${r.live ? "live" : ""}`}>{r.live ? "Live" : "Not published"}</span>{" "}
        <span class="src">{r.indexable ? "indexable" : "not indexed"}</span>
        {r.pendingDraft && <div><span class="badge pending">Draft has unpublished SEO changes</span></div>}
      </td>
      <td data-l="Title">{r.title}<div class="src">{r.titleSource === "override" ? "override" : "default"} · {r.title.length} chars</div></td>
      <td data-l="Description">{r.description ? trunc(r.description, 140) : <span class="muted">none</span>}<div class="src">{r.descriptionSource === "site" ? "site default" : r.descriptionSource}</div></td>
      <td data-l="Canonical">{r.canonical ? <><a href={r.canonical} target="_blank" rel="noopener">{r.canonical.replace(/^https?:\/\//, "")}</a><div class="src">host {r.host}</div></> : <span class="muted">none yet</span>}</td>
      <td data-l="Image" class="c-img">{r.image ? <><img class="thumb" src={r.image} alt="" loading="lazy" /><span class="src">{r.imageSource === "own" ? "own" : "site default"}</span></> : <span class="thumb-none">none</span>}</td>
      <td data-l="Old addresses">{r.aliases.length ? r.aliases.map((a) => <div><code>{a}</code></div>) : <span class="muted">none</span>}</td>
      <td data-l="Issues">{r.issues.length ? <ul class="seo-issues">{r.issues.map((i) => <li><span class={`badge ${i.level}`}>{i.level}</span><span>{i.message}</span></li>)}</ul> : <span class="muted">none</span>}</td>
      <td><div class="seo-row-actions">
        <button type="button" class="mini" aria-pressed={selected} aria-label={`Preview ${r.name}`} onClick={(e) => onOpen(r, e.currentTarget)}>Preview</button>
        <a href={r.edit} aria-label={`Edit ${r.name}`}>Edit</a>
      </div></td>
    </tr>
  );
}
