import type { ProjectKit } from "../types";

export default {
  meta: {
    slug: "orion", title: "Orion", sample: true, order: 2, year: 2026, kind: "Game", status: "In progress",
    summary: "Sample project. A first-person archery game that runs in the browser.",
    cover: { type: "art", motif: "rings", seed: 3 }, stack: ["Three.js", "TypeScript", "Vite"],
  },
  body: {
    intro: "Sample write-up for layout only. A browser archery game where the arrow drops, drifts and sticks where it lands.",
    specs: [{ k: "Engine", v: "Three.js" }, { k: "Input", v: "Mouse and touch" }, { k: "Target", v: "60 fps on a school laptop" }],
    sections: [
      { title: "The idea", text: "Sample text. Most browser shooters are hitscan. I wanted the arrow to be a real object that falls.\n\nThis paragraph stands in for the real write-up." },
      { title: "Arrow physics", text: "Sample text. Gravity, drag and a little wind, stepped at a fixed rate so it feels the same on any screen." },
      { title: "What broke", text: "Sample text. Arrows tunnelled through thin targets at high speed until I swept the hit test along the path." },
    ],
    log: [{ date: "Oct 2026", text: "Sample entry. First arrow on screen." }, { date: "Nov 2026", text: "Sample entry. Arrows passed through targets.", failed: true }, { date: "Dec 2026", text: "Sample entry. Swept collisions fixed it." }],
  },
} satisfies ProjectKit;
