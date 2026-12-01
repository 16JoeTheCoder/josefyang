/** Project packs in the admin: import a <slug>.zip as a draft build, export a build as one. Format: docs/PROJECT-PACK.md. */
import { strToU8, zipSync } from "fflate";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Section } from "../core/module";
import { docFromPack, listFileRefs, packFromDoc, type PackCheck, type UploadedMedia } from "../core/pack";
import authoringText from "../../docs/AUTHORING-PROMPT.md?raw";
import docText from "../../docs/PROJECT-PACK.md?raw";
import sectionDocText from "../../docs/SECTION-PACK.md?raw";
import { api, isApiError } from "./api";
import type { BuildRec } from "./Builds";
import { download, dropLease, fetchMediaBytes, errText, isAbort, isLost, mbText, newLease, Progress, readArchive, reconcileCommit, uploadLeased, type Prog, type ReadJob } from "./pack-kit";
import { useAdmin } from "./state";

export const downloadPackDoc = () => download(new Blob([docText], { type: "text/markdown" }), "PROJECT-PACK.md");
export const downloadSectionDoc = () => download(new Blob([sectionDocText], { type: "text/markdown" }), "SECTION-PACK.md");
export const downloadAuthoringPrompt = () => download(new Blob([authoringText], { type: "text/markdown" }), "AUTHORING-PROMPT.md");

/** Export: same format as import, so export then import round-trips. */
export async function exportProject(doc: { slug: string; meta: unknown; sections: Section[] }) {
  const { project, files } = packFromDoc(doc);
  const out: Record<string, Uint8Array | [Uint8Array, { level: 0 }]> = { "project.json": strToU8(JSON.stringify(project, null, 2)) };
  for (const f of files) {
    out[f.name] = [await fetchMediaBytes(f.url), { level: 0 }];
  }
  download(new Blob([zipSync(out) as BlobPart], { type: "application/zip" }), `${doc.slug}.zip`);
}

/** `target` is the authoritative id + draft revision captured when the dry run was checked; the commit uses exactly it. */
interface Loaded { name: string; check: PackCheck; files: Record<string, Uint8Array>; existing: BuildRec | null; target: { id: string; updatedAt: number } | null; lease: string }
type Step = { file: string; state: "wait" | "busy" | "done" | "fail"; note?: string };
type Phase = "idle" | "reading" | "ready" | "importing" | "saving";

/** Read the target fresh: the dry run is approved against this exact revision, never a later refresh. */
async function targetFor(slug: string): Promise<BuildRec | null> {
  const list = await api<{ id: string; slug: string }[]>("GET", "builds?view=summary");
  const hit = list.find((b) => b.slug === slug);
  return hit ? api<BuildRec>("GET", `builds/${hit.id}`) : null;
}

