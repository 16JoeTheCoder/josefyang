/**
 * Studio shell (Phase 3): top navigation, hash routing, toasts and the media picker host. It loads no content:
 * every workspace is a dynamic import that fetches only what it shows (Dashboard: one bounded summary). Tiptap,
 * archive code, the media catalog and editors stay off the cold Dashboard.
 */
import type { FunctionComponent } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { api } from "./api";
import type { CheckItem } from "./Checklist";
import { parseRoute, workspaceOf, type Route, type Workspace } from "./router";
import { Ctx, useAdmin, type MediaItem } from "./state";
import "./admin.css";
import "./shell.css";

export interface WsProps {
  route: Route;
  go: (to: string) => void;
  toast: (m: string) => void;
  checks: CheckItem[] | null | "error";
  refreshChecks: () => void;
}
type Loader = () => Promise<{ default: FunctionComponent<WsProps> }>;

const LOADERS: Record<Workspace, Loader> = {
  dashboard: () => import("./ws/DashboardWs"),
  pages: () => import("./ws/Pages"),
  projects: () => import("./ws/Projects"),
  blog: () => import("./ws/Blog"),
  games: () => import("./ws/GamesWs"),
  media: () => import("./ws/Media"),
  seo: () => import("./ws/Seo"),
  analytics: () => import("./ws/Analytics"),
  settings: () => import("./ws/SettingsWs"),
};

const PRIMARY: { ws: Workspace; to: string; label: string }[] = [
  { ws: "dashboard", to: "dashboard", label: "Dashboard" },
  { ws: "pages", to: "page/home", label: "Pages" },
  { ws: "projects", to: "builds", label: "Projects" },
  { ws: "blog", to: "devlog", label: "Blog / Devlog" },
  { ws: "games", to: "games", label: "Games" },
  { ws: "media", to: "media", label: "Media" },
  { ws: "seo", to: "seo", label: "SEO" },
  { ws: "analytics", to: "analytics", label: "Analytics" },
];

const MORE: { title: string; items: [string, string][] }[] = [
  { title: "Pages", items: [["page/home", "Home"], ["page/projects", "Projects page"], ["page/failures", "Failures"], ["page/devlog", "Devlog archive"], ["page/entry", "Devlog entry layout"], ["page/about", "About"], ["page/games", "Games journey"], ["milestones", "About timeline"]] },
  { title: "Projects", items: [["builds", "All projects"], ["placement", "Home placement"], ["templates", "Templates"]] },
  { title: "Games", items: [["games", "Catalog"], ["journey", "Main Games journey"], ["gamehub", "Player catalog copy"]] },
  { title: "Site", items: [["settings", "Settings"], ["checklist", "Publish checklist"], ["health", "Health"]] },
];

const hashRoute = () => location.hash.slice(1) || "dashboard";

/** Loads a workspace chunk on demand; keeps the last one on screen while the next loads. */
function useWorkspace(ws: Workspace) {
  const [mod, setMod] = useState<{ ws: Workspace; C: FunctionComponent<WsProps> } | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setError("");
    LOADERS[ws]().then((m) => { if (live) setMod({ ws, C: m.default }); }, () => { if (live) setError("This workspace could not load. Check the connection and try again."); });
    return () => { live = false; };
  }, [ws, attempt]);
  return { mod: mod?.ws === ws ? mod : null, stale: mod, error, retry: () => setAttempt((n) => n + 1) };
}

/** The picker host: loads the Library chunk and the media list only when a picker opens. */
function PickerHost({ kind, onClose }: { kind: "image" | "video"; onClose: (m: MediaItem | null) => void }) {
  const [Picker, setPicker] = useState<FunctionComponent<{ onClose: (m: MediaItem | null) => void; kind?: "image" | "video" }> | null>(null);
  const [media, setMedia] = useState<MediaItem[] | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(() => {
    setErr("");
    void import("./Library").then((m) => setPicker(() => m.Picker), () => setErr("The picker could not load."));
    void api<MediaItem[]>("GET", "media").then(setMedia, () => setErr("Could not load the media library."));
  }, []);
  useEffect(load, [load]);
  const outer = useAdmin();
  if (err) return <div class="picker-loading" role="alert"><p>{err}</p><button type="button" onClick={load}>Try again</button> <button type="button" onClick={() => onClose(null)}>Close</button></div>;
  if (!Picker || !media) return <div class="picker-loading" role="status">Loading media…</div>;
  return <Ctx.Provider value={{ ...outer, media, refreshMedia: async () => { setMedia(await api<MediaItem[]>("GET", "media")); } }}><Picker kind={kind} onClose={onClose} /></Ctx.Provider>;
}
function makeCtx(toast: (m: string) => void, pickMedia: (o?: { kind?: "image" | "video" }) => Promise<MediaItem | null>) {
  return {
    media: [] as MediaItem[],
    refreshMedia: async () => { window.dispatchEvent(new Event("jy-media-changed")); },
    pickMedia, toast,
  };
}

