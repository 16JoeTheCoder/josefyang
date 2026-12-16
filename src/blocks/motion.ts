/**
 * Motion runtime for the dark site. Blocks declare behaviour with data attributes; this file wires them up once.
 * Project pages import { gsap, ScrollTrigger, SplitText, getLenis } from here for their own custom scenes.
 *
 * Vocabulary (see src/blocks/README.md):
 *   data-m="reveal"       fade + rise on enter            data-m="stagger"   children reveal in sequence
 *   data-m="split"        text rises line/word/char        (data-split="lines|words|chars", data-immediate)
 *   data-m="scrub-words"  words light up with scroll       (pins the closest [data-pin] for data-pin-len, default 120%)
 *   data-m="clip"         media wipes in from below        data-m="parallax"  drifts by data-speed (-1..1)
 *   data-m="rail"         pinned horizontal track          ([data-rail-track], [data-rail-progress], [data-rail-index])
 *   data-m="marquee"      endless row, reacts to velocity  data-m="stack"     sticky cards shrink as the next arrives
 *   data-m="draw"         SVG stroke draws with scroll     data-m="grow"      a line grows with scroll (scaleY)
 *   data-m="steps"        sticky index follows [data-step] rows
 *   data-m="glow"         lamp light follows the pointer   data-m="magnetic"  element leans toward the pointer
 *   data-m="progress"     page progress bar
 * Reduced motion: nothing runs, everything is visible, nothing is pinned.
 */
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { SplitText } from "gsap/SplitText";
import Lenis from "lenis";

gsap.registerPlugin(ScrollTrigger, SplitText);
export { gsap, ScrollTrigger, SplitText };

let lenis: Lenis | null = null;
export const getLenis = () => lenis;
export const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const finePointer = () => matchMedia("(pointer: fine)").matches;
const all = <T extends Element = HTMLElement>(sel: string, root: Document | HTMLElement = document) => [...root.querySelectorAll<T>(sel)] as T[];

function smooth() {
  lenis = new Lenis({ lerp: 0.09, smoothWheel: true, wheelMultiplier: 0.95 });
  lenis.on("scroll", ScrollTrigger.update);
  gsap.ticker.add((t) => lenis?.raf(t * 1000));
  gsap.ticker.lagSmoothing(0);
  document.addEventListener("click", (e) => {
    const a = (e.target as Element).closest<HTMLAnchorElement>('a[href^="#"]');
    const id = a?.getAttribute("href")?.slice(1);
    const target = id ? document.getElementById(id) : null;
    if (!a || !target) return;
    e.preventDefault();
    lenis?.scrollTo(target, { offset: 0, duration: 1.4 });
    history.replaceState(null, "", `#${id}`);
  });
}

/** Plays once the element is near the viewport; data-immediate plays on load (hero content). */
const onEnter = (el: HTMLElement) => (el.dataset.immediate !== undefined ? undefined : { trigger: el, start: "top 94%" });

