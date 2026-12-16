import type { ProjectKit } from "../types";

export default {
  meta: {
    slug: "pocket-recorder", title: "Pocket voice recorder", sample: true, order: 4, year: 2026, kind: "Hardware", status: "Failed",
    summary: "Sample project. An ESP32 voice recorder small enough for a shirt pocket.",
    cover: { type: "art", motif: "bars", seed: 9 }, stack: ["ESP32", "C++", "I2S mic"],
  },
  body: {
    intro: "Sample write-up for layout only. One button, one microphone, a week of battery. That was the plan.",
    specs: [{ k: "Board", v: "ESP32-S3" }, { k: "Mic", v: "I2S MEMS" }, { k: "Storage", v: "microSD" }],
    sections: [
      { title: "Why", text: "Sample text. Phone voice memos are three taps too many when an idea shows up." },
      { title: "Where it failed", text: "Sample text. The battery lasted two days, not seven. The radio never fully slept." },
    ],
    log: [{ date: "Oct 2026", text: "Sample entry. Recorded the first clip." }, { date: "Nov 2026", text: "Sample entry. Battery died in two days.", failed: true }],
  },
} satisfies ProjectKit;
