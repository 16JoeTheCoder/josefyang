/** Games workspace: catalog, per-game editor, player catalog copy and the main Games journey layout, under one tab bar. */
import type { WsProps } from "../App";
import { useParts } from "../data";
import { GamesAdmin } from "../Games";
import { PageEditor, type PageRec } from "../PageEditor";
import { lastList } from "../router";
import "../games.css";

const TABS = [
  { id: "catalog", label: "Catalog", note: "Every game, its stage, visibility and staged order." },
  { id: "journey", label: "Main Games journey", note: "The /games page on josefyang.com: your story about making games." },
  { id: "gamehub", label: "Player catalog copy", note: "Text on game.josefyang.com that is not about one game." },
] as const;

function Journey({ go }: { go: (to: string) => void }) {
  const { data, error, reload } = useParts<{ pages: PageRec[] }>(["pages"]);
  if (error) return <div class="page-pad" role="alert"><p class="warn">{error}</p><button type="button" onClick={() => void reload()}>Try again</button></div>;
  const page = data?.pages?.find((p) => p.id === "games");
  if (!page) return <div class="page-pad"><p class="muted" role="status">Loading…</p></div>;
  return <PageEditor key="games" page={page} onPublished={reload} onOpenDevlog={() => go("devlog")} />;
}

export default function GamesWs({ route, go }: WsProps) {
  const active = route.kind === "journey" ? "journey" : route.kind === "gamehub" ? "gamehub" : "catalog";
  const href = (id: string) => (id === "catalog" ? `#${lastList("games", "games")}` : `#${id}`);
  const tab = TABS.find((t) => t.id === active)!;
  return (
    <div class="gm-ws">
      <nav class="gm-tabs" aria-label="Games sections">
        {TABS.map((t) => <a key={t.id} href={href(t.id)} aria-current={t.id === active ? "page" : undefined}>{t.label}</a>)}
        <details class="gm-explain">
          <summary>Which is which?</summary>
          <ul class="small">
            <li><strong>Main Games Journey</strong>: the /games page on josefyang.com, edited with the Pages editor.</li>
            <li><strong>Player Catalog</strong>: the list of playable games on game.josefyang.com, plus its shared text.</li>
            <li><strong>Game Detail</strong>: one game's own page and its record, opened from the Catalog.</li>
          </ul>
        </details>
      </nav>
      <p class="gm-note small muted">{route.kind === "game" ? "Game Detail: one game's page on the player catalog host." : tab.note}</p>
      <div class="gm-body">
        {active === "journey" ? <Journey go={go} /> : <GamesAdmin kind={route.kind} id={route.id} go={go} params={route.query} />}
      </div>
    </div>
  );
}
