/** Notebook (admin Projects): rev checks, snapshots, restore, trash, readiness, and the purge-filler script. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TestD1, asD1 } from "./helpers/d1";
import { createNote, listNotes, noteHistory, patchNote, readNote, restoreRevision, trashNote } from "../src/core/notebook";
import { readiness, slugify } from "../src/admin/notebook/export";

const fresh = () => new TestD1().migrate();

describe("notebook", () => {
  it("saves with a rev and refuses a stale rev", async () => {
    const t = fresh(), db = asD1(t);
    const n = await createNote(db, "Turbine", "");
    const a = await patchNote(db, n.id, { rev: n.rev, body: "one", reason: "autosave" });
    expect(a && "note" in a && a.note.rev).toBe(n.rev + 1);
    const b = await patchNote(db, n.id, { rev: n.rev, body: "stale", reason: "autosave" });
    expect(b && "conflict" in b && b.conflict.body).toBe("one");
  });

  it("snapshots before a big delete and restores it", async () => {
    const t = fresh(), db = asD1(t);
    const n = await createNote(db, "T", "keep this text");
    await patchNote(db, n.id, { rev: n.rev, body: "", reason: "big-delete" });
    const h = await noteHistory(db, n.id);
    expect(h[0]?.reason).toBe("big-delete");
    const back = await restoreRevision(db, n.id, h[0]!.id);
    expect(back?.body).toBe("keep this text");
    expect((await noteHistory(db, n.id))[0]?.reason).toBe("before-restore");
  });

  it("trash is soft and reversible", async () => {
    const t = fresh(), db = asD1(t);
    const n = await createNote(db, "T", "");
    await trashNote(db, n.id, true);
    expect((await listNotes(db)).length).toBe(0);
    expect((await listNotes(db, true)).length).toBe(1);
    await trashNote(db, n.id, false);
    expect((await readNote(db, n.id))?.trashedAt).toBeNull();
  });

  it("readiness needs words, a heading, a page idea and images with alt text", () => {
    const base = { id: "x", slug: "", title: "Turbine", status: "writing" as const, rev: 1, createdAt: 0, updatedAt: 0, trashedAt: null, images: [] };
    expect(readiness({ ...base, body: "" }).score).toBeLessThan(0.5);
    const body = `## The problem\n${"word ".repeat(160)}\n## Page idea\nblades spin as you scroll`;
    const img = { id: "i", key: "k", original: "a.jpg", widths: [], w: 1, h: 1, alt: "turbine on desk", caption: "" };
    expect(readiness({ ...base, body, images: [img] }).score).toBe(1);
    expect(slugify("Désk Wind  Turbine!")).toBe("desk-wind-turbine");
  });

  it("purge-filler removes only bracketed and seeded placeholders", async () => {
    const t = fresh();
    t.raw.exec(readFileSync("seed/content.sql", "utf8"));
    t.raw.exec(readFileSync("seed/dev-placeholders.sql", "utf8"));
    const before = t.one<{ n: number }>("SELECT count(*) n FROM builds")!.n;
    t.raw.exec(readFileSync("scripts/purge-filler.sql", "utf8"));
    expect(t.one<{ n: number }>("SELECT count(*) n FROM builds WHERE title LIKE '[%'")!.n).toBe(0);
    expect(t.one<{ n: number }>("SELECT count(*) n FROM devlog WHERE title LIKE '[%'")!.n).toBe(0);
    expect(t.one<{ n: number }>("SELECT count(*) n FROM builds")!.n).toBe(before - 8);
  });
});
