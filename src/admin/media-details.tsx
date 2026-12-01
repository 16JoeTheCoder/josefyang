/** Details panel for one asset: metadata, uses grouped by where they live, guarded replacement and delete. */
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { api, isApiError } from "./api";
import { Badge, tileSrc } from "./media-browser";
import { Modal } from "./media-modal";
import { PickerBody } from "./media-picker";
import { isVideoItem, type MediaItem, videoSrc } from "./state";
import { STUDIO_TZ, formatIn } from "./time";
import { useGet } from "./data";

export interface Use { group: "live" | "draft" | "scheduled" | "revision" | "trash"; ownerType: string; ownerId: string; fieldPath: string; title: string; href: string; updatedAt: number | null; replaceable: boolean; note?: string }
interface Rev { id: number; ownerType: string; ownerId: string; reason: string; createdAt: number; href: string }
interface UsesResp { media: MediaItem; uses: Use[]; revisions: Rev[]; revisionCount: number }
interface Result { ownerType: string; ownerId: string; status: "ok" | "conflict" | "missing" | "skipped"; message: string; updatedAt?: number }

const useKey = (u: Use) => `${u.ownerType}|${u.ownerId}|${u.fieldPath}`;
const OWNER: Record<string, string> = { page: "Page", build: "Project", devlog: "Post", game: "Game", settings: "Settings" };
const fieldLabel = (p: string) => p.replace(/^(live:|draft\.)/, "").replace(/sections\[(\d+)\]\.content\./, (_m, n) => `section ${Number(n) + 1}, `).replace(/^meta\./, "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/\[(\d+)\]/g, (_m, n) => ` ${Number(n) + 1}`).replace(/\./g, ", ").toLowerCase();
const GROUPS: { id: Use["group"]; title: string; help: string }[] = [
  { id: "live", title: "Live", help: "What visitors see now. Never rewritten: replace the draft use, then publish." },
  { id: "draft", title: "Draft", help: "Current working copies. These can be replaced." },
  { id: "scheduled", title: "Scheduled", help: "Waiting for a release time. Never rewritten: reschedule after replacing the draft." },
  { id: "trash", title: "Trash", help: "Deleted records that still point here. Restore them to change anything." },
];

const sizeLabel = (b: number | null) => (b == null ? "" : b >= 1048576 ? `${(b / 1048576).toFixed(1)} MiB` : `${Math.max(1, Math.round(b / 1024))} KiB`);

export function Details({ id, onChanged, onClose }: { id: string; onChanged: () => void; onClose: () => void }) {
  const { data, error, loading, reload } = useGet<UsesResp>(`media/${id}/uses`);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [flow, setFlow] = useState<Use[] | null>(null);
  const [delAsk, setDelAsk] = useState(false);
  const [delMsg, setDelMsg] = useState("");
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => { setPicked(new Set()); setDelAsk(false); setDelMsg(""); head.current?.focus({ preventScroll: false }); }, [id]);
  const uses = data?.uses ?? [];
  const byGroup = useMemo(() => Object.fromEntries(GROUPS.map((g) => [g.id, uses.filter((u) => u.group === g.id)])) as Record<Use["group"], Use[]>, [uses]);
  const replaceable = byGroup.draft.filter((u) => u.replaceable);
  const chosen = replaceable.filter((u) => picked.has(useKey(u)));
  const toggle = (u: Use) => setPicked((s) => { const n = new Set(s); n.has(useKey(u)) ? n.delete(useKey(u)) : n.add(useKey(u)); return n; });

  if (!data) return (
    <section class="md" aria-label="Asset details">
      {error ? <div role="alert"><p class="warn">{error}</p><button type="button" onClick={() => void reload()}>Try again</button></div> : <p class="muted" role="status">Loading details…</p>}
      <button type="button" onClick={onClose}>Close details</button>
    </section>
  );
  const m = data.media;
  const video = isVideoItem(m);
  const del = async () => {
    try { await api("DELETE", `media/${m.id}`); onChanged(); onClose(); } catch (x) { setDelMsg(isApiError(x) ? x.error : "Delete failed."); setDelAsk(false); }
  };
  return (
    <section class="md" aria-label="Asset details" aria-busy={loading}>
      <div class="md-head">
        <h2 ref={head} tabIndex={-1}>{m.name || (video ? "Video" : "Image")}</h2>
        <button type="button" class="mini" onClick={onClose}>Close details</button>
      </div>
      {video ? <video class="md-thumb" src={videoSrc(m)} controls preload="metadata" playsInline /> : <img class="md-thumb" src={tileSrc(m)} alt={m.alt || ""} />}
      <dl class="md-meta">
        <dt>Type</dt><dd>{video ? "Video (MP4)" : "Image"}{m.transparent ? ", cut-out" : ""}</dd>
        <dt>Size</dt><dd>{m.w ? `${m.w}×${m.h} px` : "Unknown"}{m.bytes ? `, ${sizeLabel(m.bytes)}` : ""}</dd>
        <dt>Alt default</dt><dd>{m.alt || <span class="muted">None. Each use sets its own.</span>}</dd>
        <dt>Added</dt><dd>{formatIn(m.createdAt, STUDIO_TZ)}</dd>
        <dt>Visibility</dt><dd><Badge m={m} /> <span class="small muted">{m.public ? "Released with a published page. The address is permanent." : "Private until a page that uses it is published. Only the admin preview can open it."}</span></dd>
      </dl>

      <h3 class="md-h">Where it is used</h3>
      <p class="small muted">Live and scheduled uses are never rewritten. Replacing changes drafts only; live changes after you publish. Older revisions are kept as they were.</p>
      {uses.length === 0 && data.revisionCount === 0 && <p>Not used anywhere.</p>}
      {GROUPS.map((g) => (byGroup[g.id].length === 0 ? null : (
        <div class="md-group">
          <h4>{g.title} <span class="muted small">({byGroup[g.id].length})</span></h4>
          <p class="small muted">{g.help}</p>
          <ul class="md-uses">
            {byGroup[g.id].map((u) => (
              <li>
                {g.id === "draft" && u.replaceable
                  ? <label class="md-pick"><input type="checkbox" checked={picked.has(useKey(u))} onChange={() => toggle(u)} aria-label={`Select ${u.title}, ${fieldLabel(u.fieldPath)}`} /></label>
                  : <span class="md-pick" aria-hidden="true" />}
                <span class="md-use"><a href={u.href}>{u.title}</a> <span class="small muted">{OWNER[u.ownerType] ?? u.ownerType}, {fieldLabel(u.fieldPath)}{u.note && g.id === "scheduled" ? `, ${u.note.slice(0, 10)}` : ""}</span></span>
                {g.id === "draft" && u.replaceable && <button type="button" class="mini" onClick={() => setFlow([u])}>Replace this use…</button>}
              </li>
            ))}
          </ul>
        </div>
      )))}
      {replaceable.length > 0 && (
        <div class="md-bulk">
          <button type="button" onClick={() => setPicked(chosen.length === replaceable.length ? new Set() : new Set(replaceable.map(useKey)))}>{chosen.length === replaceable.length ? "Clear selection" : "Select all draft uses"}</button>
          <button type="button" class="primary" disabled={!chosen.length} onClick={() => setFlow(chosen)}>Replace selected… ({chosen.length})</button>
        </div>
      )}
      <div class="md-group">
        <h4>Revisions <span class="muted small">({data.revisionCount})</span></h4>
        <p class="small muted">Saved versions that mention this file. They keep the file they had.</p>
        {data.revisions.length > 0 && (
          <ul class="md-uses">
            {data.revisions.map((r) => <li><span class="md-pick" aria-hidden="true" /><span class="md-use"><a href={r.href}>{OWNER[r.ownerType] ?? r.ownerType} {r.ownerId}</a> <span class="small muted">{r.reason}, {formatIn(r.createdAt, STUDIO_TZ)}</span></span></li>)}
          </ul>
        )}
        {data.revisionCount > data.revisions.length && <p class="small muted">Showing the latest {data.revisions.length} of {data.revisionCount}.</p>}
      </div>

      <div class="md-del">
        {delMsg && <p class="warn" role="alert">{delMsg}</p>}
        {uses.length > 0 && <p class="small muted">Delete is blocked while the file is in use ({uses.length} use{uses.length === 1 ? "" : "s"}). The server also keeps released files and files older versions need.</p>}
        {delAsk
          ? <p>Delete for good? <button type="button" class="danger" onClick={() => void del()}>Yes, delete</button> <button type="button" onClick={() => setDelAsk(false)}>Cancel</button></p>
          : <button type="button" class="danger" disabled={uses.length > 0} onClick={() => setDelAsk(true)}>Delete…</button>}
      </div>

      {flow && <ReplaceFlow asset={m} targets={flow} fetchUses={async () => (await api<UsesResp>("GET", `media/${m.id}/uses`)).uses}
        onDone={(changed) => { setFlow(null); if (changed) { setPicked(new Set()); onChanged(); } void reload(); }} />}
    </section>
  );
}

