/**
 * Release Review (Phase 3): one compact dialog in front of Publish and Schedule for Projects, Posts, Games and Pages.
 * It saves pending edits, reads `GET <collection>/<id>/review` and shows exactly what the server will check: the saved
 * revision, blocking fields, destinations by host, what is live now and the planned local time. Confirm sends that
 * revision to the existing guarded endpoint; if anything saved since (another tab, a scheduled release), the server
 * answers 409, nothing live or scheduled changes, and the editor keeps its buffer.
 */
import { useEffect, useRef, useState } from "preact/hooks";
import { api, isApiError, type ApiError } from "./api";
import { STUDIO_TZ, ZONES, formatIn, utcToZonedInput, zonedToUtc } from "./time";
import "./release-review.css";

export type ReviewOwner = "build" | "devlog" | "game" | "page";
export interface ReviewData {
  owner: ReviewOwner; id: string; title: string; revision: number;
  blocking: { path: string; label: string; message: string }[];
  live: { isLive: boolean; publishedAt: number | null; url: string | null };
  destinations: { label: string; url: string; host: string }[];
  preview: string | null;
  slugChange: { from: string; to: string } | null;
  schedule: { id: string; runAt: string; tz: string; draftRev: number; window?: { from: string; until: string } } | null;
  tz: string; notes: string[];
}
export interface ScheduleChoice { runAt: string; tz: string }

const COLLECTION: Record<ReviewOwner, string> = { build: "builds", devlog: "devlog", game: "games", page: "pages" };
const NOUN: Record<ReviewOwner, string> = { build: "project", devlog: "post", game: "game", page: "page" };

/** Default confirm for owners with plain publish/schedule endpoints (projects, games, pages). */
export function confirmRelease(owner: ReviewOwner, id: string) {
  return async (rev: number, when: ScheduleChoice | null) => {
    const base = `${COLLECTION[owner]}/${encodeURIComponent(id)}`;
    if (when) await api("POST", `${base}/schedule`, { runAt: when.runAt, tz: when.tz, updatedAt: rev });
    else await api("POST", `${base}/publish`, { updatedAt: rev });
  };
}

