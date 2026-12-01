/** Projects workspace: list, editor, Home placement and templates. */
import type { WsProps } from "../App";
import { BuildEditor, HomePlacement, type BuildRec, type TemplateRow } from "../Builds";
import { useGet, useParts } from "../data";
import { Templates } from "../Misc";
import { BuildsList, type BuildSummary } from "../projects-list";
import { lastList } from "../router";

function Editor({ id, go, focus, field }: { id: string; go: (to: string) => void; focus: string | null; field: string | null }) {
  const { data, error, reload } = useGet<BuildRec>(`builds/${encodeURIComponent(id)}`);
  const toList = () => go(lastList("projects", "builds"));
  if (error) return <div class="page-pad" role="alert"><p class="warn">{error}</p><button type="button" onClick={() => void reload()}>Try again</button> <button type="button" onClick={toList}>All projects</button></div>;
  if (!data) return <div class="page-pad"><p class="muted" role="status">Loading project…</p></div>;
  return <BuildEditor key={data.id} build={data} onBack={toList} onChanged={async () => {}} focusSection={focus} focusField={field} />;
}

export default function Projects({ route, go }: WsProps) {
  if (route.kind === "build") return <Editor id={route.id} go={go} focus={route.query.get("s")} field={route.query.get("f")} />;
  if (route.kind === "placement") return <Placement go={go} />;
  if (route.kind === "templates") return <TemplatesView />;
  return <List key={route.path} route={route} go={go} />;
}

function Placement({ go }: Pick<WsProps, "go">) {
  const { data, error, reload } = useParts<{ builds: BuildRec[] }>(["builds"]);
  if (error) return <div class="page-pad" role="alert"><p class="warn">{error}</p><button type="button" onClick={() => void reload()}>Try again</button></div>;
  if (!data) return <div class="page-pad"><p class="muted" role="status">Loading projects…</p></div>;
  return <HomePlacement builds={data.builds ?? []} onOpen={(i) => go(`build/${i}`)} onChanged={reload} />;
}

function TemplatesView() {
  const { data, error, reload } = useParts<{ templates: TemplateRow[] }>(["templates"]);
  if (error) return <div class="page-pad" role="alert"><p class="warn">{error}</p><button type="button" onClick={() => void reload()}>Try again</button></div>;
  if (!data) return <div class="page-pad"><p class="muted" role="status">Loading templates…</p></div>;
  return <Templates rows={data.templates ?? []} onChanged={() => void reload()} />;
}

function List({ route, go }: Pick<WsProps, "route" | "go">) {
  const list = useGet<BuildSummary[]>("builds?view=summary");
  const tpl = useParts<{ templates: TemplateRow[] }>(["templates"]);
  const error = list.error || tpl.error;
  if (error) return <div class="page-pad" role="alert"><p class="warn">{error}</p><button type="button" onClick={() => { void list.reload(); void tpl.reload(); }}>Try again</button></div>;
  if (!list.data || !tpl.data) return <div class="page-pad"><p class="muted" role="status">Loading projects…</p></div>;
  return <BuildsList builds={list.data} templates={tpl.data.templates ?? []} query={route.query} onOpen={(i) => go(`build/${i}`)} onChanged={list.reload} />;
}
