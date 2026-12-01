import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { FunctionComponent } from "preact";
import { buildFields, type BuildMeta } from "../core/build-fields";
import { f, walk, type Fields, type TextValue } from "../core/fields";
import type { Section } from "../core/module";
import { api, isApiError } from "./api";
import { useAutosave, type Problem } from "./autosave";
import { useDragList } from "./drag";
import { getModule } from "../core/registry";
import { FieldInspector, SectionLayers, changedTexts, findField, type FocusReq } from "./PageEditor";
import { ExportButton } from "./ProjectPack";
import { Preview, StatusBar, Versions, setAtPath, type LiveSend, type PickMsg } from "./parts";
import { ScheduleControl } from "./publishing";
import { ReleaseReview, confirmRelease, type ReviewData } from "./ReleaseReview";
import { replaceQuery } from "./router";
import { useAdmin } from "./state";
import "./projects.css";

export interface BuildRec { id: string; slug: string; meta: BuildMeta; sections: Section[]; templateId: string; templateVer: number; updatedAt: number; publishedAt: number | null; dirty: boolean }
export interface TemplateRow { id: string; version: number; name: string; sections_json: string; created_at: number; used: number }

const FAILURE_KEYS = ["whatBroke", "whatLearned", "failedOn", "lessonUrl", "tileImage", "failureEvidence", "failureChange"];
const FLOOR_KEYS = ["homeOrder", "floorImage", "floorNudgeX", "floorNudgeY"];

function pick(keys: (k: string) => boolean): Fields {
  return Object.fromEntries(Object.entries(buildFields).filter(([k]) => keys(k))) as Fields;
}

/** The section-import UI is owned by another module; loaded only when asked for and only if this build has it. */
type ImporterProps = { buildId: string; sections: Section[]; selectedSectionId: string | null; getRev: () => number; flush: () => Promise<void>; onImported: (r: { updatedAt: number; sectionId: string }) => void };
const importers = import.meta.glob<{ SectionImport: FunctionComponent<ImporterProps>; exportSection: (section: Section, slug?: string) => Promise<void> }>("./SectionPack.tsx");

function useNarrow(max = 900) {
  const query = `(max-width: ${max}px)`;
  const [narrow, setNarrow] = useState(() => typeof window !== "undefined" && window.matchMedia(query).matches);
  useEffect(() => {
    const m = window.matchMedia(query);
    const on = () => setNarrow(m.matches);
    m.addEventListener("change", on);
    on();
    return () => m.removeEventListener("change", on);
  }, [query]);
  return narrow;
}

