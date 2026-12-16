# Monolith: page spec

Fill this in before (or instead of) writing code. An AI or future you builds the page from it. Format: ../PAGE-SPEC.md.

## 1. Facts
- Slug: `monolith` · Kind: Hardware | Software | Game | Simulation · Status: Built | In progress | Failed | Shelved · Year:
- Stack:
- Cover: art motif (rings | wave | bars | grid | turbine) + seed, or an image in R2 with alt text

## 2. Story (the write-up)
Paste the Notebook export's BRIEF.md here, or write it: problem, build, what broke, what changed.

## 3. Page plan (top to bottom, one row per scene)
| # | Scene | Blocks | Motion | Content | Fits 1440x900 / 390x844 |
|---|-------|--------|--------|---------|--------------------------|
| 1 | Hero | ProjectHero | split chars, clip cover | title, meta | yes |
| 2 | Overview | Section + Specs | split lines, stagger | intro, specs | yes |
| 3 | Chapters | Chapters | reveal, sticky titles | sections | scrolls |
| 4 | Log | Log | grow spine | log | scrolls |
| 5 | Next | NextProject | glow | auto | yes |

## 4. Custom scene (optional)
**Focus scene** (between Overview and Chapters). Pinned for 180% of the viewport, scrubbed. One gsap.timeline: six fake desktop windows fly out left/right and fade (stagger 0.05), the black slab scales up from its base (expo.inOut), and a 25:00 timer counts to 00:00 through an onUpdate on a plain object. Reduced motion: no pin, windows and slab shown still, timer reads 25:00.

## 5. Assets
| File | Use | Alt text |
|------|-----|----------|

## 6. Done when
- [ ] Every scene fits the viewport at 1440x900 and 390x844 (or is a deliberate scroll scene)
- [ ] Reduced motion shows all content, no pins
- [ ] No hex colours or new fonts: tokens from src/styles/dark.css only
- [ ] `scripts/shot.sh /projects/<slug>` screenshots checked by eye
