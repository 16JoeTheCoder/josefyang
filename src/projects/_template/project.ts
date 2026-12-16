/** Copy this folder to src/projects/<your-slug>/ and fill it in. The folder name is the URL: /projects/<your-slug>. */
import type { ProjectKit } from "../types";

export default {
  meta: {
    slug: "", // filled from the folder name
    title: "Project name",
    summary: "One plain line on what it is and why it exists.",
    year: 2026,
    kind: "Hardware",
    status: "In progress",
    order: 10,
    cover: { type: "art", motif: "rings", seed: 7 },
    stack: ["ESP32", "C++"],
  },
  body: {
    intro: "Two or three sentences. What problem, what you built, what happened.",
    specs: [{ k: "Board", v: "ESP32-S3" }],
    sections: [{ title: "The problem", text: "Paragraphs separated by a blank line." }],
    log: [{ date: "Oct 2026", text: "First prototype." }, { date: "Nov 2026", text: "It overheated.", failed: true }],
  },
} satisfies ProjectKit;