const behaviours: Record<string, (el: HTMLElement) => void> = {
  reveal(el) {
    gsap.fromTo(el, { autoAlpha: 0, y: 40 }, { autoAlpha: 1, y: 0, duration: 1.1, ease: "expo.out", delay: Number(el.dataset.delay ?? 0), scrollTrigger: onEnter(el) });
  },
  stagger(el) {
    gsap.fromTo(el.children, { autoAlpha: 0, y: 32 }, { autoAlpha: 1, y: 0, duration: 1, ease: "expo.out", stagger: 0.07, delay: Number(el.dataset.delay ?? 0), scrollTrigger: onEnter(el) });
  },
  split(el) {
    const type = (el.dataset.split ?? "lines") as "lines" | "words" | "chars";
    const split = SplitText.create(el, { type: type === "chars" ? "words,chars" : type, mask: type === "chars" ? "words" : type, autoSplit: type === "lines", onSplit(s) {
      const targets = s[type];
      return gsap.from(targets, {
        yPercent: 115, duration: type === "chars" ? 1.2 : 1.1, ease: "expo.out", stagger: type === "chars" ? 0.035 : 0.08,
        delay: Number(el.dataset.delay ?? 0),
        scrollTrigger: onEnter(el),
      });
    } });
    void split;
  },
  "scrub-words"(el) {
    const scene = el.closest<HTMLElement>("[data-pin]") ?? el;
    const split = SplitText.create(el, { type: "words" });
    gsap.set(split.words, { opacity: 0.14 });
    const tl = gsap.timeline({ scrollTrigger: { trigger: scene, start: "top top", end: `+=${scene.dataset.pinLen ?? "120%"}`, scrub: 0.6, pin: true } });
    tl.to(split.words, { opacity: 1, stagger: 0.1, ease: "none" });
    all("[data-pin-glow]", scene).forEach((g) => tl.fromTo(g, { autoAlpha: 0.2, scale: 0.7 }, { autoAlpha: 1, scale: 1.15, ease: "none", duration: tl.duration() }, 0));
  },
  clip(el) {
    gsap.fromTo(el, { clipPath: "inset(100% 0% 0% 0%)" }, { clipPath: "inset(0% 0% 0% 0%)", duration: 1.4, ease: "expo.out", scrollTrigger: { trigger: el, start: "top 85%" } });
    const img = el.querySelector("img, svg, video");
    if (img) gsap.fromTo(img, { scale: 1.25 }, { scale: 1, duration: 1.8, ease: "expo.out", scrollTrigger: { trigger: el, start: "top 85%" } });
  },
  parallax(el) {
    const speed = Number(el.dataset.speed ?? 0.3);
    gsap.fromTo(el, { yPercent: -speed * 30 }, { yPercent: speed * 30, ease: "none", scrollTrigger: { trigger: el.parentElement ?? el, start: "top bottom", end: "bottom top", scrub: true } });
  },
  rail(el) {
    const track = el.querySelector<HTMLElement>("[data-rail-track]");
    if (!track) return;
    const bar = el.querySelector<HTMLElement>("[data-rail-progress]");
    const index = el.querySelector<HTMLElement>("[data-rail-index]");
    const items = all("[data-rail-item]", track);
    const dist = () => Math.max(0, track.scrollWidth - track.clientWidth);
    if (dist() < 8) return;
    gsap.to(track, {
      x: () => -dist(), ease: "none",
      scrollTrigger: {
        trigger: el, start: "top top", end: () => `+=${dist()}`, pin: true, scrub: 0.8, invalidateOnRefresh: true, anticipatePin: 1,
        onUpdate(st) {
          if (bar) gsap.set(bar, { scaleX: st.progress });
          if (index && items.length) index.textContent = String(Math.min(items.length, Math.round(st.progress * (items.length - 1)) + 1)).padStart(2, "0");
        },
      },
    });
    items.forEach((item) => {
      const art = item.querySelector("[data-rail-art]");
      if (art) gsap.fromTo(art, { xPercent: 8 }, { xPercent: -8, ease: "none", scrollTrigger: { trigger: el, start: "top top", end: () => `+=${dist()}`, scrub: true } });
    });
  },
  marquee(el) {
    const row = el.firstElementChild as HTMLElement | null;
    if (!row) return;
    const copy = row.cloneNode(true) as HTMLElement;
    copy.setAttribute("aria-hidden", "true");
    el.appendChild(copy);
    const right = el.dataset.dir === "right";
    const loop = gsap.fromTo(el.children, { xPercent: right ? -100 : 0 }, { xPercent: right ? 0 : -100, duration: Number(el.dataset.duration ?? 28), ease: "none", repeat: -1 });
    lenis?.on("scroll", ({ velocity }: { velocity: number }) => {
      gsap.to(loop, { timeScale: 1 + Math.min(4, Math.abs(velocity) / 10), duration: 0.5, ease: "power3.out", overwrite: true });
    });
    ScrollTrigger.create({ trigger: el, start: "top bottom", end: "bottom top", onToggle: (st) => (st.isActive ? loop.play() : loop.pause()) });
  },
  stack(el) {
    const cards = all("[data-stack-card]", el);
    cards.forEach((card, i) => {
      const next = cards[i + 1];
      if (!next) return;
      gsap.to(card, { scale: 0.92, filter: "brightness(0.55)", ease: "none", scrollTrigger: { trigger: next, start: "top bottom", end: "top top+=96", scrub: true } });
    });
  },
  draw(el) {
    const paths = all<SVGGeometryElement>("path, line, polyline, circle", el);
    paths.forEach((p) => {
      const len = p.getTotalLength();
      gsap.fromTo(p, { strokeDasharray: len, strokeDashoffset: len }, { strokeDashoffset: 0, ease: "none", scrollTrigger: { trigger: el, start: el.dataset.start ?? "top 80%", end: el.dataset.end ?? "bottom 40%", scrub: true } });
    });
  },
  grow(el) {
    gsap.fromTo(el, { scaleY: 0 }, { scaleY: 1, ease: "none", scrollTrigger: { trigger: el.parentElement ?? el, start: el.dataset.start ?? "top 70%", end: el.dataset.end ?? "bottom 60%", scrub: true } });
  },
  steps(el) {
    const num = el.querySelector<HTMLElement>("[data-step-num]");
    const fill = el.querySelector<HTMLElement>("[data-step-fill]");
    const rows = all("[data-step]", el);
    rows.forEach((row, i) => ScrollTrigger.create({
      trigger: row, start: "top 60%", end: "bottom 60%",
      onToggle(st) {
        row.classList.toggle("is-on", st.isActive);
        if (!st.isActive || !num) return;
        num.textContent = String(i + 1).padStart(2, "0");
        gsap.fromTo(num, { yPercent: 40, autoAlpha: 0 }, { yPercent: 0, autoAlpha: 1, duration: 0.6, ease: "expo.out", overwrite: true });
      },
    }));
    if (fill) gsap.fromTo(fill, { scaleY: 0 }, { scaleY: 1, ease: "none", scrollTrigger: { trigger: rows[0] ?? el, endTrigger: rows.at(-1) ?? el, start: "top 60%", end: "bottom 60%", scrub: true } });
  },
  glow(el) {
    if (!finePointer()) return;
    const x = gsap.quickTo(el, "--gx", { duration: 0.9, ease: "power3.out" });
    const y = gsap.quickTo(el, "--gy", { duration: 0.9, ease: "power3.out" });
    el.addEventListener("pointermove", (e) => {
      const r = el.getBoundingClientRect();
      x(((e.clientX - r.left) / r.width) * 100);
      y(((e.clientY - r.top) / r.height) * 100);
    });
  },
  magnetic(el) {
    if (!finePointer()) return;
    const x = gsap.quickTo(el, "x", { duration: 0.5, ease: "power3.out" });
    const y = gsap.quickTo(el, "y", { duration: 0.5, ease: "power3.out" });
    const pull = Number(el.dataset.pull ?? 0.3);
    el.addEventListener("pointermove", (e) => {
      const r = el.getBoundingClientRect();
      x((e.clientX - r.left - r.width / 2) * pull);
      y((e.clientY - r.top - r.height / 2) * pull);
    });
    el.addEventListener("pointerleave", () => { x(0); y(0); });
  },
  progress(el) {
    gsap.fromTo(el, { scaleX: 0 }, { scaleX: 1, ease: "none", scrollTrigger: { trigger: document.documentElement, start: "top top", end: "bottom bottom", scrub: 0.3 } });
  },
};