export function ImportProject({ builds, onOpen, onChanged }: { builds: BuildRec[]; onOpen: (id: string) => void; onChanged: () => Promise<void> }) {
  const { toast, refreshMedia } = useAdmin();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [errs, setErrs] = useState<string[]>([]);
  const [info, setInfo] = useState("");
  const [steps, setSteps] = useState<Step[]>([]);
  const [phase, setPhase] = useState<Phase>("idle");
  const [prog, setProg] = useState<Prog>({ label: "", done: 0, total: 1 });
  const [status, setStatus] = useState("");
  const [stale, setStale] = useState(false);
  const [over, setOver] = useState(false);
  const req = useRef(0);
  const job = useRef<ReadJob | null>(null);
  const abort = useRef<AbortController | null>(null);
  const pick = useRef<HTMLInputElement>(null);
  void builds;

  useEffect(() => () => { job.current?.cancel(); abort.current?.abort(); }, []);

  const reset = () => { setLoaded(null); setSteps([]); setStale(false); setPhase("idle"); setStatus(""); };

  const load = async (file: File | undefined) => {
    // A new choice supersedes everything before it: the old worker stops and its late result is ignored.
    job.current?.cancel(); job.current = null;
    const id = ++req.current;
    setLoaded(null); setErrs([]); setInfo(""); setSteps([]); setStale(false);
    if (!file) { setPhase("idle"); return; }
    setPhase("reading");
    setProg({ label: "Checking the zip", done: 0, total: 1 });
    setStatus(`Checking ${file.name}…`);
    try {
      const j = readArchive(file, { expect: "project", onProgress: (p) => { if (id === req.current) { setProg({ label: p.label, done: p.done, total: p.total }); setStatus((s) => (s === p.label ? s : p.label)); } } });
      job.current = j;
      const r = await j.promise;
      if (id !== req.current) return;
      job.current = null;
      if (!r.ok || !r.project?.pack) { setErrs(r.problems.length ? r.problems : ["This does not look like a project pack."]); setPhase("idle"); setStatus(""); return; }
      const existing = await targetFor(r.project.pack.slug);
      if (id !== req.current) return;
      setLoaded({ name: file.name, check: r.project, files: r.files, existing, target: existing ? { id: existing.id, updatedAt: existing.updatedAt } : null, lease: newLease() });
      setPhase("ready");
      setStatus(`${file.name} is valid and ready to review.`);
    } catch (x) {
      if (id !== req.current) return;
      setErrs([errText(x, "That file could not be opened as a zip.")]);
      setPhase("idle"); setStatus("");
    }
  };

  /** Stale review: re-read the target and show the new reviewed revision without picking the zip again. */
  const recheck = async () => {
    if (!loaded?.check.pack) return;
    try {
      const existing = await targetFor(loaded.check.pack.slug);
      setLoaded({ ...loaded, existing, target: existing ? { id: existing.id, updatedAt: existing.updatedAt } : null });
      setStale(false); setErrs([]); setInfo("Checked again against the project as it is now. Review it, then import.");
    } catch (x) { setErrs([errText(x, "Could not check the project")]); }
  };

  const cancel = () => {
    if (phase === "reading") { req.current++; job.current?.cancel(); job.current = null; reset(); setStatus("Cancelled. Nothing was imported."); return; }
    if (phase === "importing") {
      abort.current?.abort();
      if (loaded) { void dropLease(loaded.lease); setLoaded({ ...loaded, lease: newLease() }); }
      setSteps([]); setPhase("ready"); setStatus("Cancelled before saving. The files uploaded so far were removed and nothing was imported.");
      return;
    }
    reset(); setStatus("");
  };

  const run = async () => {
    if (!loaded?.check.pack) return;
    const { pack } = loaded.check;
    const used = [...new Set(listFileRefs(pack).map((r) => r.file))];
    const ctl = new AbortController();
    abort.current = ctl;
    const lease = loaded.lease;
    const target = loaded.target;
    setErrs([]); setInfo(""); setStale(false);
    setPhase("importing");
    setSteps(used.map((file) => ({ file, state: "wait" as const })));
    const set = (file: string, state: Step["state"], note?: string) => setSteps((s) => s.map((x) => (x.file === file ? { ...x, state, note } : x)));
    const map: Record<string, UploadedMedia> = {};
    let sent = false;
    try {
      // Reject a stale review before uploading anything (the server checks the same token again at commit).
      if (target) {
        const now = await api<BuildRec>("GET", `builds/${target.id}`);
        if (now.updatedAt !== target.updatedAt) { setStale(true); throw new Error("This project changed after you checked the pack. Nothing was imported. Check it again."); }
      }
      let n = 0;
      for (const name of used) {
        set(name, "busy");
        setProg({ label: "Uploading files", done: n, total: used.length });
        setStatus(`Uploading ${name} (${n + 1} of ${used.length})`);
        try {
          const r = await uploadLeased(name, loaded.files[name]!, lease, ctl.signal);
          map[name] = r.media;
          set(name, "done", r.warning);
        } catch (x) {
          if (isAbort(x)) return;
          const msg = errText(x, "Upload failed");
          set(name, "fail", msg);
          throw new Error(`${name}: ${msg}`);
        }
        n++;
      }
      setProg({ label: "Saving the draft", done: used.length, total: used.length });
      setStatus("Saving the draft…");
      setPhase("saving");
      const doc = docFromPack(pack, map);
      if (doc.problems.length) throw new Error(doc.problems[0]);
      // One commit: update against the reviewed revision, or create on the pack's address (a racing writer gets a clear 409).
      sent = true;
      const r = await api<{ id: string; created: boolean; problems: { label: string; message: string }[] }>("POST", "builds/import",
        { doc: { slug: doc.slug, meta: doc.meta, sections: doc.sections }, target, lease });
      // Committed. Anything after this is a refresh: a failure here must never undo the saved draft.
      const msg = `${r.created ? "Imported" : "Updated the draft of"} "${pack.slug}" as a draft.${r.problems.length ? ` ${r.problems.length} thing${r.problems.length === 1 ? "" : "s"} to fix before publishing.` : ""}`;
      reset();
      setStatus(msg);
      try { await refreshMedia(); await onChanged(); toast(msg); onOpen(r.id); }
      catch { toast(`${msg} The list could not refresh; reload the admin to see it.`); }
    } catch (x) {
      if (isAbort(x)) return;
      let text = errText(x, "Import failed");
      if (sent && isApiError(x) && x.status === 409) setStale(true);
      if (sent && isLost(x)) {
        // No response: find out whether this attempt landed before anything is offered again.
        setStatus("Checking whether the first attempt was saved…");
        const rec = await reconcileCommit({ lease, buildId: target?.id ?? null, slug: pack.slug, reviewedAt: target?.updatedAt ?? null });
        text = rec.message;
        if (rec.state === "committed") { reset(); setStatus(rec.message); await refreshMedia().catch(() => undefined); await onChanged().catch(() => undefined); toast(rec.message); return; }
        if (rec.state !== "not-committed") setStale(true);
      }
      setErrs([text]);
      setPhase("ready");
      await refreshMedia().catch(() => undefined);
    }
  };

  useEffect(() => { if (phase === "idle" && pick.current && errs.length === 0 && status.startsWith("Cancelled")) pick.current.focus(); }, [phase, status, errs.length]);

  const c = loaded?.check;
  const busy = phase === "reading" || phase === "importing" || phase === "saving";
  const used = c?.pack ? new Set(listFileRefs(c.pack).map((r) => r.file)).size : 0;
  const bytes = loaded ? Object.values(loaded.files).reduce((n, b) => n + b.length, 0) : 0;
  return (
    <section class="import" aria-labelledby="imp-h">
      <h2 id="imp-h">Import project (.zip)</h2>
      <label class={`drop ${over ? "over-drop" : ""}`}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); if (phase !== "importing" && phase !== "saving") void load(e.dataTransfer?.files[0]); }}>
        <span>Drop a project pack here, or choose a file</span>
        <input ref={pick} type="file" accept=".zip,application/zip" disabled={phase === "importing" || phase === "saving"} aria-label="Choose a project pack (.zip)" onChange={(e) => { const i = e.target as HTMLInputElement; void load(i.files?.[0]); i.value = ""; }} />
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
          <p class="warn">{loaded ? "The import did not finish:" : "This pack cannot be imported yet:"}</p>
          <ul>{errs.map((m) => <li>{m}</li>)}</ul>
          {stale && loaded && <div class="row-actions"><button type="button" onClick={recheck}>Check again</button></div>}
        </div>
      )}
      {info && <p class="muted small" role="status">{info}</p>}
      {loaded && c?.summary && (
        <div class="notice import-summary" data-testid="import-summary">
          <p><strong>{loaded.name}</strong></p>
          <p>{loaded.existing
            ? <>A build at /builds/{c.summary.slug} already exists ("{loaded.existing.meta.title.value}"). Importing replaces its <strong>draft</strong> and keeps the same build. The live page does not change until you publish.</>
            : <>This creates a <strong>new draft build</strong> at /builds/{c.summary.slug}. Nothing goes live until you publish it.</>}</p>
          <dl class="pack-facts">
            <dt>Target</dt><dd>{loaded.existing ? `/builds/${c.summary.slug}` : `New draft at /builds/${c.summary.slug}`}</dd>
            {loaded.target && <><dt>Reviewed revision</dt><dd>{new Date(loaded.target.updatedAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "medium", timeZone: "Asia/Jakarta" })} (saved draft; the import is refused if it changes)</dd></>}
            <dt>Contents</dt><dd>{c.summary.sections} section{c.summary.sections === 1 ? "" : "s"}, {c.summary.images} image{c.summary.images === 1 ? "" : "s"}, {c.summary.videos} video{c.summary.videos === 1 ? "" : "s"}</dd>
            <dt>Files to upload</dt><dd>{used} ({mbText(bytes)} unpacked). They stay private until a publish uses them.</dd>
          </dl>
          {c.warnings.length > 0 && <ul class="import-summary">{c.warnings.map((w) => <li class="muted">{w}</li>)}</ul>}
          {phase !== "ready" && steps.length > 0 && (
            <>
              <Progress p={prog} status={status} />
              <ul class="import-progress">
                {steps.map((s) => <li><span>{s.state === "done" ? "Done" : s.state === "busy" ? "Uploading" : s.state === "fail" ? "Failed" : "Waiting"}</span><span>{s.file}</span>{s.note && <span class="muted small">{s.note}</span>}</li>)}
              </ul>
            </>
          )}
          <div class="row-actions">
            <button type="button" class="primary" disabled={busy || stale} onClick={run}>{phase === "importing" ? "Importing…" : phase === "saving" ? "Saving…" : errs.length ? "Try again" : loaded.existing ? "Update the draft" : "Create the draft"}</button>
            <button type="button" disabled={phase === "saving"} onClick={cancel}>Cancel</button>
          </div>
        </div>
      )}
    </section>
  );
}

export function PackHelp() {
  return (
    <p class="muted small">
      <button type="button" class="linkish" onClick={downloadPackDoc}>How to make a project pack</button> (PROJECT-PACK.md) ·{" "}
      <button type="button" class="linkish" onClick={downloadSectionDoc}>single-section archive</button> ·{" "}
      <button type="button" class="linkish" onClick={downloadAuthoringPrompt}>prompt for an AI author</button>
    </p>
  );
}

export function ExportButton({ getDoc }: { getDoc: () => Promise<{ slug: string; meta: unknown; sections: Section[] }> }) {
  const { toast } = useAdmin();
  const [busy, setBusy] = useState(false);
  return (
    <button type="button" disabled={busy} onClick={async () => {
      setBusy(true);
      try { await exportProject(await getDoc()); } catch (x) { toast(x instanceof Error ? x.message : "Export failed"); } finally { setBusy(false); }
    }}>{busy ? "Exporting…" : "Export project (.zip)"}</button>
  );
}

