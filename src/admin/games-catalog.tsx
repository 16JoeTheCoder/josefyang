/** Games → Catalog: every game with stage, visibility, Featured, Priority and the staged order (Publish order is separate). */
import { useCallback, useEffect, useState } from "preact/hooks";
import { api, isApiError } from "./api";
import { Preview } from "./parts";
import { TrashPanel, formatWhen } from "./publishing";
import { replaceQuery, rememberList } from "./router";
import { ago, useAdmin } from "./state";
import { STAGE, VISIBILITY, visibilityOf, type GameRec, type OrderState, type Ranking } from "./games-types";
import type { GameStatus } from "../core/game-fields";
import "./games.css";

const STATES = [["", "All"], ["live", "Live"], ["changes", "Live with changes"], ["draft", "Draft"], ["scheduled", "Scheduled"]] as const;
const STAGES = [["", "Any stage"], ["development", "In development"], ["playable", "Playable"], ["released", "Released"]] as const;

export function GamesCatalog({ games, params, onOpen, onChanged }: { games: GameRec[]; params: URLSearchParams; onOpen: (id: string) => void; onChanged: () => Promise<void> }) {
  const { toast } = useAdmin();
  const state = params.get("state") ?? "";
  const stage = params.get("stage") ?? "";
  const q = params.get("q") ?? "";
  const [name, setName] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [order, setOrder] = useState<OrderState | null>(null);
  const [ranking, setRanking] = useState<Ranking | null>(null);
  const setFilter = (k: "state" | "stage" | "q", v: string) => replaceQuery("games", { state, stage, q, [k]: v });
  const paramString = params.toString();
  useEffect(() => { rememberList("games", paramString ? `games?${paramString}` : "games"); }, [paramString]);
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
  const needle = q.trim().toLowerCase();
  const filtered = games.filter((g) => {
    const v = visibilityOf(g);
    const sched = g.schedule?.state === "pending";
    if (state === "scheduled" ? !sched : state && v !== state) return false;
    if (stage && g.game.status !== (stage as GameStatus)) return false;
    return !needle || `${g.game.name.value} ${g.slug} ${g.game.tagline.value}`.toLowerCase().includes(needle);
  });
  const filtering = !!(state || stage || needle);
  const liveIndex = (id: string) => (order ? order.live.indexOf(id) : -1);

  return (
    <div class="split">
      <div class="editor gm-catalog">
        <h1>Games</h1>
        <p class="muted">Each game is its own app on its own address. This list is the Player Catalog the hub at game.josefyang.com shows. The order here is a draft until you publish it.</p>
        <form class="create" onSubmit={create}>
          <label for="ng">New game name</label>
          <input id="ng" value={name} maxLength={32} required onInput={(e) => setName((e.target as HTMLInputElement).value)} />
          <button type="submit" class="primary">Create game</button>
          {err && <p class="warn" role="alert">{err}</p>}
        </form>
        {orderPending && <div class="order-note statusbar" role="status">
          <span>The live hub order is different from this list{liveNames.length ? `: ${liveNames.join(", ")}` : ""}.</span>
          <button type="button" class="primary" disabled={busy} onClick={() => void publishOrder()}>Publish order</button>
        </div>}
        <form class="gm-filters" role="search" aria-label="Filter games" onSubmit={(e) => e.preventDefault()}>
          <label>Search<input type="search" value={q} onInput={(e) => setFilter("q", e.currentTarget.value)} placeholder="Name or address" /></label>
          <label>Visibility<select value={state} onChange={(e) => setFilter("state", e.currentTarget.value)}>{STATES.map(([v, l]) => <option value={v}>{l}</option>)}</select></label>
          <label>Stage<select value={stage} onChange={(e) => setFilter("stage", e.currentTarget.value)}>{STAGES.map(([v, l]) => <option value={v}>{l}</option>)}</select></label>
          {filtering && <button type="button" class="linkish" onClick={() => replaceQuery("games", {})}>Clear filters</button>}
        </form>
        {filtering && games.length > 1 && <p class="muted small" role="status">Showing {filtered.length} of {games.length}. Clear filters to change the order, so every move is shown in full.</p>}
        {games.length === 0 ? <div class="empty"><p><strong>No games yet.</strong></p><p class="muted">Add your first game with the form above.</p></div>
          : filtered.length === 0 ? <div class="empty"><p><strong>No games match.</strong></p><p class="muted">Try a different filter.</p></div> : (
          <ol class="gm-list" aria-label="Games in staged order">
            {filtered.map((g) => {
              const i = games.indexOf(g);
              const v = visibilityOf(g);
              const lp = liveIndex(g.id);
              return (
                <li class="gm-row" key={g.id}>
                  <span class="gm-num" title="Staged order">{i + 1}</span>
                  <div class="gm-main">
                    <button type="button" class="linkish gm-name" onClick={() => onOpen(g.id)}>{g.game.name.value || "Untitled game"}</button>
                    <div class="gm-meta small">
                      <span class={`gm-chip gm-${v}`}>{VISIBILITY[v]}</span>
                      <span class="gm-chip">{STAGE[g.game.status]}</span>
                      {g.game.featured && <span class="gm-chip gm-feat">Featured</span>}
                      {g.game.priority !== 0 && <span class="gm-chip">Priority {g.game.priority > 0 ? "+" : ""}{g.game.priority}</span>}
                      {g.schedule?.state === "pending" && <span class="gm-chip">Scheduled {formatWhen(g.schedule.runAt, g.schedule.tz)}</span>}
                      {order && lp >= 0 && lp !== i && <span class="muted">Live position {lp + 1}</span>}
                      <span class="muted">Edited {ago(g.updatedAt)}</span>
                    </div>
                  </div>
                  <span class="section-actions">
                    <button type="button" class="mini" disabled={busy || filtering || i === 0} onClick={() => void move(i, -1)} aria-label={`Move ${g.game.name.value} up`}>Move up</button>
                    <button type="button" class="mini" disabled={busy || filtering || i === games.length - 1} onClick={() => void move(i, 1)} aria-label={`Move ${g.game.name.value} down`}>Move down</button>
                  </span>
                </li>
              );
            })}
          </ol>
        )}
        <details class="panel">
          <summary>How catalogs will rank games</summary>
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
