/** Games → one game: grouped sections, explicit destinations, release review, associated Devlog posts. */
import { useCallback, useEffect, useState } from "preact/hooks";
import { gameFields, type GameFields } from "../core/game-fields";
import type { Fields } from "../core/fields";
import { api, isApiError } from "./api";
import { useAutosave, type Problem } from "./autosave";
import { useGet } from "./data";
import { FieldsForm } from "./Fields";
import { Preview, StatusBar, Versions } from "./parts";
import { ReleaseReview, confirmRelease, type ReviewData } from "./ReleaseReview";
import { ScheduleControl, formatWhen, type ScheduleOut } from "./publishing";
import { ago, useAdmin } from "./state";
import { STAGE, type GameDetail, type GameRec, type OrderState } from "./games-types";
import "./games.css";

interface PostRow { id: string; title: string; type?: string; gameSlug: string | null; hasDraft?: boolean; publishedAt?: number | null; publishAt?: string | null; status?: string }
type Doc = { slug: string; game: GameFields };

const pick = (...keys: (keyof typeof gameFields)[]): Fields => Object.fromEntries(keys.map((k) => [k, gameFields[k]])) as unknown as Fields;
const GROUPS = {
  basics: pick("name", "tagline", "description"),
  media: pick("icon", "cover", "screenshots", "trailer", "trailerPoster"),
  platforms: pick("platforms", "genres", "url", "playLabel"),
  notes: pick("releaseNotes"),
  stage: pick("status"),
  placement: pick("featured", "priority"),
  seo: pick("seoTitle", "seoDescription"),
};

