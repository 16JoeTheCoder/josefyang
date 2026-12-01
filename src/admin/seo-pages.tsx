/** Page search overrides: settings key `pageSeo`, saved as a draft then published with all other settings. */
import { useEffect, useState } from "preact/hooks";
import { api, isApiError } from "./api";
import { useGet } from "./data";

const PAGES = [["home", "Home"], ["projects", "Projects"], ["failures", "Failures"], ["devlog", "Devlog"], ["about", "About"], ["games", "Games"]] as const;
type Val = Record<string, { value: string }>;
interface Settings { pageSeo: { value: Val; updatedAt: number; dirty: boolean } }

export function PageOverrides({ toast, onChanged }: { toast: (m: string) => void; onChanged: () => void }) {
  const { data, error, loading, reload } = useGet<Settings>("settings");
  const [vals, setVals] = useState<Record<string, string>>({});
  const [base, setBase] = useState<Record<string, string>>({});
  const [stamp, setStamp] = useState(0);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [dirtyServer, setDirtyServer] = useState(false);

  useEffect(() => {
    if (!data) return;
    const v = Object.fromEntries(Object.entries(data.pageSeo.value).map(([k, f]) => [k, f.value ?? ""]));
    setVals(v); setBase(v); setStamp(data.pageSeo.updatedAt); setDirtyServer(data.pageSeo.dirty);
  }, [data]);

  if (error) return <div role="alert"><p class="warn">{error}</p><button type="button" onClick={() => void reload()}>Try again</button></div>;
  if (loading && !data) return <p class="muted" role="status">Loading page overrides…</p>;
  if (!data) return null;
  const changed = Object.keys(vals).some((k) => vals[k] !== base[k]);
  const save = async () => {
    setBusy(true); setStatus("");
    try {
      const value = Object.fromEntries(Object.entries(data.pageSeo.value).map(([k, f]) => [k, { ...f, value: vals[k] ?? "" }]));
      const r = await api<{ updatedAt: number }>("PATCH", "settings/pageSeo", { value, updatedAt: stamp });
      setStamp(r.updatedAt); setBase({ ...vals }); setDirtyServer(true); setStatus("Saved as a draft. Not live until you publish settings."); onChanged();
    } catch (e) {
      // 409: changed elsewhere. Keep the typed input; the person decides whether to reload.
      setStatus(isApiError(e) ? (e.status === 409 ? "Changed in another tab or by someone else. Your text is kept below. Use Reload to see the saved values." : e.error) : "Could not save.");
    } finally { setBusy(false); }
  };
  const publish = async () => {
    setBusy(true); setStatus("");
    try { await api("POST", "settings/publish", {}); setDirtyServer(false); setStatus("Published. Every settings draft went live."); toast("Settings are live."); onChanged(); void reload(); }
    catch (e) { setStatus(isApiError(e) ? e.error : "Could not publish."); } finally { setBusy(false); }
  };
  return (
    <section class="seo-panel" aria-labelledby="po-h">
      <h2 class="ed-sub" id="po-h">Page overrides</h2>
      <p class="muted small">Leave a field empty to use the default (page name plus site title, and the site description). For projects, posts and games, set overrides in their editors.</p>
      {PAGES.map(([id, name]) => {
        const t = vals[`${id}Title`] ?? "", d = vals[`${id}Description`] ?? "";
        const dBad = d.length > 0 && (d.length < 50 || d.length > 160);
        return (
          <div class="po-row" key={id}>
            <span class="nm">{name}</span>
            <label>Search title
              <input value={t} maxLength={70} aria-describedby={`${id}-tc`} onInput={(e) => setVals({ ...vals, [`${id}Title`]: (e.target as HTMLInputElement).value })} />
              <span class={`ct ${t.length > 60 ? "over-limit" : ""}`} id={`${id}-tc`}>{t.length}/60 recommended</span>
            </label>
            <label>Search description
              <textarea rows={2} value={d} maxLength={200} aria-describedby={`${id}-dc`} onInput={(e) => setVals({ ...vals, [`${id}Description`]: (e.target as HTMLTextAreaElement).value })} />
              <span class={`ct ${dBad ? "over-limit" : ""}`} id={`${id}-dc`}>{d.length} characters, 50 to 160 recommended</span>
            </label>
          </div>
        );
      })}
      <div class="po-bar">
        <button type="button" class="primary" disabled={busy || !changed} onClick={() => void save()}>Save draft</button>
        <button type="button" disabled={busy || changed || !dirtyServer} onClick={() => void publish()}>Publish settings</button>
        <button type="button" class="ghost" disabled={busy} onClick={() => void reload()}>Reload saved values</button>
        <span class="small muted" role="status" aria-live="polite">{status || (changed ? "Unsaved changes." : dirtyServer ? "Saved draft is not live." : "")}</span>
      </div>
      <p class="small muted">Publishing here publishes all site settings drafts (navigation, contacts, site title and the rest), not only these fields.</p>
    </section>
  );
}
