/** Media workspace: the library (search, uses, replacement). */
import { useEffect } from "preact/hooks";
import type { WsProps } from "../App";
import { api } from "../api";
import { useGet } from "../data";
import { Library } from "../Library";
import { Ctx, useAdmin, type MediaItem } from "../state";

export default function Media(_: WsProps) {
  const outer = useAdmin();
  const { data, error, reload, setData } = useGet<MediaItem[]>("media");
  useEffect(() => { const on = () => void reload(); window.addEventListener("jy-media-changed", on); return () => window.removeEventListener("jy-media-changed", on); }, [reload]);
  if (error) return <div class="page-pad" role="alert"><p class="warn">{error}</p><button type="button" onClick={() => void reload()}>Try again</button></div>;
  if (!data) return <div class="page-pad"><p class="muted" role="status">Loading media…</p></div>;
  return <Ctx.Provider value={{ ...outer, media: data, refreshMedia: async () => setData(await api<MediaItem[]>("GET", "media")) }}><Library /></Ctx.Provider>;
}
