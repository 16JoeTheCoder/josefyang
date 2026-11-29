/** Admin → Games: the hub's list, one game's editor, and the hub page copy. Same patterns as Builds.tsx. */
import { useCallback, useEffect, useState } from "preact/hooks";
import { gameFields, hubFields, type GameFields, type GameStatus } from "../core/game-fields";
import type { Fields } from "../core/fields";
import { api, isApiError } from "./api";
import { useAutosave, type Problem } from "./autosave";
import { FieldsForm } from "./Fields";
import { Preview, StatusBar, Versions } from "./parts";
import { ScheduleControl, TrashPanel, formatWhen, type ScheduleOut } from "./publishing";
import { ago, useAdmin } from "./state";

export interface GameRec {
  id: string; slug: string; game: GameFields; sort: number; draftSort?: number; updatedAt: number; publishedAt: number | null; dirty: boolean;
  liveSlug?: string | null; liveGen?: number; schedule?: ScheduleOut | null;
}
interface GameDetail extends GameRec { previewUrl?: string; liveUrl?: string | null }
interface OrderState { rev: number; publishedRev: number; draft: string[]; live: string[] }
interface Ranking { lead: string | null; legacyOrder: string[]; ranked: { id: string; name: string; priority: number; featured: boolean; order: number }[] }
const STATUS: Record<GameStatus, string> = { development: "In development", playable: "Playable", released: "Released" };

