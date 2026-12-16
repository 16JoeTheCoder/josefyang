/** Hash routes for the Studio (`#<path>?<query>`). Record, filter and selection live in the URL so Back and resume work. */
export interface Route { raw: string; path: string; kind: string; id: string; query: URLSearchParams }

export const DEFAULT_ROUTE = "dashboard";

export function parseRoute(hash: string): Route {
  const raw = hash.replace(/^#/, "") || DEFAULT_ROUTE;
  const [path = "", q = ""] = raw.split("?");
  const [kind = "", id = ""] = path.split("/");
  return { raw, path, kind, id: decodeURIComponent(id), query: new URLSearchParams(q) };
}

/** Builds `path?query` from a params object, dropping empty values (stable order = stable history entries). */
export function withQuery(path: string, params: Record<string, string | number | null | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== "") q.set(k, String(v));
  const s = q.toString();
  return s ? `${path}?${s}` : path;
}

/** Replaces the current history entry's query (filters, selection) without a navigation. */
export function replaceQuery(path: string, params: Record<string, string | number | null | undefined>) {
  const next = "#" + withQuery(path, params);
  if (location.hash !== next) history.replaceState(history.state, "", next);
  window.dispatchEvent(new CustomEvent("jy-route-replaced", { detail: next.slice(1) }));
}

/** Workspace each route belongs to (drives the top navigation and which chunk loads). */
export type Workspace = "dashboard" | "pages" | "notebook" | "projects" | "blog" | "games" | "media" | "seo" | "analytics" | "settings";
export function workspaceOf(kind: string): Workspace {
  switch (kind) {
    case "dashboard": case "": return "dashboard";
    case "page": case "pages": case "milestones": return "pages";
    case "notebook": return "notebook";
    case "builds": case "build": case "placement": case "templates": return "projects";
    case "devlog": case "entry": case "blog": return "blog";
    case "games": case "game": case "gamehub": case "journey": return "games";
    case "media": return "media";
    case "seo": return "seo";
    case "analytics": case "health": return "analytics";
    default: return "settings";
  }
}

/** Remembers the last filtered list URL of a workspace so "Back to list" returns to the same filter and selection. */
const LIST_KEY = "jy-admin-list:";
export function rememberList(ws: Workspace, route: string) { try { sessionStorage.setItem(LIST_KEY + ws, route); } catch { /* storage off */ } }
export function lastList(ws: Workspace, fallback: string): string { try { return sessionStorage.getItem(LIST_KEY + ws) || fallback; } catch { return fallback; } }
