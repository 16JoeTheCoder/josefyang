/**
 * Bounded archive processing shared by BOTH zip formats (josefyang-project/1, josefyang-section/1), the browser
 * worker, the CLI (`npm run pack:check`) and the tests. Pure TypeScript over fflate: no DOM, no I/O.
 *
 * Nothing here trusts the zip's own numbers. Declared sizes are used to refuse early; the bytes that are actually
 * produced while inflating are counted, and the unpack stops the moment a limit is crossed or a size disagrees.
 */
import { strFromU8, unzipSync, Unzip, UnzipInflate, UnzipPassThrough } from "fflate";
import type { Fields } from "./fields";
import type { ModuleDef } from "./module";
import { checkPack, checkSection, extOf, isJunkEntry, pathProblem, type PackCheck, type PackEntry, type SectionCheck } from "./pack";
import { getModule as registryGetModule } from "./registry";

const MiB = 1024 * 1024;
export const ARCHIVE_LIMITS = {
  /** The .zip file itself. */
  zipBytes: 90 * MiB,
  /** Actual bytes after inflating, all entries together. */
  totalBytes: 80 * MiB,
  files: 60,
  imageBytes: 20 * MiB,
  videoBytes: 25 * MiB,
  manifestBytes: 2 * MiB,
} as const;

export type ArchiveKind = "project" | "section";
export const MANIFEST: Record<ArchiveKind, string> = { project: "project.json", section: "section.json" };

export interface ArchiveProgress { phase: "listing" | "unpacking" | "checking"; done: number; total: number; label: string }

const mb = (n: number) => `${(n / MiB).toFixed(n < 10 * MiB ? 1 : 0)} MB`;

/* ---------- what a media file really is ---------- */

export type MediaType = "jpg" | "png" | "webp" | "avif" | "mp4";
const VIDEO_BRANDS = ["isom", "iso2", "iso5", "iso6", "mp41", "mp42", "avc1", "M4V "];

/** Identify a media file by its first bytes only. Null when it is not one of the five allowed types. */
export function sniffMedia(b: Uint8Array): MediaType | null {
  const s = (i: number, str: string) => b.length >= i + str.length && [...str].every((c, k) => b[i + k] === c.charCodeAt(0));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b[0] === 0x89 && s(1, "PNG\r\n")) return "png";
  if (s(0, "RIFF") && s(8, "WEBP")) return "webp";
  if (s(4, "ftyp")) {
    if (s(8, "avif") || s(8, "avis")) return "avif";
    if (VIDEO_BRANDS.some((br) => s(8, br))) return "mp4";
  }
  return null;
}

