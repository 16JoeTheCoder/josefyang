import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { ARCHIVE_LIMITS, checkArchiveEntries, dangerousKind, mediaProblem, sniffMedia, validateArchive } from "../src/core/archive";
import { buildModules, checkSection, docFromSection, packFromSection, resolveRefs, sectionFiles, SECTION_FORMAT } from "../src/core/pack";
import { modules } from "../src/core/registry";

const MiB = 1024 * 1024;
const root = resolve(import.meta.dirname, "..");
const text = (v: string) => ({ value: v });

const head = {
  webp: [..."RIFF"].map((c) => c.charCodeAt(0)).concat([0, 0, 0, 0], [..."WEBP"].map((c) => c.charCodeAt(0))),
  png: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  jpg: [0xff, 0xd8, 0xff, 0xe0],
  mp4: [0, 0, 0, 0x18, ...[..."ftypisom"].map((c) => c.charCodeAt(0))],
  avif: [0, 0, 0, 0x18, ...[..."ftypavif"].map((c) => c.charCodeAt(0))],
};
const media = (kind: keyof typeof head, size = 64) => { const b = new Uint8Array(size); b.set(head[kind]); return b; };

const showcase = { heading: text("Watch it run"), poster: { file: "media/p.webp", alt: "A" }, video: { file: "media/v.mp4", alt: "B" } };
const sectionJson = (content: unknown = showcase, moduleId = "showcase-media") => strToU8(JSON.stringify({ format: SECTION_FORMAT, moduleId, content }));
const sectionZip = (extra: Record<string, Uint8Array> = {}, json = sectionJson()) => zipSync({ "section.json": json, "media/p.webp": media("webp"), "media/v.mp4": media("mp4"), ...extra });
const projectJson = strToU8(JSON.stringify({ format: "josefyang-project/1", slug: "demo", meta: {}, sections: [{ moduleId: "showcase-media", content: showcase }] }));
const projectZip = (extra: Record<string, Uint8Array> = {}) => zipSync({ "project.json": projectJson, "media/p.webp": media("webp"), "media/v.mp4": media("mp4"), ...extra });

/** Patch the declared uncompressed size of every entry in a zip (local headers and central directory). */
function lie(zip: Uint8Array, size: number): Uint8Array {
  const z = zip.slice();
  const dv = new DataView(z.buffer);
  for (let i = 0; i + 4 < z.length; i++) {
    const sig = dv.getUint32(i, true);
    if (sig === 0x04034b50) dv.setUint32(i + 22, size, true);
    else if (sig === 0x02014b50) dv.setUint32(i + 24, size, true);
  }
  return z;
}

describe("magic bytes", () => {
  it("identifies the five types and refuses everything else", () => {
    expect(sniffMedia(media("jpg"))).toBe("jpg");
    expect(sniffMedia(media("png"))).toBe("png");
    expect(sniffMedia(media("webp"))).toBe("webp");
    expect(sniffMedia(media("avif"))).toBe("avif");
    expect(sniffMedia(media("mp4"))).toBe("mp4");
    expect(sniffMedia(strToU8("GIF89a"))).toBeNull();
  });
  it("names executables, HTML, SVG, scripts and zips", () => {
    expect(dangerousKind(strToU8("MZ\x90\x00"))).toMatch(/executable/);
    expect(dangerousKind(new Uint8Array([0x7f, 0x45, 0x4c, 0x46]))).toMatch(/executable/);
    expect(dangerousKind(strToU8("<!DOCTYPE html><script>"))).toMatch(/HTML/);
    expect(dangerousKind(strToU8("<svg xmlns='x'/>"))).toMatch(/SVG/);
    expect(dangerousKind(strToU8("#!/bin/sh"))).toMatch(/script/);
    expect(dangerousKind(strToU8("import x from 'y'"))).toMatch(/JavaScript/);
    expect(mediaProblem("media/a.png", media("webp"))).toMatch(/really a WEBP/);
    expect(mediaProblem("media/a.jpeg", media("jpg"))).toBeNull();
  });
});

