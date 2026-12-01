/**
 * Post editor (lazy chunk): Tiptap body, inserter (slash menu and "+"), block duplicate/move, safe paste and the
 * settings panel. The full post is loaded by the workspace with `GET devlog/:id`; this chunk never loads the list.
 */
import { Editor, type JSONContent } from "@tiptap/core";
import { Placeholder } from "@tiptap/extensions";
import StarterKit from "@tiptap/starter-kit";
import { strToU8, zipSync } from "fflate";
import { useEffect, useRef, useState } from "preact/hooks";
import { parseBlocks, plainText, type ImageAttrs } from "../core/blocks";
import { noImage, type ImageField, type ImageValue } from "../core/fields";
import { FAILURE_CATEGORY_ID } from "../core/taxonomy";
import { slugify } from "../lib/dates";
import { api, isApiError, type ApiError } from "./api";
import { useAutosave } from "./autosave";
import { applyTextBlock, BlockKeys, canMove, cleanPastedHtml, duplicateBlock, ensureEmptyParagraph, moveBlock, replaceEmptyWith, type BlockId } from "./blog-blocks";
import { Inserter, type InserterKeys } from "./blog-inserter";
import { cleanSlug, previewPath, postState, STATE_LABEL, type Entry, type Site } from "./blog-model";
import { GalleryBlock, ImageBlock, VideoBlock } from "./blog-nodes";
import { AssignedTerms, useTaxonomy } from "./blog-taxonomy";
import { useGet } from "./data";
import { ImageControl } from "./Fields";
import { uploadFile } from "./Library";
import { Versions } from "./parts";
import { ScheduleControl, type ScheduleOut } from "./publishing";
import { ReleaseReview, type ReviewData, type ScheduleChoice } from "./ReleaseReview";
import { useAdmin, type MediaItem } from "./state";
import { formatIn } from "./time";
import "../styles/blog-prose.css";
import "./devlog-workspace.css";
import "./blog.css";

interface BuildLite { id: string; meta: { title: { value: string } } }

const COVER: ImageField = { kind: "image", label: "Cover image", ratio: "16 / 10", modes: ["fill"], empty: "Cover" };
const LINK_OK = /^(https?:\/\/|mailto:|\/(?![/\\]))/;

/* ---------- helpers ---------- */

const bodyToDoc = (body: string): JSONContent => ({
  type: "doc",
  content: body.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).map((p) => ({ type: "paragraph", content: [{ type: "text", text: p }] })),
});

/** Number of media blocks without alt text (works on raw editor JSON, valid or not). */
function missingAltIn(doc: JSONContent | null): number {
  let n = 0;
  const visit = (x: JSONContent) => {
    if ((x.type === "image" || x.type === "video") && !String(x.attrs?.alt ?? "").trim()) n++;
    if (x.type === "gallery") for (const im of (x.attrs?.images ?? []) as { alt?: string }[]) if (!String(im.alt ?? "").trim()) n++;
    x.content?.forEach(visit);
  };
  if (doc) visit(doc);
  return n;
}
function mediaIn(doc: JSONContent | null): { key: string; original: string }[] {
  const out: { key: string; original: string }[] = [];
  const visit = (x: JSONContent) => {
    if ((x.type === "image" || x.type === "video") && x.attrs?.key) out.push({ key: x.attrs.key, original: x.attrs.original });
    if (x.type === "gallery") for (const im of (x.attrs?.images ?? []) as { key: string; original: string }[]) out.push(im);
    x.content?.forEach(visit);
  };
  if (doc) visit(doc);
  return out;
}

const imageAttrsFrom = (m: MediaItem): ImageAttrs => ({
  mediaId: m.id, key: m.key, widths: m.widths, original: m.original, w: m.w ?? undefined, h: m.h ?? undefined, alt: m.alt ?? "", caption: "", size: "normal",
});