export default function App() {
  const [route, setRoute] = useState(hashRoute);
  const activeRoute = useRef(route);
  const [picker, setPicker] = useState<null | { done: (m: MediaItem | null) => void; kind: "image" | "video" }>(null);
  const [toasts, setToasts] = useState<{ id: number; text: string }[]>([]);
  const [navOpen, setNavOpen] = useState(false);
  const navigationPending = useRef(false);
  const navButton = useRef<HTMLButtonElement>(null);
  const [checks, setChecks] = useState<CheckItem[] | null | "error">(null);
  const refreshChecks = useCallback(async () => {
    setChecks(null);
    try { setChecks((await api<{ items: CheckItem[] }>("GET", "checklist")).items); } catch { setChecks("error"); }
  }, []);
  useEffect(() => { void refreshChecks(); }, [refreshChecks]);

  const toast = useCallback((text: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-2), { id, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5000);
  }, []);
  const pickMedia = useCallback((opts?: { kind?: "image" | "video" }) => new Promise<MediaItem | null>((resolve) => setPicker({ kind: opts?.kind ?? "image", done: (m) => { setPicker(null); resolve(m); } })), []);
  const ctx = useRef(makeCtx(toast, pickMedia)).current;

  const go = useCallback(async (next: string, fromHistory = false) => {
    if (navigationPending.current) return;
    if (next === activeRoute.current) { setNavOpen(false); return; }
    navigationPending.current = true;
    try {
      // Editors flush pending saves before the route changes; a failed save keeps you where you are.
      const waits: Promise<void>[] = [];
      window.dispatchEvent(new CustomEvent("jy-before-admin-route", { detail: { waitUntil: (task: Promise<void>) => waits.push(task) } }));
      await Promise.all(waits);
      if (!fromHistory) history.pushState(null, "", "#" + next);
      activeRoute.current = next;
      setRoute(next);
      setNavOpen(false);
    } catch {
      if (fromHistory) history.replaceState(null, "", "#" + activeRoute.current);
      toast("Could not save the current changes. Resolve the save error before leaving.");
    } finally {
      navigationPending.current = false;
    }
  }, [toast]);
  const goNow = useCallback((to: string) => void go(to), [go]);
  useEffect(() => {
    const onHashChange = () => { const next = hashRoute(); if (next !== activeRoute.current) void go(next, true); };
    // A workspace that rewrites its own filters in the URL (replaceState) tells the shell, so links to the bare list still navigate.
    const onReplaced = (e: Event) => { activeRoute.current = (e as CustomEvent<string>).detail; };
    window.addEventListener("hashchange", onHashChange);
    window.addEventListener("jy-route-replaced", onReplaced);
    return () => { window.removeEventListener("hashchange", onHashChange); window.removeEventListener("jy-route-replaced", onReplaced); };
  }, [go]);
  useEffect(() => {
    if (!navOpen) return;
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { setNavOpen(false); navButton.current?.focus(); } };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [navOpen]);

  const r = parseRoute(route);
  const ws = workspaceOf(r.kind);
  const { mod, stale, error, retry } = useWorkspace(ws);
  const Screen = (mod ?? stale)?.C;
  const checkCount = Array.isArray(checks) ? checks.length : 0;

  return (
    <Ctx.Provider value={ctx}>
      <div class="admin admin-shell">
        <a class="skip-main" href="#admin-main" onClick={(e) => { e.preventDefault(); document.getElementById("admin-main")?.focus(); }}>Skip to workspace</a>
        <header class="admin-top">
          <a href="/" class="brand"><span class="mark" aria-hidden="true" />Josef Yang<span class="admin-word">Studio</span></a>
          <button ref={navButton} type="button" class="admin-menu" aria-expanded={navOpen} aria-controls="admin-navigation" onClick={() => setNavOpen(!navOpen)}>Menu</button>
          <nav class="admin-shortcuts" aria-label="Workspaces">
            {PRIMARY.map((p) => <a key={p.ws} href={"#" + p.to} aria-current={ws === p.ws ? "page" : undefined} onClick={(event) => { event.preventDefault(); void go(p.to); }}>{p.label}</a>)}
          </nav>
          <a class="admin-check" href="#checklist" aria-current={r.kind === "checklist" ? "page" : undefined} onClick={(event) => { event.preventDefault(); void go("checklist"); }}>
            Checklist{checkCount > 0 && <span class="nav-badge" aria-label={checkCount + " to look at"}>{checkCount}</span>}
          </a>
        </header>
        {navOpen && <>
          <button type="button" class="admin-menu-scrim" aria-label="Close menu" onClick={() => { setNavOpen(false); navButton.current?.focus(); }} />
          <aside class="admin-navigation" id="admin-navigation">
            <nav aria-label="Studio">
              <section class="nav-group" aria-label="Workspaces"><h3>Workspaces</h3>
                <ul>{PRIMARY.map((p) => <li key={p.ws}><a href={"#" + p.to} aria-current={ws === p.ws ? "page" : undefined} onClick={(event) => { event.preventDefault(); void go(p.to); }}>{p.label}</a></li>)}</ul>
              </section>
              {MORE.map((group) => <section class="nav-group" aria-label={group.title} key={group.title}>
                <h3>{group.title}</h3>
                <ul>{group.items.map(([to, label]) => <li key={to}><a href={"#" + to} aria-current={r.path === to ? "page" : undefined} onClick={(event) => { event.preventDefault(); void go(to); }}>{label}</a></li>)}</ul>
              </section>)}
            </nav>
          </aside>
        </>}
        <main class="main" id="admin-main" tabIndex={-1} aria-busy={!mod && !error}>
          {error ? <div class="page-pad" role="alert"><p class="warn">{error}</p><button type="button" onClick={retry}>Try again</button></div>
            : Screen ? <Screen route={r} go={goNow} toast={toast} checks={checks} refreshChecks={() => void refreshChecks()} />
            : <div class="page-pad"><p class="muted" role="status">Loading…</p></div>}
        </main>
        {picker && <PickerHost kind={picker.kind} onClose={picker.done} />}
        <div class="toasts" aria-live="polite">{toasts.map((t) => <p key={t.id} class={`toast ${/could not|failed|fix |too long|offline|error|changed/i.test(t.text) ? "toast-warn" : ""}`}>{t.text}</p>)}</div>
      </div>
    </Ctx.Provider>
  );
}
