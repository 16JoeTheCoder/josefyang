/** Project kit contract. Each folder in src/projects/ (except _template) is one project page. See PAGE-SPEC.md. */
export type ProjectCover =
  | { type: "art"; motif: "rings" | "wave" | "bars" | "grid" | "turbine"; seed: number }
  | { type: "image"; src: string; alt: string; seed?: number };

export interface ProjectMeta {
  slug: string;
  title: string;
  /** One line, under 110 characters. Shown on cards. */
  summary: string;
  year: number;
  kind: "Hardware" | "Software" | "Game" | "Simulation";
  status: "Built" | "In progress" | "Failed" | "Shelved";
  /** Lower comes first on the home rail. */
  order: number;
  /** true = a design sample. Hidden when SHOW_SAMPLES is not "1". */
  sample?: boolean;
  cover: ProjectCover;
  /** Glyph field shape on the home page (src/field/shapes.ts). Defaults to the cover motif. */
  field?: string;
  stack: string[];
}

/** Content the shared template page understands. A bespoke Page.astro can ignore it. */
export interface ProjectBody {
  intro: string;
  specs: { k: string; v: string }[];
  sections: { title: string; text: string }[];
  log: { date: string; text: string; failed?: boolean }[];
}

export interface ProjectKit { meta: ProjectMeta; body?: ProjectBody }