export function ReleaseReview({ owner, id, mode, flush, onConfirm, onDone, onClose }: {
  owner: ReviewOwner; id: string; mode: "publish" | "schedule";
  /** Saves pending edits first (rejects if the save fails). */
  flush: () => Promise<void>;
  onConfirm: (revision: number, when: ScheduleChoice | null) => Promise<void>;
  /** After a successful release (refresh state, toast). */
  onDone: (mode: "publish" | "schedule", review: ReviewData) => void | Promise<void>;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<Element | null>(typeof document !== "undefined" ? document.activeElement : null);
  const [review, setReview] = useState<ReviewData | null>(null);
  const [phase, setPhase] = useState<"loading" | "ready" | "busy" | "stale" | "error">("loading");
  const [error, setError] = useState<{ text: string; problems?: ApiError["problems"] } | null>(null);
  const [tz, setTz] = useState(STUDIO_TZ);
  const [when, setWhen] = useState("");

  const load = async () => {
    setPhase("loading");
    setError(null);
    try {
      await flush();
    } catch (e) {
      setPhase("error");
      setError({ text: isApiError(e) ? e.error : "Your latest edits could not be saved, so there is nothing to review yet. Your edits are still in the editor." });
      return;
    }
    try {
      const r = await api<ReviewData>("GET", `${COLLECTION[owner]}/${encodeURIComponent(id)}/review`);
      setReview(r);
      const zone = r.schedule?.tz || r.tz || STUDIO_TZ;
      setTz(zone);
      if (mode === "schedule") setWhen(r.schedule ? utcToZonedInput(Date.parse(r.schedule.runAt), zone) : utcToZonedInput(Date.now() + 3_600_000 - (Date.now() % 3_600_000), zone));
      setPhase("ready");
    } catch (e) {
      setPhase("error");
      setError({ text: isApiError(e) ? e.error : "Could not load the review." });
    }
  };

  useEffect(() => {
    const d = dialog.current;
    if (d && !d.open) { try { d.showModal(); } catch { d.setAttribute("open", ""); } }
    void load();
    return () => { (opener.current as HTMLElement | null)?.focus?.(); };
  }, []);

  const runAtMs = mode === "schedule" ? zonedToUtc(when, tz) : NaN;
  const whenProblem = mode !== "schedule" ? "" : !when || Number.isNaN(runAtMs) ? "Pick a date and time." : runAtMs < Date.now() + 60_000 ? "Pick a time at least a minute from now, or publish now." : "";
  const blocked = !!review && review.blocking.length > 0;

  const confirm = async () => {
    if (!review || blocked || whenProblem || phase === "busy") return;
    setPhase("busy");
    setError(null);
    try {
      await onConfirm(review.revision, mode === "schedule" ? { runAt: new Date(runAtMs).toISOString(), tz } : null);
      await onDone(mode, review);
      close();
    } catch (e) {
      const info = isApiError(e) ? e : null;
      if (info?.status === 409) {
        setPhase("stale");
        setError({ text: "This changed after you reviewed it (another tab, or a scheduled release). Nothing went live and no schedule changed. Your edits are still in the editor." });
      } else {
        setPhase("ready");
        setError({ text: info?.error ?? "Could not finish. Nothing changed.", problems: info?.problems });
      }
    }
  };

  const close = () => { dialog.current?.close(); onClose(); };
  const verb = mode === "publish" ? "Publish" : "Schedule";
  const titleId = `rr-title-${id}`;

  return (
    <dialog ref={dialog} class="release-review" aria-labelledby={titleId} onCancel={(e) => { e.preventDefault(); if (phase !== "busy") close(); }}>
      <header class="rr-head">
        <p class="rr-kicker">Release review · {NOUN[owner]}</p>
        <h2 id={titleId}>{verb} {review ? `"${review.title}"` : ""}</h2>
      </header>
      {phase === "loading" && <p class="rr-status" role="status">Saving and checking…</p>}
      {review && phase !== "loading" && <div class="rr-body">
        <dl class="rr-facts">
          <div><dt>Version</dt><dd>Saved draft from {formatIn(review.revision, tz)}</dd></div>
          <div><dt>Live now</dt><dd>{review.live.isLive ? <>Live since {review.live.publishedAt ? formatIn(review.live.publishedAt, tz) : "earlier"}{review.live.url && <> · <a href={review.live.url} target="_blank" rel="noopener">open live</a></>}</> : "Not live yet"}</dd></div>
          <div><dt>Scheduled</dt><dd>{review.schedule ? <>Pending for {formatIn(review.schedule.runAt, review.schedule.tz)}{mode === "publish" ? ". Publishing now cancels it." : ". Scheduling again replaces it."}</> : "Nothing scheduled"}</dd></div>
        </dl>
        <section class="rr-section" aria-label="Where it goes">
          <h3>Where it goes</h3>
          <ul class="rr-dest">
            {review.destinations.map((d) => <li key={d.url}><span>{d.label}</span><span class="rr-host">{d.host}</span><code>{d.url.replace(/^https?:\/\/[^/]+/, "") || "/"}</code></li>)}
          </ul>
          {review.preview && <p class="small"><a href={review.preview} target="_blank" rel="noopener">Open the private preview</a> <span class="muted">(noindex, only you)</span></p>}
          {review.slugChange && <p class="small">Address changes from <code>/{review.slugChange.from}</code> to <code>/{review.slugChange.to}</code>.</p>}
          {review.notes.map((n) => <p class="small muted" key={n}>{n}</p>)}
        </section>
        {mode === "schedule" && <section class="rr-section" aria-label="When">
          <h3>When</h3>
          <div class="rr-when">
            <label>Go live at<input type="datetime-local" value={when} onInput={(e) => setWhen(e.currentTarget.value)} aria-invalid={!!whenProblem} aria-describedby={`rr-when-${id}`} /></label>
            <label>Time zone<select value={tz} onChange={(e) => { const next = e.currentTarget.value; if (!Number.isNaN(runAtMs)) setWhen(utcToZonedInput(runAtMs, next)); setTz(next); }}>
              {[...new Set([tz, ...ZONES])].map((z) => <option key={z} value={z}>{z}</option>)}
            </select></label>
          </div>
          <p id={`rr-when-${id}`} class={whenProblem ? "warn small" : "muted small"} role="status">
            {whenProblem || `${formatIn(runAtMs, tz)} (${new Date(runAtMs).toISOString().slice(11, 16)} UTC). The hourly release runs at :07, so it goes live within the hour after that, plus up to a minute of page cache.`}
          </p>
          <p class="muted small">This exact saved version is captured. Later edits stay private until you publish or schedule again.</p>
        </section>}
        {blocked && <section class="rr-section rr-blocking" aria-label="Fix before release">
          <h3>Fix before {mode === "publish" ? "publishing" : "scheduling"}</h3>
          <ul>{review.blocking.map((p, i) => <li key={i}><strong>{p.label}</strong>: {p.message}</li>)}</ul>
        </section>}
      </div>}
      {error && <div class={`rr-error ${phase === "stale" ? "rr-stale" : ""}`} role="alert">
        <p>{error.text}</p>
        {error.problems && error.problems.length > 0 && <ul>{error.problems.map((p, i) => <li key={i}><strong>{p.label}</strong>: {p.message}</li>)}</ul>}
      </div>}
      <footer class="rr-actions">
        {(phase === "stale" || phase === "error") && <button type="button" onClick={() => void load()}>Review again</button>}
        <button type="button" onClick={close} disabled={phase === "busy"}>Cancel</button>
        <button type="button" class="primary" onClick={() => void confirm()} disabled={phase !== "ready" || blocked || !!whenProblem}>
          {phase === "busy" ? "Working…" : mode === "publish" ? "Publish this version" : review?.schedule ? "Replace schedule" : "Schedule this version"}
        </button>
      </footer>
    </dialog>
  );
}
