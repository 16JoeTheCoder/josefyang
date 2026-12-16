# DESIGN.md (v2, dark, 2026-12-16)
Direction: one warm-dark ground everywhere. Orange-red is lamp light, never paint: glows, a hairline, one button.

## Palette (src/styles/dark.css)
- ground #0B0B0A, surface #141412, surface-2 #1C1C19, rule #2A2925
- text #EDEAE3 (16.4:1), text-2 #B4B0A6 (9.1:1), muted #8C887F (5.2:1 on surface)
- fire #FF5A1F (6.3:1, text-safe), ember #E0281C (glow only), ink-on-fire #0B0B0A
- Glow = the glyph field (src/field): code characters, ash→ember→fire→white-hot by density. No CSS radial lamps on the home. No purple, no blue.

## Type
- Display: Archivo variable, wght 780-860, wdth 112-125, tight tracking (-0.03em), uppercase only for the name.
- Labels: Archivo wdth 75, wght 600, 12-13px, uppercase, +0.14em tracking.
- Body: Zen Kaku Gothic New 400/500, 16-19px, line-height 1.6, max 62ch.
- Scale: label 13 · body 17 · lead clamp(20,2vw,28) · h2 clamp(40,6vw,104) · giant clamp(64,15vw,240).

## Grid
- 12 columns, max 1440, side margin clamp(20px,5vw,72px), gutter clamp(16px,2vw,28px).
- Every scroll section fits one viewport (100svh) at 1440x900 and 390x844. Pinned scenes are exactly 100svh.

## Motion (src/blocks/motion.ts, declared with data-m attributes)
- Lenis (lerp 0.09) drives ScrollTrigger. Ease expo.out / power3.out, 0.6-1.2s, stagger 0.03-0.08.
- Vocabulary: split, scrub-words, reveal, clip, rail, parallax, marquee, stack, draw, glow, magnetic, progress.
- Animate transform/opacity/clip-path only. No transition-all. Reduced motion: everything shown, nothing pinned.

## Landing section map (field shape in brackets; HUD frame: scene, JKT clock, coords, depth)
1 Name drawn in glyphs [name] · 2 Statement, scrubbed words [wave] · 3 Work HUD, pinned, callouts expand [per project]
4 How I build [bars] · 5 Own tools [floor grid] · 6 Short version [rings] · 7 Notes, hides when empty [wave] · 8 Contact [radar]

## Never
Centered SaaS hero with 3 icon cards · Inter/Roboto display · purple-blue gradients · transition-all · lorem or buzzwords · light sections on the dark ground.
