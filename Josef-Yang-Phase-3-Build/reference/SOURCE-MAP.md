# Where to start in the repository

| Decision / code area | Files to inspect together |
|---|---|
| Home factory vs saved sections, hero merge and media | src/core/db.ts, src/core/RenderSections.astro, src/modules/home-hero, src/modules/featured-floor, src/modules/own-tools, src/modules/devlog-strip, src/components/Img.astro |
| Portfolio authoring and project evidence | src/pages/projects.astro, src/pages/builds/[slug].astro, src/modules/build-selector, src/modules/showcase-*, src/modules/chronos-*, packs/chronos, docs/ADDING-A-PROJECT.md |
| About, Failures and legacy Devlog | src/pages/about.astro, src/pages/failures.astro, src/pages/devlog, src/modules/about-*, src/modules/hopper, src/modules/devlog-*, src/core/taxonomy.ts |
| Host split and preview/access | src/lib/game-host.ts, src/middleware.ts, src/core/auth.ts, src/pages/games, src/layouts/Hub.astro, tests/game-host.test.ts, docs/GAME-CONTRACT.md |
| Public fetch and publish propagation | src/core/db.ts, src/core/cache.ts, src/core/purge.ts, src/core/posts.ts, src/core/games.ts, src/pages/api/public/v1/posts.ts, src/worker.ts, src/core/backup.ts |
| Editorial consistency and admin UX | src/pages/api/admin/[...path].ts, src/pages/api/admin/games/[...path].ts, src/admin/App.tsx, Builds.tsx, Devlog.tsx, Games.tsx, PageEditor.tsx, autosave.ts, migrations |
| Private asset custody and media library | src/pages/media/[...key].ts, src/core/media.ts, src/components/Img.astro, src/admin/Library.tsx and admin media endpoints |
| Pack authoring and validated import | src/core/registry.ts, src/core/pack.ts, src/admin/ProjectPack.tsx, scripts/pack.mjs, docs/PROJECT-PACK.md, tests/pack.test.ts |
| SEO and analytics | src/layouts/Base.astro, src/layouts/Hub.astro, src/core/settings.ts, src/core/posts.ts, public crawler routes and wrangler configuration |

Verified before this series: build, type check, 177 tests and packaged disposable Worker fixture passed on the matching local V3 snapshot. Measures: App 667,609 raw / 176,338 locally Brotli, common RenderSections stylesheet 93,421 raw / 12,776 locally Brotli, showcase fade dependency 70,559 raw. They are starting measurements, not production loads. Inspect the current actual linked resources and initial transfer before comparing. A route's largest file is not automatically its full cost.
