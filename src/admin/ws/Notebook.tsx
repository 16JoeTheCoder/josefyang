/**
 * Projects (the Notebook). Write a project up, drop pictures in, export it for an AI to build the page.
 * Autosaves (700 ms after you stop) with a rev check, mirrors every keystroke to this device, has its own undo/redo,
 * keeps a history you can restore, and asks before any big delete. Works against the API or the demo store.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { WsProps } from "../App";
import { apiStore, type Note, type NoteImage, type NoteStore, type NoteSummary, type Patch, type Revision, type Status } from "../notebook/store";
import { briefMd, exportZip, promptMd, readiness, slugify } from "../notebook/export";
import "../notebook.css";

const STATUSES: { id: Status; label: string }[] = [{ id: "idea", label: "Idea" }, { id: "writing", label: "Writing" }, { id: "ready", label: "Ready for AI" }, { id: "built", label: "Built" }];
const TEMPLATE = "## The problem\n\n\n## What I built\n\n\n## What broke\n\n\n## What I'd change\n\n\n## Page idea\nHow should the page feel? One scene or animation that fits this project.\n";
const BIG = 280;
const SAVE_DELAY = 700;
const COALESCE = 900;

type Fields = Pick<Note, "title" | "slug" | "status" | "body" | "images">;
type SaveState = "saved" | "dirty" | "saving" | "offline" | "error";
type Dialog = { title: string; text: string; ok: string; danger?: boolean; run: () => void } | null;
interface Snap { f: Fields; sel: [number, number] }

const ago = (t: number) => {
  const s = Math.round((Date.now() - t) / 1000);
  return s < 10 ? "just now" : s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ago` : new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
};
const words = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0);
const mirrorKey = (id: string) => `jy-nb:${id}`;
const pick = (n: Note): Fields => ({ title: n.title, slug: n.slug, status: n.status, body: n.body, images: n.images });
const same = (a: Fields, b: Fields) => a.title === b.title && a.slug === b.slug && a.status === b.status && a.body === b.body && JSON.stringify(a.images) === JSON.stringify(b.images);
const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

export default function NotebookWs({ route, go, toast }: WsProps) {
  return <Notebook store={apiStore} openId={route.kind === "notebook" ? route.id : ""} open={(id) => go(id ? `notebook/${encodeURIComponent(id)}` : "notebook")} toast={toast} />;
}

export function Notebook({ store, openId, open, toast }: { store: NoteStore; openId: string; open: (id: string) => void; toast: (m: string) => void }) {
  const [list, setList] = useState<NoteSummary[] | null>(null);
  const [trashView, setTrashView] = useState(false);
  const [query, setQuery] = useState("");
  const [note, setNote] = useState<Note | null>(null);
  const [f, setF] = useState<Fields | null>(null);
  const [save, setSave] = useState<SaveState>("saved");
  const [saveMsg, setSaveMsg] = useState("");
  const [conflict, setConflict] = useState<Note | null>(null);
  const [recover, setRecover] = useState<{ f: Fields; at: number } | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [panel, setPanel] = useState<"" | "history" | "export">("");
  const [focus, setFocus] = useState(false);
  const [uploads, setUploads] = useState(0);
  const [, tick] = useState(0);

  const ta = useRef<HTMLTextAreaElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const live = useRef<{ f: Fields | null; rev: number; id: string; saving: boolean; again: boolean; reason: Patch["reason"]; timer: number }>({ f: null, rev: 0, id: "", saving: false, again: false, reason: "autosave", timer: 0 });
  const undo = useRef<{ past: Snap[]; future: Snap[]; at: number }>({ past: [], future: [], at: 0 });

  const refresh = useCallback(() => store.list(trashView).then(setList, () => toast("Could not load projects. Check the connection.")), [store, trashView]);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 15_000); return () => clearInterval(t); }, []);

  // ---- open a project
  useEffect(() => {
    let on = true;
    setPanel(""); setConflict(null); setRecover(null); undo.current = { past: [], future: [], at: 0 };
    if (!openId) { setNote(null); setF(null); live.current.id = ""; return; }
    store.read(openId).then((n) => {
      if (!on) return;
      if (!n) { toast("That project no longer exists."); open(""); return; }
      setNote(n); setF(pick(n)); setSave("saved");
      setList((ls) => { if (ls && !ls.some((x) => x.id === n.id)) void refresh(); return ls; });
      live.current = { ...live.current, f: pick(n), rev: n.rev, id: n.id, again: false, reason: "autosave" };
      try {
        const m = JSON.parse(localStorage.getItem(mirrorKey(n.id)) ?? "null") as { f: Fields; at: number } | null;
        if (m && m.at > n.updatedAt && !same(m.f, pick(n))) setRecover(m); else localStorage.removeItem(mirrorKey(n.id));
      } catch { /* storage off */ }
    }, () => toast("Could not open that project."));
    return () => { on = false; };
  }, [openId, store]);

  // ---- saving
  const doSave = useCallback(async (force?: Patch) => {
    const L = live.current;
    if (!L.id || !L.f) return;
    if (L.saving) { L.again = true; return; }
    L.saving = true; L.again = false; setSave("saving");
    const sent = L.f, id = L.id;
    try {
      const r = await store.save(id, force ?? { rev: L.rev, ...sent, reason: L.reason });
      if (live.current.id !== id) return;
      if ("conflict" in r) { setConflict(r.conflict); setSave("error"); setSaveMsg("Changed somewhere else"); return; }
      L.rev = r.note.rev; L.reason = "autosave"; setNote(r.note);
      if (same(L.f!, sent)) { setSave("saved"); try { localStorage.removeItem(mirrorKey(id)); } catch { /* */ } } else L.again = true;
      setList((ls) => ls?.map((s) => (s.id === id ? { ...s, title: sent.title, status: sent.status, chars: sent.body.length, images: sent.images.length, updated_at: Date.now(), excerpt: sent.body.slice(0, 160) } : s)) ?? ls);
    } catch (e) {
      const offline = !!e && typeof e === "object" && "status" in e && (e as { status: number }).status === 0;
      setSave(offline ? "offline" : "error");
      setSaveMsg(offline ? "Offline. Kept on this device, retrying" : `Not saved: ${(e as { error?: string })?.error ?? "server error"}. Retrying`);
      clearTimeout(L.timer); L.timer = window.setTimeout(() => void doSave(), 5000);
    } finally {
      L.saving = false;
      if (L.again && live.current.id === id) { clearTimeout(L.timer); L.timer = window.setTimeout(() => void doSave(), 50); }
    }
  }, [store]);

  /** Every edit goes through here: undo bookkeeping, device mirror, debounced save. */
  const edit = useCallback((next: Partial<Fields>, o: { boundary?: boolean; reason?: Patch["reason"] } = {}) => {
    const L = live.current;
    if (!L.f) return;
    const prev = L.f;
    const merged = { ...prev, ...next };
    if (same(prev, merged)) return;
    const u = undo.current, t = Date.now();
    if (o.boundary || t - u.at > COALESCE || !u.past.length) u.past.push({ f: prev, sel: [ta.current?.selectionStart ?? 0, ta.current?.selectionEnd ?? 0] });
    if (u.past.length > 300) u.past.shift();
    u.future = []; u.at = o.boundary ? 0 : t;
    if (o.reason) L.reason = o.reason;
    L.f = merged; setF(merged); setSave("dirty");
    try { localStorage.setItem(mirrorKey(L.id), JSON.stringify({ f: merged, at: t })); } catch { /* */ }
    clearTimeout(L.timer); L.timer = window.setTimeout(() => void doSave(), SAVE_DELAY);
  }, [doSave]);

  const applySnap = (s: Snap) => {
    const L = live.current;
    L.f = s.f; setF(s.f); setSave("dirty");
    clearTimeout(L.timer); L.timer = window.setTimeout(() => void doSave(), SAVE_DELAY);
    requestAnimationFrame(() => { if (ta.current) { ta.current.focus(); ta.current.setSelectionRange(...s.sel); } });
  };
  const doUndo = () => { const u = undo.current, L = live.current; const s = u.past.pop(); if (!s || !L.f) return; u.future.push({ f: L.f, sel: [ta.current?.selectionStart ?? 0, ta.current?.selectionEnd ?? 0] }); u.at = 0; applySnap(s); };
  const doRedo = () => { const u = undo.current, L = live.current; const s = u.future.pop(); if (!s || !L.f) return; u.past.push({ f: L.f, sel: [ta.current?.selectionStart ?? 0, ta.current?.selectionEnd ?? 0] }); u.at = 0; applySnap(s); };

  // flush on leave
  useEffect(() => {
    const flush = () => { if (live.current.f && save !== "saved") void doSave(); };
    addEventListener("beforeunload", flush);
    return () => { removeEventListener("beforeunload", flush); flush(); };
  }, [openId]);

  // ---- big delete guard (typing, cut, select-all + type, paste over a selection)
  const onBeforeInput = (e: Event) => {
    const ie = e as InputEvent, el = ta.current;
    if (!el || !f) return;
    const [s, end] = [el.selectionStart, el.selectionEnd];
    const kind = ie.inputType;
    if (!(kind.startsWith("delete") || (end > s && /^insert(Text|FromPaste|ReplacementText|LineBreak)/.test(kind)))) return;
    const removed = f.body.slice(s, end);
    const heads = [...removed.matchAll(/^##\s+(.+)$/gm)].map((m) => m[1]!.trim());
    const heading = heads[0];
    if (removed.length < BIG && !heading) return;
    e.preventDefault();
    const insert = kind.startsWith("delete") ? "" : (ie.data ?? ie.dataTransfer?.getData("text/plain") ?? (kind === "insertLineBreak" ? "\n" : ""));
    setDialog({
      title: heads.length > 1 ? `Delete ${heads.length} sections?` : heading ? `Delete the “${heading}” section?` : `Delete ${removed.length.toLocaleString()} characters?`,
      text: `${words(removed).toLocaleString()} words will go. Undo (Ctrl+Z) and History can bring them back.`,
      ok: "Delete", danger: true,
      run: () => {
        edit({ body: f.body.slice(0, s) + insert + f.body.slice(end) }, { boundary: true, reason: "big-delete" });
        requestAnimationFrame(() => { ta.current?.focus(); ta.current?.setSelectionRange(s + insert.length, s + insert.length); });
      },
    });
  };

  // ---- images
  const addFiles = async (files: File[]) => {
    const imgs = files.filter((x) => x.type.startsWith("image/"));
    if (!imgs.length || !live.current.f) return;
    setUploads((n) => n + imgs.length);
    for (const file of imgs) {
      try {
        const im = await store.upload(file);
        const cur = live.current.f!;
        edit({ images: [...cur.images, { ...im, caption: im.caption || file.name.replace(/\.\w+$/, "").replace(/[-_]+/g, " ") }] }, { boundary: true });
      } catch (err) { toast(err instanceof Error ? err.message : "That image did not upload."); }
      setUploads((n) => n - 1);
    }
  };
  const setImage = (i: number, p: Partial<NoteImage>) => f && edit({ images: f.images.map((im, j) => (j === i ? { ...im, ...p } : im)) });
  const moveImage = (i: number, d: -1 | 1) => { if (!f) return; const a = [...f.images]; const j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j]!, a[i]!]; edit({ images: a }, { boundary: true }); };
  const removeImage = (i: number) => f && setDialog({ title: "Remove this image?", text: `“${f.images[i]?.caption || "Untitled image"}” leaves this project. It stays in the Media library.`, ok: "Remove", danger: true, run: () => edit({ images: f.images.filter((_, j) => j !== i) }, { boundary: true }) });
  const putInText = (i: number) => {
    if (!f || !ta.current) return;
    const pos = ta.current.selectionStart, tag = `\n![${f.images[i]?.caption || "image"}](image-${String(i + 1).padStart(2, "0")})\n`;
    edit({ body: f.body.slice(0, pos) + tag + f.body.slice(pos) }, { boundary: true });
  };

  // ---- project actions
  const create = async () => {
    try { const n = await store.create(); await refresh(); open(n.id); setFocus(false); requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>(".nb-title")?.focus()); }
    catch { toast("Could not create a project."); }
  };
  const trash = () => note && f && setDialog({
    title: `Move “${f.title || "Untitled"}” to the trash?`,
    text: `${words(f.body).toLocaleString()} words and ${f.images.length} image${f.images.length === 1 ? "" : "s"}. You can restore it from Trash.`,
    ok: "Move to trash", danger: true,
    run: async () => { await doSave(); await store.trash(note.id); toast("Moved to trash."); open(""); void refresh(); },
  });
  const restoreFromTrash = async (id: string) => { await store.trash(id, true); toast("Restored."); setTrashView(false); open(id); };

  const resolveConflict = async (keep: "mine" | "theirs") => {
    if (!conflict) return;
    const L = live.current;
    if (keep === "theirs") { L.f = pick(conflict); L.rev = conflict.rev; setNote(conflict); setF(pick(conflict)); setSave("saved"); }
    else { L.rev = conflict.rev; await doSave({ rev: conflict.rev, ...L.f!, reason: "big-delete" }); }
    setConflict(null);
  };

  // ---- keyboard
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "z" && live.current.f) { e.preventDefault(); e.shiftKey ? doRedo() : doUndo(); return; }
      if (mod && e.key.toLowerCase() === "y" && live.current.f) { e.preventDefault(); doRedo(); return; }
      if (mod && e.key.toLowerCase() === "s") { e.preventDefault(); clearTimeout(live.current.timer); void doSave(); return; }
      if (e.key === "Escape") { if (dialog) setDialog(null); else if (panel) setPanel(""); else if (focus) setFocus(false); return; }
      if (isTyping(e.target) || mod || e.altKey) return;
      if (e.key === "n") { e.preventDefault(); void create(); }
      if (e.key === "/") { e.preventDefault(); setFocus(false); search.current?.focus(); }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (list ?? []).filter((n) => !q || `${n.title} ${n.excerpt}`.toLowerCase().includes(q));
  }, [list, query]);
  const ready = f && note ? readiness({ ...note, ...f }) : null;

  return (
    <div class={`nb${focus ? " nb-focus" : ""}`} onDragOver={(e) => { if (f) e.preventDefault(); }} onDrop={(e) => { if (!f) return; e.preventDefault(); void addFiles([...(e.dataTransfer?.files ?? [])]); }}>
      <aside class="nb-side" aria-label="Projects">
        <div class="nb-side-head">
          <h1 class="nb-h">Projects</h1>
          <button class="nb-btn nb-fire" onClick={() => void create()}>New <kbd>N</kbd></button>
        </div>
        <label class="nb-search"><span class="sr">Search projects</span><input ref={search} value={query} onInput={(e) => setQuery(e.currentTarget.value)} placeholder="Search" /><kbd>/</kbd></label>
        <div class="nb-tabs" role="tablist">
          <button role="tab" aria-selected={!trashView} onClick={() => setTrashView(false)}>Writing</button>
          <button role="tab" aria-selected={trashView} onClick={() => setTrashView(true)}>Trash</button>
        </div>
        <ul class="nb-list">
          {list === null && <li class="nb-empty">Loading…</li>}
          {list?.length === 0 && <li class="nb-empty">{trashView ? "Trash is empty." : "No projects yet. Press N and start writing."}</li>}
          {shown.map((n) => (
            <li key={n.id}>
              {trashView
                ? <div class="nb-item"><strong>{n.title || "Untitled"}</strong><span class="nb-meta">{ago(n.updated_at)}</span><button class="nb-btn" onClick={() => void restoreFromTrash(n.id)}>Restore</button></div>
                : <a href={`#notebook/${n.id}`} class="nb-item" aria-current={n.id === openId ? "page" : undefined} onClick={(e) => { e.preventDefault(); open(n.id); }}>
                    <span class={`nb-dot nb-${n.status}`} aria-hidden="true" />
                    <strong>{n.title || "Untitled"}</strong>
                    <span class="nb-ex">{n.excerpt.replace(/[#*_>]/g, "").slice(0, 90) || "Empty"}</span>
                    <span class="nb-meta">{STATUSES.find((s) => s.id === n.status)?.label} · {n.chars < 160 ? words(n.excerpt) : `~${Math.round(n.chars / 5.8)}`} words · {n.images} img · {ago(n.updated_at)}</span>
                  </a>}
            </li>
          ))}
        </ul>
      </aside>

      <main class="nb-main">
        {!f || !note ? (
          <div class="nb-welcome">
            <p class="nb-kicker">Notebook</p>
            <h2>Write it like you would tell a friend.</h2>
            <p>Each project gets a write-up and its pictures. When it is ready, export it and an AI builds the page from it.</p>
            <ul><li><kbd>N</kbd> new project</li><li><kbd>/</kbd> search</li><li><kbd>Ctrl</kbd>+<kbd>Z</kbd> undo, <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd> redo</li><li>Drop or paste pictures anywhere</li></ul>
            <button class="nb-btn nb-fire nb-big" onClick={() => void create()}>Start a project</button>
          </div>
        ) : (
          <>
            <header class="nb-bar">
              <button class="nb-btn nb-back" onClick={() => open("")}>← Projects</button>
              <div class={`nb-save nb-save-${save}`} role="status" aria-live="polite">
                <span class="nb-save-dot" aria-hidden="true" />
                {save === "saved" ? `Saved ${ago(note.updatedAt)}` : save === "saving" ? "Saving…" : save === "dirty" ? "Unsaved, saving soon" : saveMsg}
              </div>
              <div class="nb-tools">
                <button class="nb-icon" onClick={doUndo} disabled={!undo.current.past.length} title="Undo (Ctrl+Z)" aria-label="Undo">↶</button>
                <button class="nb-icon" onClick={doRedo} disabled={!undo.current.future.length} title="Redo (Ctrl+Shift+Z)" aria-label="Redo">↷</button>
                <button class="nb-btn" aria-pressed={panel === "history"} onClick={() => setPanel(panel === "history" ? "" : "history")}>History</button>
                <button class="nb-btn nb-focus-btn" aria-pressed={focus} onClick={() => setFocus(!focus)}>{focus ? "Exit focus" : "Focus"}</button>
                <button class="nb-btn nb-export" aria-pressed={panel === "export"} onClick={() => setPanel(panel === "export" ? "" : "export")}>
                  <Ring value={ready?.score ?? 0} /> Export for AI
                </button>
                <button class="nb-icon nb-danger" onClick={trash} title="Move to trash" aria-label="Move project to trash">🗑</button>
              </div>
            </header>

            {recover && (
              <div class="nb-banner" role="alert">
                <span>This device has changes from {ago(recover.at)} that never reached the server.</span>
                <button class="nb-btn nb-fire" onClick={() => { edit(recover.f, { boundary: true }); setRecover(null); }}>Restore them</button>
                <button class="nb-btn" onClick={() => { try { localStorage.removeItem(mirrorKey(note.id)); } catch { /* */ } setRecover(null); }}>Discard</button>
              </div>
            )}
            {conflict && (
              <div class="nb-banner" role="alert">
                <span>This project was changed in another tab or device ({ago(conflict.updatedAt)}).</span>
                <button class="nb-btn" onClick={() => void resolveConflict("theirs")}>Use that version</button>
                <button class="nb-btn nb-fire" onClick={() => void resolveConflict("mine")}>Keep mine</button>
              </div>
            )}

            <div class="nb-paper">
              <textarea class="nb-title" rows={1} value={f.title} placeholder="Project name" aria-label="Project name" maxLength={140}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); ta.current?.focus(); } }}
                onInput={(e) => { const title = e.currentTarget.value; edit({ title, slug: f.slug && f.slug !== slugify(f.title) ? f.slug : slugify(title) }); }} />
              <div class="nb-row">
                <div class="nb-seg" role="radiogroup" aria-label="Status">
                  {STATUSES.map((s) => <button key={s.id} role="radio" aria-checked={f.status === s.id} class={`nb-${s.id}`} onClick={() => edit({ status: s.id }, { boundary: true, reason: "status" })}>{s.label}</button>)}
                </div>
                <label class="nb-slug"><span>/projects/</span><input value={f.slug} aria-label="Page address" onInput={(e) => edit({ slug: slugify(e.currentTarget.value) })} placeholder="slug" /></label>
              </div>

              {!f.body && <button class="nb-template" onClick={() => edit({ body: TEMPLATE }, { boundary: true })}>Start from the template: problem, build, what broke, page idea</button>}
              <textarea ref={ta} class="nb-body" value={f.body} aria-label="Write-up" spellcheck
                placeholder="What did you build, why, and what went wrong? Write like you talk."
                onBeforeInput={onBeforeInput}
                onInput={(e) => edit({ body: e.currentTarget.value })}
                onPaste={(e) => { const files = [...(e.clipboardData?.files ?? [])]; if (files.length) { e.preventDefault(); void addFiles(files); } }} />
              <p class="nb-count">{words(f.body).toLocaleString()} words</p>

              <section class="nb-images" aria-label="Pictures">
                <div class="nb-images-head">
                  <h3>Pictures <span>{f.images.length}</span></h3>
                  <label class="nb-btn">Add pictures<input type="file" accept="image/*" multiple class="sr" onChange={(e) => { void addFiles([...(e.currentTarget.files ?? [])]); e.currentTarget.value = ""; }} /></label>
                </div>
                {uploads > 0 && <p class="nb-uploading">Uploading {uploads}…</p>}
                {f.images.length === 0 && !uploads && <p class="nb-drop">Drop pictures here, or paste a screenshot.</p>}
                <ul class="nb-grid">
                  {f.images.map((im, i) => (
                    <li key={im.id} class="nb-img">
                      <div class="nb-img-frame"><img src={store.src(im)} alt={im.alt} loading="lazy" /><span class="nb-img-n">{String(i + 1).padStart(2, "0")}</span></div>
                      <input value={im.caption} placeholder="Caption" aria-label={`Caption for image ${i + 1}`} onInput={(e) => setImage(i, { caption: e.currentTarget.value })} />
                      <input value={im.alt} placeholder="Alt text (what is in it)" aria-label={`Alt text for image ${i + 1}`} class={im.alt ? "" : "nb-need"} onInput={(e) => setImage(i, { alt: e.currentTarget.value })} />
                      <div class="nb-img-acts">
                        <button class="nb-icon" onClick={() => moveImage(i, -1)} disabled={i === 0} aria-label="Move left">←</button>
                        <button class="nb-icon" onClick={() => moveImage(i, 1)} disabled={i === f.images.length - 1} aria-label="Move right">→</button>
                        <button class="nb-link" onClick={() => putInText(i)}>Put in text</button>
                        <button class="nb-link nb-danger" onClick={() => removeImage(i)}>Remove</button>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            </div>
          </>
        )}
      </main>

      {panel === "history" && note && <History store={store} note={note} onClose={() => setPanel("")} onRestored={(n) => { live.current.f = pick(n); live.current.rev = n.rev; undo.current.past.push({ f: f!, sel: [0, 0] }); setNote(n); setF(pick(n)); toast("Restored. The version before is in History too."); }} />}
      {panel === "export" && note && f && ready && <ExportPanel store={store} note={{ ...note, ...f }} ready={ready} onClose={() => setPanel("")} flush={doSave} toast={toast} />}
      {dialog && <ConfirmDialog d={dialog} onClose={() => setDialog(null)} />}
    </div>
  );
}

function Ring({ value }: { value: number }) {
  const c = 2 * Math.PI * 8;
  return <svg class="nb-ring" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8" /><circle cx="10" cy="10" r="8" class="nb-ring-v" style={{ strokeDasharray: c, strokeDashoffset: c * (1 - value) }} /></svg>;
}

function ConfirmDialog({ d, onClose }: { d: NonNullable<Dialog>; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); ref.current?.querySelector<HTMLButtonElement>(".nb-keep")?.focus(); }, []);
  return (
    <dialog ref={ref} class="nb-dialog" onClose={onClose} onCancel={onClose}>
      <h2>{d.title}</h2>
      <p>{d.text}</p>
      <div class="nb-dialog-acts">
        <button class="nb-btn nb-keep" onClick={onClose}>Keep it</button>
        <button class={`nb-btn ${d.danger ? "nb-red" : "nb-fire"}`} onClick={() => { d.run(); onClose(); }}>{d.ok}</button>
      </div>
    </dialog>
  );
}

