/**
 * Shapes the glyph field can draw. Each one paints white on a tiny mask canvas (one pixel per glyph cell);
 * the field turns brightness into glyph density. `t` is seconds, so shapes can move (blades spin, waves travel).
 * Box = where on screen, in CSS pixels. Add a shape here and any section can ask for it with data-field="name".
 */
export interface Box { x: number; y: number; w: number; h: number }
type Shape = (c: CanvasRenderingContext2D, b: Box, t: number) => void;

const TAU = Math.PI * 2;
const centre = (b: Box) => ({ cx: b.x + b.w / 2, cy: b.y + b.h / 2, r: Math.min(b.w, b.h) / 2 });

export const shapes: Record<string, Shape> = {
  /** Hero: the name, one word per line, each word sized to fill the box width (capped by height), breathing. */
  name(c, b, t) {
    const lines = ["JOSEF", "YANG"];
    const stretch = b.w < 600 ? "ultra-condensed" : "expanded"; // phones: tall narrow letters fill the screen
    c.textBaseline = "alphabetic";
    c.globalAlpha = 0.9 + Math.sin(t * 1.3) * 0.1;
    let y = b.y;
    lines.forEach((l, i) => {
      c.font = `860 100px Archivo, Arial, sans-serif`;
      c.fontStretch = stretch; // set after font: assigning font resets it
      const indent = i ? b.w * 0.06 : 0;
      const size = Math.min(((b.w - indent) * 0.98 * 100) / c.measureText(l).width, (b.h / 2) * 1.08);
      c.font = `860 ${size}px Archivo, Arial, sans-serif`;
      c.fontStretch = stretch;
      y += size * 0.86;
      c.fillText(l, b.x + indent, y);
      y += size * 0.06;
    });
    c.globalAlpha = 1;
    c.fontStretch = "normal";
  },
  /** Statement: a travelling sine, like a scope trace. */
  wave(c, b, t) {
    c.lineWidth = Math.max(10, b.h * 0.05);
    c.lineCap = "round";
    for (let k = 0; k < 3; k++) {
      c.globalAlpha = 1 - k * 0.32;
      c.beginPath();
      for (let x = 0; x <= b.w; x += 6) {
        const y = b.y + b.h / 2 + Math.sin(x / (b.w / (2.2 + k)) * TAU - t * (1.4 + k * 0.3)) * b.h * (0.32 - k * 0.08);
        x ? c.lineTo(b.x + x, y) : c.moveTo(b.x, y);
      }
      c.stroke();
    }
    c.globalAlpha = 1;
  },
  rings(c, b, t) {
    const { cx, cy, r } = centre(b);
    c.lineWidth = r * 0.07;
    for (let k = 0; k < 4; k++) {
      c.beginPath();
      c.arc(cx, cy, r * (0.22 + k * 0.24) * (1 + Math.sin(t * 2 - k) * 0.03), 0, TAU);
      c.stroke();
    }
    c.beginPath();
    c.arc(cx, cy, r * 0.08, 0, TAU);
    c.fill();
  },
  turbine(c, b, t) {
    const { cx, r } = centre(b);
    const hub = { x: cx, y: b.y + b.h * 0.34 };
    c.fillRect(hub.x - r * 0.06, hub.y, r * 0.12, b.y + b.h - hub.y);
    const len = r * 0.66;
    for (let k = 0; k < 3; k++) {
      const a = t * 1.6 + (k * TAU) / 3;
      c.save();
      c.translate(hub.x, hub.y);
      c.rotate(a);
      c.beginPath();
      c.ellipse(len / 2, 0, len / 2, r * 0.11, 0, 0, TAU);
      c.fill();
      c.restore();
    }
    c.beginPath();
    c.arc(hub.x, hub.y, r * 0.15, 0, TAU);
    c.fill();
  },
  bars(c, b, t) {
    const n = 9;
    const gap = b.w / n;
    for (let i = 0; i < n; i++) {
      const v = 0.25 + 0.75 * Math.abs(Math.sin(t * 1.7 + i * 0.8) * Math.cos(t * 0.6 + i * 0.35));
      const h = b.h * v;
      c.fillRect(b.x + i * gap + gap * 0.18, b.y + b.h - h, gap * 0.64, h);
    }
  },
  /** The floor: a perspective grid that rolls toward you, for the "space on the floor" idea. */
  grid(c, b, t) {
    const horizon = b.y + b.h * 0.18;
    const vx = b.x + b.w / 2;
    c.lineWidth = 2.2;
    for (let i = -8; i <= 8; i++) {
      c.beginPath();
      c.moveTo(vx, horizon);
      c.lineTo(vx + i * b.w * 0.14, b.y + b.h);
      c.stroke();
    }
    for (let k = 0; k < 9; k++) {
      const p = ((k + (t * 0.5) % 1) / 9) ** 2;
      const y = horizon + p * (b.y + b.h - horizon);
      c.globalAlpha = Math.min(1, p * 3);
      c.fillRect(b.x, y - 1.2, b.w, 2.4 + p * 3);
    }
    c.globalAlpha = 1;
  },
  /** A standing slab, for the Monolith overlay sample. */
  slab(c, b, t) {
    const w = Math.min(b.w * 0.34, b.h * 0.42);
    const h = Math.min(b.h * 0.9, w * 2.4);
    const x = b.x + (b.w - w) / 2;
    const y = b.y + (b.h - h) / 2;
    c.fillRect(x, y, w, h);
    c.globalCompositeOperation = "destination-out";
    const scan = ((t * 0.35) % 1) * h;
    c.fillRect(x + w * 0.12, y + scan, w * 0.76, h * 0.04);
    c.globalCompositeOperation = "source-over";
  },
  /** Contact: a radar sweep. */
  radar(c, b, t) {
    const { cx, cy, r } = centre(b);
    c.lineWidth = r * 0.025;
    for (const k of [0.33, 0.66, 0.98]) { c.beginPath(); c.arc(cx, cy, r * k, 0, TAU); c.stroke(); }
    const a = t * 1.2;
    const g = c.createConicGradient(a, cx, cy);
    g.addColorStop(0, "rgba(255,255,255,0.95)");
    g.addColorStop(0.18, "rgba(255,255,255,0)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    c.fillStyle = g;
    c.beginPath(); c.moveTo(cx, cy); c.arc(cx, cy, r, 0, TAU); c.fill();
    c.fillStyle = "#fff";
  },
  none() {},
};
