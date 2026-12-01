/** Media library: paged search, type filter, uploads, details with grouped uses and guarded replacement. */
import { useEffect, useRef, useState } from "preact/hooks";
import "./media.css";
import type { Route } from "./router";
import { replaceQuery, withQuery } from "./router";
import { Details } from "./media-details";
import { Filters, Grid, Pager, useMediaPage, type MediaQ } from "./media-browser";
import { Uploader } from "./media-upload";

export { Picker } from "./media-picker";
export { MAX_VIDEO_BYTES, Uploader, isVideoFile, uploadFile, videoSize } from "./media-upload";

const fromRoute = (r?: Route): MediaQ & { sel: string } => {
  const t = r?.query.get("type");
  return { q: r?.query.get("q") ?? "", type: t === "image" || t === "video" ? t : "", page: Math.max(1, Number(r?.query.get("page")) || 1), unused: r?.query.get("unused") === "1", sel: r?.query.get("sel") ?? "" };
};

export function Library({ route }: { route?: Route }) {
  const [s, setS] = useState(() => fromRoute(route));
  const mine = useRef("");
  const details = useRef<HTMLDivElement>(null);
  const { data, loading, error, reload } = useMediaPage(s);

  // Selection and filters live in the URL (replace, not push); an outside link to #media?sel=… is picked up here.
  const qs = (o: typeof s) => ({ q: o.q, type: o.type, page: o.page > 1 ? o.page : null, unused: o.unused ? "1" : null, sel: o.sel });
  useEffect(() => { mine.current = withQuery("media", qs(s)); replaceQuery("media", qs(s)); }, [s]);
  useEffect(() => { if (route && route.path === "media" && route.raw !== mine.current) setS(fromRoute(route)); }, [route?.raw]);

  // A page past the end (after a delete or filter) falls back to the last page.
  useEffect(() => { if (data && s.page > data.pages) setS((o) => ({ ...o, page: data.pages })); }, [data?.pages]);

  const set = (p: Partial<MediaQ & { sel: string }>) => setS((o) => ({ ...o, ...p }));
  const select = (id: string) => { setS((o) => ({ ...o, sel: id })); setTimeout(() => details.current?.scrollIntoView({ block: "nearest" }), 0); };
  const changed = () => { window.dispatchEvent(new Event("jy-media-changed")); };

  return (
    <div class="page-pad lib">
      <h1>Media</h1>
      <p class="small muted">Files are private until a published page uses them. Images up to 20 MiB, MP4 videos up to 25 MiB.</p>
      <Uploader onDone={(m) => select(m.id)} />
      <Filters q={s} set={set} />
      <div class={`lib-cols ${s.sel ? "has-sel" : ""}`}>
        <div class="lib-list">
          <Grid data={data} loading={loading} error={error} reload={() => void reload()} onPick={(m) => select(m.id)} selected={s.sel} empty={s.q || s.type || s.unused ? "Nothing matches these filters." : "No media yet. Upload an image or MP4 to start."} />
          {data && <Pager page={data.page} pages={data.pages} total={data.total} set={(page) => set({ page })} />}
        </div>
        {s.sel && <div class="lib-side" ref={details}><Details id={s.sel} onChanged={changed} onClose={() => set({ sel: "" })} /></div>}
      </div>
    </div>
  );
}
