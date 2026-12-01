/** Unzips and validates a project pack or section archive off the main thread (src/core/archive.ts does the work). */
import { validateArchive, type ArchiveKind, type ArchiveProgress, type ArchiveResult } from "../core/archive";

export type WorkerIn = { id: number; data: ArrayBuffer; expect?: ArchiveKind };
export type WorkerOut =
  | { id: number; type: "progress"; progress: ArchiveProgress }
  | { id: number; type: "result"; result: ArchiveResult }
  | { id: number; type: "error"; message: string };

const ctx = self as unknown as { onmessage: ((e: MessageEvent<WorkerIn>) => void) | null; postMessage(m: WorkerOut, transfer?: Transferable[]): void };

ctx.onmessage = async (e) => {
  const { id, data, expect } = e.data;
  try {
    const result = await validateArchive(new Uint8Array(data), { expect, onProgress: (progress) => ctx.postMessage({ id, type: "progress", progress }) });
    const transfer = Object.values(result.files).map((b) => b.buffer as ArrayBuffer);
    ctx.postMessage({ id, type: "result", result }, transfer);
  } catch (x) {
    ctx.postMessage({ id, type: "error", message: x instanceof Error ? x.message : "The archive could not be checked." });
  }
};
