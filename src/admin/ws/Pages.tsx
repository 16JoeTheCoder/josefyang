/** Pages workspace: the fixed site pages (layout editors) and the About timeline. */
import type { WsProps } from "../App";
import { useGet, useParts } from "../data";
import { Milestones, type MilestoneRow } from "../Misc";
import { PageEditor, type PageRec } from "../PageEditor";

export default function Pages({ route, go }: WsProps) {
  const { data, error, reload } = useParts<{ pages: PageRec[]; milestones: MilestoneRow[] }>(route.kind === "milestones" ? ["milestones"] : ["pages"]);
  const firstPost = useGet<{ id: string }[]>(route.kind === "page" && route.id === "entry" ? "devlog?view=summary&limit=1" : null);
  if (error) return <div class="page-pad" role="alert"><p class="warn">{error}</p><button type="button" onClick={() => void reload()}>Try again</button></div>;
  if (!data) return <div class="page-pad"><p class="muted" role="status">Loading…</p></div>;
  if (route.kind === "milestones") return <Milestones rows={data.milestones ?? []} onChanged={() => void reload()} />;
  const id = route.id || "home";
  const page = data.pages?.find((p) => p.id === id);
  if (!page) return <p class="page-pad">Unknown page</p>;
  return <PageEditor key={page.id} page={page} onPublished={reload} focusSection={route.query.get("s")} entryPreviewId={firstPost.data?.[0]?.id} onOpenDevlog={() => go("devlog")} />;
}
