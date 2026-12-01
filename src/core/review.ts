/**
 * Release Review helpers (Phase 3): where a release lands, by host. The review itself is computed by each admin
 * router from the same validation its publish uses, so what the dialog shows is what the guard checks.
 */
import type { Problem } from "./fields";
import type { scheduleOut } from "./schedule";
type ScheduleOut = ReturnType<typeof scheduleOut>;

export const PAGE_ROUTES_PUBLIC: Record<string, string> = { home: "/", projects: "/projects", failures: "/failures", devlog: "/devlog", entry: "/devlog", about: "/about", games: "/games" };

export interface Destination { label: string; url: string; host: string }
export interface Review {
  owner: "build" | "devlog" | "game" | "page";
  id: string;
  title: string;
  /** The saved draft revision this review describes; Confirm sends exactly this. */
  revision: number;
  blocking: Problem[];
  live: { isLive: boolean; publishedAt: number | null; url: string | null };
  destinations: Destination[];
  preview: string | null;
  slugChange: { from: string; to: string } | null;
  schedule: ScheduleOut | null;
  tz: string;
  notes: string[];
}

/** Main site origin for absolute links (the admin itself only runs on the main host or localhost). */
export const mainOrigin = (requestOrigin: string) => requestOrigin;

/** Catalog URL of a post on the game host, or the local /hub lane. */
export function catalogPostUrl(gameHost: string | undefined, origin: string, slug: string): string {
  return gameHost ? `https://${gameHost}/devlog/${slug}` : `${origin}/hub/devlog/${slug}`;
}

export const hostOf = (url: string) => { try { return new URL(url).host; } catch { return ""; } };