describe("limits (declared)", () => {
  const e = (name: string, size = 1) => ({ name, size });
  it("counts files, totals and per-kind sizes", () => {
    expect(checkArchiveEntries([e("section.json"), ...Array.from({ length: 60 }, (_, i) => e(`media/a${i}.webp`))], "section.json").join()).toMatch(/Too many files/);
    expect(checkArchiveEntries([e("section.json"), e("media/a.webp", 20 * MiB + 1)], "section.json").join()).toMatch(/limit/);
    expect(checkArchiveEntries([e("section.json"), e("media/a.mp4", 25 * MiB + 1)], "section.json").join()).toMatch(/limit/);
    expect(checkArchiveEntries([e("section.json"), e("media/a.webp", 20 * MiB), e("media/b.webp", 20 * MiB), e("media/c.webp", 20 * MiB), e("media/d.webp", 20 * MiB + 1 - 1)], "section.json").join()).toMatch(/unpacked/);
  });
  it("applies the path rules and the right manifest", () => {
    expect(checkArchiveEntries([e("section.json"), e("../x.webp")], "section.json").join()).toMatch(/leave the pack folder/);
    expect(checkArchiveEntries([e("project.json"), e("media/a.svg")], "project.json").join()).toMatch(/not an allowed type/);
    expect(checkArchiveEntries([e("section.json"), e("project.json")], "section.json").join()).toMatch(/does not belong/);
  });
});

describe("validateArchive", () => {
  it("accepts a good section and a good project", async () => {
    const s = await validateArchive(sectionZip());
    expect(s.problems).toEqual([]);
    expect(s).toMatchObject({ ok: true, kind: "section" });
    expect(s.section!.summary).toMatchObject({ moduleId: "showcase-media", images: 1, videos: 1 });
    const p = await validateArchive(projectZip());
    expect(p.problems).toEqual([]);
    expect(p).toMatchObject({ ok: true, kind: "project" });
  });
  it("passes a near-limit archive (3 x 20 MiB images + 25 MiB video = under 80 MB would not; stay under 80 MB)", async () => {
    const big = (k: keyof typeof head, n: number) => media(k, n);
    const r = await validateArchive(sectionZip({ "media/p.webp": big("webp", 20 * MiB), "media/v.mp4": big("mp4", 25 * MiB), "media/x1.png": big("png", 20 * MiB), "media/x2.jpg": big("jpg", 12 * MiB) }, sectionJson({ ...showcase })));
    expect(r.problems.filter((x) => !/nothing uses it/.test(x))).toEqual([]);
    expect(r.ok).toBe(true);
    expect(Object.values(r.files).reduce((n, b) => n + b.length, 0)).toBeLessThanOrEqual(ARCHIVE_LIMITS.totalBytes);
  });
  it("refuses an oversize image, by actual bytes", async () => {
    const r = await validateArchive(sectionZip({ "media/p.webp": media("webp", 20 * MiB + 1) }));
    expect(r.ok).toBe(false);
    expect(r.problems.join()).toMatch(/limit/);
  });
  it("refuses too many files and a total over 80 MB", async () => {
    const many: Record<string, Uint8Array> = {};
    for (let i = 0; i < 60; i++) many[`media/f${i}.webp`] = media("webp");
    expect((await validateArchive(sectionZip(many))).problems.join()).toMatch(/Too many files/);
    const r = await validateArchive(sectionZip({ "media/a.webp": media("webp", 20 * MiB), "media/b.png": media("png", 20 * MiB), "media/c.jpg": media("jpg", 20 * MiB), "media/d.avif": media("avif", 20 * MiB) }));
    expect(r.problems.join()).toMatch(/unpacked|80 MB/);
  });
  it("refuses a zip over 90 MB without looking inside", async () => {
    const r = await validateArchive(new Uint8Array(ARCHIVE_LIMITS.zipBytes + 1));
    expect(r.problems.join()).toMatch(/compressed/);
  });
  it("refuses bad paths, extensions and junk it must not extract", async () => {
    expect((await validateArchive(sectionZip({ "../evil.webp": media("webp") }))).problems.join()).toMatch(/leave the pack folder/);
    expect((await validateArchive(sectionZip({ "media/x.svg": strToU8("<svg/>") }))).problems.join()).toMatch(/not an allowed type/);
    expect((await validateArchive(sectionZip({ "media/x.js": strToU8("alert(1)") }))).problems.join()).toMatch(/not an allowed type/);
    expect((await validateArchive(sectionZip({ "media/x.html": strToU8("<html>") }))).problems.join()).toMatch(/not an allowed type/);
    expect((await validateArchive(sectionZip({ "nested/x.webp": media("webp") }))).ok).toBe(false);
  });
  it("sniffs every media file: wrong type, executable, HTML, SVG disguised", async () => {
    expect((await validateArchive(sectionZip({ "media/p.webp": media("png") }))).problems.join()).toMatch(/really a PNG/);
    expect((await validateArchive(sectionZip({ "media/p.webp": strToU8("MZ\x90\x00\x03") }))).problems.join()).toMatch(/Windows executable/);
    expect((await validateArchive(sectionZip({ "media/p.webp": strToU8("<!doctype html><script>x</script>") }))).problems.join()).toMatch(/HTML/);
    expect((await validateArchive(sectionZip({ "media/p.webp": strToU8("<svg onload=alert(1)>") }))).problems.join()).toMatch(/SVG/);
    expect((await validateArchive(sectionZip({ "media/v.mp4": media("webp") }))).problems.join()).toMatch(/really a WEBP/);
  });
  it("rejects declared sizes that disagree with the real bytes", async () => {
    const smaller = await validateArchive(lie(sectionZip({ "media/p.webp": media("webp", 300_000) }), 10));
    expect(smaller.ok).toBe(false);
    expect(smaller.problems.join()).toMatch(/larger than the zip says|bytes but the zip says|zip says/);
    const bigger = await validateArchive(lie(sectionZip(), 50_000_000));
    expect(bigger.ok).toBe(false);
    expect(bigger.problems.join()).toMatch(/the zip says|limit|unpacked/);
  });
  it("refuses a bomb declared tiny without inflating past the limit", async () => {
    const bomb = lie(zipSync({ "section.json": sectionJson(), "media/p.webp": media("webp", 70 * MiB), "media/v.mp4": media("mp4") }), 100);
    const r = await validateArchive(bomb);
    expect(r.ok).toBe(false);
    expect(r.problems.join()).toMatch(/larger than the zip says/);
  });
  it("refuses mixed or missing manifests and the wrong kind when one is expected", async () => {
    expect((await validateArchive(zipSync({ "project.json": projectJson, "section.json": sectionJson() }))).problems.join()).toMatch(/both/);
    expect((await validateArchive(zipSync({ "media/p.webp": media("webp") }))).problems.join()).toMatch(/neither/);
    expect((await validateArchive(sectionZip(), { expect: "project" })).problems.join()).toMatch(/single-section/);
    expect((await validateArchive(projectZip(), { expect: "section" })).problems.join()).toMatch(/full project pack/);
    expect((await validateArchive(strToU8("not a zip at all"))).problems.join()).toMatch(/could not be opened/);
  });
  it("ignores zip junk without extracting it", async () => {
    const r = await validateArchive(sectionZip({ "__MACOSX/._x": new Uint8Array(200), "media/.DS_Store": new Uint8Array(20) }));
    expect(r.problems).toEqual([]);
  });
  it("reports progress", async () => {
    const seen: string[] = [];
    await validateArchive(sectionZip(), { onProgress: (p) => seen.push(p.phase) });
    expect(seen).toEqual(expect.arrayContaining(["listing", "unpacking", "checking"]));
  });
});

