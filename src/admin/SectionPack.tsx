/** Single-section archives (josefyang-section/1): insert or replace ONE section of the open project as a draft. Format: docs/SECTION-PACK.md. */
import { strToU8, zipSync } from "fflate";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import type { Section } from "../core/module";
import { docFromSection, packFromSection, sectionFiles, type SectionCheck, type UploadedMedia } from "../core/pack";
import { modules } from "../core/registry";
import { api, isApiError } from "./api";
import { download, dropLease, fetchMediaBytes, errText, isAbort, isLost, mbText, newLease, Progress, readArchive, reconcileCommit, uploadLeased, type Prog, type ReadJob } from "./pack-kit";
import { formatIn } from "./time";
import { useAdmin } from "./state";

export interface SectionImportProps {
  buildId: string;
  sections: Section[];
  selectedSectionId: string | null;
  /** The saved draft revision of the open project (call after `flush`). */
  getRev: () => number;
  flush: () => Promise<void>;
  onImported: (r: { updatedAt: number; sectionId: string }) => void;
}

/** Export one section as a section archive; same format as import, so export then import round-trips. */
export async function exportSection(section: Section, projectSlug = "section") {
  const { manifest, files } = packFromSection(section);
  const out: Record<string, Uint8Array | [Uint8Array, { level: 0 }]> = { "section.json": strToU8(JSON.stringify(manifest, null, 2)) };
  for (const f of files) {
    out[f.name] = [await fetchMediaBytes(f.url), { level: 0 }];
  }
  download(new Blob([zipSync(out) as BlobPart], { type: "application/zip" }), `${projectSlug}-${section.sectionId}.zip`);
}

export function ExportSectionButton({ section, projectSlug }: { section: Section | null; projectSlug?: string }) {
  const { toast } = useAdmin();
  const [busy, setBusy] = useState(false);
  return (
    <button type="button" disabled={busy || !section} onClick={async () => {
      if (!section) return;
      setBusy(true);
      try { await exportSection(section, projectSlug); } catch (x) { toast(errText(x, "Export failed")); } finally { setBusy(false); }
    }}>{busy ? "Exporting…" : "Export this section (.zip)"}</button>
  );
}

interface Loaded {
  name: string; check: SectionCheck; files: Record<string, Uint8Array>; lease: string;
  reviewed: number; build: { slug: string; title: string };
  /** What the dry run saw: the choices below refer to these ids, so the commit matches what was reviewed. */
  snap: Section[]; selected: string | null;
}
type Phase = "idle" | "reading" | "ready" | "importing" | "saving";
type Where = "after" | "end" | "top";

const label = (s: Section) => `${modules[s.moduleId]?.name ?? s.moduleId} (${s.sectionId})`;
function nextId(sections: Section[], moduleId: string) {
  const ids = new Set(sections.map((s) => s.sectionId));
  let id = moduleId;
  for (let n = 2; ids.has(id); n++) id = `${moduleId}-${n}`;
  return id;
}

