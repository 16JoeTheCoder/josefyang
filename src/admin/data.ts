/** Small per-workspace data loader over `GET bootstrap?parts=…` (the shell itself loads no content). */
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { api, isApiError } from "./api";

export type Part = "pages" | "builds" | "settings" | "devlog" | "taxonomy" | "milestones" | "templates" | "modules" | "trash";

export function useParts<T extends Partial<Record<Part, unknown>>>(parts: Part[]) {
  const key = parts.join(",");
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const seq = useRef(0);
  const load = useCallback(async () => {
    const n = ++seq.current;
    try {
      const r = await api<T>("GET", `bootstrap?parts=${key}`);
      if (n === seq.current) { setData(r); setError(""); }
    } catch (e) { if (n === seq.current) setError(isApiError(e) ? e.error : "Could not load this workspace."); }
  }, [key]);
  useEffect(() => { void load(); }, [load]);
  return { data, error, reload: load, setData };
}

/** Generic GET with loading / error / retry (aborts stale responses by sequence). */
export function useGet<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(!!path);
  const seq = useRef(0);
  const load = useCallback(async () => {
    if (!path) return;
    const n = ++seq.current;
    setLoading(true);
    try {
      const r = await api<T>("GET", path);
      if (n === seq.current) { setData(r); setError(""); }
    } catch (e) { if (n === seq.current) setError(isApiError(e) ? e.error : "Could not load."); }
    finally { if (n === seq.current) setLoading(false); }
  }, [path]);
  useEffect(() => { void load(); }, [load]);
  return { data, error, loading, reload: load, setData };
}