export function GamesAdmin({ kind, id, go }: { kind: string; id?: string; go: (to: string) => void }) {
  const [games, setGames] = useState<GameRec[] | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(async () => {
    try { setGames(await api<GameRec[]>("GET", "games")); setErr(""); } catch (e) { setErr(isApiError(e) ? e.error : "Could not load games"); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  if (kind === "gamehub") return <HubEditor />;
  if (err) return <div class="page-pad"><h1>Games</h1><p class="warn">{err}</p></div>;
  if (!games) return <div class="page-pad"><p>Loading…</p></div>;
  if (kind === "game") {
    const g = games.find((x) => x.id === id);
    return g ? <GameEditor key={g.id} game={g} onBack={() => go("games")} onChanged={load} /> : <p class="page-pad">Game not found</p>;
  }
  return <GamesList games={games} onOpen={(i) => go(`game/${i}`)} onHub={() => go("gamehub")} onChanged={load} />;
}

function GamesList({ games, onOpen, onHub, onChanged }: { games: GameRec[]; onOpen: (id: string) => void; onHub: () => void; onChanged: () => Promise<void> }) {
  const { toast } = useAdmin();
  const [name, setName] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [order, setOrder] = useState<OrderState | null>(null);
  const [ranking, setRanking] = useState<Ranking | null>(null);
  const loadOrder = useCallback(async () => {
    try { setOrder(await api<OrderState>("GET", "games/order")); } catch { setOrder(null); }
  }, []);
  const loadRanking = useCallback(async () => {
    try { setRanking(await api<Ranking>("GET", "games/ranking")); } catch { setRanking(null); }
  }, []);
  const signature = games.map((g) => `${g.id}:${g.updatedAt}:${g.publishedAt ?? 0}`).join();
  useEffect(() => { void loadOrder(); void loadRanking(); }, [loadOrder, loadRanking, signature]);
  const create = async (e: Event) => {
    e.preventDefault();
    try {
      const r = await api<{ id: string }>("POST", "games", { name: name.trim() });
      setName(""); setErr("");
      await onChanged();
      onOpen(r.id);
    } catch (x) { setErr(isApiError(x) ? x.error : "Could not create"); }
  };
  const move = async (i: number, d: number) => {
    if (!order) { toast("Could not load the order. Try again in a moment."); void loadOrder(); return; }
    const ids = games.map((g) => g.id);
    const [x] = ids.splice(i, 1);
    ids.splice(i + d, 0, x!);
    setBusy(true);
    try {
      const r = await api<{ rev: number }>("POST", "games/order", { ids, rev: order.rev });
      setOrder({ ...order, rev: r.rev, draft: ids });
      toast("Order saved as a draft. Publish the order to change the hub.");
      await onChanged();
      void loadRanking();
    } catch (e) {
      toast(isApiError(e) ? e.error : "Could not save the order");
      if (isApiError(e) && e.status === 409) { await loadOrder(); await onChanged(); }
    } finally { setBusy(false); }
  };
  const publishOrder = async () => {
    if (!order) return;
    setBusy(true);
    try {
      await api<{ publishedRev: number }>("POST", "games/order/publish", { rev: order.rev });
      toast("Order is live on the hub.");
      await loadOrder();
      await onChanged();
    } catch (e) {
      toast(isApiError(e) ? e.error : "Could not publish the order");
      if (isApiError(e) && e.status === 409) await loadOrder();
    } finally { setBusy(false); }
  };
  const names = new Map(games.map((g) => [g.id, g.game.name.value]));
  const liveNames = (order?.live ?? []).map((id) => names.get(id)).filter(Boolean);
  const orderPending = !!order && order.rev !== order.publishedRev;
  return (
    <div class="split">
      <div class="editor">
        <h1>Games</h1>
        <p class="muted">Each game is its own app on its own address. This list is what the hub at game.josefyang.com shows. The order here is a draft until you publish it.</p>
        <form class="create" onSubmit={create}>
          <label for="ng">New game name</label>
          <input id="ng" value={name} maxLength={32} required onInput={(e) => setName((e.target as HTMLInputElement).value)} />
          <button type="submit" class="primary">Create game</button>
          {err && <p class="warn">{err}</p>}
        </form>
        <p><button type="button" onClick={onHub}>Edit the hub text</button></p>
        {orderPending && <div class="order-note statusbar" role="status">
          <span>The live hub order is different from this list{liveNames.length ? `: ${liveNames.join(", ")}` : ""}.</span>
          <button type="button" class="primary" disabled={busy} onClick={() => void publishOrder()}>Publish order</button>
        </div>}
        {games.length === 0 ? <div class="empty"><p><strong>No games yet.</strong></p><p class="muted">Add your first game with the form above.</p></div> : (
          <ol class="sections">
            {games.map((g, i) => (
              <li class="section" key={g.id}><div class="section-bar">
                <button type="button" class="section-toggle" onClick={() => onOpen(g.id)}>
                  <span class="num">{i + 1}</span> {g.game.name.value}
                  <span class="muted small"> {STATUS[g.game.status]} · {!g.publishedAt ? "Not published" : g.dirty ? "Unpublished changes" : "Live"}{g.schedule?.state === "pending" ? ` · Scheduled ${formatWhen(g.schedule.runAt, g.schedule.tz)}` : ""} · {ago(g.updatedAt)}</span>
                </button>
                <span class="section-actions">
                  <button type="button" class="mini" disabled={busy || i === 0} onClick={() => move(i, -1)}>Move up</button>
                  <button type="button" class="mini" disabled={busy || i === games.length - 1} onClick={() => move(i, 1)}>Move down</button>
                </span>
              </div></li>
            ))}
          </ol>
        )}
        <details class="panel">
          <summary>How future catalogs will rank games</summary>
          <p class="muted small">Today the hub shows the first Featured game as the lead, then your manual order. Future catalog apps sort by priority (higher first), then your order.</p>
          {ranking ? <>
            <p class="small">Lead on the hub today: {ranking.lead ? (ranking.ranked.find((r) => r.id === ranking.lead)?.name ?? names.get(ranking.lead) ?? ranking.lead) : "none"}</p>
            {ranking.ranked.length === 0 ? <p class="muted small">No games to rank yet.</p> : <ol class="rank-list small">
              {ranking.ranked.map((r) => <li key={r.id}>{r.name} <span class="muted">priority {r.priority}{r.featured ? ", Featured" : ""}</span></li>)}
            </ol>}
          </> : <p class="muted small" role="status">Ranking is not available right now.</p>}
        </details>
        <TrashPanel kind="games" onRestored={onChanged} />
      </div>
      <Preview route="/hub" reloadKey={games.reduce((n, g) => n + g.updatedAt, 0) % 100000} />
    </div>
  );
}

function GameEditor({ game, onBack, onChanged }: { game: GameRec; onBack: () => void; onChanged: () => void }) {
  const { toast } = useAdmin();
  const [reloadKey, setReloadKey] = useState(0);
  const [publishing, setPublishing] = useState(false);
  const [published, setPublished] = useState(!!game.publishedAt);
  const [dirty, setDirty] = useState(game.dirty);
  const [serverProblems, setServerProblems] = useState<Problem[]>([]);
  const [stale, setStale] = useState("");
  const [liveUrl, setLiveUrl] = useState<string | null>(null);
  const [scheduleKey, setScheduleKey] = useState(0);
  type Doc = { slug: string; game: GameFields };
  const a = useAutosave<Doc>({ slug: game.slug, game: game.game }, game.updatedAt, async (doc, updatedAt, keepalive) => {
    const r = await api<{ updatedAt: number; problems: Problem[] }>("PATCH", `games/${game.id}`, { doc, updatedAt }, { keepalive });
    setReloadKey((k) => k + 1);
    setDirty(true);
    return r;
  });
  const doc = a.value;
  const loadLinks = useCallback(async () => {
    try { const d = await api<GameDetail>("GET", `games/${game.id}`); setLiveUrl(d.liveUrl ?? null); return d; } catch { return null; }
  }, [game.id]);
  useEffect(() => { void loadLinks(); }, [loadLinks]);
  const run = async (fn: () => Promise<unknown>, ok: string, publishing = false): Promise<boolean> => {
    try { await a.flush(); await fn(); toast(ok); onChanged(); return true; }
    catch (e) {
      if (isApiError(e)) { setServerProblems(e.problems ?? []); toast(e.error); if (publishing && e.status === 409) setStale(e.error); }
      return false;
    }
  };
  const publish = async () => {
    setPublishing(true);
    setStale("");
    await run(async () => { await api("POST", `games/${game.id}/publish`, { updatedAt: a.rev() }); setPublished(true); setDirty(false); setServerProblems([]); setScheduleKey((n) => n + 1); await loadLinks(); }, "Game is live on the hub.", true);
    setPublishing(false);
  };
  const unpublish = () => run(async () => { await api("POST", `games/${game.id}/unpublish`, {}); setPublished(false); setScheduleKey((n) => n + 1); await loadLinks(); }, "Game taken off the hub.");
  const del = async () => {
    if (!confirm(`Move "${doc.game.name.value}" to Trash? It comes off the hub. You can restore it from Trash. Restoring brings it back as a draft.`)) return;
    if (await run(() => api("DELETE", `games/${game.id}`), "Game moved to Trash.")) onBack();
  };
  const reload = async () => {
    const d = await loadLinks();
    if (!d) throw new Error("Could not reload the game.");
    a.reset({ slug: d.slug, game: d.game }, d.updatedAt);
    setDirty(d.dirty);
    setPublished(d.publishedAt !== null);
    setServerProblems([]);
    setReloadKey((k) => k + 1);
    onChanged();
  };
  const problems = a.problems.length ? a.problems : serverProblems;
  return (
    <div class="split">
      <div class="editor" onFocusOut={() => void a.flush().catch(() => {})}>
        <header class="ed-head">
          <button type="button" class="linkish" onClick={onBack}>All games</button>
          <h1>{doc.game.name.value || "Untitled game"}</h1>
        </header>
        <StatusBar status={a.status} savedAt={a.savedAt} error={a.error} problems={problems} onPublish={publish} publishing={publishing} dirty={dirty || !published} stale={stale}
          extra={<>{published && <button type="button" onClick={unpublish}>Take offline</button>}<button type="button" class="danger" onClick={del}>Move to Trash</button></>} />
        <div class="notice">
          <p class="small">josefyang.com/games is your journey page (edit it under Pages). The catalog lists published games. Each game has its own detail page.</p>
          <div class="game-links">
            {published && liveUrl && <a href={liveUrl} target="_blank" rel="noopener">Live page</a>}
            <a href={`/preview/hub/${doc.slug}`} target="_blank" rel="noopener">Preview draft</a>
          </div>
        </div>
        <div class="field">
          <label for="gslug">Hub address: /<strong>{doc.slug}</strong> (also the <code>game</code> value for its devlog posts)</label>
          <input id="gslug" value={doc.slug} onInput={(e) => a.setValue({ ...doc, slug: (e.target as HTMLInputElement).value.toLowerCase().replace(/[^a-z0-9-]/g, "-") })} />
        </div>
        <FieldsForm fields={gameFields as Fields} value={doc.game as unknown as Record<string, unknown>} onChange={(g) => a.setValue({ ...doc, game: g as unknown as GameFields })} path="game" />
        <details class="panel">
          <summary>Schedule</summary>
          <ScheduleControl ownerType="game" ownerId={game.id} getRev={a.rev} flush={a.flush} disabled={publishing} refreshKey={scheduleKey} onChanged={() => onChanged()} />
        </details>
        <Versions ownerType="game" ownerId={game.id} beforeRestore={a.flush} onRestored={reload} refreshKey={reloadKey} />
      </div>
      <Preview route={`/hub/${doc.slug}`} reloadKey={reloadKey} />
    </div>
  );
}

function HubEditor() {
  const { toast } = useAdmin();
  const [init, setInit] = useState<{ value: Record<string, unknown>; updatedAt: number; dirty: boolean } | null>(null);
  useEffect(() => { void api<{ value: Record<string, unknown>; updatedAt: number; dirty: boolean }>("GET", "games/hub").then(setInit); }, []);
  if (!init) return <div class="page-pad"><p>Loading…</p></div>;
  return <HubForm init={init} toast={toast} />;
}

function HubForm({ init, toast }: { init: { value: Record<string, unknown>; updatedAt: number; dirty: boolean }; toast: (m: string) => void }) {
  const [reloadKey, setReloadKey] = useState(0);
  const [publishing, setPublishing] = useState(false);
  const [dirty, setDirty] = useState(init.dirty);
  const [serverProblems, setServerProblems] = useState<Problem[]>([]);
  const a = useAutosave<Record<string, unknown>>(init.value, init.updatedAt, async (value, updatedAt, keepalive) => {
    const r = await api<{ updatedAt: number; problems: Problem[] }>("PATCH", "games/hub", { value, updatedAt }, { keepalive });
    setReloadKey((k) => k + 1);
    setDirty(true);
    return r;
  });
  const publish = async () => {
    setPublishing(true);
    try { await a.flush(); await api("POST", "games/hub/publish", {}); setDirty(false); setServerProblems([]); toast("Hub text is live."); }
    catch (e) { if (isApiError(e)) { setServerProblems(e.problems ?? []); toast(e.error); } } finally { setPublishing(false); }
  };
  const problems = a.problems.length ? a.problems : serverProblems;
  return (
    <div class="split">
      <div class="editor" onFocusOut={() => void a.flush().catch(() => {})}>
        <h1>Game hub text</h1>
        <p class="muted">Every line on the hub and on each game page that is not about one game: headings, install notes, labels.</p>
        <StatusBar status={a.status} savedAt={a.savedAt} error={a.error} problems={problems} onPublish={publish} publishing={publishing} dirty={dirty} />
        <FieldsForm fields={hubFields as Fields} value={a.value} onChange={a.setValue} path="hub" />
      </div>
      <Preview route="/hub" reloadKey={reloadKey} />
    </div>
  );
}
