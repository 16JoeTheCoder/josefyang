import type { ProjectKit } from "../types";

export default {
  meta: {
    slug: "wind-farm", title: "Wind farm simulator", sample: true, order: 3, year: 2026, kind: "Simulation", status: "Built",
    summary: "Sample project. A Python model of how turbine spacing changes a farm's output.",
    cover: { type: "art", motif: "turbine", seed: 5 }, stack: ["Python", "NumPy", "Matplotlib"],
  },
  body: {
    intro: "Sample write-up for layout only. Turbines steal wind from each other. This model shows how much, row by row.",
    specs: [{ k: "Language", v: "Python" }, { k: "Model", v: "Simple wake model" }, { k: "Output", v: "Charts per layout" }],
    sections: [
      { title: "The question", text: "Sample text. How far apart do turbines need to be before the back row stops losing power?" },
      { title: "The model", text: "Sample text. Each turbine leaves a cone of slower air behind it. Overlapping cones add up." },
    ],
    log: [{ date: "Oct 2026", text: "Sample entry. First chart." }, { date: "Nov 2026", text: "Sample entry. Results made no sense; units were wrong.", failed: true }],
  },
} satisfies ProjectKit;
