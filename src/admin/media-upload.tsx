/** Uploading: browser resizing, byte progress, cancel, retry and meaningful errors. A file is saved only when the whole request lands. */
import { useRef, useState } from "preact/hooks";
import type { ApiError } from "./api";
import { prepareImage } from "./resize";
import { type MediaItem, useAdmin } from "./state";

export const MAX_VIDEO_BYTES = 25 * 1024 * 1024;
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
export const isVideoFile = (f: File) => f.type === "video/mp4" || /\.mp4$/i.test(f.name);

/** Read a clip's pixel size in the browser (no upload yet). Resolves {0,0} if the browser can't decode it. */
export function videoSize(file: File): Promise<{ w: number; h: number }> {
  return new Promise((ok) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement("video");
    const done = (w: number, h: number) => { URL.revokeObjectURL(url); ok({ w, h }); };
    v.preload = "metadata";
    v.muted = true;
    v.onloadedmetadata = () => done(v.videoWidth, v.videoHeight);
    v.onerror = () => done(0, 0);
    setTimeout(() => done(0, 0), 8000);
    v.src = url;
  });
}

export interface UploadOpts { signal?: AbortSignal; onProgress?: (fraction: number) => void }

const mib = (n: number) => `${Math.round(n / 104857.6) / 10} MiB`;

/** POST media with byte progress and abort. Errors carry the server's message. */
function postMedia(fd: FormData, o: UploadOpts): Promise<MediaItem> {
  return new Promise((ok, bad) => {
    const x = new XMLHttpRequest();
    const fail = (status: number, error: string) => bad({ status, error } satisfies ApiError);
    if (o.signal?.aborted) return fail(0, "Upload cancelled. Nothing was saved.");
    x.open("POST", "/api/admin/media");
    x.upload.onprogress = (e) => { if (e.lengthComputable) o.onProgress?.(e.loaded / e.total); };
    x.onload = () => {
      let d: Record<string, unknown> = {};
      try { d = JSON.parse(x.responseText) as Record<string, unknown>; } catch { /* not JSON */ }
      if (x.status >= 200 && x.status < 300) return ok(d as unknown as MediaItem);
      const base = String(d.error ?? "");
      fail(x.status, x.status === 413 ? "The server says this file is too large. Images can be up to 20 MiB, videos up to 25 MiB." : x.status === 401 || x.status === 403 ? "Your sign-in expired. Reload the page and try again." : base || `Upload failed (${x.status}).`);
    };
    x.onerror = () => fail(0, "The connection dropped before the upload finished. Nothing was saved. Try again.");
    x.onabort = () => fail(0, "Upload cancelled. Nothing was saved.");
    x.ontimeout = () => fail(0, "The upload timed out. Nothing was saved. Try again.");
    o.signal?.addEventListener("abort", () => x.abort(), { once: true });
    x.send(fd);
  });
}

async function uploadVideo(file: File, alt: string, o: UploadOpts): Promise<{ item: MediaItem; warning?: string }> {
  if (file.size > MAX_VIDEO_BYTES) throw new Error(`This video is ${mib(file.size)}. Videos can be up to 25 MiB: trim or compress it first.`);
  const { w, h } = await videoSize(file);
  const fd = new FormData();
  fd.append("original", file);
  if (w) { fd.append("width", String(w)); fd.append("height", String(h)); }
  fd.append("alt", alt);
  return { item: await postMedia(fd, o) };
}

export async function uploadFile(file: File, alt = "", minWidth = 0, opts: UploadOpts = {}): Promise<{ item: MediaItem; warning?: string }> {
  if (isVideoFile(file)) return uploadVideo(file, alt, opts);
  if (file.size > MAX_IMAGE_BYTES) throw new Error(`This image is ${mib(file.size)}. Images can be up to 20 MiB.`);
  const p = await prepareImage(file, minWidth);
  if (opts.signal?.aborted) throw { status: 0, error: "Upload cancelled. Nothing was saved." } satisfies ApiError;
  const fd = new FormData();
  fd.append("original", file);
  for (const v of p.variants) fd.append(`w${v.w}`, new File([v.blob], `${v.w}.webp`, { type: "image/webp" }));
  fd.append("width", String(p.width));
  fd.append("height", String(p.height));
  fd.append("transparent", p.transparent ? "1" : "0");
  fd.append("alt", alt);
  const item = await postMedia(fd, opts);
  return { item, warning: p.warning };
}