const REASONS: Record<string, string> = { autosave: "Autosave", "big-delete": "Before a big delete", status: "Status change", "before-restore": "Before a restore" };

function History({ store, note, onClose, onRestored }: { store: NoteStore; note: Note; onClose: () => void; onRestored: (n: Note) => void }) {
  const [revs, setRevs] = useState<Revision[] | null>(null);
  const [peek, setPeek] = useState<{ id: number; body: string; title: string } | null>(null);
  useEffect(() => { void store.history(note.id).then(setRevs, () => setRevs([])); }, [note.id, note.rev]);
  return (
    <aside class="nb-drawer" aria-label="History">
      <div class="nb-drawer-head"><h2>History</h2><button class="nb-icon" onClick={onClose} aria-label="Close history">✕</button></div>
      <p class="nb-note">A snapshot is kept every few minutes while you write, and always before a big delete or a restore.</p>
      {revs?.length === 0 && <p class="nb-empty">No snapshots yet. Keep writing.</p>}
      <ul class="nb-revs">
        {revs?.map((r) => (
          <li key={r.id}>
            <button class="nb-rev" aria-pressed={peek?.id === r.id} onClick={() => void store.revision(note.id, r.id).then((v) => v && setPeek({ id: r.id, ...v }))}>
              <strong>{ago(r.created_at)}</strong><span>{REASONS[r.reason] ?? r.reason} · {r.chars.toLocaleString()} chars · {r.images} img</span>
            </button>
          </li>
        ))}
      </ul>
      {peek && (
        <div class="nb-peek">
          <h3>{peek.title || "Untitled"}</h3>
          <pre>{peek.body.slice(0, 1500)}{peek.body.length > 1500 ? "…" : ""}</pre>
          <button class="nb-btn nb-fire" onClick={() => void store.restore(note.id, peek.id).then(onRestored)}>Restore this version</button>
        </div>
      )}
    </aside>
  );
}

