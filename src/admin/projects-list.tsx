/** Projects list (Phase 3): filters and selection live in the URL, Back restores filter, selected row and scroll. */
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { BuildMeta } from "../core/build-fields";
import { api, isApiError } from "./api";
import type { BuildRec, TemplateRow } from "./Builds";
import { ImportProject, PackHelp } from "./ProjectPack";
import { TrashPanel } from "./publishing";
import { rememberList, replaceQuery, withQuery } from "./router";
import { ago, useAdmin } from "./state";
import { formatIn } from "./time";
import "./projects.css";

export interface BuildSummary extends Omit<BuildRec, "sections" | "meta"> { meta: BuildMeta; schedule: { runAt: string; tz: string } | null }

const STATUS: Record<string, string> = { in_progress: "In progress", bench: "On the bench", finished: "Finished", failed: "Failed" };
const SCROLL_KEY = "jy-projects-scroll";
const STATES = [["", "Any state"], ["draft", "Draft"], ["changes", "Unpublished changes"], ["live", "Live"], ["scheduled", "Scheduled"]] as const;

export const publicationOf = (b: Pick<BuildSummary, "publishedAt" | "dirty">) => b.publishedAt === null ? "draft" : b.dirty ? "changes" : "live";

export function BuildsList({ builds, templates, query, onOpen, onChanged }: { builds: BuildSummary[]; templates: TemplateRow[]; query: URLSearchParams; onOpen: (id: string) => void; onChanged: () => Promise<void> }) {
  const { toast } = useAdmin();
  const [title, setTitle] = useState("");
  const [tpl, setTpl] = useState(templates.find((item) => item.id === "build-default")?.id ?? templates[0]?.id ?? "build-default");
  const [err, setErr] = useState("");
  const [q, setQ] = useState(query.get("q") ?? "");
  const [state, setState] = useState(query.get("state") ?? "");
  const [kind, setKind] = useState(query.get("kind") ?? "");
  const [sel, setSel] = useState(query.get("sel") ?? "");
  const [creating, setCreating] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [busyId, setBusyId] = useState("");
  const table = useRef<HTMLDivElement>(null);
  const choices = [...new Map(templates.map(({ id, name }) => [id, name])).entries()];

  const here = (next: { q?: string; state?: string; kind?: string; sel?: string }) => {
    const params = { q: next.q ?? q, state: next.state ?? state, kind: next.kind ?? kind, sel: next.sel ?? sel };
    replaceQuery("builds", params);
    rememberList("projects", withQuery("builds", params));
  };
  // Remember the list URL as soon as it is on screen (including a Dashboard deep link).
  useEffect(() => { here({}); }, []);

  const filtered = useMemo(() => builds.filter((b) => (
    (!state || (state === "scheduled" ? !!b.schedule : publicationOf(b) === state)) &&
    (!kind || b.meta.kind === kind) &&
    `${b.meta.title.value} ${b.slug}`.toLowerCase().includes(q.trim().toLowerCase())
  )), [builds, q, state, kind]);

  // Back from an editor: scroll where the list was and focus the project that was open.
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current || !sel) return;
    const row = table.current?.querySelector<HTMLElement>(`[data-build="${CSS.escape(sel)}"]`);
    if (!row) return;
    restored.current = true;
    let y: number | null = null;
    try { const s = JSON.parse(sessionStorage.getItem(SCROLL_KEY) ?? "null") as { sel: string; y: number } | null; if (s?.sel === sel) y = s.y; } catch { /* storage off */ }
    if (y !== null) window.scrollTo(0, y);
    else row.scrollIntoView({ block: "center" });
    row.focus({ preventScroll: true });
  }, [sel, filtered.length]);

  const open = (id: string) => {
    try { sessionStorage.setItem(SCROLL_KEY, JSON.stringify({ sel: id, y: window.scrollY })); } catch { /* storage off */ }
    setSel(id);
    here({ sel: id });
    onOpen(id);
  };

  const create = async (e: Event) => {
    e.preventDefault();
    if (creating || !title.trim()) return;
    setErr("");
    setCreating(true);
    try {
      const r = await api<{ id: string }>("POST", "builds", { title: title.trim(), templateId: tpl });
      setTitle("");
      await onChanged();
      open(r.id);
    } catch (x) { setErr(isApiError(x) ? x.error : "Could not create the project."); }
    finally { setCreating(false); }
  };
  const duplicate = async (b: BuildSummary) => {
    if (busyId) return;
    setBusyId(b.id);
    try {
      const r = await api<{ id: string }>("POST", `builds/${b.id}/duplicate`, {});
      toast("Duplicated as a draft.");
      open(r.id);
    } catch (x) { toast(isApiError(x) ? x.error : "Could not duplicate this project."); }
    finally { setBusyId(""); }
  };

  return (
    <div class="page-pad project-library">
      <header class="project-library-heading">
        <div><h1>Projects</h1><p class="muted">Manage project pages, featured images and drafts.</p></div>
        <button type="button" class="primary" aria-expanded={formOpen} onClick={() => setFormOpen(!formOpen)}>{formOpen ? "Cancel" : "New project"}</button>
      </header>
      {formOpen && <form class="create" onSubmit={create}>
        <label for="nb">New project name</label>
        <input id="nb" value={title} maxLength={40} required onInput={(e) => setTitle(e.currentTarget.value)} />
        <label for="nt">Template</label>
        <select id="nt" value={tpl} onChange={(e) => setTpl(e.currentTarget.value)}>{choices.map(([id, name]) => <option key={id} value={id}>{name || id}</option>)}</select>
        <button type="submit" class="primary" disabled={creating || !title.trim()}>{creating ? "Creating…" : "Create project"}</button>
        {err && <p class="warn" role="alert">{err}</p>}
      </form>}
      <details class="project-import"><summary>Import a project pack</summary><ImportProject builds={builds as unknown as BuildRec[]} onOpen={open} onChanged={onChanged} /><PackHelp /></details>
      <div class="project-library-filters" role="group" aria-label="Filter projects">
        <label>Search projects<input type="search" value={q} onInput={(e) => { setQ(e.currentTarget.value); here({ q: e.currentTarget.value }); }} /></label>
        <label>Publication<select value={state} onChange={(e) => { setState(e.currentTarget.value); here({ state: e.currentTarget.value }); }}>{STATES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label>Project type<select value={kind} onChange={(e) => { setKind(e.currentTarget.value); here({ kind: e.currentTarget.value }); }}><option value="">Any type</option><option value="hardware">Hardware</option><option value="software">Software</option></select></label>
      </div>
      <p class="muted small" role="status">{filtered.length} of {builds.length} project{builds.length === 1 ? "" : "s"}</p>
      {filtered.length === 0 && <div class="empty"><p><strong>{builds.length ? "No matching projects." : "No projects yet."}</strong></p><p class="muted">{builds.length ? "Change the search or filters to see more projects." : "Create a project or import a project pack."}</p></div>}
      {filtered.length > 0 && <div class="project-library-table" ref={table}><table class="table">
        <thead><tr><th>Project</th><th>Publication</th><th>Home</th><th>Edited</th><th><span class="sr-only">Actions</span></th></tr></thead>
        <tbody>
          {filtered.map((b) => {
            const p = publicationOf(b);
            return <tr key={b.id} class={sel === b.id ? "is-selected" : ""}>
              <td>
                <button type="button" class="linkish" data-build={b.id} aria-current={sel === b.id ? "true" : undefined} onClick={() => open(b.id)}>{b.meta.title.value || "Untitled project"}</button>
                <div class="muted small">/builds/{b.slug} · {b.meta.kind} · {STATUS[b.meta.status] ?? b.meta.status}</div>
              </td>
              <td>
                <span class={`pub pub-${p}`}>{p === "draft" ? "Draft" : p === "changes" ? "Unpublished changes" : "Live"}</span>
                {b.schedule && <div class="small">Scheduled {formatIn(b.schedule.runAt, b.schedule.tz || undefined)}</div>}
              </td>
              <td>{b.meta.featured ? `Stop ${b.meta.homeOrder}` : <span class="muted">Not on Home</span>}</td>
              <td class="muted">{ago(b.updatedAt)}</td>
              <td><button type="button" class="mini" disabled={!!busyId} onClick={() => void duplicate(b)} aria-label={`Duplicate ${b.meta.title.value} as draft`}>{busyId === b.id ? "Duplicating…" : "Duplicate as draft"}</button></td>
            </tr>;
          })}
        </tbody>
      </table></div>}
      <TrashPanel kind="builds" onRestored={onChanged} />
    </div>
  );
}
