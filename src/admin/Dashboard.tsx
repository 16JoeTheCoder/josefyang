/**
 * Studio Dashboard (Phase 3): the default admin route. Modules are a declarative list over one bounded summary
 * (`GET /api/admin/dashboard`); the publish checklist module has its own request. Each module renders in its own
 * boundary with loading, empty, error and retry states, so one failing module never blanks the page or the nav.
 * Adding a module = one entry in MODULES (id, title, needs, render).
 */
import { Component, type ComponentChildren } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { api, isApiError } from "./api";
import type { CheckItem } from "./Checklist";
import { formatIn, since, STUDIO_TZ } from "./time";
import "./dashboard.css";

type Kind = "build" | "devlog" | "game" | "page";
interface Item { kind: Kind; id: string; title: string; state: string; updatedAt: number; href: string }
interface Upcoming { id: string; kind: Exclude<Kind, "page">; ownerId: string; title: string; runAt: number; tz: string; href: string }
interface Counts {
  projects: { total: number; draft: number; changes: number; live: number; scheduled: number; trash: number };
  posts: { total: number; draft: number; changes: number; published: number; scheduled: number; trash: number };
  games: { total: number; draft: number; changes: number; live: number; scheduled: number; trash: number };
  pages: { changes: number };
  media: { total: number; private: number };
}
export interface Summary { at: number; counts: Counts; wip: Item[]; upcoming: Upcoming[]; recent: Item[] }

interface Ctx { summary: Summary | null; checks: CheckItem[] | null; go: (to: string) => void; reload: () => void }
interface DashModule {
  id: string;
  title: string;
  /** Which data the module needs; it shows its own loading/error state for that source. */
  needs: "summary" | "checks" | "none";
  wide?: boolean;
  render: (c: Ctx) => ComponentChildren;
}

const KIND_NOUN: Record<Kind, string> = { build: "Project", devlog: "Post", game: "Game", page: "Page" };
const PAGE_NAME: Record<string, string> = { home: "Home", projects: "Projects", failures: "Failures", devlog: "Devlog page", entry: "Devlog entry layout", about: "About", games: "Games journey" };
const STATE: Record<string, string> = { draft: "Draft", changes: "Unpublished changes", live: "Live", published: "Published", scheduled: "Scheduled" };
const title = (i: Item) => (i.kind === "page" ? PAGE_NAME[i.id] ?? i.id : i.title);

function Link({ to, go, children, class: cls }: { to: string; go: (to: string) => void; children: ComponentChildren; class?: string }) {
  return <a class={cls} href={"#" + to} onClick={(e) => { e.preventDefault(); go(to); }}>{children}</a>;
}

function ItemList({ items, go, empty, now }: { items: Item[]; go: (to: string) => void; empty: string; now: number }) {
  if (!items.length) return <p class="dash-empty">{empty}</p>;
  return <ul class="dash-list">{items.map((i) => (
    <li key={i.kind + i.id}>
      <Link to={i.href.slice(1)} go={go} class="dash-row">
        <span class="dash-row-title">{title(i)}</span>
        <span class="dash-row-meta"><span class={`dash-chip dash-chip-${i.state}`}>{STATE[i.state] ?? i.state}</span>{KIND_NOUN[i.kind]} · {since(i.updatedAt, now)}</span>
      </Link>
    </li>
  ))}</ul>;
}