function ReplaceFlow({ asset, targets: first, fetchUses, onDone }: { asset: MediaItem; targets: Use[]; fetchUses: () => Promise<Use[]>; onDone: (changed: boolean) => void }) {
  const [stage, setStage] = useState<"pick" | "preview" | "busy" | "done">("pick");
  const [targets, setTargets] = useState(first);
  const [repl, setRepl] = useState<MediaItem | null>(null);
  const [results, setResults] = useState<Result[]>([]);
  const [err, setErr] = useState("");
  const changed = useRef(false);
  const kind = isVideoItem(asset) ? "video" : "image";
  const hrefOf = (r: Result) => first.find((u) => u.ownerType === r.ownerType && u.ownerId === r.ownerId)?.href ?? "#media";
  const titleOf = (r: Result) => first.find((u) => u.ownerType === r.ownerType && u.ownerId === r.ownerId)?.title ?? r.ownerId;
  const owners = useMemo(() => { const m = new Map<string, Use[]>(); for (const u of targets) m.set(`${u.ownerType}|${u.ownerId}`, [...(m.get(`${u.ownerType}|${u.ownerId}`) ?? []), u]); return [...m.values()]; }, [targets]);

  const confirm = async () => {
    if (!repl) return;
    setStage("busy"); setErr("");
    try {
      const r = await api<{ results: Result[]; replaced: number; note: string }>("POST", `media/${asset.id}/replace`, { withId: repl.id, uses: targets.map((u) => ({ owner_type: u.ownerType, owner_id: u.ownerId, field_path: u.fieldPath, updatedAt: u.updatedAt ?? undefined })) });
      if (r.results.some((x) => x.status === "ok")) changed.current = true;
      setResults(r.results); setStage("done");
    } catch (x) { setErr(isApiError(x) ? x.error : "Replace failed."); setStage("preview"); }
  };
  const reviewAgain = async (r: Result) => {
    setErr("");
    try {
      const fresh = await fetchUses();
      const mine = fresh.filter((u) => u.replaceable && u.ownerType === r.ownerType && u.ownerId === r.ownerId && targets.some((t) => t.fieldPath === u.fieldPath));
      if (!mine.length) { setErr("That record no longer holds this file in its draft."); return; }
      setTargets(mine); setResults([]); setStage("preview");
    } catch { setErr("Could not reload the uses. Try again."); }
  };
  const close = () => onDone(changed.current);
  const n = targets.length;
  return (
    <Modal label="Replace media" onClose={close} busy={stage === "busy"}>
      {stage === "pick" && <PickerBody kind={kind} onClose={close} onPick={(m) => {
        if (m.id === asset.id) { setErr("Pick a different file."); return; }
        setRepl(m); setStage("preview");
      }} />}
      {stage === "pick" && err && <p class="warn" role="alert">{err}</p>}
      {(stage === "preview" || stage === "busy") && repl && (
        <>
          <div class="modal-head"><h2>Review replacement</h2></div>
          <div class="mr-swap">
            <figure>{kind === "image" ? <img src={tileSrc(asset)} alt="" /> : <span class="muted small">Video</span>}<figcaption class="small">Now: {asset.name || asset.id.slice(0, 8)}</figcaption></figure>
            <span aria-hidden="true">→</span>
            <figure>{kind === "image" ? <img src={tileSrc(repl)} alt="" /> : <span class="muted small">Video</span>}<figcaption class="small">New: {repl.name || repl.id.slice(0, 8)}</figcaption></figure>
          </div>
          <p>This changes {n} draft use{n === 1 ? "" : "s"} in {owners.length} record{owners.length === 1 ? "" : "s"}. Live pages change only after you publish. Each use keeps its own alt text and crop.</p>
          <ul class="md-uses">
            {owners.map((us) => <li><span class="md-use"><a href={us[0]!.href} target="_blank" rel="noopener">{us[0]!.title}</a> <span class="small muted">{us.map((u) => fieldLabel(u.fieldPath)).join("; ")}</span></span></li>)}
          </ul>
          <p class="small muted">If a record changes before you confirm, it is left alone and reported so you can review it again.</p>
          {err && <p class="warn" role="alert">{err}</p>}
          <div class="mr-actions">
            <button type="button" onClick={() => setStage("pick")} disabled={stage === "busy"}>Choose another</button>
            <button type="button" onClick={close} disabled={stage === "busy"}>Cancel</button>
            <button type="button" class="primary" onClick={() => void confirm()} disabled={stage === "busy"}>{stage === "busy" ? "Replacing…" : `Replace ${n} use${n === 1 ? "" : "s"}`}</button>
          </div>
        </>
      )}
      {stage === "done" && (
        <>
          <div class="modal-head"><h2>Result</h2></div>
          <ul class="mr-results" aria-live="polite">
            {results.map((r) => (
              <li class={`is-${r.status}`}>
                <strong>{r.status === "ok" ? "Replaced" : r.status === "conflict" ? "Conflict" : r.status === "skipped" ? "Skipped" : "Missing"}</strong>
                <span><a href={hrefOf(r)} target="_blank" rel="noopener">{titleOf(r)}</a> <span class="small muted">{r.message}</span></span>
                {r.status === "conflict" && <button type="button" class="mini" onClick={() => void reviewAgain(r)}>Review again</button>}
              </li>
            ))}
          </ul>
          {err && <p class="warn" role="alert">{err}</p>}
          {results.some((r) => r.status === "ok") && <p class="small muted">Drafts are updated; publish to change the live page. Older revisions were not touched.</p>}
          <div class="mr-actions"><button type="button" class="primary" onClick={close}>Done</button></div>
        </>
      )}
    </Modal>
  );
}