export function BuildEditor({ build, onBack, onChanged, focusSection, focusField }: { build: BuildRec; onBack: () => void; onChanged: () => Promise<void>; focusSection?: string | null; focusField?: string | null }) {
  const { toast } = useAdmin();
  const [reloadKey, setReloadKey] = useState(0);
  const [previewSlug, setPreviewSlug] = useState(build.slug);
  const [published, setPublished] = useState(build.publishedAt !== null);
  const [dirty, setDirty] = useState(build.dirty);
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<null | "publish" | "schedule">(null);
  const [scheduleKey, setScheduleKey] = useState(0);
  const [problems, setProblems] = useState<Problem[]>([]);
  const [pane, setPane] = useState<"properties" | "sections" | "history" | "actions">("properties");
  const [editing, setEditing] = useState(true);
  const [focus, setFocus] = useState<FocusReq | null>(null);
  const [request, setRequest] = useState(0);
  const [upgrade, setUpgrade] = useState<{ from: number; to: number; added: string[]; removed: string[]; migrated: string[] } | null>(null);
  const [Importer, setImporter] = useState<FunctionComponent<ImporterProps> | null>(null);
  const [importNote, setImportNote] = useState("");
  const [drawer, setDrawer] = useState(false);
  const narrow = useNarrow();
  const live = useRef<LiveSend | null>(null);
  const drawerOpener = useRef<HTMLElement | null>(null);
  const drawerButton = useRef<HTMLButtonElement>(null);
  const aside = useRef<HTMLElement>(null);
  const path = `builds/${build.id}`;
  const toDoc = ({ slug, meta, sections }: BuildRec) => ({ slug, meta, sections });
  const a = useAutosave(toDoc(build), build.updatedAt, async (doc, updatedAt, keepalive) => {
    const saved = await api<{ updatedAt: number; problems: Problem[] }>("PATCH", path, { doc, updatedAt }, { keepalive });
    setPreviewSlug(doc.slug);
    setReloadKey((key) => key + 1);
    return saved;
  });
  const doc = a.value;
  const current = useRef(doc);
  current.current = doc;
  const selected = doc.sections.find((item) => item.sectionId === focus?.sectionId);
  const module = selected && getModule(selected.moduleId);
  const metadata = { ...doc.meta, slug: { value: doc.slug } };
  const metaFields = {
    slug: f.label("Web address slug", { max: 72, maxLines: 1 }),
    ...pick((key) => (!FAILURE_KEYS.includes(key) || doc.meta.status === "failed") && (!FLOOR_KEYS.includes(key) || doc.meta.featured)),
  };

  function openDrawer() {
    if (!drawer) drawerOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : drawerButton.current;
    setDrawer(true);
  }
  function closeDrawer() {
    setDrawer(false);
    const back = drawerOpener.current?.isConnected ? drawerOpener.current : drawerButton.current;
    requestAnimationFrame(() => back?.focus());
  }
  // Move focus into the drawer when it opens (the field inspector may already have taken it).
  useEffect(() => {
    if (!narrow || !drawer) return;
    const id = requestAnimationFrame(() => { if (!aside.current?.contains(document.activeElement)) aside.current?.focus(); });
    return () => cancelAnimationFrame(id);
  }, [drawer, narrow, pane, focus?.n]);
  useEffect(() => {
    if (!narrow || !drawer) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector("dialog[open]")) { e.preventDefault(); closeDrawer(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [narrow, drawer]);

  function choose(sectionId: string, field: string | null, jump = false, keepPane = false) {
    setFocus({ sectionId, path: field, n: performance.now() });
    if (!keepPane) { setPane("properties"); setEditing(true); if (narrow) openDrawer(); }
    if (jump) setRequest((value) => value + 1);
    replaceQuery(`build/${build.id}`, { s: sectionId, f: field });
  }

  useEffect(() => { if (focusSection) choose(focusSection, focusField ?? null, true); }, [focusSection]);

  const onPick = useCallback((msg: PickMsg) => {
    if (msg.section === "build-meta") { choose("build-meta", msg.path ?? null); return; }
    const match = findField(current.current.sections, msg);
    if (match) choose(match.sectionId, match.path);
  }, [narrow, drawer]);

  /** A validation problem selects its field: `<sectionId>.<field path>`, otherwise a project detail. */
  function selectProblem(p: Problem) {
    const section = current.current.sections.find((s) => p.path === s.sectionId || p.path.startsWith(s.sectionId + "."));
    if (section) { choose(section.sectionId, p.path === section.sectionId ? null : p.path.slice(section.sectionId.length + 1), true); return; }
    choose("build-meta", p.path.replace(/^meta\./, "") || null, true);
  }

  function edit(next: typeof doc) {
    for (const item of changedTexts(current.current.sections, next.sections)) live.current?.(item.section, item.old, item.next, item.path);
    current.current = next;
    setDirty(true);
    setProblems([]);
    a.setValue(next);
  }

  function changeMeta(field: string, value: unknown) {
    if (field === "slug") {
      const slug = (value as TextValue).value.toLowerCase().replace(/[^a-z0-9-]/g, "-");
      edit({ ...current.current, slug });
      return;
    }
    const meta = setAtPath(current.current.meta, field, value);
    const slot = walk(buildFields, current.current.meta).find((item) => item.path === field);
    if (slot?.field.kind === "text") {
      live.current?.("build-meta", (slot.value as TextValue | undefined)?.value ?? "", (value as TextValue).value, field);
    }
    edit({ ...current.current, meta });
  }

  async function run(action: () => Promise<void>, message?: string) {
    setBusy(true);
    try {
      await a.flush();
      if (a.isDirty()) return false;
      await action();
      setProblems([]);
      if (message) toast(message);
      return true;
    } catch (error) {
      if (isApiError(error)) setProblems(error.problems ?? []);
      toast(isApiError(error) ? error.error : "Could not finish this action.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function refresh() {
    const restored = await api<BuildRec>("GET", path);
    a.reset(toDoc(restored), restored.updatedAt);
    setDirty(restored.dirty);
    setPublished(restored.publishedAt !== null);
    setPreviewSlug(restored.slug);
    setReloadKey((key) => key + 1);
  }

  async function released(mode: "publish" | "schedule", r: ReviewData) {
    setScheduleKey((n) => n + 1);
    if (mode === "publish") { setPublished(true); setDirty(a.isDirty()); setProblems([]); toast("Project is live."); }
    else toast(`Scheduled "${r.title}". It goes live at the time you chose.`);
    await onChanged();
  }

  async function loadImporter() {
    setImportNote("");
    const load = importers["./SectionPack.tsx"];
    const mod = load ? await load().catch(() => null) : null;
    if (mod?.SectionImport) setImporter(() => mod.SectionImport);
    else setImportNote("Section import is not available in this build");
  }

  const showInspector = (next: typeof pane) => { setPane(pane === next ? "properties" : next); if (narrow) openDrawer(); };
  const close = () => setPane("properties");
  const changeSections = (sections: Section[]) => edit({ ...current.current, sections });
  const label = pane === "properties" ? "Selected properties" : `Project ${pane}`;
  const shown = !narrow || drawer;
  const sectionSelected = focus && focus.sectionId !== "build-meta" ? focus.sectionId : null;

  return <section class="visual-workspace project-editor" aria-label="Project editor">
    <header class="visual-workspace-toolbar">
      <div class="project-editor-identity"><button type="button" class="linkish" onClick={onBack}>All projects</button><h1>{doc.meta.title.value || "Untitled project"}</h1></div>
      <div class="visual-workspace-actions">
        <div class="seg" role="group" aria-label="Canvas mode">
          <button type="button" class={editing ? "on" : ""} aria-pressed={editing} onClick={() => setEditing(true)}>Select</button>
          <button type="button" class={!editing ? "on" : ""} aria-pressed={!editing} onClick={() => setEditing(false)}>Preview</button>
        </div>
        <button type="button" aria-pressed={pane === "properties" && focus?.sectionId === "build-meta"} onClick={() => choose("build-meta", null)}>Details</button>
        <button type="button" aria-pressed={pane === "sections"} onClick={() => showInspector("sections")}>Sections</button>
        <button type="button" aria-pressed={pane === "history"} onClick={() => showInspector("history")}>History</button>
        <button type="button" aria-pressed={pane === "actions"} onClick={() => showInspector("actions")}>Actions</button>
        {narrow && <button type="button" ref={drawerButton} class="project-drawer-open" aria-expanded={drawer} aria-controls="project-inspector" onClick={() => (drawer ? closeDrawer() : openDrawer())}>Properties panel</button>}
      </div>
      <StatusBar status={a.status} savedAt={a.savedAt} error={a.error} problems={a.problems.length ? a.problems : problems} onProblem={selectProblem}
        onPublish={() => setReview("publish")}
        publishing={busy || review !== null} dirty={dirty || !published}
        extra={<>
          <button type="button" onClick={() => void a.flush().catch(() => {})} disabled={a.status === "saving" || !a.isDirty()}>Save draft</button>
          <button type="button" disabled={busy || review !== null} onClick={() => setReview("schedule")}>Schedule</button>
        </>} />
    </header>
    <div class="visual-workspace-body">
      <Preview route={`/builds/${previewSlug}`} reloadKey={reloadKey} editMode={editing} onPick={onPick} liveRef={live}
        selection={focus ? { section: focus.sectionId, path: focus.path } : null} selectionRequest={request} />
      {narrow && drawer && <div class="project-scrim" onClick={closeDrawer} aria-hidden="true" />}
      <aside id="project-inspector" ref={aside} tabIndex={-1} class={`visual-inspector ${narrow ? "is-drawer" : ""}`} hidden={!shown} aria-label={label}>
        {narrow && <div class="project-drawer-bar"><span>{label}</span><button type="button" onClick={closeDrawer}>Close panel</button></div>}
        {pane === "sections" ? <>
          <div class="visual-inspector-heading"><h2>Sections</h2><button type="button" class="mini" onClick={close}>Properties</button></div>
          <SectionLayers sections={doc.sections} selectedId={sectionSelected} onChange={changeSections} onSelect={(id) => choose(id, null, true, true)} />
        </> : pane === "history" ? <>
          <div class="visual-inspector-heading"><h2>History</h2><button type="button" class="mini" onClick={close}>Close</button></div>
          <div class="visual-inspector-content"><Versions ownerType="build" ownerId={build.id} beforeRestore={a.flush} onRestored={refresh} refreshKey={reloadKey} expanded /></div>
        </> : pane === "actions" ? <>
          <div class="visual-inspector-heading"><h2>Actions</h2><button type="button" class="mini" onClick={close}>Close</button></div>
          <div class="visual-inspector-content project-more">
            <ScheduleControl ownerType="build" ownerId={build.id} getRev={a.rev} flush={a.flush} disabled={busy} refreshKey={scheduleKey} createForm={false} onChanged={() => void onChanged()} />
            <ExportButton getDoc={async () => { await a.flush(); return current.current; }} />
            {Importer
              ? <Importer buildId={build.id} sections={doc.sections} selectedSectionId={sectionSelected} getRev={a.rev} flush={a.flush}
                onImported={(r) => void refresh().then(() => { choose(r.sectionId, null, true); toast("Section imported."); })} />
              : <button type="button" disabled={busy} onClick={() => void loadImporter()}>Import a section (.zip)</button>}
            {importNote && <p class="muted small" role="status">{importNote}</p>}
            <button type="button" disabled={busy || !doc.sections.some((s) => s.sectionId === sectionSelected)} onClick={() => void (async () => {
              const sec = current.current.sections.find((s) => s.sectionId === sectionSelected);
              const mod = await importers["./SectionPack.tsx"]?.().catch(() => null);
              if (!sec || !mod) { toast("Select a section first."); return; }
              try { await a.flush(); await mod.exportSection(sec, current.current.slug); } catch { toast("Could not export the section."); }
            })()}>Export selected section (.zip)</button>
            <button type="button" disabled={busy} onClick={() => void run(async () => setUpgrade(await api("POST", path + "/upgrade", { apply: false })))}>Check template update</button>
            {upgrade && <div class="notice">
              <p>{upgrade.from === upgrade.to ? "Project uses the latest template." : `Template update v${upgrade.from} to v${upgrade.to}`}</p>
              {upgrade.from !== upgrade.to && <><ul>{upgrade.added.map((name) => <li>Adds {name}</li>)}{upgrade.removed.map((name) => <li>Removes {name}</li>)}{upgrade.migrated.map((name) => <li>Updates {name}</li>)}</ul>
                <button type="button" disabled={busy} onClick={() => void run(async () => { await api("POST", path + "/upgrade", { apply: true }); setUpgrade(null); await refresh(); await onChanged(); }, "Template updated.")}>Apply update</button></>}
            </div>}
            {published && <button type="button" disabled={busy} onClick={() => void run(async () => { await api("POST", path + "/unpublish", {}); setPublished(false); setScheduleKey((n) => n + 1); await onChanged(); }, "Project taken offline.")}>Take offline</button>}
            <button type="button" disabled={busy} class="danger" onClick={async () => {
              if (confirm(`Move "${current.current.meta.title.value}" to Trash? It comes off the site. You can restore it from Trash. Restoring brings it back as a draft.`) &&
                await run(async () => { await api("DELETE", path); await onChanged(); }, "Project moved to Trash.")) onBack();
            }}>Move to Trash</button>
          </div>
        </> : focus?.sectionId === "build-meta" ? (
          <FieldInspector title="Project details" fields={metaFields} content={metadata} focus={focus} onPick={(field) => choose("build-meta", field, true)} onChange={changeMeta} onClose={() => setFocus(null)} />
        ) : focus && selected && module ? (
          <FieldInspector title={module.name} fields={module.fields} content={selected.content} focus={focus} onPick={(field) => choose(selected.sectionId, field, true)} onClose={() => setFocus(null)}
            onChange={(field, value) => changeSections(current.current.sections.map((item) => item.sectionId === selected.sectionId ? { ...item, content: setAtPath(item.content, field, value) } : item))} />
        ) : <>
          <div class="visual-inspector-heading"><h2>Properties</h2></div>
          <div class="visual-inspector-content visual-inspector-empty">
            <p>{editing ? "Select an element in the preview to edit it here." : "Switch to Select mode to pick elements in the preview."}</p>
            <button type="button" onClick={() => choose("build-meta", "selectorImage")}>Add a project image</button>
            <button type="button" onClick={() => choose("build-meta", null)}>Open project details</button>
          </div>
        </>}
      </aside>
    </div>
    {review && <ReleaseReview owner="build" id={build.id} mode={review} flush={a.flush} onConfirm={confirmRelease("build", build.id)} onDone={released} onClose={() => setReview(null)} />}
  </section>;
}

interface PendingRow { id: string; title: string; wasFeatured: boolean; featured: boolean; wasOrder: number; order: number }

export function HomePlacement({ builds, onOpen, onChanged }: { builds: BuildRec[]; onOpen: (id: string) => void; onChanged: () => Promise<void> }) {
  const { toast } = useAdmin();
  const featured = builds.filter((b) => b.meta.featured).sort((x, y) => x.meta.homeOrder - y.meta.homeOrder);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<PendingRow[]>([]);
  const [reload, setReload] = useState(0);
  // Edits made in a build editor do not refresh the app's copy, so fetch fresh drafts before anything here saves.
  useEffect(() => { void onChanged(); }, []);
  const sig = builds.map((b) => `${b.id}${b.updatedAt}`).join();
  useEffect(() => { void api<{ pending: PendingRow[] }>("GET", "placement/status").then((r) => setPending(r.pending), () => setPending([])); }, [sig, reload]);
  const save = async (list: BuildRec[]) => {
    setBusy(true);
    try {
      for (const [i, b] of list.entries()) {
        if (b.meta.homeOrder === i + 1) continue;
        await api("PATCH", `builds/${b.id}`, { doc: { slug: b.slug, meta: { ...b.meta, homeOrder: i + 1 }, sections: b.sections }, updatedAt: b.updatedAt });
      }
      toast("Order saved as a draft. Press Publish order to put it live.");
      await onChanged();
    } catch (e) { toast(isApiError(e) ? e.error : "Could not save"); } finally { setBusy(false); }
  };
  const move = (i: number, d: number) => { const a = [...featured]; const [x] = a.splice(i, 1); a.splice(i + d, 0, x!); void save(a); };
  const publishOrder = async () => {
    setBusy(true);
    try {
      const r = await api<{ published: number }>("POST", "placement/publish", {});
      toast(r.published ? `Home order is live (${r.published} build${r.published === 1 ? "" : "s"} updated).` : "Nothing to publish.");
      setReload((n) => n + 1);
      await onChanged();
    } catch (e) { toast(isApiError(e) ? e.error : "Could not publish the order"); } finally { setBusy(false); }
  };
  const { listRef, drag, down, shift } = useDragList((from, to) => move(from, to - from));
  const unpublishedOnly = featured.filter((b) => !b.publishedAt);
  return (
    <div class="split">
      <div class="editor">
        <h1>Home placement</h1>
        <p class="muted">Drag a row (or use Move up / Move down) to set the order of the Home floor, then press Publish order. Turn "Featured on the Home floor" on inside a build to add it.</p>
        <div class="statusbar placement-bar">
          <span class="status" role="status">{pending.length ? `${pending.length} build${pending.length === 1 ? " has" : "s have"} a Home change that is not live yet` : "Home order is live"}</span>
          <button type="button" class="primary" disabled={busy || pending.length === 0} onClick={publishOrder}>Publish order</button>
        </div>
        {featured.length === 0 ? <div class="empty"><p><strong>Nothing on the Home floor yet.</strong></p><p class="muted">Open a build and switch on "Featured on the Home floor".</p></div> : (
          <ol class={`sections ${drag ? "is-dragging" : ""}`} ref={listRef}>
            {featured.map((b, i) => (
              <li class={`section ${drag?.from === i ? "is-lifted" : ""}`} key={b.id} style={shift(i)}><div class="section-bar">
                <span class="drag-handle" onPointerDown={down(i)} title="Drag to reorder" aria-hidden="true"><span></span><span></span><span></span></span>
                <button type="button" class="section-toggle" onClick={() => onOpen(b.id)}><span class="num">{i + 1}</span> {b.meta.title.value}{!b.publishedAt ? " (not published)" : ""}</button>
                <span class="section-actions">
                  <button type="button" class="mini" disabled={busy || i === 0} onClick={() => move(i, -1)}>Move up</button>
                  <button type="button" class="mini" disabled={busy || i === featured.length - 1} onClick={() => move(i, 1)}>Move down</button>
                </span>
              </div></li>
            ))}
          </ol>
        )}
        {unpublishedOnly.length > 0 && <p class="muted small">{unpublishedOnly.map((b) => b.meta.title.value).join(", ")} {unpublishedOnly.length === 1 ? "is" : "are"} not published yet, so {unpublishedOnly.length === 1 ? "it" : "they"} will not appear on Home until you publish {unpublishedOnly.length === 1 ? "it" : "them"}.</p>}
      </div>
      <Preview route="/" reloadKey={reload + (featured.reduce((n, b) => n + b.updatedAt, 0) % 100000)} />
    </div>
  );
}
