# Hidden, not deleted

Nothing below was removed. Each item says where it lives and how to bring it back.

| What | Where it lives | Bring it back |
|---|---|---|
| Old home: desk "floor" hero with five builds (coffee, notes, sideways scroll), then the D1 section layout | `/legacy/home` (route `src/pages/legacy/home.astro`); code in `src/modules/featured-floor/`, `src/modules/showcase-*`, `src/core/views/home.ts`; content in D1 (page layout "home", featured builds) | Set `SHOW_LEGACY=1` (wrangler var or `.dev.vars`) to view it. To make it the home again: `git show main:src/pages/index.astro > src/pages/index.astro` |
| Hero block (giant name over a radial lamp) | `src/blocks/Hero.astro` | Swap `<FieldHero>` for `<Hero>` in `src/pages/index.astro` |
| Work rail (pinned horizontal row of project cards) | `src/blocks/Rail.astro` | Swap `<HudWork>` for `<Rail>`; it takes `listProjects()` metas |
| Disciplines marquee | `src/blocks/Marquee.astro`; copy in `src/content/home.ts` → `disciplines` | Add `<Section label="Disciplines"><Marquee items={c.disciplines} /></Section>` back to the home |
| Radial fire "lamp" gradients | Still the default in `Statement`, `Stack`, `BigLink` | The home turns them off (`glow={false}`, `lamp={false}`); remove those props to get them back |
| Sample projects (Monolith, Orion, Wind farm, Pocket recorder) | `src/projects/<slug>/`, `sample: true` | Shown while `SHOW_SAMPLES` is `"1"`; set it to `"0"` to hide them all |
| Live placeholder projects and posts in D1 | Live database | `scripts/purge-filler.sql` deletes them. Not run: waits for Josef's yes |
| Legacy admin build records | Admin → More → Legacy project records | Unchanged |
