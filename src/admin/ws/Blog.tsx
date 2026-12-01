/** Blog / Devlog workspace: one place for browsing, writing, reviewing, scheduling and Trash. */
import type { WsProps } from "../App";
import type { BuildRec } from "../Builds";
import { useParts } from "../data";
import { DevlogEditor, DevlogList, type Entry } from "../Devlog";

export default function Blog({ route, go }: WsProps) {
  const { data, error, reload } = useParts<{ devlog: Entry[]; builds: BuildRec[] }>(["devlog", "builds"]);
  if (error) return <div class="page-pad" role="alert"><p class="warn">{error}</p><button type="button" onClick={() => void reload()}>Try again</button></div>;
  if (!data) return <div class="page-pad"><p class="muted" role="status">Loading posts…</p></div>;
  if (route.kind === "entry") {
    const e = data.devlog?.find((x) => x.id === route.id);
    return e ? <DevlogEditor key={e.id} entry={e} builds={data.builds ?? []} onBack={() => go("devlog")} onChanged={reload} /> : <p class="page-pad">Entry not found</p>;
  }
  return <DevlogList entries={data.devlog ?? []} builds={data.builds ?? []} onOpen={(i) => go(`entry/${i}`)} onChanged={reload} />;
}
