# Project page spec

Every project is a folder in `src/projects/<slug>/`. Drop a folder in and the page exists at `/projects/<slug>`,
and the home rail shows it. Delete the folder and it is gone. Nothing else to register.

## A kit

```
src/projects/<slug>/
  project.ts   required. export default { meta, body? } satisfies ProjectKit   (types.ts)
  PAGE.md      required. The plan for this page, in the format of _template/PAGE.md
  Page.astro   optional. A bespoke page. Without it, _template/Page.astro renders `body`
  *.ts/*.astro optional. Anything the bespoke page needs (scenes, data)
```

- `meta` drives the home rail card and the project hero: title, one-line summary, year, kind, status, order, cover, stack.
- `body` is what the template page understands: intro, specs, sections, build log. Empty parts hide themselves.
- `sample: true` marks a design sample. Samples show only while `SHOW_SAMPLES` is `"1"` (wrangler.jsonc vars).
  Set it to `"0"` to hide every sample at once; delete the sample folders when real projects exist.

## Two ways to build a page

1. **Template.** Fill `project.ts` with `meta` and `body`. Done. Good for most projects.
2. **Bespoke.** Copy `_template/Page.astro` next to `project.ts` and change it. Compose blocks from `src/blocks/`
   (catalogue: `src/blocks/README.md`) and add one custom scene that only this project has. `monolith/` is the example.

## Rules for every page

- Colours, fonts, spacing: tokens from `src/styles/dark.css` only. No hex, no new fonts, no `transition-all`.
- Motion: declare it with `data-m` attributes first. Custom scenes import `gsap`, `ScrollTrigger`, `SplitText`,
  `reduced` from `src/blocks/motion.ts` (Lenis and plugins are already running). Never start a second Lenis.
- Reduced motion: nothing pins, everything is visible. Check `reduced()` before building a timeline.
- Each scene fits 1440x900 and 390x844, unless it is a deliberate scroll scene (a pin or a long read).
- Images: R2 media (`/preview/media/<key>/<file>`), with real alt text. Covers can be generated art instead.
- Copy: plain words, the way Josef talks. No lorem, no buzzwords.
- Check it: `scripts/shot.sh /projects/<slug>` and look at both screenshots.

## From the admin

Admin → Projects → a write-up → **Export for AI** gives a zip with PROMPT.md (the job), BRIEF.md (the write-up),
the images, this spec, the block catalogue and the template. An AI follows PROMPT.md and returns a kit folder.
