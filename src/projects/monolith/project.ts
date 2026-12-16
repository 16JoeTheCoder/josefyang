import type { ProjectKit } from "../types";

export default {
  meta: {
    slug: "monolith", title: "Monolith", sample: true, order: 1, year: 2026, kind: "Software", status: "Built",
    summary: "Sample project. A focus overlay that blacks out everything but the one window you chose.",
    cover: { type: "art", motif: "grid", seed: 11 }, field: "slab", stack: ["Electron", "TypeScript"],
  },
  body: {
    intro: "Sample write-up for layout only. Pick a window. Everything else goes dark until the timer ends.",
    specs: [{ k: "Platform", v: "Windows" }, { k: "Timer", v: "25 minutes default" }, { k: "Escape", v: "Hold Esc for 3 seconds" }],
    sections: [
      { title: "The problem", text: "Sample text. Blocking sites never worked for me. The distraction was the other windows." },
      { title: "How it works", text: "Sample text. A click-through black layer covers every screen, with a hole cut around one window." },
    ],
    log: [{ date: "Oct 2026", text: "Sample entry. First overlay." }, { date: "Nov 2026", text: "Sample entry. The hole lagged behind when the window moved.", failed: true }, { date: "Dec 2026", text: "Sample entry. Tracked the window on every frame." }],
  },
} satisfies ProjectKit;
