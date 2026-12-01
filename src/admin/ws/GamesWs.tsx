/** Games workspace: catalog, per-game editor, player catalog copy and the main Games journey layout. */
import type { WsProps } from "../App";
import { useParts } from "../data";
import { GamesAdmin } from "../Games";
import { PageEditor, type PageRec } from "../PageEditor";

function Journey({ go }: { go: (to: string) => void }) {
  const { data, error, reload } = useParts<{ pages: PageRec[] }>(["pages"]);
  if (error) return <div class="page-pad" role="alert"><p class="warn">{error}</p><button type="button" onClick={() => void reload()}>Try again</button></div>;
  const page = data?.pages?.find((p) => p.id === "games");
  if (!page) return <div class="page-pad"><p class="muted" role="status">Loading…</p></div>;
  return <PageEditor key="games" page={page} onPublished={reload} onOpenDevlog={() => go("devlog")} />;
}

export default function GamesWs({ route, go }: WsProps) {
  if (route.kind === "journey") return <Journey go={go} />;
  return <GamesAdmin kind={route.kind} id={route.id} go={go} />;
}
