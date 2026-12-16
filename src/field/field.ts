/**
 * The glyph field: one fixed canvas behind the home page, drawn entirely in code characters.
 * Three layers add up per cell: an ambient heat bloom (the "gradient", made of glyphs), the current section's
 * shape (src/field/shapes.ts, morphing cell by cell when the scene changes), and the pointer (a heat trail,
 * click ripples, hex readouts under the cursor). A scanline sweeps the screen like a HUD refresh.
 * Density picks the glyph ( .:-=+x*#%@), and the colour runs ember to white-hot. Sections opt in with
 * data-field="shape" (see wireScenes). Reduced motion: one still frame per scene, no pointer effects.
 */
import { shapes, type Box } from "./shapes";

const RAMP = " .:-=+x*#%@";
const BITS = "0123456789ABCDEF";
const CHARS = RAMP + BITS;
// cool ash → ember → fire → sun → white-hot (DESIGN.md: orange-red is lamp light)
const COLORS = ["#3b2b25", "#6f2a1b", "#b8321d", "#ff5a1f", "#ff9b5c", "#ffe7d1"];

export type BoxName = "hero" | "right" | "left" | "full" | "center" | "top" | "bottom";
export interface Scene { shape: string; box?: BoxName; heat?: [number, number]; amp?: number; label?: string }

const tiny = (cw: number) => cw < 9;
const hash = (n: number) => { const s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s); };

export function boxFor(name: BoxName, vw: number, vh: number): Box {
  const wide = vw >= 900;
  switch (name) {
    case "hero": return wide ? { x: vw * 0.035, y: vh * 0.12, w: vw * 0.93, h: vh * 0.58 } : { x: vw * 0.05, y: vh * 0.13, w: vw * 0.9, h: vh * 0.46 };
    case "right": return wide ? { x: vw * 0.47, y: vh * 0.13, w: vw * 0.5, h: vh * 0.78 } : { x: vw * 0.04, y: vh * 0.1, w: vw * 0.92, h: vh * 0.4 };
    case "left": return wide ? { x: vw * 0.03, y: vh * 0.13, w: vw * 0.48, h: vh * 0.78 } : { x: vw * 0.04, y: vh * 0.1, w: vw * 0.92, h: vh * 0.4 };
    case "center": return { x: vw * 0.12, y: vh * 0.14, w: vw * 0.76, h: vh * 0.72 };
    case "top": return { x: vw * 0.04, y: vh * 0.08, w: vw * 0.92, h: vh * 0.42 };
    case "bottom": return { x: 0, y: vh * 0.52, w: vw, h: vh * 0.48 };
    default: return { x: 0, y: 0, w: vw, h: vh };
  }
}