/** Quick create: one inline form per type, then straight into the editor. */
function QuickCreate({ go }: { go: (to: string) => void }) {
  const [open, setOpen] = useState<"" | "build" | "devlog" | "game">("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (open) input.current?.focus(); }, [open]);
  const LIMIT = { build: 40, devlog: 90, game: 32 } as const;
  const LABEL = { build: "Project name", devlog: "Post title", game: "Game name" } as const;
  const submit = async (e: Event) => {
    e.preventDefault();
    if (!open || !name.trim() || busy) return;
    setBusy(true); setErr("");
    try {
      if (open === "build") { const r = await api<{ id: string }>("POST", "builds", { title: name.trim(), templateId: "build-default" }); go(`build/${r.id}`); }
      else if (open === "devlog") { const r = await api<{ id: string }>("POST", "devlog", { title: name.trim() }); go(`entry/${r.id}`); }
      else { const r = await api<{ id: string }>("POST", "games", { name: name.trim() }); go(`game/${r.id}`); }
    } catch (x) { setErr(isApiError(x) ? x.error : "Could not create it."); }
    finally { setBusy(false); }
  };
  return <div class="dash-create">
    <div class="dash-create-buttons" role="group" aria-label="Create">
      {(["build", "devlog", "game"] as const).map((k) => (
        <button key={k} type="button" aria-expanded={open === k} onClick={() => { setOpen(open === k ? "" : k); setErr(""); }}>
          New {k === "build" ? "project" : k === "devlog" ? "post" : "game"}
        </button>
      ))}
    </div>
    {open && <form class="dash-create-form" onSubmit={submit}>
      <label for="dash-new">{LABEL[open]}</label>
      <div class="dash-create-row">
        <input id="dash-new" ref={input} value={name} maxLength={LIMIT[open]} required onInput={(e) => setName(e.currentTarget.value)}
          onKeyDown={(e) => { if (e.key === "Escape") setOpen(""); }} />
        <button type="submit" class="primary" disabled={busy || !name.trim()}>{busy ? "Creating…" : "Create draft"}</button>
      </div>
      <p class="muted small">Starts as a private draft. Nothing goes live until you publish.</p>
      {err && <p class="warn small" role="alert">{err}</p>}
    </form>}
  </div>;
}

function Stat({ label, value, to, go, note }: { label: string; value: number; to: string; go: (to: string) => void; note?: string }) {
  return <Link to={to} go={go} class="dash-stat"><span class="dash-stat-value">{value}</span><span class="dash-stat-label">{label}</span>{note && <span class="dash-stat-note">{note}</span>}</Link>;
}

export const MODULES: DashModule[] = [
  { id: "create", title: "Start something", needs: "none", render: ({ go }) => <QuickCreate go={go} /> },
  {
    id: "glance", title: "Site at a glance", needs: "summary", wide: true,
    render: ({ summary: s, go }) => {
      const c = s!.counts;
      return <div class="dash-stats">
        <Stat label="Projects live" value={c.projects.live} to="builds?state=live" go={go} note={`${c.projects.total} total`} />
        <Stat label="Project drafts" value={c.projects.draft} to="builds?state=draft" go={go} />
        <Stat label="Projects with changes" value={c.projects.changes} to="builds?state=changes" go={go} />
        <Stat label="Posts published" value={c.posts.published} to="devlog?state=published" go={go} note={`${c.posts.total} total`} />
        <Stat label="Post drafts" value={c.posts.draft} to="devlog?state=draft" go={go} />
        <Stat label="Posts scheduled" value={c.posts.scheduled} to="devlog?state=scheduled" go={go} />
        <Stat label="Games live" value={c.games.live} to="games?state=live" go={go} note={`${c.games.total} total`} />
        <Stat label="Pages with changes" value={c.pages.changes} to="page/home" go={go} />
        <Stat label="Private media" value={c.media.private} to="media" go={go} note={`${c.media.total} files`} />
      </div>;
    },
  },
  {
    id: "wip", title: "Work in progress", needs: "summary",
    render: ({ summary: s, go }) => <ItemList items={s!.wip} go={go} now={s!.at} empty="Nothing in progress. Every draft is live." />,
  },
  {
    id: "upcoming", title: "Upcoming releases", needs: "summary",
    render: ({ summary: s, go }) => s!.upcoming.length
      ? <ul class="dash-list">{s!.upcoming.map((u) => <li key={u.id}><Link to={u.href.slice(1)} go={go} class="dash-row">
          <span class="dash-row-title">{u.title}</span>
          <span class="dash-row-meta"><time dateTime={new Date(u.runAt).toISOString()}>{formatIn(u.runAt, u.tz || STUDIO_TZ)}</time> · {KIND_NOUN[u.kind]}</span>
        </Link></li>)}</ul>
      : <p class="dash-empty">Nothing scheduled. Use Schedule in an editor to pick a time.</p>,
  },
  {
    id: "recent", title: "Recent edits", needs: "summary",
    render: ({ summary: s, go }) => <ItemList items={s!.recent} go={go} now={s!.at} empty="No edits yet." />,
  },
  {
    id: "checklist", title: "Before you publish", needs: "checks",
    render: ({ checks, go }) => checks!.length
      ? <><ul class="dash-list">{checks!.slice(0, 6).map((c) => <li key={c.id}><Link to={c.href.replace(/^#/, "")} go={go} class="dash-row">
          <span class="dash-row-title">{c.title}</span><span class="dash-row-meta"><span class={`dash-chip dash-chip-${c.kind === "fix" ? "changes" : "draft"}`}>{c.kind === "fix" ? "Fix" : "To do"}</span>{c.area}</span>
        </Link></li>)}</ul>{checks!.length > 6 && <Link to="checklist" go={go} class="dash-more">All {checks!.length} items</Link>}</>
      : <p class="dash-empty">Nothing to fix before publishing.</p>,
  },
];

/** Error boundary per module: a render bug in one module shows a retry inside that card only. */
class Boundary extends Component<{ onRetry: () => void; children: ComponentChildren }, { failed: boolean }> {
  override state = { failed: false };
  override componentDidCatch(error: unknown) { console.error("[dashboard] module failed", error); this.setState({ failed: true }); }
  override render() {
    return this.state.failed
      ? <div class="dash-error" role="alert"><p>This module could not be shown.</p><button type="button" class="mini" onClick={() => { this.setState({ failed: false }); this.props.onRetry(); }}>Try again</button></div>
      : this.props.children;
  }
}

export default function Dashboard({ go, checks, reloadChecks }: { go: (to: string) => void; checks: CheckItem[] | null | "error"; reloadChecks: () => void }) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  const load = useCallback(async () => {
    const n = ++seq.current;
    setLoading(true);
    try { const s = await api<Summary>("GET", "dashboard"); if (n === seq.current) { setSummary(s); setError(""); } }
    catch (e) { if (n === seq.current) setError(isApiError(e) ? e.error : "Could not load the summary."); }
    finally { if (n === seq.current) setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const checkList = checks === "error" ? null : checks;
  const ctx: Ctx = { summary, checks: checkList, go, reload: () => void load() };

  return <div class="dash">
    <header class="dash-head">
      <h1>Dashboard</h1>
      <p class="muted">Times in {STUDIO_TZ.replace("_", " ")} unless a schedule says otherwise.{summary && <> Updated {since(summary.at)}. <button type="button" class="linkish" onClick={() => void load()} disabled={loading}>Refresh</button></>}</p>
    </header>
    <div class="dash-grid">
      {MODULES.map((m) => {
        const pending = m.needs === "summary" ? !summary && loading : m.needs === "checks" ? checks === null : false;
        const failed = m.needs === "summary" ? !summary && !!error : m.needs === "checks" ? checks === "error" : false;
        const retry = m.needs === "checks" ? reloadChecks : () => void load();
        return <section key={m.id} class={`dash-card ${m.wide ? "dash-wide" : ""}`} aria-labelledby={`dash-${m.id}`} aria-busy={pending}>
          <h2 id={`dash-${m.id}`}>{m.title}</h2>
          {pending ? <div class="dash-skeleton" aria-hidden="true"><span /><span /><span /></div>
            : failed ? <div class="dash-error" role="alert"><p>{m.needs === "checks" ? "Could not load the checklist." : error}</p><button type="button" class="mini" onClick={retry}>Try again</button></div>
            : <Boundary onRetry={retry}>{m.render(ctx)}</Boundary>}
          {pending && <p class="sr-only" role="status">Loading {m.title}</p>}
        </section>;
      })}
    </div>
  </div>;
}
