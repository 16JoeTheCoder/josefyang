/** Picker: a self-loading, paginated dialog. It never reads the context's media list. */
import { useState } from "preact/hooks";
import { Filters, Grid, Pager, useMediaPage, type MediaQ } from "./media-browser";
import { Modal } from "./media-modal";
import { Uploader } from "./media-upload";
import type { MediaItem } from "./state";

export function PickerBody({ kind, onPick, onClose }: { kind: "image" | "video"; onPick: (m: MediaItem) => void; onClose: () => void }) {
  const [q, setQ] = useState<MediaQ>({ q: "", type: kind, page: 1, unused: false });
  const { data, loading, error, reload } = useMediaPage(q, 12);
  const set = (p: Partial<MediaQ>) => setQ((o) => ({ ...o, ...p, type: kind }));
  const label = kind === "video" ? "Choose a video" : "Choose an image";
  return (
    <>
      <div class="modal-head"><h2>{label}</h2><button type="button" onClick={onClose}>Close</button></div>
      <Uploader kind={kind} onDone={onPick} />
      <Filters q={q} set={set} lockType noUnused />
      <Grid data={data} loading={loading} error={error} reload={() => void reload()} onPick={onPick} empty="Nothing matches. Clear the search or upload a file." />
      {data && data.pages > 1 && <Pager page={data.page} pages={data.pages} total={data.total} set={(page) => set({ page })} />}
    </>
  );
}

export function Picker({ onClose, kind = "image" }: { onClose: (m: MediaItem | null) => void; kind?: "image" | "video" }) {
  return (
    <Modal label={kind === "video" ? "Choose a video" : "Choose an image"} onClose={() => onClose(null)}>
      <PickerBody kind={kind} onPick={(m) => onClose(m)} onClose={() => onClose(null)} />
    </Modal>
  );
}