export function SectionImport(p: SectionImportProps) {
  const { toast, refreshMedia } = useAdmin();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [errs, setErrs] = useState<string[]>([]);
  const [info, setInfo] = useState("");
  const [phase, setPhase] = useState<Phase>("idle");
  const [prog, setProg] = useState<Prog>({ label: "", done: 0, total: 1 });
  const [status, setStatus] = useState("");
  const [stale, setStale] = useState(false);
  const [over, setOver] = useState(false);
  const [mode, setMode] = useState<"insert" | "replace">("insert");
  const [where, setWhere] = useState<Where | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const req = useRef(0);
  const job = useRef<ReadJob | null>(null);
  const abort = useRef<AbortController | null>(null);
  const uid = useId();

  useEffect(() => () => { job.current?.cancel(); abort.current?.abort(); }, []);

  const reset = () => { setLoaded(null); setStale(false); setPhase("idle"); setWhere(null); setTarget(null); setMode("insert"); };

  /** Flush the editor, then read the saved revision and the project's current sections: the dry run is for exactly this. */
  const snapshot = async () => {
    await p.flush();
    const reviewed = p.getRev();
    const b = await api<{ slug: string; meta: { title: { value: string } }; updatedAt: number }>("GET", `builds/${p.buildId}`);
    return { reviewed, build: { slug: b.slug, title: b.meta.title.value }, serverRev: b.updatedAt, snap: p.sections, selected: p.selectedSectionId };
  };

  const load = async (file: File | undefined) => {
    job.current?.cancel(); job.current = null;
    const id = ++req.current;
    setLoaded(null); setErrs([]); setInfo(""); setStale(false); setWhere(null); setTarget(null);
    if (!file) { setPhase("idle"); return; }
    setPhase("reading");
    setProg({ label: "Checking the zip", done: 0, total: 1 });
    setStatus(`Checking ${file.name}…`);
    try {
      const j = readArchive(file, { expect: "section", onProgress: (x) => { if (id === req.current) { setProg({ label: x.label, done: x.done, total: x.total }); setStatus((s) => (s === x.label ? s : x.label)); } } });
      job.current = j;
      const r = await j.promise;
      if (id !== req.current) return;
      job.current = null;
      if (!r.ok || !r.section?.section) { setErrs(r.problems.length ? r.problems : ["This does not look like a section archive."]); setPhase("idle"); setStatus(""); return; }
      const s = await snapshot();
      if (id !== req.current) return;
      setLoaded({ name: file.name, check: r.section, files: r.files, lease: newLease(), reviewed: s.reviewed, build: s.build, snap: s.snap, selected: s.selected });
      setMode("insert");
      setPhase("ready");
      setStatus(`${file.name} is valid and ready to review.`);
      if (s.serverRev !== s.reviewed) { setStale(true); setErrs(["This project was saved somewhere else after this editor loaded it. Reload the editor, then check the archive again."]); }
    } catch (x) {
      if (id !== req.current) return;
      setErrs([errText(x, "That file could not be opened as a zip.")]);
      setPhase("idle"); setStatus("");
    }
  };

  const recheck = async () => {
    if (!loaded) return;
    try {
      const s = await snapshot();
      if (s.serverRev !== s.reviewed) { setErrs(["The editor is behind the saved project. Reload the editor, then check the archive again."]); return; }
      setLoaded({ ...loaded, reviewed: s.reviewed, build: s.build, snap: s.snap, selected: s.selected });
      setWhere(null); setTarget(null);
      setStale(false); setErrs([]); setInfo("Checked again against the project as it is now. Review it, then import.");
    } catch (x) { setErrs([errText(x, "Could not check the project")]); }
  };

  const cancel = () => {
    if (phase === "reading") { req.current++; job.current?.cancel(); job.current = null; reset(); setStatus("Cancelled. Nothing was imported."); return; }
    if (phase === "importing") {
      abort.current?.abort();
      if (loaded) { void dropLease(loaded.lease); setLoaded({ ...loaded, lease: newLease() }); }
      setPhase("ready"); setStatus("Cancelled before saving. The files uploaded so far were removed and nothing was imported.");
      return;
    }
    reset(); setStatus("");
  };

  const sec = loaded?.check.section ?? null;
  const same = loaded && sec ? loaded.snap.filter((s) => s.moduleId === sec.moduleId) : [];
  const effWhere: Where = where ?? (loaded?.selected ? "after" : "end");
  const effTarget = target ?? (same.find((s) => s.sectionId === loaded?.selected) ?? same[0])?.sectionId ?? null;
  const after = loaded?.snap.find((s) => s.sectionId === loaded.selected) ?? null;
  const replacing = loaded && mode === "replace" ? loaded.snap.find((s) => s.sectionId === effTarget) ?? null : null;

  const run = async () => {
    if (!loaded || !sec) return;
    const files = sectionFiles(sec);
    const ctl = new AbortController();
    abort.current = ctl;
    const lease = loaded.lease;
    setErrs([]); setInfo(""); setStale(false);
    setPhase("importing");
    const map: Record<string, UploadedMedia> = {};
    let sent = false;
    try {
      let n = 0;
      for (const name of files) {
        setProg({ label: "Uploading files", done: n, total: files.length });
        setStatus(`Uploading ${name} (${n + 1} of ${files.length})`);
        try { map[name] = (await uploadLeased(name, loaded.files[name]!, lease, ctl.signal)).media; }
        catch (x) { if (isAbort(x)) return; throw new Error(`${name}: ${errText(x, "Upload failed")}`); }
        n++;
      }
      setProg({ label: "Saving the section", done: files.length, total: files.length });
      setStatus("Saving the section…");
      setPhase("saving");
      const doc = docFromSection(sec, map);
      if (doc.problems.length) throw new Error(doc.problems[0]);
      const body: Record<string, unknown> = { section: { moduleId: doc.moduleId, content: doc.content }, mode, updatedAt: loaded.reviewed, lease };
      if (mode === "replace") body.targetSectionId = effTarget;
      else if (effWhere === "top") body.afterSectionId = "";
      else if (effWhere === "after" && loaded.selected) body.afterSectionId = loaded.selected;
      sent = true;
      const r = await api<{ updatedAt: number; sectionId: string; mode: string; problems: unknown[] }>("POST", `builds/${p.buildId}/sections/import`, body);
      const msg = `${mode === "replace" ? "Replaced" : "Inserted"} the section (${r.sectionId}) in the draft. Nothing is live until you publish.`;
      reset(); setStatus(msg);
      p.onImported({ updatedAt: r.updatedAt, sectionId: r.sectionId });
      await refreshMedia().catch(() => undefined);
      toast(msg);
    } catch (x) {
      if (isAbort(x)) return;
      let text = errText(x, "Import failed");
      if (sent && isApiError(x) && x.status === 409) setStale(true);
      if (sent && isLost(x)) {
        setStatus("Checking whether the first attempt was saved…");
        const rec = await reconcileCommit({ lease, buildId: p.buildId, slug: loaded.build.slug, reviewedAt: loaded.reviewed });
        text = rec.message;
        if (rec.state === "committed") { reset(); setStatus(rec.message); toast(rec.message); await refreshMedia().catch(() => undefined); return; }
        if (rec.state !== "not-committed") setStale(true);
      }
      setErrs([text]);
      setPhase("ready");
      await refreshMedia().catch(() => undefined);
    }
  };

  const c = loaded?.check;
  const busy = phase === "reading" || phase === "importing" || phase === "saving";
  const bytes = loaded ? Object.values(loaded.files).reduce((n, b) => n + b.length, 0) : 0;
  const mod = c?.summary ? modules[c.summary.moduleId] : null;
  const effect = !loaded || !mod ? "" : mode === "replace"
    ? replacing ? `Replaces the content of ${label(replacing)}. Its id stays "${replacing.sectionId}", it stays in the same place, and the other ${loaded.snap.length - 1} section${loaded.snap.length === 2 ? "" : "s"} are not touched.` : "Choose the section to replace."
    : `Adds a new "${mod.name}" section with the id "${nextId(loaded.snap, mod.id)}" ${effWhere === "top" ? "at the top" : effWhere === "end" || !after ? "at the end" : `after ${label(after)}`}. The ${loaded.snap.length} existing section${loaded.snap.length === 1 ? "" : "s"} are not touched.`;
  return (
    <section class="import pack-section" aria-labelledby={`${uid}-h`}>
      <h3 id={`${uid}-h`}>Import a section (.zip)</h3>
      <label class={`drop ${over ? "over-drop" : ""}`}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); if (phase !== "importing" && phase !== "saving") void load(e.dataTransfer?.files[0]); }}>
        <span>Drop a section archive here, or choose a file</span>
        <input type="file" accept=".zip,application/zip" disabled={phase === "importing" || phase === "saving"} aria-label="Choose a section archive (.zip)" onChange={(e) => { const i = e.target as HTMLInputElement; void load(i.files?.[0]); i.value = ""; }} />
      </label>
      {phase === "reading" && (
        <div class="notice">
          <Progress p={prog} status={status} />
          <div class="row-actions"><button type="button" onClick={cancel}>Cancel</button></div>
        </div>
      )}
      {phase !== "reading" && status && !loaded && !errs.length && <p class="muted small" role="status" aria-live="polite">{status}</p>}
      {errs.length > 0 && (
        <div class="notice" role="alert">
          <p class="warn">{loaded ? "The import did not finish:" : "This archive cannot be imported yet:"}</p>
          <ul>{errs.map((m) => <li>{m}</li>)}</ul>
          {stale && loaded && <div class="row-actions"><button type="button" onClick={recheck}>Check again</button></div>}
        </div>
      )}
      {info && <p class="muted small" role="status">{info}</p>}
      {loaded && c?.summary && (
        <div class="notice import-summary" data-testid="section-import-summary">
          <p><strong>{loaded.name}</strong></p>
          <dl class="pack-facts">
            <dt>Project</dt><dd>{loaded.build.title} (/builds/{loaded.build.slug})</dd>
            <dt>Reviewed revision</dt><dd>{formatIn(loaded.reviewed)} (the import is refused if the project is saved again first)</dd>
            <dt>Module</dt><dd>{c.summary.moduleName} ({c.summary.moduleId}){c.summary.name ? `, "${c.summary.name}"` : ""}</dd>
            <dt>Assets</dt><dd>{c.summary.images} image{c.summary.images === 1 ? "" : "s"}, {c.summary.videos} video{c.summary.videos === 1 ? "" : "s"} ({mbText(bytes)} unpacked), private until published</dd>
          </dl>
          <fieldset class="pack-choice" disabled={busy}>
            <legend>What should happen</legend>
            <label><input type="radio" name={`${uid}-mode`} checked={mode === "insert"} onChange={() => setMode("insert")} /> Insert as a new section</label>
            {mode === "insert" && (
              <label>Position
                <select value={effWhere} aria-label="Where to insert" onChange={(e) => setWhere((e.target as HTMLSelectElement).value as Where)}>
                  {after && <option value="after">After {label(after)}</option>}
                  <option value="end">At the end</option>
                  <option value="top">At the top</option>
                </select>
              </label>
            )}
            <label><input type="radio" name={`${uid}-mode`} checked={mode === "replace"} disabled={!same.length} onChange={() => setMode("replace")} /> Replace an existing {c.summary.moduleName} section</label>
            {!same.length && <p class="pack-note">This project has no {c.summary.moduleName} section to replace.</p>}
            {mode === "replace" && same.length > 0 && (
              <label>Section
                <select value={effTarget ?? ""} aria-label="Section to replace" onChange={(e) => setTarget((e.target as HTMLSelectElement).value)}>
                  {same.map((s) => <option value={s.sectionId}>{label(s)}</option>)}
                </select>
              </label>
            )}
          </fieldset>
          <p>{effect} The live page does not change until you publish.</p>
          {c.warnings.length > 0 && <ul class="import-summary">{c.warnings.map((w) => <li class="muted">{w}</li>)}</ul>}
          {(phase === "importing" || phase === "saving") && <Progress p={prog} status={status} />}
          <div class="row-actions">
            <button type="button" class="primary" disabled={busy || stale || (mode === "replace" && !replacing)} onClick={run}>{phase === "importing" ? "Importing…" : phase === "saving" ? "Saving…" : errs.length ? "Try again" : mode === "replace" ? "Replace the section" : "Insert the section"}</button>
            <button type="button" disabled={phase === "saving"} onClick={cancel}>Cancel</button>
          </div>
        </div>
      )}
    </section>
  );
}

export default SectionImport;
