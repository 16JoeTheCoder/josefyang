/** Light-weight post types and helpers shared by the Blog list and editor (no Tiptap here, so the list chunk stays small). */
import type { JSONContent } from "@tiptap/core";
import type { ImageValue } from "../core/fields";
import type { ScheduleOut } from "./publishing";

export type PostType = "note" | "article";
export type Site = "main" | "games";
export interface Entry {
  id: string; slug: string; title: string; excerpt: string; body: string; buildId: string | null; hero: ImageValue | null; images: ImageValue[];
  readMinutes: number | null; date: string; status: "draft" | "published"; updatedAt: number;
  blocks: JSONContent | null; type: PostType; tags: string[]; tagIds: string[]; sites: Site[]; gameSlug: string | null; publishAt: string | null; seoDescription: string; categories?: string[]; seoTitle?: string; hasDraft?: boolean; livePublishAt?: string | null; publishedAt?: number | null; liveSlug?: string | null;
  schedule?: ScheduleOut | null;
}
/** A row of `GET devlog?view=summary` (no body, blocks or gallery). */
export type EntrySummary = Omit<Entry, "body" | "blocks" | "images">;

export type PostState = "draft" | "scheduled" | "published";
export const STATE_LABEL: Record<PostState, string> = { draft: "Draft", scheduled: "Scheduled", published: "Published" };

export function postState(e: Pick<Entry, "status" | "publishAt" | "livePublishAt"> & { schedule?: ScheduleOut | null }): PostState {
  if (e.schedule?.state === "pending") return "scheduled";
  if (e.status !== "published") return "draft";
  const scheduledAt = e.livePublishAt === undefined ? e.publishAt : e.livePublishAt;
  return scheduledAt && Date.parse(scheduledAt) > Date.now() ? "scheduled" : "published";
}
export const cleanSlug = (slug: string) => slug.replace(/-+/g, "-").replace(/^-|-$/g, "");

/** `/preview/devlog/<slug>` (falls back to the id for a post with no address yet). */
export const previewPath = (e: Pick<Entry, "id" | "slug">) => `/preview/devlog/${e.slug || e.id}`;
