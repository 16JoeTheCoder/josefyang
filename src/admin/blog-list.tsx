/**
 * Blog / Devlog list: summary rows only (no bodies), filters and selection kept in the URL, Trash view with Restore,
 * Duplicate as draft, and a clear "Layouts" area for the Devlog archive / entry page layouts (separate from posts).
 * No Tiptap in this chunk: the editor is a lazy import.
 */
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { WsProps } from "./App";
import { api, isApiError } from "./api";
import { STATE_LABEL, postState, type EntrySummary, type PostState } from "./blog-model";
import { TaxonomyManager, useTaxonomy } from "./blog-taxonomy";
import { useGet } from "./data";
import { rememberList, replaceQuery, withQuery } from "./router";
import { formatIn, since } from "./time";
import "./devlog-workspace.css";
import "./blog.css";

interface TrashRow { id: string; title: string; slug: string; deletedAt: number }
interface BuildLite { id: string; meta: { title: { value: string } } }
interface GameLite { slug: string; game: { name: { value: string } } }
type StateFilter = "" | PostState | "trash";
interface Filters { state: StateFilter; type: string; category: string; tag: string; project: string; game: string; site: string; q: string; sel: string; view: string }

const STATES = ["draft", "scheduled", "published", "trash"] as const;
const readFilters = (q: URLSearchParams): Filters => {
  const state = q.get("state") ?? "";
  return {
    state: (STATES as readonly string[]).includes(state) ? (state as StateFilter) : "",
    type: q.get("type") ?? "", category: q.get("category") ?? "", tag: q.get("tag") ?? "", project: q.get("project") ?? "",
    game: q.get("game") ?? "", site: q.get("site") ?? "", q: q.get("q") ?? "", sel: q.get("sel") ?? "", view: q.get("view") ?? "",
  };
};
const SCROLL_KEY = "jy-blog-scroll";

function when(e: EntrySummary, state: PostState): { label: string; time: string }[] {
  const out: { label: string; time: string }[] = [];
  const s = e.schedule?.state === "pending" ? e.schedule : null;
  if (state === "scheduled") {
    const at = s?.runAt ?? e.livePublishAt ?? e.publishAt;
    if (at) out.push({ label: "Goes live", time: formatIn(at, s?.tz) });
  }
  if (e.publishedAt && state !== "draft") out.push({ label: "Published", time: formatIn(e.publishedAt) });
  out.push({ label: "Edited", time: since(e.updatedAt) });
  return out;
}