describe("section validation", () => {
  const entries = [{ name: "section.json", size: 1 }, { name: "media/p.webp", size: 1 }, { name: "media/v.mp4", size: 1 }];
  const check = (content: unknown, moduleId = "showcase-media", extra: string[] = []) =>
    checkSection([...entries, ...extra.map((name) => ({ name, size: 1 }))], { format: SECTION_FORMAT, moduleId, content });
  it("needs the format, a registered module allowed on build pages and an object of content", () => {
    expect(checkSection(entries, { format: "x", moduleId: "showcase-media", content: {} }).ok).toBe(false);
    expect(check({}, "nope").problems.join()).toMatch(/no module called "nope"/);
    expect(check({}, "home-hero").problems.join()).toMatch(/no module|cannot be used on project pages/);
    expect(checkSection(entries, { format: SECTION_FORMAT, moduleId: "showcase-media", content: [] }).ok).toBe(false);
  });
  it("accepts a good section and checks media refs", () => {
    expect(check(showcase).problems).toEqual([]);
    expect(check({ ...showcase, poster: { file: "media/missing.webp", alt: "" } }).problems.join()).toMatch(/not in the zip/);
    expect(check({ ...showcase, poster: { file: "media/v.mp4", alt: "" } }).problems.join()).toMatch(/needs an image/);
    expect(check({ ...showcase, poster: { file: "../x.webp", alt: "" } }).problems.join()).toMatch(/leave the pack folder/);
    expect(check({ ...showcase, poster: { file: "section.json", alt: "" } }).problems.length).toBeGreaterThan(0);
    expect(check(showcase, "showcase-media", ["media/spare.webp"]).warnings.join()).toMatch(/spare/);
  });
  it("fails content that does not fit the module", () => {
    expect(check({ ...showcase, heading: { value: 5 } }).ok).toBe(false);
  });
  it("only registered build modules are offered", () => {
    const ids = buildModules(modules).map((m) => m.id);
    expect(ids).toContain("showcase-media");
    expect(ids).not.toContain("build-selector");
  });
  it("resolves refs and exports a section back to the same shape", () => {
    const sec = { format: SECTION_FORMAT as typeof SECTION_FORMAT, moduleId: "showcase-media", content: showcase };
    expect(sectionFiles(sec)).toEqual(["media/p.webp", "media/v.mp4"]);
    const up = (k: string, original: string) => ({ mediaId: `id-${k}`, key: `m/${k}`, original, widths: [480], w: 1, h: 1 });
    const d = docFromSection(sec, { "media/p.webp": up("p", "orig.webp"), "media/v.mp4": up("v", "orig.mp4") });
    expect(d.problems).toEqual([]);
    const out = packFromSection({ sectionId: "showcase-media", moduleId: "showcase-media", moduleVersion: 1, content: d.content });
    expect(out.files.map((f) => f.name)).toEqual(["media/showcase-media-poster.webp", "media/showcase-media-video.mp4"]);
    const names = out.files.map((f) => ({ name: f.name, size: 1 }));
    expect(checkSection([{ name: "section.json", size: 1 }, ...names], out.manifest).problems).toEqual([]);
    const m = modules["showcase-media"]!;
    expect(resolveRefs(m.fields, out.manifest.content, {}).problems.length).toBe(2);
  });
});