/** Wires every [data-m] under root. Safe to call again on new content (already-wired nodes are skipped). */
export function initMotion(root: Document | HTMLElement = document) {
  if (reduced()) return;
  for (const el of all("[data-m]", root)) {
    if (el.dataset.mDone) continue;
    el.dataset.mDone = "1";
    for (const name of (el.dataset.m ?? "").split(/\s+/)) behaviours[name]?.(el);
  }
}

/**
 * Blocks with their own scripts (HudWork, project pages) register scenes here, so every ScrollTrigger is created after
 * the shared ones and refreshed in page order. Otherwise a pin lower down is measured before the pins above it exist.
 */
const queue: (() => void)[] = [];
let booted = false;
const settle = () => { if (!reduced()) { ScrollTrigger.sort(); ScrollTrigger.refresh(); } };
export function whenBooted(fn: () => void) {
  if (!booted) return void queue.push(fn);
  fn();
  settle();
}

/** Boot once per page: smooth scroll, then blocks, then queued scenes, then a refresh after fonts settle. */
export function boot() {
  if (!reduced()) {
    document.documentElement.classList.add("motion");
    smooth();
    initMotion();
  }
  booted = true;
  queue.splice(0).forEach((fn) => fn());
  settle();
  document.fonts?.ready.then(settle);
}
