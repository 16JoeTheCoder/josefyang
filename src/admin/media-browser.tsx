/** Paged media browser: search (debounced), type filter, unused toggle, lazy thumbnails and page controls. Used by the Library and the Picker. */
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { api, isApiError } from "./api";
import { isVideoItem, type MediaItem, videoSrc } from "./state";

export interface MediaQ { q: string; type: "" | "image" | "video"; page: number; unused: boolean }
interface Paged { items: MediaItem[]; total: number; page: number; limit: number; pages: number }

export const smallest = (m: MediaItem) => (m.widths.length ? Math.min(...m.widths) : 0);
export const tileSrc = (m: MediaItem) => `/preview/media/${m.key}/${smallest(m) ? `${smallest(m)}.webp` : m.original}`;

export function useMediaPage(q: MediaQ, limit = 24) {
  const [data, setData] = useState<Paged | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  const load = useCallback(async () => {
    const n = ++seq.current;
    setLoading(true);
    const p = new URLSearchParams({ page: String(q.page), limit: String(limit) });
    if (q.q) p.set("q", q.q);
    if (q.type) p.set("type", q.type);
    if (q.unused) p.set("unused", "1");
    try {
      const r = await api<Paged>("GET", `media?${p}`);
      if (n === seq.current) { setData(r); setError(""); }
    } catch (e) { if (n === seq.current) setError(isApiError(e) ? e.error : "Could not load the library."); }
    finally { if (n === seq.current) setLoading(false); }
  }, [q.q, q.type, q.page, q.unused, limit]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { const on = () => void load(); window.addEventListener("jy-media-changed", on); return () => window.removeEventListener("jy-media-changed", on); }, [load]);
  return { data, error, loading, reload: load };
}

export function Tile({ m }: { m: MediaItem }) {
  return isVideoItem(m)
    ? <video src={`${videoSrc(m)}#t=0.1`} preload="metadata" muted playsInline aria-hidden="true" tabIndex={-1} />
    : <img src={tileSrc(m)} alt="" loading="lazy" width={120} height={120} />;
}

export function Badge({ m }: { m: Pick<MediaItem, "public"> }) {
  if (m.public === undefined) return null;
  return <span class={`media-badge small ${m.public ? "is-public" : ""}`}>{m.public ? "Public" : "Private"}</span>;
}

/** Search + type + unused controls. `lockType` hides the type filter (a picker for one kind). */
export function Filters({ q, set, lockType, noUnused }: { q: MediaQ; set: (p: Partial<MediaQ>) => void; lockType?: boolean; noUnused?: boolean }) {
  const [text, setText] = useState(q.q);
  const first = useRef(true);
  useEffect(() => { setText(q.q); }, [q.q]);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    if (text.trim() === q.q) return;
    const t = setTimeout(() => set({ q: text.trim(), page: 1 }), 300);
    return () => clearTimeout(t);
  }, [text]);
  return (
    <div class="mf" role="search">
      <label class="mf-q"><span class="small muted">Search name, title or alt text</span>
        <input type="search" value={text} onInput={(e) => setText((e.target as HTMLInputElement).value)} placeholder="Search" /></label>
      {!lockType && (
        <label><span class="small muted">Type</span>
          <select value={q.type} onChange={(e) => set({ type: (e.target as HTMLSelectElement).value as MediaQ["type"], page: 1 })}>
            <option value="">All</option><option value="image">Images</option><option value="video">Videos</option>
          </select></label>
      )}
      {!noUnused && <label class="switch"><input type="checkbox" checked={q.unused} onChange={() => set({ unused: !q.unused, page: 1 })} /><span>Unused only</span></label>}
    </div>
  );
}

export function Pager({ page, pages, total, set }: { page: number; pages: number; total: number; set: (page: number) => void }) {
  return (
    <nav class="mp" aria-label="Pages of media">
      <button type="button" onClick={() => set(page - 1)} disabled={page <= 1}>Previous</button>
      <span class="small" aria-live="polite">Page {page} of {pages} <span class="muted">({total} file{total === 1 ? "" : "s"})</span></span>
      <button type="button" onClick={() => set(page + 1)} disabled={page >= pages}>Next</button>
    </nav>
  );
}

export function Grid({ data, loading, error, reload, onPick, selected, empty }: {
  data: Paged | null; loading: boolean; error: string; reload: () => void; onPick: (m: MediaItem) => void; selected?: string; empty: string;
}) {
  if (error) return <div role="alert"><p class="warn">{error}</p><button type="button" onClick={reload}>Try again</button></div>;
  if (!data) return <p class="muted" role="status">Loading media…</p>;
  if (!data.items.length) return <p class="muted" role="status">{empty}</p>;
  return (
    <ul class={`media-grid mg ${loading ? "is-loading" : ""}`} aria-busy={loading}>
      {data.items.map((m) => (
        <li>
          <button type="button" class={`media-tile ${selected === m.id ? "on" : ""}`} aria-pressed={selected === undefined ? undefined : selected === m.id} onClick={() => onPick(m)}>
            <Tile m={m} />
            <span class="mg-name">{m.name || m.id.slice(0, 8)}</span>
            <span class="small muted">{isVideoItem(m) ? "Video" : "Image"}{m.w ? `, ${m.w}×${m.h}` : ""}{m.uses ? `, used ${m.uses}×` : ", unused"}</span>
            <Badge m={m} />
          </button>
        </li>
      ))}
    </ul>
  );
}