type Job = { id: number; file: File; state: "wait" | "prep" | "up" | "done" | "error" | "cancelled"; pct: number; msg: string };
let seq = 0;
const reason = (x: unknown) => (x instanceof Error ? x.message : x && typeof x === "object" && "error" in x ? String((x as { error: unknown }).error) : "Upload failed.");

export function Uploader({ onDone, kind = "all" }: { onDone: (m: MediaItem) => void; kind?: "all" | "image" | "video" }) {
  const { refreshMedia } = useAdmin();
  const [jobs, setJobs] = useState<Job[]>([]);
  const ctrl = useRef(new Map<number, AbortController>());
  const last = useRef<MediaItem | null>(null);
  const patch = (id: number, p: Partial<Job>) => setJobs((js) => js.map((j) => (j.id === id ? { ...j, ...p } : j)));
  const running = jobs.some((j) => j.state === "prep" || j.state === "up");

  const run = async (batch: Job[]) => {
    let failed = false;
    for (const j of batch) {
      const c = new AbortController();
      ctrl.current.set(j.id, c);
      patch(j.id, { state: "prep", pct: 0, msg: "" });
      try {
        const r = await uploadFile(j.file, "", 0, { signal: c.signal, onProgress: (f) => patch(j.id, { state: "up", pct: Math.round(f * 100) }) });
        last.current = r.item;
        patch(j.id, { state: "done", pct: 100, msg: r.warning ?? "" });
        window.dispatchEvent(new Event("jy-media-changed"));
        if (!r.warning) setTimeout(() => setJobs((js) => js.filter((x) => x.id !== j.id)), 6000);
      } catch (x) {
        failed = true;
        patch(j.id, { state: c.signal.aborted ? "cancelled" : "error", msg: reason(x) });
      } finally { ctrl.current.delete(j.id); }
    }
    if (!failed && last.current) { await refreshMedia(); const m = last.current; last.current = null; onDone(m); }
  };
  const onPick = (e: Event) => {
    const input = e.target as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = "";
    if (!files.length) return;
    const batch = files.map((file): Job => ({ id: ++seq, file, state: "wait", pct: 0, msg: "" }));
    setJobs((js) => [...js.filter((j) => j.state !== "done"), ...batch]);
    void run(batch);
  };
  const hint = kind === "video" ? "Upload an MP4 (up to 25 MiB)" : kind === "image" ? "Upload images (up to 20 MiB each)" : "Upload images (up to 20 MiB) or MP4 videos (up to 25 MiB)";
  const accept = kind === "video" ? "video/mp4,.mp4" : kind === "image" ? "image/jpeg,image/png,image/webp,image/avif,image/heic,.heic" : "image/jpeg,image/png,image/webp,image/avif,image/heic,.heic,video/mp4,.mp4";
  const word = (j: Job) => (j.state === "wait" ? "Waiting" : j.state === "prep" ? "Resizing" : j.state === "up" ? `Uploading ${j.pct}%` : j.state === "done" ? "Uploaded" : j.state === "cancelled" ? "Cancelled" : "Failed");
  return (
    <div class="mu">
      <label class={`upload ${running ? "busy" : ""}`}>
        <input type="file" accept={accept} multiple={kind !== "video"} onChange={onPick} disabled={running} aria-label={hint} />
        <span>{running ? "Uploading…" : hint}</span>
      </label>
      {jobs.length > 0 && (
        <ul class="mu-list" aria-live="polite">
          {jobs.map((j) => (
            <li class={`mu-row is-${j.state}`}>
              <span class="mu-name">{j.file.name}</span>
              <span class="mu-state">{word(j)}</span>
              {(j.state === "prep" || j.state === "up") && <progress max={100} value={j.state === "up" ? j.pct : undefined} aria-label={`${j.file.name} progress`} />}
              {(j.state === "prep" || j.state === "up") && <button type="button" class="mini" onClick={() => ctrl.current.get(j.id)?.abort()}>Cancel</button>}
              {(j.state === "error" || j.state === "cancelled") && <button type="button" class="mini" onClick={() => void run([j])}>Retry</button>}
              {(j.state === "error" || j.state === "cancelled" || j.state === "done") && <button type="button" class="mini" onClick={() => setJobs((js) => js.filter((x) => x.id !== j.id))} aria-label={`Dismiss ${j.file.name}`}>Dismiss</button>}
              {j.msg && <span class={`mu-msg ${j.state === "done" ? "" : "warn"}`} role={j.state === "error" ? "alert" : undefined}>{j.msg}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
