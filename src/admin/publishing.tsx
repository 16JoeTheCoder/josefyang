/** Shared publishing pieces: the schedule control (Projects, Games, Devlog) and the Trash panel. */
import { useCallback, useEffect, useState } from "preact/hooks";
import { api, isApiError, type ApiError } from "./api";
import { useAdmin } from "./state";

export type ScheduleOwner = "build" | "game" | "devlog";
export interface ScheduleOut {
  id: string; ownerType: ScheduleOwner; ownerId: string; runAt: string; tz: string;
  state: "pending" | "done" | "canceled" | "superseded" | "failed";
  attempts: number; result: string | null; createdAt: string | number; doneAt: string | number | null; draftRev: number;
  window: { from: string; until: string };
}

const COLLECTION: Record<ScheduleOwner, string> = { build: "builds", game: "games", devlog: "devlog" };
const browserZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return "UTC"; } };

/** A time in the schedule's own zone, falling back to the browser zone if the name is not known here. */
export function formatWhen(iso: string, tz?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(+date)) return iso;
  const options: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "short", timeZoneName: "short" };
  try { return date.toLocaleString([], { ...options, timeZone: tz }); } catch { return date.toLocaleString([], options); }
}
const toLocalInput = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(+d) ? "" : new Date(+d - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
const nowInput = () => toLocalInput(new Date().toISOString());

export function ScheduleControl({ ownerType, ownerId, getRev, flush, disabled = false, onChanged, refreshKey = 0, createForm = true }: {
  ownerType: ScheduleOwner;
  ownerId: string;
  getRev: () => number;
  flush: () => Promise<void>;
  disabled?: boolean;
  /** Called with the pending schedule (or null) after a schedule, reschedule or cancel. */
  onChanged?: (pending: ScheduleOut | null) => void;
  /** Bump to reload (for example after a manual publish cancels the schedule). */
  refreshKey?: number;
  /** Devlog creates its schedule from the Schedule date and Publish button, so it hides this form. */
  createForm?: boolean;
}) {
  const [list, setList] = useState<ScheduleOut[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [when, setWhen] = useState("");
  const [rescheduling, setRescheduling] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad: boolean; stale?: boolean; problems?: ApiError["problems"] } | null>(null);

  const load = useCallback(async () => {
    try {
      const rows = await api<ScheduleOut[]>("GET", `schedules?owner_type=${ownerType}&owner_id=${encodeURIComponent(ownerId)}`);
      setList(rows);
      setLoadError("");
      return rows;
    } catch (e) {
      setLoadError(isApiError(e) ? e.error : "Could not load the schedule.");
      return null;
    }
  }, [ownerType, ownerId]);
  useEffect(() => { void load(); }, [load, refreshKey]);

  const pending = list?.find((s) => s.state === "pending") ?? null;
  const last = list?.find((s) => s.state === "superseded" || s.state === "failed") ?? null;
  const zone = browserZone();

  const fail = (e: unknown, fallback: string) => {
    const info = isApiError(e) ? e : null;
    setMessage({ text: info?.error ?? fallback, bad: true, stale: info?.status === 409, problems: info?.problems });
  };
  const validWhen = () => {
    const date = new Date(when);
    if (!when || Number.isNaN(+date)) { setMessage({ text: "Pick a date and time.", bad: true }); return null; }
    if (+date <= Date.now()) { setMessage({ text: "Pick a time in the future.", bad: true }); return null; }
    return date.toISOString();
  };

  const schedule = async (event: Event) => {
    event.preventDefault();
    const runAt = validWhen();
    if (!runAt || busy) return;
    setBusy(true);
    setMessage(null);
    try {
      await flush();
      const r = await api<{ schedule: ScheduleOut }>("POST", `${COLLECTION[ownerType]}/${ownerId}/schedule`, { runAt, tz: zone, updatedAt: getRev() });
      await load();
      setWhen("");
      setMessage({ text: "Scheduled.", bad: false });
      onChanged?.(r.schedule);
    } catch (e) { fail(e, "Could not schedule this version."); }
    finally { setBusy(false); }
  };
  const reschedule = async (event: Event) => {
    event.preventDefault();
    const runAt = validWhen();
    if (!runAt || !pending || busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const r = await api<{ schedule: ScheduleOut }>("PATCH", `schedules/${pending.id}`, { runAt, tz: zone });
      await load();
      setRescheduling(false);
      setWhen("");
      setMessage({ text: "Time changed.", bad: false });
      onChanged?.(r.schedule);
    } catch (e) { fail(e, "Could not change the time."); void load(); }
    finally { setBusy(false); }
  };
  const cancel = async () => {
    if (!pending || busy) return;
    setBusy(true);
    setMessage(null);
    try {
      await api("DELETE", `schedules/${pending.id}`);
      await load();
      setRescheduling(false);
      setMessage({ text: "Schedule canceled. The draft is unchanged.", bad: false });
      onChanged?.(null);
    } catch (e) { fail(e, "Could not cancel the schedule."); void load(); }
    finally { setBusy(false); }
  };

  const picker = (id: string, submitLabel: string, onSubmit: (event: Event) => void, extra?: preact.ComponentChildren) => (
    <form class="schedule-form" onSubmit={onSubmit}>
      <label for={id}>Go live at <span class="muted small">your time zone, {zone}</span></label>
      <input id={id} type="datetime-local" value={when} min={nowInput()} onInput={(e) => setWhen(e.currentTarget.value)} disabled={disabled || busy} />
      <div class="row-actions">
        <button type="submit" disabled={disabled || busy || !when}>{busy ? "Working…" : submitLabel}</button>
        {extra}
      </div>
    </form>
  );

  return (
    <div class="schedule-control" aria-label="Schedule">
      {list === null && !loadError && <p class="muted small" role="status">Loading schedule…</p>}
      {loadError && <p class="warn small" role="status">{loadError} <button type="button" class="mini" onClick={() => void load()}>Try again</button></p>}
      {pending && <div class="notice">
        <p><strong>Scheduled.</strong> Goes live at {formatWhen(pending.runAt, pending.tz)}, by {formatWhen(pending.window.until, pending.tz)} at the latest (the hourly release runs at :07).</p>
        <p class="muted small">This version goes live at that time. Later edits stay private until you publish or schedule again.</p>
        {rescheduling
          ? picker(`resched-${pending.id}`, "Save new time", reschedule, <button type="button" disabled={busy} onClick={() => { setRescheduling(false); setWhen(""); setMessage(null); }}>Keep current time</button>)
          : <div class="row-actions">
            <button type="button" disabled={disabled || busy} onClick={() => { setRescheduling(true); setWhen(toLocalInput(pending.runAt)); setMessage(null); }}>Reschedule</button>
            <button type="button" disabled={disabled || busy} onClick={() => void cancel()}>Cancel schedule</button>
          </div>}
      </div>}
      {!pending && list !== null && createForm && <div class="schedule-new">
        {picker(`sched-${ownerId}`, "Schedule this version", schedule)}
        <p class="muted small">Scheduled: this version goes live at the time you choose. Later edits stay private until you publish or schedule again.</p>
      </div>}
      {!pending && last && <p class={last.state === "failed" ? "warn small" : "muted small"} role="status">
        {last.state === "failed" ? "The last schedule failed" : "The last schedule was replaced"}{last.result ? `: ${last.result}` : "."}
      </p>}
      {message && <div role="status" class={message.bad ? "warn small" : "muted small"}>
        {message.text}
        {message.stale && <> <button type="button" class="mini" onClick={() => location.reload()}>Reload</button></>}
        {message.problems && message.problems.length > 0 && <ul class="problems">{message.problems.map((p) => <li><strong>{p.label}</strong>: {p.message}</li>)}</ul>}
      </div>}
    </div>
  );
}

/* ---------- Trash ---------- */

export interface TrashItem { id: string; title: string; slug: string; deletedAt: number | string }
export type TrashKind = "builds" | "games" | "devlog";
const KIND_NOUN: Record<TrashKind, string> = { builds: "project", games: "game", devlog: "post" };

export function TrashPanel({ kind, onRestored }: { kind: TrashKind; onRestored: () => void | Promise<void> }) {
  const { toast } = useAdmin();
  const [items, setItems] = useState<TrashItem[] | null>(null);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState("");
  const load = useCallback(async () => {
    try {
      const all = await api<Partial<Record<TrashKind, TrashItem[]>>>("GET", "trash");
      setItems(all[kind] ?? []);
      setError("");
    } catch (e) { setError(isApiError(e) ? e.error : "Could not load Trash."); }
  }, [kind]);
  useEffect(() => { void load(); }, [load]);
  const restore = async (item: TrashItem) => {
    if (busyId) return;
    setBusyId(item.id);
    try {
      const r = await api<{ ok: boolean; slug: string; note?: string }>("POST", `${kind}/${item.id}/restore`, {});
      toast(r.note || `Restored as a draft at /${r.slug}.`);
      await load();
      await onRestored();
    } catch (e) { toast(isApiError(e) ? e.error : "Could not restore it."); }
    finally { setBusyId(""); }
  };
  const when = (t: number | string) => { const d = new Date(t); return Number.isNaN(+d) ? "" : d.toLocaleDateString(); };
  return (
    <details class="panel trash-panel">
      <summary>Trash{items && items.length > 0 ? ` (${items.length})` : ""}</summary>
      <p class="muted small">Restoring brings it back as a draft. It does not go live until you publish it.</p>
      {error && <p class="warn small" role="status">{error} <button type="button" class="mini" onClick={() => void load()}>Try again</button></p>}
      {items && items.length === 0 && !error && <p class="muted small">Nothing in Trash.</p>}
      {items && items.length > 0 && <ul class="versions">{items.map((item) => (
        <li key={item.id}>
          <span>{item.title || "Untitled"} <span class="muted small">/{item.slug}{when(item.deletedAt) ? `, moved ${when(item.deletedAt)}` : ""}</span></span>
          <button type="button" class="mini" disabled={!!busyId} aria-label={`Restore ${item.title || KIND_NOUN[kind]}`} onClick={() => void restore(item)}>{busyId === item.id ? "Restoring…" : "Restore"}</button>
        </li>
      ))}</ul>}
    </details>
  );
}
