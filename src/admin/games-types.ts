/** Shared shapes for the Games workspace. */
import type { GameFields, GameStatus } from "../core/game-fields";
import type { ScheduleOut } from "./publishing";

export interface GameRec {
  id: string; slug: string; game: GameFields; sort: number; draftSort?: number; updatedAt: number; publishedAt: number | null; dirty: boolean;
  liveSlug?: string | null; liveGen?: number; schedule?: ScheduleOut | null;
}
export interface GameDetail extends GameRec { previewUrl?: string; liveUrl?: string | null }
export interface OrderState { rev: number; publishedRev: number; draft: string[]; live: string[] }
export interface Ranking { lead: string | null; legacyOrder: string[]; ranked: { id: string; name: string; priority: number; featured: boolean; order: number }[] }

export const STAGE: Record<GameStatus, string> = { development: "In development", playable: "Playable", released: "Released" };

export type Visibility = "live" | "changes" | "draft";
export const visibilityOf = (g: GameRec): Visibility => (!g.publishedAt ? "draft" : g.dirty ? "changes" : "live");
export const VISIBILITY: Record<Visibility, string> = { live: "Live", changes: "Live, unpublished changes", draft: "Draft, not on the hub" };
