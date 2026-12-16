/**
 * Where the Notebook keeps projects. `apiStore` talks to /api/admin/notebook; `localStore` keeps everything in
 * localStorage (the demo build and the artifact preview use it). Both share one shape so the UI never knows which.
 */
import { api, isApiError } from "../api";
import { uploadFile } from "../media-upload";
import { thumb } from "../state";

export type Status = "idea" | "writing" | "ready" | "built";
export interface NoteImage { id: string; key: string; original: string; widths: number[]; w: number | null; h: number | null; alt: string; caption: string; src?: string }
export interface Note { id: string; slug: string; title: string; status: Status; body: string; images: NoteImage[]; rev: number; createdAt: number; updatedAt: number; trashedAt: number | null }
export interface NoteSummary { id: string; slug: string; title: string; status: Status; rev: number; updated_at: number; chars: number; images: number; excerpt: string }
export interface Revision { id: number; rev: number; title: string; status: Status; reason: string; created_at: number; chars: number; images: number }
export type Patch = Partial<Pick<Note, "title" | "slug" | "status" | "body" | "images">> & { rev: number; reason?: "autosave" | "big-delete" | "status" };
export type SaveResult = { note: Note } | { conflict: Note };

export interface NoteStore {
  list(trash?: boolean): Promise<NoteSummary[]>;
  create(title?: string, body?: string): Promise<Note>;
  read(id: string): Promise<Note | null>;
  save(id: string, p: Patch): Promise<SaveResult>;
  trash(id: string, restore?: boolean): Promise<void>;
  history(id: string): Promise<Revision[]>;
  revision(id: string, revId: number): Promise<{ body: string; title: string } | null>;
  restore(id: string, revId: number): Promise<Note>;
  upload(file: File): Promise<NoteImage>;
  src(img: NoteImage, full?: boolean): string;
}

export const apiStore: NoteStore = {
  list: async (trash) => (await api<{ notes: NoteSummary[] }>("GET", `notebook${trash ? "?trash=1" : ""}`)).notes,
  create: async (title = "", body = "") => (await api<{ note: Note }>("POST", "notebook", { title, body })).note,
  read: async (id) => { try { return (await api<{ note: Note }>("GET", `notebook/${id}`)).note; } catch (e) { if (isApiError(e) && e.status === 404) return null; throw e; } },
  save: async (id, p) => {
    try { return await api<{ note: Note }>("PATCH", `notebook/${id}`, p); } catch (e) {
      if (isApiError(e) && e.status === 409) return { conflict: (e as unknown as { note?: Note }).note ?? (await apiStore.read(id))! };
      throw e;
    }
  },
  trash: async (id, restore) => { await api("DELETE", `notebook/${id}${restore ? "?restore=1" : ""}`); },
  history: async (id) => (await api<{ revisions: Revision[] }>("GET", `notebook/${id}/history`)).revisions,
  revision: async (id, r) => (await api<{ revision: { body: string; title: string } }>("GET", `notebook/${id}/history/${r}`)).revision,
  restore: async (id, r) => (await api<{ note: Note }>("POST", `notebook/${id}/history/${r}/restore`)).note,
  upload: async (file) => {
    const { item } = await uploadFile(file);
    return { id: item.id, key: item.key, original: item.original, widths: item.widths, w: item.w, h: item.h, alt: item.alt, caption: "" };
  },
  src: (img, full) => img.src ?? (full ? `/preview/media/${img.key}/${img.original}` : thumb(img)),
};

/** Demo store: same behaviour (revs, conflicts, history), all in this browser. */
export function localStore(prefix = "jy-nb-demo"): NoteStore {
  type Rev = Revision & { note_id: string; body: string; imagesData: NoteImage[] };
  type Db = { notes: Note[]; revs: Rev[]; seq: number };
  const load = (): Db => { try { return JSON.parse(localStorage.getItem(prefix) ?? "") as Db; } catch { return { notes: [], revs: [], seq: 1 }; } };
  const write = (d: Db) => { try { localStorage.setItem(prefix, JSON.stringify(d)); } catch { /* quota: demo only */ } };
  const id = () => Math.random().toString(36).slice(2, 10);
  const sum = (n: Note): NoteSummary => ({ id: n.id, slug: n.slug, title: n.title, status: n.status, rev: n.rev, updated_at: n.updatedAt, chars: n.body.length, images: n.images.length, excerpt: n.body.slice(0, 160) });
  const snap = (d: Db, n: Note, reason: string) => d.revs.unshift({ id: d.seq++, note_id: n.id, rev: n.rev, title: n.title, status: n.status, reason, created_at: Date.now(), chars: n.body.length, images: n.images.length, body: n.body, imagesData: n.images });
  const store: NoteStore = {
    list: async (trash) => load().notes.filter((n) => !!n.trashedAt === !!trash).sort((a, b) => b.updatedAt - a.updatedAt).map(sum),
    create: async (title = "", body = "") => { const d = load(), t = Date.now(); const n: Note = { id: id(), slug: "", title, status: "idea", body, images: [], rev: 1, createdAt: t, updatedAt: t, trashedAt: null }; d.notes.push(n); write(d); return n; },
    read: async (nid) => load().notes.find((n) => n.id === nid) ?? null,
    save: async (nid, p) => {
      const d = load(); const n = d.notes.find((x) => x.id === nid);
      if (!n) throw { status: 404, error: "Not found" };
      if (p.rev !== n.rev) return { conflict: n };
      const last = d.revs.find((r) => r.note_id === nid);
      if ((p.reason && p.reason !== "autosave") || !last || Date.now() - last.created_at > 120_000) snap(d, n, p.reason ?? "autosave");
      const { rev: _r, reason: _x, ...rest } = p;
      Object.assign(n, rest, { rev: n.rev + 1, updatedAt: Date.now() });
      write(d); return { note: n };
    },
    trash: async (nid, restore) => { const d = load(); const n = d.notes.find((x) => x.id === nid); if (n) n.trashedAt = restore ? null : Date.now(); write(d); },
    history: async (nid) => load().revs.filter((r) => r.note_id === nid),
    revision: async (nid, r) => load().revs.find((x) => x.note_id === nid && x.id === r) ?? null,
    restore: async (nid, r) => {
      const d = load(); const n = d.notes.find((x) => x.id === nid)!; const rv = d.revs.find((x) => x.note_id === nid && x.id === r)!;
      snap(d, n, "before-restore"); Object.assign(n, { title: rv.title, status: rv.status, body: rv.body, images: rv.imagesData, rev: n.rev + 1, updatedAt: Date.now(), trashedAt: null }); write(d); return n;
    },
    upload: (file) => new Promise((res, rej) => {
      const img = new Image(); const url = URL.createObjectURL(file);
      img.onload = () => {
        const c = document.createElement("canvas"); const s = Math.min(1, 900 / img.width); c.width = img.width * s; c.height = img.height * s;
        c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
        res({ id: id(), key: "", original: file.name, widths: [], w: img.width, h: img.height, alt: "", caption: "", src: c.toDataURL("image/webp", 0.8) });
      };
      img.onerror = () => rej(new Error("That file is not an image this browser can read."));
      img.src = url;
    }),
    src: (img) => img.src ?? "",
  };
  return store;
}
