/**
 * Blog / Devlog workspace. `#devlog` is the filtered list (summary rows, no Tiptap); `#entry/<id>` loads the one
 * full post with `GET devlog/:id` and lazy-loads the editor chunk, so Tiptap never ships with the list.
 */
import type { FunctionComponent } from "preact";
import { useCallback, useEffect, useState } from "preact/hooks";
import type { WsProps } from "../App";
import { api } from "../api";
import BlogList from "../blog-list";
import type { Entry } from "../blog-model";
import { useGet } from "../data";
import { lastList } from "../router";

interface EditorProps { entry: Entry; builds: { id: string; meta: { title: { value: string } } }[]; onBack: () => void; onReload: () => Promise<Entry> }

function EntryRoute({ id, go }: { id: string; go: (to: string) => void }) {
  const entry = useGet<Entry>(`devlog/${encodeURIComponent(id)}`);
  const builds = useGet<EditorProps["builds"]>("builds?view=summary");
  const [Editor, setEditor] = useState<FunctionComponent<EditorProps> | null>(null);
  const [chunkError, setChunkError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setChunkError("");
    import("../Devlog").then((m) => setEditor(() => m.default), () => setChunkError("The editor could not load. Check the connection and try again."));
  }, [attempt]);
  const back = () => go(lastList("blog", "devlog"));
  const onReload = useCallback(() => api<Entry>("GET", `devlog/${encodeURIComponent(id)}`), [id]);

  const error = entry.error || builds.error || chunkError;
  if (error) return (
    <div class="page-pad" role="alert"><p class="warn">{error}</p>
      <button type="button" onClick={() => { void entry.reload(); void builds.reload(); setAttempt((n) => n + 1); }}>Try again</button> <button type="button" onClick={back}>All posts</button></div>
  );
  if (!entry.data || !builds.data || !Editor) return <div class="page-pad"><p class="muted" role="status">Loading post…</p></div>;
  return <Editor key={entry.data.id} entry={entry.data} builds={builds.data} onBack={back} onReload={onReload} />;
}

export default function Blog({ route, go, toast }: WsProps) {
  if (route.kind === "entry" && route.id) return <EntryRoute id={route.id} go={go} />;
  // While another workspace chunk is loading the shell keeps this one mounted with the new route: render nothing, so the list never rewrites that route.
  if (route.kind !== "devlog" && route.kind !== "blog") return null;
  return <BlogList key={route.path} route={route} go={go} toast={toast} />;
}