function ExportPanel({ store, note, ready, onClose, flush, toast }: { store: NoteStore; note: Note; ready: ReturnType<typeof readiness>; onClose: () => void; flush: () => Promise<void>; toast: (m: string) => void }) {
  const [busy, setBusy] = useState(false);
  const download = async () => {
    setBusy(true);
    try {
      await flush();
      const { blob, name, missing } = await exportZip(note, store);
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      toast(missing.length ? `Downloaded. ${missing.length} image${missing.length === 1 ? "" : "s"} could not be added (see MISSING.txt).` : "Downloaded. Give the zip to your AI and say: follow PROMPT.md.");
    } catch { toast("Export failed. Try again."); }
    setBusy(false);
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(`${promptMd(note)}\n---\n\n${briefMd(note)}`); toast("Prompt and write-up copied."); } catch { toast("This browser blocked the clipboard."); }
  };
  return (
    <aside class="nb-drawer" aria-label="Export for AI">
      <div class="nb-drawer-head"><h2>Export for AI</h2><button class="nb-icon" onClick={onClose} aria-label="Close export">✕</button></div>
      <div class="nb-ready"><Ring value={ready.score} /><strong>{Math.round(ready.score * 100)}% ready</strong></div>
      <ul class="nb-checks">{ready.checks.map((c) => <li class={c.ok ? "ok" : ""}><span aria-hidden="true">{c.ok ? "✓" : "○"}</span>{c.label}</li>)}</ul>
      <p class="nb-note">The zip holds the job (PROMPT.md), your write-up and pictures (BRIEF.md, images/), the page spec, the block catalogue and a template to copy. Hand it to any coding AI.</p>
      <div class="nb-export-acts">
        <button class="nb-btn nb-fire nb-big" disabled={busy} onClick={() => void download()}>{busy ? "Packing…" : "Download zip"}</button>
        <button class="nb-btn" onClick={() => void copy()}>Copy prompt only</button>
      </div>
      <details class="nb-preview"><summary>Preview PROMPT.md</summary><pre>{promptMd(note)}</pre></details>
    </aside>
  );
}
