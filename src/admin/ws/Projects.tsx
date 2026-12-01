/** Projects workspace: list, editor, Home placement and templates. */
import type { WsProps } from "../App";
import { BuildEditor, BuildsList, HomePlacement, type BuildRec, type TemplateRow } from "../Builds";
import { useGet, useParts } from "../data";
import { Templates } from "../Misc";

function Editor({ id, go, focus }: { id: string; go: (to: string) => void; focus: string | null }) {
  const { data, error, reload } = useGet<BuildRec>(`builds/${encodeURIComponent(id)}`);
  if (error) return <div class="page-pad" role="alert"><p class="warn">{error}</p><button type="button" onClick={() => void reload()}>Try again</button> <button type="button" onClick={() => go("builds")}>All projects</button></div>;
  if (!data) return <div class="page-pad"><p class="muted" role="status">Loading project…</p></div>;
  return <BuildEditor key={data.id} build={data} onBack={() => go("builds")} onChanged={async () => {}} focusSection={focus} />;
}

export default function Projects({ route, go }: WsProps) {
  if (route.kind === "build") return <Editor id={route.id} go={go} focus={route.query.get("s")} />;
  return <Lists route={route} go={go} />;
}

function Lists({ route, go }: Pick<WsProps, "route" | "go">) {
  const { data, error, reload } = useParts<{ builds: BuildRec[]; templates: TemplateRow[] }>(["builds", "templates"]);
  if (error) return <div class="page-pad" role="alert"><p class="warn">{error}</p><button type="button" onClick={() => void reload()}>Try again</button></div>;
  if (!data) return <div class="page-pad"><p class="muted" role="status">Loading projects…</p></div>;
  if (route.kind === "placement") return <HomePlacement builds={data.builds ?? []} onOpen={(i) => go(`build/${i}`)} onChanged={reload} />;
  if (route.kind === "templates") return <Templates rows={data.templates ?? []} onChanged={() => void reload()} />;
  return <BuildsList builds={data.builds ?? []} templates={data.templates ?? []} onOpen={(i) => go(`build/${i}`)} onChanged={reload} />;
}