async function exportPack(e: Entry, buildTitle: string) {
  const files: Record<string, Uint8Array> = {};
  const doc = parseBlocks(e.blocks);
  const text = doc ? plainText(doc) : e.body;
  const fm = ["---", `title: ${JSON.stringify(e.title)}`, `type: ${e.type}`, `build: ${JSON.stringify(buildTitle)}`, `date: ${e.date}`, `status: ${e.status}`, `tags: ${JSON.stringify(e.tags)}`, `categories: ${JSON.stringify(e.categories ?? [])}`, "---", "", e.excerpt, "", text, ""].join("\n");
  files["post.md"] = strToU8(fm);
  files["post.json"] = strToU8(JSON.stringify(e.blocks ?? {}, null, 2));
  const imgs = [e.hero, ...e.images].filter((x): x is ImageValue => !!x?.mediaId && !!x.key).map((x) => ({ key: x.key!, original: x.original! })).concat(mediaIn(e.blocks));
  for (const [i, im] of imgs.entries()) {
    const res = await fetch(`/preview/media/${im.key}/${im.original}`);
    if (res.ok) files[`images/${String(i + 1).padStart(2, "0")}-${im.original}`] = new Uint8Array(await res.arrayBuffer());
  }
  const blob = new Blob([zipSync(files, { level: 0 })], { type: "application/zip" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${e.date}-${e.slug}-post-pack.zip`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}



/* ---------- the body editor ---------- */

function T({ label, title, act, active, disabled, run }: { label: string; title: string; act: string; active?: boolean; disabled?: boolean; run: () => void }) {
  return (
    <button type="button" class={`tb ${active ? "on" : ""}`} title={title} aria-label={title} aria-pressed={active === undefined ? undefined : active} data-tb={act} disabled={disabled}
      onMouseDown={(e) => e.preventDefault()} onClick={run}>{label}</button>
  );
}

interface BodyProps { initial: JSONContent; onDoc: (doc: JSONContent, missingAlt: number) => void; initialMissing: (n: number) => void }
interface MenuState { mode: "slash" | "plus"; query: string; top: number; left: number }
const SLASH = /^\/([a-z0-9 ]{0,20})$/i;

function BodyEditor({ initial, onDoc, initialMissing }: BodyProps) {
  const admin = useAdmin();
  const adminRef = useRef(admin);
  adminRef.current = admin;
  const host = useRef<HTMLDivElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const edRef = useRef<Editor | null>(null);
  const galleryInput = useRef<HTMLInputElement>(null);
  const videoInput = useRef<HTMLInputElement>(null);
  const onDocRef = useRef(onDoc);
  onDocRef.current = onDoc;
  const [, tick] = useState(0);
  const [busy, setBusy] = useState(0);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkVal, setLinkVal] = useState("");
  const [linkErr, setLinkErr] = useState("");
  const [menu, setMenuState] = useState<MenuState | null>(null);
  const menuRef = useRef<MenuState | null>(null);
  const setMenu = (m: MenuState | null) => { menuRef.current = m; setMenuState(m); };
  const keys = useRef<InserterKeys | null>(null);
  const [plus, setPlus] = useState<{ top: number } | null>(null);
  /** Start of the paragraph whose slash menu was dismissed with Escape (stays closed until the line changes). */
  const dismissed = useRef(-1);

  const guard = async <T,>(fn: () => Promise<T>): Promise<T | null> => {
    setBusy((b) => b + 1);
    try { return await fn(); } catch (x) { adminRef.current.toast(x instanceof Error ? x.message : isApiError(x) ? x.error : "Upload failed"); return null; } finally { setBusy((b) => b - 1); }
  };
  const upload = async (file: File): Promise<MediaItem | null> => guard(async () => {
    const r = await uploadFile(file);
    if (r.warning) adminRef.current.toast(`${file.name}: ${r.warning}`);
    await adminRef.current.refreshMedia();
    return r.item;
  });
  const insertImages = async (files: File[], pos?: number) => {
    for (const f of files) {
      const item = await upload(f);
      const ed = edRef.current;
      if (!item || !ed) continue;
      const chain = ed.chain().focus();
      if (pos !== undefined) chain.setTextSelection(Math.min(pos, ed.state.doc.content.size));
      chain.insertContent({ type: "image", attrs: imageAttrsFrom(item) }).run();
      pos = undefined;
    }
  };
  const pickImage = async (): Promise<ImageAttrs | null> => {
    const m = await adminRef.current.pickMedia();
    return m ? imageAttrsFrom(m) : null;
  };

  /** Position of a document offset inside the editor wrapper. */
  const coords = (pos: number) => {
    const ed = edRef.current;
    const box = wrap.current?.getBoundingClientRect();
    if (!ed || !box) return { top: 0, bottom: 0, left: 0 };
    const c = ed.view.coordsAtPos(pos);
    return { top: c.top - box.top, bottom: c.bottom - box.top, left: Math.max(0, c.left - box.left) };
  };
  /** Reads the cursor: opens/updates/closes the slash menu and places the "+" beside an empty paragraph. */
  const sync = (ed: Editor) => {
    const { selection } = ed.state;
    const $from = selection.$from;
    const inTop = selection.empty && $from.depth === 1 && $from.parent.type.name === "paragraph";
    const text = inTop ? $from.parent.textContent : "";
    const m = inTop && ed.isFocused ? SLASH.exec(text) : null;
    if (!m) dismissed.current = -1;
    if (m && $from.parentOffset === text.length && dismissed.current !== $from.start()) {
      const c = coords(selection.from);
      setMenu({ mode: "slash", query: m[1] ?? "", top: c.bottom + 6, left: c.left });
    } else if (menuRef.current?.mode === "slash") setMenu(null);
    if (inTop && text === "" && (ed.isFocused || menuRef.current)) setPlus({ top: coords(selection.from).top });
    else setPlus((p) => (p ? null : p));
  };

  useEffect(() => {
    if (!host.current) return;
    const ed = new Editor({
      element: host.current,
      content: initial,
      extensions: [
        StarterKit.configure({
          heading: { levels: [2, 3] },
          strike: false, underline: false,
          link: { openOnClick: false, autolink: true, defaultProtocol: "https", isAllowedUri: (url) => LINK_OK.test(url) },
        }),
        Placeholder.configure({ placeholder: "Start writing, or type / for blocks. Paste or drop images straight in." }),
        ImageBlock, VideoBlock, GalleryBlock.configure({ pickImage }), BlockKeys,
      ],
      editorProps: {
        attributes: { class: "ed-prose bp", role: "textbox", "aria-multiline": "true", "aria-label": "Post body", "aria-controls": "blog-inserter" },
        // Pasted HTML is reduced to supported marks and nodes: no styles, classes, ids, media or scripts.
        transformPastedHTML: cleanPastedHtml,
        handleKeyDown: (_v, event) => {
          if (menuRef.current?.mode === "slash" && keys.current?.(event)) { event.preventDefault(); return true; }
          return false;
        },
        handlePaste: (_v, event) => {
          const files = [...(event.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/"));
          if (!files.length) return false;
          void insertImages(files);
          return true;
        },
        handleDrop: (view, event) => {
          const files = [...(event.dataTransfer?.files ?? [])].filter((f) => f.type.startsWith("image/"));
          if (!files.length) return false;
          const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
          void insertImages(files, at?.pos);
          return true;
        },
      },
      onUpdate: ({ editor }) => { const json = editor.getJSON(); onDocRef.current(json, missingAltIn(json)); },
      onTransaction: ({ editor }) => { tick((n) => n + 1); sync(editor); },
      onFocus: ({ editor }) => sync(editor),
      onBlur: () => { if (menuRef.current?.mode === "slash") setMenu(null); if (!menuRef.current) setPlus(null); },
    });
    edRef.current = ed;
    initialMissing(missingAltIn(ed.getJSON()));
    tick((n) => n + 1);
    return () => { ed.destroy(); edRef.current = null; };
    // The editor owns its document after mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const ed = edRef.current;
  const on = (name: string, attrs?: Record<string, unknown>) => !!ed?.isActive(name, attrs);

  const openLink = () => {
    if (!ed) return;
    setLinkVal((ed.getAttributes("link").href as string | undefined) ?? "");
    setLinkErr("");
    setLinkOpen(true);
  };
  const applyLink = (e: Event) => {
    e.preventDefault();
    if (!ed) return;
    let v = linkVal.trim();
    if (!v) { ed.chain().focus().extendMarkRange("link").unsetLink().run(); setLinkOpen(false); return; }
    if (!LINK_OK.test(v) && /^[\w-]+(\.[\w-]+)+(\/.*)?$/.test(v)) v = `https://${v}`;
    if (!LINK_OK.test(v) || v.length > 500) { setLinkErr("Use https://, mailto: or a /path"); return; }
    if (ed.state.selection.empty && !ed.isActive("link")) ed.chain().focus().insertContent({ type: "text", text: v, marks: [{ type: "link", attrs: { href: v } }] }).run();
    else ed.chain().focus().extendMarkRange("link").setLink({ href: v }).run();
    setLinkOpen(false);
  };

  const onGallery = async (e: Event) => {
    const input = e.target as HTMLInputElement;
    const files = [...(input.files ?? [])].filter((f) => f.type.startsWith("image/"));
    input.value = "";
    if (files.length < 2 || files.length > 8) { adminRef.current.toast("Pick 2 to 8 images for a gallery."); return; }
    const items: ImageAttrs[] = [];
    for (const f of files) { const it = await upload(f); if (it) items.push(imageAttrsFrom(it)); }
    const editor = edRef.current;
    if (items.length >= 2 && editor) replaceEmptyOrInsert(editor, { type: "gallery", attrs: { images: items } });
    else if (items.length) adminRef.current.toast("A gallery needs at least 2 images.");
  };
  const onVideo = async (e: Event) => {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    if (file.size > 25 * 1024 * 1024) { adminRef.current.toast("Videos can be up to 25 MB."); return; }
    const item = await guard(async () => { const fd = new FormData(); fd.append("original", file); return api<MediaItem>("POST", "media", fd); });
    const editor = edRef.current;
    if (item && editor) {
      await adminRef.current.refreshMedia();
      replaceEmptyOrInsert(editor, { type: "video", attrs: { mediaId: item.id, key: item.key, original: item.original, w: item.w, h: item.h, alt: "", caption: "" } });
    }
  };
  /** Media inserted from the file inputs: into the empty paragraph the inserter prepared, else after the current block. */
  const replaceEmptyOrInsert = (editor: Editor, node: { type: string; attrs: Record<string, unknown> }) => {
    const { $from } = editor.state.selection;
    if ($from.depth === 1 && $from.parent.type.name === "paragraph" && $from.parent.content.size === 0) replaceEmptyWith(editor, node);
    else { ensureEmptyParagraph(editor); replaceEmptyWith(editor, node); }
  };

  const openPlus = () => {
    const editor = edRef.current;
    if (!editor || menuRef.current) { setMenu(null); edRef.current?.commands.focus(); return; }
    const c = coords(editor.state.selection.from);
    setMenu({ mode: "plus", query: "", top: c.bottom + 6, left: c.left });
  };
  const closeMenu = () => {
    const editor = edRef.current;
    if (menuRef.current?.mode === "slash" && editor) dismissed.current = editor.state.selection.$from.start();
    setMenu(null);
    editor?.commands.focus();
  };
  const pick = async (id: BlockId) => {
    const editor = edRef.current;
    const m = menuRef.current;
    setMenu(null);
    if (!editor || !m) return;
    if (m.mode === "slash") {
      const { $from } = editor.state.selection;
      editor.chain().focus().deleteRange({ from: $from.start(), to: $from.pos }).run();
    } else ensureEmptyParagraph(editor);
    if (id === "image") {
      const im = await pickImage();
      if (im) replaceEmptyWith(editor, { type: "image", attrs: im });
      else editor.commands.focus();
    } else if (id === "gallery") galleryInput.current?.click();
    else if (id === "video") videoInput.current?.click();
    else applyTextBlock(editor, id);
  };

  const c = () => edRef.current!.chain().focus();
  const words = ed?.getText().match(/\S+/g)?.length ?? 0;
  const headingLevel = on("heading", { level: 2 }) ? "2" : on("heading", { level: 3 }) ? "3" : "0";
  return (
    <div class="ed-wrap">
      <div class="ed-toolbar" role="toolbar" aria-label="Formatting">
        <T label="Undo" title="Undo (Ctrl+Z)" act="undo" run={() => { if (edRef.current) c().undo().run(); }} />
        <T label="Redo" title="Redo (Ctrl+Shift+Z)" act="redo" run={() => { if (edRef.current) c().redo().run(); }} />
        <span class="tb-sep" aria-hidden="true" />
        <label class="sr-only" for="blog-text-style">Text style</label>
        <select id="blog-text-style" class="blog-text-style" value={headingLevel} onChange={(event) => {
          const level = event.currentTarget.value;
          if (!edRef.current) return;
          if (level === "2" || level === "3") c().setHeading({ level: level === "2" ? 2 : 3 }).run();
          else c().setParagraph().run();
        }}><option value="0">Normal text</option><option value="2">Heading</option><option value="3">Subheading</option></select>
        <span class="tb-sep" aria-hidden="true" />
        <T label="B" title="Bold" act="bold" active={on("bold")} run={() => c().toggleBold().run()} />
        <T label="I" title="Italic" act="italic" active={on("italic")} run={() => c().toggleItalic().run()} />
        <T label="Link" title="Link (Ctrl+K)" act="link" active={on("link")} run={openLink} />
        <T label="Code" title="Inline code" act="code" active={on("code")} run={() => c().toggleCode().run()} />
        <span class="tb-sep" aria-hidden="true" />
        <T label="+ Block" title="Insert a block (or type / on an empty line)" act="insert" active={!!menu} run={openPlus} />
        <span class="tb-sep" aria-hidden="true" />
        <T label="Up" title="Move block up (Alt+Shift+Up)" act="block-up" disabled={!canMove(ed, -1)} run={() => { if (edRef.current) moveBlock(edRef.current, -1); }} />
        <T label="Down" title="Move block down (Alt+Shift+Down)" act="block-down" disabled={!canMove(ed, 1)} run={() => { if (edRef.current) moveBlock(edRef.current, 1); }} />
        <T label="Duplicate" title="Duplicate block (Alt+Shift+D)" act="block-dup" run={() => { if (edRef.current) duplicateBlock(edRef.current); }} />
        {busy > 0 && <span class="tb-busy small" role="status">Uploading…</span>}
        <input ref={galleryInput} type="file" accept="image/jpeg,image/png,image/webp,image/avif,image/heic,.heic" multiple hidden onChange={onGallery} />
        <input ref={videoInput} type="file" accept="video/mp4" hidden onChange={onVideo} />
      </div>
      {linkOpen && (
        <form class="ed-link" onSubmit={applyLink}>
          <label class="sr-only" for="edl">Link address</label>
          <input id="edl" value={linkVal} placeholder="https://… (empty removes the link)" autoFocus onInput={(e) => setLinkVal((e.target as HTMLInputElement).value)} />
          <button type="submit" class="primary mini">Apply</button>
          <button type="button" class="mini" onClick={() => { setLinkOpen(false); ed?.commands.focus(); }}>Cancel</button>
          {linkErr && <span class="warn small" role="alert">{linkErr}</span>}
        </form>
      )}
      <div class="ed-host-wrap" ref={wrap}>
        <div ref={host} class="ed-host" onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); openLink(); } }} />
        {plus && <button type="button" class="blog-plus" style={{ top: `${plus.top}px` }} aria-label="Insert block" aria-haspopup="listbox" aria-expanded={menu?.mode === "plus"} aria-controls="blog-inserter"
          onMouseDown={(e) => e.preventDefault()} onClick={openPlus}>+</button>}
        {menu && <Inserter mode={menu.mode} query={menu.query} top={menu.top} left={menu.left} keys={keys} onPick={(id) => void pick(id)} onClose={closeMenu} />}
      </div>
      <p class="sr-only" role="status" aria-live="polite">{menu ? "Insert menu open. Use the arrow keys, Enter to choose, Escape to close." : ""}</p>
      <p class="blog-document-count muted small">{words} {words === 1 ? "word" : "words"} <span class="blog-keys">· Alt+Shift+Up/Down moves a block, Alt+Shift+D duplicates it</span></p>
    </div>
  );
}

