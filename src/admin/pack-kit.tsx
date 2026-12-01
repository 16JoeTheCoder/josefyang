/** Shared plumbing for the two ZIP imports: worker client, leased uploads, lease cleanup, commit reconciliation, progress UI. */
import "./pack.css";
import { extOf, type UploadedMedia } from "../core/pack";
import type { ArchiveKind, ArchiveProgress, ArchiveResult } from "../core/archive";
import type { WorkerIn, WorkerOut } from "./archive.worker";
import { api, isApiError, type ApiError } from "./api";
import { isVideoFile, MAX_VIDEO_BYTES, videoSize } from "./Library";
import { prepareImage } from "./resize";
import type { MediaItem } from "./state";

export const MIME: Record<string, string> = { webp: "image/webp", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", avif: "image/avif", mp4: "video/mp4" };

export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export const errText = (x: unknown, fallback = "Something went wrong") => (x instanceof Error ? x.message : isApiError(x) ? x.error : fallback);
export const isAbort = (x: unknown) => x instanceof DOMException && x.name === "AbortError";
/** The request may or may not have reached the server (no response at all). */
export const isLost = (x: unknown): x is ApiError => isApiError(x) && x.status === 0;

/** Export fetch: staged (private) media is only served on the preview lane, so try it first and fall back to the public path. */
export async function fetchMediaBytes(url: string): Promise<Uint8Array> {
  for (const u of [url.replace(/^\/media\//, "/preview/media/"), url]) {
    const res = await fetch(u, { credentials: "same-origin" }).catch(() => null);
    if (res?.ok) return new Uint8Array(await res.arrayBuffer());
  }
  throw new Error(`Could not fetch ${url}`);
}

/* ---------- worker client ---------- */

export interface ReadJob { promise: Promise<ArchiveResult>; cancel: () => void }

/** Starts one worker for one file. `cancel()` terminates it; the promise then never settles, so nothing late can land. */
export function readArchive(file: File, o: { expect?: ArchiveKind; onProgress: (p: ArchiveProgress) => void }): ReadJob {
  const worker = new Worker(new URL("./archive.worker.ts", import.meta.url), { type: "module" });
  let done = false;
  const promise = new Promise<ArchiveResult>((ok, bad) => {
    worker.onmessage = (e: MessageEvent<WorkerOut>) => {
      if (done) return;
      const m = e.data;
      if (m.type === "progress") return o.onProgress(m.progress);
      done = true; worker.terminate();
      if (m.type === "result") ok(m.result); else bad(new Error(m.message));
    };
    worker.onerror = () => { if (!done) { done = true; worker.terminate(); bad(new Error("The archive checker stopped unexpectedly.")); } };
    if (file.size > 90 * 1024 * 1024) { done = true; worker.terminate(); return bad(new Error("That zip is over 90 MB compressed.")); }
    void file.arrayBuffer().then((data) => { if (!done) worker.postMessage({ id: 1, data, expect: o.expect } satisfies WorkerIn, [data]); }, () => { done = true; worker.terminate(); bad(new Error("That file could not be read.")); });
  });
  return { promise, cancel: () => { done = true; worker.terminate(); } };
}

/* ---------- leased uploads ---------- */

export const newLease = () => crypto.randomUUID();

async function post<T>(path: string, fd: FormData, signal: AbortSignal): Promise<T> {
  let res: Response;
  try { res = await fetch(`/api/admin/${path}`, { method: "POST", body: fd, credentials: "same-origin", signal }); }
  catch { if (signal.aborted) throw new DOMException("Cancelled", "AbortError"); throw { status: 0, error: "Offline, will retry" } satisfies ApiError; }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw { status: res.status, error: String(data.error ?? res.statusText) } satisfies ApiError;
  return data as T;
}

/** Same upload as Library's uploadFile (browser resize to WebP variants for images), plus the import's lease token. */
export async function uploadLeased(name: string, bytes: Uint8Array, lease: string, signal: AbortSignal): Promise<{ media: UploadedMedia; warning?: string }> {
  const file = new File([bytes as BlobPart], name.split("/").pop()!, { type: MIME[extOf(name)] ?? "" });
  const fd = new FormData();
  fd.append("lease", lease);
  fd.append("alt", "");
  let warning: string | undefined;
  if (isVideoFile(file)) {
    if (file.size > MAX_VIDEO_BYTES) throw new Error("Videos can be up to 25 MB.");
    const { w, h } = await videoSize(file);
    fd.append("original", file);
    if (w) { fd.append("width", String(w)); fd.append("height", String(h)); }
  } else {
    const p = await prepareImage(file);
    if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
    fd.append("original", file);
    for (const v of p.variants) fd.append(`w${v.w}`, new File([v.blob], `${v.w}.webp`, { type: "image/webp" }));
    fd.append("width", String(p.width));
    fd.append("height", String(p.height));
    fd.append("transparent", p.transparent ? "1" : "0");
    warning = p.warning;
  }
  if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
  const item = await post<MediaItem>("media", fd, signal);
  return { media: { mediaId: item.id, key: item.key, original: item.original, widths: item.widths, w: item.w, h: item.h, transparent: item.transparent }, warning };
}

/** Removes the private, still-unreferenced uploads of one uncommitted import. A request cancelled in flight can still land a moment later, so the sweep runs twice. */
export async function dropLease(token: string): Promise<void> {
  const once = () => api("DELETE", `media/leases/${token}`).catch(() => undefined);
  await once();
  setTimeout(() => void once(), 4000);
}

export interface Reconciled { state: "committed" | "not-committed" | "changed" | "unknown"; message: string }

/** After a commit with no response: did it land? Uses the lease (media committed) and the project revision, never a guess. */
export async function reconcileCommit(o: { lease: string; buildId: string | null; slug: string; reviewedAt: number | null }): Promise<Reconciled> {
  try {
    const lease = await api<{ total: number; committed: number }>("GET", `media/leases/${o.lease}`);
    if (lease.committed > 0) return { state: "committed", message: "The first attempt did go through: the changes are saved as a draft. Nothing needs to be retried." };
    if (o.buildId) {
      const now = await api<{ updatedAt: number }>("GET", `builds/${o.buildId}`);
      if (now.updatedAt === o.reviewedAt) return { state: "not-committed", message: "The first attempt did not go through. The project is unchanged, so it is safe to try again." };
      return { state: "changed", message: "The project has changed since you checked the pack. It may be this import or another edit, so it was not retried. Open the project to look, then check the pack again." };
    }
    const list = await api<{ slug: string }[]>("GET", "builds?view=summary");
    if (list.some((b) => b.slug === o.slug)) return { state: "changed", message: `A project at /builds/${o.slug} now exists. It is probably this import. Open it to look; it was not retried.` };
    return { state: "not-committed", message: "The first attempt did not go through. Nothing was created, so it is safe to try again." };
  } catch {
    return { state: "unknown", message: "The server could not be reached to find out whether the first attempt landed. Do not retry yet: reload the admin and look at the project first." };
  }
}

/* ---------- progress ---------- */

export interface Prog { label: string; done: number; total: number }

/** A progress bar plus one polite status line (the line changes per step, not per chunk). */
export function Progress({ p, status }: { p: Prog; status: string }) {
  const pct = p.total > 0 ? Math.min(100, Math.round((p.done / p.total) * 100)) : 0;
  return (
    <div class="pack-progress">
      <div role="progressbar" aria-label={p.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} class="pack-bar"><span style={{ width: `${pct}%` }} /></div>
      <p role="status" aria-live="polite" class="small">{status}</p>
    </div>
  );
}

export const mbText = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;