export default function BlogList({ route, go, toast }: Pick<WsProps, "route" | "go" | "toast">) {
  const [f, setF] = useState(() => readFilters(route.query));
  const [newType, setNewType] = useState<"article" | "note">("article");
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState("");
  const posts = useGet<EntrySummary[]>("devlog?view=summary");
  const trash = useGet<{ devlog: TrashRow[] }>(f.state === "trash" ? "trash" : null);
  const builds = useGet<BuildLite[]>("builds?view=summary");
  const games = useGet<GameLite[]>("games");
  const taxonomy = useTaxonomy();
  const [status, setStatus] = useState("");
  const listRef = useRef<HTMLUListElement>(null);

  const update = (patch: Partial<Filters>) => setF((old) => ({ ...old, ...patch }));
  // Keep the URL (and the remembered list for Back) in step with the filters.
  useEffect(() => {
    const path = withQuery("devlog", { state: f.state, type: f.type, category: f.category, tag: f.tag, project: f.project, game: f.game, site: f.site, q: f.q, sel: f.sel, view: f.view });
    const [, query = ""] = path.split("?");
    replaceQuery("devlog", Object.fromEntries(new URLSearchParams(query)));
    rememberList("blog", path);
  }, [f]);

  // Restore selection and scroll when returning from the editor.
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current || !posts.data) return;
    restored.current = true;
    requestAnimationFrame(() => {
      const sel = f.sel && listRef.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(f.sel)}"]`);
      let y = 0;
      try { y = Number(sessionStorage.getItem(SCROLL_KEY) ?? 0); } catch { /* storage off */ }
      if (y && f.sel) window.scrollTo(0, y);
      else if (sel) sel.scrollIntoView({ block: "center" });
    });
  }, [posts.data]);

  const titles = useMemo(() => new Map((builds.data ?? []).map((b) => [b.id, b.meta.title.value])), [builds.data]);
  const gameNames = useMemo(() => new Map((games.data ?? []).map((g) => [g.slug, g.game.name.value])), [games.data]);
  const categories = taxonomy.terms.filter((t) => t.kind === "category");
  const tags = taxonomy.terms.filter((t) => t.kind === "tag");
  const gameSlugs = useMemo(() => [...new Set((posts.data ?? []).map((p) => p.gameSlug).filter((s): s is string => !!s))].sort(), [posts.data]);

  const all = posts.data ?? [];
  const needle = f.q.trim().toLowerCase();
  const list = all.filter((e) =>
    (f.state === "" || f.state === "trash" || postState(e) === f.state) &&
    (!f.type || e.type === f.type) &&
    (!f.category || (e.categories ?? []).includes(f.category)) &&
    (!f.tag || e.tagIds.includes(f.tag)) &&
    (!f.project || (f.project === "none" ? !e.buildId : e.buildId === f.project)) &&
    (!f.game || e.gameSlug === f.game) &&
    (!f.site || e.sites.includes(f.site as "main" | "games")) &&
    (!needle || [e.title, e.excerpt, e.slug, ...(e.tags ?? []), titles.get(e.buildId ?? "") ?? ""].some((t) => t.toLowerCase().includes(needle))));
  const counts = (s: PostState) => all.filter((e) => postState(e) === s).length;
  const anyFilter = !!(f.type || f.category || f.tag || f.project || f.game || f.site || f.q);
  const clear = () => update({ type: "", category: "", tag: "", project: "", game: "", site: "", q: "" });

  const open = (id: string) => {
    update({ sel: id });
    // The URL effect runs after render; the remembered list must carry the selection before we leave.
    const params = { state: f.state, type: f.type, category: f.category, tag: f.tag, project: f.project, game: f.game, site: f.site, q: f.q, sel: id, view: f.view };
    replaceQuery("devlog", params);
    rememberList("blog", withQuery("devlog", params));
    try { sessionStorage.setItem(SCROLL_KEY, String(window.scrollY)); } catch { /* storage off */ }
    go(`entry/${id}`);
  };
  const create = async () => {
    if (creating) return;
    setCreating(true);
    try {
      const r = await api<{ id: string }>("POST", "devlog", { title: newType === "note" ? "Untitled note" : "Untitled article", type: newType });
      open(r.id);
    } catch (e) { toast(isApiError(e) ? e.error : "Could not create the post."); setCreating(false); }
  };
  const duplicate = async (e: EntrySummary) => {
    if (busyId) return;
    setBusyId(e.id);
    try {
      const r = await api<{ id: string; slug: string }>("POST", `devlog/${e.id}/duplicate`, {});
      await posts.reload();
      update({ sel: r.id, state: "" });
      setStatus(`Duplicated "${e.title || "Untitled post"}" as a draft.`);
      toast("Duplicated as a draft.");
    } catch (x) { toast(isApiError(x) ? x.error : "Could not duplicate the post."); }
    finally { setBusyId(""); }
  };
  const restore = async (row: TrashRow) => {
    if (busyId) return;
    setBusyId(row.id);
    try {
      const r = await api<{ slug: string; note?: string }>("POST", `devlog/${row.id}/restore`, {});
      toast(r.note || `Restored as a draft at /${r.slug}.`);
      setStatus(`Restored "${row.title || "Untitled"}" as a draft.`);
      await Promise.all([trash.reload(), posts.reload()]);
    } catch (x) { toast(isApiError(x) ? x.error : "Could not restore it."); }
    finally { setBusyId(""); }
  };

  const target = (e: EntrySummary) => {
    const bits: string[] = [];
    const main = e.sites.includes("main");
    const g = e.sites.includes("games");
    if (main) bits.push("Main");
    if (g) bits.push(e.gameSlug ? `Games · ${gameNames.get(e.gameSlug) ?? e.gameSlug}` : "Games");
    return bits.join(" + ") + (g && !main ? " only" : "");
  };

  const tabs: { id: StateFilter; label: string; n?: number }[] = [
    { id: "", label: "All", n: all.length }, { id: "draft", label: "Draft", n: counts("draft") },
    { id: "scheduled", label: "Scheduled", n: counts("scheduled") }, { id: "published", label: "Published", n: counts("published") }, { id: "trash", label: "Trash" },
  ];

  return (
    <div class="blog-workspace blog-catalog">
      <header class="blog-catalog-heading">
        <div><h1>Blog / Devlog</h1><p class="muted">Write, review, schedule and restore posts in one place.</p></div>
        <div class="blog-create">
          <label class="sr-only" for="new-post-type">New post format</label>
          <select id="new-post-type" value={newType} onChange={(e) => setNewType(e.currentTarget.value === "note" ? "note" : "article")}><option value="article">Article</option><option value="note">Note</option></select>
          <button type="button" class="primary" disabled={creating} onClick={() => void create()}>{creating ? "Creating…" : "New post"}</button>
        </div>
      </header>

      <section class="blog-layouts" aria-label="Page layouts">
        <div><h2>Layouts</h2><p class="muted small">These edit how the public Devlog pages look, not the posts themselves.</p></div>
        <div class="blog-action-row">
          <a class="btn-link" href="#page/devlog">Devlog archive layout</a>
          <a class="btn-link" href="#page/entry">Entry page layout</a>
        </div>
      </section>

      <div class="blog-subtabs" aria-label="Blog workspace">
        <button type="button" aria-pressed={f.view !== "taxonomy"} onClick={() => update({ view: "" })}>Posts</button>
        <button type="button" aria-pressed={f.view === "taxonomy"} onClick={() => update({ view: "taxonomy" })}>Categories &amp; tags</button>
      </div>

      {f.view === "taxonomy" ? <TaxonomyManager taxonomy={taxonomy} onChanged={() => posts.reload()} /> : <>
        <nav class="blog-status-filters" aria-label="Filter by state">
          {tabs.map((t) => <button type="button" key={t.id || "all"} aria-pressed={f.state === t.id} onClick={() => update({ state: t.id })}>{t.label}{t.n !== undefined && <span>{t.n}</span>}</button>)}
        </nav>
        {f.state !== "trash" && <div class="blog-catalog-filters" role="search" aria-label="Filter posts">
          <label class="field">Search<input type="search" placeholder="Title, excerpt, tag or project" value={f.q} onInput={(e) => update({ q: e.currentTarget.value })} /></label>
          <label class="field">Format<select value={f.type} onChange={(e) => update({ type: e.currentTarget.value })}><option value="">All</option><option value="note">Notes</option><option value="article">Articles</option></select></label>
          <label class="field">Site<select value={f.site} onChange={(e) => update({ site: e.currentTarget.value })}><option value="">All</option><option value="main">Main site</option><option value="games">Games catalog</option></select></label>
          <label class="field">Category<select value={f.category} onChange={(e) => update({ category: e.currentTarget.value })}><option value="">All</option>{categories.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
          <label class="field">Tag<select value={f.tag} onChange={(e) => update({ tag: e.currentTarget.value })}><option value="">All</option>{tags.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
          <label class="field">Project<select value={f.project} onChange={(e) => update({ project: e.currentTarget.value })}><option value="">All</option><option value="none">No project</option>{(builds.data ?? []).map((b) => <option key={b.id} value={b.id}>{b.meta.title.value}</option>)}</select></label>
          <label class="field">Game<select value={f.game} onChange={(e) => update({ game: e.currentTarget.value })}><option value="">All</option>{gameSlugs.map((s) => <option key={s} value={s}>{gameNames.get(s) ?? s}</option>)}</select></label>
          {anyFilter && <button class="blog-clear" type="button" onClick={clear}>Clear</button>}
        </div>}
        {(taxonomy.error || builds.error) && f.state !== "trash" && <p class="warn small" role="status">Some filters are unavailable. <button type="button" class="mini" onClick={() => { void taxonomy.load(); void builds.reload(); }}>Retry</button></p>}
        <p class="sr-only" role="status" aria-live="polite">{status}</p>

        {f.state === "trash" ? <TrashView trash={trash} busyId={busyId} restore={restore} /> : <>
          {posts.error && <div role="alert"><p class="warn">{posts.error}</p><button type="button" onClick={() => void posts.reload()}>Try again</button></div>}
          {posts.loading && !posts.data && <p class="muted" role="status">Loading posts…</p>}
          {posts.data && <p class="blog-result muted small" role="status">{list.length} {list.length === 1 ? "post" : "posts"}</p>}
          {posts.data && (list.length ? <ul class="blog-rows" ref={listRef}>{list.map((e) => {
            const state = postState(e);
            const project = e.buildId ? titles.get(e.buildId) : null;
            return (
              <li key={e.id} data-id={e.id} class={"blog-row" + (f.sel === e.id ? " is-selected" : "")}>
                <div class="blog-row-main">
                  <button type="button" class="blog-post-title" onClick={() => open(e.id)}>{e.title.trim() || "Untitled post"}</button>
                  <div class="muted small">{e.type === "article" ? "Article" : "Note"} · {target(e)}{(e.categories ?? []).length > 0 && e.categories!.includes("category-failure") ? " · Failure" : ""}</div>
                  {e.buildId && <div class="small">Project: {project ? <a href={`#build/${e.buildId}`}>{project}</a> : <span class="muted">in Trash or unavailable</span>}</div>}
                </div>
                <div class="blog-row-state"><span class={"state state-" + state}>{STATE_LABEL[state]}</span>{e.hasDraft && <div class="small muted">Unpublished changes</div>}</div>
                <dl class="blog-row-times">{when(e, state).map((t) => <div key={t.label}><dt>{t.label}</dt><dd>{t.time}</dd></div>)}</dl>
                <div class="blog-row-actions">
                  <button type="button" class="mini" onClick={() => open(e.id)}>Open</button>
                  <button type="button" class="mini" disabled={!!busyId} aria-label={`Duplicate ${e.title || "post"} as draft`} onClick={() => void duplicate(e)}>{busyId === e.id ? "Duplicating…" : "Duplicate as draft"}</button>
                </div>
              </li>
            );
          })}</ul> : <p class="blog-empty">{all.length ? "No posts match the current filters." : "Your first draft will appear here."}{anyFilter && <> <button type="button" class="mini" onClick={clear}>Clear filters</button></>}</p>)}
        </>}
      </>}
    </div>
  );
}

function TrashView({ trash, busyId, restore }: { trash: ReturnType<typeof useGet<{ devlog: TrashRow[] }>>; busyId: string; restore: (r: TrashRow) => void }) {
  if (trash.error) return <div role="alert"><p class="warn">{trash.error}</p><button type="button" onClick={() => void trash.reload()}>Try again</button></div>;
  if (!trash.data) return <p class="muted" role="status">Loading Trash…</p>;
  const rows = trash.data.devlog ?? [];
  if (!rows.length) return <p class="blog-empty">Nothing in Trash.</p>;
  return (
    <>
      <p class="muted small">Restoring brings a post back as a draft. It does not go live until you publish it.</p>
      <ul class="blog-rows">{rows.map((r) => (
        <li key={r.id} class="blog-row blog-row-trash">
          <div class="blog-row-main"><strong>{r.title || "Untitled post"}</strong><div class="muted small">/{r.slug}</div></div>
          <dl class="blog-row-times"><div><dt>Moved to Trash</dt><dd>{formatIn(r.deletedAt)}</dd></div></dl>
          <div class="blog-row-actions"><button type="button" class="mini" disabled={!!busyId} aria-label={`Restore ${r.title || "post"}`} onClick={() => restore(r)}>{busyId === r.id ? "Restoring…" : "Restore"}</button></div>
        </li>
      ))}</ul>
    </>
  );
}