/* ---------- the post editor ---------- */

type PostPanel = "content" | "seo" | "publishing";
const POST_PANELS: { id: PostPanel; label: string }[] = [
  { id: "content", label: "Content" },
  { id: "seo", label: "SEO" },
  { id: "publishing", label: "Publishing" },
];
const STALE: ApiError = { status: 409, error: "This post changed in another tab after you reviewed it." };

export default function DevlogEditor({ entry, builds, onBack, onReload }: { entry: Entry; builds: BuildLite[]; onBack: () => void; onReload: () => Promise<Entry> }) {
  const { toast } = useAdmin();
  const taxonomy = useTaxonomy();
  const [publication, setPublication] = useState(() => ({
    status: entry.status,
    hasDraft: entry.hasDraft ?? false,
    livePublishAt: entry.livePublishAt === undefined ? entry.publishAt : entry.livePublishAt,
  }));
  const [schedule, setSchedule] = useState<ScheduleOut | null>(entry.schedule ?? null);
  const [bodyKey, setBodyKey] = useState(0);
  const [versionsKey, setVersionsKey] = useState(0);
  const [scheduleKey, setScheduleKey] = useState(0);
  const [reviewMode, setReviewMode] = useState<null | "publish" | "schedule">(null);

  /** The PATCH body (the existing contract). */
  const bodyOf = (v: Entry, updatedAt: number, intent: "save" | "publish" | "unpublish", status: Entry["status"]) => ({
    slug: cleanSlug(v.slug), title: v.title, excerpt: v.excerpt, body: v.body, buildId: v.buildId, hero: v.hero, images: v.images,
    readMinutes: v.readMinutes, date: v.date, status, updatedAt, blocks: v.blocks, type: v.type,
    tagIds: v.tagIds, categories: v.categories ?? [], seoTitle: v.seoTitle ?? "", seoDescription: v.seoDescription,
    sites: v.sites, gameSlug: v.gameSlug, publishAt: intent === "publish" ? null : v.publishAt, intent, tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
  const a = useAutosave<Entry>(entry, entry.updatedAt, async (v, updatedAt, keepalive) => {
    const response = await api<{ updatedAt: number; hasDraft?: boolean; status?: Entry["status"]; livePublishAt?: string | null; schedule?: ScheduleOut | null }>(
      "PATCH", "devlog/" + entry.id, bodyOf(v, updatedAt, "save", publication.status), { keepalive });
    if (response.schedule !== undefined) setSchedule(response.schedule);
    setPublication((previous) => ({
      status: response.status ?? previous.status,
      hasDraft: response.hasDraft ?? previous.status === "published",
      livePublishAt: response.livePublishAt === undefined ? previous.livePublishAt : response.livePublishAt,
    }));
    return response;
  });
  const e = a.value;
  const latest = useRef(e);
  latest.current = e;
  const set = (patch: Partial<Entry>) => { const next = { ...latest.current, ...patch }; latest.current = next; a.setValue(next); };
  const [missing, setMissing] = useState(0);
  const [panel, setPanel] = useState<PostPanel>("content");
  const [panelOpen, setPanelOpen] = useState(() => matchMedia("(min-width: 901px)").matches);
  const [operation, setOperation] = useState<"unpublishing" | "deleting" | null>(null);
  const bodyDoc = useRef<JSONContent>(e.blocks ?? bodyToDoc(e.body));
  const writing = useRef<HTMLDivElement>(null);
  const state = postState({ ...e, ...publication, schedule });
  const missingAlt = missing + Number(!!e.hero?.mediaId && !e.hero.alt.trim()) + e.images.filter((image) => image.mediaId && !image.alt.trim()).length;
  const canRelease = !operation && missingAlt === 0 && !!e.title.trim() && !!cleanSlug(e.slug);
  const statusLine = a.status === "saving" ? "Saving draft…" : a.status === "offline" ? "Offline, draft pending" : a.status === "conflict" || a.status === "error"
    ? a.error || "Could not save draft"
    : publication.hasDraft || (publication.status === "published" && a.isDirty()) ? "Unpublished changes"
    : state === "draft" && a.status === "saved" ? "Draft saved" : STATE_LABEL[state];
  const links = useGet<ReviewData>(panelOpen && panel === "publishing" ? `devlog/${entry.id}/review?v=${versionsKey}` : null);

  const onTitle = (title: string) => {
    const auto = publication.status !== "published" && (e.slug === slugify(e.title) || e.slug === "" || e.slug === entry.id || /^untitled-(note|article)/.test(e.slug));
    set({ title, ...(auto ? { slug: cleanSlug(slugify(title)) } : {}) });
  };
  const toggleSite = (s: Site) => {
    const has = e.sites.includes(s);
    if (has && e.sites.length === 1) { toast("Show the post on at least one site."); return; }
    set({ sites: has ? e.sites.filter((x) => x !== s) : [...e.sites, s] });
  };

  /** Re-reads the saved post after a release action and aligns the save revision (the editor buffer is untouched). */
  const syncMeta = async () => {
    const found = await onReload();
    latest.current = { ...latest.current, publishAt: found.publishAt };
    a.reset(latest.current, found.updatedAt);
    setPublication({ status: found.status, hasDraft: found.hasDraft ?? false, livePublishAt: found.livePublishAt === undefined ? found.publishAt : found.livePublishAt });
    setSchedule(found.schedule ?? null);
    setVersionsKey((n) => n + 1);
    setScheduleKey((n) => n + 1);
  };
  const confirmRelease = async (revision: number, when: ScheduleChoice | null) => {
    // The reviewed revision must be exactly what this editor holds: otherwise another tab saved in between.
    if (revision !== a.rev()) throw STALE;
    if (when) { await api("POST", `devlog/${entry.id}/schedule`, { runAt: when.runAt, tz: when.tz, updatedAt: revision }); return; }
    await api("PATCH", "devlog/" + entry.id, bodyOf(latest.current, revision, "publish", publication.status));
  };
  const released = async (mode: "publish" | "schedule") => {
    await syncMeta();
    toast(mode === "publish" ? "Published." : "Scheduled.");
  };
  const unpublish = async () => {
    if (operation) return;
    setOperation("unpublishing");
    try {
      await a.flush();
      await api("PATCH", "devlog/" + entry.id, bodyOf(latest.current, a.rev(), "unpublish", publication.status));
      await syncMeta();
    } catch (error) { toast(isApiError(error) ? error.error : "The change did not save."); }
    finally { setOperation(null); }
  };
  const goBack = async () => {
    try { await a.flush(); onBack(); }
    catch (error) { toast(isApiError(error) ? error.error : "The draft could not be saved."); }
  };
  const preview = async (event: MouseEvent) => {
    if (!a.isDirty()) return;
    event.preventDefault();
    const tab = window.open("about:blank", "_blank");
    if (tab) tab.opener = null;
    try { await a.flush(); if (tab) tab.location.href = previewPath(latest.current); else toast("Allow pop-ups to open the preview."); }
    catch (error) { tab?.close(); toast(isApiError(error) ? error.error : "Save the draft to open the preview."); }
  };
  const del = async () => {
    if (operation || !confirm("Move this post to Trash? You can restore it from Trash. Restoring brings it back as a draft.")) return;
    setOperation("deleting");
    try { await a.flush(); await api("DELETE", "devlog/" + entry.id); toast("Moved to Trash."); onBack(); }
    catch (error) { toast(isApiError(error) ? error.error : "Could not move the post to Trash."); }
    finally { setOperation(null); }
  };
  const reloadEntry = async () => {
    const found = await onReload();
    latest.current = found;
    bodyDoc.current = found.blocks ?? bodyToDoc(found.body);
    a.reset(found, found.updatedAt);
    setPublication({ status: found.status, hasDraft: found.hasDraft ?? false, livePublishAt: found.livePublishAt === undefined ? found.publishAt : found.livePublishAt });
    setSchedule(found.schedule ?? null);
    setBodyKey((n) => n + 1);
    setVersionsKey((n) => n + 1);
  };
  const buildTitle = builds.find((b) => b.id === e.buildId)?.meta.title.value ?? "";
  const openPanel = (id: PostPanel) => { setPanel(id); setPanelOpen(true); };
  const resizeTitle = (target: HTMLTextAreaElement) => { target.style.height = "auto"; target.style.height = target.scrollHeight + "px"; };
  const releaseBlocked = missingAlt > 0 ? "Add alt text to every image and video first." : !e.title.trim() || !cleanSlug(e.slug) ? "Add a title and web address first." : "";
  const gameOnly = !e.sites.includes("main");
  const live = links.data?.live;

  return (
    <div class="blog-ed blog-workspace">
      <header class="statusbar blog-bar blog-workspace-bar">
        <button type="button" class="linkish blog-back" onClick={() => void goBack()}>All posts</button>
        <div class="blog-save-state"><span class={"status status-" + a.status} role="status">{statusLine}</span>
          {a.status === "conflict" && <button type="button" class="mini" onClick={() => { if (confirm("Discard your unsaved edits here and load the latest saved version?")) void reloadEntry().catch(() => toast("Could not reload the post.")); }}>Reload latest</button>}
          {missingAlt > 0 && <span class="warn small" id="alt-warn">{missingAlt} media {missingAlt === 1 ? "item needs" : "items need"} alt text</span>}
        </div>
        <div class="blog-action-row">
          <button type="button" disabled={!!operation} onClick={() => void a.flush().catch((error) => toast(isApiError(error) ? error.error : "The draft could not be saved."))}>Save</button>
          <a class="blog-preview" href={previewPath(e)} target="_blank" rel="noopener" onClick={(event) => void preview(event)}>Preview</a>
          <button type="button" class="blog-panel-toggle" aria-expanded={panelOpen} aria-controls="post-panel" onClick={() => setPanelOpen(!panelOpen)}>Settings</button>
          <button type="button" disabled={!canRelease} title={releaseBlocked || undefined} onClick={() => setReviewMode("schedule")}>{schedule ? "Reschedule…" : "Schedule…"}</button>
          <button type="button" class="primary" disabled={!canRelease} title={releaseBlocked || undefined} aria-describedby={missingAlt > 0 ? "alt-warn" : undefined} onClick={() => setReviewMode("publish")}>
            {state === "published" ? "Publish changes" : "Publish"}
          </button>
        </div>
      </header>
      {reviewMode && <ReleaseReview owner="devlog" id={entry.id} mode={reviewMode} flush={() => a.flush()} onConfirm={confirmRelease} onDone={(m) => released(m)} onClose={() => setReviewMode(null)} />}
      <div class={"blog-grid blog-writing-grid" + (panelOpen ? "" : " writing-wide")}>
        <div class="blog-main blog-writing" ref={writing}>
          <div class="blog-document">
            <label class="sr-only" for="et">Post title</label>
            <textarea id="et" class={"ed-title" + (e.type === "note" ? " is-note" : "")} rows={1} maxLength={90} value={e.title} placeholder={e.type === "note" ? "Title of the note" : "Article headline"}
              onInput={(event) => { resizeTitle(event.currentTarget); onTitle(event.currentTarget.value.replace(/\n/g, " ")); }}
              onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); writing.current?.querySelector<HTMLElement>(".ed-prose")?.focus(); } }}
              ref={(element) => { if (element) resizeTitle(element); }} />
            <BodyEditor key={bodyKey} initial={bodyDoc.current} initialMissing={setMissing}
              onDoc={(doc, missingMedia) => { setMissing(missingMedia); set({ blocks: doc }); }} />
          </div>
        </div>
        {panelOpen && <aside id="post-panel" class="blog-panel blog-post-inspector open" aria-label="Post settings">
          <div class="blog-panel-head"><h2>Post settings</h2><button type="button" class="mini" onClick={() => setPanelOpen(false)}>Close</button></div>
          <div class="blog-panel-tabs" aria-label="Settings views">
            {POST_PANELS.map((tab) => <button type="button" key={tab.id} aria-pressed={panel === tab.id} onClick={() => openPanel(tab.id)}>{tab.label}</button>)}
          </div>
          {panel === "content" && <section class="fields post-panel-fields" aria-label="Content settings">
            <label class="field">Format<select value={e.type} onChange={(event) => set({ type: event.currentTarget.value === "note" ? "note" : "article" })}><option value="article">Article</option><option value="note">Note</option></select></label>
            <label class="field">Linked project<select value={e.buildId ?? ""} onChange={(event) => set({ buildId: event.currentTarget.value || null })}><option value="">None</option>{builds.map((b) => <option key={b.id} value={b.id}>{b.meta.title.value}</option>)}</select></label>
            {e.buildId && <p class="small"><a href={`#build/${e.buildId}`}>Open the linked project</a></p>}
            <label class="field">Excerpt <span class="muted small">{e.excerpt.length} / 220</span><textarea rows={3} maxLength={220} value={e.excerpt} onInput={(event) => set({ excerpt: event.currentTarget.value })} /></label>
            <ImageControl id="hero" field={COVER} value={e.hero ?? noImage("fill")} onChange={(v) => set({ hero: v.mediaId ? v : null })} />
            {taxonomy.error && <p class="warn small" role="alert">{taxonomy.error} <button type="button" class="mini" onClick={taxonomy.load}>Retry</button></p>}
            <AssignedTerms kind="category" terms={taxonomy.terms} value={e.categories ?? []} onChange={(categories) => set({ categories })} />
            {(e.categories ?? []).includes(FAILURE_CATEGORY_ID) && <p class="muted small">This post appears in Failures when published to the portfolio.</p>}
            <AssignedTerms kind="tag" terms={taxonomy.terms} value={e.tagIds} onChange={(tagIds) => {
              const tags = taxonomy.terms.filter((term) => tagIds.includes(term.id)).map((term) => term.name);
              set({ tagIds, tags });
            }} />
          </section>}
          {panel === "seo" && <section class="fields post-panel-fields" aria-label="SEO settings">
            <div class="post-search-preview"><span class="muted small">Search preview</span><strong>{e.seoTitle || e.title || "Post title"}</strong><span class="post-preview-url">josefyang.com/devlog/{e.slug || "post-address"}</span>{(e.seoDescription || e.excerpt) && <p>{e.seoDescription || e.excerpt}</p>}</div>
            <label class="field">SEO title <span class="muted small">{(e.seoTitle ?? "").length} / 90</span><input value={e.seoTitle ?? ""} maxLength={90} placeholder={e.title} onInput={(event) => set({ seoTitle: event.currentTarget.value })} /></label>
            <label class="field">SEO description <span class="muted small">{e.seoDescription.length} / 200</span><textarea rows={4} maxLength={200} value={e.seoDescription} placeholder={e.excerpt || "Short description for search and sharing."} onInput={(event) => set({ seoDescription: event.currentTarget.value })} /></label>
            <label class="field">Web address <span class="muted small">/devlog/</span><input value={e.slug} maxLength={60} onInput={(event) => set({ slug: event.currentTarget.value.toLowerCase().replace(/[^a-z0-9-]/g, "-") })} /></label>
            {publication.status === "published" && <p class="muted small">Changing this address updates the public URL when you publish changes.</p>}
          </section>}
          {panel === "publishing" && <section class="fields post-panel-fields" aria-label="Publishing settings">
            <fieldset class="group"><legend>Show on</legend>
              <div class="checks">
                <label class="switch"><input type="checkbox" checked={e.sites.includes("main")} onChange={() => toggleSite("main")} /><span>Portfolio</span></label>
                <label class="switch"><input type="checkbox" checked={e.sites.includes("games")} onChange={() => toggleSite("games")} /><span>Game hub</span></label>
              </div>
            </fieldset>
            {e.sites.includes("games") && <label class="field">Linked game slug<input value={e.gameSlug ?? ""} maxLength={60} placeholder="my-game" onInput={(event) => set({ gameSlug: event.currentTarget.value.toLowerCase().replace(/[^a-z0-9-]/g, "-") || null })} /></label>}
            <label class="field">Entry date<input type="date" value={e.date} onInput={(event) => { if (event.currentTarget.value) set({ date: event.currentTarget.value }); }} /></label>
            <section class="blog-links" aria-label="Links">
              <h3>Links</h3>
              {links.error && <p class="warn small" role="status">{links.error} <button type="button" class="mini" onClick={() => void links.reload()}>Try again</button></p>}
              {links.loading && !links.data && <p class="muted small" role="status">Checking links…</p>}
              <ul>
                <li><span>Preview (private, noindex)</span> <a href={previewPath(e)} target="_blank" rel="noopener">{previewPath(e)}</a></li>
                {!links.data ? null : live?.isLive && live.url ? <li><span>Live</span> <a href={live.url} target="_blank" rel="noopener">{live.url.replace(/^https?:\/\//, "")}</a>{gameOnly ? <span class="muted small"> (game catalog copy)</span> : null}</li>
                  : <li class="muted small">Not live yet, so there is no public link.</li>}
              </ul>
              {gameOnly && <p class="muted small">Game-only: /devlog/{e.slug || "address"} on the main site redirects to the catalog copy and stays out of the main Devlog list and RSS.</p>}
              {links.data && !live?.isLive && links.data.destinations.length > 0 && <p class="muted small">Will go live at: {links.data.destinations.map((d) => `${d.label} (${d.host})`).join(", ")}.</p>}
            </section>
            {e.publishAt && <p class="muted small">Older public date on this post: {formatIn(e.publishAt)}. Publishing from the review clears it.</p>}
            <ScheduleControl ownerType="devlog" ownerId={entry.id} getRev={a.rev} flush={a.flush} disabled={!!operation} createForm={false} refreshKey={scheduleKey}
              onChanged={(pending) => setSchedule(pending)} />
            <p class="muted small">Use Publish or Schedule at the top to review and release this version.</p>
            <div class="panel-actions blog-action-row">
              {publication.status === "published" && <button type="button" disabled={!!operation} onClick={() => void unpublish()}>{operation === "unpublishing" ? "Updating…" : "Return to draft"}</button>}
              <button type="button" disabled={!!operation} onClick={() => exportPack(e, buildTitle).catch(() => toast("Export failed."))}>Export post pack</button>
              <button type="button" class="danger" disabled={!!operation} onClick={() => void del()}>Move to Trash</button>
            </div>
            <Versions ownerType="devlog" ownerId={entry.id} beforeRestore={a.flush} onRestored={reloadEntry} refreshKey={versionsKey} />
          </section>}
        </aside>}
      </div>
    </div>
  );
}
