/** Landing page copy (DESIGN.md section map). Real facts only, from prompt/01-brief-and-brand.md. */
export const home = {
  hero: {
    kicker: "Student engineer, Jakarta",
    first: "Josef",
    last: "Yang",
    line: "I build software and hardware to see how ideas hold up in practice.",
    meta: ["Building since October 2026", "Age 17", "AS Physics, Maths, CS"],
    scroll: "Scroll",
    hint: "Move the pointer, it reacts. Click to ping.",
  },
  statement: {
    label: "Why",
    text: "I would rather build the thing than read about it. Most of what I make breaks first. I keep the failures on the record, because that is where the learning is.",
  },
  work: {
    label: "Selected work",
    title: "Things I built",
    count: (n: number) => `${n} ${n === 1 ? "project" : "projects"}`,
    open: "Open project",
    more: "Details, tap to expand",
    all: "All projects",
  },
  process: {
    label: "How I build",
    title: "Four steps, every time",
    steps: [
      { title: "Start from zero", text: "No kit, no tutorial to copy. I write down what the thing should do and what would prove it works." },
      { title: "Build it rough", text: "The first version is ugly on purpose. Wires, hard-coded values, whatever gets it running this week." },
      { title: "Break it", text: "I push it until it fails, then write down why. Failures stay on the site next to the wins." },
      { title: "Ship and log", text: "It goes out, the notes go in the devlog, and the next version starts from what I learned." },
    ],
  },
  /** Hidden from the home since 2026-12-16 (kept for later, see HIDDEN.md). */
  disciplines: ["Electronics", "Embedded C", "Python", "TypeScript", "3D printing", "Simulation", "Game dev", "Robotics"],
  tools: {
    label: "Tools I built for myself",
    title: "I run my life on tools I built",
    items: [
      { name: "Chronos", kind: "Windows desktop app", text: "My schedule, tasks and focus timer in one place. A phone version is next.", key: "chronos" as const },
      { name: "Fuse", kind: "Web app", text: "My engineering diary. Every build, every failure, every fix, written down the day it happens.", key: "fuse" as const },
    ],
    open: "Open",
  },
  facts: {
    label: "Short version",
    title: "The short version",
    items: [
      { k: "School", v: "St. Johannes Berchmans, Jakarta" },
      { k: "Studying", v: "AS Physics, Maths, Computer Science" },
      { k: "IGCSE", v: "A* Maths and English" },
      { k: "Leads", v: "Greenmech" },
      { k: "Captain", v: "School football team" },
      { k: "Started", v: "Scratch games in middle school" },
      { k: "Off the bench", v: "Jazz, coffee, watches, football" },
    ],
  },
  notes: { label: "Latest notes", title: "From the devlog", all: "All notes" },
  contact: { label: "Contact", title: "Say hi", text: "Questions, collabs, or a project you think I should try. Email is the fastest way to reach me." },
};
