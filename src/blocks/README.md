# Blocks

Lego pieces for pages. Each is one `.astro` file with scoped styles that use tokens from `src/styles/dark.css` only.
Motion is declared with `data-m` attributes and run by `motion.ts`, so a block works with or without JavaScript.

## Layout
| Block | Props | Notes |
|---|---|---|
| Section | id?, when?, fit?, class?, pin?, label? | One scene. `when` empty or false renders nothing (auto-hide). `fit` = viewport tall. `pin="150%"` pins it that long |

## Home
| Block | Props | Motion |
|---|---|---|
| Hero | kicker, first, last, line, meta[], scroll | split chars, lamp glow follows pointer |
| Statement | text, label?, len? | pinned, words light up with scroll |
| Rail | label, title, count, items: ProjectMeta[], cta, all? | pinned horizontal track, counter, progress |
| ProjectCard | p, i, total, cta | used by Rail |
| Steps | label, title, steps[{title,text}] | sticky big number follows rows |
| Marquee | items[] | two endless rows, speed follows scroll velocity |
| Stack | label, title, items, open | sticky cards that stack |
| Facts | label, title, items[{k,v}] | stagger |
| NoteList | label, title, items, all? | stagger |
| BigLink | label, title, text?, href, link, extra? | contact finale, lamp, magnetic |

## Project pages
| Block | Props | Motion |
|---|---|---|
| ProjectHero | p: ProjectMeta, back | split title, cover clips in, parallax |
| Cover | cover, alt?, draw? | generated art (rings, wave, bars, grid, turbine) or an image |
| Specs | intro, items[{k,v}], label | split lines, stagger |
| Chapters | items[{title,text}] | paragraphs split on blank lines, reveal |
| Log | label, title, items[{date,text,failed?}], failedLabel | spine grows with scroll |
| NextProject | p?, label | glow |

## Motion vocabulary (`data-m`)
| Value | Does | Options |
|---|---|---|
| reveal | fade and rise on enter | data-delay, data-immediate |
| stagger | children reveal in sequence | data-delay |
| split | text rises by line, word or char | data-split, data-immediate |
| scrub-words | words light up with scroll | pins closest [data-pin] |
| clip | media wipes in from below | |
| parallax | drifts with scroll | data-speed -1..1 |
| rail | pinned horizontal track | [data-rail-track], [data-rail-progress], [data-rail-index] |
| marquee | endless row | |
| stack | sticky cards shrink | [data-stack-card] |
| draw | SVG strokes draw | |
| grow | line grows (scaleY) | data-start, data-end |
| steps | index follows rows | [data-step], [data-step-num] |
| glow | lamp follows pointer | fine pointer only |
| magnetic | leans toward pointer | data-pull |
| progress | page progress bar | |

Custom scenes: `import { gsap, ScrollTrigger, SplitText, reduced } from "../../blocks/motion"`.


## Glyph field (home)
- `FieldStage`: fixed canvas + HUD frame (scene number, label, Jakarta clock, coords, scroll depth). Put it once at the top of a page.
- `FieldHero`: the name drawn in glyphs; the real `<h1>` stays for screen readers and search.
- `HudWork`: pinned project HUD. One viewport, snaps per project, the field draws each project's shape (`field` in project.ts, else its cover motif), four callouts expand on click.
- `Section` takes `field`, `fieldBox`, `fieldHeat`, `fieldAmp`: the field switches to that shape when the section reaches mid-screen. Shapes live in `src/field/shapes.ts` (name, wave, rings, turbine, bars, grid, slab, radar, none).
- Blocks that make their own ScrollTriggers wrap them in `whenBooted(fn)` from `motion.ts`, so every trigger is sorted and refreshed in page order.