/* ---------- parity with the CLI on the example packs ---------- */

function folderZip(dir: string): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  for (const n of readdirSync(dir)) {
    if (n === "media") for (const m of readdirSync(join(dir, n))) files[`media/${m}`] = new Uint8Array(readFileSync(join(dir, n, m)));
    else if (statSync(join(dir, n)).isFile()) files[n] = new Uint8Array(readFileSync(join(dir, n)));
  }
  return zipSync(files);
}

describe("examples and CLI parity", () => {
  const examples = [join(root, "packs", "chronos"), join(root, "packs-sections", "chronos-media-demo")].filter(existsSync);
  it("has one example of each format", () => { expect(examples.length).toBe(2); });
  for (const dir of examples) {
    it(`${dir.split("/").slice(-2).join("/")} validates in the shared validator`, async () => {
      const r = await validateArchive(folderZip(dir));
      expect(r.problems).toEqual([]);
      expect(r.ok).toBe(true);
    });
    it(`${dir.split("/").slice(-2).join("/")}: the CLI agrees`, () => {
      const out = execFileSync("node", ["scripts/pack-check.mjs", dir], { cwd: root, encoding: "utf8" });
      expect(out).toMatch(/OK/);
    }, 120_000);
  }
  it("the CLI fails a bad archive with the same message", async () => {
    const bad = sectionZip({ "media/p.webp": media("png") });
    const { mkdtempSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const f = join(mkdtempSync(join(tmpdir(), "pk-")), "bad.zip");
    writeFileSync(f, bad);
    const want = (await validateArchive(bad)).problems[0]!;
    let out = "";
    try { execFileSync("node", ["scripts/pack-check.mjs", f], { cwd: root, encoding: "utf8", stdio: "pipe" }); } catch (e) { out = String((e as { stderr?: string; stdout?: string }).stderr ?? "") + String((e as { stdout?: string }).stdout ?? ""); }
    expect(out).toContain(want);
  }, 120_000);
});

describe("authoring prompt", () => {
  it("lists exactly the registered build modules (regenerate with npm run pack:prompt)", async () => {
    const { withModuleReference } = await import("../src/core/authoring");
    const doc = readFileSync(join(root, "docs/AUTHORING-PROMPT.md"), "utf8");
    expect(withModuleReference(doc, modules)).toBe(doc);
    for (const m of buildModules(modules)) expect(doc).toContain(`#### \`${m.id}\``);
    expect(doc).not.toContain("`build-selector`");
  });
});