export function GameEditor({ game, onBack, onChanged, go }: { game: GameRec; onBack: () => void; onChanged: () => void; go: (to: string) => void }) {
  const { toast } = useAdmin();
  const [reloadKey, setReloadKey] = useState(0);
  const [published, setPublished] = useState(!!game.publishedAt);
  const [dirty, setDirty] = useState(game.dirty);
  const [serverProblems, setServerProblems] = useState<Problem[]>([]);
  const [liveUrl, setLiveUrl] = useState<string | null>(null);
  const [scheduleKey, setScheduleKey] = useState(0);
  const [pending, setPending] = useState<ScheduleOut | null>(game.schedule?.state === "pending" ? game.schedule : null);
  const [review, setReview] = useState<"publish" | "schedule" | null>(null);
  const [newPost, setNewPost] = useState(false);
  const a = useAutosave<Doc>({ slug: game.slug, game: game.game }, game.updatedAt, async (doc, updatedAt, keepalive) => {
    const r = await api<{ updatedAt: number; problems: Problem[] }>("PATCH", `games/${game.id}`, { doc, updatedAt }, { keepalive });
    setReloadKey((k) => k + 1);
    setDirty(true);
    return r;
  });
  const doc = a.value;
  const posts = useGet<PostRow[]>("devlog?view=summary");
  const order = useGet<OrderState>("games/order");
  const loadLinks = useCallback(async () => {
    try { const d = await api<GameDetail>("GET", `games/${game.id}`); setLiveUrl(d.liveUrl ?? null); return d; } catch { return null; }
  }, [game.id]);
  useEffect(() => { void loadLinks(); }, [loadLinks]);

  const setGame = (g: Record<string, unknown>) => a.setValue({ ...doc, game: g as unknown as GameFields });
  const gameValue = doc.game as unknown as Record<string, unknown>;

  const run = async (fn: () => Promise<unknown>, ok: string): Promise<boolean> => {
    try { await a.flush(); await fn(); toast(ok); onChanged(); return true; }
    catch (e) { if (isApiError(e)) { setServerProblems(e.problems ?? []); toast(e.error); } return false; }
  };
  const released = async (mode: "publish" | "schedule") => {
    setReview(null);
    setServerProblems([]);
    if (mode === "publish") { setPublished(true); setDirty(false); toast("Game is live on the hub."); }
    else toast("Game scheduled. The saved version is captured.");
    setScheduleKey((n) => n + 1);
    // Publishing cancels a pending schedule and scheduling creates one: re-read so Destinations is current.
    try { const rows = await api<ScheduleOut[]>("GET", `schedules?owner_type=game&owner_id=${encodeURIComponent(game.id)}`); setPending(rows.find((r) => r.state === "pending") ?? null); } catch { /* the control below shows its own error */ }
    await loadLinks();
    onChanged();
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
  const newPostForGame = async () => {
    setNewPost(true);
    try {
      const r = await api<{ id: string }>("POST", "devlog", { title: `${doc.game.name.value || "Game"} update` });
      toast(`Post created. In the editor, turn on Game hub and set the linked game to "${doc.slug}".`);
      go(`entry/${r.id}`);
    } catch (e) { toast(isApiError(e) ? e.error : "Could not create the post"); setNewPost(false); }
  };

  const slugs = new Set([doc.slug, game.slug, game.liveSlug].filter(Boolean) as string[]);
  const linked = (posts.data ?? []).filter((p) => p.gameSlug && slugs.has(p.gameSlug));
  const draftPos = order.data ? order.data.draft.indexOf(game.id) : -1;
  const livePos = order.data ? order.data.live.indexOf(game.id) : -1;
  const problems = a.problems.length ? a.problems : serverProblems;
  const sched = pending?.state === "pending" ? pending : null;

  return (
    <div class="split">
      <div class="editor gm-editor" onFocusOut={() => void a.flush().catch(() => {})}>
        <header class="ed-head">
          <button type="button" class="linkish" onClick={onBack}>All games</button>
          <h1>{doc.game.name.value || "Untitled game"}</h1>
        </header>
        <StatusBar status={a.status} savedAt={a.savedAt} error={a.error} problems={problems} onPublish={() => setReview("publish")} publishing={review === "publish"} dirty={dirty || !published}
          extra={<><button type="button" disabled={problems.length > 0} onClick={() => setReview("schedule")}>Schedule</button>{published && <button type="button" onClick={() => void unpublish()}>Take offline</button>}<button type="button" class="danger" onClick={() => void del()}>Move to Trash</button></>} />

        <section class="gm-sec" aria-labelledby="gm-dest">
          <h2 id="gm-dest">Destinations</h2>
          <p class="muted small">Edits save as a draft. Nothing reaches the hub until you publish or a schedule runs.</p>
          <dl class="gm-dest">
            <div><dt>Draft</dt><dd>Saved {a.savedAt ? ago(a.savedAt) : ago(game.updatedAt)}. {dirty || !published ? "Not on the hub yet." : "Matches what is live."}</dd></div>
            <div><dt>Preview</dt><dd><a href={`/preview/hub/${doc.slug}`} target="_blank" rel="noopener">/preview/hub/{doc.slug}</a> <span class="muted">private, noindex</span></dd></div>
            <div><dt>Live</dt><dd>{published && liveUrl ? <a href={liveUrl} target="_blank" rel="noopener">{liveUrl.replace(/^https?:\/\//, "")}</a> : <span class="muted">Not live. Publish to get a public link.</span>}</dd></div>
            <div><dt>Schedule</dt><dd>{sched ? <>Goes live {formatWhen(sched.runAt, sched.tz)}</> : <span class="muted">Nothing scheduled.</span>}</dd></div>
          </dl>
          <ScheduleControl ownerType="game" ownerId={game.id} getRev={a.rev} flush={a.flush} createForm={false} disabled={review !== null} refreshKey={scheduleKey} onChanged={(p) => { setPending(p); onChanged(); }} />
        </section>

        <section class="gm-sec" aria-labelledby="gm-basics">
          <h2 id="gm-basics">Basics</h2>
          <FieldsForm fields={GROUPS.basics} value={gameValue} onChange={setGame} path="game" />
          <div class="field">
            <label for="gslug">Hub address: /<strong>{doc.slug}</strong></label>
            <input id="gslug" value={doc.slug} onInput={(e) => a.setValue({ ...doc, slug: (e.target as HTMLInputElement).value.toLowerCase().replace(/[^a-z0-9-]/g, "-") })} />
            <p class="hint small muted">Also the game value for its Devlog posts. Old addresses keep redirecting after a rename.</p>
          </div>
        </section>

        <section class="gm-sec" aria-labelledby="gm-media">
          <h2 id="gm-media">Media</h2>
          <p class="muted small">Cover and trailer poster: 16:9. Add alt text on every image. Screenshots take a caption each.</p>
          <FieldsForm fields={GROUPS.media} value={gameValue} onChange={setGame} path="game" />
        </section>

        <section class="gm-sec" aria-labelledby="gm-plat">
          <h2 id="gm-plat">Platforms and links</h2>
          <FieldsForm fields={GROUPS.platforms} value={gameValue} onChange={setGame} path="game" />
        </section>

        <section class="gm-sec" aria-labelledby="gm-notes">
          <h2 id="gm-notes">Release notes</h2>
          <FieldsForm fields={GROUPS.notes} value={gameValue} onChange={setGame} path="game" />
        </section>

        <section class="gm-sec" aria-labelledby="gm-stage">
          <h2 id="gm-stage">Production stage and visibility</h2>
          <p class="muted small"><strong>Stage</strong> is how far the game has got: In development, Playable or Released. It is a label players see. <strong>Visibility</strong> is whether the game is on the hub at all: it is {published ? "live" : "a draft"} now. Changing the stage never publishes or hides a game, and publishing never changes the stage.</p>
          <FieldsForm fields={GROUPS.stage} value={gameValue} onChange={setGame} path="game" />
          <p class="small"><span class={`gm-chip ${published ? (dirty ? "gm-changes" : "gm-live") : "gm-draft"}`}>{published ? (dirty ? "Live, unpublished changes" : "Live") : "Draft, not on the hub"}</span> <span class="gm-chip">{STAGE[doc.game.status]}</span></p>
        </section>

        <section class="gm-sec" aria-labelledby="gm-place">
          <h2 id="gm-place">Featured, Priority and Order</h2>
          <FieldsForm fields={GROUPS.placement} value={gameValue} onChange={setGame} path="game" />
          <p class="small" role="status">Staged order: {order.data ? (draftPos >= 0 ? `position ${draftPos + 1} of ${order.data.draft.length}` : "not placed yet") : order.error ? "unavailable" : "loading"}
            {order.data && <span class="muted"> · Live order: {livePos >= 0 ? `position ${livePos + 1}` : "not on the hub"}</span>}. <a href="#games">Reorder in the catalog</a>, where Publish order is separate from publishing this game.</p>
          <p class="muted small">Neutral priority (0) ranks by order only. Featured leads the hub today.</p>
        </section>

        <section class="gm-sec" aria-labelledby="gm-seo">
          <h2 id="gm-seo">SEO</h2>
          <FieldsForm fields={GROUPS.seo} value={gameValue} onChange={setGame} path="game" />
        </section>

        <section class="gm-sec" aria-labelledby="gm-posts">
          <h2 id="gm-posts">Devlog posts for this game</h2>
          {posts.loading && !posts.data ? <p class="muted small" role="status">Loading posts…</p>
            : posts.error ? <p class="warn small" role="alert">{posts.error} <button type="button" class="mini" onClick={() => void posts.reload()}>Try again</button></p>
            : linked.length === 0 ? <p class="muted small">No posts are linked to <code>{doc.slug}</code> yet.</p>
            : <ul class="gm-posts">{linked.map((p) => <li key={p.id}><a href={`#entry/${p.id}`}>{p.title.trim() || "Untitled post"}</a> <span class="muted small">{p.publishedAt ? (p.hasDraft ? "Live, unpublished changes" : "Live") : p.publishAt ? `Scheduled ${p.publishAt}` : "Draft"}</span></li>)}</ul>}
          <p><button type="button" disabled={newPost} onClick={() => void newPostForGame()}>New post for this game</button></p>
        </section>

        <Versions ownerType="game" ownerId={game.id} beforeRestore={a.flush} onRestored={reload} refreshKey={reloadKey} />
        {review && <ReleaseReview owner="game" id={game.id} mode={review} flush={a.flush} onConfirm={confirmRelease("game", game.id)} onDone={(m: "publish" | "schedule", _r: ReviewData) => released(m)} onClose={() => setReview(null)} />}
      </div>
      <Preview route={`/hub/${doc.slug}`} reloadKey={reloadKey} />
    </div>
  );
}