export class Field {
  private ctx: CanvasRenderingContext2D;
  private mask = document.createElement("canvas");
  private mctx: CanvasRenderingContext2D;
  private atlas = document.createElement("canvas");
  private cols = 0; private rows = 0; private cw = 14; private ch = 18; private dpr = 1;
  private cur = new Float32Array(0); private heat = new Float32Array(0); private speed = new Float32Array(0);
  private scene: Scene = { shape: "none" };
  private amp = 0; private hx = 0.7; private hy = 0.35;
  private px = -999; private py = -999;
  private ripples: { x: number; y: number; t: number }[] = [];
  private t0 = performance.now(); private last = 0; private raf = 0;
  private still: boolean; private fps: number;
  onScene?: (s: Scene) => void;

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext("2d", { alpha: true })!;
    this.mctx = this.mask.getContext("2d", { willReadFrequently: true })!;
    this.still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.fps = matchMedia("(pointer: coarse)").matches ? 30 : 60;
    this.resize();
    addEventListener("resize", debounce(() => this.resize(), 150));
    document.addEventListener("visibilitychange", () => (document.hidden ? this.stop() : this.start()));
    if (!this.still) {
      addEventListener("pointermove", (e) => { this.px = e.clientX / this.cw; this.py = e.clientY / this.ch; }, { passive: true });
      addEventListener("pointerdown", (e) => { this.ripples.push({ x: e.clientX / this.cw, y: e.clientY / this.ch, t: this.now() }); });
      document.documentElement.addEventListener("pointerleave", () => { this.px = this.py = -999; });
    }
  }

  private now = () => (performance.now() - this.t0) / 1000;

  private resize() {
    const vw = innerWidth, vh = innerHeight;
    const small = vw < 700;
    this.cw = small ? 7 : 10; this.ch = small ? 10 : 14;
    this.dpr = Math.min(devicePixelRatio || 1, 1.5);
    this.cols = Math.ceil(vw / this.cw); this.rows = Math.ceil(vh / this.ch);
    this.canvas.width = Math.round(vw * this.dpr); this.canvas.height = Math.round(vh * this.dpr);
    this.mask.width = this.cols; this.mask.height = this.rows;
    const n = this.cols * this.rows;
    const prev = this.cur;
    this.cur = new Float32Array(n); this.heat = new Float32Array(n); this.speed = new Float32Array(n);
    if (prev.length === n) this.cur.set(prev);
    for (let i = 0; i < n; i++) this.speed[i] = 0.035 + hash(i) * 0.14;
    this.buildAtlas();
    if (this.still) this.frame();
  }

  private buildAtlas() {
    const w = Math.ceil(this.cw * this.dpr), h = Math.ceil(this.ch * this.dpr);
    this.atlas.width = w * CHARS.length; this.atlas.height = h * COLORS.length;
    const a = this.atlas.getContext("2d")!;
    a.font = `600 ${Math.round((tiny(this.cw) ? 8.5 : 11.5) * this.dpr)}px ui-monospace, SFMono-Regular, Menlo, Consolas, "DejaVu Sans Mono", monospace`;
    a.textAlign = "center"; a.textBaseline = "middle";
    COLORS.forEach((col, r) => { a.fillStyle = col; for (let i = 0; i < CHARS.length; i++) a.fillText(CHARS[i]!, i * w + w / 2, r * h + h / 2); });
  }

  set(scene: Scene) {
    if (scene.shape === this.scene.shape && scene.box === this.scene.box && scene.amp === this.scene.amp) return;
    this.scene = scene;
    this.onScene?.(scene);
    if (this.still) { this.cur.fill(0); this.frame(); }
  }

  start() {
    if (this.still || this.raf) return;
    const loop = (ms: number) => {
      this.raf = requestAnimationFrame(loop);
      if (ms - this.last < 1000 / this.fps - 2) return;
      this.last = ms;
      this.frame();
    };
    this.raf = requestAnimationFrame(loop);
  }
  stop() { cancelAnimationFrame(this.raf); this.raf = 0; }

  private frame() {
    const t = this.still ? 0.6 : this.now();
    const { cols, rows, cw, ch, dpr } = this;
    const vw = innerWidth, vh = innerHeight;
    const s = this.scene;
    // 1. the shape, painted on the mask in CSS pixels and sampled one pixel per cell
    const m = this.mctx;
    m.setTransform(1, 0, 0, 1, 0, 0);
    m.clearRect(0, 0, cols, rows);
    m.setTransform(1 / cw, 0, 0, 1 / ch, 0, 0);
    m.fillStyle = m.strokeStyle = "#fff";
    (shapes[s.shape] ?? shapes.none!)(m, boxFor(s.box ?? "right", vw, vh), t);
    const target = m.getImageData(0, 0, cols, rows).data;
    // 2. ambient bloom drifts toward the scene's heat point
    const [tx, ty] = s.heat ?? [0.72, 0.4];
    const k = this.still ? 1 : 0.03;
    this.hx += (tx - this.hx) * k; this.hy += (ty - this.hy) * k;
    this.amp += ((s.amp ?? 1) - this.amp) * (this.still ? 1 : 0.05);
    const bx = this.hx * cols, by = this.hy * rows, br = Math.max(cols, rows * 1.3) * 0.62;
    const scanY = ((t / 7) % 1) * rows * 1.4 - rows * 0.2;
    const tick = Math.floor(t * 9);
    const live = this.ripples.filter((r) => t - r.t < 1.4);
    this.ripples = live;

    const c = this.ctx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.canvas.width, this.canvas.height);
    const gw = Math.ceil(cw * dpr), gh = Math.ceil(ch * dpr);
    for (let y = 0; y < rows; y++) {
      const scan = Math.max(0, 1 - Math.abs(y - scanY) / 2.2) * 0.22;
      for (let x = 0; x < cols; x++) {
        const i = y * cols + x;
        const tg = target[i * 4 + 3]! / 255;
        const cur = (this.cur[i]! += (tg - this.cur[i]!) * (this.still ? 1 : this.speed[i]!));
        // a light band sweeps through the shape so it never reads flat
        const sheen = cur > 0.05 ? cur * (0.86 + 0.16 * Math.sin(x * 0.07 - y * 0.11 + t * 1.6)) : 0;
        // ambient: soft noise inside a radial bloom (the glyph gradient)
        const dx = (x - bx) / br, dy = ((y - by) * 1.3) / br;
        const fall = Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy));
        const nz = 0.55 + 0.45 * Math.sin(x * 0.19 + t * 0.6) * Math.sin(y * 0.27 - t * 0.45 + Math.sin(x * 0.05 + t * 0.2) * 2);
        const amb = Math.pow(fall, 1.4) * nz * 0.62;
        // pointer heat trail
        let h = this.heat[i]! * 0.9;
        const pdx = x - this.px, pdy = (y - this.py) * 1.3;
        const pd = pdx * pdx + pdy * pdy;
        if (pd < 60) h = Math.max(h, 1 - pd / 60);
        this.heat[i] = h;
        let rip = 0;
        for (const r of live) {
          const age = t - r.t, rd = Math.hypot(x - r.x, (y - r.y) * 1.3);
          rip += Math.max(0, 1 - Math.abs(rd - age * 64) / 3) * (1 - age / 1.4);
        }
        const d = Math.min(1, (Math.max(sheen, amb) + h * 0.55 + rip * 0.8 + scan * (amb + cur)) * this.amp);
        if (d < 0.07) continue;
        let gi = Math.min(RAMP.length - 1, Math.floor(d * RAMP.length));
        // the shape's core flickers into hex, and so does whatever the pointer touches
        if ((cur > 0.55 && hash(i + tick * 7.13) < 0.06) || h > 0.75) gi = RAMP.length + Math.floor(hash(i * 3 + tick) * 16);
        const hot = cur > 0.4 ? Math.min(1, d * 1.08) : d * 0.66; // ambient never goes white-hot, the shape does
        const ci = Math.min(COLORS.length - 1, Math.floor(hot * COLORS.length));
        c.drawImage(this.atlas, gi * gw, ci * gh, gw, gh, x * cw * dpr, y * ch * dpr, gw, gh);
      }
    }
  }
}

function debounce(fn: () => void, ms: number) { let id = 0; return () => { clearTimeout(id); id = window.setTimeout(fn, ms); }; }

let field: Field | null = null;
export const getField = () => field;

/** Mounts the field on a canvas once, and wires every [data-field] section to change the scene as it reaches mid-screen. */
export function mountField(canvas: HTMLCanvasElement, onEnter: (el: HTMLElement, f: Field) => void) {
  field = new Field(canvas);
  field.start();
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) onEnter(e.target as HTMLElement, field!);
  }, { rootMargin: "-48% 0px -48% 0px" });
  document.querySelectorAll<HTMLElement>("[data-field]").forEach((el) => io.observe(el));
  return field;
}

export const sceneOf = (el: HTMLElement): Scene => ({
  shape: el.dataset.field ?? "none",
  box: (el.dataset.fieldBox as BoxName) ?? "right",
  heat: el.dataset.fieldHeat ? (el.dataset.fieldHeat.split(",").map(Number) as [number, number]) : undefined,
  amp: el.dataset.fieldAmp ? Number(el.dataset.fieldAmp) : undefined,
  label: el.dataset.fieldLabel,
});
