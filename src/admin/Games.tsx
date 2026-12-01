/** Admin → Games: loads the games, then shows the catalog, one game's editor, or the player catalog copy. */
import { useCallback, useEffect, useState } from "preact/hooks";
import { hubFields } from "../core/game-fields";
import type { Fields } from "../core/fields";
import { api, isApiError } from "./api";
import { useAutosave, type Problem } from "./autosave";
import { FieldsForm } from "./Fields";
import { GamesCatalog } from "./games-catalog";
import { GameEditor } from "./games-editor";
import type { GameRec } from "./games-types";
import { Preview, StatusBar } from "./parts";
import { lastList } from "./router";
import { useAdmin } from "./state";

export type { GameRec } from "./games-types";

export function GamesAdmin({ kind, id, go, params }: { kind: string; id?: string; go: (to: string) => void; params: URLSearchParams }) {
  const [games, setGames] = useState<GameRec[] | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(async () => {
    try { setGames(await api<GameRec[]>("GET", "games")); setErr(""); } catch (e) { setErr(isApiError(e) ? e.error : "Could not load games"); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  if (kind === "gamehub") return <HubEditor />;
  if (err) return <div class="page-pad" role="alert"><h1>Games</h1><p class="warn">{err}</p><button type="button" onClick={() => void load()}>Try again</button></div>;
  if (!games) return <div class="page-pad"><p class="muted" role="status">Loading games…</p></div>;
  if (kind === "game") {
    const g = games.find((x) => x.id === id);
    return g ? <GameEditor key={g.id} game={g} onBack={() => go(lastList("games", "games"))} onChanged={() => void load()} go={go} /> : <p class="page-pad">Game not found. <a href="#games">Back to the catalog</a></p>;
  }
  return <GamesCatalog games={games} params={params} onOpen={(i) => go(`game/${i}`)} onChanged={load} />;
}

function HubEditor() {
  const { toast } = useAdmin();
  const [init, setInit] = useState<{ value: Record<string, unknown>; updatedAt: number; dirty: boolean } | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(() => {
    setErr("");
    api<{ value: Record<string, unknown>; updatedAt: number; dirty: boolean }>("GET", "games/hub").then(setInit).catch((e) => setErr(isApiError(e) ? e.error : "Could not load the catalog copy"));
  }, []);
  useEffect(load, [load]);
  if (err) return <div class="page-pad" role="alert"><p class="warn">{err}</p><button type="button" onClick={load}>Try again</button></div>;
  if (!init) return <div class="page-pad"><p class="muted" role="status">Loading…</p></div>;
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
    try { await a.flush(); await api("POST", "games/hub/publish", {}); setDirty(false); setServerProblems([]); toast("Catalog text is live."); }
    catch (e) { if (isApiError(e)) { setServerProblems(e.problems ?? []); toast(e.error); } } finally { setPublishing(false); }
  };
  const problems = a.problems.length ? a.problems : serverProblems;
  return (
    <div class="split">
      <div class="editor" onFocusOut={() => void a.flush().catch(() => {})}>
        <h1>Player catalog copy</h1>
        <p class="muted">Every line on the player catalog and on each game page that is not about one game: headings, install notes, labels.</p>
        <StatusBar status={a.status} savedAt={a.savedAt} error={a.error} problems={problems} onPublish={publish} publishing={publishing} dirty={dirty} />
        <FieldsForm fields={hubFields as Fields} value={a.value} onChange={a.setValue} path="hub" />
      </div>
      <Preview route="/hub" reloadKey={reloadKey} />
    </div>
  );
}