/** A plain-English name for content that must never be accepted (for the error message), or null. */
export function dangerousKind(b: Uint8Array): string | null {
  const s = (i: number, str: string) => [...str].every((c, k) => b[i + k] === c.charCodeAt(0));
  if (s(0, "MZ")) return "a Windows executable";
  if (b[0] === 0x7f && s(1, "ELF")) return "a Linux executable";
  if ((b[0] === 0xca && b[1] === 0xfe && b[2] === 0xba && b[3] === 0xbe) || (b[0] === 0xcf && b[1] === 0xfa && b[2] === 0xed && b[3] === 0xfe) || (b[0] === 0xce && b[1] === 0xfa && b[2] === 0xed && b[3] === 0xfe)) return "a program";
  if (s(0, "#!")) return "a script";
  if (s(0, "PK\x03\x04")) return "another zip";
  if (s(0, "%PDF")) return "a PDF";
  const head = strFromU8(b.subarray(0, 256)).replace(/^﻿/, "").trimStart().toLowerCase();
  if (head.startsWith("<svg") || head.includes("<svg")) return "an SVG";
  if (head.startsWith("<!doctype") || head.startsWith("<html") || head.startsWith("<script") || head.startsWith("<?xml") || head.startsWith("<")) return "HTML or XML";
  if (/^(import |export |const |let |var |function |\(function|"use strict")/.test(head)) return "JavaScript";
  return null;
}

const typeOfExt = (ext: string): MediaType | null => (ext === "jpeg" ? "jpg" : (["jpg", "png", "webp", "avif", "mp4"] as string[]).includes(ext) ? (ext as MediaType) : null);
const isVideoName = (name: string) => extOf(name) === "mp4";
export const limitFor = (name: string) => (isVideoName(name) ? ARCHIVE_LIMITS.videoBytes : ARCHIVE_LIMITS.imageBytes);

/** Does this file's content match its extension? Returns a plain-English problem or null. */
export function mediaProblem(name: string, bytes: Uint8Array): string | null {
  const want = typeOfExt(extOf(name));
  const got = sniffMedia(bytes);
  if (want && got === want) return null;
  const bad = dangerousKind(bytes);
  if (bad) return `"${name}" is ${bad}, not a ${extOf(name).toUpperCase()} file. It was rejected.`;
  if (got) return `"${name}" is really a ${got.toUpperCase()} file; its name says ${extOf(name).toUpperCase()}. Rename or re-export it.`;
  return `"${name}" is not a valid ${extOf(name).toUpperCase()} file (its content does not match its name).`;
}

/* ---------- entry rules (declared sizes) ---------- */

/** Rules that need only the zip's table of contents. Used before anything is inflated. */
export function checkArchiveEntries(entries: PackEntry[], manifest: string): string[] {
  const out: string[] = [];
  const real = entries.filter((e) => !isJunkEntry(e.name));
  if (!real.some((e) => e.name === manifest)) out.push(`${manifest} is missing from the top level of the zip. (Zip the contents of the folder, not the folder itself.)`);
  if (real.length > ARCHIVE_LIMITS.files) out.push(`Too many files: ${real.length} (the limit is ${ARCHIVE_LIMITS.files}).`);
  const total = real.reduce((n, e) => n + e.size, 0);
  if (total > ARCHIVE_LIMITS.totalBytes) out.push(`The archive is ${mb(total)} unpacked (the limit is ${mb(ARCHIVE_LIMITS.totalBytes)}).`);
  const seen = new Set<string>();
  for (const e of real) {
    const p = pathProblem(e.name, manifest);
    if (p) out.push(p);
    else if (e.name === manifest ? e.size > ARCHIVE_LIMITS.manifestBytes : e.size > limitFor(e.name)) {
      const lim = e.name === manifest ? ARCHIVE_LIMITS.manifestBytes : limitFor(e.name);
      out.push(`"${e.name}" is ${mb(e.size)} (the limit is ${mb(lim)} for this kind of file).`);
    }
    if (seen.has(e.name)) out.push(`"${e.name}" appears twice.`);
    seen.add(e.name);
  }
  return out;
}

/* ---------- unpacking with counted bytes ---------- */

const tick = () => new Promise<void>((r) => setTimeout(r, 0));
const concat = (parts: Uint8Array[], n: number) => {
  if (parts.length === 1) return parts[0]!.slice();
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};

async function inflateCounted(data: Uint8Array, declared: Map<string, number>, onProgress?: (p: ArchiveProgress) => void): Promise<{ files: Record<string, Uint8Array>; problems: string[] }> {
  const files: Record<string, Uint8Array> = {};
  const problems: string[] = [];
  let stop = false;
  let total = 0;
  const fail = (m: string) => { if (!stop) problems.push(m); stop = true; };
  const u = new Unzip();
  u.register(UnzipInflate);
  u.register(UnzipPassThrough);
  u.onfile = (f) => {
    const size = declared.get(f.name);
    if (size === undefined || stop) return; // not started = its bytes are skipped, never inflated
    const parts: Uint8Array[] = [];
    let n = 0;
    f.ondata = (err, chunk, final) => {
      if (stop) return;
      if (err) { fail(`"${f.name}" could not be unpacked (${err.message || err}).`); f.terminate(); return; }
      n += chunk.length;
      total += chunk.length;
      if (n > size) { fail(`"${f.name}" is larger than the zip says it is (a zip that lies about sizes is refused).`); f.terminate(); return; }
      if (n > limitFor(f.name) && f.name.startsWith("media/")) { fail(`"${f.name}" is over its size limit (${mb(limitFor(f.name))}).`); f.terminate(); return; }
      if (total > ARCHIVE_LIMITS.totalBytes) { fail(`The archive unpacks to more than ${mb(ARCHIVE_LIMITS.totalBytes)}. It was stopped.`); f.terminate(); return; }
      parts.push(chunk);
      if (final) {
        if (n !== size) fail(`"${f.name}" is ${n} bytes but the zip says ${size}.`);
        else files[f.name] = concat(parts, n);
      }
    };
    f.start();
  };
  const STEP = 256 * 1024;
  let last = 0;
  try {
    for (let i = 0; i < data.length && !stop; i += STEP) {
      const end = Math.min(i + STEP, data.length);
      u.push(data.subarray(i, end), end === data.length);
      if (i - last >= 2 * MiB || end === data.length) { last = i; onProgress?.({ phase: "unpacking", done: end, total: data.length, label: "Unpacking" }); await tick(); }
    }
  } catch (e) {
    fail(`The zip could not be unpacked (${e instanceof Error ? e.message : String(e)}).`);
  }
  if (!stop) {
    for (const name of declared.keys()) if (!(name in files)) { problems.push(`"${name}" was not found while unpacking (the zip is damaged).`); break; }
  }
  return { files, problems };
}

/* ---------- the whole pipeline ---------- */

export interface ArchiveResult {
  kind: ArchiveKind | null;
  ok: boolean;
  problems: string[];
  warnings: string[];
  entries: PackEntry[];
  /** Unpacked, sniffed files by zip path (manifest included). Empty when the archive was refused. */
  files: Record<string, Uint8Array>;
  project: PackCheck | null;
  section: SectionCheck | null;
}

const refuse = (problems: string[], entries: PackEntry[] = [], kind: ArchiveKind | null = null): ArchiveResult => ({ kind, ok: false, problems: [...new Set(problems)], warnings: [], entries, files: {}, project: null, section: null });

/** Unzip, bound and fully validate an archive of either format. Same code in the worker, the CLI and the tests. */
export async function validateArchive(data: Uint8Array, opts: { onProgress?: (p: ArchiveProgress) => void; getModule?: (id: string) => ModuleDef<Fields> | undefined; expect?: ArchiveKind } = {}): Promise<ArchiveResult> {
  const gm = opts.getModule ?? registryGetModule;
  const progress = opts.onProgress;
  if (data.length > ARCHIVE_LIMITS.zipBytes) return refuse([`That zip is ${mb(data.length)}. The limit is ${mb(ARCHIVE_LIMITS.zipBytes)} compressed.`]);
  progress?.({ phase: "listing", done: 0, total: 1, label: "Reading the zip index" });
  const entries: PackEntry[] = [];
  try {
    // Lists the table of contents without inflating anything.
    unzipSync(data, { filter: (f) => { entries.push({ name: f.name, size: f.originalSize }); return false; } });
  } catch {
    return refuse(["That file could not be opened as a zip."]);
  }
  const real = entries.filter((e) => !isJunkEntry(e.name));
  const hasP = real.some((e) => e.name === MANIFEST.project);
  const hasS = real.some((e) => e.name === MANIFEST.section);
  if (hasP && hasS) return refuse(["This zip has both project.json and section.json. A project pack and a section archive are different things; use one."], entries);
  if (!hasP && !hasS) return refuse(["This zip has neither project.json nor section.json at its top level. (Zip the contents of the folder, not the folder itself.)"], entries);
  const kind: ArchiveKind = hasP ? "project" : "section";
  if (opts.expect && opts.expect !== kind) return refuse([kind === "project" ? "This is a full project pack (project.json). Use Import project to bring it in." : "This is a single-section archive (section.json). Use Import section inside a project."], entries, kind);
  const early = checkArchiveEntries(entries, MANIFEST[kind]);
  if (early.length) return refuse(early, entries, kind);

  const declared = new Map(real.map((e) => [e.name, e.size]));
  const got = await inflateCounted(data, declared, progress);
  if (got.problems.length) return refuse(got.problems, entries, kind);

  progress?.({ phase: "checking", done: 0, total: 1, label: "Checking content" });
  const problems: string[] = [];
  for (const [name, bytes] of Object.entries(got.files)) {
    if (name === MANIFEST[kind]) continue;
    const p = mediaProblem(name, bytes);
    if (p) problems.push(p);
  }
  let json: unknown = null;
  try { json = JSON.parse(strFromU8(got.files[MANIFEST[kind]]!).replace(/^﻿/, "")); } catch { problems.push(`${MANIFEST[kind]} is not valid JSON.`); }
  if (problems.length) return refuse(problems, entries, kind);

  const sized = real.map((e) => ({ name: e.name, size: got.files[e.name]?.length ?? e.size }));
  const project = kind === "project" ? checkPack(sized, json, gm) : null;
  const section = kind === "section" ? checkSection(sized, json, gm) : null;
  const check = project ?? section!;
  progress?.({ phase: "checking", done: 1, total: 1, label: "Checked" });
  return { kind, ok: check.ok, problems: [...new Set(check.problems)], warnings: check.warnings, entries: sized, files: check.ok ? got.files : {}, project, section };
}
